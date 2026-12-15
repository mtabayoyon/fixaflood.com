/**
 * FixAFlood lead catcher (Google Apps Script web app)
 * Receives every lead from fixaflood.com (AI assistant + contractor applications),
 * logs it to this Google Sheet, saves customer photos to Drive, and emails the right people.
 *
 * Also sells territories: Stripe Checkout (one company per territory per year), live sold/open status for the
 * website map, and lead routing to each paying licensee.
 *
 * Setup: Google Sheet -> Extensions -> Apps Script -> paste this file -> Deploy -> New deployment
 *        -> Web app, Execute as: Me, Who has access: Anyone -> copy the /exec URL into assets/config.js (LEAD_URL).
 * Stripe: Project Settings -> Script properties -> add STRIPE_SECRET_KEY (never put the key in this file).
 * Database: Project Settings -> Script properties -> add SUPABASE_SECRET_KEY (Supabase > Project Settings > API Keys > secret key).
 *   With it set, territory prices, sales and lead routing come from the FixAFlood admin dashboard (fixaflood.com/admin)
 *   instead of the Territory Sales tab. Without it, everything keeps using the tab.
 */

// ===== EDIT THESE =====
const NOTIFY_ALL = "leads@fixaflood.com";                 // gets a copy of every customer lead
const PARTNERS_TO = "partners@fixaflood.com";             // gets contractor territory applications
// Licensed territories: ZIP3 prefixes -> provider dispatch email (add licensees here as you sell territories)
const TERRITORIES = [
  { name: "SF Bay Area (Allied Restoration Company)", email: "dispatch@teamallied.co", company: "allied-restoration-company",
    zip3: ["940","941","943","944","945","946","947","948","949","950","951","954"] },
];
const SITE = "https://fixaflood.com";
const SALES_TAB = "Territory Sales";
const SUPABASE_URL = "https://ndmpnrolasnmififwhah.supabase.co";
const KEEP_SHEET_COPY = true;   // also log leads to the Leads tab while moving to the database; set false to stop
// ======================

function doPost(e) {
  const d = JSON.parse(e.postData.contents || "{}");
  if (d.object === "event" && d.type) return stripeEvent_(d);   // Stripe webhook
  if ((d.company_website || "").trim()) return ok_();            // honeypot = bot
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const id = "FAF-" + new Date().getTime().toString(36).toUpperCase();
  if (d.form === "territory") return territory_(ss, d, id);
  if (d.form === "claim") return claim_(ss, d, id);
  if (d.form === "listing") return listing_(ss, d, id);
  return lead_(ss, d, id);
}

function lead_(ss, d, id) {
  const c = d.contact || {};
  const zip = String(d.zip || "");
  const t = TERRITORIES.concat(soldRoutes_(ss)).find(x => x.zip3.indexOf(zip.slice(0, 3)) > -1);
  const photoLink = savePhotos_(id, (d.photos || []).concat(d.frames || []));
  const answers = Object.keys(d.answers || {}).map(k => k + ": " + d.answers[k]).join("\n");
  const row = {
    "Received": new Date(), "Lead ID": id, "Routed to": t ? t.name : "UNSOLD TERRITORY",
    "Damage type": d.damageType || "", "First name": c.firstName || "", "Last name": c.lastName || "",
    "Phone": c.phone || "", "Email": c.email || "", "Address": c.address || "", "ZIP": zip,
    "Answers": answers, "Description": d.description || "", "Photos": photoLink,
    "Consent": c.consent ? "YES " + (c.consentAt || "") : "NO", "Page": d.page || "",
  };
  if (!useDb_() || KEEP_SHEET_COPY) append_(ss, "Leads", row);
  if (useDb_()) {
    try { saveLeadToDb_(id, d, c, zip, t, answers, photoLink, row); }
    catch (err) { console.error(err); MailApp.sendEmail(NOTIFY_ALL, "FixAFlood: lead " + id + " not saved to database", String(err)); }
  }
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
  if (!useDb_() || KEEP_SHEET_COPY) append_(ss, "Territory Applications", row);
  if (useDb_()) dbForm_("territory_application", id, row);
  MailApp.sendEmail({ to: PARTNERS_TO, subject: "Territory application: " + row.Company + " -> " + row.Territories,
    body: Object.keys(row).map(k => k + ": " + row[k]).join("\n"), replyTo: d.email || PARTNERS_TO, name: "FixAFlood Partners" });
  return ok_(id);
}

function append_(ss, tab, row) {
  const sh = ss.getSheetByName(tab) || ss.insertSheet(tab);
  if (sh.getLastRow() === 0) { sh.appendRow(Object.keys(row)); sh.setFrozenRows(1); }
  let head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const missing = Object.keys(row).filter(k => head.indexOf(k) < 0);   // new fields get their own column
  if (missing.length) { sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight("bold"); head = head.concat(missing); }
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


// ================= Territory sales (Stripe) =================
const H = ["Territory ID", "City", "State", "Tier", "Price per year", "Status", "Pending until", "Checkout session",
  "Company", "Contact name", "Email", "Phone", "Paid on", "Renews on", "Stripe subscription", "Lead email", "ZIP3s",
  "Listing ID", "Website", "Notes"];
const CLAIMS_TAB = "Directory Claims";

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === "status") return json_(status_());
  if (p.action === "checkout") {
    let t = p.t;
    if (!t && p.city && p.st) { try { t = ensureTerritory_(p.city, p.st); } catch (err) { return json_({ error: err.message }); } }
    const r = checkout_(t, p.l);
    if (p.format === "json") return json_(r);
    const to = r.url || (SITE + "/territories/?unavailable=" + encodeURIComponent(p.t || ""));
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">' + (r.url ? "Opening secure checkout..." : (r.error || "Not available.")) +
      ' <a href="' + to + '" target="_top">Continue</a></p><script>window.top.location.href=' + JSON.stringify(to) + '</script>');
  }
  if (p.action === "confirm") return json_(confirm_(p.session_id));
  if (p.action === "unsub") return unsubscribe_(p.e, p.k);
  return json_({ ok: true });
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ----- Database (Supabase) layer: same shape as the sheet, so the sales code works with either -----
const DB_COLS = { "Territory ID": "slug", "City": "city", "State": "state", "Tier": "tier", "Price per year": "price_annual",
  "Status": "status", "Pending until": "pending_until", "Checkout session": "checkout_session", "Company": "company_name",
  "Contact name": "contact_name", "Email": "contact_email", "Phone": "contact_phone", "Paid on": "paid_on", "Renews on": "renews_on",
  "Stripe subscription": "stripe_subscription", "Lead email": "lead_email", "ZIP3s": "zip3", "Listing ID": "listing_id",
  "Website": "website", "Notes": "notes" };
