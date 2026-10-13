"""Generates importable n8n workflow JSON files for FixAFlood lead + territory routing."""
import json, uuid, os

HERE = os.path.dirname(os.path.abspath(__file__))

ROUTER_JS = r"""
// ====== EDIT THIS: who owns each territory ======================================
// Key = territory id (state-city slug, see data/territories.json) or "STATE:XX" for a
// statewide license. Leads with no match go to HOUSE as "UNSOLD TERRITORY" leads,
// which doubles as proof of demand when you sell that market.
const ARC = { company: "Allied Restoration Company", emails: ["EDIT-ME@alliedrestorationcompany.com"], sms: [/* "+1415XXXXXXX" dispatch cell */] };
const LICENSEES = {
  "ca-san-francisco": ARC, "ca-oakland": ARC, "ca-san-jose": ARC, "ca-walnut-creek": ARC, "ca-petaluma": ARC,
  "ca-santa-rosa": ARC, "ca-fremont": ARC, "ca-santa-clara": ARC, "ca-sunnyvale": ARC,
  // "tx-houston": { company: "Example Restoration LLC", emails: ["owner@example.com"], sms: ["+17135550100"] },
  // "STATE:NV":   { company: "Statewide Licensee", emails: ["..."], sms: ["..."] },
};
const HOUSE = { company: "FixAFlood HQ (unsold territory)", emails: ["leads@fixaflood.com"], sms: [] };
const ALWAYS_CC = ["leads@fixaflood.com"];   // copy of every lead for QA/billing
// ==============================================================================

const slug = s => String(s || "").toLowerCase().replace(/['.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const b = $json.body || $json;

// Spam / bot filter: honeypot filled, or no phone
const digits = String(b.phone || "").replace(/\D/g, "");
if ((b.company_website || "").trim() !== "" || digits.length < 10) return [];

const state = String(b.state || "").toUpperCase().slice(0, 2);
const tid = b.territory_id || (state && b.city ? `${state.toLowerCase()}-${slug(b.city)}` : "");
let owner = LICENSEES[tid] || LICENSEES[`STATE:${state}`];
const sold = !!owner;
if (!owner) owner = HOUSE;

const phone = "+1" + digits.slice(-10);
const urgent = b.active_leak === "Yes";
const lead_id = "FAF-" + Date.now().toString(36).toUpperCase();
const where = `${b.city || "?"}, ${state || "?"} ${b.zip || ""}`.trim();

const subject = `${urgent ? "URGENT " : ""}FixAFlood lead: ${b.loss_type || "Water damage"} | ${where}${sold ? "" : " | UNSOLD TERRITORY"}`;
const text = [
  `Lead ID: ${lead_id}`,
  `Territory: ${tid || "unknown"} -> ${owner.company}`,
  ``,
  `Name: ${b.name}`,
  `Phone: ${phone}`,
  `Location: ${where}`,
  `Loss type: ${b.loss_type}`,
  `Water still coming in: ${b.active_leak}`,
  `Property: ${b.property_type}`,
  `Insurance claim: ${b.insurance}`,
  `Details: ${b.details || "-"}`,
  ``,
  `Page: ${b.page_url}`,
  `Landing: ${b.landing_page || "-"}  Source: ${b.utm_source || "-"} / ${b.utm_medium || "-"} / ${b.utm_campaign || "-"}  gclid: ${b.gclid || "-"}`,
  `Consent to contact: ${b.consent === "yes" ? "YES" : "NO"}  Submitted: ${b.submitted_at}`,
  ``,
  `Call this customer now. Speed wins the job.`,
].join("\n");
const sms = `${urgent ? "URGENT " : ""}FixAFlood lead ${lead_id}: ${b.name}, ${phone}, ${where}. ${b.loss_type}. Active leak: ${b.active_leak}. Ins: ${b.insurance}.`;

return [{ json: {
  lead_id, received_at: new Date().toISOString(), territory_id: tid, territory_sold: sold, routed_to: owner.company,
  to_email: [...new Set([...owner.emails, ...ALWAYS_CC])].join(","), sms_to: owner.sms[0] || "", subject, text, sms,
  name: b.name, phone, city: b.city, state, zip: b.zip, loss_type: b.loss_type, active_leak: b.active_leak,
  property_type: b.property_type, insurance: b.insurance, details: b.details || "", page_url: b.page_url,
  landing_page: b.landing_page || "", utm_source: b.utm_source || "", utm_medium: b.utm_medium || "",
  utm_campaign: b.utm_campaign || "", gclid: b.gclid || "", consent: b.consent === "yes",
}}];
"""

