// FixAFlood Edge Function: directory
// Public directory actions, with no Google Apps Script in between.
// action "claim":    a company claims its free listing (saved to the admin Inbox, emails partners@).
// action "checkout": opens Stripe Checkout for an exclusive territory (slug), holds it for 31 minutes.
// action "confirm":  the welcome page confirms a paid checkout (checked with Stripe, never trusted from the browser).
// action "status":   which territories of a service are taken, their partner, and which listings are Verified.
// action "mold_request": a homeowner requests a mold inspection on a mold city page (saved as a lead, service = mold).
//   Sold city -> the exclusive inspector. Unsold Bay Area -> NIET. Unsold elsewhere -> offered to Verified claimed
//   companies in that city (first to accept gets it). partners@ is copied on every request with the city's top listings.
// action "accept":   a company accepts an offered request from its email link (token); first one wins.
//   When an unsold city has no verified claim, the top 3 listed companies with an email (mold_contacts) get a teaser
//   with no homeowner details, inviting them to claim their free listing. At most one teaser per company every 3 days.
// action "plan_checkout": Pro Portal plan signup from /pricing/ (Stripe subscription). "plan_confirm": welcome page check.
// action "message":  near-me Email button; relays a homeowner's message to a listed company (address never shown) and logs a lead.
// action "unsubscribe": a listed company stops teaser emails from its email link (token).
// action "water_lead": water damage leads from the website assistant (replaces the Apps Script lead catcher). Photos go to
//   the job-photos bucket; screened like mold; routed to the ZIP owner, the nearest owned city within 60 km, or offered to
//   verified claimed companies in the nearest city (accept page /directory/accept/), else leads@ and partners@ are told to call.
//   Secrets: LEADS_EMAIL (optional, default leads@fixaflood.com).
// Recruiter agent (action "recruit", weekday mornings): follow-ups to listed mold companies that got a teaser and didn't claim.
// Claim checker agent: every directory claim is researched by Claude (web search) and partners@ gets a report with
//   Verify / Needs info / Reject buttons (action "claim_review"). Secret ANTHROPIC_CHECK_MODEL is optional.
// Screener agent: every mold request is checked (rules, then Claude) before routing; suspicious ones are held and
//   partners@ gets "Send it out" / "Spam" buttons (action "review").
// Dispatch agent (action "sweep", every 5 minutes from pg_cron): offered requests nobody accepted in DISPATCH_MINUTES
//   (default 15) -> partners@ alert plus a text to the homeowner (Twilio, when set up); held requests waiting 1 hour -> reminder.
// Stripe webhook:    POST with a "stripe-signature" header; checkout.session.completed confirms the sale,
//   customer.subscription.deleted puts the territory back on sale.
// action "territory" / "listing": territory applications and self-added listings (listing "exclusive" returns a checkout url).
// Secrets (Supabase > Edge Functions > Secrets): STRIPE_SECRET_KEY, RESEND_API_KEY (already set),
//   STRIPE_WEBHOOK_SECRET (optional, for the webhook), PARTNERS_EMAIL (optional, default partners@fixaflood.com),
//   NIET_EMAIL (optional, default info@blackmoldtest.com), BUSINESS_ADDRESS (required for teasers: mailing address in
//   the email footer; without it no teasers are sent), ANTHROPIC_API_KEY (screener; without it only the rules run),
//   ANTHROPIC_MODEL (optional), TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM (optional, homeowner texts), DISPATCH_MINUTES (optional).
// Deploy with "Verify JWT" turned OFF: public pages and Stripe call it without a login.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
const WHSEC = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
const RESEND = Deno.env.get("RESEND_API_KEY") || "";
const FROM = Deno.env.get("FROM_EMAIL") || "estimates@fixaflood.com";
const PARTNERS = Deno.env.get("PARTNERS_EMAIL") || "partners@fixaflood.com";
const NIET = Deno.env.get("NIET_EMAIL") || "info@blackmoldtest.com";
// Unsold mold cities National Indoor Environmental Testing covers locally
const NIET_AREA = ["mold-ca-san-francisco", "mold-ca-oakland", "mold-ca-san-jose", "mold-ca-fremont", "mold-ca-santa-clara", "mold-ca-sunnyvale", "mold-ca-walnut-creek", "mold-ca-petaluma", "mold-ca-santa-rosa"];
const ADDRESS = Deno.env.get("BUSINESS_ADDRESS") || "";
const SITE = (Deno.env.get("SITE_URL") || "https://fixaflood.com").replace(/\/$/, "");
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const isMold = (slug: string) => /^mold-/.test(slug);
const db = () => createClient(URL_, SERVICE, { auth: { persistSession: false } });

async function mail(to: string, subject: string, html: string, replyTo?: string, headers?: Record<string, string>) {
  if (!RESEND) { console.log("EMAIL NOT SENT (RESEND_API_KEY missing): " + subject); return; }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `FixAFlood Partners <${FROM}>`, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}), ...(headers ? { headers } : {}) }),
  });
  console.log((r.ok ? "Email sent to " : "EMAIL FAILED (" + r.status + ": " + (await r.text()).slice(0, 200) + ") to ") + to + ": " + subject);
}
const STATE_NAMES: Record<string, string> = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };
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


