const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 4173);
const GOOGLE_SHEETS_WEBHOOK_URL = process.env.GOOGLE_SHEETS_WEBHOOK_URL || "https://script.google.com/macros/s/AKfycbzZi2ElMyeZ6z1oOHAdvGiy9KQfl6UGXwezGAYRGkM7bg7_eMHWlkFLeJ61ZwtlJNNn/exec";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "BeatMyTrip@2026";
const SESSION_COOKIE = "bmt_admin_session";
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, "data");
const LEADS_DIR = path.join(DATA_DIR, "leads");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const sessions = new Map();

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
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (req.method === "POST" && req.url === "/api/quotes") {
      await handleQuoteRequest(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/admin") {
      handleAdminHome(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/login") {
      await handleAdminLogin(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/logout") {
      handleAdminLogout(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/leads") {
      handleAdminLeads(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/admin/leads/") && url.pathname.endsWith("/status")) {
      await handleAdminStatusUpdate(req, res, url);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/admin/uploads/")) {
      handleAdminUpload(req, res, url);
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
  console.log(`Admin dashboard available at http://127.0.0.1:${PORT}/admin`);
});

async function handleQuoteRequest(req, res) {
  const body = await readJson(req);
  const name = String(body.name || "").trim();
  const whatsapp = String(body.whatsapp || "").trim();
  const email = String(body.email || "").trim();
  const quoteType = String(body.quoteType || "").trim();
  const tripCategory = String(body.tripCategory || "").trim();
  const validTripCategories = ["Flight tickets", "Hotel", "Packages", "Tour activities"];

  if (!name || !whatsapp || !email || !isValidEmail(email) || !["upload", "link", "details"].includes(quoteType) || !validTripCategories.includes(tripCategory)) {
    sendJson(res, 400, { error: "Name, WhatsApp number, email, quote type, and booking category are required." });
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
    email,
    bookingLink: String(body.bookingLink || "").trim(),
    travelDetails: String(body.travelDetails || "").trim(),
    pageUrl: String(body.pageUrl || "").trim(),
    uploadedFile,
    status: "new",
  };

  fs.writeFileSync(path.join(LEADS_DIR, `${leadId}.json`), JSON.stringify(lead, null, 2));
  appendLeadIndex(lead);
  const sheetSynced = await appendLeadToGoogleSheet(lead, body.file);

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

async function appendLeadToGoogleSheet(lead, file) {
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
      file: file && file.data ? {
        name: file.name || (lead.uploadedFile ? lead.uploadedFile.originalName : "quote-file"),
        type: file.type || (lead.uploadedFile ? lead.uploadedFile.type : "application/octet-stream"),
        data: file.data,
      } : null,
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

function handleAdminHome(req, res) {
  if (!isAdminAuthenticated(req)) {
    sendHtml(res, 200, renderAdminLogin());
    return;
  }

  sendHtml(res, 200, renderAdminDashboard());
}

async function handleAdminLogin(req, res) {
  const body = await readForm(req);
  const password = String(body.password || "");

  if (password !== ADMIN_PASSWORD) {
    sendHtml(res, 401, renderAdminLogin("Incorrect password. Please try again."));
    return;
  }

  const token = crypto.randomBytes(24).toString("hex");
  sessions.set(token, { createdAt: Date.now() });
  redirect(res, "/admin", {
    "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
  });
}

function handleAdminLogout(req, res) {
  const token = getCookie(req, SESSION_COOKIE);
  if (token) sessions.delete(token);
  redirect(res, "/admin", {
    "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  });
}

function handleAdminLeads(req, res) {
  if (!isAdminAuthenticated(req)) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }

  const leads = listLeads();
  sendJson(res, 200, { leads });
}

async function handleAdminStatusUpdate(req, res, url) {
  if (!isAdminAuthenticated(req)) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }

  const leadId = decodeURIComponent(url.pathname.split("/")[4] || "");
  const body = await readJson(req);
  const status = String(body.status || "").trim();
  const allowedStatuses = ["new", "reviewing", "quoted", "closed"];

  if (!allowedStatuses.includes(status)) {
    sendJson(res, 400, { error: "Invalid status" });
    return;
  }

  const leadPath = path.join(LEADS_DIR, `${sanitizeLeadId(leadId)}.json`);
  if (!fs.existsSync(leadPath)) {
    sendJson(res, 404, { error: "Lead not found" });
    return;
  }

  const lead = JSON.parse(fs.readFileSync(leadPath, "utf8"));
  lead.status = status;
  lead.updatedAt = new Date().toISOString();
  fs.writeFileSync(leadPath, JSON.stringify(lead, null, 2));

  sendJson(res, 200, { ok: true, lead });
}

function handleAdminUpload(req, res, url) {
  if (!isAdminAuthenticated(req)) {
    sendText(res, 401, "Unauthorized");
    return;
  }

  const fileName = sanitizeFileName(path.basename(decodeURIComponent(url.pathname.replace("/admin/uploads/", ""))));
  const filePath = path.join(UPLOADS_DIR, fileName);

  if (!filePath.startsWith(UPLOADS_DIR) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "File not found");
    return;
  }

  const type = MIME_TYPES[path.extname(filePath)] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type });
  fs.createReadStream(filePath).pipe(res);
}

function listLeads() {
  if (!fs.existsSync(LEADS_DIR)) return [];

  return fs.readdirSync(LEADS_DIR)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(LEADS_DIR, file), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function isAdminAuthenticated(req) {
  const token = getCookie(req, SESSION_COOKIE);
  return Boolean(token && sessions.has(token));
}

function getCookie(req, name) {
  const cookieHeader = req.headers.cookie || "";
  const cookies = cookieHeader.split(";").map((cookie) => cookie.trim());
  const match = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : "";
}

function renderAdminLogin(error = "") {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BeatMyTrip Admin Login</title>
  <style>${adminStyles()}</style>
</head>
<body class="admin-login-page">
  <main class="login-card">
    <img src="/assets/header-logo.png" alt="BeatMyTrip" />
    <h1>Admin Login</h1>
    <p>Sign in to view and manage quote requests.</p>
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}
    <form method="post" action="/admin/login">
      <label>
        Password
        <input type="password" name="password" required autofocus />
      </label>
      <button type="submit">Login</button>
    </form>
  </main>
</body>
</html>`;
}

function renderAdminDashboard() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BeatMyTrip Admin Dashboard</title>
  <style>${adminStyles()}</style>
</head>
<body>
  <header class="admin-header">
    <img src="/assets/header-logo.png" alt="BeatMyTrip" />
    <div>
      <h1>Quote Requests</h1>
      <p>Manage customer leads from BeatMyTrip.</p>
    </div>
    <form method="post" action="/admin/logout">
      <button type="submit" class="ghost">Logout</button>
    </form>
  </header>

  <main class="admin-shell">
    <section class="toolbar">
      <input id="search" type="search" placeholder="Search name, phone, category, lead ID..." />
      <select id="statusFilter">
        <option value="">All statuses</option>
        <option value="new">New</option>
        <option value="reviewing">Reviewing</option>
        <option value="quoted">Quoted</option>
        <option value="closed">Closed</option>
      </select>
    </section>
    <section id="leadList" class="lead-list">Loading leads...</section>
  </main>

  <script>
    const statusLabels = {
      new: "New",
      reviewing: "Reviewing",
      quoted: "Quoted",
      closed: "Closed",
    };
    let leads = [];

    const leadList = document.querySelector("#leadList");
    const search = document.querySelector("#search");
    const statusFilter = document.querySelector("#statusFilter");

    search.addEventListener("input", renderLeads);
    statusFilter.addEventListener("change", renderLeads);

    loadLeads();

    async function loadLeads() {
      const response = await fetch("/api/admin/leads");
      const data = await response.json();
      leads = data.leads || [];
      renderLeads();
    }

    function renderLeads() {
      const term = search.value.trim().toLowerCase();
      const status = statusFilter.value;
      const filtered = leads.filter((lead) => {
        const haystack = [
          lead.leadId,
          lead.name,
          lead.whatsapp,
          lead.email,
          lead.quoteType,
          lead.tripCategory,
          lead.bookingLink,
          lead.travelDetails,
          lead.status,
        ].join(" ").toLowerCase();
        return (!term || haystack.includes(term)) && (!status || lead.status === status);
      });

      if (!filtered.length) {
        leadList.innerHTML = '<div class="empty">No quote requests found.</div>';
        return;
      }

      leadList.innerHTML = renderLeadTable(filtered);
      document.querySelectorAll("[data-status]").forEach((select) => {
        select.addEventListener("change", updateStatus);
      });
    }

    function renderLeadTable(filtered) {
      return '<div class="table-wrap"><table class="lead-table">' +
        '<thead><tr>' +
          '<th>Created</th>' +
          '<th>Lead</th>' +
          '<th>Category</th>' +
          '<th>Type</th>' +
          '<th>Contact</th>' +
          '<th>Quote Details</th>' +
          '<th>File/Link</th>' +
          '<th>Status</th>' +
        '</tr></thead>' +
        '<tbody>' + filtered.map(renderLeadRow).join("") + '</tbody>' +
      '</table></div>';
    }

    function renderLeadRow(lead) {
      const created = lead.createdAt ? new Date(lead.createdAt).toLocaleString() : "";
      const uploadLink = lead.uploadedFile
        ? '<a class="file-link" href="/admin/uploads/' + encodeURIComponent(lead.uploadedFile.storedName) + '" target="_blank">Open file</a>'
        : '<span class="muted">No file</span>';
      const bookingLink = lead.bookingLink
        ? '<a class="file-link" href="' + escapeHtml(lead.bookingLink) + '" target="_blank">Open link</a>'
        : "";
      return '<tr>' +
        '<td data-label="Created">' + escapeHtml(created) + '</td>' +
        '<td data-label="Lead"><strong>' + escapeHtml(lead.name || "Unnamed") + '</strong><span class="lead-id">' + escapeHtml(lead.leadId || "") + '</span></td>' +
        '<td data-label="Category">' + escapeHtml(lead.tripCategory || "-") + '</td>' +
        '<td data-label="Type">' + escapeHtml(lead.quoteType || "-") + '</td>' +
        '<td data-label="Contact"><a href="https://wa.me/91' + escapeHtml(lead.whatsapp || "") + '" target="_blank">' + escapeHtml(lead.whatsapp || "") + '</a><span class="lead-id">' + escapeHtml(lead.email || "-") + '</span></td>' +
        '<td data-label="Quote Details"><p class="details-cell">' + escapeHtml(lead.travelDetails || "-") + '</p></td>' +
        '<td data-label="File/Link">' + uploadLink + (bookingLink ? '<br>' + bookingLink : '') + '</td>' +
        '<td data-label="Status"><label class="status-control"><span>Update Status</span>' +
          '<select data-status="' + escapeHtml(lead.leadId || "") + '">' +
            Object.keys(statusLabels).map((key) => '<option value="' + key + '"' + (lead.status === key ? " selected" : "") + '>' + statusLabels[key] + '</option>').join("") +
          '</select>' +
          '<small data-status-message="' + escapeHtml(lead.leadId || "") + '"></small>' +
        '</label></td>' +
      '</tr>';
    }

    async function updateStatus(event) {
      const leadId = event.target.dataset.status;
      const message = document.querySelector('[data-status-message="' + leadId + '"]');
      if (message) message.textContent = "Saving...";
      const response = await fetch('/api/admin/leads/' + encodeURIComponent(leadId) + '/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: event.target.value }),
      });
      if (!response.ok) {
        if (message) message.textContent = "Could not save";
        return;
      }
      const lead = leads.find((item) => item.leadId === leadId);
      if (lead) lead.status = event.target.value;
      if (message) {
        message.textContent = "Saved";
        setTimeout(() => { message.textContent = ""; }, 1600);
      }
    }

    function escapeHtml(value) {
      return String(value || "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      }[char]));
    }
  </script>
</body>
</html>`;
}

function adminStyles() {
  return `
    * { box-sizing: border-box; }
    body { margin: 0; color: #11100f; background: #f3f4f6; font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    a { color: inherit; }
    button, input, select { font: inherit; }
    .admin-login-page { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .login-card { width: min(100%, 430px); padding: 34px; background: #fff; border: 1px solid #d9dde3; border-radius: 14px; box-shadow: 0 24px 70px rgba(17,16,15,.13); }
    .login-card img, .admin-header img { width: 220px; height: auto; display: block; }
    h1 { margin: 22px 0 8px; font-size: 2rem; }
    p { color: #605d56; line-height: 1.55; }
    label { display: grid; gap: 8px; margin-top: 20px; color: #605d56; font-weight: 800; }
    input, select { width: 100%; min-height: 46px; padding: 0 14px; background: #fff; border: 1px solid #d9dde3; border-radius: 8px; }
    button { min-height: 46px; padding: 0 18px; border: 0; border-radius: 8px; color: #fff; background: #11100f; font-weight: 900; cursor: pointer; }
    .login-card button { width: 100%; margin-top: 18px; }
    .error { padding: 12px; margin-top: 16px; color: #8a1f1f; background: #fff0f0; border: 1px solid #f3cccc; border-radius: 8px; font-weight: 800; }
    .admin-header { display: grid; grid-template-columns: auto 1fr auto; gap: 24px; align-items: center; padding: 24px clamp(20px, 5vw, 70px); background: #fff; border-bottom: 1px solid #d9dde3; }
    .admin-header h1 { margin: 0 0 4px; }
    .admin-header p { margin: 0; }
    .ghost { color: #11100f; background: #eef1f5; border: 1px solid #d9dde3; }
    .admin-shell { padding: 28px clamp(20px, 5vw, 70px) 60px; }
    .toolbar { display: grid; grid-template-columns: 1fr 220px; gap: 14px; margin-bottom: 18px; }
    .lead-list { display: grid; gap: 16px; }
    .table-wrap { overflow-x: auto; background: #fff; border: 1px solid #d9dde3; border-radius: 12px; box-shadow: 0 18px 42px rgba(17,16,15,.08); }
    .lead-table { width: 100%; min-width: 1120px; border-collapse: collapse; }
    .lead-table th, .lead-table td { padding: 14px 12px; text-align: left; vertical-align: top; border-bottom: 1px solid #e7ebf0; }
    .lead-table th { color: #605d56; background: #eef1f5; font-size: .78rem; font-weight: 900; text-transform: uppercase; white-space: nowrap; }
    .lead-table tr:last-child td { border-bottom: 0; }
    .lead-table strong { display: block; margin-bottom: 4px; font-size: .98rem; }
    .lead-id, .muted { display: block; color: #605d56; font-size: .8rem; font-weight: 800; overflow-wrap: anywhere; }
    .details-cell { max-width: 260px; margin: 0; color: #11100f; line-height: 1.45; }
    .status-control { display: grid; gap: 6px; min-width: 170px; margin: 0; color: #605d56; font-weight: 900; }
    .status-control span { color: #11100f; font-size: .82rem; text-transform: uppercase; }
    .status-control select { width: 100%; min-height: 42px; font-weight: 900; background: #eef1f5; }
    .status-control small { min-height: 16px; color: #4f821c; font-size: .78rem; font-weight: 900; }
    .file-link { font-weight: 900; }
    .empty { padding: 30px; text-align: center; color: #605d56; background: #fff; border: 1px solid #d9dde3; border-radius: 12px; }
    @media (max-width: 900px) { .admin-header, .toolbar { grid-template-columns: 1fr; } .admin-header img { width: 190px; } .lead-table { min-width: 0; } .lead-table thead { display: none; } .lead-table, .lead-table tbody, .lead-table tr, .lead-table td { display: block; width: 100%; } .lead-table tr { padding: 14px; border-bottom: 1px solid #d9dde3; } .lead-table td { display: grid; grid-template-columns: 130px 1fr; gap: 10px; padding: 10px 0; border-bottom: 0; } .lead-table td::before { content: attr(data-label); color: #605d56; font-size: .78rem; font-weight: 900; text-transform: uppercase; } .status-control { width: 100%; } .details-cell { max-width: none; } }
  `;
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        req.destroy();
        reject(new Error("Request too large"));
      }
    });
    req.on("end", () => {
      const params = new URLSearchParams(body);
      resolve(Object.fromEntries(params.entries()));
    });
    req.on("error", reject);
  });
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

function sendHtml(res, status, html) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { ...headers, Location: location });
  res.end();
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  }[char]));
}

function createLeadId() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `BMT-${date}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function sanitizeFileName(name) {
  return String(name).replace(/[^a-z0-9._-]/gi, "_").slice(0, 120);
}

function sanitizeLeadId(leadId) {
  return String(leadId).replace(/[^A-Z0-9-]/gi, "").slice(0, 80);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email));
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