TERRITORY_JS = r"""
const b = $json.body || $json;
if ((b.company_website || "").trim() !== "") return [];
const t = Array.isArray(b.territories) ? b.territories : [b.territories].filter(Boolean);
const text = [
  `Company: ${b.company}`, `Contact: ${b.name} (${b.title || "-"})`, `Email: ${b.email}`, `Phone: ${b.phone}`,
  `Website: ${b.website || "-"}`, `Territories requested: ${t.join(", ")}`, `License #: ${b.license_number || "-"}`,
  `Years in business: ${b.years || "-"}`, `IICRC: ${b.iicrc}`, `24/7 dispatch: ${b.dispatch247}`, `Notes: ${b.notes || "-"}`,
  ``, `Source: ${b.utm_source || "-"} / ${b.utm_campaign || "-"}  Page: ${b.page_url}`,
].join("\n");
return [{ json: { received_at: new Date().toISOString(), company: b.company, name: b.name, email: b.email, phone: b.phone,
  website: b.website || "", territories: t.join(", "), license_number: b.license_number || "", years: b.years || "",
  iicrc: b.iicrc, dispatch247: b.dispatch247, notes: b.notes || "",
  subject: `Territory application: ${b.company} -> ${t.join(", ")}`, text } }];
"""


def nid():
    return str(uuid.uuid4())


def webhook(name, path, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": pos,
            "webhookId": nid(),
            "parameters": {"httpMethod": "POST", "path": path, "responseMode": "responseNode",
                           "options": {"allowedOrigins": "https://fixaflood.com,https://www.fixaflood.com"}}}


def respond(name, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": pos,
            "parameters": {"respondWith": "json", "responseBody": "={\"ok\": true}", "options": {}}}


def code(name, js, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.code", "typeVersion": 2, "position": pos,
            "parameters": {"jsCode": js.strip()}}


def email(name, to, pos, from_="FixAFlood Leads <leads@fixaflood.com>"):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.emailSend", "typeVersion": 2.1, "position": pos,
            "parameters": {"fromEmail": from_, "toEmail": to, "subject": "={{ $json.subject }}",
                           "emailFormat": "text", "text": "={{ $json.text }}", "options": {}},
            "onError": "continueRegularOutput"}


def sms(name, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.twilio", "typeVersion": 1, "position": pos,
            "parameters": {"from": "+1YOURTWILIONUMBER", "to": "={{ $json.sms_to }}", "message": "={{ $json.sms }}", "options": {}},
            "onError": "continueRegularOutput"}


def if_has_sms(name, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.if", "typeVersion": 2, "position": pos,
            "parameters": {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
                                          "conditions": [{"id": nid(), "leftValue": "={{ $json.sms_to }}", "rightValue": "",
                                                          "operator": {"type": "string", "operation": "notEmpty", "singleValue": True}}],
                                          "combinator": "and"}, "options": {}}}


def sheet(name, tab, pos):
    return {"id": nid(), "name": name, "type": "n8n-nodes-base.googleSheets", "typeVersion": 4.5, "position": pos,
            "parameters": {"operation": "append",
                           "documentId": {"__rl": True, "mode": "id", "value": "PASTE_GOOGLE_SHEET_ID"},
                           "sheetName": {"__rl": True, "mode": "name", "value": tab},
                           "columns": {"mappingMode": "autoMapInputData", "value": {}, "matchingColumns": [], "schema": []},
                           "options": {}},
            "onError": "continueRegularOutput"}


def link(conns, a, b, out=0):
    conns.setdefault(a, {"main": []})
    while len(conns[a]["main"]) <= out:
        conns[a]["main"].append([])
    conns[a]["main"][out].append({"node": b, "type": "main", "index": 0})


def lead_workflow():
    n = [webhook("Lead Webhook", "fixaflood-lead", [0, 300]), respond("Respond OK", [220, 300]),
         code("Route to Territory Owner", ROUTER_JS, [440, 300]), email("Email Licensee", "={{ $json.to_email }}", [700, 120]),
         if_has_sms("Has SMS number?", [700, 300]), sms("Text Licensee", [940, 300]), sheet("Log Lead", "Leads", [700, 480])]
    c = {}
    link(c, "Lead Webhook", "Respond OK"); link(c, "Respond OK", "Route to Territory Owner")
    for x in ("Email Licensee", "Has SMS number?", "Log Lead"):
        link(c, "Route to Territory Owner", x)
    link(c, "Has SMS number?", "Text Licensee")
    return {"name": "FixAFlood - Lead Routing", "nodes": n, "connections": c, "settings": {"executionOrder": "v1"}, "active": False}


def territory_workflow():
    n = [webhook("Territory Webhook", "fixaflood-territory", [0, 300]), respond("Respond OK", [220, 300]),
         code("Format Application", TERRITORY_JS, [440, 300]),
         email("Email Michael", "partners@fixaflood.com", [700, 200], "FixAFlood <partners@fixaflood.com>"),
         sheet("Log Application", "Territory Applications", [700, 400])]
    c = {}
    link(c, "Territory Webhook", "Respond OK"); link(c, "Respond OK", "Format Application")
    link(c, "Format Application", "Email Michael"); link(c, "Format Application", "Log Application")
    return {"name": "FixAFlood - Territory Applications", "nodes": n, "connections": c, "settings": {"executionOrder": "v1"}, "active": False}


if __name__ == "__main__":
    json.dump(lead_workflow(), open(os.path.join(HERE, "fixaflood-lead-routing.json"), "w"), indent=2)
    json.dump(territory_workflow(), open(os.path.join(HERE, "fixaflood-territory-applications.json"), "w"), indent=2)
    print("wrote n8n workflows")
