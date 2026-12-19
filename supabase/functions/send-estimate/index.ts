// FixAFlood Edge Function: send-estimate
// action "send":   a logged-in company user emails an estimate's signing link to the customer.
// action "signed": the public signing page calls this after a signature; emails the company and a copy to the customer.
// action "send_doc" / "doc_signed": the same two steps for job documents (work authorizations, change orders, releases).
// action "invite_staff": a FixAFlood super admin or admin invites a staff member to the Admin dashboard.
// action "invite_member": a company owner invites a team member (login plus "set your password" email).
// action "send_invoice": email an invoice link to the customer (or several people).
// action "send_package" / "package_view": a job package of documents and photos emailed as one view-only link.
// action "send_agreement" / "agreement_signed": the Territory and Services Agreement between FixAFlood and a partner company.
// Secrets (Supabase > Edge Functions > Secrets): RESEND_API_KEY (required), FROM_EMAIL, SITE_URL (optional).
import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const URL_ = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";
const RESEND = Deno.env.get("RESEND_API_KEY") || "";
const FROM = Deno.env.get("FROM_EMAIL") || "estimates@fixaflood.com";
const SITE = (Deno.env.get("SITE_URL") || "https://fixaflood.com").replace(/\/$/, "");
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const money = (n: unknown) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

async function mail(to: string, subject: string, html: string, fromName: string, replyTo?: string, attachments?: { filename: string; content: string }[]) {
  if (!RESEND) throw new Error("Email is not set up yet: add RESEND_API_KEY in Supabase Edge Function secrets.");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `${fromName.replace(/[<>"]/g, "")} <${FROM}>`, to: to.split(",").map((x) => x.trim()).filter(Boolean), subject, html, ...(replyTo ? { reply_to: replyTo } : {}), ...(attachments && attachments.length ? { attachments } : {}) }),
  });
  if (!r.ok) throw new Error("Email service error: " + (await r.text()).slice(0, 300));
}

// ---------- claim package PDF (attached to the package email) ----------
const b64 = (u8: Uint8Array) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const clean = (t: unknown) => String(t ?? "").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, " ");
async function packagePdf(admin: any, co: any, lead: any, title: string, note: string, invs: any[], ests: any[], docs: any[], photos: any[]) {
  const pdf = await PDFDocument.create(); const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const NAVY = rgb(0, 0.15, 0.3), GREY = rgb(0.4, 0.43, 0.5), W = 612, H = 792, M = 50;
  let page = pdf.addPage([W, H]), y = H - M;
  const np = () => { page = pdf.addPage([W, H]); y = H - M; };
  const need = (h: number) => { if (y - h < M) np(); };
  const wrapT = (t: string, font: any, size: number, maxW: number) => { const out: string[] = []; for (const para of clean(t).split(/\n/)) { let cur = ""; for (const w of para.split(/\s+/)) { const tt = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(tt, size) > maxW && cur) { out.push(cur); cur = w; } else cur = tt; } out.push(cur); } return out; };
  const text = (t: string, o: { font?: any; size?: number; color?: any; x?: number; w?: number } = {}) => { const font = o.font || f, size = o.size || 10, x = o.x ?? M;
    for (const ln of wrapT(t, font, size, o.w || W - 2 * M - (x - M))) { need(size + 4); page.drawText(ln, { x, y: y - size, size, font, color: o.color || rgb(0.08, 0.13, 0.24) }); y -= size + 4; } };
  const money2 = (n: number) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // cover
  text(co.name || "", { font: fb, size: 20, color: NAVY }); y -= 4;
  text([co.phone, co.email, co.website].filter(Boolean).join("  |  "), { size: 9, color: GREY }); if (co.license_info) text(co.license_info, { size: 9, color: GREY });
  y -= 20; text(title, { font: fb, size: 16 });
  const rows: [string, string][] = [["Property", lead.address || ""], ["Customer", ((lead.first_name || "") + " " + (lead.last_name || "")).trim()], ["Claim number", lead.claim_number || ""], ["Insurance", lead.insurance_company || ""], ["Prepared", new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })]];
  y -= 6; for (const [k, v] of rows) if (v) { need(16); page.drawText(k, { x: M, y: y - 10, size: 10, font: fb, color: GREY }); page.drawText(clean(v).slice(0, 90), { x: M + 110, y: y - 10, size: 10, font: f }); y -= 16; }
  if (note) { y -= 10; text(note, { size: 10 }); }
  y -= 10; text("Contents", { font: fb, size: 12, color: NAVY });
  for (const x of invs) text("- Invoice " + (x.invoice_no || "") + ": " + money2(x.total), { size: 10 });
  for (const e of ests) text("- Estimate " + (e.estimate_no || "") + " " + (e.title || "") + ": " + money2(e.total), { size: 10 });
  for (const d of docs) text("- " + d.title + (d.signed_at ? " (signed " + String(d.signed_at).slice(0, 10) + ")" : ""), { size: 10 });
  if (photos.length) text("- " + photos.length + " photo" + (photos.length === 1 ? "" : "s"), { size: 10 });
  // line-item sections
  const lineTable = (heading: string, lines: any[], total: number, extra: [string, number][]) => {
    np(); text(heading, { font: fb, size: 14, color: NAVY }); y -= 4;
    const cols = [M, M + 300, M + 350, M + 400, M + 460];
    need(16); ["Description", "Qty", "Unit", "Price", "Amount"].forEach((h, i) => page.drawText(h, { x: cols[i], y: y - 9, size: 9, font: fb, color: GREY })); y -= 16;
    let sec = "";
    for (const l of lines.filter((l: any) => Number(l.qty || 0) !== 0 && !/^#/.test(String(l.description || "").trim()))) {
      if (l.section && l.section !== sec) { sec = l.section; y -= 2; text(sec, { font: fb, size: 10 }); }
      const d = wrapT(l.description || "", f, 9, 290); need(d.length * 12 + 2);
      const yy = y; d.forEach((ln, i) => page.drawText(ln, { x: cols[0], y: yy - 9 - i * 12, size: 9, font: f }));
      page.drawText(String(Number(l.qty || 0)), { x: cols[1], y: yy - 9, size: 9, font: f }); page.drawText(clean(l.unit || ""), { x: cols[2], y: yy - 9, size: 9, font: f });
      page.drawText(money2(l.unit_price), { x: cols[3], y: yy - 9, size: 9, font: f }); page.drawText(money2(Number(l.qty || 0) * Number(l.unit_price || 0)), { x: cols[4], y: yy - 9, size: 9, font: f });
      y -= d.length * 12 + 2;
    }
    y -= 8; for (const [k, v] of extra) if (v) { need(14); page.drawText(k, { x: cols[3] - 40, y: y - 10, size: 10, font: f }); page.drawText(money2(v), { x: cols[4], y: y - 10, size: 10, font: f }); y -= 14; }
    need(16); page.drawText("Total", { x: cols[3] - 40, y: y - 11, size: 11, font: fb }); page.drawText(money2(total), { x: cols[4], y: y - 11, size: 11, font: fb }); y -= 18;
  };
  for (const x of invs) { const { data: ln } = await admin.from("invoice_lines").select("*").eq("invoice_id", x.id).order("seq");
    lineTable("Invoice " + (x.invoice_no || ""), ln || [], Number(x.total || 0), [["Subtotal", Number(x.subtotal || 0)], ["O&P", Number(x.op_amount || 0)], ["Tax", Number(x.tax_amount || 0)], ["Paid", -Number(x.amount_paid || 0)]]); }
  for (const e of ests) { const { data: ln } = await admin.from("estimate_lines").select("*").eq("estimate_id", e.id).order("seq");
    lineTable("Estimate " + (e.estimate_no || "") + (e.title ? ": " + e.title : ""), ln || [], Number(e.total || 0), [["Subtotal", Number(e.subtotal || 0)], ["O&P", Number(e.op_amount || 0)], ["Tax", Number(e.tax_amount || 0)]]); }
  // photos, two per page
  const ph = photos.slice(0, 40); let slot = 0;
  for (const p of ph) {
    try {
      const { data: su } = await admin.storage.from("job-photos").createSignedUrl(p.path, 600, { transform: { width: 1000, quality: 70 } });
      let r = su?.signedUrl ? await fetch(su.signedUrl) : null;
      if (!r || !r.ok) { const { data: s2 } = await admin.storage.from("job-photos").createSignedUrl(p.path, 600); r = s2?.signedUrl ? await fetch(s2.signedUrl) : null; }
      if (!r || !r.ok) continue; const bytes = new Uint8Array(await r.arrayBuffer()); if (bytes.length > 2_500_000) continue;
      const img = bytes[0] === 0x89 ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      if (slot % 2 === 0) { np(); if (slot === 0) { text("Photos", { font: fb, size: 14, color: NAVY }); } }
      const boxH = (H - 2 * M - 60) / 2, boxW = W - 2 * M, sc = Math.min(boxW / img.width, (boxH - 30) / img.height);
      const iw = img.width * sc, ih = img.height * sc, top = slot % 2 === 0 ? y : H - M - 30 - boxH;
      page.drawImage(img, { x: M + (boxW - iw) / 2, y: top - ih, width: iw, height: ih });
      page.drawText(clean([p.room, p.caption, String(p.created_at || "").slice(0, 10)].filter(Boolean).join("  |  ")).slice(0, 110), { x: M, y: top - ih - 14, size: 9, font: f, color: GREY });
      y = top - ih - 30; slot++;
    } catch { /* skip a photo that can't be read */ }
  }
  const pages = pdf.getPages(); pages.forEach((pg, i) => pg.drawText(clean((co.name || "") + "  |  " + title + "  |  Page " + (i + 1) + " of " + pages.length), { x: M, y: 24, size: 8, font: f, color: GREY }));
  return await pdf.save();
}

