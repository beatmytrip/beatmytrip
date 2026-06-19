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

To change the internal notification email, edit this line in `google-apps-script.js`:

```js
const TEAM_EMAIL = "rahul@rheatravels.com";
```

## Apps Script Setup

1. Open the Google Sheet.
2. Go to Extensions > Apps Script.
3. Paste the contents of `google-apps-script.js`.
4. Click Deploy > New deployment.
5. Select type: Web app.
6. Execute as: Me.
7. Who has access: Anyone.
8. Copy the Web app URL.

## Run Backend With Google Sheet Sync

```bash
GOOGLE_SHEETS_WEBHOOK_URL="PASTE_WEB_APP_URL_HERE" node server.js
```

If this URL is not set, leads will still be saved locally in `data/leads/` and `data/leads.csv`.
