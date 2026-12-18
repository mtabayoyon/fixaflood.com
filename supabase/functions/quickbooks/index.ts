// FixAFlood Edge Function: quickbooks
// Each Pro Portal company connects its own QuickBooks Online company (plug and play), then portal invoices
// and the payments recorded on them are copied into QuickBooks. Customers are matched by name, or created.
//
// Portal calls (POST JSON, signed-in user): {action, access_token, company_id, ...}
//   status                      -> {connected, realm_id, company_name, env, connected_at, last_error}
//   connect                     -> {url}  (open it; Intuit sends the user back to the callback below)
//   disconnect                  -> {ok}
//   sync_invoice {invoice_id}   -> {ok, qbo_id, doc_number}   creates or updates the invoice, then its payments
//   sync_all                    -> {ok, synced, failed}       every non-draft, non-void invoice not yet in QuickBooks
// Intuit redirect (GET): https://<project>.supabase.co/functions/v1/quickbooks/callback?code=..&state=..&realmId=..
//
// Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET (from the Intuit developer app), QBO_ENV ("sandbox" or "production", default sandbox).
// The app's Redirect URI in the Intuit developer portal must be exactly:
//   https://ndmpnrolasnmififwhah.supabase.co/functions/v1/quickbooks/callback
// Deploy with "Verify JWT" turned OFF (Intuit calls the callback without a login).
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CID = Deno.env.get("QBO_CLIENT_ID") || "";
const CSECRET = Deno.env.get("QBO_CLIENT_SECRET") || "";
const ENV = (Deno.env.get("QBO_ENV") || "sandbox").toLowerCase() === "production" ? "production" : "sandbox";
const API = ENV === "production" ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com";
const REDIRECT = URL_ + "/functions/v1/quickbooks/callback";
const PORTAL = "https://fixaflood.com/portal/";
const MINOR = "minorversion=75";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const db = () => createClient(URL_, SERVICE, { auth: { persistSession: false } });
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// ---------- signed state for the OAuth round trip (company id + expiry, HMAC with the service key) ----------
async function hmac(data: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...sig)).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" } as Record<string, string>)[c]);
}
async function makeState(companyId: string, email: string) {
  const body = btoa(JSON.stringify({ c: companyId, e: email, x: Date.now() + 15 * 60e3 })).replace(/=+$/, "");
  return body + "." + await hmac(body);
}
async function readState(st: string) {
  const [body, sig] = String(st || "").split(".");
  if (!body || !sig || sig !== await hmac(body)) return null;
  try { const o = JSON.parse(atob(body)); return o.x > Date.now() ? o : null; } catch { return null; }
}

// ---------- signed-in portal user -> company (owner/admin needed to connect or disconnect) ----------
async function member(sb: any, token: string, companyId: string) {
  const { data: u } = await sb.auth.getUser(token);
  const email = u?.user?.email?.toLowerCase(); if (!email || !companyId) return null;
  const [{ data: m }, { data: co }, { data: staff }] = await Promise.all([
    sb.from("company_members").select("role").eq("company_id", companyId).ilike("email", email).maybeSingle(),
    sb.from("companies").select("id,name,owner_id").eq("id", companyId).maybeSingle(),
    sb.from("admins").select("role").ilike("email", email).maybeSingle()]);
  if (!co || (!m && co.owner_id !== u.user.id && !staff)) return null;
  const owner = ["owner", "admin"].includes(m?.role) || co.owner_id === u.user.id || ["owner", "admin"].includes(staff?.role);
  return { co, email, owner };
}

