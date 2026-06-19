const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 4173);
const GOOGLE_SHEETS_WEBHOOK_URL = process.env.GOOGLE_SHEETS_WEBHOOK_URL || "";
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, "data");
const LEADS_DIR = path.join(DATA_DIR, "leads");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

for (const dir of [DATA_DIR, LEADS_DIR, UPLOADS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/quotes") {
      await handleQuoteRequest(req, res);
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res);
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    sendJson(res, 500, { error: "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`BeatMyTrip backend running at http://127.0.0.1:${PORT}`);
});

async function handleQuoteRequest(req, res) {
  const body = await readJson(req);
  const name = String(body.name || "").trim();
  const whatsapp = String(body.whatsapp || "").trim();
  const quoteType = String(body.quoteType || "").trim();
  const tripCategory = String(body.tripCategory || "").trim();
  const validTripCategories = ["Flight tickets", "Hotel", "Packages", "Tour activities"];

  if (!name || !whatsapp || !["upload", "link", "details"].includes(quoteType) || !validTripCategories.includes(tripCategory)) {
    sendJson(res, 400, { error: "Name, WhatsApp number, quote type, and booking category are required." });
    return;
  }

  if (quoteType === "link" && !String(body.bookingLink || "").trim()) {
    sendJson(res, 400, { error: "Booking link is required." });
    return;
  }

  if (quoteType === "upload" && !(body.file && body.file.data)) {
    sendJson(res, 400, { error: "Quote screenshot or PDF is required." });
    return;
  }

  if (quoteType === "details" && !String(body.travelDetails || "").trim()) {
    sendJson(res, 400, { error: "Travel details are required." });
    return;
  }

  const leadId = createLeadId();
  let uploadedFile = null;

  if (body.file && body.file.data) {
    uploadedFile = saveUploadedFile(leadId, body.file);
  }

  const lead = {
    leadId,
    createdAt: new Date().toISOString(),
    quoteType,
    tripCategory,
    name,
    whatsapp,
    email: String(body.email || "").trim(),
    bookingLink: String(body.bookingLink || "").trim(),
    travelDetails: String(body.travelDetails || "").trim(),
    pageUrl: String(body.pageUrl || "").trim(),
    uploadedFile,
    status: "new",
  };

  fs.writeFileSync(path.join(LEADS_DIR, `${leadId}.json`), JSON.stringify(lead, null, 2));
  appendLeadIndex(lead);
  const sheetSynced = await appendLeadToGoogleSheet(lead);

  sendJson(res, 201, { ok: true, leadId, sheetSynced });
}

function saveUploadedFile(leadId, file) {
  const safeName = sanitizeFileName(file.name || "quote-file");
  const extension = path.extname(safeName) || guessExtension(file.type);
  const fileName = `${leadId}${extension}`;
  const filePath = path.join(UPLOADS_DIR, fileName);
  const buffer = Buffer.from(String(file.data), "base64");

  if (buffer.length > 10 * 1024 * 1024) {
    throw new Error("Uploaded file is too large.");
  }

  fs.writeFileSync(filePath, buffer);

  return {
    originalName: safeName,
    storedName: fileName,
    type: String(file.type || "application/octet-stream"),
    size: buffer.length,
    path: path.relative(__dirname, filePath),
  };
}

function appendLeadIndex(lead) {
  const indexPath = path.join(DATA_DIR, "leads.csv");
  const isNew = !fs.existsSync(indexPath);
  const row = [
    lead.createdAt,
    lead.leadId,
    lead.quoteType,
    lead.tripCategory,
    lead.name,
    lead.whatsapp,
    lead.email,
    lead.bookingLink,
    lead.uploadedFile ? lead.uploadedFile.path : "",
  ].map(csvCell).join(",");

  if (isNew) {
    fs.writeFileSync(indexPath, "createdAt,leadId,quoteType,tripCategory,name,whatsapp,email,bookingLink,uploadedFile\n");
  }

  fs.appendFileSync(indexPath, `${row}\n`);
}

async function appendLeadToGoogleSheet(lead) {
  if (!GOOGLE_SHEETS_WEBHOOK_URL) {
    return false;
  }

  const response = await fetch(GOOGLE_SHEETS_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      createdAt: lead.createdAt,
      leadId: lead.leadId,
      quoteType: lead.quoteType,
      tripCategory: lead.tripCategory,
      name: lead.name,
      whatsapp: lead.whatsapp,
      email: lead.email,
      bookingLink: lead.bookingLink,
      travelDetails: lead.travelDetails,
      uploadedFile: lead.uploadedFile ? lead.uploadedFile.path : "",
      status: lead.status,
      pageUrl: lead.pageUrl,
    }),
  });

  if (!response.ok) {
    throw new Error("Could not sync lead to Google Sheets.");
  }

  return true;
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, `http://127.0.0.1:${PORT}`).pathname);
  const requestedPath = urlPath === "/" ? "/index.html" : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));

  if (!filePath.startsWith(PUBLIC_DIR) || filePath.includes(`${path.sep}data${path.sep}`)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "Not found");
    return;
  }

  const type = MIME_TYPES[path.extname(filePath)] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type });

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  fs.createReadStream(filePath).pipe(res);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 15 * 1024 * 1024) {
        req.destroy();
        reject(new Error("Request too large"));
      }
    });

    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (error) {
        reject(error);
      }
    });

    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function createLeadId() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `BMT-${date}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function sanitizeFileName(name) {
  return String(name).replace(/[^a-z0-9._-]/gi, "_").slice(0, 120);
}

function guessExtension(type) {
  if (type === "application/pdf") return ".pdf";
  if (type === "image/png") return ".png";
  if (type === "image/webp") return ".webp";
  return ".jpg";
}

function csvCell(value) {
  return `"${String(value || "").replaceAll('"', '""')}"`;
}