const TO_SHEET_STATUS = { available: "Available", pending: "Pending", verifying: "Verifying", sold: "Sold", house: "House",
  reserved: "Reserved", paused: "Paused" };

function dbKey_() { return PropertiesService.getScriptProperties().getProperty("SUPABASE_SECRET_KEY"); }
function useDb_() { return !!dbKey_(); }
function where_() { return useDb_() ? "the admin dashboard (" + SITE + "/admin/)" : "the '" + SALES_TAB + "' tab"; }

function db_(method, path, body, prefer) {
  const key = dbKey_();
  const opt = { method: method, muteHttpExceptions: true, headers: { apikey: key, "Content-Type": "application/json" } };
  if (prefer) opt.headers.Prefer = prefer;
  if (body !== undefined) opt.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/" + path, opt), t = r.getContentText();
  if (r.getResponseCode() >= 300) throw new Error("Database error " + r.getResponseCode() + ": " + t.slice(0, 300));
  return t ? JSON.parse(t) : null;
}

function dbValue_(field, val) {
  if (val instanceof Date) return val.toISOString();
  if (val === "" || val === undefined) return null;
  if (field === "Status") return String(val).toLowerCase();
  if (field === "ZIP3s" || field === "Phone") return String(val);
  return val;
}

function sales_() {
  if (useDb_()) {
    const rows = db_("get", "territories?select=*&order=state,city");
    const v = [H].concat(rows.map(r => H.map(h => {
      let x = r[DB_COLS[h]];
      if (h === "Status") x = TO_SHEET_STATUS[x] || x;
      return x === null || x === undefined ? "" : x;
    })));
    const col = {}; H.forEach((h, i) => col[h] = i);
    return { db: true, v: v, col: col, ids: [null].concat(rows.map(r => r.id)) };
  }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SALES_TAB);
  if (!sh) throw new Error("Run setupTerritorySales first");
  const v = sh.getDataRange().getValues(), head = v[0];
  const col = {}; head.forEach((h, i) => col[h] = i);
  return { sh: sh, v: v, col: col };
}

function rowOf_(S, tid) {
  for (let i = 1; i < S.v.length; i++) if (S.v[i][S.col["Territory ID"]] === tid) return i;
  return -1;
}

function set_(S, i, field, val) {
  if (S.db) {
    const body = {}; body[DB_COLS[field]] = dbValue_(field, val);
    db_("patch", "territories?id=eq." + S.ids[i], body, "return=minimal");
  } else S.sh.getRange(i + 1, S.col[field] + 1).setValue(val);
  S.v[i][S.col[field]] = val;
}

function isOpen_(S, i) {
  const st = S.v[i][S.col["Status"]];
  if (st === "Available") return true;
  if (st === "Pending") { const u = S.v[i][S.col["Pending until"]]; return !u || new Date(u) < new Date(); }
  return false;
}

function status_() {
  const S = sales_(), sold = [], pending = [], partners = {}, house = [];
  for (let i = 1; i < S.v.length; i++) {
    const r = S.v[i], id = r[S.col["Territory ID"]], st = r[S.col["Status"]];
    if (st === "Sold" || st === "Verifying") sold.push(id);
    else if (st === "House") house.push(id);
    else if (st === "Pending" && !isOpen_(S, i)) pending.push(id);
    else if (st === "Reserved" || st === "Paused") pending.push(id);
    if (st === "Sold" || (st === "House" && r[S.col["Company"]])) partners[id] = { company: r[S.col["Company"]], phone: String(r[S.col["Phone"]] || ""),
      website: String(r[S.col["Website"]] || ""), listing: String(r[S.col["Listing ID"]] || "") };
  }
  const verified = [], ch = useDb_() ? null : SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CLAIMS_TAB);
  if (useDb_()) db_("get", "form_submissions?select=listing_id&kind=eq.directory_claim&status=eq.Verified&listing_id=not.is.null")
    .forEach(r => verified.push(r.listing_id));
  if (ch && ch.getLastRow() > 1) {
    const v = ch.getDataRange().getValues(), h = v[0];
    v.slice(1).forEach(r => { if (r[h.indexOf("Status")] === "Verified" && r[h.indexOf("Listing ID")]) verified.push(r[h.indexOf("Listing ID")]); });
  }
  return { sold: sold, pending: pending, house: house, partners: partners, verified: verified };
}

function stripe_(method, path, payload) {
  const key = PropertiesService.getScriptProperties().getProperty("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set in Script properties");
  const opt = { method: method, headers: { Authorization: "Bearer " + key }, muteHttpExceptions: true };
  if (payload) opt.payload = payload;
  const r = UrlFetchApp.fetch("https://api.stripe.com/v1/" + path, opt);
  const j = JSON.parse(r.getContentText());
  if (r.getResponseCode() >= 300) throw new Error((j.error && j.error.message) || "Stripe error");
  return j;
}