// ---------- tokens ----------
async function tokenCall(params: Record<string, string>) {
  const r = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
    method: "POST", headers: { Authorization: "Basic " + btoa(CID + ":" + CSECRET), Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("QuickBooks sign-in failed: " + (j.error_description || j.error || r.status));
  return j;
}
async function conn(sb: any, companyId: string) {
  const { data: c } = await sb.from("qbo_connections").select("*").eq("company_id", companyId).maybeSingle();
  if (!c) throw new Error("QuickBooks isn't connected for this company yet.");
  if (new Date(c.access_expires_at).getTime() - Date.now() < 120e3) {
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: c.refresh_token });
    const upd = { access_token: t.access_token, refresh_token: t.refresh_token || c.refresh_token,
      access_expires_at: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(), updated_at: new Date().toISOString() };
    await sb.from("qbo_connections").update(upd).eq("company_id", companyId);
    Object.assign(c, upd);
  }
  return c;
}
async function qbo(c: any, method: string, path: string, body?: unknown) {
  const r = await fetch(`${API}/v3/company/${c.realm_id}/${path}${path.includes("?") ? "&" : "?"}${MINOR}`, {
    method, headers: { Authorization: "Bearer " + c.access_token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.Fault) {
    const e = (j.Fault?.Error || [])[0];
    throw new Error("QuickBooks: " + (e ? (e.Message + (e.Detail ? " - " + e.Detail : "")) : "error " + r.status));
  }
  return j;
}
const query = async (c: any, q: string) => (await qbo(c, "GET", "query?query=" + encodeURIComponent(q))).QueryResponse || {};

// ---------- the one service item every portal line posts to ----------
async function serviceItem(sb: any, c: any) {
  if (c.item_id) return c.item_id;
  const name = "FixAFlood services";
  let it = ((await query(c, `select * from Item where Name = '${esc(name)}'`)).Item || [])[0];
  if (!it) {
    const acc = ((await query(c, "select * from Account where AccountType = 'Income' and Active = true maxresults 50")).Account || []);
    const income = acc.find((a: any) => /service|sales|income/i.test(a.Name)) || acc[0];
    if (!income) throw new Error("QuickBooks has no income account to post services to.");
    it = (await qbo(c, "POST", "item", { Name: name, Type: "Service", IncomeAccountRef: { value: income.Id } })).Item;
  }
  await sb.from("qbo_connections").update({ item_id: it.Id }).eq("company_id", c.company_id);
  c.item_id = it.Id;
  return it.Id;
}

// ---------- customer: reuse the link, else match by display name, else create ----------
async function customerFor(sb: any, c: any, lead: any) {
  const { data: link } = await sb.from("qbo_links").select("qbo_id").eq("company_id", c.company_id).eq("kind", "customer").eq("local_id", lead.id).maybeSingle();
  if (link) return link.qbo_id;
  const person = [lead.first_name, lead.last_name].filter(Boolean).join(" ").trim() || "Customer";
  const name = clip((person + (lead.address ? " - " + lead.address : lead.zip ? " - " + lead.zip : "")).replace(/[:"\t\n]/g, " "), 100);
  let cu = ((await query(c, `select * from Customer where DisplayName = '${esc(name)}'`)).Customer || [])[0];
  if (!cu) {
    const body: any = { DisplayName: name, GivenName: clip(lead.first_name, 100) || undefined, FamilyName: clip(lead.last_name, 100) || undefined };
    if (lead.email) body.PrimaryEmailAddr = { Address: clip(lead.email, 100) };
    if (lead.phone) body.PrimaryPhone = { FreeFormNumber: clip(lead.phone, 30) };
    if (lead.address || lead.zip) body.BillAddr = { Line1: clip(lead.address, 500) || undefined, PostalCode: clip(lead.zip, 30) || undefined };
    cu = (await qbo(c, "POST", "customer", body)).Customer;
  }
  await sb.from("qbo_links").upsert({ company_id: c.company_id, kind: "customer", local_id: lead.id, qbo_id: cu.Id }, { onConflict: "company_id,kind,local_id" });
  return cu.Id;
}

// ---------- invoice + its payments ----------
async function syncInvoice(sb: any, c: any, invoiceId: string) {
  const { data: inv } = await sb.from("invoices").select("*").eq("id", invoiceId).eq("company_id", c.company_id).maybeSingle();
  if (!inv) throw new Error("Invoice not found.");
  if (inv.status === "draft") throw new Error("Send the invoice before copying it to QuickBooks.");
  const [{ data: lead }, { data: lines }, { data: pays }] = await Promise.all([
    sb.from("leads").select("*").eq("id", inv.lead_id).maybeSingle(),
    sb.from("invoice_lines").select("*").eq("invoice_id", inv.id).order("seq"),
    sb.from("invoice_payments").select("*").eq("invoice_id", inv.id).order("paid_on")]);
  const itemId = await serviceItem(sb, c), custId = await customerFor(sb, c, lead || {});
  const L: any[] = [];
  for (const ln of lines || []) {
    const qty = Number(ln.qty) || 0, price = r2(ln.unit_price), amt = r2(qty * price);
    if (!amt) continue;
    L.push({ DetailType: "SalesItemLineDetail", Amount: amt, Description: clip((ln.section ? ln.section + ": " : "") + ln.description + (ln.unit ? " (" + qty + " " + ln.unit + ")" : ""), 4000),
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: qty, UnitPrice: price } });
  }
  const extra = (label: string, v: number) => { if (r2(v)) L.push({ DetailType: "SalesItemLineDetail", Amount: r2(v), Description: label, SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: r2(v) } }); };
  extra("Overhead and profit" + (inv.op_pct ? " (" + inv.op_pct + "%)" : ""), inv.op_amount);
  extra("Tax" + (inv.tax_pct ? " (" + inv.tax_pct + "%)" : ""), inv.tax_amount);
  // QuickBooks totals the lines; if rounding left a gap from the portal total, add one adjustment line so both match.
  const gap = r2(Number(inv.total) - L.reduce((a, l) => a + l.Amount, 0));
  if (gap && Math.abs(gap) <= 5) extra("Rounding adjustment", gap);
  if (!L.length) throw new Error("This invoice has no lines with an amount.");
  const body: any = { CustomerRef: { value: custId }, Line: L, TxnDate: inv.issued_on, DueDate: inv.due_on || undefined,
    DocNumber: clip(inv.invoice_no, 21) || undefined, PrivateNote: "From the FixAFlood Pro Portal" + (lead?.lead_code ? " - job " + lead.lead_code : ""),
    CustomerMemo: inv.notes ? { value: clip(inv.notes, 1000) } : undefined };
  if (lead?.email) body.BillEmail = { Address: clip(lead.email, 100) };
  let qboInv: any;
  if (inv.qbo_id) {
    const cur = (await qbo(c, "GET", "invoice/" + inv.qbo_id)).Invoice;
    qboInv = (await qbo(c, "POST", "invoice", { ...body, Id: inv.qbo_id, SyncToken: cur.SyncToken, sparse: false })).Invoice;
  } else {
    qboInv = (await qbo(c, "POST", "invoice", body)).Invoice;
  }
  // Payments recorded in the portal become QuickBooks payments applied to this invoice (each one once).
  for (const p of pays || []) {
    if (p.qbo_id || !(Number(p.amount) > 0)) continue;
    const pm = (await qbo(c, "POST", "payment", { CustomerRef: { value: custId }, TotalAmt: r2(p.amount), TxnDate: p.paid_on,
      PaymentRefNum: clip(p.reference, 21) || undefined, PrivateNote: [p.method, p.note].filter(Boolean).join(" - ").slice(0, 4000) || undefined,
      Line: [{ Amount: r2(p.amount), LinkedTxn: [{ TxnId: qboInv.Id, TxnType: "Invoice" }] }] })).Payment;
    await sb.from("invoice_payments").update({ qbo_id: pm.Id }).eq("id", p.id);
  }
  await sb.from("invoices").update({ qbo_id: qboInv.Id, qbo_synced_at: new Date().toISOString(), qbo_error: null }).eq("id", inv.id);
  return { qbo_id: qboInv.Id, doc_number: qboInv.DocNumber };
}

// ---------- the Intuit redirect ----------
async function callback(url: URL) {
  const back = (q: string) => new Response(null, { status: 302, headers: { Location: PORTAL + "?qbo=" + q } });
  if (url.searchParams.get("error")) return back("cancelled");
  const st = await readState(url.searchParams.get("state") || ""), code = url.searchParams.get("code"), realm = url.searchParams.get("realmId");
  if (!st || !code || !realm) return back("failed");
  const sb = db();
  try {
    const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: REDIRECT });
    const row: any = { company_id: st.c, realm_id: realm, env: ENV, access_token: t.access_token, refresh_token: t.refresh_token,
      access_expires_at: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(), connected_by: st.e, connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), item_id: null, last_error: null };
    await sb.from("qbo_connections").upsert(row, { onConflict: "company_id" });
    try { const info = await qbo(row, "GET", `companyinfo/${realm}`); await sb.from("qbo_connections").update({ qbo_company_name: info.CompanyInfo?.CompanyName || null }).eq("company_id", st.c); } catch { /* name is optional */ }
    return back("connected");
  } catch (e) {
    console.log("QBO CALLBACK ERROR: " + (e as Error).message);
    return back("failed");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET" && (url.pathname.endsWith("/callback") || url.searchParams.get("cb"))) return await callback(url);
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  const b = await req.json().catch(() => ({}));
  const sb = db();
  try {
    if (!CID || !CSECRET) return out({ error: "QuickBooks isn't set up on FixAFlood yet (missing app keys)." }, 503);
    const me = await member(sb, clip(b.access_token, 4000), clip(b.company_id, 60));
    if (!me) return out({ error: "Sign in again." }, 401);
    const cid = me.co.id;
    if (b.action === "status") {
      const { data: c } = await sb.from("qbo_connections").select("realm_id,env,qbo_company_name,connected_at,connected_by,last_error").eq("company_id", cid).maybeSingle();
      return out(c ? { connected: true, ...c } : { connected: false, env: ENV });
    }
    if (b.action === "connect") {
      if (!me.owner) return out({ error: "Only the company owner or an admin can connect QuickBooks." }, 403);
      const u = "https://appcenter.intuit.com/connect/oauth2?" + new URLSearchParams({ client_id: CID, response_type: "code",
        scope: "com.intuit.quickbooks.accounting", redirect_uri: REDIRECT, state: await makeState(cid, me.email) });
      return out({ url: u });
    }
    if (b.action === "disconnect") {
      if (!me.owner) return out({ error: "Only the company owner or an admin can disconnect QuickBooks." }, 403);
      const { data: c } = await sb.from("qbo_connections").select("refresh_token").eq("company_id", cid).maybeSingle();
      if (c) await fetch("https://developer.api.intuit.com/v2/oauth2/tokens/revoke", { method: "POST",
        headers: { Authorization: "Basic " + btoa(CID + ":" + CSECRET), Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ token: c.refresh_token }) }).catch(() => {});
      await sb.from("qbo_connections").delete().eq("company_id", cid);
      return out({ ok: true });
    }
    if (b.action === "sync_invoice") {
      const c = await conn(sb, cid);
      try { return out({ ok: true, ...(await syncInvoice(sb, c, clip(b.invoice_id, 60))) }); }
      catch (e) { const m = (e as Error).message; await sb.from("invoices").update({ qbo_error: m.slice(0, 500) }).eq("id", clip(b.invoice_id, 60)).eq("company_id", cid); return out({ error: m }, 400); }
    }
    if (b.action === "sync_all") {
      const c = await conn(sb, cid);
      const { data: invs } = await sb.from("invoices").select("id").eq("company_id", cid).not("status", "in", "(draft,void)").is("qbo_id", null).limit(50);
      let synced = 0; const failed: string[] = [];
      for (const i of invs || []) {
        try { await syncInvoice(sb, c, i.id); synced++; }
        catch (e) { failed.push((e as Error).message); await sb.from("invoices").update({ qbo_error: (e as Error).message.slice(0, 500) }).eq("id", i.id); }
      }
      return out({ ok: true, synced, failed: failed.length, first_error: failed[0] || null });
    }
    return out({ error: "Unknown action" }, 400);
  } catch (e) {
    const m = (e as Error).message;
    console.log("QBO ERROR: " + m);
    if (b.company_id) await sb.from("qbo_connections").update({ last_error: m.slice(0, 500) }).eq("company_id", clip(b.company_id, 60));
    return out({ error: m }, 400);
  }
});
