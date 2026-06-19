# Google Sheets Lead Setup

Create a Google Sheet named:

```text
BeatMyTrip Leads
```

Inside it, create or keep a tab named:

```text
Leads
```

The backend sends these columns:

```text
Created At, Lead ID, Quote Type, Trip Category, Name, WhatsApp, Email, Booking Link, Travel Details, Uploaded File, Status, Page URL
```

The Apps Script also sends:

- An internal lead notification to `rahul@rheatravels.com`
- A customer confirmation email to the email entered in the form
- Uploaded screenshots/PDFs to your Google Drive folder

To change the internal notification email, edit this line in `google-apps-script.js`:

```js
const TEAM_EMAIL = "rahul@rheatravels.com";
```

The uploaded quote files are saved inside this Google Drive folder:

```js
const DRIVE_FOLDER_ID = "1z1eH5irayA6aRUr7em05trjxy86yGvlo";
```

If you want to use a different folder later, open that folder in Google Drive, copy the long ID from the URL, and replace only the value inside the quotes.

## Apps Script Setup

1. Open the Google Sheet.
2. Go to Extensions > Apps Script.
3. Paste the contents of `google-apps-script.js`.
4. Click Save.
5. Run `testWrite` once from Apps Script.
6. Google will ask for permission. Allow access for Google Sheets, Google Drive, and email sending.
7. Click Deploy > New deployment.
8. Select type: Web app.
9. Execute as: Me.
10. Who has access: Anyone.
11. Copy the Web app URL.

## Run Backend With Google Sheet Sync

```bash
GOOGLE_SHEETS_WEBHOOK_URL="PASTE_WEB_APP_URL_HERE" node server.js
```

If this URL is not set, leads will still be saved locally in `data/leads/` and `data/leads.csv`.