function checkout_(tid, listing) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const S = sales_(), i = rowOf_(S, tid);
    if (i < 0) return { error: "That territory wasn't found." };
    if (!isOpen_(S, i)) return { error: "Sorry, that territory was just taken or is in checkout. Use Apply instead to join the waitlist." };
    const r = S.v[i], name = r[S.col["City"]] + ", " + r[S.col["State"]], price = Number(r[S.col["Price per year"]]);
    const expires = Math.floor(Date.now() / 1000) + 31 * 60;
    const sess = stripe_("post", "checkout/sessions", {
      "mode": "subscription",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(Math.round(price * 100)),
      "line_items[0][price_data][recurring][interval]": "year",
      "line_items[0][price_data][product_data][name]": "FixAFlood exclusive territory: " + name,
      "line_items[0][price_data][product_data][description]": "12-month exclusive license, every FixAFlood lead in this territory included. Renews yearly.",
      "metadata[territory]": tid,
      "metadata[listing]": String(listing || ""),
      "subscription_data[metadata][territory]": tid,
      "custom_fields[0][key]": "company", "custom_fields[0][label][type]": "custom",
      "custom_fields[0][label][custom]": "Company name", "custom_fields[0][type]": "text",
      "phone_number_collection[enabled]": "true",
      "billing_address_collection": "required",
      "allow_promotion_codes": "true",
      "consent_collection[terms_of_service]": "required",
      "expires_at": String(expires),
      "success_url": SITE + "/territories/welcome/?t=" + encodeURIComponent(tid) + "&session_id={CHECKOUT_SESSION_ID}",
      "cancel_url": SITE + "/territories/?canceled=" + encodeURIComponent(tid) + "#tmap",
    });
    set_(S, i, "Status", "Pending");
    set_(S, i, "Pending until", new Date(expires * 1000));
    set_(S, i, "Checkout session", sess.id);
    return { url: sess.url };
  } catch (err) {
    return { error: "Checkout isn't available right now (" + err.message + "). Use Apply instead." };
  } finally { lock.releaseLock(); }
}

function confirm_(sessionId) {
  if (!sessionId || !/^cs_/.test(sessionId)) return { ok: false };
  const sess = stripe_("get", "checkout/sessions/" + encodeURIComponent(sessionId));   // trust Stripe, not the caller
  if (sess.status !== "complete" || sess.payment_status !== "paid") return { ok: false, status: sess.status };
  const tid = (sess.metadata || {}).territory;
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const S = sales_(), i = rowOf_(S, tid);
    if (i < 0) return { ok: false };
    if (S.v[i][S.col["Status"]] === "Verifying" || S.v[i][S.col["Status"]] === "Sold") return { ok: true, territory: tid };  // already done
    const c = sess.customer_details || {}, cf = (sess.custom_fields || []).find(f => f.key === "company");
    const company = cf && cf.text ? cf.text.value : "";
    const renews = new Date(); renews.setFullYear(renews.getFullYear() + 1);
    const prev = S.v[i][S.col["Checkout session"]];
    const conflict = !!prev && prev !== sessionId;   // another buyer's checkout was open on this territory
    set_(S, i, "Status", "Verifying");
    set_(S, i, "Checkout session", sessionId);
    set_(S, i, "Company", company); set_(S, i, "Contact name", c.name || ""); set_(S, i, "Email", c.email || "");
    set_(S, i, "Phone", c.phone || ""); set_(S, i, "Paid on", new Date()); set_(S, i, "Renews on", renews);
    set_(S, i, "Stripe subscription", sess.subscription || ""); set_(S, i, "Lead email", c.email || "");
    set_(S, i, "Listing ID", (sess.metadata || {}).listing || "");
    markSubmissionPaid_(tid, c.email || "");
    const r = S.v[i], name = r[S.col["City"]] + ", " + r[S.col["State"]];
    MailApp.sendEmail({ to: PARTNERS_TO, name: "FixAFlood Partners",
      subject: "TERRITORY SOLD: " + name + " -> " + (company || c.name || c.email) + (conflict ? " (CHECK: possible double sale)" : ""),
      body: "Territory: " + name + " (" + tid + ")\nPrice: $" + r[S.col["Price per year"]] + "/year\nCompany: " + company +
        "\nContact: " + (c.name || "") + "\nEmail: " + (c.email || "") + "\nPhone: " + (c.phone || "") +
        "\nStripe session: " + sessionId + "\n\nNext: verify license, insurance, IICRC and 24/7 dispatch within 2 business days.\n" +
        "Then in " + where_() + ", fill in the ZIP3s and lead email and set Status to Sold so leads start routing.\n" +
        "If they don't qualify: refund in Stripe and set Status back to Available." });
    if (c.email) MailApp.sendEmail({ to: c.email, replyTo: PARTNERS_TO, name: "FixAFlood Partners",
      subject: "Your FixAFlood territory: " + name,
      body: "Thanks for buying the FixAFlood territory for " + name + ". It's held for you.\n\n" +
        "Next step: verification (within 2 business days). Reply to this email with:\n" +
        "- Contractor license number (if your state requires one)\n- Certificates of general liability and workers' comp insurance\n" +
        "- IICRC firm number\n- The email and mobile number that should receive leads 24/7\n\n" +
        "Once verified, we switch your territory live and every lead routes to you.\n\nTerms: " + SITE + "/territories/terms/\n\nFixAFlood Partners\n" + PARTNERS_TO });
    return { ok: true, territory: tid };
  } finally { lock.releaseLock(); }
}

function stripeEvent_(evt) {
  try {
    const o = evt.data && evt.data.object;
    if (evt.type === "checkout.session.completed" && o && o.id) confirm_(o.id);
    if (evt.type === "customer.subscription.deleted" && o && o.id) {
      const sub = stripe_("get", "subscriptions/" + encodeURIComponent(o.id));   // re-check with Stripe
      if (sub.status === "canceled") {
        const S = sales_();
        for (let i = 1; i < S.v.length; i++) if (S.v[i][S.col["Stripe subscription"]] === sub.id) {
          set_(S, i, "Status", "Available");
          set_(S, i, "Notes", "Ended " + new Date().toDateString() + " (was " + S.v[i][S.col["Company"]] + ")");
          MailApp.sendEmail(PARTNERS_TO, "Territory released: " + S.v[i][S.col["City"]] + ", " + S.v[i][S.col["State"]],
            "Subscription " + sub.id + " ended. The territory is open for sale again.");
        }
      }
    }
  } catch (err) { console.error(err); }
  return json_({ received: true });
}