// Stripe API v2 (JSON). Used to create connected accounts: new Connect platforms can't use POST /v1/accounts.
const STRIPE_V2 = Deno.env.get("STRIPE_V2_VERSION") || "2026-12-16.endive";
async function stripeV2(method: string, path: string, body?: unknown) {
  if (!STRIPE) throw new Error("Payments aren't set up yet (STRIPE_SECRET_KEY missing).");
  const r = await fetch("https://api.stripe.com/v2/" + path, { method, headers: { Authorization: "Bearer " + STRIPE, "Stripe-Version": STRIPE_V2, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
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

// Opens Stripe Checkout for an open territory (water or mold) and holds it for 31 minutes
async function makeCheckout(sb: any, slug: string, listing: string): Promise<any> {
  const { data: t } = await sb.from("territories").select("*").eq("slug", slug).maybeSingle();
  if (!t) return { error: "That territory wasn't found.", code: 404 };
  if (!isOpen(t)) return { error: "Sorry, " + t.city + " was just taken or is in checkout. Claim your free listing to join the waitlist.", code: 409 };
  const mold = isMold(slug), place = t.city + ", " + t.state;
  const expires = Math.floor(Date.now() / 1000) + 31 * 60;
  const s = await stripe("POST", "checkout/sessions", {
    "mode": "subscription",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(Math.round(Number(t.price_annual) * 100)),
    "line_items[0][price_data][recurring][interval]": "year",
    "line_items[0][price_data][product_data][name]": (mold ? "FixAFlood exclusive mold inspector: " : "FixAFlood exclusive territory: ") + place,
    "line_items[0][price_data][product_data][description]": mold ? "12-month exclusive mold inspector listing, every FixAFlood mold inspection request in this territory included. Renews yearly." : "12-month exclusive license, every FixAFlood lead in this territory included. Renews yearly.",
    "metadata[territory]": slug, "metadata[listing]": listing || "", "metadata[source]": "directory",
    "subscription_data[metadata][territory]": slug,
    "custom_fields[0][key]": "company", "custom_fields[0][label][type]": "custom", "custom_fields[0][label][custom]": "Company name", "custom_fields[0][type]": "text",
    "phone_number_collection[enabled]": "true", "billing_address_collection": "required", "allow_promotion_codes": "true",
    "consent_collection[terms_of_service]": "required", "expires_at": String(expires),
    "success_url": mold ? SITE + "/mold-inspectors/welcome/?session_id={CHECKOUT_SESSION_ID}" : SITE + "/territories/welcome/?t=" + encodeURIComponent(slug) + "&session_id={CHECKOUT_SESSION_ID}",
    "cancel_url": mold ? SITE + "/mold-inspectors/claim/?t=" + encodeURIComponent(slug) : SITE + "/territories/?canceled=" + encodeURIComponent(slug) + "#tmap",
  });
  await sb.from("territories").update({ status: "pending", pending_until: new Date(expires * 1000).toISOString(), checkout_session: s.id }).eq("id", t.id);
  return { url: s.url };
}

// ===== Pro Portal plans (pricing page) =====
// Self-serve: /pricing/signup/ -> action "plan_checkout" (Stripe subscription) -> paid -> portalConfirm() sets the plan
// on the company (creates it if new) through activate_portal_plan() (Script 58), emails the buyer and partners@.
const PLANS: Record<string, { name: string; m: number; inc: number; extra: number; suite: boolean }> = {
  starter: { name: "Starter", m: 49, inc: 2, extra: 29, suite: false },
  pro: { name: "Pro", m: 149, inc: 3, extra: 29, suite: true },
  business: { name: "Business", m: 299, inc: 10, extra: 19, suite: true },
};
async function portalConfirm(sessionId: string) {
  if (!/^cs_/.test(sessionId || "")) return { ok: false };
  const s = await stripe("GET", "checkout/sessions/" + encodeURIComponent(sessionId));
  const plan = s.metadata?.portal_plan || "";
  if (!PLANS[plan]) return { ok: false };
  if (s.status !== "complete") return { ok: false, status: s.status };
  const sb = db();
  const code = s.metadata?.signup || "";
  const { data: f } = code ? await sb.from("form_submissions").select("*").eq("code", code).maybeSingle() : { data: null };
  const P = PLANS[plan], users = Number(s.metadata?.users) || P.inc, billing = s.metadata?.billing === "yearly" ? "yearly" : "monthly";
  if (f) {   // claim it first so the webhook and the welcome page can't both activate it
    const { data: won } = await sb.from("form_submissions").update({ status: "Paid" }).eq("id", f.id).neq("status", "Paid").select("id");
    if (!won || !won.length) return { ok: true, plan: P.name, company: f.company };
  }
  const c = s.customer_details || {};
  const email = (f?.email || c.email || "").toLowerCase();
  const { data: cid, error } = await sb.rpc("activate_portal_plan", {
    p_email: email, p_company: f?.company || "", p_name: f?.name || c.name || "", p_phone: f?.phone || c.phone || "", p_city: f?.city || "", p_state: f?.state || "",
    p_website: f?.website || "", p_plan: plan, p_users: users, p_billing: billing, p_subscription: s.subscription || "", p_customer: s.customer || "",
  });
  if (error) console.log("PLAN ACTIVATE FAILED: " + error.message);
  if (f && cid) await sb.from("form_submissions").update({ company_id: cid }).eq("id", f.id);
  const total = billing === "yearly" ? (P.m * 10 + Math.max(0, users - P.inc) * P.extra * 10) + "/year" : (P.m + Math.max(0, users - P.inc) * P.extra) + "/month";
  await mail(PARTNERS, "PRO PORTAL SIGNUP: " + P.name + " - " + (f?.company || email),
    box(`<h2 style="margin:0 0 10px">New Pro Portal ${esc(P.name)} customer</h2>` + table({ Company: f?.company, Name: f?.name || c.name, Email: email, Phone: f?.phone || c.phone, City: [f?.city, f?.state].filter(Boolean).join(", "), Plan: P.name, Users: users, Billing: billing, Total: "$" + total, "Stripe subscription": s.subscription, Signup: code }) +
      (error ? `<p style="color:#b42318"><b>Couldn't switch the plan on automatically:</b> ${esc(error.message)}. Set it in the admin dashboard.</p>` : `<p>The plan is on${PLANS[plan].suite ? " and the portal suite is unlocked" : ""}. Book their onboarding call.</p>`)));
  if (email && okEmail(email)) await mail(email, "Welcome to FixAFlood Pro Portal " + P.name,
    box(`<h2 style="margin:0 0 10px">You're in, ${esc((f?.name || c.name || "").split(" ")[0] || "welcome")}</h2><p>Your Pro Portal ${esc(P.name)} plan is active for ${esc(f?.company || "your company")}: ${users} user${users === 1 ? "" : "s"}, billed ${billing} ($${total}).</p>` +
      `<p style="margin:22px 0"><a href="${SITE}/portal/" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Open your Pro Portal</a></p>` +
      `<p>Sign in with this email address (${esc(email)}). From the Team tab you can add your users. We'll also reach out within one business day to help you set up.</p><p>Questions? Reply to this email.</p>`), PARTNERS);
  return { ok: true, plan: P.name, company: f?.company || "" };
}

const US_STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
const slugify = (x: string) => String(x).toLowerCase().replace(/['.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Territory slug for a city; a city nobody has added yet becomes a new Available territory at $199/month
async function ensureTerritory(sb: any, cityIn: unknown, stIn: unknown): Promise<string> {
  const st = String(stIn || "").toUpperCase().trim();
  const city = String(cityIn || "").replace(/[^A-Za-z .'-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!US_STATES.includes(st) || city.length < 2) throw new Error("Please choose a valid city and state.");
  const slug = st.toLowerCase() + "-" + slugify(city);
  const name = /[A-Z]/.test(city) ? city : city.replace(/\b\w/g, (c) => c.toUpperCase());
  await sb.from("territories").upsert({ slug, city: name, state: st, tier: "E", price_annual: 2388, price_monthly: 199, status: "available", notes: "City added by a business " + new Date().toDateString() },
    { onConflict: "slug", ignoreDuplicates: true });
  return slug;
}

// After payment, the newest "Awaiting payment" listing for that city becomes "Paid"
async function markSubmissionPaid(sb: any, slug: string, email: string) {
  const { data: rows } = await sb.from("form_submissions").select("id,email").eq("kind", "listing").eq("status", "Awaiting payment").eq("territory_slug", slug).order("received_at", { ascending: false });
  const hit = (rows || []).find((r: any) => !email || !r.email || String(r.email).toLowerCase() === email.toLowerCase());
  if (hit) await sb.from("form_submissions").update({ status: "Paid" }).eq("id", hit.id);
}

// A cancelled subscription puts the territory back on sale
async function subscriptionEnded(subId: string) {
  const sub = await stripe("GET", "subscriptions/" + encodeURIComponent(subId));   // re-check with Stripe
  if (sub.status !== "canceled") return;
  const sb = db();
  if (sub.metadata?.portal_plan) {
    const { data: n } = await sb.rpc("end_portal_plan", { p_subscription: sub.id });
    await mail(PARTNERS, "Pro Portal plan cancelled: " + sub.metadata.portal_plan, box(`<p>Subscription ${esc(sub.id)} (${esc(sub.metadata.portal_plan)}) ended. ${n ? "The company was moved back to Starter (if it owns a territory) or no plan." : "No company was linked to it."}</p>`));
    return;
  }
  const { data: ts } = await sb.from("territories").select("id,city,state,company_name").eq("stripe_subscription", sub.id);
  for (const t of ts || []) {
    await sb.from("territories").update({ status: "available", exclusive_company_id: null, notes: "Ended " + new Date().toDateString() + " (was " + (t.company_name || "") + ")" }).eq("id", t.id);
    await mail(PARTNERS, "Territory released: " + t.city + ", " + t.state, box(`<p>Subscription ${esc(sub.id)} ended. ${esc(t.city)}, ${esc(t.state)} is open for sale again.</p>`));
  }
}

// ===== Claim checker agent =====
// When a company claims a listing, Claude searches the web for the business, its license (state board), its
// certifications (IICRC, ACAC, InterNACHI...), whether the website, email and phone line up, and any red flags.
// partners@ gets a report with Verify / Needs info / Reject buttons, and the license and IICRC boxes in the
// admin Onboarding tab are ticked when they were confirmed online. Insurance always needs the certificate.
const CHECK_MODEL = Deno.env.get("ANTHROPIC_CHECK_MODEL") || "claude-sonnet-5-5";
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const later = (p: Promise<unknown>) => { try { if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) { EdgeRuntime.waitUntil(p); return; } } catch { /* fall through */ } p.catch((e) => console.log("BACKGROUND FAILED: " + (e as Error).message)); };
const domainOf = (u: string) => String(u || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[\/?#]/)[0];
const FREE_MAIL = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "comcast.net", "msn.com", "live.com", "att.net", "me.com", "protonmail.com"];

async function checkClaim(id: string) {
  const sb = db();
  const { data: f } = await sb.from("form_submissions").select("*").eq("id", id).maybeSingle();
  if (!f || f.check_status === "done" || f.check_status === "running") return;
  await sb.from("form_submissions").update({ check_status: "running" }).eq("id", f.id);
  const d = f.data || {}, mold = d.service === "mold" || String(f.listing_id || f.territory_slug || "").startsWith("mold-");
  // quick facts we can check ourselves
  const facts: string[] = [];
  let listing: any = null;
  if (mold && f.listing_id) { const { data } = await sb.from("mold_contacts").select("company,phone,website,email").eq("listing_id", f.listing_id).maybeSingle(); listing = data; }
  else if (f.listing_id) { try { const j = await (await fetch(SITE + "/data/listings.json")).json(); const x = j[f.listing_id]; if (x) listing = { company: x.n, page: SITE + x.u }; } catch { /* none */ } }
  const ed = String(f.email || "").split("@")[1]?.toLowerCase() || "", wd = domainOf(f.website || listing?.website || "");
  if (ed && wd) facts.push(ed === wd || wd.endsWith("." + ed) || ed.endsWith("." + wd) ? `Email domain matches the website (${ed}).` : FREE_MAIL.includes(ed) ? `Email is a free ${ed} address, not the company domain (${wd}).` : `Email domain ${ed} does NOT match the website ${wd}.`);
  if (listing?.phone && f.phone) facts.push(digits(listing.phone) === digits(f.phone) ? "Phone matches the phone on the listing." : `Phone ${f.phone} differs from the listing phone ${listing.phone} (may just be a cell).`);
  if (listing?.company && f.company) facts.push(`Listing name: "${listing.company}". Claimed as: "${f.company}".`);

  let r: any = null, err = "";
  if (!ANTHROPIC) err = "AI checking isn't set up (ANTHROPIC_API_KEY missing).";
  else {
    try {
      const trade = mold ? "mold inspection / mold testing company" : "water damage restoration company";
      const prompt = `You verify businesses that claim a free listing in the FixAFlood directory of ${mold ? "mold inspectors" : "water damage restoration companies"}. Use web search to check this claim the way a careful office manager would, in a few searches.\n\nClaim:\nCompany: ${f.company}\nPerson: ${f.name || ""}${d.title ? " (" + d.title + ")" : ""}\nEmail: ${f.email}\nPhone: ${f.phone || ""}\nWebsite: ${f.website || listing?.website || "(none given)"}\nCity: ${f.city || ""}, ${f.state || ""}\nLicense number given: ${d.license_number || "(none)"}\nCertification given: ${d.certification || "(none)"}\nInsurance given: ${d.insurance || "(none)"}\nYears in business given: ${d.years || "(none)"}\n${listing?.company ? "Directory listing name: " + listing.company + "\n" : ""}\nCheck:\n1. The business is real and operates as a ${trade} in or near that city (website, Google/Yelp/BBB, state business registry).\n2. Whether ${f.state || "that state"} requires a contractor or ${mold ? "mold assessor" : "contractor"} license for this work, and if so whether a matching active license appears on the state licensing board (use the number given if any).\n3. Certifications: ${mold ? "ACAC, IAC2, InterNACHI, IICRC or state mold assessor" : "IICRC firm certification (IICRC Global Locator)"}.\n4. Whether the person and email plausibly belong to this company.\n5. Red flags: lead-gen/marketing sites posing as a local company, a different company claiming someone else's listing, closed business, serious complaints.\n\nReply with JSON only, no other text:\n{"business_found": true/false, "business_note": "", "license": {"required": true/false/null, "found": true/false, "number": "", "status": "", "source_url": ""}, "certifications": [{"name": "", "found": true/false, "note": ""}], "person_matches": true/false/null, "red_flags": [""], "recommendation": "verify" or "needs_info" or "reject", "summary": "2-3 plain sentences for the owner", "ask_for": ["what to request from the company if anything is missing"], "sources": ["urls"]}`;
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: CHECK_MODEL, max_tokens: 2000, tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }], messages: [{ role: "user", content: prompt }] }),
      });
      if (!res.ok) throw new Error("Claude " + res.status + ": " + (await res.text()).slice(0, 300));
      const j = await res.json();
      const txt = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
      r = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    } catch (e) { err = (e as Error).message; console.log("CLAIM CHECK FAILED: " + err); }
  }
  const verdict = r?.recommendation || "needs_info";
  const lic = r?.license || {}, certs: any[] = Array.isArray(r?.certifications) ? r.certifications : [];
  const patch: Record<string, unknown> = { check_status: "done", check_verdict: r ? verdict : "error", checked_at: new Date().toISOString(), check_report: { ...(r || {}), facts, error: err || undefined } };
  if (r && lic.found && /active|current|valid|good standing/i.test(String(lic.status || ""))) patch.license_checked = true;
  if (r && certs.some((c) => c.found && /iicrc|acac|iac2|internachi|assessor/i.test(String(c.name || "")))) patch.iicrc_checked = true;
  await sb.from("form_submissions").update(patch).eq("id", f.id);

  const btn = (a: string, label: string, bg: string) => `<a href="${SITE}/mold-inspectors/review/?t=claim&k=${f.review_token}&a=${a}" style="background:${bg};color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:700;display:inline-block;margin:0 8px 8px 0">${label}</a>`;
  const yes = (v: unknown) => v === true ? "&#10003; yes" : v === false ? "&#10007; no" : "unclear";
  const color = verdict === "verify" ? "#15803d" : verdict === "reject" ? "#b42318" : "#b45309";
  const body = `<h2 style="margin:0 0 6px">Claim check: ${esc(f.company)}</h2><p style="margin:0 0 14px;color:#6b7385">${mold ? "Mold inspector" : "Restoration"} claim, ${esc(f.city || "")}${f.state ? ", " + esc(f.state) : ""} &middot; ${esc(f.code)}</p>` +
    (r ? `<p style="font-size:16px"><b style="color:${color}">Recommendation: ${verdict === "verify" ? "Verify" : verdict === "reject" ? "Reject" : "Needs more info"}</b></p><p>${esc(r.summary || "")}</p>` +
      table({ "Business found": yes(r.business_found) + (r.business_note ? " (" + r.business_note + ")" : ""), "License required": yes(lic.required), "License found": yes(lic.found) + (lic.number ? " #" + lic.number : "") + (lic.status ? ", " + lic.status : ""),
        "Certifications": certs.map((c) => c.name + ": " + (c.found ? "found" : "not found") + (c.note ? " (" + c.note + ")" : "")).join("; "), "Person matches": yes(r.person_matches) }) +
      (Array.isArray(r.red_flags) && r.red_flags.filter(Boolean).length ? `<p><b>Red flags:</b></p><ul>${r.red_flags.filter(Boolean).map((x: string) => "<li>" + esc(x) + "</li>").join("")}</ul>` : "") +
      (Array.isArray(r.ask_for) && r.ask_for.filter(Boolean).length ? `<p><b>Ask them for:</b></p><ul>${r.ask_for.filter(Boolean).map((x: string) => "<li>" + esc(x) + "</li>").join("")}</ul>` : "")
      : `<p><b>The automatic check couldn't run:</b> ${esc(err)}. Check this one by hand.</p>`) +
    (facts.length ? `<p><b>Quick checks:</b></p><ul>${facts.map((x) => "<li>" + esc(x) + "</li>").join("")}</ul>` : "") +
    table({ Company: f.company, Name: f.name, Email: f.email, Phone: f.phone, Website: f.website, License: d.license_number, Certification: d.certification, Insurance: d.insurance }) +
    `<p style="margin:20px 0 6px">${btn("verify", "Verify", "#15803d")}${btn("needs_info", "Needs info", "#b45309")}${btn("reject", "Reject", "#b42318")}</p>` +
    `<p style="font-size:12px;color:#6b7385">Insurance can't be confirmed online: get the certificate before approving them in the <a href="${SITE}/admin/">admin dashboard</a> Onboarding tab.${r?.sources?.length ? " Sources: " + r.sources.slice(0, 6).map((u: string) => `<a href="${esc(u)}">${esc(domainOf(u))}</a>`).join(", ") : ""}</p>`;
  await mail(PARTNERS, `Claim check: ${f.company} -> ${r ? (verdict === "verify" ? "VERIFY" : verdict === "reject" ? "REJECT" : "NEEDS INFO") : "CHECK BY HAND"}`, box(body), f.email || undefined);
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
  if (!isMold(slug)) await markSubmissionPaid(sb, slug, c.email || "");
  const kind = isMold(slug) ? "mold inspector territory" : "territory";
  await mail(PARTNERS, (isMold(slug) ? "MOLD TERRITORY SOLD: " : "TERRITORY SOLD: ") + place + " -> " + (company || c.name || c.email) + (conflict ? " (CHECK: possible double sale)" : ""),
    box(`<h2 style="margin:0 0 10px">Exclusive ${esc(kind)} sold: ${esc(place)}</h2>` + table({ Territory: slug, Price: "$" + t.price_annual + "/year", Company: company, Contact: c.name, Email: c.email, Phone: c.phone, Listing: s.metadata?.listing, "Stripe session": sessionId }) +
      `<p>Next: verify license, insurance and certifications within 2 business days, then set the territory to Sold in the <a href="${SITE}/admin/">admin dashboard</a>. If they don't qualify, refund in Stripe and set it back to Available.</p>`));
  if (c.email && okEmail(c.email)) await mail(c.email, "Your FixAFlood " + kind + ": " + place,
    box(`<h2 style="margin:0 0 10px">Thanks, ${esc(place)} is held for you</h2><p>Next step is a quick verification, within 2 business days. Reply to this email with:</p><ul><li>Your license number, if your state requires one</li><li>Certificates of general liability and workers' comp insurance</li><li>Your ${isMold(slug) ? "mold inspection certification (ACAC, IAC2, IICRC or similar)" : "IICRC firm number"}</li><li>The email and mobile number that should receive requests</li></ul><p>Once verified, your listing goes to the top of the ${esc(t.city)} page and the other companies come off it.</p><p>Terms: ${SITE}/territories/terms/</p>`), PARTNERS);
  return { ok: true, territory: slug, city: place };
}

const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const AI_MODEL = Deno.env.get("ANTHROPIC_MODEL") || "claude-haiku-5-5";
const TW_SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "", TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "", TW_FROM = Deno.env.get("TWILIO_FROM") || "";
const ESCALATE_MIN = Number(Deno.env.get("DISPATCH_MINUTES") || "15");
const DIY_TIER_MIN = Number(Deno.env.get("DIY_TIER_MINUTES") || "60");   // DIY order moves to the next routing tier if nobody accepts in this long
const LEADS = Deno.env.get("LEADS_EMAIL") || "leads@fixaflood.com";
// House accounts by ZIP prefix (same as the old Apps Script list); territories with ZIP3s set in the admin dashboard come first.
const HOUSE_WATER = [{ name: "SF Bay Area (Allied Restoration Company)", email: "dispatch@teamallied.co", company: "allied-restoration-company",
  zip3: ["940", "941", "943", "944", "945", "946", "947", "948", "949", "950", "951", "954"] }];
const NEAR_KM = 60;   // an owned city also gets leads from ZIP areas within this distance that have no owner of their own


// ---------- DIY drying rentals (Script 63) ----------
async function diyConfig(sb: any) {
  const { data: pk } = await sb.from("diy_packages").select("*").eq("active", true).order("sort");
  const { data: st } = await sb.from("diy_settings").select("key,value");
  const S: Record<string, number> = {}; for (const r of st || []) S[r.key] = Number(r.value);
  return { packages: pk || [], settings: S };
}
function diyPrice(cfg: any, o: any) {
  const S = cfg.settings, P = cfg.packages.find((x: any) => x.code === o.package);
  if (!P) throw new Error("Please pick a package.");
  const minDays = S.min_days || 3, days = Math.max(minDays, Math.min(60, Math.round(Number(o.days) || minDays)));
  const lines: any[] = []; let am = 0, de = 0, sc = 0;
  if (P.code === "D") {
    am = Math.max(0, Math.min(40, Math.round(Number(o.air_movers) || 0))); de = Math.max(0, Math.min(20, Math.round(Number(o.dehus) || 0))); sc = Math.max(0, Math.min(10, Math.round(Number(o.air_scrubbers) || 0)));
    if (am + de + sc === 0) throw new Error("Pick at least one piece of equipment.");
    if (am) lines.push({ description: "Air mover rental (" + am + " x " + days + " days)", unit: "DA", qty: am * days, unit_price: S.d_air_mover_day });
    if (de) lines.push({ description: "Dehumidifier rental (" + de + " x " + days + " days)", unit: "DA", qty: de * days, unit_price: S.d_dehu_day });
    if (sc) lines.push({ description: "Air scrubber rental (" + sc + " x " + days + " days)", unit: "DA", qty: sc * days, unit_price: S.d_air_scrubber_day });
    const sub = lines.reduce((a, l) => a + l.qty * l.unit_price, 0);
    if (sub < (S.d_minimum || 0)) lines.push({ description: "Minimum order adjustment", unit: "EA", qty: 1, unit_price: Math.round(((S.d_minimum || 0) - sub) * 100) / 100 });
  } else {
    lines.push({ description: P.name + " (" + diyEquip({ am: P.air_movers, de: P.dehus, sc: P.air_scrubbers }) + "), first " + minDays + " days", unit: "EA", qty: 1, unit_price: Number(P.price) });
    if (days > minDays) lines.push({ description: "Extra rental days", unit: "DA", qty: days - minDays, unit_price: Number(P.extra_day) });
    // optional extra equipment on top of the package, at the build-your-own daily rates
    const xa = Math.max(0, Math.min(40, Math.round(Number(o.air_movers) || 0)) - P.air_movers), xd = Math.max(0, Math.min(20, Math.round(Number(o.dehus) || 0)) - P.dehus), xs = Math.max(0, Math.min(10, Math.round(Number(o.air_scrubbers) || 0)) - P.air_scrubbers);
    if (xa) lines.push({ description: "Extra air movers (" + xa + " x " + days + " days)", unit: "DA", qty: xa * days, unit_price: S.d_air_mover_day });
    if (xd) lines.push({ description: "Extra dehumidifiers (" + xd + " x " + days + " days)", unit: "DA", qty: xd * days, unit_price: S.d_dehu_day });
    if (xs) lines.push({ description: "Extra air scrubbers (" + xs + " x " + days + " days)", unit: "DA", qty: xs * days, unit_price: S.d_air_scrubber_day });
    am = P.air_movers + xa; de = P.dehus + xd; sc = P.air_scrubbers + xs;
  }
  lines.push({ description: "Delivery and pickup (within " + S.free_miles + " miles)", unit: "EA", qty: 1, unit_price: S.delivery });
  if (o.setup) lines.push({ description: "Setup and placement", unit: "EA", qty: 1, unit_price: S.setup });
  if (o.moisture_check) lines.push({ description: "Pro moisture check at pickup", unit: "EA", qty: 1, unit_price: S.moisture_check });
  const total = Math.round(lines.reduce((a, l) => a + l.qty * l.unit_price, 0) * 100) / 100;
  const payout = Math.round(total * (S.payout_pct || 80)) / 100;
  return { pkg: P, days, am, de, sc, lines, total, payout, fee: Math.round((total - payout) * 100) / 100 };
}
const usd = (n: number) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function diyEquip(q: any) { return [q.am ? q.am + " air mover" + (q.am > 1 ? "s" : "") : "", q.de ? q.de + " dehumidifier" + (q.de > 1 ? "s" : "") : "", q.sc ? q.sc + " air scrubber" + (q.sc > 1 ? "s" : "") : ""].filter(Boolean).join(", "); }
function diyLinesHtml(lines: any[]) {
  return "<table style='border-collapse:collapse;width:100%;font-size:14px'>" + lines.map((l) => "<tr><td style='padding:4px 0'>" + esc(l.description) + "</td><td style='padding:4px 0;text-align:right'>" + usd(l.qty * l.unit_price) + "</td></tr>").join("") + "</table>";
}

// Send a paid (or unpaid, if Stripe isn't set up) DIY order to the providers in the area. Returns how many got the offer.
async function diyDispatch(sb: any, orderId: string, paid: boolean, from = 1): Promise<number> {
  const cfg = await diyConfig(sb);
  const { data: order } = await sb.from("diy_orders").select("*").eq("id", orderId).single();
  const { data: l } = await sb.from("leads").select("*").eq("id", order.lead_id).single();
  const zip = order.zip, z3 = String(zip || "").slice(0, 3);
  const { data: zm } = await sb.from("zip3_territory").select("territory_slug,km").eq("zip3", z3).maybeSingle();
  const { data: t } = zm ? await sb.from("territories").select("*").eq("slug", zm.territory_slug).maybeSingle() : { data: null };
  const place = t ? t.city + ", " + t.state + " (ZIP " + zip + ")" : "ZIP " + zip;
  const P = cfg.packages.find((x: any) => x.code === order.package) || { name: "Package " + order.package };
  const equip = diyEquip({ am: order.air_movers, de: order.dehus, sc: order.air_scrubbers });
  const delivery = (String(l.description || "").match(/Delivery: ([^.]*)/) || [])[1] || "As soon as possible";
  // Routing tiers: 1) exclusive partner (or Allied house ZIPs) only; 2) if none, verified claimed listings; 3) if none, unclaimed listings with an email.
  // Within a tier, every company gets the offer at once and the first to accept wins.
  // from = 2 or 3 when the sweep moves an unaccepted order to the next tier (earlier offers stay open; first to accept still wins)
  const { data: prev } = await sb.from("lead_offers").select("email").eq("lead_id", l.id);
  const already = new Set((prev || []).map((p: any) => String(p.email || "").toLowerCase()));
  const cands: any[] = [];
  const add = (c: any) => { if (c.email && okEmail(c.email) && !already.has(c.email.toLowerCase()) && !cands.some((x) => x.email.toLowerCase() === c.email.toLowerCase())) cands.push(c); };
  let tier = "none";
  const house = HOUSE_WATER.find((h) => h.zip3.includes(z3));
  if (from <= 1) {
    if (house) { const { data: co } = await sb.from("companies").select("id,name").eq("slug", house.company).maybeSingle(); add({ company: co?.name || house.name, email: house.email, company_id: co?.id || null }); }
    if (t && (t.status === "sold" || t.status === "house") && (t.lead_email || t.contact_email)) add({ company: t.company_name, email: t.lead_email || t.contact_email, company_id: t.exclusive_company_id || null });
    if (cands.length) tier = "exclusive";
  }
  if (!cands.length && from <= 2 && t && (zm?.km ?? 999) <= 100) {
    const { data: claims } = await sb.from("form_submissions").select("code,company,name,email,data").eq("kind", "directory_claim").eq("status", "Verified").eq("territory_slug", t.slug).limit(10);
    for (const c of claims || []) if (c.data?.service !== "mold") add({ company: c.company, email: c.email, name: c.name, claim_code: c.code, company_id: null });
    if (cands.length) tier = "claimed";
  }
  if (!cands.length && t && (zm?.km ?? 999) <= 100 && paid && ADDRESS) {
    const { data: cs } = await sb.from("water_contacts").select("listing_id,company,email,token").eq("territory_slug", t.slug).not("email", "is", null).is("unsubscribed_at", null).order("rank").limit(10);
    for (const c of cs || []) {
      if (cands.length >= 5) break;
      const { data: optM } = await sb.from("mold_contacts").select("unsubscribed_at").ilike("email", c.email).not("unsubscribed_at", "is", null).limit(1);
      if (optM && optM.length) continue;
      add({ company: c.company, email: c.email, company_id: null, unclaimed: true, unsub: `${SITE}/mold-inspectors/unsubscribe/?k=${c.token}` });
    }
    if (cands.length) tier = "unclaimed";
  }
  const unclaimedNote = (c: any) => c.unclaimed ? `<p style="background:#fff7e6;border:1px solid #f5d38a;border-radius:8px;padding:12px 14px"><b>${esc(c.company)} is listed on FixAFlood but hasn't claimed its free listing.</b> No other company in your area is signed up, so you're getting this order. To get paid you'll create a free Pro Portal account with this email and connect Stripe for payouts (about 5 minutes) after you accept.</p>` : "";
  const unclaimedFoot = (c: any) => c.unclaimed ? `<hr style="border:0;border-top:1px solid #e3e9f0;margin:22px 0 12px"><p style="font-size:12px;color:#8a93a6">You're getting this because ${esc(c.company)} is listed on fixaflood.com for ${esc(t ? t.city : zip)}. <a href="${c.unsub}" style="color:#8a93a6">Unsubscribe</a> and we won't email you about orders again.<br>FixAFlood, ${esc(ADDRESS)}</p>` : "";
  const offerHtml = (tok: string, c: any = {}) => box(unclaimedNote(c) + `<h2 style="margin:0 0 10px">DIY drying rental near ${esc(t ? t.city : zip)}: first to accept gets it</h2>` +
    table({ Area: place, Package: P.name, Equipment: equip, Days: String(order.days), Delivery: delivery, "Add-ons": [order.setup ? "Setup" : "", order.moisture_check ? "Moisture check at pickup" : ""].filter(Boolean).join(", ") || "None", Payment: paid ? "Paid by card" : "Not paid yet (collect with the estimate)" }) +
    `<h3 style="margin:18px 0 6px">The money</h3>` + table({ "Customer pays": usd(order.customer_total), "You get paid": usd(order.provider_payout), "FixAFlood platform fee": usd(order.platform_fee) + " (" + (100 - (cfg.settings.payout_pct || 80)) + "%)" }) +
    `<p>You deliver the equipment, pick it up at the end, and do any add-ons. ${paid ? "Your payout is sent to your Stripe account when you accept (set up payouts once in the Company tab of your Pro Portal)." : ""} Only accept if you have the equipment available.</p>` +
    `<p style="margin:24px 0"><a href="${SITE}/diy/accept/?k=${tok}" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Accept this order</a></p>` +
    `<p style="font-size:13px;color:#6b7385">The customer's name, phone and address go to whoever accepts first, and the order shows up as a new lead with the estimate ready in their FixAFlood Pro Portal.</p>` + unclaimedFoot(c));
  let offered = 0;
  for (const c of cands) {
    if (!c.company_id) c.company_id = await resolveCompanyId(sb, c.email, c.company);
    const { data: o } = await sb.from("lead_offers").insert({ lead_id: l.id, territory_slug: t?.slug || null, company: c.company, name: c.name || null, email: c.email, claim_code: c.claim_code || null, company_id: c.company_id, kind: "diy" }).select("token").single();
    if (!o) continue;
    await mail(c.email, "DIY rental order " + usd(order.provider_payout) + " payout | " + (t ? t.city : zip), offerHtml(o.token, c), c.unclaimed ? PARTNERS : undefined, c.unclaimed ? { "List-Unsubscribe": `<${c.unsub}>` } : undefined).catch(() => {});
    offered++;
  }
  if (from > 1) {   // escalation: earlier offers stay open
    await sb.from("leads").update({ routed_to: offered ? "DIY offer (" + tier + ")" : "DIY offer (no accept, no more tiers)", routed_at: new Date().toISOString() }).eq("id", l.id);
    await mail(PARTNERS, "DIY ORDER " + order.code + ": nobody accepted in " + DIY_TIER_MIN + " min" + (offered ? ", now offered to " + offered + " " + tier : ", NO MORE COMPANIES: call the customer or assign by hand"),
      box(table({ Customer: (l.first_name + " " + (l.last_name || "")).trim(), Phone: l.phone, Area: place, Total: usd(order.customer_total), "New tier": offered ? tier : "none", "Newly offered to": cands.map((c) => c.company).join(", ") || "Nobody" }))).catch(() => {});
    return offered;
  }
  await sb.from("diy_orders").update({ status: offered ? "offered" : "no_provider" }).eq("id", order.id);
  await sb.from("leads").update({ routed_to: offered ? "DIY offer (" + tier + ")" : "DIY: no provider", routed_at: new Date().toISOString() }).eq("id", l.id);
  const cust = (l.first_name + " " + (l.last_name || "")).trim();
  await mail(PARTNERS, "DIY ORDER " + order.code + ": " + usd(order.customer_total) + (paid ? " PAID" : " (not paid)") + " | " + place + (offered ? " (offered to " + offered + " " + tier + ")" : " (NO PROVIDER, assign by hand or refund)"),
    box(table({ Customer: cust, Phone: l.phone, Email: l.email, Address: (l.address || "") + " " + zip, Package: P.name, Equipment: equip, Days: String(order.days), Total: usd(order.customer_total), Payout: usd(order.provider_payout), Fee: usd(order.platform_fee),
      "Routing tier": tier, "Offered to": cands.map((c) => c.company).join(", ") || "Nobody yet" }))).catch(() => {});
  if (l.email) await mail(l.email, "Your FixAFlood drying equipment order " + order.code,
    box(`<h2 style="margin:0 0 10px">Thanks, ${esc(l.first_name)}. ${paid ? "Payment received. " : ""}We're lining up a local pro.</h2><p>A drying company near you will call to confirm delivery. Here's your order:</p>` + diyLinesHtml(order.lines) +
      `<p style="font-size:16px"><b>Total: ${usd(order.customer_total)}${paid ? " (paid)" : ""}</b></p><p style="font-size:13px;color:#6b7385">Mileage past ${cfg.settings.free_miles} miles may be added at ${usd(cfg.settings.per_mile)}/mile, and extra days are billed to your card on file. Questions? Call 1-855-349-2356.</p>` +
      `<p style="font-size:13px;color:#6b7385"><b>Important:</b> DIY drying can miss water hidden in walls, floors and ceilings, which can lead to mold. Add the pro moisture check at pickup if you're not sure everything is dry.</p>`)).catch(() => {});
  return offered;
}

// Stripe says the customer paid: record it, then send the offers
async function diyPaid(sb: any, session: any) {
  const code = session.metadata?.diy_order; if (!code) return;
  const { data: claimed } = await sb.from("diy_orders").update({ paid_at: new Date().toISOString(), checkout_session: session.id, payment_intent: session.payment_intent || null, stripe_customer: session.customer || null })
    .eq("code", code).eq("status", "awaiting_payment").is("paid_at", null).select("id").maybeSingle();
  if (!claimed) return;   // already handled
  if (session.payment_intent) {
    try { const pi = await stripe("GET", "payment_intents/" + session.payment_intent); await sb.from("diy_orders").update({ charge_id: pi.latest_charge || null }).eq("id", claimed.id); } catch (_) { /* transfer can still use transfer_group */ }
  }
  await diyDispatch(sb, claimed.id, true);
}

// Send the provider's share to their Stripe account (paid orders only). Returns a short status for emails.
async function diyPayout(sb: any, orderId: string): Promise<string> {
  const { data: o } = await sb.from("diy_orders").select("*").eq("id", orderId).single();
  if (!o.paid_at) return "not paid";
  if (o.transfer_id) { if (o.payout_status !== "paid") await sb.from("diy_orders").update({ payout_status: "paid", payout_error: null }).eq("id", o.id); return "already"; }
  if (!o.accepted_company_id) { await sb.from("diy_orders").update({ payout_status: "pending_connect" }).eq("id", o.id); return "pending_connect"; }
  const { data: co } = await sb.from("companies").select("stripe_account_id,stripe_ready").eq("id", o.accepted_company_id).single();
  if (!co?.stripe_account_id || !co.stripe_ready) { await sb.from("diy_orders").update({ payout_status: "pending_connect" }).eq("id", o.id); return "pending_connect"; }
  let chargeId = o.charge_id;
  if (!chargeId && o.payment_intent) { try { const pi = await stripe("GET", "payment_intents/" + o.payment_intent); chargeId = pi.latest_charge || null; if (chargeId) await sb.from("diy_orders").update({ charge_id: chargeId }).eq("id", o.id); } catch (_) { /* fall through */ } }
  o.charge_id = chargeId;
  try {
    const tr = await stripe("POST", "transfers", { amount: String(Math.round(Number(o.provider_payout) * 100)), currency: "usd", destination: co.stripe_account_id,
      transfer_group: o.code, description: "FixAFlood DIY order " + o.code, ...(o.charge_id ? { source_transaction: o.charge_id } : {}) });
    await sb.from("diy_orders").update({ transfer_id: tr.id, transferred_at: new Date().toISOString(), payout_status: "paid", payout_error: null }).eq("id", o.id);
    return "paid";
  } catch (e) {
    await sb.from("diy_orders").update({ payout_status: "failed", payout_error: (e as Error).message.slice(0, 500) }).eq("id", o.id);
    await mail(PARTNERS, "DIY payout FAILED: " + o.code, box(table({ Order: o.code, Payout: usd(o.provider_payout), Error: (e as Error).message }))).catch(() => {});
    return "failed";
  }
}

// Signed-in Pro Portal user -> their company (owner role required for payouts)
async function portalCompany(sb: any, token: string, companyId: string) {
  const { data: u } = await sb.auth.getUser(token);
  const email = u?.user?.email?.toLowerCase(); if (!email) return null;
  const { data: m } = await sb.from("company_members").select("role").eq("company_id", companyId).ilike("email", email).maybeSingle();
  const { data: co } = await sb.from("companies").select("*").eq("id", companyId).maybeSingle();
  if (!co) return null;
  const { data: staff } = await sb.from("admins").select("role").ilike("email", email).maybeSingle();
  const owner = m?.role === "owner" || m?.role === "admin" || co.owner_id === u.user.id || ["owner", "admin"].includes(staff?.role);
  return { co, email, owner };
}

// Match an offer to a Pro Portal company when the offer didn't carry one (verified claims, other emails)
// An unclaimed company that won a DIY order has no company yet. Once it signs up, link its orders by the email the offer went to.
async function linkOrphanOrders(sb: any, coId: string) {
  const { data: orph } = await sb.from("diy_orders").select("id,lead_id").is("accepted_company_id", null).eq("status", "accepted").not("paid_at", "is", null).limit(50);
  for (const o of orph || []) {
    const { data: w } = await sb.from("lead_offers").select("id,email,company").eq("lead_id", o.lead_id).eq("outcome", "won").limit(1).maybeSingle();
    if (!w) continue;
    const cid = await resolveCompanyId(sb, w.email, "");
    if (cid !== coId) continue;
    await sb.from("lead_offers").update({ company_id: coId }).eq("id", w.id);
    await sb.from("diy_orders").update({ accepted_company_id: coId }).eq("id", o.id);
  }
}
async function resolveCompanyId(sb: any, email: string, company: string): Promise<string | null> {
  if (email) { const { data: m } = await sb.from("company_members").select("company_id").ilike("email", email).limit(1).maybeSingle(); if (m?.company_id) return m.company_id; }
  if (company) { const { data: c } = await sb.from("companies").select("id").ilike("name", company).limit(2); if (c && c.length === 1) return c[0].id; }
  return null;
}
const leadTable = (l: any, place: string) => table({ Name: ((l.first_name || "") + " " + (l.last_name || "")).trim(), Phone: l.phone, Email: l.email, ZIP: l.zip, Address: l.address, "What they see": l.description, City: place, Request: l.lead_code });
const digits = (p: string) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };

async function sms(to: string, body: string) {
  if (!TW_SID || !TW_TOKEN || !TW_FROM) { console.log("SMS NOT SENT (Twilio not set up): " + body.slice(0, 60)); return false; }
  const d = digits(to); if (d.length !== 10) return false;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
    method: "POST", headers: { Authorization: "Basic " + btoa(TW_SID + ":" + TW_TOKEN), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: "+1" + d, From: TW_FROM, Body: body }).toString(),
  });
  console.log((r.ok ? "SMS sent to " : "SMS FAILED (" + r.status + ") to ") + d);
  return r.ok;
}

