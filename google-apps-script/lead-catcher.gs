/**
 * FixAFlood lead catcher (Google Apps Script web app)
 * Receives every lead from fixaflood.com (AI assistant + contractor applications),
 * logs it to this Google Sheet, saves customer photos to Drive, and emails the right people.
 *
 * Setup: Google Sheet -> Extensions -> Apps Script -> paste this file -> Deploy -> New deployment
 *        -> Web app, Execute as: Me, Who has access: Anyone -> copy the /exec URL into assets/config.js (LEAD_URL).
 */

// ===== EDIT THESE =====
const NOTIFY_ALL = "leads@fixaflood.com";                 // gets a copy of every customer lead
const PARTNERS_TO = "partners@fixaflood.com";             // gets contractor territory applications
// Licensed territories: ZIP3 prefixes -> provider dispatch email (add licensees here as you sell territories)
const TERRITORIES = [
  { name: "SF Bay Area (Allied Restoration Company)", email: "dispatch@teamallied.co",
    zip3: ["940","941","943","944","945","946","947","948","949","950","951","954"] },
];
// ======================

function doPost(e) {
  const d = JSON.parse(e.postData.contents || "{}");
  if ((d.company_website || "").trim()) return ok_();            // honeypot = bot
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const id = "FAF-" + new Date().getTime().toString(36).toUpperCase();
  if (d.form === "territory") return territory_(ss, d, id);
  return lead_(ss, d, id);
}

function lead_(ss, d, id) {
  const c = d.contact || {};
  const zip = String(d.zip || "");
  const t = TERRITORIES.find(x => x.zip3.indexOf(zip.slice(0, 3)) > -1);
  const photoLink = savePhotos_(id, (d.photos || []).concat(d.frames || []));
  const answers = Object.keys(d.answers || {}).map(k => k + ": " + d.answers[k]).join("\n");
  const row = {
    "Received": new Date(), "Lead ID": id, "Routed to": t ? t.name : "UNSOLD TERRITORY",
    "Damage type": d.damageType || "", "First name": c.firstName || "", "Last name": c.lastName || "",
    "Phone": c.phone || "", "Email": c.email || "", "Address": c.address || "", "ZIP": zip,
    "Answers": answers, "Description": d.description || "", "Photos": photoLink,
    "Consent": c.consent ? "YES " + (c.consentAt || "") : "NO", "Page": d.page || "",
  };
  append_(ss, "Leads", row);
  const to = [NOTIFY_ALL].concat(t ? [t.email] : []).join(",");
  const subject = "FixAFlood lead: " + (d.damageType || "damage") + " | " + zip + (t ? "" : " | UNSOLD TERRITORY");
  const body = Object.keys(row).map(k => k + ": " + row[k]).join("\n") + "\n\nCall this customer now. Speed wins the job.";
  MailApp.sendEmail({ to: to, subject: subject, body: body, replyTo: c.email || NOTIFY_ALL, name: "FixAFlood Leads" });
  return ok_(id);
}

function territory_(ss, d, id) {
  const row = {
    "Received": new Date(), "App ID": id, "Company": d.company || "", "Name": d.name || "", "Title": d.title || "",
    "Email": d.email || "", "Phone": d.phone || "", "Website": d.website || "",
    "Territories": [].concat(d.territories || []).join(", "), "License #": d.license_number || "",
    "Years": d.years || "", "IICRC": d.iicrc || "", "24/7 dispatch": d.dispatch247 || "", "Notes": d.notes || "",
    "Source": (d.utm_source || "") + " / " + (d.utm_campaign || ""), "Page": d.page_url || "",
  };
  append_(ss, "Territory Applications", row);
  MailApp.sendEmail({ to: PARTNERS_TO, subject: "Territory application: " + row.Company + " -> " + row.Territories,
    body: Object.keys(row).map(k => k + ": " + row[k]).join("\n"), replyTo: d.email || PARTNERS_TO, name: "FixAFlood Partners" });
  return ok_(id);
}

function append_(ss, tab, row) {
  const sh = ss.getSheetByName(tab) || ss.insertSheet(tab);
  if (sh.getLastRow() === 0) { sh.appendRow(Object.keys(row)); sh.setFrozenRows(1); }
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(head.map(h => row[h] !== undefined ? row[h] : ""));
}

function savePhotos_(id, list) {
  if (!list.length) return "";
  const root = folder_(DriveApp.getRootFolder(), "FixAFlood lead photos");
  const f = root.createFolder(id);
  list.slice(0, 12).forEach((p, i) => {
    const m = String(p.data || p).match(/^data:([^;]+);base64,(.+)$/);
    if (m) f.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], id + "-" + (i + 1) + ".jpg"));
  });
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return f.getUrl();
}

function folder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function ok_(id) {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, leadId: id || "" })).setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor to approve permissions and send yourself a test email.
function testSetup() {
  doPost({ postData: { contents: JSON.stringify({ damageType: "water", zip: "94110", contact: { firstName: "Test", lastName: "Lead", phone: "4155550100", email: "", consent: true }, description: "Setup test", page: "test" }) } });
}