// Leads route to licensees whose row is Sold and has ZIP3s filled in.
function soldRoutes_(ss) {
  let S;
  try { S = sales_(); } catch (err) { console.error(err); return []; }
  const v = S.v, c = n => S.col[n];
  return v.slice(1).filter(r => r[c("Status")] === "Sold" && r[c("ZIP3s")] && r[c("Lead email")]).map(r => ({
    name: r[c("City")] + ", " + r[c("State")] + " (" + r[c("Company")] + ")", email: r[c("Lead email")], tid: r[c("Territory ID")],
    zip3: String(r[c("ZIP3s")]).split(/[^0-9]+/).filter(Boolean) }));
}

// Run once: builds the Territory Sales tab from the prices published on the website.
function setupTerritorySales() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName(SALES_TAB)) throw new Error("The '" + SALES_TAB + "' tab already exists");
  const data = JSON.parse(UrlFetchApp.fetch(SITE + "/data/territory_prices.json").getContentText());
  const rows = Object.keys(data).map(id => { const d = data[id];
    return [id, d.city, d.st, d.tier, d.price, d.status === "House" ? "House" : "Available"].concat(H.slice(6).map(() => "")); });
  const sh = ss.insertSheet(SALES_TAB);
  sh.getRange(1, 1, 1, H.length).setValues([H]).setFontWeight("bold");
  sh.getRange(2, 1, rows.length, H.length).setValues(rows);
  sh.getRange(2, 5, rows.length, 1).setNumberFormat("$#,##0");
  sh.setFrozenRows(1);
  sh.getRange(2, 6, rows.length, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(["Available", "Pending", "Verifying", "Sold", "House"], true).build());
}

// Free directory listing claims -> "Directory Claims" tab. Set Status to Verified after checking them.
function claim_(ss, d, id) {
  const row = {
    "Received": new Date(), "Claim ID": id, "Status": "New", "Listing ID": d.listing_id || "", "Territory ID": d.territory_id || "",
    "Company": d.company || "", "Name": d.name || "", "Title": d.title || "", "Email": d.email || "", "Phone": d.phone || "",
    "Website": d.website || "", "IICRC #": d.iicrc || "", "License #": d.license_number || "", "Notes": d.notes || "", "Page": d.page_url || "",
    "Program": d.program || "", "Business phone": d.business_phone || "", "Insurance": d.insurance || "", "Years in business": d.years || "",
    "City": d.city || "", "State": d.st || "", "Badge page": d.badge_page || "",
  };
  if (!useDb_() || KEEP_SHEET_COPY) append_(ss, CLAIMS_TAB, row);
  if (useDb_()) dbForm_("directory_claim", id, row);
  MailApp.sendEmail({ to: PARTNERS_TO, subject: (d.program ? "Verified badge application: " : "Directory claim: ") + row.Company + " (" + row["Listing ID"] + ")",
    body: Object.keys(row).map(k => k + ": " + row[k]).join("\n") +
      "\n\nVerify the IICRC firm number on the IICRC Global Locator, then set Status to Verified in " + (useDb_() ? "the admin dashboard Inbox (" + SITE + "/admin/)" : "the '" + CLAIMS_TAB + "' tab") + ".",
    replyTo: d.email || PARTNERS_TO, name: "FixAFlood Partners" });
  return ok_(id);
}

// ===== Self-added listings and new cities =====
const SUBMIT_TAB = "Directory Submissions";
const DEFAULT_PRICE = 2388;   // yearly price for a city added by a business ($199/month)
const US_STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");