// Toll-free texting stays off until Twilio approves the toll-free verification. This asks Twilio directly
// (cached for an hour), so the call-notice texts start on their own the day the approval comes through.
// CALL_NOTICE_SMS=off turns them off; =on skips the check.
let tfCache = { at: 0, ok: false };
async function tollfreeApproved() {
  const sw = (Deno.env.get("CALL_NOTICE_SMS") || "auto").toLowerCase();
  if (sw === "off" || !TW_SID || !TW_TOKEN || !TW_FROM) return false;
  if (sw === "on") return true;
  if (Date.now() - tfCache.at < 3600e3) return tfCache.ok;
  let ok = false;
  try {
    const r = await fetch("https://messaging.twilio.com/v1/Tollfree/Verifications?PageSize=50", { headers: { Authorization: "Basic " + btoa(TW_SID + ":" + TW_TOKEN) } });
    if (r.ok) ok = ((await r.json()).verifications || []).some((v: any) => v.status === "TWILIO_APPROVED");
    else console.log("toll-free check failed " + r.status);
  } catch (e) { console.log("toll-free check error: " + (e as Error).message); }
  tfCache = { at: Date.now(), ok };
  return ok;
}

// Screener agent. Hard rules catch the obvious junk; Claude judges the rest. If Claude is unavailable, the rules decide.
async function screen(sb: any, x: any): Promise<{ verdict: string; reason: string; score: number; by: string }> {
  const flags: string[] = [];
  const d = digits(x.phone);
  if (d.length !== 10 || /^[01]/.test(d) || /^\d{3}[01]/.test(d)) flags.push("phone number isn't a valid US number");
  if (/^(\d)\1{9}$/.test(d) || d === "1234567890" || d.slice(3, 6) === "555") flags.push("fake-looking phone number");
  if (/https?:|www\.|\.(ru|cn|xyz|top)\b/i.test(x.what + " " + x.first + " " + x.last)) flags.push("contains a link");
  if (/\d/.test(x.first + x.last)) flags.push("name contains numbers");
  if (x.ms && x.ms < 3000) flags.push("form filled in under 3 seconds (bot)");
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count: samePhone } = await sb.from("leads").select("id", { count: "exact", head: true }).eq("phone", x.phone).gte("received_at", since).neq("id", x.leadId);
  if (!x.allowRepeat && (samePhone || 0) > 0) flags.push("same phone sent a request in the last 24 hours");
  if (x.ip) {
    const { count: sameIp } = await sb.from("leads").select("id", { count: "exact", head: true }).eq("client_ip", x.ip).gte("received_at", new Date(Date.now() - 36e5).toISOString());
    if ((sameIp || 0) > 3) flags.push("more than 3 requests from one connection in an hour");
  }
  if (flags.length) return { verdict: "hold", reason: flags.join("; "), score: 15, by: "rules" };
  if (!ANTHROPIC) return { verdict: "pass", reason: "passed the rule checks (AI screening not set up)", score: 70, by: "rules" };
  try {
    const prompt = `You screen homeowner requests for a mold inspection before they are sent to local inspection companies. Decide if this looks like a genuine homeowner or business asking for help, or spam, a test, a prank, a sales pitch, a job seeker, or another company fishing for leads. Be lenient with short or misspelled but plausible requests; most real people write very little.\n\nRequest:\nName: ${x.first} ${x.last}\nPhone: ${x.phone}\nEmail: ${x.email || "(none)"}\nZIP: ${x.zip || "(none)"}\nCity page: ${x.place}\nProperty: ${x.kind}\nWhat they see: ${x.what || "(blank)"}\n\nAnswer with JSON only: {"genuine_score": 0-100, "verdict": "pass" or "hold", "reason": "one short sentence"}. Use "hold" only when it is likely not a real request.`;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: 200, messages: [{ role: "user", content: prompt }] }),
    });
    if (!r.ok) throw new Error("Claude " + r.status + ": " + (await r.text()).slice(0, 200));
    const j = await r.json();
    const txt = (j.content || []).map((c: any) => c.text || "").join("");
    const m = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    const score = Math.max(0, Math.min(100, Number(m.genuine_score) || 0));
    return { verdict: m.verdict === "hold" || score < 35 ? "hold" : "pass", reason: String(m.reason || "").slice(0, 300), score, by: "AI" };
  } catch (e) {
    console.log("AI SCREEN FAILED, using rules: " + (e as Error).message);
    return { verdict: "pass", reason: "passed the rule checks (AI screening failed)", score: 60, by: "rules" };
  }
}

// Routing: sold city -> exclusive inspector; unsold Bay Area -> NIET; unsold elsewhere -> offers to verified claims, else teasers.
async function routeMold(sb: any, l: any, t: any): Promise<string> {
  const slug = t.slug, place = t.city + ", " + t.state;
  const sold = (t.status === "sold" || t.status === "house") && !!(t.lead_email || t.exclusive_company_id);
  const routedTo = sold ? "exclusive" : NIET_AREA.includes(slug) ? "niet" : "offer";
  const first = l.first_name || "", who = esc((first + " " + (l.last_name || "")).trim()), email = l.email || "";
  const details = leadTable(l, place);
  const teaser = table({ City: place, ZIP: l.zip, "What they see": l.description });
  const label = routedTo === "exclusive" ? (t.company_name || t.lead_email) : routedTo === "niet" ? "National Indoor Environmental Testing" : "Offered to claimed companies";
  await sb.from("leads").update({ routed_to: label, company_id: sold ? t.exclusive_company_id || null : null, routed_at: new Date().toISOString() }).eq("id", l.id);

  if (routedTo === "exclusive" && t.lead_email && okEmail(t.lead_email))
    await mail(t.lead_email, "New mold inspection request: " + place, box(`<h2 style="margin:0 0 10px">New mold inspection request from ${who}</h2>${details}<p>Call them right away. This request went only to you as the exclusive FixAFlood mold inspector for ${esc(t.city)}.</p>`), email || undefined);
  if (routedTo === "niet")
    await mail(NIET, "New mold inspection request: " + place, box(`<h2 style="margin:0 0 10px">New mold inspection request from ${who}</h2>${details}<p>Sent to NIET because ${esc(t.city)} has no exclusive mold inspector yet.</p>`), email || undefined);

  let offered = 0;
  if (routedTo === "offer") {
    const { data: claims } = await sb.from("form_submissions").select("code,company,name,email").eq("kind", "directory_claim").eq("status", "Verified").eq("territory_slug", slug).limit(10);
    const seen = new Set<string>();
    for (const c of claims || []) {
      if (!c.email || !okEmail(c.email) || seen.has(c.email.toLowerCase())) continue;
      seen.add(c.email.toLowerCase());
      const { data: o } = await sb.from("lead_offers").insert({ lead_id: l.id, territory_slug: slug, company: c.company, name: c.name, email: c.email, claim_code: c.code }).select("token").single();
      if (!o) continue;
      await mail(c.email, "Mold inspection request in " + place + ": first to accept gets it",
        box(`<h2 style="margin:0 0 10px">A homeowner in ${esc(place)} wants a mold inspection</h2>${teaser}<p>This request is being offered to the verified mold inspectors listed in ${esc(t.city)}. The first company to accept gets the homeowner's name and phone number.</p>` +
          `<p style="margin:24px 0"><a href="${SITE}/mold-inspectors/accept/?k=${o.token}" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Accept this request</a></p>` +
          `<p style="font-size:13px;color:#6b7385">Want every request in ${esc(t.city)} to come only to you? <a href="${SITE}/mold-inspectors/claim/?t=${esc(slug)}">Become the exclusive mold inspector</a> for $99/month.</p>`));
      offered++;
    }
  }

  // Nobody verified here yet: tease the top listed companies (no homeowner details) so they claim their free listing
  const teased: string[] = [];
  if (routedTo === "offer" && !offered) {
    if (!ADDRESS) console.log("TEASERS NOT SENT (BUSINESS_ADDRESS missing)");
    else {
      const { data: cs } = await sb.from("mold_contacts").select("*").eq("territory_slug", slug).not("email", "is", null).is("unsubscribed_at", null).order("rank").limit(15);
      const { data: claimed } = await sb.from("form_submissions").select("listing_id,email").eq("kind", "directory_claim").eq("territory_slug", slug);
      const cl = new Set((claimed || []).map((r: any) => r.listing_id)), ce = new Set((claimed || []).map((r: any) => String(r.email || "").toLowerCase()));
      const since = Date.now() - 3 * 864e5, seen = new Set<string>();
      for (const c of cs || []) {
        if (teased.length >= 3) break;
        const em = String(c.email).toLowerCase();
        if (!okEmail(em) || seen.has(em) || cl.has(c.listing_id) || ce.has(em)) continue;
        seen.add(em);
        // skip anyone who unsubscribed under another listing, or got a teaser in the last 3 days
        const { data: same } = await sb.from("mold_contacts").select("unsubscribed_at,last_teaser_at").ilike("email", em);
        if ((same || []).some((r: any) => r.unsubscribed_at || (r.last_teaser_at && new Date(r.last_teaser_at).getTime() > since))) continue;
        const unsub = `${SITE}/mold-inspectors/unsubscribe/?k=${c.token}`;
        await mail(em, "A homeowner in " + place + " just asked for a mold inspection",
          box(`<h2 style="margin:0 0 10px">A homeowner in ${esc(place)} wants a mold inspection</h2>${teaser}` +
            `<p>${esc(c.company)} is listed in the FixAFlood Mold Inspector Directory for ${esc(t.city)}, but the listing isn't claimed yet, so we can't send you this request.</p>` +
            `<p>Claim your listing for free and the next requests in ${esc(t.city)} are offered to you. The first company to accept gets the homeowner's name and phone number.</p>` +
            `<p style="margin:24px 0"><a href="${SITE}/mold-inspectors/claim/?l=${encodeURIComponent(c.listing_id)}" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Claim my free listing</a></p>` +
            `<p style="font-size:13px;color:#6b7385">Want every mold request in ${esc(t.city)} to come only to you? <a href="${SITE}/mold-inspectors/claim/?t=${esc(slug)}">Become the exclusive mold inspector</a> for $99/month.</p>` +
            `<hr style="border:0;border-top:1px solid #e3e9f0;margin:22px 0 12px"><p style="font-size:12px;color:#8a93a6">You're getting this because ${esc(c.company)} is listed on fixaflood.com for ${esc(place)}. <a href="${unsub}" style="color:#8a93a6">Unsubscribe</a> and we won't email you about requests again.<br>FixAFlood, ${esc(ADDRESS)}</p>`),
          PARTNERS, { "List-Unsubscribe": `<${unsub}>` });
        await sb.from("mold_contacts").update({ last_teaser_at: new Date().toISOString(), teasers_sent: (c.teasers_sent || 0) + 1, recruit_step: Math.max(1, c.recruit_step || 0), recruit_last_at: new Date().toISOString(), recruit_next_at: new Date(Date.now() + 3 * 864e5).toISOString() }).ilike("email", em);
        await sb.from("recruit_touches").insert({ listing_id: c.listing_id, email: em, company: c.company, step: 1, kind: "teaser", subject: "A homeowner in " + place + " just asked for a mold inspection" });
        teased.push(c.company + " (" + em + ")");
      }
    }
  }

  // partners@ gets every request, with the city's top listed companies to call when nobody has claimed yet
  const top = routedTo === "offer" ? await topCompanies(slug, t.city) : "";
  await mail(PARTNERS, "Mold request " + (routedTo === "exclusive" ? "(sent to exclusive)" : routedTo === "niet" ? "(sent to NIET)" : offered ? `(offered to ${offered})` : "(NOT CLAIMED - call companies)") + ": " + place,
    box(`<h2 style="margin:0 0 10px">Mold inspection request: ${esc(place)}</h2>${details}${routedTo === "offer" && !offered ? "<p><b>No verified company has claimed a listing in " + esc(t.city) + " yet.</b> Call the homeowner or a company below.</p>" : ""}${top}${teased.length ? "<p><b>Teaser sent to:</b> " + teased.map(esc).join(", ") + "</p>" : ""}`), email || undefined);
  if (email) await mail(email, "We got your mold inspection request", box(`<h2 style="margin:0 0 10px">Thanks, ${esc(first)}</h2><p>We received your request for a mold inspection in ${esc(place)}. A mold inspection company serving your area will contact you shortly.</p><p>Request number: ${esc(l.lead_code)}</p>`));
  return label + (offered ? ` (${offered} offers)` : teased.length ? ` (${teased.length} teasers)` : "");
}

