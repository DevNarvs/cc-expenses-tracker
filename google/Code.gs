const CYCLE_TAB = "Statement Cycles";
const EXPENSE_TAB = "Expenses";
const CYCLE_HEADERS = ["Cycle ID", "Card nickname", "Start date", "End date"];
const EXPENSE_HEADERS = ["Expense ID", "Cycle ID", "Charge date", "Item", "Who owes you", "Amount", "Reimbursed"];
const CURRENCIES = ["PHP", "USD", "SGD", "MYR", "EUR", "GBP", "AUD", "CAD", "HKD", "INR"];
const MAX_RECORDS = 5000;
const MAX_CENTS = 99999999900;

function setupTrackerSheet() {
  const workbook = SpreadsheetApp.getActiveSpreadsheet();
  if (!workbook) throw new Error("Open Apps Script from the tracker spreadsheet.");
  const properties = PropertiesService.getScriptProperties();
  if ((properties.getProperty("TRACKER_API_KEY") || "").length < 32) {
    throw new Error("Set TRACKER_API_KEY in the script properties first.");
  }
  const cycles = ensureTab(workbook, CYCLE_TAB, CYCLE_HEADERS);
  const expenses = ensureTab(workbook, EXPENSE_TAB, EXPENSE_HEADERS);
  if (cycles.getRange("F1:G1").isBlank()) cycles.getRange("F1:G1").setValues([["Currency", "PHP"]]);
  cycles.setFrozenRows(1);
  expenses.setFrozenRows(1);
  expenses.getRange("F2:G").setNumberFormat("#,##0.00");
  SpreadsheetApp.flush();
  properties.setProperty("TRACKER_SHEET_ID", workbook.getId());
}

function ensureTab(workbook, name, headers) {
  const tab = workbook.getSheetByName(name) || workbook.insertSheet(name);
  const range = tab.getRange(1, 1, 1, headers.length);
  if (tab.getLastRow() === 0) range.setValues([headers]);
  else if (JSON.stringify(range.getValues()[0]) !== JSON.stringify(headers)) {
    throw new Error("Use a fresh workbook or rename the existing " + name + " tab.");
  }
  return tab;
}

function digest(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8);
}

function sameKey(first, second) {
  const a = digest(first);
  const b = digest(second);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

function response(status, extra) {
  return ContentService.createTextOutput(JSON.stringify({ status, ...extra }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(event) {
  const payload = event?.postData?.contents;
  if (!payload || payload.length > 2100000) return response("invalid");
  let request;
  try { request = JSON.parse(payload); } catch { return response("invalid"); }
  const properties = PropertiesService.getScriptProperties();
  const key = properties.getProperty("TRACKER_API_KEY");
  if (!key || typeof request?.secret !== "string" || !sameKey(key, request.secret)) {
    return response("unauthorized");
  }
  const sheetId = properties.getProperty("TRACKER_SHEET_ID");
  if (!sheetId || typeof Sheets === "undefined") return response("setup");
  if (request.action !== "read" && request.action !== "write") return response("invalid");

  let next;
  if (request.action === "write") {
    try { next = cleanState(request.state); } catch { return response("invalid"); }
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return response("busy");
  try {
    const current = readState(sheetId);
    const currentRevision = revision(current);
    if (request.action === "read") return response("ok", { state: current, revision: currentRevision });
    const nextRevision = revision(next);
    if (nextRevision === currentRevision) return response("ok", { state: next, revision: nextRevision });
    if (request.revision !== currentRevision) {
      return response("conflict", { state: current, revision: currentRevision });
    }
    writeState(sheetId, current, next);
    return response("ok", { state: next, revision: nextRevision });
  } catch {
    return response("setup");
  } finally {
    lock.releaseLock();
  }
}

function revision(state) {
  return Utilities.base64EncodeWebSafe(digest(JSON.stringify(state)));
}

function text(value, max, required = true) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) throw new Error("Invalid text");
  return value;
}

function id(value) {
  if (typeof value !== "string" || !/^[\w-]{1,100}$/.test(value) ||
      value === "all" || value === "unassigned") throw new Error("Invalid ID");
  return value;
}

function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") {
    throw new Error("Invalid date");
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) throw new Error("Invalid date");
  return value;
}

function amount(value, minimum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > MAX_CENTS) throw new Error("Invalid amount");
  return value;
}