function slugify_(x) { return String(x).toLowerCase().replace(/['.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }  // same rule as the site

// Returns the territory ID for a city, creating an Available row (at DEFAULT_PRICE) if the city is new.
function ensureTerritory_(city, st) {
  st = String(st || "").toUpperCase().trim();
  city = String(city || "").replace(/[^A-Za-z .'-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (US_STATES.indexOf(st) < 0 || city.length < 2) throw new Error("Please choose a valid city and state.");
  const tid = st.toLowerCase() + "-" + slugify_(city);
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const S = sales_();
    if (rowOf_(S, tid) < 0 && S.db) {
      const name = /[A-Z]/.test(city) ? city : city.replace(/\b\w/g, c => c.toUpperCase());
      db_("post", "territories?on_conflict=slug", [{ slug: tid, city: name, state: st, tier: "E", price_annual: DEFAULT_PRICE,
        price_monthly: Math.round(DEFAULT_PRICE / 12), status: "available", notes: "City added by a business " + new Date().toDateString() }],
        "resolution=ignore-duplicates,return=minimal");
    } else if (rowOf_(S, tid) < 0) {
      const row = H.map(h => ({ "Territory ID": tid, "City": /[A-Z]/.test(city) ? city : city.replace(/\b\w/g, c => c.toUpperCase()), "State": st, "Tier": "New",
        "Price per year": DEFAULT_PRICE, "Status": "Available", "Notes": "City added by a business " + new Date().toDateString() })[h] || "");
      S.sh.appendRow(row);
    }
    return tid;
  } finally { lock.releaseLock(); }
}

function listing_(ss, d, id) {
  const st = String(d.st || "").toUpperCase(), city = String(d.city || "").trim();
  const tid = st && city ? st.toLowerCase() + "-" + slugify_(city) : "";
  const row = {
    "Received": new Date(), "Submission ID": id, "Status": d.plan === "waitlist" ? "Waitlist" : "Awaiting payment", "Plan": d.plan || "exclusive", "Territory ID": tid,
    "Company": d.company || "", "Business phone": d.business_phone || "", "Website": d.website || "",
    "Street": d.street || "", "City": city, "State": st, "ZIP": d.zip || "",
    "Services": [].concat(d.services || []).join(", "), "Description": d.description || "",
    "IICRC #": d.iicrc || "", "License #": d.license_number || "",
    "Contact name": d.name || "", "Email": d.email || "", "Mobile": d.phone || "", "Page": d.page_url || "",
  };
  if (!useDb_() || KEEP_SHEET_COPY) append_(ss, SUBMIT_TAB, row);
  if (useDb_()) dbForm_("listing", id, row);
  MailApp.sendEmail({ to: PARTNERS_TO, name: "FixAFlood Partners",
    subject: (row.Plan === "waitlist" ? "Waitlist: " : "New listing (sent to checkout): ") + row.Company + " | " + city + ", " + st,
    body: Object.keys(row).map(k => k + ": " + row[k]).join("\n") +
      "\n\nOnce they pay, this row changes to Paid. Verify them, then set Status to Approved. Approved listings are published on the next site update.",
    replyTo: d.email || PARTNERS_TO });
  return ok_(id);
}

// After payment: the newest "Awaiting payment" submission for this territory becomes "Paid".
function markSubmissionPaid_(tid, email) {
  if (useDb_()) {
    try {
      const rows = db_("get", "form_submissions?select=id,email&kind=eq.listing&status=eq.Awaiting%20payment&territory_slug=eq." +
        encodeURIComponent(tid) + "&order=received_at.desc");
      const hit = rows.find(r => !email || !r.email || String(r.email).toLowerCase() === email.toLowerCase());
      if (hit) db_("patch", "form_submissions?id=eq." + hit.id, { status: "Paid" }, "return=minimal");
    } catch (err) { console.error(err); }
  }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SUBMIT_TAB);
  if (!sh || sh.getLastRow() < 2) return;
  const v = sh.getDataRange().getValues(), h = v[0], st = h.indexOf("Status"), t = h.indexOf("Territory ID"), em = h.indexOf("Email");
  for (let i = v.length - 1; i > 0; i--) {
    if (v[i][t] === tid && v[i][st] === "Awaiting payment" && (!email || !v[i][em] || String(v[i][em]).toLowerCase() === email.toLowerCase())) {
      sh.getRange(i + 1, st + 1).setValue("Paid"); return;
    }
  }
}

// ================= Territory email campaign =================
// Tab "Campaign": one row per company. The hourly trigger sends up to DAILY_LIMIT emails a day,
// in a 3-email sequence, and stops for anyone who replies, unsubscribes, or whose city is no longer open.
const CAMPAIGN_TAB = "Campaign";
const DNC_TAB = "Do Not Email";
const SENDER = "partners@fixaflood.com";            // must be a "Send mail as" address in this Gmail account
const SENDER_NAME = "FixAFlood Partners";
const MAIL_ADDRESS = "FixAFlood, 15 Copeland St, Petaluma, CA 94952";
const DAILY_LIMIT = 150;                               // stay well under Google's daily cap, protect deliverability
const STEP_GAP_DAYS = [0, 4, 6];                       // email 2 goes 4 days after 1, email 3 goes 6 days after 2
const SEND_HOURS = [8, 17];                            // only send 8am-5pm (script time zone), weekdays
const CAMPAIGN_HEAD = ["Territory ID", "City", "State", "Company", "Website", "Profile URL", "City page", "Email",
  "Email source", "Status", "Step", "Last sent", "Next send", "Notes"];

function campaignEmail_(step, r) {
  const city = r.City, st = r.State, co = r.Company;
  const page = r["City page"] + "?utm_source=email&utm_medium=outreach&utm_campaign=territory&utm_content=step" + step;
  const prof = r["Profile URL"];
  const price = "$199/month, billed yearly";
  const subj = [
    city + " water damage territory is open",
    "Following up: the " + city + " territory",
    "Last note about " + city,
  ][step - 1];
  const bodies = [
    "Hi " + co + " team,\n\n" +
    co + " is listed in the FixAFlood directory of water damage restoration companies in " + city + ", " + st + ":\n" + prof + "\n\n" +
    "FixAFlood licenses each city to one restoration company. The " + city + " territory is open right now. The company that holds it:\n\n" +
    "- gets every FixAFlood water, fire and mold lead in " + city + ", not shared with anyone\n" +
    "- is featured at the top of the " + city + " directory page as the exclusive partner, with links to its own website\n" +
    "- locks out competitors: no other company can buy " + city + " for the year\n\n" +
    "It's " + price + ", every lead included, no per-lead fees. You can lock in " + city + " online in about 2 minutes:\n" + page + "\n\n" +
    "If you'd rather talk first, just reply to this email.\n",

    "Hi " + co + " team,\n\nQuick follow-up: " + city + " is still open as of today. Once a company locks it in, it's theirs for the year " +
    "and every FixAFlood lead in " + city + " goes to them.\n\nLock in " + city + " (" + price + "):\n" + page + "\n\nAny questions, just reply.\n",

    "Hi " + co + " team,\n\nThis is my last note about the " + city + " territory. If it isn't a fit, no problem, you won't hear from me again about it.\n\n" +
    "If you do want every FixAFlood lead in " + city + " and the featured spot on the directory, it's still open here:\n" + page + "\n",
  ];
  const unsub = ScriptApp.getService().getUrl() + "?action=unsub&e=" + encodeURIComponent(r.Email) + "&k=" + unsubKey_(r.Email);
  const footer = "\n--\n" + SENDER_NAME + "\n" + SENDER + " | 1-855-FIX-AFLOOD (855-349-2356)\n" + MAIL_ADDRESS +
    "\n\nYou're receiving this because " + co + " is listed as a restoration company in " + city + ". Unsubscribe: " + unsub + "\n";
  return { subject: subj, body: bodies[step - 1] + "\nMichael\nFixAFlood" + footer };
}

function unsubKey_(email) {
  const secret = PropertiesService.getScriptProperties().getProperty("UNSUB_SECRET") || (function () {
    const s = Utilities.getUuid(); PropertiesService.getScriptProperties().setProperty("UNSUB_SECRET", s); return s; })();
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(email).toLowerCase(), secret)).slice(0, 16);
}

function unsubscribe_(email, key) {
  if (!email || key !== unsubKey_(email)) return HtmlService.createHtmlOutput("<p style='font-family:sans-serif'>That link isn't valid.</p>");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  append_(ss, DNC_TAB, { "Email": String(email).toLowerCase(), "Added": new Date(), "Reason": "Unsubscribe link" });
  const sh = ss.getSheetByName(CAMPAIGN_TAB);
  if (sh) {
    const v = sh.getDataRange().getValues(), h = v[0], e = h.indexOf("Email"), s = h.indexOf("Status");
    for (let i = 1; i < v.length; i++) if (String(v[i][e]).toLowerCase() === String(email).toLowerCase()) sh.getRange(i + 1, s + 1).setValue("Unsubscribed");
  }
  return HtmlService.createHtmlOutput("<p style='font-family:sans-serif;font-size:18px'>You're unsubscribed. FixAFlood won't email you again.</p>");
}

function campaignRows_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CAMPAIGN_TAB);
  const v = sh.getDataRange().getValues(), h = v[0];
  return { sh: sh, h: h, rows: v.slice(1).map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => o[k] = r[j]); return o; }) };
}

