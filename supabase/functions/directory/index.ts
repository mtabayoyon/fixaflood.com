// FixAFlood Edge Function: directory
// Public directory actions, with no Google Apps Script in between.
// action "claim":    a company claims its free listing (saved to the admin Inbox, emails partners@).
// action "checkout": opens Stripe Checkout for an exclusive territory (slug), holds it for 31 minutes.
// action "confirm":  the welcome page confirms a paid checkout (checked with Stripe, never trusted from the browser).
// action "status":   which territories of a service are taken, their partner, and which listings are Verified.
// Stripe webhook:    POST with a "stripe-signature" header; checkout.session.completed confirms the sale.
// Secrets (Supabase > Edge Functions > Secrets): STRIPE_SECRET_KEY, RESEND_API_KEY (already set),
//   STRIPE_WEBHOOK_SECRET (optional, for the webhook), PARTNERS_EMAIL (optional, default partners@fixaflood.com).
// Deploy with "Verify JWT" turned OFF: public pages and Stripe call it without a login.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
const WHSEC = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
const RESEND = Deno.env.get("RESEND_API_KEY") || "";
const FROM = Deno.env.get("FROM_EMAIL") || "estimates@fixaflood.com";
const PARTNERS = Deno.env.get("PARTNERS_EMAIL") || "partners@fixaflood.com";
const SITE = (Deno.env.get("SITE_URL") || "https://fixaflood.com").replace(/\/$/, "");
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const isMold = (slug: string) => /^mold-/.test(slug);
const db = () => createClient(URL_, SERVICE, { auth: { persistSession: false } });

