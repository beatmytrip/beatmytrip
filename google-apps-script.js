const SHEET_NAME = "Leads";

function doPost(e) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getOrCreateSheet(spreadsheet);
  const data = JSON.parse(e.postData.contents || "{}");

  ensureHeader(sheet);

  sheet.appendRow([
    data.createdAt || new Date().toISOString(),
    data.leadId || "",
    data.quoteType || "",
    data.tripCategory || "",
    data.name || "",
    data.whatsapp || "",
    data.email || "",
    data.bookingLink || "",
    data.travelDetails || "",
    data.uploadedFile || "",
    data.status || "new",
    data.pageUrl || "",
  ]);

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(spreadsheet) {
  return spreadsheet.getSheetByName(SHEET_NAME) || spreadsheet.insertSheet(SHEET_NAME);
}

function ensureHeader(sheet) {
  if (sheet.getLastRow() > 0) return;

  sheet.appendRow([
    "Created At",
    "Lead ID",
    "Quote Type",
    "Trip Category",
    "Name",
    "WhatsApp",
    "Email",
    "Booking Link",
    "Travel Details",
    "Uploaded File",
    "Status",
    "Page URL",
  ]);
}