function setCell_(C, rowNum, field, val) { C.sh.getRange(rowNum, C.h.indexOf(field) + 1).setValue(val); }

// Hourly trigger target.
function campaignSend() {
  const now = new Date(), hr = now.getHours(), dow = now.getDay();
  if (dow === 0 || dow === 6 || hr < SEND_HOURS[0] || hr >= SEND_HOURS[1]) return;
  const props = PropertiesService.getScriptProperties(), today = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd");
  let sentToday = props.getProperty("CAMPAIGN_DAY") === today ? Number(props.getProperty("CAMPAIGN_SENT") || 0) : 0;
  const perRun = Math.ceil(DAILY_LIMIT / (SEND_HOURS[1] - SEND_HOURS[0]));
  const C = campaignRows_();
  const status = status_(), taken = new Set(status.sold.concat(status.pending, status.house));
  const dnc = new Set();
  const d = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DNC_TAB);
  if (d && d.getLastRow() > 1) d.getRange(2, 1, d.getLastRow() - 1, 1).getValues().forEach(x => dnc.add(String(x[0]).toLowerCase()));
  let sentRun = 0;
  for (const r of C.rows) {
    if (sentRun >= perRun || sentToday >= DAILY_LIMIT) break;
    const email = String(r.Email || "").trim().toLowerCase(), step = Number(r.Step || 0);
    if (!email || ["Queued", "Sent"].indexOf(r.Status) < 0) continue;
    if (dnc.has(email)) { setCell_(C, r._row, "Status", "Unsubscribed"); continue; }
    if (taken.has(r["Territory ID"])) { setCell_(C, r._row, "Status", "City taken"); continue; }
    if (step >= 3) { setCell_(C, r._row, "Status", "Done"); continue; }
    if (r["Next send"] && new Date(r["Next send"]) > now) continue;
    if (step > 0 && GmailApp.search("from:" + email + " newer_than:30d", 0, 1).length) { setCell_(C, r._row, "Status", "Replied"); continue; }
    const m = campaignEmail_(step + 1, Object.assign({}, r, { Email: email }));
    GmailApp.sendEmail(email, m.subject, m.body, { from: SENDER, name: SENDER_NAME, replyTo: SENDER });
    const next = new Date(now.getTime() + (STEP_GAP_DAYS[step + 1] || 999) * 864e5);
    setCell_(C, r._row, "Step", step + 1); setCell_(C, r._row, "Status", step + 1 >= 3 ? "Done" : "Sent");
    setCell_(C, r._row, "Last sent", now); setCell_(C, r._row, "Next send", step + 1 >= 3 ? "" : next);
    sentRun++; sentToday++;
  }
  props.setProperty("CAMPAIGN_DAY", today); props.setProperty("CAMPAIGN_SENT", String(sentToday));
}

// Run once to preview: sends email 1, 2 and 3 for the first campaign row to YOU (not the company).
function campaignPreviewToMe() {
  const me = Session.getActiveUser().getEmail();
  const r = campaignRows_().rows.find(x => x.Email) || campaignRows_().rows[0];
  const sample = Object.assign({}, r, { Email: r.Email || me });
  [1, 2, 3].forEach(s => { const m = campaignEmail_(s, sample);
    GmailApp.sendEmail(me, "[PREVIEW " + s + "/3] " + m.subject, m.body, { from: SENDER, name: SENDER_NAME, replyTo: SENDER }); });
}

// Run once to start sending (hourly, weekdays 8-5). Run campaignStop to pause.
function campaignStart() {
  if (GmailApp.getAliases().indexOf(SENDER) < 0) throw new Error(SENDER + " is not a 'Send mail as' address in this Gmail. Add it in Gmail settings > Accounts first.");
  campaignStop();
  ScriptApp.newTrigger("campaignSend").timeBased().everyHours(1).create();
}

function campaignStop() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "campaignSend").forEach(t => ScriptApp.deleteTrigger(t));
}

// Run once: fills the Campaign tab with every directory company (outside Allied's cities) from the website.
function setupCampaign() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(CAMPAIGN_TAB) || ss.insertSheet(CAMPAIGN_TAB);
  if (sh.getLastRow() > 1) throw new Error("The Campaign tab already has rows");
  const rows = JSON.parse(UrlFetchApp.fetch(SITE + "/data/campaign.json").getContentText());
  sh.getRange(1, 1, 1, CAMPAIGN_HEAD.length).setValues([CAMPAIGN_HEAD]).setFontWeight("bold");
  sh.getRange(2, 1, rows.length, CAMPAIGN_HEAD.length).setValues(rows);
  sh.setFrozenRows(1);
  const d = ss.getSheetByName(DNC_TAB) || ss.insertSheet(DNC_TAB);
  if (d.getLastRow() === 0) d.getRange(1, 1, 1, 3).setValues([["Email", "Added", "Reason"]]).setFontWeight("bold");
}


