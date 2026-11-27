import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const sessionDuration = 7 * 24 * 60 * 60;
const cookieName = "__Host-expense-session";
const noCache = { "Cache-Control": "no-store" };
const maxBody = 2_000_000;

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { ...noCache, ...headers } });
}

function equal(first, second) {
  const hash = value => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(first), hash(second));
}

function signature(expiry, passphrase) {
  return createHmac("sha256", passphrase).update("expense-tracker:" + expiry).digest("base64url");
}

function signedIn(request, passphrase) {
  const cookies = request.headers.get("cookie") ?? "";
  const session = cookies.split(";").map(value => value.trim())
    .find(value => value.startsWith(cookieName + "="));
  const value = session?.slice(cookieName.length + 1);
  if (!value || !/^\d{10,12}\.[-\w]{43}$/.test(value)) return false;
  const [expiry, proof] = value.split(".");
  return Number(expiry) > Date.now() / 1000 && equal(proof, signature(expiry, passphrase));
}

function sessionCookie(value, duration) {
  return cookieName + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + duration;
}

async function handler(request) {
  const passphrase = process.env.TRACKER_PASSPHRASE ?? "";
  const secret = process.env.SHEETS_API_KEY ?? "";
  const script = process.env.SHEETS_WEB_APP_URL ?? "";
  if (passphrase.length < 32 || secret.length < 32 || equal(passphrase, secret) ||
      !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(script)) {
    return json({ error: "The Google Sheets connection or sign-in is not configured." }, 503);
  }
  const method = request.method;
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  if (method !== "GET" && method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (method === "POST" && (request.headers.get("origin") !== url.origin ||
      !request.headers.get("content-type")?.startsWith("application/json"))) {
    return json({ error: "Request must come from the tracker." }, 403);
  }

  if (method === "POST" && action === "login") {
    const text = await request.text();
    if (text.length > 2048) return json({ error: "Passphrase is too long." }, 400);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "Invalid sign-in request." }, 400); }
    if (typeof body?.passphrase !== "string" || !equal(body.passphrase, passphrase)) {
      return json({ error: "Incorrect passphrase." }, 401);
    }
    const expiry = String(Math.floor(Date.now() / 1000) + sessionDuration);
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookie(expiry + "." + signature(expiry, passphrase), sessionDuration)
    });
  }

  if (!signedIn(request, passphrase)) return json({ error: "Sign in to continue." }, 401);
  if (method === "POST" && action === "logout") {
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }
  if (action) return json({ error: "Unknown action." }, 404);

  let command = { action: "read", secret };
  if (method === "POST") {
    const text = await request.text();
    if (text.length > maxBody) return json({ error: "Tracker data is too large." }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "Invalid tracker data." }, 400); }
    if (typeof body?.revision !== "string" || !body.state) return json({ error: "Invalid save request." }, 400);
    command = { action: "write", secret, revision: body.revision, state: body.state };
  }

  try {
    const response = await fetch(script, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) throw new Error("Google request failed");
    const result = await response.json();
    if (result.status === "ok") return json({ state: result.state, revision: result.revision });
    if (result.status === "conflict") return json({ state: result.state, revision: result.revision }, 409);
    if (result.status === "invalid") return json({ error: "The tracker data failed validation." }, 400);
    if (result.status === "busy") return json({ error: "The spreadsheet is busy. Try again in a moment." }, 503);
    if (result.status === "setup") return json({ error: "Run the spreadsheet setup and check the connection settings." }, 503);
  } catch {
    return json({ error: "Could not reach Google Sheets. Refresh before retrying a save." }, 502);
  }
  return json({ error: "Google Sheets did not accept the request. Check the connection settings." }, 502);
}

export { handler as GET, handler as POST };
