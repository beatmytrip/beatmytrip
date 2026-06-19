const SHEET_NAME = "Leads";
const TEAM_EMAIL = "rahul@rheatravels.com";
const DRIVE_FOLDER_ID = "1z1eH5irayA6aRUr7em05trjxy86yGvlo";

function doPost(e) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getOrCreateSheet(spreadsheet);
  const data = JSON.parse(e.postData.contents || "{}");

  ensureHeader(sheet);

  let uploadedFileInfo = data.uploadedFile || "";

  if (data.file && data.file.data) {
    uploadedFileInfo = saveFileToDrive(data.leadId, data.file);
    data.uploadedFile = uploadedFileInfo;
  }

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
    uploadedFileInfo,
    data.status || "new",
    data.pageUrl || "",
  ]);

  sendTeamNotification(data);
  sendCustomerConfirmation(data);

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, uploadedFile: uploadedFileInfo }))
    .setMimeType(ContentService.MimeType.JSON);
}

function saveFileToDrive(leadId, file) {
  try {
    const folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
    const decoded = Utilities.base64Decode(file.data);
    const safeName = String(file.name || "upload").replace(/[^\w.\- ]/g, "_");
    const blob = Utilities.newBlob(
      decoded,
      file.type || "application/octet-stream",
      `${leadId}-${safeName}`
    );
    const driveFile = folder.createFile(blob);
    driveFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return driveFile.getUrl();
  } catch (err) {
    return "Upload failed: " + err.message;
  }
}

function sendTeamNotification(data) {
  const subject = `New BeatMyTrip Lead: ${data.name || "Customer"} - ${data.tripCategory || "Travel Quote"}`;
  const body = [
    "New quote request received.",
    "",
    `Lead ID: ${data.leadId || ""}`,
    `Created At: ${data.createdAt || ""}`,
    `Name: ${data.name || ""}`,
    `WhatsApp: ${data.whatsapp || ""}`,
    `Email: ${data.email || ""}`,
    `Trip Category: ${data.tripCategory || ""}`,
    `Quote Type: ${data.quoteType || ""}`,
    `Booking Link: ${data.bookingLink || ""}`,
    `Uploaded File: ${data.uploadedFile || ""}`,
    "",
    "Travel Details:",
    data.travelDetails || "",
  ].join("\n");

  MailApp.sendEmail(TEAM_EMAIL, subject, body);
}

function sendCustomerConfirmation(data) {
  if (!data.email) return;

  const subject = `BeatMyTrip query submitted - ${data.leadId || "Quote Request"}`;
  const body = [
    `Hi ${data.name || "there"},`,
    "",
    "Thank you for sharing your travel quote with BeatMyTrip.",
    "",
    `Your query has been submitted successfully. Reference ID: ${data.leadId || ""}`,
    "",
    "Our travel experts will review your quote and contact you on WhatsApp with the best possible offer.",
    "",
    "Regards,",
    "Team BeatMyTrip",
    "Powered by Rhea Travels",
  ].join("\n");

  MailApp.sendEmail(data.email, subject, body);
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

function testWrite() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getOrCreateSheet(spreadsheet);
  ensureHeader(sheet);
  sheet.appendRow(["TEST", "TEST123", "test", "test", "Test Name", "1234567890", "", "", "", "", "new", ""]);
}