async function mail(to: string, subject: string, html: string, replyTo?: string) {
  if (!RESEND) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `FixAFlood Partners <${FROM}>`, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
}
const box = (inner: string) => `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f6f9;padding:24px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:28px;color:#14213d"><img src="${SITE}/assets/fixaflood-logo.png" alt="FixAFlood" style="height:34px;margin-bottom:14px">${inner}</div></div>`;
const table = (o: Record<string, unknown>) => "<table style=\"font-size:14px\">" + Object.entries(o).filter(([, v]) => v).map(([k, v]) => `<tr><td style="color:#6b7385;padding:2px 12px 2px 0">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("") + "</table>";

async function stripe(method: string, path: string, form?: Record<string, string>) {
  if (!STRIPE) throw new Error("Checkout isn't set up yet (STRIPE_SECRET_KEY missing).");
  const r = await fetch("https://api.stripe.com/v1/" + path, {
    method, headers: { Authorization: "Bearer " + STRIPE, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Stripe error");
  return j;
}

async function verifyStripe(raw: string, header: string) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = parts.t, sig = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !sig.length || Math.abs(Date.now() / 1000 - Number(t)) > 600) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(WHSEC), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + raw)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sig.includes(hex);
}

const isOpen = (t: any) => t.status === "available" || (t.status === "pending" && (!t.pending_until || new Date(t.pending_until) < new Date()));

async function confirm(sessionId: string) {
  if (!/^cs_/.test(sessionId || "")) return { ok: false };
  const s = await stripe("GET", "checkout/sessions/" + encodeURIComponent(sessionId));
  if (s.status !== "complete" || s.payment_status !== "paid") return { ok: false, status: s.status };
  const slug = s.metadata?.territory || "";
  const sb = db();
  const { data: t } = await sb.from("territories").select("*").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false };
  const place = t.city + ", " + t.state;
  if (t.status === "verifying" || t.status === "sold") return { ok: true, territory: slug, city: place };
  const c = s.customer_details || {}, cf = (s.custom_fields || []).find((f: any) => f.key === "company");
  const company = cf?.text?.value || "";
  const renews = new Date(); renews.setFullYear(renews.getFullYear() + 1);
  const conflict = !!t.checkout_session && t.checkout_session !== sessionId;
  await sb.from("territories").update({
    status: "verifying", checkout_session: sessionId, company_name: company || null, contact_name: c.name || null, contact_email: c.email || null,
    contact_phone: c.phone || null, paid_on: new Date().toISOString(), renews_on: renews.toISOString(), stripe_subscription: s.subscription || null,
    lead_email: c.email || null, listing_id: s.metadata?.listing || null, pending_until: null,
  }).eq("id", t.id);
  const kind = isMold(slug) ? "mold inspector territory" : "territory";
  await mail(PARTNERS, (isMold(slug) ? "MOLD TERRITORY SOLD: " : "TERRITORY SOLD: ") + place + " -> " + (company || c.name || c.email) + (conflict ? " (CHECK: possible double sale)" : ""),
    box(`<h2 style="margin:0 0 10px">Exclusive ${esc(kind)} sold: ${esc(place)}</h2>` + table({ Territory: slug, Price: "$" + t.price_annual + "/year", Company: company, Contact: c.name, Email: c.email, Phone: c.phone, Listing: s.metadata?.listing, "Stripe session": sessionId }) +
      `<p>Next: verify license, insurance and certifications within 2 business days, then set the territory to Sold in the <a href="${SITE}/admin/">admin dashboard</a>. If they don't qualify, refund in Stripe and set it back to Available.</p>`));
  if (c.email && okEmail(c.email)) await mail(c.email, "Your FixAFlood " + kind + ": " + place,
    box(`<h2 style="margin:0 0 10px">Thanks, ${esc(place)} is held for you</h2><p>Next step is a quick verification, within 2 business days. Reply to this email with:</p><ul><li>Your license number, if your state requires one</li><li>Certificates of general liability and workers' comp insurance</li><li>Your ${isMold(slug) ? "mold inspection certification (ACAC, IAC2, IICRC or similar)" : "IICRC firm number"}</li><li>The email and mobile number that should receive requests</li></ul><p>Once verified, your listing goes to the top of the ${esc(t.city)} page and the other companies come off it.</p><p>Terms: ${SITE}/territories/terms/</p>`), PARTNERS);
  return { ok: true, territory: slug, city: place };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  const raw = await req.text();
  try {
    // Stripe webhook
    const sig = req.headers.get("stripe-signature");
    if (sig) {
      if (!WHSEC || !(await verifyStripe(raw, sig))) return out({ error: "Bad signature" }, 400);
      const evt = JSON.parse(raw);
      // Only sessions this function opened; water checkouts still opened by the old Apps Script are left to it
      if (evt.type === "checkout.session.completed" && evt.data?.object?.id && evt.data.object.metadata?.source === "directory") await confirm(evt.data.object.id);
      return out({ received: true });
    }
    let b: any = {}; try { b = JSON.parse(raw || "{}"); } catch { return out({ error: "Bad request" }, 400); }
    const sb = db();

    if (b.action === "status") {
      const svc = b.service === "water" ? "water" : "mold";
      const { data: ts } = await sb.from("territories").select("slug,status,pending_until,company_name,contact_phone,website,listing_id").eq("service", svc).neq("status", "available");
      const taken: string[] = [], partners: Record<string, unknown> = {};
      (ts || []).forEach((t: any) => {
        if (isOpen(t)) return;
        taken.push(t.slug);
        if ((t.status === "sold" || t.status === "house") && t.company_name) partners[t.slug] = { company: t.company_name, phone: t.contact_phone || "", website: t.website || "", listing: t.listing_id || "" };
      });
      const { data: v } = await sb.from("form_submissions").select("listing_id").eq("kind", "directory_claim").eq("status", "Verified").like("listing_id", svc === "mold" ? "mold-%" : "%").not("listing_id", "is", null);
      return out({ taken, partners, verified: (v || []).map((r: any) => r.listing_id) });
    }

    if (b.action === "claim") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const email = clip(b.email, 200), company = clip(b.company, 200), name = clip(b.name, 120);
      if (!company || !name || !okEmail(email)) return out({ error: "Please fill in your company, name and a valid email." }, 400);
      const code = "FAF-" + Date.now().toString(36).toUpperCase();
      const data = { service: clip(b.service, 20) || "water", title: clip(b.title, 120), certification: clip(b.iicrc, 120), license_number: clip(b.license_number, 120), notes: clip(b.notes, 2000), page: clip(b.page_url, 500) };
      const { error } = await sb.from("form_submissions").insert({ code, kind: "directory_claim", status: "New", company, name, email, phone: clip(b.phone, 40), website: clip(b.website, 300),
        city: clip(b.city, 80), state: clip(b.st, 4), territory_slug: clip(b.territory_id, 80) || null, listing_id: b.listing_id && b.listing_id !== "new" ? clip(b.listing_id, 160) : null, data });
      if (error) throw new Error(error.message);
      await mail(PARTNERS, (data.service === "mold" ? "Mold inspector claim: " : "Directory claim: ") + company + (b.city ? " (" + clip(b.city, 80) + ")" : ""),
        box(`<h2 style="margin:0 0 10px">New ${data.service === "mold" ? "mold inspector" : "directory"} claim</h2>` + table({ Company: company, Name: name, Title: data.title, Email: email, Phone: b.phone, Website: b.website, City: b.city ? b.city + ", " + b.st : "", Listing: b.listing_id, Certification: data.certification, License: data.license_number, Notes: data.notes, Claim: code }) +
          `<p>Check the details, then set the claim to Verified in the <a href="${SITE}/admin/">admin dashboard Inbox</a>.</p>`), email);
      return out({ ok: true, id: code });
    }

    if (b.action === "checkout") {
      const slug = clip(b.t, 80);
      const { data: t } = await sb.from("territories").select("*").eq("slug", slug).maybeSingle();
      if (!t) return out({ error: "That territory wasn't found." }, 404);
      if (!isOpen(t)) return out({ error: "Sorry, " + t.city + " was just taken or is in checkout. Claim your free listing to join the waitlist." }, 409);
      const mold = isMold(slug), place = t.city + ", " + t.state;
      const back = mold ? SITE + "/mold-inspectors/" : SITE + "/territories/";
      const expires = Math.floor(Date.now() / 1000) + 31 * 60;
      const s = await stripe("POST", "checkout/sessions", {
        "mode": "subscription",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(Math.round(Number(t.price_annual) * 100)),
        "line_items[0][price_data][recurring][interval]": "year",
        "line_items[0][price_data][product_data][name]": (mold ? "FixAFlood exclusive mold inspector: " : "FixAFlood exclusive territory: ") + place,
        "line_items[0][price_data][product_data][description]": mold ? "12-month exclusive mold inspector listing, every FixAFlood mold inspection request in this territory included. Renews yearly." : "12-month exclusive license, every FixAFlood lead in this territory included. Renews yearly.",
        "metadata[territory]": slug, "metadata[listing]": clip(b.l, 160), "metadata[source]": "directory",
        "subscription_data[metadata][territory]": slug,
        "custom_fields[0][key]": "company", "custom_fields[0][label][type]": "custom", "custom_fields[0][label][custom]": "Company name", "custom_fields[0][type]": "text",
        "phone_number_collection[enabled]": "true", "billing_address_collection": "required", "allow_promotion_codes": "true",
        "consent_collection[terms_of_service]": "required", "expires_at": String(expires),
        "success_url": back + "welcome/?session_id={CHECKOUT_SESSION_ID}",
        "cancel_url": mold ? SITE + "/mold-inspectors/claim/?t=" + encodeURIComponent(slug) : SITE + "/territories/?canceled=" + encodeURIComponent(slug) + "#tmap",
      });
      await sb.from("territories").update({ status: "pending", pending_until: new Date(expires * 1000).toISOString(), checkout_session: s.id }).eq("id", t.id);
      return out({ url: s.url });
    }

    if (b.action === "confirm") return out(await confirm(clip(b.session_id, 200)));
    return out({ error: "Unknown action" }, 400);
  } catch (e) {
    return out({ error: (e as Error).message }, 500);
  }
});