function cleanState(value) {
  if (!CURRENCIES.includes(value?.currency) || !Array.isArray(value.cycles) || !Array.isArray(value.expenses) ||
      value.cycles.length > MAX_RECORDS || value.expenses.length > MAX_RECORDS) throw new Error("Invalid tracker data");
  const cycleIds = new Set();
  const cycles = value.cycles.map(item => {
    const cycle = { id: id(item.id), card: text(item.card, 60), start: date(item.start), end: date(item.end) };
    if (cycleIds.has(cycle.id) || cycle.start > cycle.end) throw new Error("Invalid cycle");
    cycleIds.add(cycle.id);
    return cycle;
  });
  const lastEndByCard = new Map();
  for (const cycle of cycles.slice().sort((left, right) => left.start.localeCompare(right.start))) {
    const card = cycle.card.trim().toLocaleLowerCase("en-PH");
    if (lastEndByCard.get(card) >= cycle.start) throw new Error("Overlapping statement cycles");
    lastEndByCard.set(card, cycle.end);
  }
  const expenseIds = new Set();
  const expenses = value.expenses.map(item => {
    const entry = {
      id: id(item.id), description: text(item.description, 100), payer: text(item.payer ?? "", 80, false),
      date: date(item.date), cycleId: item.cycleId ?? null,
      amount: amount(item.amount, 1), received: amount(item.received, 0)
    };
    if (expenseIds.has(entry.id) || entry.received > entry.amount ||
        (entry.cycleId !== null && !cycleIds.has(entry.cycleId))) throw new Error("Invalid expense");
    expenseIds.add(entry.id);
    return entry;
  });
  return { currency: value.currency, expenses, cycles };
}

function readState(sheetId) {
  const result = Sheets.Spreadsheets.Values.batchGet(sheetId, {
    ranges: ["'Statement Cycles'!A:D", "Expenses!A:G", "'Statement Cycles'!G1"],
    valueRenderOption: "UNFORMATTED_VALUE"
  });
  const [cycleRows, expenseRows, currency] = result.valueRanges.map(range => range.values ?? []);
  if (JSON.stringify(cycleRows[0]) !== JSON.stringify(CYCLE_HEADERS) ||
      JSON.stringify(expenseRows[0]) !== JSON.stringify(EXPENSE_HEADERS)) throw new Error("Tracker headers are missing");

  const cycles = cycleRows.slice(1).map(([id, card, start, end]) => ({ id, card, start, end }));
  const expenses = expenseRows.slice(1).map(([id, cycleId, date, description, payer, amount, received]) => ({
    id, cycleId: cycleId || null, date, description, payer: payer || "",
    amount: Math.round(amount * 100), received: Math.round(received * 100)
  }));
  return cleanState({ currency: currency[0]?.[0], cycles, expenses });
}

function cell(value) {
  return {
    userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value }
  };
}

function writeState(sheetId, current, next) {
  const workbook = Sheets.Spreadsheets.get(sheetId, { fields: "sheets(properties(sheetId,title,gridProperties(rowCount)))" });
  const tabs = new Map(workbook.sheets.map(sheet => [sheet.properties.title, sheet.properties]));
  const requests = [];
  function writeRows(tabName, rows, oldCount, columns) {
    const tab = tabs.get(tabName);
    const rowCount = Math.max(oldCount, rows.length) + 1;
    const missing = rowCount - tab.gridProperties.rowCount;
    if (missing > 0) {
      requests.push({ appendDimension: { sheetId: tab.sheetId, dimension: "ROWS", length: missing } });
    }
    requests.push({ updateCells: {
      range: { sheetId: tab.sheetId, startRowIndex: 1, endRowIndex: rowCount,
        startColumnIndex: 0, endColumnIndex: columns },
      rows: rows.map(row => ({ values: row.map(cell) })),
      fields: "userEnteredValue"
    } });
  }
  if (current.cycles.length || next.cycles.length) {
    const rows = next.cycles.map(item => [item.id, item.card, item.start, item.end]);
    writeRows(CYCLE_TAB, rows, current.cycles.length, 4);
  }
  if (current.expenses.length || next.expenses.length) {
    const rows = next.expenses.map(item => [
      item.id, item.cycleId ?? "", item.date, item.description, item.payer, item.amount / 100, item.received / 100
    ]);
    writeRows(EXPENSE_TAB, rows, current.expenses.length, 7);
  }
  requests.push({ updateCells: {
    start: { sheetId: tabs.get(CYCLE_TAB).sheetId, rowIndex: 0, columnIndex: 6 },
    rows: [{ values: [cell(next.currency)] }],
    fields: "userEnteredValue"
  } });
  Sheets.Spreadsheets.batchUpdate({ requests }, sheetId);
}