async function topCompanies(slug: string, city: string) {
  try {
    const j = await (await fetch(SITE + "/mold-inspectors/listings.json")).json();
    const rows = (j.listings || []).filter((x: any) => x.l.split("--")[0] === slug).slice(0, 3);
    return rows.length ? "<p><b>Top listed companies to call:</b></p><ul>" + rows.map((x: any) => `<li>${esc(x.n)}${x.p ? " &middot; " + esc(x.p) : ""}</li>`).join("") + "</ul><p>Tell them a homeowner in " + esc(city) + " is waiting: claiming their free listing gets them this request, or they can own " + esc(city) + " for $99/month.</p>" : "";
  } catch { return ""; }
}

// Dispatch agent: nobody accepted an offered (or unclaimed) request in time -> alert partners@ and reassure the homeowner.
// Also reminds partners@ about requests held for review for over an hour.
async function sweep(sb: any) {
  // DIY orders: nobody in the current tier accepted within DIY_TIER_MIN -> offer to the next tier
  const diyCut = new Date(Date.now() - DIY_TIER_MIN * 6e4).toISOString();
  const { data: stale } = await sb.from("leads").select("id,routed_to").in("routed_to", ["DIY offer (exclusive)", "DIY offer (claimed)"]).lt("routed_at", diyCut).gte("routed_at", new Date(Date.now() - 3 * 864e5).toISOString()).limit(20);
  for (const s of stale || []) {
    const { data: o } = await sb.from("diy_orders").select("id,status,paid_at").eq("lead_id", s.id).maybeSingle();
    if (!o || o.status !== "offered") continue;
    const { data: won } = await sb.from("lead_offers").select("id").eq("lead_id", s.id).eq("outcome", "won").limit(1);
    if (won && won.length) continue;
    await diyDispatch(sb, o.id, !!o.paid_at, s.routed_to.includes("exclusive") ? 2 : 3).catch((e) => console.log("diy escalate failed: " + (e as Error).message));
  }
  const cutoff = new Date(Date.now() - ESCALATE_MIN * 6e4).toISOString();
  const { data: ls } = await sb.from("leads").select("*").is("escalated_at", null)
    .in("routed_to", ["Offered to claimed companies"]).lt("routed_at", cutoff).gte("routed_at", new Date(Date.now() - 3 * 864e5).toISOString()).limit(25);
  let escalated = 0;
  for (const l of ls || []) {
    const { data: won } = await sb.from("lead_offers").select("id").eq("lead_id", l.id).eq("outcome", "won").limit(1);
    if (won && won.length) continue;
    const { data: t } = await sb.from("territories").select("slug,city,state").eq("id", l.territory_id).maybeSingle();
    if (!t) continue;
    const place = t.city + ", " + t.state, mold = l.service === "mold";
    await sb.from("leads").update({ escalated_at: new Date().toISOString() }).eq("id", l.id);
    const texted = await sms(l.phone, mold ? `Hi ${l.first_name || "there"}, this is FixAFlood about your mold inspection request in ${t.city}. We're lining up an inspector now and someone will call you shortly. Reply STOP to opt out.`
      : `Hi ${l.first_name || "there"}, this is FixAFlood about your water damage request. We're lining up a local restoration company now and someone will call you shortly. If water is still coming in, shut off the main valve. Reply STOP to opt out.`);
    await mail(mold ? PARTNERS : LEADS, `NOBODY ACCEPTED in ${ESCALATE_MIN} min: ${mold ? "mold request" : "water lead"} ${place}`, box(`<h2 style="margin:0 0 10px">No company has taken this ${mold ? "request" : "lead"} yet</h2>` +
      `<p>It went out ${ESCALATE_MIN}+ minutes ago and nobody accepted. Please call the customer${texted ? " (we texted them that help is being lined up)" : ""}, or call a company below.</p>` + (mold ? leadTable(l, place) + await topCompanies(t.slug, t.city) : waterTable(l, place) + await topWater(t.slug))), l.email || undefined);
    escalated++;
  }
  const { data: held } = await sb.from("leads").select("lead_code,received_at").eq("routed_to", "Held for review").is("escalated_at", null).lt("received_at", new Date(Date.now() - 36e5).toISOString()).limit(25);
  if (held && held.length) {
    await sb.from("leads").update({ escalated_at: new Date().toISOString() }).in("lead_code", held.map((h: any) => h.lead_code));
    await mail(PARTNERS, `${held.length} request${held.length > 1 ? "s" : ""} still held for review`, box(`<p>These have waited over an hour. Open the "HELD for review" emails and click Send it out or Spam.</p><p>${held.map((h: any) => esc(h.lead_code)).join(", ")}</p>`));
  }
  // Claim checks that never ran (e.g. the function restarted): run up to 2 per sweep
  const { data: unchecked } = await sb.from("form_submissions").select("id").eq("kind", "directory_claim").is("check_status", null)
    .gte("received_at", new Date(Date.now() - 7 * 864e5).toISOString()).lt("received_at", new Date(Date.now() - 5 * 6e4).toISOString()).limit(2);
  for (const u of unchecked || []) later(checkClaim(u.id));
  return { ok: true, escalated, held_reminders: held ? held.length : 0, claims_checked: (unchecked || []).length };
}

// ===== Water damage (restoration) leads =====
const svcName = (l: any) => l.service === "mold" ? "Mold inspection" : "Water damage";

async function savePhotos(sb: any, leadId: string, companyId: string | null, list: unknown[]): Promise<string[]> {
  const links: string[] = [];
  let n = 0;
  for (const p of (list || []).slice(0, 12)) {
    const m = String((p as any)?.data || p || "").match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    if (!m) continue;
    try {
      const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
      if (bytes.length > 15e6) continue;
      const path = `${companyId || "unassigned"}/${leadId}/lead-${++n}.${m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg"}`;
      const up = await sb.storage.from("job-photos").upload(path, bytes, { contentType: m[1], upsert: true });
      if (up.error) { console.log("PHOTO UPLOAD FAILED: " + up.error.message); continue; }
      await sb.from("job_photos").insert({ lead_id: leadId, company_id: companyId, path, caption: "Sent by the customer", uploaded_by: "customer" });
      links.push(path);
    } catch (e) { console.log("PHOTO FAILED: " + (e as Error).message); }
  }
  return links;
}

// Moves a lead's photos under the company that ends up with it, so they show in that company's job file
async function movePhotos(sb: any, leadId: string, companyId: string) {
  const { data: ph } = await sb.from("job_photos").select("id,path").eq("lead_id", leadId).like("path", "unassigned/%");
  for (const r of ph || []) {
    const to = r.path.replace(/^unassigned\//, companyId + "/");
    const mv = await sb.storage.from("job-photos").move(r.path, to);
    if (!mv.error) await sb.from("job_photos").update({ path: to, company_id: companyId }).eq("id", r.id);
  }
}

async function photoLinks(sb: any, leadId: string): Promise<string[]> {
  const { data: ph } = await sb.from("job_photos").select("path").eq("lead_id", leadId).limit(12);
  if (!ph || !ph.length) return [];
  const { data: sg } = await sb.storage.from("job-photos").createSignedUrls(ph.map((r: any) => r.path), 7 * 86400);
  return (sg || []).map((x: any) => x.signedUrl).filter(Boolean);
}
const photoHtml = (links: string[]) => links.length ? "<p><b>Photos:</b> " + links.map((u, i) => `<a href="${esc(u)}">Photo ${i + 1}</a>`).join(" &middot; ") + " <span style=\"color:#6b7385;font-size:12px\">(links work for 7 days)</span></p>" : "";

const waterTable = (l: any, place: string) => table({ Name: ((l.first_name || "") + " " + (l.last_name || "")).trim(), Phone: l.phone, Email: l.email, Address: l.address, ZIP: l.zip, "Damage": l.damage_type, "Answers": l.answers, "What happened": l.description, Area: place, Request: l.lead_code });

async function topWater(slug: string) {
  try {
    const j = await (await fetch(SITE + "/data/listings.json")).json();
    const rows = Object.entries(j).filter(([k]) => k.split("--")[0] === slug).slice(0, 3);
    return rows.length ? "<p><b>Top listed companies to call:</b></p><ul>" + rows.map(([, x]: any) => `<li><a href="${SITE}${esc(x.u)}">${esc(x.n)}</a> (${esc(x.c)})</li>`).join("") + "</ul>" : "";
  } catch { return ""; }
}

// Routing: house ZIPs / territories that own the ZIP -> that company; nearest owned city within NEAR_KM -> that company;
// otherwise offered to verified claimed companies in the nearest city (first to accept wins); otherwise partners@ calls.
async function routeWater(sb: any, l: any): Promise<string> {
  const z3 = String(l.zip || "").slice(0, 3);
  let owner: any = null, t: any = null, tKm = 0, place = l.zip ? "ZIP " + l.zip : "unknown area";
  const house = HOUSE_WATER.find((h) => h.zip3.includes(z3));
  const { data: owned } = await sb.from("territories").select("*").in("status", ["sold", "house"]).not("zip3", "is", null).not("slug", "like", "mold-%");
  const byZip = (owned || []).find((x: any) => String(x.zip3).split(/[^0-9]+/).includes(z3));
  if (byZip) { t = byZip; owner = { company_id: byZip.exclusive_company_id, email: byZip.lead_email || byZip.contact_email, name: byZip.company_name }; }
  else if (house) {
    const { data: co } = await sb.from("companies").select("id,name").eq("slug", house.company).maybeSingle();
    owner = { company_id: co?.id || null, email: house.email, name: house.name };
  }
  if (!t && z3) {
    const { data: zm } = await sb.from("zip3_territory").select("territory_slug,km").eq("zip3", z3).maybeSingle();
    if (zm) {
      const { data: nt } = await sb.from("territories").select("*").eq("slug", zm.territory_slug).maybeSingle();
      if (nt) {
        t = nt; tKm = zm.km;
        if (!owner && zm.km <= NEAR_KM && (nt.status === "sold" || nt.status === "house") && (nt.exclusive_company_id || nt.lead_email))
          owner = { company_id: nt.exclusive_company_id, email: nt.lead_email || nt.contact_email, name: nt.company_name };
      }
    }
  }
  if (t) place = t.city + ", " + t.state + (l.zip ? " (ZIP " + l.zip + ")" : "");
  const now = new Date().toISOString();

  if (owner) {
    await sb.from("leads").update({ company_id: owner.company_id || null, territory_id: t?.id || l.territory_id || null, routed_to: owner.name || owner.email, routed_at: now }).eq("id", l.id);
    if (owner.company_id) await movePhotos(sb, l.id, owner.company_id);
    const links = await photoLinks(sb, l.id);
    const html = box(`<h2 style="margin:0 0 10px">New water damage lead: ${esc(place)}</h2>${waterTable(l, place)}${photoHtml(links)}<p><b>Call this customer now. Speed wins the job.</b> It's also in your FixAFlood Pro Portal.</p>`);
    if (owner.email && okEmail(owner.email)) await mail(owner.email, `FixAFlood lead: ${l.damage_type || "water damage"} | ${l.zip || ""}`, html, l.email || undefined);
    await mail(LEADS, `FixAFlood lead (to ${owner.name || owner.email}): ${l.damage_type || "water damage"} | ${l.zip || ""}`, html, l.email || undefined);
    return owner.name || owner.email;
  }

  // Nobody owns it: offer to verified claimed restoration companies in the nearest city
  let offered = 0;
  if (t) {
    const { data: claims } = await sb.from("form_submissions").select("code,company,name,email,data").eq("kind", "directory_claim").eq("status", "Verified").eq("territory_slug", t.slug).limit(10);
    const seen = new Set<string>();
    const teaser = table({ Area: place, Damage: l.damage_type, "What happened": l.description });
    for (const c of claims || []) {
      if (c.data?.service === "mold" || !c.email || !okEmail(c.email) || seen.has(c.email.toLowerCase())) continue;
      seen.add(c.email.toLowerCase());
      const { data: o } = await sb.from("lead_offers").insert({ lead_id: l.id, territory_slug: t.slug, company: c.company, name: c.name, email: c.email, claim_code: c.code }).select("token").single();
      if (!o) continue;
      await mail(c.email, "Water damage lead in " + place + ": first to accept gets it",
        box(`<h2 style="margin:0 0 10px">A customer near ${esc(t.city)} needs water damage help</h2>${teaser}<p>This lead is being offered to the verified restoration companies listed in ${esc(t.city)}. The first company to accept gets the customer's name, phone and photos.</p>` +
          `<p style="margin:24px 0"><a href="${SITE}/directory/accept/?k=${o.token}" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Accept this lead</a></p>` +
          `<p style="font-size:13px;color:#6b7385">Want every lead in ${esc(t.city)} to come only to you? <a href="${SITE}/territories/">Own the territory</a>.</p>`));
      offered++;
    }
  }
  // Nobody verified here yet: tease the top listed water companies (no customer details) to claim free or own the city
  const teased: string[] = [];
  if (t && !offered && tKm <= 100) {   // not for far-away ZIPs that only map to the nearest city
    if (!ADDRESS) console.log("WATER TEASERS NOT SENT (BUSINESS_ADDRESS missing)");
    else {
      const { data: cs } = await sb.from("water_contacts").select("*").eq("territory_slug", t.slug).not("email", "is", null).is("unsubscribed_at", null).order("rank").limit(15);
      const { data: claimed } = await sb.from("form_submissions").select("listing_id,email").eq("kind", "directory_claim").eq("territory_slug", t.slug);
      const cl = new Set((claimed || []).map((r: any) => r.listing_id)), ce = new Set((claimed || []).map((r: any) => String(r.email || "").toLowerCase()));
      const since = Date.now() - 3 * 864e5, seen = new Set<string>();
      const price = Number(t.price_monthly) || 199, open = isOpen(t);
      const tease = table({ Area: place, Damage: l.damage_type, "What happened": l.description });
      for (const c of cs || []) {
        if (teased.length >= 3) break;
        const em = String(c.email).toLowerCase();
        if (!okEmail(em) || seen.has(em) || cl.has(c.listing_id) || ce.has(em)) continue;
        seen.add(em);
        const { data: sameW } = await sb.from("water_contacts").select("unsubscribed_at,last_teaser_at").ilike("email", em);
        const { data: sameM } = await sb.from("mold_contacts").select("unsubscribed_at").ilike("email", em);
        if ((sameW || []).concat(sameM || []).some((r: any) => r.unsubscribed_at || (r.last_teaser_at && new Date(r.last_teaser_at).getTime() > since))) continue;
        const unsub = `${SITE}/mold-inspectors/unsubscribe/?k=${c.token}`;
        const subj = "A customer near " + t.city + " just asked for water damage help";
        await mail(em, subj,
          box(`<h2 style="margin:0 0 10px">A customer near ${esc(t.city)} needs water damage help</h2>${tease}` +
            `<p>${esc(c.company)} is listed in the FixAFlood Water Damage Directory for ${esc(t.city)}, but the listing isn't claimed yet, so we can't send you this lead.</p>` +
            `<p>Claim your listing for free and the next leads near ${esc(t.city)} are offered to you. The first company to accept gets the customer's name, phone and photos.</p>` +
            `<p style="margin:24px 0"><a href="${SITE}/directory/claim/?l=${encodeURIComponent(c.listing_id)}" style="background:#d0021b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Claim my free listing</a></p>` +
            (open ? `<p style="font-size:13px;color:#6b7385">Want every lead in ${esc(t.city)} to come only to you? <a href="${SITE}/territories/">Become the exclusive ${esc(t.city)} partner</a> for $${price}/month, billed yearly.</p>` : "") +
            `<hr style="border:0;border-top:1px solid #e3e9f0;margin:22px 0 12px"><p style="font-size:12px;color:#8a93a6">You're getting this because ${esc(c.company)} is listed on fixaflood.com for ${esc(t.city)}, ${esc(t.state)}. <a href="${unsub}" style="color:#8a93a6">Unsubscribe</a> and we won't email you about leads again.<br>FixAFlood, ${esc(ADDRESS)}</p>`),
          PARTNERS, { "List-Unsubscribe": `<${unsub}>` });
        await sb.from("water_contacts").update({ last_teaser_at: new Date().toISOString(), teasers_sent: (c.teasers_sent || 0) + 1, recruit_step: Math.max(1, c.recruit_step || 0), recruit_last_at: new Date().toISOString(), recruit_next_at: new Date(Date.now() + 3 * 864e5).toISOString() }).ilike("email", em);
        await sb.from("recruit_touches").insert({ listing_id: c.listing_id, email: em, company: c.company, step: 1, kind: "water teaser", subject: subj });
        teased.push(c.company + " (" + em + ")");
      }
    }
  }
  const label = offered ? "Offered to claimed companies" : teased.length ? "UNSOLD TERRITORY (teased " + teased.length + ")" : "UNSOLD TERRITORY";
  await sb.from("leads").update({ territory_id: t?.id || null, routed_to: label, routed_at: now }).eq("id", l.id);
  const links = await photoLinks(sb, l.id);
  await mail(LEADS, `FixAFlood lead: ${l.damage_type || "water damage"} | ${l.zip || ""} | ${offered ? "OFFERED to " + offered : "UNSOLD TERRITORY"}`,
    box(`<h2 style="margin:0 0 10px">Water damage lead: ${esc(place)}</h2>${waterTable(l, place)}${photoHtml(links)}` +
      (offered ? `<p>Offered to ${offered} verified compan${offered > 1 ? "ies" : "y"} in ${esc(t.city)}. If nobody accepts in ${ESCALATE_MIN} minutes you'll get an alert.</p>`
        : `<p><b>Nobody owns or has claimed ${t ? esc(t.city) : "this area"} yet.</b> Call the customer, or one of the companies below.</p>` + (t ? await topWater(t.slug) : "") + (teased.length ? "<p><b>Claim-or-buy email sent to:</b> " + teased.map(esc).join(", ") + "</p>" : ""))), l.email || undefined);
  if (LEADS !== PARTNERS && !offered) await mail(PARTNERS, `Unsold water lead: ${place}`, box(`<p>A customer in ${esc(place)} needs help and nobody owns or has claimed it. Sales opportunity.</p>` + (t ? await topWater(t.slug) : "")));
  return label + (offered ? ` (${offered})` : "");
}

// ===== Recruiter agent (mold and water split the daily cap) =====
// Runs weekday mornings (pg_cron, Script 54). Covers mold_contacts and water_contacts (Script 56). Follows up with listed companies that got a teaser (or an intro) and
// haven't claimed: a follow-up 3 days later and a last note 6 days after that, then it stops. Each note is written by
// Claude around the company's city and how many requests came from there. Stops for anyone who claims or unsubscribes.
// RECRUIT_DAILY_MAX (default 40) caps emails per day. RECRUIT_INTRO = "on" also sends a first intro email to listed
// companies that never got a teaser (off by default). Every email is logged in recruit_touches; partners@ gets a digest.
const RECRUIT_MAX = Number(Deno.env.get("RECRUIT_DAILY_MAX") || "40");
const RECRUIT_INTRO = (Deno.env.get("RECRUIT_INTRO") || "").toLowerCase() === "on";

async function writeNote(kind: string, x: any): Promise<{ subject: string; body: string }> {
  const W = x.svc === "water";
  const ask = W ? "water damage help" : "mold inspections", reqs = W ? "water damage leads" : "mold inspection requests";
  const dir = W ? "Water Damage Directory" : "Mold Inspector Directory", who = W ? "customer" : "homeowner";
  const fallback = {
    intro: { subject: `${W ? "Property owners" : "Homeowners"} in ${x.city} are asking for ${ask}`, body: `Hi ${x.company} team,\n\n${W ? "Property owners" : "Homeowners"} in ${x.city} use FixAFlood to ask for ${ask}, and ${x.company} is already listed in our ${dir} for ${x.city}. The listing just isn't claimed yet.\n\nClaiming it is free. Once it's verified, new ${reqs} in ${x.city} are offered to you, and the first company to accept gets the ${who}'s name and phone number.${x.exclusive ? `\n\nIf you'd rather get every one in ${x.city} yourself, you can own the city for $${x.price} a month.` : ""}` },
    followup: { subject: `Following up: ${reqs} in ${x.city}`, body: `Hi ${x.company} team,\n\nQuick follow-up on the ${x.city} ${W ? "water damage lead" : "mold inspection request"} we sent you${x.requests > 1 ? " (" + x.requests + " from " + x.city + " so far)" : ""}. Your listing on FixAFlood still isn't claimed, so we can't send them your way yet.\n\nClaiming takes about two minutes and is free. Verified companies get the next ones offered to them first.` },
    final: { subject: `Last note about your ${x.city} listing`, body: `Hi ${x.company} team,\n\nThis is my last note about your FixAFlood listing in ${x.city}. If ${reqs} from ${x.city} would be useful, claim the free listing below and we'll start offering them to you. If not, no problem, we won't email you about it again.` },
  }[kind]!;
  if (!ANTHROPIC) return fallback;
  try {
    const goal = kind === "intro" ? "a first, friendly introduction" : kind === "followup" ? "a short follow-up to the request email we sent a few days ago" : "a polite last note, saying we won't follow up again";
    const prompt = `Write ${goal} from FixAFlood to a ${W ? "water damage restoration company" : "mold inspection company"}, to get them to claim their free listing in the FixAFlood ${dir}.\n\nFacts you may use (use only these, invent nothing):\n- Company: ${x.company}\n- City: ${x.city}, ${x.state}\n- Their listing rank on the ${x.city} page: #${x.rank}\n- ${W ? "Water damage leads from " + x.city + " property owners" : "Mold inspection requests from " + x.city + " homeowners"} in the last 60 days: ${x.requests}\n- Claiming is free. Verified companies get new ${reqs} in their city offered to them; the first to accept gets the ${who}'s name and phone${W ? " and photos" : ""}.\n- Optional upgrade: own the city for $${x.price}/month and get every one there.\n${x.exclusive ? "- Nobody owns " + x.city + " yet." : "- Someone already owns " + x.city + ", so do NOT mention owning the city."}\n\nRules: 60 to 110 words, plain and direct like a real person, no hype, no exclamation marks, no fake urgency, no "Re:" in the subject, don't claim we've talked before. Start the body with "Hi ${x.company} team,". Don't add a signature, link or unsubscribe line (they are added after). Give the subject and body with the email tool.`;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: AI_MODEL, max_tokens: 1000, messages: [{ role: "user", content: prompt }],
        tools: [{ name: "email", description: "The email to send", input_schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] } }],
        tool_choice: { type: "tool", name: "email" },
      }),
    });
    if (!r.ok) throw new Error("Claude " + r.status + " " + (await r.text()).slice(0, 200));
    const j = await r.json();
    let m: any = (j.content || []).find((c: any) => c.type === "tool_use")?.input;
    if (!m) {
      const txt = (j.content || []).map((c: any) => c.text || "").join("");
      const a = txt.indexOf("{"), z = txt.lastIndexOf("}");
      if (a < 0 || z < a) throw new Error("no JSON, stop=" + j.stop_reason + " text=" + txt.slice(0, 150));
      m = JSON.parse(txt.slice(a, z + 1));
    }
    if (!m.subject || !m.body || /^re:/i.test(m.subject) || String(m.body).length > 1200) throw new Error("bad note");
    return { subject: String(m.subject).slice(0, 120), body: String(m.body) };
  } catch (e) { console.log("NOTE FALLBACK: " + (e as Error).message); return fallback; }
}