// ===== Verified Pro badge =====
// 1. Check a claim (license, insurance, IICRC on the IICRC Global Locator), then set its Status to Verified in "Directory Claims".
// 2. Run sendBadgeEmails: every Verified row with an email and no "Badge sent" date gets its badge link. Safe to run any time.
// 3. Run checkBadges (or setupBadgeTriggers once for a daily run) to see whose website shows the badge.
// Verified claims from the database (or the Directory Claims tab without a database key), with a setter for badge fields.
function claimRows_() {
  if (useDb_()) {
    const F = { "Badge sent": "badge_sent_at", "Badge live": "badge_live", "Badge checked": "badge_checked_at" };
    return db_("get", "form_submissions?select=*&kind=eq.directory_claim&status=eq.Verified").map(r => ({
      get: k => ({ "Listing ID": r.listing_id, "Email": r.email, "Status": r.status, "Name": r.name, "Website": r.website,
        "Badge page": (r.data || {})["Badge page"], "Badge sent": r.badge_sent_at })[k] || "",
      set: (k, val) => { const b = {}; b[F[k]] = val instanceof Date ? val.toISOString() : val; db_("patch", "form_submissions?id=eq." + r.id, b, "return=minimal"); } }));
  }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CLAIMS_TAB);
  if (!sh) return [];
  ensureCols_(sh, ["Badge sent", "Badge live", "Badge checked"]);
  const v = sh.getDataRange().getValues(), h = v[0];
  return v.slice(1).map((r, j) => ({ get: k => r[h.indexOf(k)], set: (k, val) => sh.getRange(j + 2, h.indexOf(k) + 1).setValue(val) }));
}

function sendBadgeEmails() {
  const claims = claimRows_();
  const idx = JSON.parse(UrlFetchApp.fetch(SITE + "/data/listings.json").getContentText());
  const useAlias = GmailApp.getAliases().indexOf(SENDER) > -1;
  let sent = 0;
  for (const r of claims) {
    const lid = r.get("Listing ID"), email = r.get("Email");
    if (r.get("Status") !== "Verified" || !email || r.get("Badge sent") || !lid || lid === "new") continue;
    const c = idx[lid]; if (!c) continue;
    const link = SITE + "/directory/verified/badge/?l=" + encodeURIComponent(lid);
    const code = '<a href="' + SITE + c.u + '" target="_blank" title="' + c.n + ' is a FixAFlood Verified Pro"><img src="' + SITE +
      '/assets/badge/fixaflood-verified.svg" width="240" height="80" alt="FixAFlood Verified water damage restoration company"></a>';
    const first = String(r.get("Name") || "").split(" ")[0] || "there";
    const body = "Hi " + first + ",\n\n" + c.n + " is now a FixAFlood Verified Pro. Your directory listing shows Verified:\n" + SITE + c.u +
      "\n\nYour badge codes (dark, light and round seal) are here:\n" + link +
      "\n\nOr paste this into your website's footer or About page:\n\n" + code +
      "\n\nKeep the badge linked to your FixAFlood profile. That's how customers confirm it's real.\n\n" +
      "Want every FixAFlood lead in " + c.c + "? See the exclusive partner option: " + SITE + "/territories/\n\n" +
      SENDER_NAME + "\n" + SENDER + " | 1-855-FIX-AFLOOD (855-349-2356)";
    const opt = { name: SENDER_NAME, replyTo: SENDER }; if (useAlias) opt.from = SENDER;
    GmailApp.sendEmail(email, c.n + " is FixAFlood Verified: your badge", body, opt);
    r.set("Badge sent", new Date()); sent++;
  }
  Logger.log(sent + " badge email(s) sent.");
}

function checkBadges() {
  for (const r of claimRows_()) {
    if (r.get("Status") !== "Verified") continue;
    const urls = [r.get("Badge page"), r.get("Website")].filter(String);
    if (!urls.length) continue;
    let live = "No";
    for (const u of urls) {
      try { const html = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true }).getContentText();
        if (/fixaflood\.com\/directory\//i.test(html) || /fixaflood-verified/i.test(html)) { live = "Yes"; break; } } catch (e) { live = "Error"; }
    }
    r.set("Badge live", live); r.set("Badge checked", new Date());
  }
}

function setupBadgeTriggers() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "checkBadges").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("checkBadges").timeBased().everyDays(1).atHour(6).create();
}

function ensureCols_(sh, names) {
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const missing = names.filter(n => head.indexOf(n) < 0);
  if (missing.length) sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight("bold");
}


// Saves a contractor application, directory claim or new listing to the database (admin dashboard > Inbox).
function dbForm_(kind, id, row, quiet) {
  try {
    const data = {}; Object.keys(row).forEach(k => data[k] = row[k] instanceof Date ? row[k].toISOString() : row[k]);
    const v = k => (row[k] === undefined || row[k] === "") ? null : String(row[k]);
    db_("post", "form_submissions?on_conflict=code", [{ code: id, kind: kind, status: v("Status") || "New",
      received_at: (row["Received"] instanceof Date ? row["Received"] : new Date()).toISOString(),
      company: v("Company"), name: v("Name") || v("Contact name"), email: v("Email"), phone: v("Phone") || v("Mobile") || v("Business phone"),
      website: v("Website"), city: v("City"), state: v("State"), territory_slug: v("Territory ID") || v("Territories"),
      listing_id: v("Listing ID"), data: data }], "resolution=ignore-duplicates,return=minimal");
  } catch (err) { if (quiet) throw err; console.error(err); MailApp.sendEmail(NOTIFY_ALL, "FixAFlood: " + kind + " " + id + " not saved to database", String(err)); }
}