function shell(co: any, inner: string) {
  const logo = co.logo_url ? `<img src="${esc(co.logo_url)}" alt="${esc(co.name)}" style="max-height:60px;max-width:220px;margin-bottom:12px">` : `<div style="font-size:20px;font-weight:700;margin-bottom:12px">${esc(co.name)}</div>`;
  const foot = [co.phone, co.email, co.website].filter(Boolean).map(esc).join(" &middot; ");
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f6f9;padding:24px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:28px;color:#14213d">${logo}${inner}
  <hr style="border:none;border-top:1px solid #e3e7ee;margin:24px 0 12px"><div style="font-size:12px;color:#6b7385">${esc(co.name)}${foot ? "<br>" + foot : ""}${co.license_info ? "<br>" + esc(co.license_info) : ""}</div></div></div>`;
}
const button = (href: string, label: string) => `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#0b5cad;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">${esc(label)}</a></p>`;


// Review buttons that go through fixaflood.com/r/ so a click stops the weekly reminders
const REVIEW_SITES = [["google", "google_review_url", "Review us on Google"], ["yelp", "yelp_url", "Review us on Yelp"], ["facebook", "facebook_url", "Review us on Facebook"], ["bbb", "bbb_url", "Review us on the BBB"], ["angi", "angi_url", "Review us on Angi"], ["homeadvisor", "homeadvisor_url", "Review us on HomeAdvisor"], ["nextdoor", "nextdoor_url", "Recommend us on Nextdoor"], ["houzz", "houzz_url", "Review us on Houzz"], ["thumbtack", "thumbtack_url", "Review us on Thumbtack"], ["other", "other_review_url", ""]];
function reviewButtons(co: any, token: string) {
  const st = co?.doc_settings || {};
  return REVIEW_SITES.filter((x) => /^https?:\/\//i.test(String(st[x[1]] || ""))).map((x) =>
    `<a href="${esc(SITE + "/r/?t=" + token + "&s=" + x[0])}" style="background:#0b5cad;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:700;display:inline-block;margin:0 8px 8px 0">${esc(x[2] || st.other_review_label || "Leave a review")}</a>`).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  let b: any = {}; try { b = await req.json(); } catch { return out({ error: "Bad request" }, 400); }
  const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
  try {
    if (b.action === "send") {
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      // Row-level security decides access: if this user cannot read the estimate, they cannot send it.
      const { data: e } = await userDb.from("estimates").select("*").eq("id", b.estimate_id).maybeSingle();
      if (!e) return out({ error: "Estimate not found, or you do not have access to it." }, 404);
      if (e.status === "void" || e.status === "signed") return out({ error: "This estimate is " + e.status + " and cannot be sent." }, 400);
      const to = String(b.to || "").trim().toLowerCase();
      if (!okEmail(to)) return out({ error: "Please enter a valid customer email." }, 400);
      const { data: co } = await admin.from("companies").select("*").eq("id", e.company_id).single();
      const { data: lead } = await admin.from("leads").select("first_name,last_name").eq("id", e.lead_id).maybeSingle();
      const first = (lead?.first_name || "").trim() || "there";
      const link = `${SITE}/sign/?t=${e.public_token}`;
      const note = String(b.message || "").trim().slice(0, 2000);
      const html = shell(co, `<p>Hi ${esc(first)},</p><p>Here is your estimate <b>${esc(e.estimate_no)}</b>${e.title ? " for " + esc(e.title) : ""} from ${esc(co.name)}.</p>
        <p style="font-size:22px;font-weight:700;margin:8px 0">${money(e.total)}</p>
        ${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}
        <p>You can review every line and sign online. It takes about a minute.</p>${button(link, "Review and sign")}
        <p style="font-size:13px;color:#6b7385">Questions? Just reply to this email${co.phone ? " or call " + esc(co.phone) : ""}.</p>`);
      await mail(to, `Your estimate ${e.estimate_no} from ${co.name}`, html, co.name, co.email || undefined);
      await admin.from("estimates").update({ status: ["draft", "declined"].includes(e.status) ? "sent" : e.status, sent_at: new Date().toISOString(), sent_to: to, send_count: (e.send_count || 0) + 1 }).eq("id", e.id);
      await admin.from("lead_activities").insert({ lead_id: e.lead_id, kind: "system", body: `Estimate ${e.estimate_no} emailed to ${to} for signature`, author_email: u.user.email });
      return out({ ok: true, to });
    }

    if (b.action === "signed") {
      const { data: e } = await admin.from("estimates").select("*").eq("public_token", b.t).maybeSingle();
      if (!e || e.status !== "signed" || e.signed_notified_at) return out({ ok: true, skipped: true });
      // claim it first so a double call cannot send twice
      const { data: claimed } = await admin.from("estimates").update({ signed_notified_at: new Date().toISOString() }).eq("id", e.id).is("signed_notified_at", null).select("id");
      if (!claimed?.length) return out({ ok: true, skipped: true });
      const { data: co } = await admin.from("companies").select("*").eq("id", e.company_id).single();
      const { data: lead } = await admin.from("leads").select("first_name,last_name,email,address").eq("id", e.lead_id).maybeSingle();
      const { data: sg } = await admin.from("estimate_signatures").select("signer_email").eq("estimate_id", e.id).eq("action", "signed").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const link = `${SITE}/sign/?t=${e.public_token}`;
      const when = new Date(e.signed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
      const sent: string[] = [];
      if (co.email && okEmail(co.email)) {
        await mail(co.email, `Signed: estimate ${e.estimate_no} (${money(e.total)})`, shell(co, `<p><b>${esc(e.signer_name)}</b> signed estimate <b>${esc(e.estimate_no)}</b> for <b>${money(e.total)}</b> on ${esc(when)}.</p>${lead?.address ? `<p>Property: ${esc(lead.address)}</p>` : ""}${button(SITE + "/portal/", "Open the Pro Portal")}`), "FixAFlood");
        sent.push("company");
      }
      const cust = String(sg?.signer_email || lead?.email || "").trim();
      if (cust && okEmail(cust)) {
        await mail(cust, `Your signed estimate ${e.estimate_no} from ${co.name}`, shell(co, `<p>Thank you, ${esc(e.signer_name)}. We received your signature on estimate <b>${esc(e.estimate_no)}</b> for <b>${money(e.total)}</b>.</p><p>You can view or print your signed copy anytime:</p>${button(link, "View signed estimate")}`), co.name, co.email || undefined);
        sent.push("customer");
      }
      return out({ ok: true, sent });
    }
    if (b.action === "send_doc") {
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const { data: d } = await userDb.from("job_documents").select("*").eq("id", b.document_id).maybeSingle();
      if (!d) return out({ error: "Document not found, or you do not have access to it." }, 404);
      if (["void", "signed", "declined"].includes(d.status)) return out({ error: "This document is " + d.status + " and cannot be sent." }, 400);
      const to = String(b.to || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).join(",");
      if (!to || !to.split(",").every(okEmail)) return out({ error: "Please enter a valid email. Separate several with commas." }, 400);
      const { data: co } = await admin.from("companies").select("*").eq("id", d.company_id).single();
      const { data: lead } = await admin.from("leads").select("first_name,address,claim_number").eq("id", d.lead_id).maybeSingle();
      if (d.kind === "drying_report") {
        const rlink = `${SITE}/sign/?d=${d.public_token}`;
        const rnote = String(b.message || "").trim().slice(0, 2000);
        const rhtml = shell(co, `<p>Hello,</p><p>${esc(co.name)} sent the <b>${esc(d.title)}</b>${lead?.address ? " for " + esc(lead.address) : ""}${lead?.claim_number ? " (claim " + esc(lead.claim_number) + ")" : ""}.</p>
          ${rnote ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(rnote)}</p>` : ""}
          <p>It shows the moisture readings and drying charts for each monitoring point, atmospheric readings with grain depression, and the drying equipment used.</p>${button(rlink, "View the drying report")}
          <p style="font-size:13px;color:#6b7385">You can print it or save it as a PDF from that page. Questions? Reply to this email${co.phone ? " or call " + esc(co.phone) : ""}.</p>`);
        await mail(to, `${d.title}: ${lead?.address || co.name}`, rhtml, co.name, co.email || undefined);
        await admin.from("job_documents").update({ status: d.status === "draft" ? "sent" : d.status, sent_at: new Date().toISOString(), sent_to: to, send_count: (d.send_count || 0) + 1 }).eq("id", d.id);
        await admin.from("lead_activities").insert({ lead_id: d.lead_id, kind: "system", body: `${d.title} emailed to ${to}`, author_email: u.user.email });
        return out({ ok: true, to });
      }
      const first = (lead?.first_name || "").trim() || "there";
      const link = `${SITE}/sign/?d=${d.public_token}`;
      const note = String(b.message || "").trim().slice(0, 2000);
      const html = shell(co, `<p>Hi ${esc(first)},</p><p>${esc(co.name)} sent you a document to review and sign: <b>${esc(d.title)}</b>.</p>
        ${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}
        <p>You can read it, fill in anything highlighted, and sign online from your phone or computer.</p>${button(link, "Review and sign")}
        <p style="font-size:13px;color:#6b7385">Questions? Just reply to this email${co.phone ? " or call " + esc(co.phone) : ""}.</p>`);
      await mail(to, `Please sign: ${d.title} from ${co.name}`, html, co.name, co.email || undefined);
      await admin.from("job_documents").update({ status: d.status === "draft" ? "sent" : d.status, sent_at: new Date().toISOString(), sent_to: to, send_count: (d.send_count || 0) + 1 }).eq("id", d.id);
      await admin.from("lead_activities").insert({ lead_id: d.lead_id, kind: "system", body: `${d.title} emailed to ${to} for signature`, author_email: u.user.email });
      return out({ ok: true, to });
    }

    if (b.action === "doc_signed") {
      const { data: d } = await admin.from("job_documents").select("*").eq("public_token", b.t).maybeSingle();
      if (!d || d.status !== "signed" || d.signed_notified_at) return out({ ok: true, skipped: true });
      const { data: claimed } = await admin.from("job_documents").update({ signed_notified_at: new Date().toISOString() }).eq("id", d.id).is("signed_notified_at", null).select("id");
      if (!claimed?.length) return out({ ok: true, skipped: true });
      const { data: co } = await admin.from("companies").select("*").eq("id", d.company_id).single();
      const { data: lead } = await admin.from("leads").select("email,address").eq("id", d.lead_id).maybeSingle();
      const { data: sg } = await admin.from("document_signatures").select("signer_email").eq("document_id", d.id).eq("action", "signed").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const link = `${SITE}/sign/?d=${d.public_token}`;
      const when = new Date(d.signed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
      const sent: string[] = [];
      if (co.email && okEmail(co.email)) {
        await mail(co.email, `Signed: ${d.title} (${d.signer_name})`, shell(co, `<p><b>${esc(d.signer_name)}</b> signed <b>${esc(d.title)}</b> on ${esc(when)}.</p>${lead?.address ? `<p>Property: ${esc(lead.address)}</p>` : ""}${button(SITE + "/portal/document/?id=" + d.id, "Open the signed document")}`), "FixAFlood");
        sent.push("company");
      }
      // Certificate of Satisfaction: private heads-up to the owner on a low score (the customer still gets the same review request)
      if (d.kind === "certificate_satisfaction" && co.email && okEmail(co.email)) {
        const { data: sv } = await admin.from("document_signatures").select("customer_values").eq("document_id", d.id).eq("action", "signed").order("created_at", { ascending: false }).limit(1).maybeSingle();
        const scores = Object.entries(sv?.customer_values || {}).filter(([, v]) => typeof v === "number" && v >= 1 && v <= 10) as [string, number][];
        const low = scores.filter(([, v]) => v <= 6), avg = scores.length ? scores.reduce((a, [, v]) => a + v, 0) / scores.length : null;
        if (low.length || (avg !== null && avg < 8)) {
          await mail(co.email, `Low satisfaction score: ${d.signer_name} (${avg?.toFixed(1)} average)`, shell(co, `<p><b>${esc(d.signer_name)}</b> signed the Certificate of Satisfaction with an average score of <b>${avg?.toFixed(1)}</b> out of 10.</p>`
            + (low.length ? `<p>Low scores:</p><ul>${low.map(([k, v]) => `<li>${esc(k.replace(/_/g, " "))}: ${v}</li>`).join("")}</ul>` : "")
            + `<p>A quick call to make it right can turn this around.</p>${button(SITE + "/portal/document/?id=" + d.id, "Open the certificate")}`), "FixAFlood");
          await admin.from("lead_activities").insert({ lead_id: d.lead_id, kind: "system", body: `Low satisfaction score (${avg?.toFixed(1)} average). Owner alerted.`, author_email: "system" });
        }
      }
      const cust = String(sg?.signer_email || lead?.email || "").trim();
      if (cust && okEmail(cust)) {
        let extra = "";
        if (d.kind === "certificate_satisfaction") {
          const { data: rq } = await admin.from("review_requests").select("token").eq("document_id", d.id).maybeSingle();
          const btns = rq ? reviewButtons(co, rq.token) : "";
          if (btns) extra = `<p style="margin-top:20px"><b>Would you share your experience?</b> A short review helps other families find help fast.</p><p>${btns}</p>`;
        }
        await mail(cust, `Your signed copy: ${d.title} from ${co.name}`, shell(co, `<p>Thank you, ${esc(d.signer_name)}. We received your signature on <b>${esc(d.title)}</b>.</p><p>You can view or print your signed copy anytime:</p>${button(link, "View signed document")}${extra}`), co.name, co.email || undefined);
        sent.push("customer");
      }
      return out({ ok: true, sent });
    }

    if (b.action === "new_lead") {
      const { data: l } = await admin.from("leads").select("*").eq("id", b.lead_id).maybeSingle();
      if (!l || !l.company_id || l.alerted_at) return out({ ok: true, skipped: true });
      const { data: claimed } = await admin.from("leads").update({ alerted_at: new Date().toISOString() }).eq("id", l.id).is("alerted_at", null).select("id");
      if (!claimed?.length) return out({ ok: true, skipped: true });
      const { data: co } = await admin.from("companies").select("*").eq("id", l.company_id).single();
      const { data: mem } = await admin.from("company_members").select("email,notify_leads").eq("company_id", l.company_id);
      const to = [...new Set([...(mem || []).filter((m: any) => m.notify_leads !== false).map((m: any) => String(m.email).toLowerCase()),
        ...(co?.email ? [String(co.email).toLowerCase()] : [])].filter(okEmail))];
      if (!to.length) return out({ ok: true, skipped: true, reason: "no recipients" });
      const name = [l.first_name, l.last_name].filter(Boolean).join(" ") || "New caller";
      const rows = [["Phone", l.phone ? `<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : ""], ["Email", l.email ? esc(l.email) : ""],
        ["Address", esc([l.address, l.zip].filter(Boolean).join(" "))], ["Damage", esc(l.damage_type || "")], ["Source", esc(l.source || "")],
        ["What they said", esc([l.description, l.answers].filter(Boolean).join("\n\n")).replace(/\n/g, "<br>")]]
        .filter((r) => r[1]).map((r) => `<tr><td style="padding:4px 10px 4px 0;color:#6b7385;vertical-align:top">${r[0]}</td><td style="padding:4px 0">${r[1]}</td></tr>`).join("");
      const html = shell(co, `<p style="font-size:18px;font-weight:700;margin:0 0 4px">New lead: ${esc(name)}</p>
        <p style="margin:0 0 12px;color:#b42318;font-weight:700">Call within 15 minutes. The first company to call usually wins the job.</p>
        <table style="font-size:14px;border-collapse:collapse">${rows}</table>
        ${l.phone ? button("tel:" + l.phone, "Call " + l.phone) : ""}${button(SITE + "/portal/?lead=" + l.id, "Open in the Pro Portal")}`);
      await mail(to.join(","), `New lead: ${name}${l.damage_type ? " · " + l.damage_type : ""}${l.zip ? " · " + l.zip : ""}`, html, "FixAFlood Leads");
      return out({ ok: true, to });
    }

    if (b.action === "review_reminders") {
      const { data: due } = await admin.from("review_requests").select("*").is("clicked_at", null).is("stopped_at", null)
        .lt("sent_count", 4).lte("next_send_at", new Date().toISOString()).order("next_send_at").limit(200);
      let sent = 0;
      for (const r of due || []) {
        const { data: co } = await admin.from("companies").select("*").eq("id", r.company_id).single();
        const btns = reviewButtons(co, r.token);
        const next = new Date(Date.now() + 7 * 864e5).toISOString();
        if (!btns || !okEmail(r.email || "")) { await admin.from("review_requests").update({ next_send_at: next }).eq("id", r.id); continue; }
        const first = String(r.name || "").split(" ")[0] || "there";
        const n = (r.sent_count || 0) + 1;
        const html = shell(co, `<p>Hi ${esc(first)},</p><p>Thank you again for choosing ${esc(co.name)}. If you have a minute, would you share your experience? A short review helps other families find help fast.</p>
          <p>${btns}</p>
          <p style="font-size:13px;color:#6b7385;margin-top:18px"><a href="${esc(SITE + "/r/?t=" + r.token + "&stop=reviewed")}">I already left a review</a> &nbsp;·&nbsp; <a href="${esc(SITE + "/r/?t=" + r.token + "&stop=unsubscribe")}">Stop these reminders</a></p>`);
        try {
          await mail(r.email, n === 1 ? `How did we do, ${first}?` : `A quick favor from ${co.name}`, html, co.name, co.email || undefined);
          await admin.from("review_requests").update({ sent_count: n, last_sent_at: new Date().toISOString(), next_send_at: next,
            ...(n >= 4 ? { stopped_at: new Date().toISOString(), stop_reason: "max_reached" } : {}) }).eq("id", r.id);
          await admin.from("lead_activities").insert({ lead_id: r.lead_id, kind: "system", body: `Review reminder ${n} of 4 emailed to ${r.email}`, author_email: "system" });
          sent++;
        } catch (_) { /* try again next run */ }
      }
      return out({ ok: true, sent });
    }

    if (b.action === "send_agreement") {
      // FixAFlood staff only: countersign and email the Territory and Services Agreement to the partner
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: staff } = await userDb.rpc("is_staff");
      if (!staff) return out({ error: "Only the FixAFlood team can send agreements." }, 403);
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      const { data: a } = await admin.from("partner_agreements").select("*").eq("id", b.agreement_id).maybeSingle();
      if (!a) return out({ error: "Agreement not found." }, 404);
      if (["void", "signed", "declined"].includes(a.status)) return out({ error: "This agreement is " + a.status + " and cannot be sent." }, 400);
      const to = String(b.to || "").trim().toLowerCase();
      if (!okEmail(to)) return out({ error: "Please enter a valid email." }, 400);
      const signer = String(b.signer_name || "").trim(), title = String(b.signer_title || "").trim();
      if (signer.length < 2) return out({ error: "Type the name of the FixAFlood person signing." }, 400);
      let co: any = a.company_id ? (await admin.from("companies").select("name").eq("id", a.company_id).single()).data : null;
      if (a.deal_id) {
        // Deal documents (Script 094): the legal gate decides what can go out
        const { data: d } = await admin.from("deals").select("*").eq("id", a.deal_id).single();
        co = { name: d?.partner_company || d?.partner_name || "your company" };
        const k = String(a.doc_key || "");
        if (k !== "deal_term_sheet" && !d?.attorney_reviewed) return out({ error: "Locked: tick \"Attorney reviewed\" on this deal after Tim approves the documents." }, 403);
        if (["franchise_agreement", "franchise_guaranty", "fdd_receipt"].includes(k)) {
          const { data: ci } = await admin.from("compliance_items").select("label,done");
          const open = (ci || []).filter((x: any) => !x.done);
          if (open.length) return out({ error: "Locked until the franchise compliance checklist is complete: " + open.map((x: any) => x.label).join("; ") }, 403);
        }
      }
      const link = `${SITE}/sign/?a=${a.public_token}`;
      const note = String(b.message || "").trim().slice(0, 2000);
      const faf = { name: "FixAFlood", logo_url: "https://fixaflood.com/assets/fixaflood-logo@2x.png", phone: "(855) 349-2356", email: "partners@fixaflood.com", website: "fixaflood.com" };
      const html = shell(faf, `<p>Hello,</p><p>Here is the FixAFlood <b>${esc(a.title)}</b> for <b>${esc(co?.name)}</b>${a.deal_id ? "" : ", with your territories, services and monthly fees"}.</p>
        ${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}
        <p>Please read it and sign online. It takes a few minutes from a phone or computer.</p>${button(link, "Review and sign the agreement")}
        <p style="font-size:13px;color:#6b7385">Questions? Reply to this email or call (855) 349-2356.</p>`);
      await mail(to, `Please sign: FixAFlood ${a.title} for ${co?.name}`, html, "FixAFlood Partners", "partners@fixaflood.com");
      await admin.from("partner_agreements").update({ status: a.status === "draft" ? "sent" : a.status, sent_at: new Date().toISOString(), sent_to: to,
        send_count: (a.send_count || 0) + 1, faf_signer_name: signer, faf_signer_title: title || null, faf_signed_at: a.faf_signed_at || new Date().toISOString(),
        created_by: a.created_by || u?.user?.email }).eq("id", a.id);
      return out({ ok: true, to });
    }

    if (b.action === "agreement_signed") {
      const { data: a } = await admin.from("partner_agreements").select("*").eq("public_token", b.t).maybeSingle();
      if (!a || a.status !== "signed" || a.signed_notified_at) return out({ ok: true, skipped: true });
      const { data: claimed } = await admin.from("partner_agreements").update({ signed_notified_at: new Date().toISOString() }).eq("id", a.id).is("signed_notified_at", null).select("id");
      if (!claimed?.length) return out({ ok: true, skipped: true });
      let co: any = a.company_id ? (await admin.from("companies").select("name").eq("id", a.company_id).single()).data : null;
      if (a.deal_id) {
        const { data: d } = await admin.from("deals").select("*").eq("id", a.deal_id).single();
        co = { name: d?.partner_company || d?.partner_name || "" };
        const next = a.doc_key === "deal_term_sheet" ? "negotiating" : ["deal_operating_terms", "deal_brand_license", "franchise_agreement"].includes(a.doc_key) ? "signed" : null;
        if (d && next && ["prospect", "term_sheet", "negotiating"].includes(d.status)) await admin.from("deals").update({ status: next, updated_at: new Date().toISOString() }).eq("id", d.id);
      }
      const { data: tp } = await admin.from("agreement_templates").select("settings").eq("key", "territory_services").maybeSingle();
      const fafEmail = String(tp?.settings?.faf_email || "partners@fixaflood.com");
      const faf = { name: "FixAFlood", logo_url: "https://fixaflood.com/assets/fixaflood-logo@2x.png", phone: "(855) 349-2356", email: fafEmail, website: "fixaflood.com" };
      const when = new Date(a.signed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
      const link = `${SITE}/sign/?a=${a.public_token}`;
      const notify = [fafEmail, a.created_by].filter((x, i, arr) => x && okEmail(x) && arr.indexOf(x) === i).join(",");
      if (notify) await mail(notify, `Agreement signed: ${co?.name} (${a.signer_name})`, shell(faf, `<p><b>${esc(a.signer_name)}</b>${a.signer_title ? ", " + esc(a.signer_title) : ""} signed the <b>${esc(a.title)}</b> for <b>${esc(co?.name)}</b> on ${esc(when)}.</p>
        <p>${a.deal_id ? "Next: open Admin, Deals, to see the deal and send the next document." : "Next: collect the first payment, then open Admin, Agreements, and click Activate to assign the territories and turn on the portal suite."}</p>${button(SITE + "/admin/", "Open Admin")}${button(link, "View the signed agreement")}`), "FixAFlood");
      if (a.signer_email && okEmail(a.signer_email)) await mail(a.signer_email, `Your signed copy: FixAFlood ${a.title}`, shell(faf, `<p>Thank you, ${esc(a.signer_name)}. We received your signature on the <b>${esc(a.title)}</b> for <b>${esc(co?.name)}</b>.</p>
        <p>We will be in touch shortly to finish setup. You can view or print your signed copy anytime:</p>${button(link, "View signed agreement")}`), "FixAFlood Partners", fafEmail);
      return out({ ok: true });
    }

    if (b.action === "send_invoice") {
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const { data: inv } = await userDb.from("invoices").select("*").eq("id", b.invoice_id).maybeSingle();
      if (!inv) return out({ error: "Invoice not found, or you do not have access to it." }, 404);
      if (inv.status === "void") return out({ error: "This invoice is void." }, 400);
      const to = String(b.to || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).join(",");
      if (!to || !to.split(",").every(okEmail)) return out({ error: "Please enter a valid email. Separate several with commas." }, 400);
      const { data: co } = await admin.from("companies").select("*").eq("id", inv.company_id).single();
      const { data: lead } = await admin.from("leads").select("first_name,address,claim_number").eq("id", inv.lead_id).maybeSingle();
      const link = `${SITE}/invoice/?t=${inv.public_token}`;
      const bal = Number(inv.total || 0) - Number(inv.amount_paid || 0);
      const note = String(b.message || "").trim().slice(0, 2000);
      const html = shell(co, `<p>Hi ${esc((lead?.first_name || "").trim() || "there")},</p><p>Here is invoice <b>${esc(inv.invoice_no)}</b> from ${esc(co.name)}${lead?.address ? " for " + esc(lead.address) : ""}${lead?.claim_number ? " (claim " + esc(lead.claim_number) + ")" : ""}.</p>
        <p style="font-size:18px"><b>Balance due: ${money(Math.max(0, bal))}</b>${inv.due_on ? " by " + esc(new Date(inv.due_on + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })) : ""}</p>
        ${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}
        ${button(link, "View invoice")}${inv.payment_instructions ? `<p style="white-space:pre-wrap"><b>How to pay:</b> ${esc(inv.payment_instructions)}</p>` : ""}
        <p style="font-size:13px;color:#6b7385">Questions? Reply to this email${co.phone ? " or call " + esc(co.phone) : ""}.</p>`);
      await mail(to, `Invoice ${inv.invoice_no} from ${co.name}`, html, co.name, co.email || undefined);
      await admin.from("invoices").update({ status: inv.status === "draft" ? "sent" : inv.status, sent_at: new Date().toISOString(), sent_to: to, send_count: (inv.send_count || 0) + 1 }).eq("id", inv.id);
      await admin.from("lead_activities").insert({ lead_id: inv.lead_id, kind: "system", body: `Invoice ${inv.invoice_no} (${money(inv.total)}) emailed to ${to}`, author_email: u.user.email });
      return out({ ok: true, to });
    }


    // ---- Collaborate with a local estimator (Script 090)
    if (["collab_estimators", "collab_share", "collab_message", "collab_return", "collab_status", "collab_file"].includes(b.action)) {
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const who = u.user.email || "";
      const membersOf = async (cid: string) => ((await admin.from("company_members").select("email").eq("company_id", cid)).data || []).map((m: any) => m.email).filter(okEmail);
      const tellCo = async (cid: string, subject: string, inner: string, from: any) => {
        const to = await membersOf(cid); const { data: tco } = await admin.from("companies").select("email").eq("id", cid).single();
        const list = [...new Set([...to, tco?.email].filter((x: any) => x && okEmail(x)).map((x: string) => x.toLowerCase()))].slice(0, 10);
        for (const e of list) await mail(e, subject, shell(from, inner), from.name || "FixAFlood", from.email || undefined).catch(() => {});
      };
      if (b.action === "collab_estimators") {
        const { data: lead } = await userDb.from("leads").select("id,address,zip,company_id").eq("id", b.lead_id).maybeSingle();
        if (!lead) return out({ error: "Job not found." }, 404);
        const { data: mine } = await admin.from("companies").select("state").eq("id", lead.company_id).single();
        const { data: ests } = await admin.from("companies").select("id,name,city,state,logo_url,phone,website").eq("kind", "estimator").eq("onboarding_status", "live").neq("id", lead.company_id).limit(500);
        const { data: prof } = await admin.from("claims_pro_profiles").select("company_id,bio,xactimate,areas,license_states").not("company_id", "is", null);
        const pm: any = {}; (prof || []).forEach((p: any) => pm[p.company_id] = p);
        const list = (ests || []).map((e: any) => ({ ...e, bio: pm[e.id]?.bio ? String(pm[e.id].bio).slice(0, 200) : null, xactimate: pm[e.id]?.xactimate ?? null, same_state: !!mine?.state && e.state === mine.state }))
          .sort((a: any, z: any) => Number(z.same_state) - Number(a.same_state) || String(a.city || "").localeCompare(String(z.city || "")));
        return out({ estimators: list });
      }
      if (b.action === "collab_share") {
        const { data: lead } = await userDb.from("leads").select("*").eq("id", b.lead_id).maybeSingle();
        if (!lead) return out({ error: "Job not found, or you do not have access to it." }, 404);
        const { data: est } = await admin.from("companies").select("*").eq("id", b.estimator_company_id).eq("kind", "estimator").maybeSingle();
        if (!est) return out({ error: "That estimator isn't on FixAFlood." }, 404);
        const { data: dup } = await admin.from("estimate_collabs").select("id").eq("from_lead", lead.id).eq("to_company", est.id).in("status", ["sent", "accepted"]).maybeSingle();
        if (dup) return out({ error: "This job is already shared with " + est.name + "." }, 409);
        const { data: from } = await admin.from("companies").select("*").eq("id", lead.company_id).single();
        const [ph, dc, es] = await Promise.all([
          admin.from("job_photos").select("id").eq("lead_id", lead.id).limit(400),
          admin.from("job_documents").select("id").eq("lead_id", lead.id).neq("status", "void").limit(60),
          admin.from("estimates").select("id").eq("lead_id", lead.id).neq("status", "void").limit(30)]);
        const note = String(b.message || "").trim().slice(0, 3000);
        const { data: pk } = await admin.from("job_packages").insert({ lead_id: lead.id, company_id: lead.company_id, title: "Job file for " + est.name, message: note || null,
          photo_ids: (ph.data || []).map((x: any) => x.id), document_ids: (dc.data || []).map((x: any) => x.id), estimate_ids: (es.data || []).map((x: any) => x.id), invoice_ids: [],
          sent_to: est.email || null, created_by: who }).select("token").single();
        const link = pk ? `${SITE}/p/?t=${pk.token}` : null;
        const copy: any = {}; ["first_name", "last_name", "phone", "email", "address", "zip", "damage_type", "date_of_loss", "property_type", "insurance_company", "claim_number", "policy_number", "adjuster_name", "adjuster_phone", "adjuster_email", "tpa", "service"].forEach((k) => copy[k] = lead[k] ?? null);
        const desc = `Shared by ${from.name} for estimating.${note ? "\n\n" + note : ""}${lead.description ? "\n\nJob notes: " + lead.description : ""}${link ? "\n\nJob file (photos, documents, estimates): " + link : ""}`;
        const { data: nl, error: le } = await admin.from("leads").insert({ ...copy, company_id: est.id, source: "collab", page: "collab:" + from.name, description: desc.slice(0, 8000), alerted_at: new Date().toISOString(), received_at: new Date().toISOString() }).select("id").single();
        if (le) return out({ error: "Could not share: " + le.message }, 500);
        const { data: c } = await admin.from("estimate_collabs").insert({ from_company: from.id, from_lead: lead.id, to_company: est.id, to_lead: nl.id, package_token: pk?.token || null, note: note || null, created_by: who }).select("id").single();
        await tellCo(est.id, `New estimating job from ${from.name}`, `<p>${esc(from.name)} shared a job with you on FixAFlood${lead.address ? " at " + esc(lead.address) : ""}${lead.claim_number ? " (claim " + esc(lead.claim_number) + ")" : ""}.</p>${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}<p>It's a new lead in your workspace with the photos, documents and any estimates attached. Write the estimate there and tap <b>Send back to ${esc(from.name)}</b> when it's ready.</p>${button(SITE + "/portal/?lead=" + nl.id, "Open the job")}${link ? `<p style="font-size:13px"><a href="${esc(link)}">View the job file</a></p>` : ""}`, from);
        return out({ ok: true, collab_id: c?.id });
      }
      // the rest act on one collaboration the user is part of
      const { data: c } = await userDb.from("estimate_collabs").select("*").eq("id", b.collab_id).maybeSingle();
      if (!c) return out({ error: "Not found." }, 404);
      const { data: mineIds } = await userDb.rpc("my_company_ids");
      const ids = new Set((mineIds || []).map((x: any) => typeof x === "string" ? x : x.my_company_ids));
      const want = String(b.as_company || ""); const side = (want && ids.has(want) && [c.to_company, c.from_company].includes(want)) ? want : ids.has(c.to_company) ? c.to_company : c.from_company, other = side === c.to_company ? c.from_company : c.to_company;
      const [{ data: me1 }, { data: them }] = await Promise.all([admin.from("companies").select("*").eq("id", side).single(), admin.from("companies").select("*").eq("id", other).single()]);
      const otherLead = side === c.to_company ? c.from_lead : c.to_lead;
      if (b.action === "collab_file") {
        // The restoration company's whole job file, live and read-only, for the estimator they shared it with.
        if (side !== c.to_company || c.status === "declined" || c.status === "closed") return out({ error: "Not shared with you." }, 403);
        const L = c.from_lead;
        const [ld, ph, mp, mr, at, eq, dc, es] = await Promise.all([
          admin.from("leads").select("first_name,last_name,phone,email,address,zip,damage_type,date_of_loss,property_type,insurance_company,claim_number,policy_number,adjuster_name,adjuster_phone,adjuster_email,tpa,description,answers,intake,first_visit").eq("id", L).single(),
          admin.from("job_photos").select("path,room,caption,created_at").eq("lead_id", L).order("room").order("created_at").limit(400),
          admin.from("moisture_points").select("id,room,location,material,dry_standard,dried_at").eq("lead_id", L).eq("archived", false).order("room"),
          admin.from("moisture_readings").select("point_id,room,location,material,reading,taken_at").eq("lead_id", L).eq("is_default", false).order("taken_at"),
          admin.from("atmospheric_readings").select("location,temp_f,rh,gpp,taken_at").eq("lead_id", L).eq("is_default", false).order("taken_at"),
          admin.from("job_equipment").select("equipment,quantity,room,placed_on,removed_on").eq("lead_id", L).order("placed_on"),
          admin.from("job_documents").select("title,kind,status,signed_at,public_token").eq("lead_id", L).neq("status", "void").order("created_at"),
          admin.from("estimates").select("id,estimate_no,title,status,total,public_token,estimate_lines(section,description,qty,unit,unit_price)").eq("lead_id", L).neq("status", "void").order("created_at")]);
        const paths = (ph.data || []).map((x: any) => x.path);
        const urls: Record<string, string> = {};
        if (paths.length) { const { data: sg } = await admin.storage.from("job-photos").createSignedUrls(paths, 3600); (sg || []).forEach((x: any) => { if (x.signedUrl) urls[x.path] = x.signedUrl; }); }
        return out({ from: them.name, lead: ld.data, photos: (ph.data || []).map((x: any) => ({ room: x.room, caption: x.caption, at: x.created_at, url: urls[x.path] || null })),
          points: mp.data || [], readings: mr.data || [], atmosphere: at.data || [], equipment: eq.data || [], documents: dc.data || [], estimates: es.data || [] });
      }
      if (b.action === "collab_message") {
        const body = String(b.body || "").trim().slice(0, 4000); if (!body) return out({ error: "Write a message first." }, 400);
        await admin.from("collab_messages").insert({ collab_id: c.id, company_id: side, author: who, body });
        if (c.status === "sent" && side === c.to_company) await admin.from("estimate_collabs").update({ status: "accepted", updated_at: new Date().toISOString() }).eq("id", c.id);
        await tellCo(other, `Message from ${me1.name}`, `<p><b>${esc(me1.name)}</b> wrote about a shared job:</p><p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(body)}</p>${otherLead ? button(SITE + "/portal/?lead=" + otherLead, "Reply in the portal") : ""}`, me1);
        return out({ ok: true });
      }
      if (b.action === "collab_status") {
        const st = String(b.status || ""); if (!["accepted", "declined", "closed"].includes(st)) return out({ error: "Bad status" }, 400);
        await admin.from("estimate_collabs").update({ status: st, updated_at: new Date().toISOString() }).eq("id", c.id);
        if (st === "declined") await tellCo(other, `${me1.name} can't take this estimate`, `<p>${esc(me1.name)} declined the job you shared.${b.reason ? " Note: " + esc(String(b.reason).slice(0, 500)) : ""} You can share it with another estimator from the job.</p>${otherLead ? button(SITE + "/portal/?lead=" + otherLead, "Open the job") : ""}`, me1);
        return out({ ok: true });
      }
      if (b.action === "collab_return") {
        if (side !== c.to_company) return out({ error: "Only the estimator sends the estimate back." }, 403);
        const { data: e } = await userDb.from("estimates").select("*").eq("id", b.estimate_id).eq("lead_id", c.to_lead).maybeSingle();
        if (!e) return out({ error: "Pick an estimate on this job." }, 404);
        const { data: ls } = await admin.from("estimate_lines").select("*").eq("estimate_id", e.id).order("seq");
        const { data: ne, error: ee } = await admin.from("estimates").insert({ company_id: c.from_company, lead_id: c.from_lead, status: "draft", title: (e.title || "Estimate") + " (from " + me1.name + ")",
          template_code: e.template_code, measures: e.measures, op_pct: e.op_pct, tax_pct: e.tax_pct, minimum: e.minimum, subtotal: e.subtotal, op_amount: e.op_amount, tax_amount: e.tax_amount, total: e.total,
          notes: [e.notes, "Written by " + me1.name + " on FixAFlood."].filter(Boolean).join("\n\n"), terms: e.terms, created_by: who }).select("id,estimate_no").single();
        if (ee) return out({ error: "Could not send it back: " + ee.message }, 500);
        if ((ls || []).length) await admin.from("estimate_lines").insert((ls || []).map((l: any) => ({ estimate_id: ne.id, seq: l.seq, section: l.section, item_code: l.item_code, description: l.description, unit: l.unit, qty: l.qty, unit_price: l.unit_price, unit_cost: null, note: l.note })));
        await admin.from("estimate_collabs").update({ status: "returned", returned_estimate_id: ne.id, returned_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", c.id);
        await tellCo(c.from_company, `Estimate ready from ${me1.name}`, `<p>${esc(me1.name)} finished the estimate for your job: <b>${money(e.total)}</b>. It's in the job as a draft (${esc(ne.estimate_no || "")}), ready for you to review, adjust and send.</p>${button(SITE + "/portal/estimate/?id=" + ne.id, "Review the estimate")}`, me1);
        return out({ ok: true, estimate_id: ne.id });
      }
    }
    if (b.action === "send_package") {
      // A company user emails a package of documents and photos from one job
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const { data: lead } = await userDb.from("leads").select("*").eq("id", b.lead_id).maybeSingle();
      if (!lead) return out({ error: "Job not found, or you do not have access to it." }, 404);
      const docIds: string[] = Array.isArray(b.document_ids) ? b.document_ids.slice(0, 60) : [];
      const photoIds: string[] = Array.isArray(b.photo_ids) ? b.photo_ids.slice(0, 400) : [];
      const estIds: string[] = Array.isArray(b.estimate_ids) ? b.estimate_ids.slice(0, 30) : [];
      const invIds: string[] = Array.isArray(b.invoice_ids) ? b.invoice_ids.slice(0, 30) : [];
      if (!docIds.length && !photoIds.length && !estIds.length && !invIds.length) return out({ error: "Pick at least one invoice, estimate, document or photo." }, 400);
      const { data: invs } = invIds.length ? await userDb.from("invoices").select("id,invoice_no,total,amount_paid,status,subtotal,op_amount,tax_amount").eq("lead_id", lead.id).neq("status", "void").in("id", invIds) : { data: [] as any[] };
      const { data: ests } = estIds.length ? await userDb.from("estimates").select("id,title,estimate_no,total,subtotal,op_amount,tax_amount").eq("lead_id", lead.id).neq("status", "void").in("id", estIds) : { data: [] as any[] };
      const { data: docs } = docIds.length ? await userDb.from("job_documents").select("id,title,signed_at").eq("lead_id", lead.id).in("id", docIds) : { data: [] as any[] };
      const { data: photos } = photoIds.length ? await userDb.from("job_photos").select("id,path,room,caption,created_at").eq("lead_id", lead.id).in("id", photoIds) : { data: [] as any[] };
      const to = String(b.to || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).join(",");
      if (!to || !to.split(",").every(okEmail)) return out({ error: "Please enter a valid email. Separate several with commas." }, 400);
      const title = String(b.title || "Job documents").trim().slice(0, 120) || "Job documents";
      const note = String(b.message || "").trim().slice(0, 3000);
      const { data: pk, error: pe } = await admin.from("job_packages").insert({ lead_id: lead.id, title, message: note || null,
        document_ids: (docs || []).map((d: any) => d.id), estimate_ids: (ests || []).map((e: any) => e.id), invoice_ids: (invs || []).map((x: any) => x.id), photo_ids: (photos || []).map((p: any) => p.id), sent_to: to, created_by: u.user.email }).select("token").single();
      if (pe) return out({ error: "Could not create the package: " + pe.message }, 500);
      const { data: co } = await admin.from("companies").select("*").eq("id", lead.company_id).single();
      const link = `${SITE}/p/?t=${pk.token}`;
      if ((invs || []).some((x: any) => x.status === "draft")) await admin.from("invoices").update({ status: "sent", sent_at: new Date().toISOString(), sent_to: to }).in("id", (invs || []).filter((x: any) => x.status === "draft").map((x: any) => x.id));
      const list = (invs || []).map((x: any) => `<li>Invoice ${esc(x.invoice_no)}: balance due ${money(Math.max(0, Number(x.total || 0) - Number(x.amount_paid || 0)))}</li>`).join("") + (ests || []).map((e: any) => `<li>Estimate ${esc(e.estimate_no || "")} ${esc(e.title || "")}</li>`).join("") + (docs || []).map((d: any) => `<li>${esc(d.title)}</li>`).join("") + ((photos || []).length ? `<li>${(photos || []).length} photo${(photos || []).length === 1 ? "" : "s"}</li>` : "");
      const html = shell(co, `<p>Hello,</p><p>${esc(co.name)} shared <b>${esc(title)}</b>${lead.address ? " for " + esc(lead.address) : ""}${lead.claim_number ? " (claim " + esc(lead.claim_number) + ")" : ""}.</p>
        ${note ? `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(note)}</p>` : ""}
        <p>Included:</p><ul>${list}</ul>${button(link, "View documents and photos")}
        <p style="font-size:13px;color:#6b7385">Each document can be printed or saved as a PDF from that page. The link works for 180 days. Questions? Reply to this email${co.phone ? " or call " + esc(co.phone) : ""}.</p>`);
      let att: { filename: string; content: string }[] = [];
      if (b.attach_pdf !== false) { try { const bytes = await packagePdf(admin, co, lead, title, note, invs || [], ests || [], docs || [], photos || []);
        if (bytes.length < 30_000_000) att = [{ filename: (title + (lead.claim_number ? " " + lead.claim_number : "")).replace(/[^A-Za-z0-9 _.-]+/g, "").trim().slice(0, 80) + ".pdf", content: b64(bytes) }];
      } catch (e) { console.log("PACKAGE PDF FAILED " + (e as Error).message); } }
      const html2 = att.length ? html.replace("Each document can be printed", "A PDF copy is attached. Each document can also be printed") : html;
      await mail(to, `${title}: ${lead.address || co.name}`, html2, co.name, co.email || undefined, att);
      await admin.from("lead_activities").insert({ lead_id: lead.id, kind: "system", body: `${title} sent to ${to}${att.length ? " with a PDF" : ""}: ${(invs || []).length} invoices, ${(ests || []).length} estimates, ${(docs || []).length} documents, ${(photos || []).length} photos`, author_email: u.user.email });
      return out({ ok: true, to, link });
    }

    if (b.action === "package_view") {
      // Public: the package page loads its documents and fresh photo links by the link code
      if (!/^[0-9a-f-]{36}$/i.test(String(b.t || ""))) return out({ error: "This link is not valid." }, 400);
      const { data: pk, error } = await admin.rpc("package_for_view", { t: b.t });
      if (error) return out({ error: "Could not load this package." }, 500);
      if (pk?.error) return out({ error: pk.error }, 404);
      const paths = (pk.photos || []).map((p: any) => p.path);
      if (paths.length) {
        const { data: signed } = await admin.storage.from("job-photos").createSignedUrls(paths, 60 * 60 * 24);
        const byPath: Record<string, string> = {}; (signed || []).forEach((x: any) => { if (x.signedUrl) byPath[x.path] = x.signedUrl; });
        pk.photos = pk.photos.map((p: any) => ({ room: p.room, caption: p.caption, created_at: p.created_at, url: byPath[p.path] || null })).filter((p: any) => p.url);
      }
      return out({ ok: true, ...pk });
    }

    if (b.action === "invite_staff") {
      // FixAFlood super admins and admins invite a staff member to the Admin dashboard
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const { data: me } = await admin.from("admins").select("role").eq("email", String(u.user.email || "").toLowerCase()).maybeSingle();
      if (!me || !["owner", "admin"].includes(me.role)) return out({ error: "Only super admins and admins can send staff invites." }, 403);
      const email = String(b.email || "").trim().toLowerCase();
      if (!okEmail(email)) return out({ error: "Please enter a valid email." }, 400);
      const { data: st } = await admin.from("admins").select("email,name,role").eq("email", email).maybeSingle();
      if (!st) return out({ error: "Add them to the team first." }, 400);
      let link = "", isNew = true;
      const inv = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: SITE + "/admin/" } });
      if (inv.error) {
        isNew = false;
        const rec = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: SITE + "/admin/" } });
        if (rec.error) return out({ error: "Could not create the login: " + rec.error.message }, 500);
        link = rec.data.properties.action_link;
      } else link = inv.data.properties.action_link;
      const roleName = st.role === "owner" ? "Super admin" : st.role === "admin" ? "Admin" : "Manager";
      const first = String(st.name || "").split(" ")[0] || "there";
      const html = shell({ name: "FixAFlood", logo_url: "https://fixaflood.com/assets/fixaflood-logo@2x.png", phone: "(855) 349-2356", email: "partners@fixaflood.com", website: "fixaflood.com" },
        `<p>Hi ${esc(first)},</p><p>${esc(u.user.email)} added you to the FixAFlood team as <b>${roleName}</b>.</p>
        <p>The FixAFlood Admin dashboard is where we manage territories, partner companies, onboarding, agreements, leads and pricing.</p>
        ${button(link, isNew ? "Set your password and sign in" : "Sign in")}
        <p style="font-size:13px;color:#6b7385">This link works once. After that, sign in anytime at fixaflood.com/admin with ${esc(email)} and your password.</p>`);
      await mail(email, "You're invited to the FixAFlood Admin dashboard", html, "FixAFlood", "partners@fixaflood.com");
      await admin.from("admins").update({ invited_at: new Date().toISOString() }).eq("email", email);
      return out({ ok: true, to: email, isNew });
    }

    if (b.action === "invite_member") {
      // A company owner (or FixAFlood staff) invites a team member: creates their login and emails a "set your password" link
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: u } = await userDb.auth.getUser(auth.slice(7));
      if (!u?.user) return out({ error: "Please sign in again." }, 401);
      const [{ data: owner }, { data: staff }] = await Promise.all([userDb.rpc("is_company_owner", { cid: b.company_id }), userDb.rpc("is_staff")]);
      if (!owner && !staff) return out({ error: "Only the company owner can send team invites." }, 403);
      const email = String(b.email || "").trim().toLowerCase();
      if (!okEmail(email)) return out({ error: "Please enter a valid email." }, 400);
      const { data: m } = await admin.from("company_members").select("email,name,role").eq("company_id", b.company_id).eq("email", email).maybeSingle();
      if (!m) return out({ error: "Add them to the team first." }, 400);
      const { data: co } = await admin.from("companies").select("*").eq("id", b.company_id).single();
      let link = "", isNew = true;
      const inv = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: SITE + "/portal/" } });
      if (inv.error) {
        isNew = false;
        const rec = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: SITE + "/portal/" } });
        if (rec.error) return out({ error: "Could not create the login: " + rec.error.message }, 500);
        link = rec.data.properties.action_link;
      } else link = inv.data.properties.action_link;
      const first = String(m.name || "").split(" ")[0] || "there";
      const html = shell(co, `<p>Hi ${esc(first)},</p><p>${esc(u.user.email)} added you to the <b>${esc(co.name)}</b> team on the FixAFlood Pro Portal${m.role === "owner" ? " as an owner" : m.role === "admin" ? " as an admin" : ""}.</p>
        <p>The portal is where the team sees new leads, the job file with photos and drying logs, estimates and signed documents.</p>
        ${button(link, isNew ? "Set your password and sign in" : "Sign in")}
        <p style="font-size:13px;color:#6b7385">This link works once. After that, sign in anytime at fixaflood.com/portal with ${esc(email)} and your password, or use "Email me a sign-in link".</p>`);
      await mail(email, `You're invited to the ${co.name} team on FixAFlood`, html, co.name, co.email || undefined);
      await admin.from("company_members").update({ invited_at: new Date().toISOString() }).eq("company_id", b.company_id).eq("email", email);
      return out({ ok: true, to: email, isNew });
    }

    if (b.action === "invite_owner") {
      // FixAFlood staff only: create the owner's login and email a "set your password" link
      const auth = req.headers.get("Authorization") || "";
      if (!auth.startsWith("Bearer ")) return out({ error: "Please sign in again." }, 401);
      const userDb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: staff } = await userDb.rpc("is_staff");
      if (!staff) return out({ error: "Only the FixAFlood team can send invites." }, 403);
      const { data: co } = await admin.from("companies").select("*").eq("id", b.company_id).single();
      if (!co) return out({ error: "Company not found." }, 404);
      const { data: own } = await admin.from("company_members").select("email,name").eq("company_id", co.id).eq("role", "owner").order("added_at").limit(1).maybeSingle();
      const email = String(own?.email || "").toLowerCase();
      if (!okEmail(email)) return out({ error: "This company has no owner email yet." }, 400);
      let link = "";
      const inv = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: SITE + "/portal/" } });
      if (inv.error) {
        const rec = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: SITE + "/portal/" } });
        if (rec.error) return out({ error: "Could not create the login: " + rec.error.message }, 500);
        link = rec.data.properties.action_link;
      } else link = inv.data.properties.action_link;
      const first = String(own?.name || "").split(" ")[0] || "there";
      const html = shell({ name: "FixAFlood", logo_url: "https://fixaflood.com/assets/fixaflood-logo@2x.png", phone: "(855) 349-2356", email: "partners@fixaflood.com", website: "fixaflood.com" },
        `<p>Hi ${esc(first)},</p><p>Your FixAFlood Pro Portal for <b>${esc(co.name)}</b> is ready${co.verified ? ", and your listing is now <b>Verified</b>" : ""}.</p>
        <p>The portal is where you get leads, write estimates, send work authorizations for e-signature, keep the job file and collect reviews.</p>
        ${button(link, "Set your password and sign in")}
        <p style="font-size:13px;color:#6b7385">This link works once. After that, sign in anytime at fixaflood.com/portal with your email and password.</p>
        <p><b>First steps:</b></p><ol><li>Company tab: add your logo, address, license and review links.</li><li>Forms tab: add the starter forms.</li><li>Team tab: add your office and field team.</li></ol>
        <p>Questions? Reply to this email or call (855) 349-2356.</p>`);
      await mail(email, `Your FixAFlood Pro Portal is ready: ${co.name}`, html, "FixAFlood Partners", "partners@fixaflood.com");
      await admin.from("companies").update({ invited_at: new Date().toISOString(), onboarding_status: co.onboarding_status || "approved" }).eq("id", co.id);
      return out({ ok: true, to: email });
    }

    return out({ error: "Unknown action" }, 400);
  } catch (err) {
    return out({ error: String((err as Error).message || err) }, 500);
  }
});