async function recruit(sb: any) {
  if (!ADDRESS) return { ok: false, error: "BUSINESS_ADDRESS missing" };
  const now = new Date().toISOString();
  const { data: claims } = await sb.from("form_submissions").select("listing_id,email").eq("kind", "directory_claim");
  const claimedL = new Set((claims || []).map((r: any) => r.listing_id).filter(Boolean)), claimedE = new Set((claims || []).map((r: any) => String(r.email || "").toLowerCase()).filter(Boolean));
  const seen = new Set<string>(), sent: string[] = [];
  const cache: Record<string, any> = {};
  // mold first (older list), then water damage companies; one shared daily cap
  for (const tbl of ["mold_contacts", "water_contacts"]) {
    const W = tbl === "water_contacts";
    // due follow-ups first, then (optionally) intros, lowest rank first
    const { data: due } = await sb.from(tbl).select("*").not("email", "is", null).is("unsubscribed_at", null).in("recruit_step", [1, 2]).lte("recruit_next_at", now).order("rank").limit(400);
    let pool: any[] = due || [];
    if (RECRUIT_INTRO) {
      const { data: fresh } = await sb.from(tbl).select("*").not("email", "is", null).is("unsubscribed_at", null).eq("recruit_step", 0).order("rank").limit(400);
      pool = pool.concat(fresh || []);
    }
    for (const c of pool) {
      if (sent.length >= RECRUIT_MAX || (!W && sent.length >= Math.ceil(RECRUIT_MAX / 2))) break;
      const em = String(c.email).toLowerCase();
      if (seen.has(em) || !okEmail(em)) continue;
      seen.add(em);
      // stop for anyone who claimed (any listing) or unsubscribed under any listing, in either list
      const { data: sameM } = await sb.from("mold_contacts").select("unsubscribed_at,listing_id").ilike("email", em);
      const { data: sameW } = await sb.from("water_contacts").select("unsubscribed_at,listing_id").ilike("email", em);
      const same = (sameM || []).concat(sameW || []);
      if (claimedL.has(c.listing_id) || claimedE.has(em) || same.some((r: any) => r.unsubscribed_at || claimedL.has(r.listing_id))) {
        await sb.from(tbl).update({ recruit_step: 9, recruit_next_at: null }).ilike("email", em); continue;
      }
      if (!cache[c.territory_slug]) {
        const { data: t } = await sb.from("territories").select("id,city,state,status,pending_until,price_monthly").eq("slug", c.territory_slug).maybeSingle();
        const { count } = t ? await sb.from("leads").select("id", { count: "exact", head: true }).eq("territory_id", t.id).eq("service", W ? "water" : "mold").gte("received_at", new Date(Date.now() - 60 * 864e5).toISOString()) : { count: 0 };
        cache[c.territory_slug] = { t, requests: count || 0 };
      }
      const { t, requests } = cache[c.territory_slug];
      if (!t) continue;
      const step = c.recruit_step || 0, kind = step === 0 ? "intro" : step === 1 ? "followup" : "final";
      const note = await writeNote(kind, { svc: W ? "water" : "mold", company: c.company, city: t.city, state: t.state, rank: c.rank, requests, exclusive: isOpen(t), price: Number(t.price_monthly) || (W ? 199 : 99) });
      const unsub = `${SITE}/mold-inspectors/unsubscribe/?k=${c.token}`;
      const claimUrl = `${SITE}/${W ? "directory" : "mold-inspectors"}/claim/?l=${encodeURIComponent(c.listing_id)}`;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#14213d;max-width:560px">` +
        esc(note.body).split(/\n{2,}/).map((para) => `<p>${para.replace(/\n/g, "<br>")}</p>`).join("") +
        `<p><a href="${claimUrl}">Claim your free ${esc(t.city)} listing</a></p><p>FixAFlood Partners<br><a href="mailto:${PARTNERS}">${PARTNERS}</a></p>` +
        `<p style="font-size:12px;color:#8a93a6;margin-top:26px">You're getting this because ${esc(c.company)} is listed on fixaflood.com for ${esc(t.city)}, ${esc(t.state)}. <a href="${unsub}" style="color:#8a93a6">Unsubscribe</a><br>FixAFlood, ${esc(ADDRESS)}</p></div>`;
      await mail(em, note.subject, html, PARTNERS, { "List-Unsubscribe": `<${unsub}>` });
      const next = step === 0 ? 3 : step === 1 ? 6 : 0;
      await sb.from(tbl).update({ recruit_step: step + 1, recruit_last_at: new Date().toISOString(), recruit_next_at: next ? new Date(Date.now() + next * 864e5).toISOString() : null }).ilike("email", em);
      await sb.from("recruit_touches").insert({ listing_id: c.listing_id, email: em, company: c.company, step: step + 1, kind: (W ? "water " : "") + kind, subject: note.subject });
      sent.push(`${c.company} (${t.city}) - ${W ? "water " : "mold "}${kind}`);
    }
  }
  // digest: what went out, and who claimed this week
  const { data: newClaims } = await sb.from("form_submissions").select("company,city,state,status,territory_slug").eq("kind", "directory_claim").gte("received_at", new Date(Date.now() - 7 * 864e5).toISOString());
  if (sent.length || (newClaims || []).length)
    await mail(PARTNERS, `Recruiter: ${sent.length} email${sent.length === 1 ? "" : "s"} today, ${(newClaims || []).length} claim${(newClaims || []).length === 1 ? "" : "s"} this week`,
      box(`<h2 style="margin:0 0 10px">Recruiter report</h2>` + (sent.length ? `<p><b>Sent today:</b></p><ul>${sent.map((x) => "<li>" + esc(x) + "</li>").join("")}</ul>` : "<p>No follow-ups were due today.</p>") +
        ((newClaims || []).length ? `<p><b>Claims in the last 7 days:</b></p><ul>${(newClaims || []).map((x: any) => `<li>${esc(x.company)} (${esc(x.city || "")}${x.state ? ", " + esc(x.state) : ""}) - ${String(x.territory_slug || "").startsWith("mold-") ? "mold" : "water"} - ${esc(x.status)}</li>`).join("")}</ul>` : "") +
        `<p style="font-size:12px;color:#6b7385">Daily cap ${RECRUIT_MAX}, shared by mold and water. Intro emails to companies that never got a request are ${RECRUIT_INTRO ? "ON" : "OFF (set RECRUIT_INTRO to on to start them)"}.</p>`));
  return { ok: true, sent: sent.length };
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
      const o = evt.data?.object;
      if (evt.type === "checkout.session.completed" && o?.id && o.metadata?.territory) await confirm(o.id);
      if (evt.type === "checkout.session.completed" && o?.id && o.metadata?.portal_plan) await portalConfirm(o.id);
      if (evt.type === "checkout.session.completed" && o?.id && o.metadata?.diy_order && o.payment_status === "paid") await diyPaid(db(), o);
      if (evt.type === "account.updated" && o?.id) {
        const ready = !!(o.capabilities?.transfers === "active" && (o.payouts_enabled || o.details_submitted));
        const sbw = db(); const { data: co } = await sbw.from("companies").select("id,stripe_ready").eq("stripe_account_id", o.id).maybeSingle();
        if (co && co.stripe_ready !== ready) await sbw.from("companies").update({ stripe_ready: ready }).eq("id", co.id);
        if (co && ready) await linkOrphanOrders(sbw, co.id);
        if (co && ready) { const { data: waiting } = await sbw.from("diy_orders").select("id").eq("accepted_company_id", co.id).eq("payout_status", "pending_connect").not("paid_at", "is", null); for (const w of waiting || []) await diyPayout(sbw, w.id); }
      }
      if (evt.type === "customer.subscription.deleted" && o?.id) await subscriptionEnded(o.id);
      return out({ received: true });
    }
    let b: any = {}; try { b = JSON.parse(raw || "{}"); } catch { return out({ error: "Bad request" }, 400); }
    const sb = db();

    if (b.action === "status") {
      const svc = b.service === "water" ? "water" : "mold";
      const { data: ts } = await sb.from("territories").select("slug,status,pending_until,company_name,contact_phone,website,listing_id").eq("service", svc).neq("status", "available");
      const taken: string[] = [], sold: string[] = [], pending: string[] = [], house: string[] = [], partners: Record<string, unknown> = {};
      (ts || []).forEach((t: any) => {
        if (isOpen(t)) return;
        taken.push(t.slug);
        (t.status === "house" ? house : t.status === "pending" ? pending : sold).push(t.slug);
        if ((t.status === "sold" || t.status === "house") && t.company_name) partners[t.slug] = { company: t.company_name, phone: t.contact_phone || "", website: t.website || "", listing: t.listing_id || "" };
      });
      const { data: v } = await sb.from("form_submissions").select("listing_id").eq("kind", "directory_claim").eq("status", "Verified").like("listing_id", svc === "mold" ? "mold-%" : "%").not("listing_id", "is", null);
      return out({ taken, sold, pending, house, partners, verified: (v || []).map((r: any) => r.listing_id) });
    }

    if (b.action === "claim") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const email = clip(b.email, 200), company = clip(b.company, 200), name = clip(b.name, 120);
      if (!company || !name || !okEmail(email)) return out({ error: "Please fill in your company, name and a valid email." }, 400);
      const code = "FAF-" + Date.now().toString(36).toUpperCase();
      if (!b.city && b.territory_id) { const { data: tt } = await sb.from("territories").select("city,state").eq("slug", clip(b.territory_id, 80)).maybeSingle(); if (tt) { b.city = tt.city; b.st = tt.state; } }
      const data: Record<string, string> = { service: clip(b.service, 20) || "water", title: clip(b.title, 120), certification: clip(b.iicrc, 120), license_number: clip(b.license_number, 120), notes: clip(b.notes, 2000), page: clip(b.page_url, 500) };
      for (const k of ["program", "business_phone", "insurance", "years", "badge_page", "utm_source", "utm_campaign", "landing_page", "referrer"]) if (b[k]) data[k] = clip(b[k], 500);
      const { data: row, error } = await sb.from("form_submissions").insert({ code, kind: "directory_claim", status: "New", company, name, email, phone: clip(b.phone, 40), website: clip(b.website, 300),
        city: clip(b.city, 80), state: clip(b.st, 4), territory_slug: clip(b.territory_id, 80) || null, listing_id: b.listing_id && b.listing_id !== "new" ? clip(b.listing_id, 160) : null, data }).select("id").single();
      if (error) throw new Error(error.message);
      later(checkClaim(row.id));
      await mail(PARTNERS, (data.service === "mold" ? "Mold inspector claim: " : data.program ? "Verified badge application: " : "Directory claim: ") + company + (b.city ? " (" + clip(b.city, 80) + ")" : ""),
        box(`<h2 style="margin:0 0 10px">New ${data.service === "mold" ? "mold inspector" : "directory"} claim</h2>` + table({ Company: company, Name: name, Title: data.title, Email: email, Phone: b.phone, Website: b.website, City: b.city ? b.city + ", " + b.st : "", Listing: b.listing_id, Certification: data.certification, License: data.license_number, Notes: data.notes, Claim: code }) +
          `<p>The claim checker is looking them up now; its report with Verify / Reject buttons follows in a minute or two.</p>`), email);
      return out({ ok: true, id: code });
    }

    if (b.action === "checkout") {
      const r = await makeCheckout(sb, clip(b.t, 80), clip(b.l, 160));
      return out(r, r.error ? (r.code || 400) : 200);
    }

    if (b.action === "territory") {
      // Territory application (contractor wants a city)
      if (clip(b.company_website)) return out({ ok: true });
      const email = clip(b.email, 200), company = clip(b.company, 200);
      if (!company || !okEmail(email)) return out({ error: "Please fill in your company and a valid email." }, 400);
      const code = "FAF-" + Date.now().toString(36).toUpperCase(), terr = [].concat(b.territories || []).map((x: unknown) => clip(x, 80)).join(", ");
      const data: Record<string, string> = {};
      for (const k of ["company", "name", "title", "email", "phone", "website", "license_number", "years", "iicrc", "dispatch247", "notes", "utm_source", "utm_campaign", "page_url", "landing_page"]) if (b[k]) data[k] = clip(b[k], 2000);
      data.territories = terr;
      const { error } = await sb.from("form_submissions").insert({ code, kind: "territory_application", status: "New", company, name: clip(b.name, 120), email, phone: clip(b.phone, 40), website: clip(b.website, 300), territory_slug: terr || null, data });
      if (error) throw new Error(error.message);
      await mail(PARTNERS, "Territory application: " + company + " -> " + terr, box(`<h2 style="margin:0 0 10px">Territory application</h2>` + table({ ...data, Application: code }) + `<p>It's in the <a href="${SITE}/admin/">admin dashboard</a> Inbox.</p>`), email);
      return out({ ok: true, id: code });
    }

    if (b.action === "listing") {
      // A business adds its own listing; "exclusive" goes straight to checkout for its city, "waitlist" just joins the list
      if (clip(b.company_website)) return out({ ok: true });
      const email = clip(b.email, 200), company = clip(b.company, 200);
      if (!company || !okEmail(email)) return out({ error: "Please fill in your company and a valid email." }, 400);
      let slug = "";
      try { slug = await ensureTerritory(sb, b.city, b.st); } catch (e) { return out({ error: (e as Error).message }, 400); }
      const code = "FAF-" + Date.now().toString(36).toUpperCase(), plan = b.plan === "waitlist" ? "waitlist" : "exclusive";
      const data: Record<string, string> = { plan };
      for (const k of ["company", "business_phone", "website", "street", "city", "st", "zip", "description", "iicrc", "license_number", "name", "email", "phone", "page_url", "utm_source", "utm_campaign"]) if (b[k]) data[k] = clip(b[k], 2000);
      data.services = [].concat(b.services || []).map((x: unknown) => clip(x, 80)).join(", ");
      const { error } = await sb.from("form_submissions").insert({ code, kind: "listing", status: plan === "waitlist" ? "Waitlist" : "Awaiting payment", company, name: clip(b.name, 120), email, phone: clip(b.phone, 40) || clip(b.business_phone, 40), website: clip(b.website, 300), city: clip(b.city, 80), state: clip(b.st, 4).toUpperCase(), territory_slug: slug, data });
      if (error) throw new Error(error.message);
      await mail(PARTNERS, (plan === "waitlist" ? "Waitlist: " : "New listing (sent to checkout): ") + company + " | " + clip(b.city, 80) + ", " + clip(b.st, 4).toUpperCase(),
        box(`<h2 style="margin:0 0 10px">${plan === "waitlist" ? "Waitlist sign-up" : "New listing, sent to checkout"}</h2>` + table({ ...data, Territory: slug, Submission: code }) +
          `<p>Once they pay, it changes to Paid in the <a href="${SITE}/admin/">admin dashboard</a> Inbox. Verify them, then approve the listing.</p>`), email);
      if (plan === "waitlist") return out({ ok: true, id: code });
      const r = await makeCheckout(sb, slug, "");
      return out({ ok: true, id: code, ...r });
    }

    if (b.action === "mold_request") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const slug = clip(b.t, 80), first = clip(b.first_name, 80), last = clip(b.last_name, 80), phone = clip(b.phone, 40), email = clip(b.email, 200);
      const zip = clip(b.zip, 10), what = clip(b.description, 2000), kind = clip(b.property, 40) || "Home";
      if (!first || phone.replace(/\D/g, "").length < 10) return out({ error: "Please add your name and a phone number." }, 400);
      if (email && !okEmail(email)) return out({ error: "Please check your email address." }, 400);
      const { data: t } = await sb.from("territories").select("*").eq("slug", slug).eq("service", "mold").maybeSingle();
      if (!t) return out({ error: "Please pick your city again." }, 400);
      const place = t.city + ", " + t.state;
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null;
      const code = "MOLD-" + Date.now().toString(36).toUpperCase();
      const { data: lead, error } = await sb.from("leads").insert({
        lead_code: code, service: "mold", source: "mold-directory", damage_type: "Mold inspection", territory_id: t.id,
        routed_to: "Screening", first_name: first, last_name: last, phone, email: email || null, zip, address: clip(b.address, 200) || null,
        description: (kind ? kind + ". " : "") + what, page: clip(b.page_url, 500), client_ip: ip,
        consent: "Agreed to be contacted by a mold inspection company serving " + place,
      }).select("*").single();
      if (error) throw new Error(error.message);

      // Screener agent: rules first, then Claude reads the request. Suspicious requests are held for a person to review.
      const sc = await screen(sb, { first, last, phone, email, zip, what, kind, place, ip, ms: Number(b.ms) || 0, leadId: lead.id });
      await sb.from("leads").update({ screen_verdict: sc.verdict, screen_reason: sc.reason, screen_score: sc.score, screened_by: sc.by }).eq("id", lead.id);
      if (sc.verdict === "hold") {
        await sb.from("leads").update({ routed_to: "Held for review" }).eq("id", lead.id);
        const rv = (a: string, label: string, bg: string) => `<a href="${SITE}/mold-inspectors/review/?k=${lead.review_token}&a=${a}" style="background:${bg};color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:700;display:inline-block;margin-right:8px">${label}</a>`;
        await mail(PARTNERS, "HELD for review: mold request " + place, box(`<h2 style="margin:0 0 10px">Mold request held for review: ${esc(place)}</h2>` +
          `<p><b>Why:</b> ${esc(sc.reason)} (score ${sc.score}/100, checked by ${esc(sc.by)})</p>` + leadTable(lead, place) +
          `<p style="margin:22px 0">${rv("release", "Looks real: send it out", "#15803d")}${rv("spam", "Spam: drop it", "#b42318")}</p>`));
        return out({ ok: true, id: code });
      }
      await routeMold(sb, lead, t);
      return out({ ok: true, id: code });
    }

    if (b.action === "water_lead") {
      // The website's water damage assistant (assets/app.js). Replaces the old Apps Script lead catcher.
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const c = b.contact || {};
      const first = clip(c.firstName, 80), last = clip(c.lastName, 80), phone = clip(c.phone, 40), email = clip(c.email, 200), zip = clip(b.zip, 10).replace(/[^0-9]/g, "").slice(0, 5);
      if (phone.replace(/\D/g, "").length < 10) return out({ error: "Please add a phone number." }, 400);
      const answers = Object.entries(b.answers || {}).map(([k, v]) => k + ": " + v).join("\n").slice(0, 3000);
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null;
      const code = "FAF-" + Date.now().toString(36).toUpperCase();
      const { data: lead, error } = await sb.from("leads").insert({
        lead_code: code, service: "water", source: "website", damage_type: clip(b.damageType, 60) || null, routed_to: "Screening",
        first_name: first || null, last_name: last || null, phone, email: email && okEmail(email) ? email : null, address: clip(c.address, 200) || null, zip: zip || null,
        answers: (b.quick ? "Quick request: contact info first, details may follow.\n" : "") + (answers || "") || null, description: clip(b.description, 3000) || null, page: clip(b.page, 500) || null, client_ip: ip,
        consent: c.consent ? "YES " + clip(c.consentAt, 40) : "NO",
      }).select("*").single();
      if (error) throw new Error(error.message);
      await savePhotos(sb, lead.id, null, [].concat(b.photos || [], b.frames || []));
      const sc = await screen(sb, { first, last, phone, email, zip, what: (b.damageType || "") + ". " + (b.description || "") + " " + answers, kind: "Water damage", place: "ZIP " + zip, ip, ms: Number(b.ms) || 0, leadId: lead.id });
      await sb.from("leads").update({ screen_verdict: sc.verdict, screen_reason: sc.reason, screen_score: sc.score, screened_by: sc.by }).eq("id", lead.id);
      if (sc.verdict === "hold") {
        await sb.from("leads").update({ routed_to: "Held for review" }).eq("id", lead.id);
        const rv = (a: string, label: string, bg: string) => `<a href="${SITE}/mold-inspectors/review/?k=${lead.review_token}&a=${a}" style="background:${bg};color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:700;display:inline-block;margin-right:8px">${label}</a>`;
        await mail(PARTNERS, "HELD for review: water lead ZIP " + zip, box(`<h2 style="margin:0 0 10px">Water damage lead held for review</h2>` +
          `<p><b>Why:</b> ${esc(sc.reason)} (score ${sc.score}/100, checked by ${esc(sc.by)})</p>` + waterTable(lead, "ZIP " + zip) + photoHtml(await photoLinks(sb, lead.id)) +
          `<p style="margin:22px 0">${rv("release", "Looks real: send it out", "#15803d")}${rv("spam", "Spam: drop it", "#b42318")}</p>`));
        return out({ ok: true, leadId: code, token: lead.update_token });
      }
      await routeWater(sb, lead);
      return out({ ok: true, leadId: code, token: lead.update_token });
    }

    if (b.action === "water_lead_more") {
      // More details for a lead saved contact-first (website assistant or chat). Needs the token from water_lead, within 6 hours.
      const { data: l } = await sb.from("leads").select("*").eq("lead_code", clip(b.leadId, 40)).maybeSingle();
      if (!l || !b.token || String(l.update_token) !== String(b.token) || Date.now() - new Date(l.received_at).getTime() > 6 * 36e5) return out({ error: "Not found" }, 404);
      const more = Object.entries(b.answers || {}).map(([k, v]) => k + ": " + v).join("\n").slice(0, 3000);
      const patch: any = {};
      if (more) patch.answers = String(l.answers || "").replace("Quick request: contact info first, details may follow.\n", "").concat((l.answers ? "\n" : "") + more).slice(0, 6000);
      const d = clip(b.description, 3000);
      if (d) patch.description = (l.description ? l.description + "\n\n" : "") + d;
      if (clip(b.damageType, 60) && !l.damage_type) patch.damage_type = clip(b.damageType, 60);
      if (Object.keys(patch).length) await sb.from("leads").update(patch).eq("id", l.id);
      if ((b.photos || []).length || (b.frames || []).length) await savePhotos(sb, l.id, null, [].concat(b.photos || [], b.frames || []));
      return out({ ok: true, leadId: l.lead_code });
    }

    if (b.action === "claim_review") {
      // Verify / Needs info / Reject buttons in the claim check email
      const token = clip(b.k, 100), a = ["verify", "needs_info", "reject"].includes(b.a) ? b.a : "verify";
      const { data: f } = await sb.from("form_submissions").select("*").eq("review_token", token).maybeSingle();
      if (!f) return out({ error: "This link isn't valid." }, 404);
      const status = a === "verify" ? "Verified" : a === "reject" ? "Rejected" : "Needs info";
      if (f.status === status) return out({ ok: true, already: true, result: f.company + " is already " + status + "." });
      await sb.from("form_submissions").update({ status }).eq("id", f.id);
      const mold = (f.data || {}).service === "mold" || String(f.territory_slug || "").startsWith("mold-");
      if (a === "verify" && f.email && okEmail(f.email))
        await mail(f.email, "Your FixAFlood listing is Verified: " + f.company, box(`<h2 style="margin:0 0 10px">You're Verified, ${esc(String(f.name || "").split(" ")[0] || "")}</h2><p>${esc(f.company)} now shows as <b>Verified</b> in the FixAFlood ${mold ? "Mold Inspector Directory" : "directory"}${f.city ? " for " + esc(f.city) : ""}.</p><p>When a ${mold ? "homeowner in your city asks for a mold inspection" : "customer near you needs water damage help"} and nobody owns your city yet, the request is offered to verified companies like you. The first to accept gets it.</p><p>Want every request in your city to come only to you? Reply to this email and we'll walk you through owning it.</p>`), PARTNERS);
      return out({ ok: true, result: f.company + (a === "verify" ? " is now Verified." + (f.email ? " We emailed them." : "") : a === "reject" ? " was rejected. Nobody was emailed." : " is marked Needs info. Reply to their email to ask for what's missing.") });
    }

    if (b.action === "review") {
      // A person decides on a held request from the email buttons
      const token = clip(b.k, 100), a = b.a === "spam" ? "spam" : "release";
      const { data: l } = await sb.from("leads").select("*").eq("review_token", token).maybeSingle();
      if (!l) return out({ error: "This link isn't valid." }, 404);
      if (l.routed_to !== "Held for review") return out({ ok: true, already: true, result: l.routed_to });
      if (a === "spam") {
        await sb.from("leads").update({ routed_to: "Spam (dropped)", stage: "lost", screen_verdict: "spam" }).eq("id", l.id);
        return out({ ok: true, result: "Dropped as spam. Nobody was contacted." });
      }
      await sb.from("leads").update({ screen_verdict: "released" }).eq("id", l.id);
      let r = "";
      if (l.service === "mold") { const { data: t } = await sb.from("territories").select("*").eq("id", l.territory_id).single(); r = await routeMold(sb, l, t); }
      else r = await routeWater(sb, l);
      return out({ ok: true, result: "Sent out: " + r });
    }

    if (b.action === "recruit_preview") {
      // Writes one sample note without sending anything (cron secret required)
      const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
      if (!sec || req.headers.get("x-cron-secret") !== sec.value) return out({ error: "Not allowed" }, 403);
      const W = b.svc === "water";
      return out(await writeNote(b.kind || "intro", { svc: W ? "water" : "mold", company: clip(b.company, 120) || "Sample Co", city: clip(b.city, 60) || "San Francisco", state: clip(b.state, 4) || "CA", rank: 1, requests: 0, exclusive: !!b.exclusive, price: W ? 199 : 99 }));
    }

    if (b.action === "call_notice") {
      // From the answer function: the phone line just rang an unclaimed water listing. Tell that company
      // (once a week at most) with a link to its listing and a claim link: by email now, and by text as
      // soon as Twilio approves toll-free texting (checked automatically, see tollfreeApproved). Cron secret required.
      const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
      if (!sec || req.headers.get("x-cron-secret") !== sec.value) return out({ error: "Not allowed" }, 403);
      const lid = clip(b.listing_id, 200), answered = b.status === "completed";
      const { data: c } = await sb.from("water_contacts").select("*").eq("listing_id", lid).maybeSingle();
      if (!c || c.unsubscribed_at) return out({ sent: false, why: "no listing or unsubscribed" });
      if (c.call_notice_at && Date.now() - new Date(c.call_notice_at).getTime() < 7 * 864e5) return out({ sent: false, why: "sent this week" });
      const em = okEmail(String(c.email || "")) ? String(c.email).toLowerCase() : "";
      if (em) {
        const { data: sameW } = await sb.from("water_contacts").select("unsubscribed_at").ilike("email", em);
        const { data: sameM } = await sb.from("mold_contacts").select("unsubscribed_at").ilike("email", em);
        if ((sameW || []).concat(sameM || []).some((r: any) => r.unsubscribed_at)) return out({ sent: false, why: "unsubscribed" });
      }
      const { data: cl } = await sb.from("form_submissions").select("id").eq("kind", "directory_claim").eq("listing_id", lid).limit(1);
      if (cl && cl.length) return out({ sent: false, why: "claimed" });
      const { data: t } = await sb.from("territories").select("city,state,status,price_monthly").eq("slug", c.territory_slug).maybeSingle();
      if (!t) return out({ sent: false, why: "no territory" });
      const stName = (STATE_NAMES[t.state] || t.state).toLowerCase().replace(/[^a-z]+/g, "-");
      const coSlug = lid.split("--").slice(1).join("--"), citySlug = String(c.territory_slug).split("-").slice(1).join("-");
      const listingUrl = `${SITE}/directory/${stName}/${citySlug}/${coSlug}/`;
      const claimUrl = `${SITE}/directory/claim/?l=${encodeURIComponent(lid)}`;
      const unsub = `${SITE}/mold-inspectors/unsubscribe/?k=${c.token}`;
      let emailed = false, texted = false;
      if (em) {
        const subject = answered ? `You just took a FixAFlood call in ${t.city}` : `You missed a FixAFlood call in ${t.city}`;
        const html = box(`<h2 style="margin:0 0 10px">${answered ? "You just took a customer call from FixAFlood" : "You missed a customer call from FixAFlood"}</h2>` +
          `<p>Hi ${esc(c.company)} team,</p>` +
          `<p>A property owner${b.zip ? " in ZIP " + esc(clip(b.zip, 5)) : ""} called the FixAFlood water damage line, and we ${answered ? "connected them to you" : "rang your line, but it wasn't answered, so the call went to the next company"}. Calls come to you because ${esc(c.company)} is listed on FixAFlood for ${esc(t.city)}, ${esc(t.state)}.</p>` +
          `<p><b>Your listing hasn't been claimed yet.</b> Claiming is free. Once it's verified you can update your info, get the right number on the listing, and get new ${esc(t.city)} water damage requests offered to you as they come in.</p>` +
          `<p style="margin:20px 0"><a href="${claimUrl}" style="background:#1f6feb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Claim your free listing</a></p>` +
          `<p><a href="${listingUrl}">See your listing on FixAFlood</a></p>` +
          `<p>FixAFlood Partners<br><a href="mailto:${PARTNERS}">${PARTNERS}</a></p>` +
          `<hr style="border:0;border-top:1px solid #e3e9f0;margin:22px 0 12px"><p style="font-size:12px;color:#8a93a6">You're getting this because ${esc(c.company)} is listed on fixaflood.com for ${esc(t.city)}, ${esc(t.state)} and our phone line rang your number. <a href="${unsub}" style="color:#8a93a6">Unsubscribe</a> and we won't email you again.<br>FixAFlood, ${esc(ADDRESS)}</p>`);
        await mail(em, subject, html, PARTNERS, { "List-Unsubscribe": `<${unsub}>` });
        emailed = true;
      }
      if (c.phone && digits(c.phone).length === 10 && (await tollfreeApproved())) {
        texted = await sms(c.phone, `FixAFlood: ${answered ? "we just connected" : "you missed"} a water damage customer call${b.zip ? " from ZIP " + clip(b.zip, 5) : ""} for ${c.company}. Your free ${t.city} listing isn't claimed yet. Claim it to get new requests: ${claimUrl} Reply STOP to opt out.`);
      }
      if (emailed || texted) await sb.from("water_contacts").update({ call_notice_at: new Date().toISOString(), call_notices_sent: (c.call_notices_sent || 0) + 1 }).eq("listing_id", lid);
      return out({ sent: emailed || texted, emailed, texted });
    }

    if (b.action === "recruit") {
      // Recruiter agent, weekday mornings from pg_cron (Script 54)
      const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
      if (!sec || req.headers.get("x-cron-secret") !== sec.value) return out({ error: "Not allowed" }, 403);
      return out(await recruit(sb));
    }

    if (b.action === "sweep") {
      // Dispatch agent, run every 5 minutes by pg_cron (see Script 51). Needs the cron secret stored in app_secrets.
      const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
      if (!sec || req.headers.get("x-cron-secret") !== sec.value) return out({ error: "Not allowed" }, 403);
      return out(await sweep(sb));
    }

    if (b.action === "diy_config") return out(await diyConfig(sb));
    if (b.action === "diy_order") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const cfg = await diyConfig(sb);
      let q: any; try { q = diyPrice(cfg, { package: clip(b.package, 2), days: b.days, air_movers: b.air_movers, dehus: b.dehus, air_scrubbers: b.air_scrubbers, setup: !!b.setup, moisture_check: !!b.moisture_check }); }
      catch (e) { return out({ error: (e as Error).message }, 400); }
      const first = clip(b.first_name, 60), last = clip(b.last_name, 60), phone = clip(b.phone, 40), email = clip(b.email, 200).toLowerCase();
      const zip = clip(b.zip, 10), address = clip(b.address, 200), start = clip(b.start, 80), notes = clip(b.notes, 1500);
      if (!first || digits(phone).length !== 10 || !okEmail(email) || !/^\d{5}$/.test(zip) || !address) return out({ error: "Please fill in your name, phone, email, delivery address and 5-digit ZIP." }, 400);
      const code = "DIY-" + Date.now().toString(36).toUpperCase();
      const { data: zm } = await sb.from("zip3_territory").select("territory_slug").eq("zip3", zip.slice(0, 3)).maybeSingle();
      const { data: t } = zm ? await sb.from("territories").select("id,slug").eq("slug", zm.territory_slug).maybeSingle() : { data: null };
      const equip = diyEquip(q);
      const { data: lead, error } = await sb.from("leads").insert({ lead_code: code, source: "diy", damage_type: "DIY drying rental", territory_id: t?.id || null, routed_to: "DIY: awaiting payment",
        first_name: first, last_name: last || null, phone, email, zip, address,
        description: q.pkg.name + ": " + equip + ", " + q.days + " days" + (start ? ". Delivery: " + start : "") + (notes ? ". " + notes : "") + ". Order total " + usd(q.total) + ".",
        page: clip(b.page_url, 500) }).select("*").single();
      if (error || !lead) return out({ error: "Couldn't save your order. Please call 1-855-696-2331." }, 500);
      const { data: order } = await sb.from("diy_orders").insert({ code, lead_id: lead.id, package: q.pkg.code, days: q.days, air_movers: q.am, dehus: q.de, air_scrubbers: q.sc, setup: !!b.setup, moisture_check: !!b.moisture_check,
        lines: q.lines, customer_total: q.total, provider_payout: q.payout, platform_fee: q.fee, zip, territory_slug: t?.slug || null, status: "awaiting_payment" }).select("*").single();
      if (!order) return out({ error: "Couldn't save your order. Please call 1-855-696-2331." }, 500);
      // pay by card first; offers go out once Stripe confirms the payment (webhook). No Stripe key: send offers now.
      if (STRIPE) {
        try {
          const ss = await stripe("POST", "checkout/sessions", {
            "mode": "payment", "customer_email": email, "customer_creation": "always",
            "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd",
            "line_items[0][price_data][unit_amount]": String(Math.round(q.total * 100)),
            "line_items[0][price_data][product_data][name]": "DIY drying equipment rental: " + q.pkg.name,
            "line_items[0][price_data][product_data][description]": equip + ", " + q.days + " days, delivery and pickup" + (b.setup ? ", setup" : "") + (b.moisture_check ? ", moisture check" : ""),
            "payment_intent_data[setup_future_usage]": "off_session", "payment_intent_data[transfer_group]": code,
            "payment_intent_data[description]": "FixAFlood DIY order " + code,
            "metadata[diy_order]": code, "payment_intent_data[metadata][diy_order]": code,
            "success_url": SITE + "/diy/?paid=" + code, "cancel_url": SITE + "/diy/?canceled=" + code,
          });
          await sb.from("diy_orders").update({ checkout_session: ss.id }).eq("id", order.id);
          return out({ ok: true, code, total: q.total, url: ss.url });
        } catch (e) { console.log("DIY checkout failed: " + (e as Error).message); }
      }
      const offered = await diyDispatch(sb, order.id, false);
      return out({ ok: true, code, total: q.total, offered });
    }
    if (b.action === "connect_onboard" || b.action === "connect_status") {
      const pc = await portalCompany(sb, clip(b.access_token, 4000), clip(b.company_id, 60));
      if (!pc) return out({ error: "Please sign in again." }, 401);
      let acct = pc.co.stripe_account_id;
      if (b.action === "connect_status") {
        if (!acct) return out({ ok: true, connected: false, ready: false });
        const a = await stripe("GET", "accounts/" + acct);
        const v1cap = a.capabilities?.transfers || a.capabilities?.stripe_transfers || "";
        let v2status = "", due: string[] = [];
        try {
          const v2 = await stripeV2("GET", "core/accounts/" + acct + "?include=configuration.recipient&include=requirements");
          v2status = v2?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status || "";
          due = (v2?.requirements?.entries || []).filter((r: any) => r?.minimum_deadline?.status === "currently_due" || r?.minimum_deadline?.status === "past_due").map((r: any) => r.description || r.awaiting_action_from || "info");
        } catch (e) { console.log("v2 account read failed: " + (e as Error).message); }
        const ready = v1cap === "active" || v2status === "active" || (!!a.details_submitted && !(a.requirements?.currently_due || []).length && !due.length && v1cap !== "inactive");
        const why = ready ? "" : "Stripe status: transfers " + (v2status || v1cap || "not requested") + (due.length ? "; still needed: " + due.slice(0, 3).join(", ") : (a.requirements?.currently_due || []).length ? "; still needed: " + a.requirements.currently_due.slice(0, 3).join(", ") : "");
        if (ready !== pc.co.stripe_ready) await sb.from("companies").update({ stripe_ready: ready }).eq("id", pc.co.id);
        let sent = 0;
        if (ready) await linkOrphanOrders(sb, pc.co.id);
        if (ready) {
          const { data: waiting } = await sb.from("diy_orders").select("id").eq("accepted_company_id", pc.co.id).in("payout_status", ["pending_connect", "failed"]).not("paid_at", "is", null);
          for (const w of waiting || []) if ((await diyPayout(sb, w.id)) === "paid") sent++;
        }
        const { data: orders } = await sb.from("diy_orders").select("code,customer_total,provider_payout,payout_status,payout_error,accepted_at").eq("accepted_company_id", pc.co.id).order("accepted_at", { ascending: false }).limit(20);
        return out({ ok: true, connected: true, ready, why, sent, orders: orders || [] });
      }
      if (!pc.owner) return out({ error: "Only a company owner or admin can set up payouts. Ask your company owner to do this." }, 403);
      if (!acct) {
        const a = await stripeV2("POST", "core/accounts", {
          display_name: pc.co.name || "FixAFlood provider", contact_email: pc.email, identity: { country: "US" }, dashboard: "express",
          defaults: { responsibilities: { fees_collector: "application", losses_collector: "application" } },
          configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
          metadata: { company_id: pc.co.id } });
        acct = a.id; await sb.from("companies").update({ stripe_account_id: acct }).eq("id", pc.co.id);
      }
      let url = "";
      try {
        const link = await stripeV2("POST", "core/account_links", { account: acct, use_case: { type: "account_onboarding",
          account_onboarding: { configurations: ["recipient"], refresh_url: SITE + "/portal/?payouts=retry", return_url: SITE + "/portal/?payouts=done" } } });
        url = link.url;
      } catch (e) {
        console.log("v2 account link failed, trying v1: " + (e as Error).message);
        const link = await stripe("POST", "account_links", { account: acct, type: "account_onboarding", refresh_url: SITE + "/portal/?payouts=retry", return_url: SITE + "/portal/?payouts=done" });
        url = link.url;
      }
      return out({ ok: true, url });
    }
    if (b.action === "diy_accept") {
      const token = clip(b.k, 100);
      const { data: o } = await sb.from("lead_offers").select("*").eq("token", token).eq("kind", "diy").maybeSingle();
      if (!o) return out({ error: "This link isn't valid." }, 404);
      const { data: order } = await sb.from("diy_orders").select("*").eq("lead_id", o.lead_id).maybeSingle();
      const summary = order ? { total: order.customer_total, payout: order.provider_payout, fee: order.platform_fee, lines: order.lines, days: order.days } : null;
      const leadOut = async () => { const { data: l } = await sb.from("leads").select("*").eq("id", o.lead_id).single(); return { name: (l.first_name + " " + (l.last_name || "")).trim(), phone: l.phone, email: l.email, address: l.address, zip: l.zip, description: l.description }; };
      if (o.outcome === "won") return out({ ok: true, won: true, lead: await leadOut(), order: summary, portal: !!o.company_id });
      if (b.peek) return out({ ok: true, open: !o.outcome, order: summary, company: o.company });
      const { data: wonBy } = await sb.from("lead_offers").select("id").eq("lead_id", o.lead_id).eq("outcome", "won").limit(1);
      if (wonBy && wonBy.length) { await sb.from("lead_offers").update({ accepted_at: new Date().toISOString(), outcome: "late" }).eq("id", o.id); return out({ ok: true, won: false }); }
      const { data: upd } = await sb.from("lead_offers").update({ accepted_at: new Date().toISOString(), outcome: "won" }).eq("id", o.id).is("outcome", null).select("id");
      const { data: winners } = await sb.from("lead_offers").select("id,accepted_at").eq("lead_id", o.lead_id).eq("outcome", "won").order("accepted_at");
      if (!upd || !upd.length || (winners && winners[0] && winners[0].id !== o.id)) { await sb.from("lead_offers").update({ outcome: "late" }).eq("id", o.id); return out({ ok: true, won: false }); }
      const now = new Date().toISOString();
      if (!o.company_id) { o.company_id = await resolveCompanyId(sb, o.email, o.company); if (o.company_id) await sb.from("lead_offers").update({ company_id: o.company_id }).eq("id", o.id); }
      const { data: l } = await sb.from("leads").update({ company_id: o.company_id || null, routed_to: o.company + " (accepted DIY order)", assigned_to: o.email, routed_at: now }).eq("id", o.lead_id).select("*").single();
      // estimate in the winner's Pro Portal, built from the order (the provider can edit it)
      let estId: string | null = null;
      if (o.company_id && order) {
        const lines = (order.lines || []) as any[];
        const sub = Math.round(lines.reduce((a, x) => a + Number(x.qty) * Number(x.unit_price), 0) * 100) / 100;
        const { data: est } = await sb.from("estimates").insert({ company_id: o.company_id, lead_id: o.lead_id, title: "DIY drying rental " + order.code, template_code: "DIY-" + order.package,
          measures: { days: order.days, am_days: order.air_movers * order.days, dehu_days: order.dehus * order.days, afd_days: order.air_scrubbers * order.days },
          op_pct: 0, tax_pct: 0, minimum: 0, subtotal: sub, op_amount: 0, tax_amount: 0, total: sub,
          notes: "FixAFlood DIY order " + order.code + ". Your payout: " + usd(order.provider_payout) + ". FixAFlood platform fee: " + usd(order.platform_fee) + ".",
          terms: "Customer is responsible for the equipment while on site. DIY drying can miss hidden moisture; FixAFlood recommends a pro moisture check at pickup.", created_by: "FixAFlood DIY" }).select("id").single();
        if (est) {
          estId = est.id;
          await sb.from("estimate_lines").insert([{ estimate_id: est.id, seq: 0, section: "DIY drying rental", description: "## DIY drying rental", qty: 0, unit_price: 0 }].concat(lines.map((x, i) => ({ estimate_id: est.id, seq: i + 1, section: "DIY drying rental", description: x.description, unit: x.unit, qty: x.qty, unit_price: x.unit_price } as any))));
        }
      }
      if (order) await sb.from("diy_orders").update({ status: "accepted", accepted_company: o.company, accepted_company_id: o.company_id || null, accepted_at: now, estimate_id: estId }).eq("id", order.id);
      const pay = order ? (order.paid_at ? await diyPayout(sb, order.id) : "not paid") : "not paid";
      const payText = pay === "paid" ? "<p><b>Your payout of " + usd(order.provider_payout) + " has been sent to your Stripe account.</b></p>"
        : pay === "pending_connect" && !o.company_id ? "<p><b>The customer already paid.</b> Your payout of " + usd(order.provider_payout) + " is waiting for you. To receive it: 1) <a href='" + SITE + "/pros/join/'>create your free FixAFlood Pro account</a> using this email address (" + esc(o.email) + "), 2) set up payouts in the Company tab of your Pro Portal (about 5 minutes with Stripe). It's sent automatically once Stripe approves you.</p>"
        : pay === "pending_connect" ? "<p><b>The customer already paid.</b> Your payout of " + usd(order.provider_payout) + " is waiting for you: set up payouts in the Company tab of your <a href='" + SITE + "/portal/'>Pro Portal</a> (takes about 5 minutes with Stripe) and it's sent automatically.</p>"
        : pay === "failed" ? "<p>The customer already paid. We hit a snag sending your payout and we're on it.</p>" : "";
      const cust = (l.first_name + " " + (l.last_name || "")).trim();
      await mail(o.email, "DIY order accepted: " + cust, box(`<h2 style="margin:0 0 10px">It's yours. Call ${esc(l.first_name)} to set delivery.</h2>` +
        table({ Customer: cust, Phone: l.phone, Email: l.email, Address: (l.address || "") + " " + (l.zip || ""), Order: l.description }) +
        (order ? `<h3 style="margin:18px 0 6px">Order</h3>` + diyLinesHtml(order.lines) + table({ "Customer pays": usd(order.customer_total), "You get paid": usd(order.provider_payout), "FixAFlood platform fee": usd(order.platform_fee) }) : "") +
        payText + (estId ? `<p>It's in your <a href="${SITE}/portal/">FixAFlood Pro Portal</a> as a new lead with the estimate ready. Adjust it if needed, then send it to the customer to sign.</p>` : `<p>Send the customer a written estimate with these prices before delivery.</p>`))).catch(() => {});
      await mail(PARTNERS, "DIY order " + (order?.code || "") + " accepted by " + o.company, box(table({ Company: o.company, Email: o.email, Customer: cust, Total: order ? usd(order.customer_total) : "", Payout: order ? usd(order.provider_payout) : "", Fee: order ? usd(order.platform_fee) : "", "Estimate in portal": estId ? "Yes" : "No (company not on the Pro Portal)", "Payout status": pay }))).catch(() => {});
      if (l.email) await mail(l.email, "Your drying equipment provider: " + o.company, box(`<h2 style="margin:0 0 10px">${esc(o.company)} will deliver your equipment</h2><p>They'll call you shortly to confirm the delivery time and send your estimate to sign. Questions? Call 1-855-349-2356.</p>`)).catch(() => {});
      return out({ ok: true, won: true, lead: await leadOut(), order: summary, portal: !!estId });
    }
    if (b.action === "accept") {
      const token = clip(b.k, 100);
      const { data: o } = await sb.from("lead_offers").select("*").eq("token", token).maybeSingle();
      if (!o) return out({ error: "This link isn't valid." }, 404);
      if (o.outcome === "won") {
        const { data: l } = await sb.from("leads").select("*").eq("id", o.lead_id).single();
        return out({ ok: true, won: true, lead: { name: (l.first_name + " " + (l.last_name || "")).trim(), phone: l.phone, email: l.email, zip: l.zip, address: l.address, description: l.description } });
      }
      // first to accept wins: only claim the lead if nobody else has
      const { data: wonBy } = await sb.from("lead_offers").select("id").eq("lead_id", o.lead_id).eq("outcome", "won").limit(1);
      if (wonBy && wonBy.length) { await sb.from("lead_offers").update({ accepted_at: new Date().toISOString(), outcome: "late" }).eq("id", o.id); return out({ ok: true, won: false }); }
      const { data: upd } = await sb.from("lead_offers").update({ accepted_at: new Date().toISOString(), outcome: "won" }).eq("id", o.id).is("outcome", null).select("id");
      const { data: winners } = await sb.from("lead_offers").select("id,accepted_at").eq("lead_id", o.lead_id).eq("outcome", "won").order("accepted_at");
      if (!upd || !upd.length || (winners && winners[0] && winners[0].id !== o.id)) { await sb.from("lead_offers").update({ outcome: "late" }).eq("id", o.id); return out({ ok: true, won: false }); }
      const { data: l } = await sb.from("leads").update({ routed_to: o.company + " (accepted offer)", assigned_to: o.email }).eq("id", o.lead_id).select("*").single();
      const place = l.description;
      const links = l.service === "mold" ? [] : await photoLinks(sb, l.id);
      await mail(o.email, svcName(l) + " request: " + (l.first_name + " " + (l.last_name || "")).trim(), box(`<h2 style="margin:0 0 10px">It's yours. Call them now.</h2>` + table({ Name: (l.first_name + " " + (l.last_name || "")).trim(), Phone: l.phone, Email: l.email, ZIP: l.zip, Address: l.address, Damage: l.service === "mold" ? "" : l.damage_type, "Details": l.description, Request: l.lead_code }) + photoHtml(links)));
      await mail(PARTNERS, svcName(l) + " request accepted by " + o.company, box(table({ Company: o.company, Contact: o.name, Email: o.email, Request: l.lead_code, Homeowner: (l.first_name + " " + (l.last_name || "")).trim() })));
      return out({ ok: true, won: true, lead: { name: (l.first_name + " " + (l.last_name || "")).trim(), phone: l.phone, email: l.email, zip: l.zip, address: l.address, description: place } });
    }

    if (b.action === "reviews_list") {
      const listing = clip(b.listing, 300);
      if (!listing.startsWith("/")) return out({ reviews: [] });
      const { data } = await sb.from("profile_reviews").select("rating,body,reviewer_name,reviewer_city,reply,reply_at,created_at")
        .eq("listing", listing).eq("status", "published").order("created_at", { ascending: false }).limit(100);
      return out({ reviews: data || [] });
    }
    if (b.action === "review_submit") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const listing = clip(b.listing, 300), rating = Math.round(Number(b.rating));
      const name = clip(b.name, 80), email = clip(b.email, 200).toLowerCase(), body = clip(b.body, 3000);
      if (!/^\/(directory|mold-inspectors|plumbers)\/[a-z0-9\-\/]+\/$/.test(listing)) return out({ error: "This page can't take reviews." }, 400);
      if (!(rating >= 1 && rating <= 5)) return out({ error: "Please pick a star rating." }, 400);
      if (!name || !okEmail(email)) return out({ error: "Please add your name and a valid email." }, 400);
      if (body.length < 20) return out({ error: "Please write at least a sentence about your experience." }, 400);
      if ((body.match(/https?:\/\//g) || []).length > 1) return out({ error: "Please leave links out of your review." }, 400);
      const { data: dup } = await sb.from("profile_reviews").select("id,status").eq("listing", listing).ilike("reviewer_email", email).neq("status", "removed").maybeSingle();
      if (dup) return out({ error: dup.status === "pending" ? "You already started a review here. Check your email for the link to publish it." : "You've already reviewed this company." }, 400);
      const tok = () => crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
      const verify_token = tok(), reply_token = tok(), company = clip(b.company, 200);
      const { error } = await sb.from("profile_reviews").insert({ listing, listing_id: clip(b.listing_id, 200) || null, company, rating, body, reviewer_name: name, reviewer_email: email,
        reviewer_city: clip(b.city, 80) || null, verify_token, reply_token });
      if (error) return out({ error: "Couldn't save your review. Please try again." }, 500);
      const link = SITE + "/reviews/verify/?t=" + verify_token;
      await mail(email, "Confirm your review of " + company,
        "<p>Hi " + esc(name) + ",</p><p>Thanks for reviewing <b>" + esc(company) + "</b> on FixAFlood. Click below to confirm your email and publish your review:</p><p><a href='" + link + "' style='display:inline-block;background:#0b2545;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700'>Publish my review</a></p><p style='color:#5b6676;font-size:13px'>If you didn't write this review, ignore this email and nothing will be posted.</p>").catch(() => {});
      return out({ ok: true });
    }
    if (b.action === "review_verify") {
      const t = clip(b.t, 80);
      const { data: r } = await sb.from("profile_reviews").select("*").eq("verify_token", t).maybeSingle();
      if (!r) return out({ error: "This link isn't valid." }, 404);
      if (r.status === "removed") return out({ error: "This review was removed." }, 410);
      if (r.status === "pending") {
        await sb.from("profile_reviews").update({ status: "published", verified_at: new Date().toISOString() }).eq("id", r.id);
        const replyLink = SITE + "/reviews/reply/?t=" + r.reply_token, page = SITE + r.listing;
        const html = "<p>New " + r.rating + "-star review of <b>" + esc(r.company) + "</b> on FixAFlood:</p><blockquote style='border-left:3px solid #d6dde7;margin:0;padding:4px 12px'>" + esc(r.body) + "<br><i>- " + esc(r.reviewer_name) + "</i></blockquote>" +
          "<p><a href='" + page + "'>See it on the profile</a> &middot; <a href='" + replyLink + "'>Post a public reply</a></p>";
        await mail(PARTNERS, "NEW REVIEW (" + r.rating + " stars): " + r.company, html + "<p style='color:#5b6676;font-size:13px'>Reviewer: " + esc(r.reviewer_email) + "</p>").catch(() => {});
        // find the company's email: verified claim first, then the directory contact lists
        let to = "", unsubTok = "", claimed = false;
        if (r.listing_id) {
          const { data: cl } = await sb.from("form_submissions").select("email").eq("kind", "directory_claim").eq("status", "Verified").eq("listing_id", r.listing_id).limit(1).maybeSingle();
          if (cl?.email) { to = cl.email; claimed = true; }
        }
        if (!to) {
          const lookups: [string, string, string][] = [];
          if (r.listing_id) lookups.push(["mold_contacts", "listing_id", r.listing_id], ["water_contacts", "listing_id", r.listing_id]);
          if (r.listing.startsWith("/plumbers/")) lookups.push(["plumber_contacts", "profile_path", r.listing]);
          for (const [tb, col, val] of lookups) {
            const { data: c } = await sb.from(tb).select("email,token,unsubscribed_at").eq(col, val).maybeSingle();
            if (c?.email && !c.unsubscribed_at) { to = c.email; unsubTok = c.token; break; }
          }
        }
        if (to && (claimed || ADDRESS)) {
          const foot = claimed ? "" : "<hr style='border:0;border-top:1px solid #e3e9f0;margin:22px 0 12px'><p style='font-size:12px;color:#8a93a6'>You're getting this because " + esc(r.company) +
            " is listed on fixaflood.com. <a href='" + SITE + "/mold-inspectors/unsubscribe/?k=" + unsubTok + "' style='color:#8a93a6'>Unsubscribe</a> and we won't email you again.<br>FixAFlood, " + esc(ADDRESS) + "</p>";
          await mail(to, "You have a new " + r.rating + "-star review on FixAFlood", "<p>Hi " + esc(r.company) + ",</p>" + html +
            (claimed ? "" : "<p>Claim your free listing to manage your profile and get notified about requests: <a href='" + SITE + "/pros/join/'>" + SITE.replace("https://", "") + "/pros/join/</a></p>") + foot).catch(() => {});
        }
      }
      return out({ ok: true, listing: r.listing, company: r.company });
    }
    if (b.action === "review_flag") {
      const t = clip(b.t, 80), reason = clip(b.reason, 1000);
      const { data: r } = await sb.from("profile_reviews").select("id,listing,company,rating,body,reviewer_name,status").eq("reply_token", t).maybeSingle();
      if (!r || r.status === "removed") return out({ error: "This link isn't valid." }, 404);
      if (reason.length < 10) return out({ error: "Please say why in a sentence." }, 400);
      await sb.from("profile_reviews").update({ flagged: true, flag_reason: reason }).eq("id", r.id);
      await mail(PARTNERS, "REVIEW REPORTED: " + r.company, "<p><b>" + esc(r.company) + "</b> reported this " + r.rating + "-star review:</p><blockquote style='border-left:3px solid #d6dde7;margin:0;padding:4px 12px'>" + esc(r.body) + "<br><i>- " + esc(r.reviewer_name) +
        "</i></blockquote><p><b>Their reason:</b> " + esc(reason) + "</p><p>Remove it or clear the flag in the admin Reviews tab: <a href='" + SITE + "/admin/'>" + SITE.replace("https://", "") + "/admin/</a></p>").catch(() => {});
      return out({ ok: true });
    }
    if (b.action === "review_reply") {
      const t = clip(b.t, 80);
      const { data: r } = await sb.from("profile_reviews").select("id,listing,company,rating,body,reviewer_name,reply,status").eq("reply_token", t).maybeSingle();
      if (!r || r.status === "removed") return out({ error: "This link isn't valid." }, 404);
      if (b.reply === undefined) return out({ review: { company: r.company, rating: r.rating, body: r.body, reviewer_name: r.reviewer_name, reply: r.reply, listing: r.listing } });
      const reply = clip(b.reply, 2000);
      await sb.from("profile_reviews").update({ reply: reply || null, reply_at: reply ? new Date().toISOString() : null }).eq("id", r.id);
      return out({ ok: true, listing: r.listing });
    }
    if (b.action === "coaching") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const GOALS: Record<string, string> = { grow: "Grow an existing restoration business", start: "Start a restoration business", consulting: "Business consulting", plan: "Game Plan setup (operating system, scorecard, weekly meeting)" };
      const goal = GOALS[clip(b.goal, 20)] ? clip(b.goal, 20) : "grow";
      const name = clip(b.name, 120), email = clip(b.email, 200).toLowerCase(), phone = clip(b.phone, 40), company = clip(b.company, 200);
      if (!name || !okEmail(email)) return out({ error: "Please fill in your name and a valid email." }, 400);
      const code = "COACH-" + Date.now().toString(36).toUpperCase();
      const d = { goal, revenue: clip(b.revenue, 40), years: clip(b.years, 40), challenge: clip(b.challenge, 2000), page: clip(b.page_url, 500) };
      await sb.from("form_submissions").insert({ code, kind: "coaching", status: "New", company: company || name, name, email, phone, website: clip(b.website, 300),
        city: clip(b.city, 80), state: clip(b.st, 4).toUpperCase(), data: d });
      const row = (k: string, v: string) => v ? "<tr><td style='padding:4px 12px 4px 0;color:#5b6676;vertical-align:top'>" + k + "</td><td style='padding:4px 0'><b>" + esc(v) + "</b></td></tr>" : "";
      await mail(PARTNERS, (goal === "consulting" || goal === "plan" ? "CONSULTING INTEREST: " : "COACHING INTEREST: ") + name + " (" + GOALS[goal] + ")",
        "<p>New coaching inquiry (" + code + ").</p><table>" + row("Goal", GOALS[goal]) + row("Name", name) + row("Company", company) + row("Email", email) + row("Phone", phone) +
        row("Location", [clip(b.city, 80), clip(b.st, 4).toUpperCase()].filter(Boolean).join(", ")) + row("Revenue", d.revenue) + row("Years in business", d.years) + row("Biggest challenge", d.challenge) + "</table>", email).catch(() => {});
      return out({ ok: true });
    }
    if (b.action === "pro_signup") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const TYPES: Record<string, string> = { restoration: "Water / fire restoration", mold: "Mold inspection / testing", leak: "Leak detection", plumber: "Plumbing" };
      const CHOICES: Record<string, string> = { free: "Free listing", exclusive: "Exclusive territory", portal: "Pro Portal subscription", unsure: "Not sure yet" };
      const type = TYPES[clip(b.type, 20)] ? clip(b.type, 20) : "", choice = CHOICES[clip(b.choice, 20)] ? clip(b.choice, 20) : "unsure";
      const company = clip(b.company, 200), name = clip(b.name, 120), email = clip(b.email, 200).toLowerCase(), phone = clip(b.phone, 40);
      if (!type) return out({ error: "Please pick what kind of company you are." }, 400);
      if (!company || !name || !okEmail(email)) return out({ error: "Please fill in your company, name and a valid email." }, 400);
      const city = clip(b.city, 80), st = clip(b.st, 4).toUpperCase(), zip = clip(b.zip, 10);
      const code = "JOIN-" + Date.now().toString(36).toUpperCase();
      const live = type === "restoration" || type === "mold";
      let next = "", note = "";
      if (choice === "portal") next = "/pricing/signup/?plan=starter";
      else if (choice === "free" && live) next = type === "mold" ? "/mold-inspectors/claim/" : "/directory/claim/";
      else if (choice === "exclusive" && live) next = type === "mold" ? "/mold-inspectors/claim/" : "/territories/";
      else if (!live) note = TYPES[type] + " listings open soon. You're on the list, and we'll email you as soon as your city goes live.";
      else note = "Thanks. Someone from FixAFlood will call you to go over your options.";
      await sb.from("form_submissions").insert({ code, kind: "pro_signup", status: live ? "New" : "Waitlist", company, name, email, phone, website: clip(b.website, 300),
        city, state: st, data: { type, choice, zip, page: clip(b.page_url, 500) } });
      const row = (k: string, v: string) => v ? "<tr><td style='padding:4px 12px 4px 0;color:#5b6676'>" + k + "</td><td style='padding:4px 0'><b>" + esc(v) + "</b></td></tr>" : "";
      await mail(PARTNERS, "PRO SIGNUP: " + company + " (" + TYPES[type] + ", " + CHOICES[choice] + ")",
        "<p>New pro signup in the queue (" + code + ").</p><table>" + row("Type", TYPES[type]) + row("Wants", CHOICES[choice]) + row("Company", company) + row("Name", name) +
        row("Email", email) + row("Phone", phone) + row("Website", clip(b.website, 300)) + row("Location", [city, st, zip].filter(Boolean).join(", ")) + "</table>", email).catch(() => {});
      return out({ ok: true, next, note });
    }
    if (b.action === "plan_checkout") {
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const plan = clip(b.plan, 20), P = PLANS[plan];
      if (!P) return out({ error: "Please pick a plan." }, 400);
      const company = clip(b.company, 200), name = clip(b.name, 120), email = clip(b.email, 200).toLowerCase(), phone = clip(b.phone, 40);
      if (!company || !name || !okEmail(email)) return out({ error: "Please fill in your company, name and a valid email." }, 400);
      const users = Math.max(P.inc, Math.min(200, Math.round(Number(b.users) || P.inc))), billing = b.billing === "yearly" ? "yearly" : "monthly";
      const code = "PLAN-" + Date.now().toString(36).toUpperCase();
      await sb.from("form_submissions").insert({ code, kind: "portal_signup", status: "Awaiting payment", company, name, email, phone, website: clip(b.website, 300),
        city: clip(b.city, 80), state: clip(b.st, 4).toUpperCase(), data: { plan, users: String(users), billing, page: clip(b.page_url, 500) } });
      const yr = billing === "yearly", extra = users - P.inc;
      const form: Record<string, string> = {
        "mode": "subscription", "customer_email": email,
        "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String((yr ? P.m * 10 : P.m) * 100),
        "line_items[0][price_data][recurring][interval]": yr ? "year" : "month",
        "line_items[0][price_data][product_data][name]": "FixAFlood Pro Portal " + P.name,
        "line_items[0][price_data][product_data][description]": P.inc + " users included" + (yr ? ", billed yearly (2 months free)" : ", billed monthly"),
        "metadata[portal_plan]": plan, "metadata[users]": String(users), "metadata[billing]": billing, "metadata[signup]": code,
        "subscription_data[metadata][portal_plan]": plan, "subscription_data[metadata][signup]": code,
        "allow_promotion_codes": "true", "billing_address_collection": "required",
        "success_url": SITE + "/pricing/welcome/?session_id={CHECKOUT_SESSION_ID}", "cancel_url": SITE + "/pricing/?canceled=" + plan,
      };
      if (extra > 0) Object.assign(form, {
        "line_items[1][quantity]": String(extra), "line_items[1][price_data][currency]": "usd",
        "line_items[1][price_data][unit_amount]": String((yr ? P.extra * 10 : P.extra) * 100),
        "line_items[1][price_data][recurring][interval]": yr ? "year" : "month",
        "line_items[1][price_data][product_data][name]": "Extra Pro Portal user",
      });
      const ss = await stripe("POST", "checkout/sessions", form);
      return out({ url: ss.url });
    }

    if (b.action === "plan_confirm") return out(await portalConfirm(clip(b.session_id, 200)));

    if (b.action === "message") {
      // Near-me "Email" button: a homeowner writes to a listed company. The address is never shown on the site;
      // we relay the message (reply-to = homeowner) and log it as a lead. Partners get it straight; unclaimed listings get a claim nudge.
      if (clip(b.company_website)) return out({ ok: true });   // honeypot
      const name = clip(b.name, 120), email = clip(b.email, 200), phone = clip(b.phone, 40), text = clip(b.message, 3000), zip = clip(b.zip, 10).replace(/[^0-9]/g, "").slice(0, 5);
      const lid = clip(b.l, 160), tslug = clip(b.t, 80);
      if (!name || !text) return out({ error: "Please add your name and a message." }, 400);
      if (phone.replace(/\D/g, "").length < 10) return out({ error: "Please add your phone number so they can reach you." }, 400);
      if (email && !okEmail(email)) return out({ error: "Please check your email address." }, 400);
      const mold = lid.startsWith("mold-") || tslug.startsWith("mold-");
      let to = "", company = "", token = "", claimable = false, unsub = false;
      if (lid === "allied") { to = HOUSE_WATER[0].email; company = "Allied Restoration Company"; }
      if (!to && tslug) {
        const { data: t } = await sb.from("territories").select("status,company_name,contact_email").eq("slug", tslug).maybeSingle();
        if (t && (t.status === "sold" || t.status === "house") && t.contact_email) { to = t.contact_email; company = t.company_name || ""; }
      }
      if (!to && lid) {
        const { data: c } = await sb.from(mold ? "mold_contacts" : "water_contacts").select("company,email,token,unsubscribed_at").eq("listing_id", lid).maybeSingle();
        if (c) { company = c.company; token = c.token; claimable = true; if (c.unsubscribed_at) unsub = true; else if (c.email) to = c.email; }
      }
      if (!company) return out({ error: "We couldn't find that company. Please call them instead." }, 400);
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null;
      const code = (mold ? "MOLD-" : "FAF-") + Date.now().toString(36).toUpperCase();
      const parts = name.split(/\s+/);
      const { data: lead } = await sb.from("leads").insert({
        lead_code: code, service: mold ? "mold" : "water", source: "near-me-email", damage_type: mold ? "Mold inspection" : "Water damage",
        routed_to: to ? "Emailed " + company : "Partners (no email on file)", first_name: parts[0] || name, last_name: parts.slice(1).join(" ") || null,
        phone: phone || null, email: email || null, zip: zip || null, description: "Message to " + company + ": " + text, page: clip(b.page, 500) || null, client_ip: ip,
        consent: "Wrote to " + company + " through the FixAFlood near-me search",
      }).select("*").single();
      const sc = await screen(sb, { first: parts[0] || name, last: parts.slice(1).join(" "), phone, email, zip, what: text, kind: mold ? "Mold" : "Water damage", place: "ZIP " + zip, ip, ms: Number(b.ms) || 0, leadId: lead?.id, allowRepeat: true });
      if (lead) await sb.from("leads").update({ screen_verdict: sc.verdict, screen_reason: sc.reason, screen_score: sc.score, screened_by: sc.by }).eq("id", lead.id);
      const details = table({ Name: name, Phone: phone, Email: email, ZIP: zip }) + `<p style="white-space:pre-wrap;background:#f4f6f9;padding:12px;border-radius:8px">${esc(text)}</p>`;
      if (sc.verdict === "hold" || !to) {
        await mail(PARTNERS, (sc.verdict === "hold" ? "HELD near-me message for " : "Near-me message (no email on file) for ") + company,
          box(`<h2 style="margin:0 0 10px">Message for ${esc(company)}</h2>` + (sc.verdict === "hold" ? `<p><b>Held:</b> ${esc(sc.reason)}</p>` : `<p>${unsub ? "They unsubscribed from FixAFlood emails." : "We have no email for them."} Call them or the homeowner.</p>`) + details), email && okEmail(email) ? email : undefined);
        return out({ ok: true, id: code });
      }
      const claimUrl = `${SITE}/${mold ? "mold-inspectors" : "directory"}/claim/?l=${encodeURIComponent(lid)}`;
      const foot = claimable
        ? `<p style="font-size:13px;color:#6b7385;margin-top:22px">This homeowner found your company in the FixAFlood ${mold ? "Mold Inspector" : "Water Damage"} Directory. <a href="${claimUrl}">Claim your free listing</a> to add your logo, get a Verified badge and be offered more requests nearby.</p>` +
          (token ? `<p style="font-size:12px;color:#8a93a5">Don't want messages from FixAFlood? <a href="${SITE}/mold-inspectors/unsubscribe/?k=${token}">Unsubscribe</a>. ${esc(Deno.env.get("BUSINESS_ADDRESS") || "")}</p>` : "")
        : "";
      await mail(to, "New message from a homeowner" + (zip ? " in ZIP " + zip : "") + " via FixAFlood",
        box(`<h2 style="margin:0 0 10px">A homeowner wrote to ${esc(company)}</h2><p>Reply to this email to answer them directly.</p>` + details + foot),
        email && okEmail(email) ? email : undefined, token ? { "List-Unsubscribe": `<${SITE}/mold-inspectors/unsubscribe/?k=${token}>` } : undefined);
      await mail(PARTNERS, "Near-me message sent to " + company, box(`<h2 style="margin:0 0 10px">Near-me message sent to ${esc(company)}</h2><p>To: ${esc(to)}</p>` + details));
      return out({ ok: true, id: code });
    }

    if (b.action === "unsubscribe") {
      const token = clip(b.k, 100);
      let tbl = "mold_contacts";
      let { data: c } = await sb.from("mold_contacts").select("email,company").eq("token", token).maybeSingle();
      if (!c) { tbl = "water_contacts"; ({ data: c } = await sb.from("water_contacts").select("email,company").eq("token", token).maybeSingle()); }
      if (!c) { tbl = "plumber_contacts"; ({ data: c } = await sb.from("plumber_contacts").select("email,company").eq("token", token).maybeSingle()); }
      if (!c) return out({ error: "This link isn't valid." }, 404);
      for (const t of ["mold_contacts", "water_contacts", "plumber_contacts"]) {
        if (c.email) await sb.from(t).update({ unsubscribed_at: new Date().toISOString() }).ilike("email", c.email).is("unsubscribed_at", null);
      }
      if (!c.email) await sb.from(tbl).update({ unsubscribed_at: new Date().toISOString() }).eq("token", token);
      await mail(PARTNERS, "Mold teaser unsubscribe: " + c.company, box(table({ Company: c.company, Email: c.email })));
      return out({ ok: true, company: c.company });
    }

    if (b.action === "confirm") return out(await confirm(clip(b.session_id, 200)));
    return out({ error: "Unknown action" }, 400);
  } catch (e) {
    return out({ error: (e as Error).message }, 500);
  }
});
// homeowner-facing phone default updated.
