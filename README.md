# Expense Tracker

A personal reimbursement tracker for credit card statement cycles. The app uses Philippine pesos by default and Manila time for new expense dates. Google Sheets stores the records, and Vercel runs the private tracker API.

## Connect Google Sheets

1. Create a blank private Google Sheet. Open **Extensions → Apps Script** from that spreadsheet.
2. Paste [google/Code.gs](google/Code.gs) into the editor. Under **Services**, add **Google Sheets API**.
3. Generate two separate random secrets, one for the Apps Script connection and one for signing in to the tracker. A way to generate each secret is `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`.
4. In Apps Script project settings, create the script property `TRACKER_API_KEY` with the first secret. Run `setupTrackerSheet` once from the editor and grant the requested Google permissions. It creates the **Statement Cycles** and **Expenses** tabs.
5. Deploy the script as a **Web app**. Use **Execute as me** and **Who has access: Anyone** so the Vercel server can call it. The script requires the shared secret for every read and write. Keep sharing for the spreadsheet itself private. Copy the deployed URL ending in `/exec`.

Use the tracker to edit records. You can review the expense rows and statement cycles directly in Sheets.

## Deploy on Vercel

Import this repository into a Vercel project using the **Other** framework preset, or use `vercel link` inside the project folder. Add these server-side environment variables in the project settings before the production deployment.

| Variable | Value |
| --- | --- |
| `SHEETS_WEB_APP_URL` | Deployed Google Apps Script URL ending in `/exec` |
| `SHEETS_API_KEY` | The same secret as `TRACKER_API_KEY` in Apps Script |
| `TRACKER_PASSPHRASE` | Your separate sign-in secret |

Run `vercel deploy --prod` or trigger a deployment from the Git integration. Open the deployment and sign in with `TRACKER_PASSPHRASE`. Create an example cycle and expense, verify the rows in Google Sheets, and remove the example expense when finished.

If the Google account does not allow the Apps Script web app access setting, the Vercel function cannot use this Apps Script deployment. Use an account that allows the setting or configure a different Google API authentication method.

## Bring over your existing expenses

From the original tracker, open the browser where your expenses were entered. The [browser backup snippet](google/export-browser-backup.js) downloads the old tracker data as a local JSON file when run in that page's developer console. The snippet reads the tracker storage and creates a local download.

In the Vercel tracker, click **Import backup** and choose that JSON file. Matching record IDs are skipped on repeated imports. In the Vercel tracker you can also use **Download backup** to save a fresh copy.
