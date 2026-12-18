// FixAFlood Edge Function: api
// The provider API. A company owner makes a key in the Pro Portal (Company > Integrations).
// Send it as:  Authorization: Bearer faf_live_...   (or ?key=... for tools that can't set headers)
// Everything is scoped to the key's company.
//
//   GET  /api/v1/me                      -> the company
//   GET  /api/v1/leads?since=&stage=&limit=   -> leads (newest first, up to 200)
//   POST /api/v1/leads                   -> create a lead {first_name,last_name,phone,email,address,zip,damage_type,description,source}
//   GET  /api/v1/leads/{id}              -> one lead
//   GET  /api/v1/estimates?since=        -> estimates
//   GET  /api/v1/invoices?since=&status= -> invoices
//   GET  /api/v1/calendar.ics?key=       -> follow-ups and open jobs as a calendar feed (Google Calendar, Outlook, Apple)
//   POST /api/v1/inbound/callrail?key=   -> a CallRail "post-call" webhook becomes a new lead
// Deploy with "Verify JWT" off (keys are checked here).
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, x-api-key", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o, null, 2), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const LEAD_COLS = "id,lead_code,received_at,stage,source,damage_type,first_name,last_name,phone,email,address,zip,description,job_value,next_follow_up,updated_at";
const STAGES = ["new","contacted","inspection_scheduled","estimate_sent","won","drying","dry","repairs","completed","invoiced","paid","review_requested","lost","in_progress"];

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function companyFor(req: Request, url: URL) {
  const auth = req.headers.get("authorization") || "";
  const key = (auth.match(/^Bearer\s+(.+)$/i)?.[1] || req.headers.get("x-api-key") || url.searchParams.get("key") || "").trim();
  if (!/^faf_live_[0-9a-f]{48}$/.test(key)) return null;
  const { data } = await sb.from("company_api_keys").select("id,company_id,revoked_at").eq("key_hash", await sha256(key)).maybeSingle();
  if (!data || data.revoked_at) return null;
  await sb.from("company_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return data.company_id as string;
}

const icsEsc = (s: string) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsDate = (d: string) => d.replace(/-/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*\/api(\/v1)?/, "").replace(/\/+$/, "") || "/";
  if (path === "/" && req.method === "GET") return out({ ok: true, docs: "https://fixaflood.com/pros/api/" });
  const cid = await companyFor(req, url);
  if (!cid) return out({ error: "Missing or invalid API key. Make one in the Pro Portal under Company > Integrations." }, 401);
  try {
    if (path === "/me") {
      const { data } = await sb.from("companies").select("id,name,email,phone,website").eq("id", cid).single();
      return out({ company: data });
    }
    if (path === "/leads" && req.method === "GET") {
      let q = sb.from("leads").select(LEAD_COLS).eq("company_id", cid).order("received_at", { ascending: false }).limit(Math.min(200, Number(url.searchParams.get("limit")) || 50));
      if (url.searchParams.get("since")) q = q.gte("received_at", clip(url.searchParams.get("since"), 40));
      if (url.searchParams.get("stage")) q = q.eq("stage", clip(url.searchParams.get("stage"), 40));
      const { data, error } = await q; if (error) throw error;
      return out({ leads: data });
    }
    if (path === "/leads" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      if (!clip(b.phone) && !clip(b.email)) return out({ error: "Send at least a phone or an email." }, 400);
      const row = { company_id: cid, first_name: clip(b.first_name, 80) || null, last_name: clip(b.last_name, 80) || null, phone: clip(b.phone, 40) || null, email: clip(b.email, 200) || null,
        address: clip(b.address, 300) || null, zip: clip(b.zip, 10) || null, damage_type: clip(b.damage_type, 40) || null, description: clip(b.description, 4000) || null,
        source: clip(b.source, 40) || "api", lead_code: "API-" + Date.now().toString(36).toUpperCase() };
      const { data, error } = await sb.from("leads").insert(row).select(LEAD_COLS).single(); if (error) throw error;
      return out({ lead: data }, 201);
    }
    const one = path.match(/^\/leads\/([0-9a-f-]{36})$/);
    if (one) {
      const { data } = await sb.from("leads").select(LEAD_COLS).eq("company_id", cid).eq("id", one[1]).maybeSingle();
      return data ? out({ lead: data }) : out({ error: "Not found" }, 404);
    }
    if (path === "/estimates") {
      let q = sb.from("estimates").select("id,estimate_no,lead_id,title,status,total,signed_at,created_at,updated_at").eq("company_id", cid).neq("status", "void").order("created_at", { ascending: false }).limit(200);
      if (url.searchParams.get("since")) q = q.gte("updated_at", clip(url.searchParams.get("since"), 40));
      const { data, error } = await q; if (error) throw error; return out({ estimates: data });
    }
    if (path === "/invoices") {
      let q = sb.from("invoices").select("id,invoice_no,lead_id,status,issued_on,due_on,total,amount_paid,sent_at,updated_at").eq("company_id", cid).order("issued_on", { ascending: false }).limit(200);
      if (url.searchParams.get("since")) q = q.gte("issued_on", clip(url.searchParams.get("since"), 40));
      if (url.searchParams.get("status")) q = q.eq("status", clip(url.searchParams.get("status"), 20));
      const { data, error } = await q; if (error) throw error; return out({ invoices: data });
    }
    if (path === "/calendar.ics") {
      const { data: co } = await sb.from("companies").select("name").eq("id", cid).single();
      const { data } = await sb.from("leads").select("id,lead_code,first_name,last_name,phone,address,stage,next_follow_up").eq("company_id", cid).not("next_follow_up", "is", null)
        .not("stage", "in", "(lost,paid,review_requested)").gte("next_follow_up", new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)).limit(500);
      const now = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
      const ev = (data || []).map((l: any) => {
        const nm = ((l.first_name || "") + " " + (l.last_name || "")).trim() || "Customer", d = icsDate(l.next_follow_up);
        const nd = new Date(l.next_follow_up + "T12:00:00Z"); nd.setUTCDate(nd.getUTCDate() + 1);
        return ["BEGIN:VEVENT", "UID:" + l.id + "@fixaflood.com", "DTSTAMP:" + now, "DTSTART;VALUE=DATE:" + d, "DTEND;VALUE=DATE:" + icsDate(nd.toISOString().slice(0, 10)),
          "SUMMARY:" + icsEsc("Follow up: " + nm + " (" + l.stage.replace(/_/g, " ") + ")"), "LOCATION:" + icsEsc(l.address || ""),
          "DESCRIPTION:" + icsEsc((l.phone ? "Phone: " + l.phone + "\n" : "") + "https://fixaflood.com/portal/?lead=" + l.id), "END:VEVENT"].join("\r\n");
      });
      const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FixAFlood//Pro Portal//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:" + icsEsc((co?.name || "FixAFlood") + " follow-ups"), ...ev, "END:VCALENDAR"].join("\r\n");
      return new Response(body, { headers: { ...cors, "Content-Type": "text/calendar; charset=utf-8" } });
    }
    if (path === "/inbound/callrail" && req.method === "POST") {
      const ct = req.headers.get("content-type") || "";
      const b: any = ct.includes("json") ? await req.json().catch(() => ({})) : Object.fromEntries(new URLSearchParams(await req.text()));
      const phone = clip(b.customer_phone_number || b.caller_number || b.customer_phone || "", 40);
      if (!phone) return out({ ok: true, skipped: "no caller number" });
      const recent = await sb.from("leads").select("id").eq("company_id", cid).eq("phone", phone).gte("received_at", new Date(Date.now() - 7 * 864e5).toISOString()).limit(1);
      if (recent.data && recent.data.length) return out({ ok: true, skipped: "caller already has a lead this week", lead_id: recent.data[0].id });
      const name = clip(b.customer_name || b.caller_name || "", 120).split(/\s+/);
      const desc = ["CallRail call", b.source || b.source_name ? "Source: " + clip(b.source || b.source_name, 120) : "", b.duration ? "Duration: " + clip(b.duration, 20) + "s" : "",
        b.recording ? "Recording: " + clip(b.recording, 400) : "", b.customer_city ? "City: " + clip(b.customer_city, 80) : ""].filter(Boolean).join("\n");
      const { data, error } = await sb.from("leads").insert({ company_id: cid, phone, first_name: name[0] || null, last_name: name.slice(1).join(" ") || null, source: "callrail",
        description: desc, lead_code: "CR-" + Date.now().toString(36).toUpperCase() }).select("id").single();
      if (error) throw error;
      return out({ ok: true, lead_id: data.id }, 201);
    }
    return out({ error: "Unknown endpoint. See https://fixaflood.com/pros/api/" }, 404);
  } catch (e) {
    console.log("API ERROR " + (e as Error).message);
    return out({ error: (e as Error).message }, 500);
  }
});