// Run ONCE from the editor: copies Territory Applications, Directory Claims and Directory Submissions into the database.
function migrateFormsToSupabase() {
  if (!useDb_()) throw new Error("Add SUPABASE_SECRET_KEY in Project Settings > Script properties first");
  const ss = SpreadsheetApp.getActiveSpreadsheet(), out = [];
  [["Territory Applications", "territory_application", "App ID"], [CLAIMS_TAB, "directory_claim", "Claim ID"],
   [SUBMIT_TAB, "listing", "Submission ID"]].forEach(([tab, kind, idCol]) => {
    const sh = ss.getSheetByName(tab); if (!sh || sh.getLastRow() < 2) return;
    const v = sh.getDataRange().getValues(), h = v[0];
    v.slice(1).forEach((r, j) => {
      const row = {}; h.forEach((k, i) => row[k] = r[i]);
      const id = String(row[idCol] || (kind + "-" + (j + 2)));
      dbForm_(kind, id, row, true);
      const extra = {};
      if (row["Badge sent"] instanceof Date) extra.badge_sent_at = row["Badge sent"].toISOString();
      if (row["Badge live"]) extra.badge_live = String(row["Badge live"]);
      if (row["Badge checked"] instanceof Date) extra.badge_checked_at = row["Badge checked"].toISOString();
      if (Object.keys(extra).length) db_("patch", "form_submissions?code=eq." + encodeURIComponent(id), extra, "return=minimal");
      out.push(id);
    });
  });
  Logger.log(out.length + " applications, claims and listings copied to the database");
}

// Saves a website lead to the database, assigned to the company that owns the territory (shows in their CRM portal).
function saveLeadToDb_(id, d, c, zip, t, answers, photoLink, row) {
  let companyId = null, territoryId = null;
  if (t && t.company) {
    const co = db_("get", "companies?select=id&slug=eq." + encodeURIComponent(t.company));
    if (co.length) companyId = co[0].id;
  } else if (t && t.tid) {
    const tr = db_("get", "territories?select=id,exclusive_company_id&slug=eq." + encodeURIComponent(t.tid));
    if (tr.length) { territoryId = tr[0].id; companyId = tr[0].exclusive_company_id; }
  }
  db_("post", "leads?on_conflict=lead_code", [{
    lead_code: id, company_id: companyId, territory_id: territoryId, routed_to: row["Routed to"], source: "website",
    damage_type: d.damageType || null, first_name: c.firstName || null, last_name: c.lastName || null,
    phone: c.phone || null, email: c.email || null, address: c.address || null, zip: zip || null,
    answers: answers || null, description: d.description || null, photos_url: photoLink || null,
    consent: row["Consent"], page: d.page || null }], "resolution=ignore-duplicates,return=minimal");
}

// Run ONCE from the editor: copies the Leads tab into the database (Allied's Bay Area leads go to Allied's portal).
function migrateLeadsToSupabase() {
  if (!useDb_()) throw new Error("Add SUPABASE_SECRET_KEY in Project Settings > Script properties first");
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Leads");
  if (!sh || sh.getLastRow() < 2) { Logger.log("No leads to copy"); return; }
  const v = sh.getDataRange().getValues(), h = v[0], g = (r, k) => { const i = h.indexOf(k); return i < 0 ? "" : r[i]; };
  const co = db_("get", "companies?select=id,slug");
  const bySlug = {}; co.forEach(x => bySlug[x.slug] = x.id);
  const rows = v.slice(1).filter(r => g(r, "Lead ID")).map(r => {
    const zip = String(g(r, "ZIP") || ""), t = TERRITORIES.find(x => x.zip3.indexOf(zip.slice(0, 3)) > -1);
    const rec = g(r, "Received");
    return { lead_code: String(g(r, "Lead ID")), received_at: rec instanceof Date ? rec.toISOString() : new Date().toISOString(),
      company_id: t && t.company ? (bySlug[t.company] || null) : null, territory_id: null, routed_to: String(g(r, "Routed to") || ""),
      source: "website", damage_type: String(g(r, "Damage type") || "") || null, first_name: String(g(r, "First name") || "") || null,
      last_name: String(g(r, "Last name") || "") || null, phone: String(g(r, "Phone") || "") || null, email: String(g(r, "Email") || "") || null,
      address: String(g(r, "Address") || "") || null, zip: zip || null, answers: String(g(r, "Answers") || "") || null,
      description: String(g(r, "Description") || "") || null, photos_url: String(g(r, "Photos") || "") || null,
      consent: String(g(r, "Consent") || "") || null, page: String(g(r, "Page") || "") || null };
  });
  for (let i = 0; i < rows.length; i += 100)
    db_("post", "leads?on_conflict=lead_code", rows.slice(i, i + 100), "resolution=ignore-duplicates,return=minimal");
  Logger.log(rows.length + " leads copied to the database");
}

// Run ONCE from the editor after adding SUPABASE_SECRET_KEY: copies every row of the Territory Sales tab
// (prices, statuses, buyers, ZIP3s, lead emails) into the database. Safe to re-run; the tab wins on conflicts.
function migrateSalesToSupabase() {
  if (!useDb_()) throw new Error("Add SUPABASE_SECRET_KEY in Project Settings > Script properties first");
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SALES_TAB);
  if (!sh) throw new Error("No '" + SALES_TAB + "' tab to copy");
  const v = sh.getDataRange().getValues(), h = v[0];
  const rows = v.slice(1).filter(r => r[h.indexOf("Territory ID")]).map(r => {
    const o = {};
    H.forEach(k => { const i = h.indexOf(k); o[DB_COLS[k]] = i < 0 ? null : dbValue_(k, r[i]); });
    if (!o.status) o.status = "available";
    o.price_monthly = o.price_annual ? Math.round(Number(o.price_annual) / 12) : null;
    return o;
  }).filter(o => o.city && o.state);
  for (let i = 0; i < rows.length; i += 100)
    db_("post", "territories?on_conflict=slug", rows.slice(i, i + 100), "resolution=merge-duplicates,return=minimal");
  Logger.log(rows.length + " territories copied to the database");
}

// Run from the editor to check the database connection.
function testDatabase() {
  const S = sales_();
  Logger.log((S.db ? "Database" : "Sheet") + ": " + (S.v.length - 1) + " territories; " +
    soldRoutes_(SpreadsheetApp.getActiveSpreadsheet()).length + " routing to licensees");
}
