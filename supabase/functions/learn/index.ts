// FixAFlood Edge Function: learn
// Pro how-to videos for the public Learn hub.
//   POST {action:"submit", ...form}          public: saves the video, emails a confirm link
//   GET  ?confirm=<token>                    public: confirms the email, runs the AI review, redirects to a result page
//   POST {action:"admin_list"|"set"|"rereview", access_token, ...}   staff only
// AI review: Claude reads the title, the pro's summary, any transcript or captions we can get, and the thumbnail,
// and scores how educational, accurate, safe and non-salesy it is. Score >= 75 with no flags goes live, clear misses
// are rejected with a reason, the rest wait for FixAFlood staff in the admin Videos tab.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODEL = Deno.env.get("ANTHROPIC_LEARN_MODEL") || "claude-sonnet-5-5";
const RESEND = Deno.env.get("RESEND_API_KEY") || "";
const FROM = Deno.env.get("FROM_EMAIL") || "estimates@fixaflood.com";
const PARTNERS = Deno.env.get("PARTNERS_EMAIL") || "partners@fixaflood.com";
const ADDRESS = Deno.env.get("BUSINESS_ADDRESS") || "";
const SITE = (Deno.env.get("SITE_URL") || "https://fixaflood.com").replace(/\/$/, "");
const FN = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "") + "/functions/v1/learn";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const later = (p: Promise<unknown>) => { try { if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) { EdgeRuntime.waitUntil(p); return; } } catch { /* */ } p.catch((e) => console.log("BG " + (e as Error).message)); };

const TOPICS: Record<string, string> = { water: "Water damage", mold: "Mold", fire: "Fire & smoke", plumbing: "Plumbing & leaks", storm: "Storms & flooding", insurance: "Insurance & claims", prevention: "Prevention & maintenance", pros: "For restoration pros" };
const PRO_V: Record<string, string> = { public_adjuster: "Public adjuster", adjuster: "Independent adjuster", estimator: "Estimating service" };
const PROFESSIONS = ["Restoration company", "Mold inspector", "Plumber", "Public adjuster", "Independent adjuster", "Estimator", "Roofer", "Contractor", "Home inspector", "Other"];

async function mail(to: string, subject: string, html: string) {
  if (!RESEND) { console.log("EMAIL NOT SENT: " + subject); return; }
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `FixAFlood Learn <${FROM}>`, to: [to], subject, html, reply_to: PARTNERS }) });
  console.log((r.ok ? "Email sent to " : "EMAIL FAILED " + r.status + " to ") + to + ": " + subject);
}
const box = (inner: string) => `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f6f9;padding:24px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:28px;color:#14213d"><img src="${SITE}/assets/fixaflood-logo.png" alt="FixAFlood" style="height:34px;margin-bottom:14px">${inner}<p style="font-size:12px;color:#8a93a6;margin-top:22px">FixAFlood Learn${ADDRESS ? ", " + esc(ADDRESS) : ""}</p></div></div>`;

function parseVideo(u: string) {
  const s = String(u || "").trim();
  let m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (m) return { provider: "youtube", id: m[1], url: "https://www.youtube.com/watch?v=" + m[1] };
  m = s.match(/vimeo\.com\/(?:video\/)?(\d{6,})/);
  if (m) return { provider: "vimeo", id: m[1], url: "https://vimeo.com/" + m[1] };
  return null;
}
async function oembed(v: { provider: string; url: string }) {
  try {
    const u = v.provider === "youtube" ? "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(v.url) : "https://vimeo.com/api/oembed.json?url=" + encodeURIComponent(v.url);
    const r = await fetch(u); if (!r.ok) return null; return await r.json();
  } catch { return null; }
}
// Best effort: English captions from YouTube. Often unavailable; the review still works without them.
async function captions(id: string) {
  try {
    const page = await (await fetch("https://www.youtube.com/watch?v=" + id + "&hl=en", { headers: { "Accept-Language": "en-US,en;q=0.9", "User-Agent": "Mozilla/5.0" } })).text();
    const m = page.match(/"captionTracks":(\[.*?\])/); if (!m) return "";
    const tracks = JSON.parse(m[1]); const t = tracks.find((x: any) => /^en/.test(x.languageCode)) || tracks[0]; if (!t?.baseUrl) return "";
    const xml = await (await fetch(t.baseUrl)).text();
    return xml.replace(/<[^>]+>/g, " ").replace(/&amp;#39;/g, "'").replace(/&amp;quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim().slice(0, 30000);
  } catch { return ""; }
}
async function imageB64(url: string) {
  try { const r = await fetch(url); if (!r.ok) return null; const b = new Uint8Array(await r.arrayBuffer()); if (b.length > 4_000_000) return null;
    let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return { data: btoa(s), type: (r.headers.get("content-type") || "image/jpeg").split(";")[0] };
  } catch { return null; }
}
const slugify = (s: string) => String(s).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);

async function review(id: string) {
  const { data: v } = await sb.from("pro_videos").select("*").eq("id", id).maybeSingle();
  if (!v) return;
  await sb.from("pro_videos").update({ status: "reviewing" }).eq("id", id);
  let caps = v.transcript || "";
  if (!caps && v.provider === "youtube") { caps = await captions(v.video_id); if (caps) await sb.from("pro_videos").update({ transcript: caps }).eq("id", id); }
  const imgs: { data: string; type: string }[] = [];
  for (const u of (Array.isArray(v.frames) && v.frames.length ? v.frames : (v.thumb_url ? [v.thumb_url] : [])).slice(0, 6)) { const im = await imageB64(u); if (im) imgs.push(im); }
  let ai: any = null, err = "";
  if (!ANTHROPIC) err = "AI review isn't set up.";
  else {
    const tool = { name: "review", description: "Record the review of this video.", input_schema: { type: "object", properties: {
      educational: { type: "integer", description: "0-10: does it actually teach something useful and specific?" },
      accuracy: { type: "integer", description: "0-10: is the advice correct and consistent with IICRC/EPA/industry practice? 5 if you can't tell." },
      promotional: { type: "integer", description: "0-10: how much is it a sales pitch or ad (10 = pure ad)?" },
      production: { type: "integer", description: "0-10: from the thumbnail and text, is it clear and watchable?" },
      relevant: { type: "boolean", description: "Is it about water, mold, fire/smoke, plumbing, storms, insurance claims, home maintenance or running a restoration business?" },
      safety_issue: { type: "boolean", description: "Does it recommend or show something unsafe (no PPE on mold or sewage, electrical hazards near water, bleach-on-drywall mold advice, etc.)?" },
      inappropriate: { type: "boolean", description: "Offensive, misleading, or attacks another business?" },
      topic: { type: "string", enum: Object.keys(TOPICS) },
      audience: { type: "string", enum: ["homeowners", "pros"] },
      writeup: { type: "string", description: "180-320 word plain-English article for the video's page, based only on what the materials say: what the video covers and the key steps or advice. Third person ('In this video, [pro] explains...'). No hype, no markdown headings." },
      takeaways: { type: "array", items: { type: "string" }, description: "3-6 short key takeaways." },
      reason: { type: "string", description: "1-2 sentences for the pro explaining the decision, specific and polite." } },
      required: ["educational", "accuracy", "promotional", "production", "relevant", "safety_issue", "inappropriate", "topic", "audience", "writeup", "takeaways", "reason"] } };
    const text = `You review videos submitted to FixAFlood Learn, a free public library where restoration companies, mold inspectors, plumbers, adjusters and estimators teach homeowners and other pros. We want genuinely educational how-to content, not ads.\n\nYou can't watch the video. ${imgs.length > 1 ? "The images are still frames taken across the video, in order." : "The image is the video's thumbnail."} Judge from what's here; if there's no transcript, rely on the title, the pro's summary, the channel and the images, and be a bit more cautious on accuracy.\n\nSubmitted by: ${v.name || ""} (${v.profession || ""}) at ${v.company || ""}\nVideo: ${v.video_url}\nChannel: ${v.channel || ""}\nTitle: ${v.title}\nTopic picked by the pro: ${TOPICS[v.topic] || v.topic || ""}\nPro's summary of what it teaches:\n${v.summary || ""}\n\nTranscript or captions:\n${caps ? caps.slice(0, 25000) : "(not available)"}`;
    const content: any[] = [];
    for (const im of imgs) content.push({ type: "image", source: { type: "base64", media_type: im.type, data: im.data } });
    content.push({ type: "text", text: text + "\n\nRecord your review by calling the review tool." });
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, max_tokens: 2000, tools: [tool], tool_choice: { type: "auto" }, messages: [{ role: "user", content }] }) });
      if (!r.ok) err = "AI " + r.status + " " + (await r.text()).slice(0, 200);
      else { const j = await r.json(); ai = (j.content || []).find((c: any) => c.type === "tool_use")?.input || null; if (!ai) err = "No review came back."; }
    } catch (e) { err = (e as Error).message; }
  }
  if (!ai) {
    console.log("LEARN REVIEW FAILED " + err);
    await sb.from("pro_videos").update({ status: "review", ai_reason: "Waiting for a FixAFlood review (" + err + ")", reviewed_at: new Date().toISOString() }).eq("id", id);
    await mail(PARTNERS, "Video to review: " + v.title, box(`<p>AI review didn't run (${esc(err)}). Review it in the admin Videos tab.</p><p><a href="${SITE}/admin/#videos">Open Videos</a></p>`));
    return;
  }
  const n = (x: unknown) => Math.max(0, Math.min(10, Number(x) || 0));
  const score = Math.round((n(ai.educational) * 4 + n(ai.accuracy) * 3 + (10 - n(ai.promotional)) * 2 + n(ai.production)) * 10 / 10);
  const flag = ai.safety_issue || ai.inappropriate || !ai.relevant;
  let status = "review";
  if (!flag && score >= 75 && n(ai.educational) >= 6 && n(ai.promotional) <= 5) status = "approved";
  else if (!ai.relevant || ai.inappropriate || score < 40 || n(ai.promotional) >= 8) status = "rejected";
  const now = new Date().toISOString();
  let slug = v.slug;
  if (!slug) { slug = slugify(v.title) || "video"; const { data: dup } = await sb.from("pro_videos").select("id").eq("slug", slug).neq("id", id).limit(1); if (dup && dup.length) slug += "-" + id.slice(0, 6); }
  await sb.from("pro_videos").update({ status, ai, ai_score: score, ai_reason: clip(ai.reason, 600), writeup: clip(ai.writeup, 4000), takeaways: (ai.takeaways || []).slice(0, 6),
    topic: TOPICS[ai.topic] ? ai.topic : v.topic, audience: ai.audience === "pros" ? "pros" : "homeowners", slug, reviewed_at: now, ...(status === "approved" ? { approved_at: now } : {}) }).eq("id", id);
  if (status === "approved") await approvedEmail({ ...v, slug });
  else if (status === "rejected") await mail(v.email, "About your FixAFlood Learn video", box(`<h2 style="margin:0 0 10px">Thanks for sharing "${esc(v.title)}"</h2><p>We can't add this one to FixAFlood Learn. ${esc(ai.reason)}</p><p>FixAFlood Learn is for how-to videos that teach, not ads. You're welcome to share another video any time.</p><p><a href="${SITE}/learn/share/">Share a different video</a></p>`));
  else {
    await mail(v.email, "Your FixAFlood Learn video is in review", box(`<h2 style="margin:0 0 10px">Got it, thanks</h2><p>"${esc(v.title)}" is with our team for a quick look. We'll email you when it's live, usually within a couple of days.</p>`));
    await mail(PARTNERS, "Video to review: " + v.title, box(`<p><b>${esc(v.title)}</b> from ${esc(v.name)} at ${esc(v.company)} (${esc(v.profession)}). AI score ${score}${flag ? ", flagged" : ""}.</p><p>${esc(ai.reason)}</p><p><a href="${v.video_url}">Watch</a> &middot; <a href="${SITE}/admin/#videos">Approve or reject in admin</a></p>`));
  }
}

async function approvedEmail(v: any) {
  const { count } = await sb.from("pro_videos").select("id", { count: "exact", head: true }).ilike("email", v.email).eq("status", "approved");
  const url = `${SITE}/learn/watch/?v=${encodeURIComponent(v.slug)}`;
  let extra = "";
  if (count === 3) {
    await sb.from("video_rewards").insert({ email: v.email, company_id: v.company_id || null, reward: "1 free month of Pro", note: "3 approved Learn videos" });
    await mail(PARTNERS, "Reward earned: 1 free month of Pro", box(`<p>${esc(v.name)} at ${esc(v.company)} (${esc(v.email)}) has 3 approved Learn videos and earned a free month of Pro. Apply it in admin, Videos tab, Rewards.</p>`));
    extra = `<p><b>That's 3 approved videos. You've earned a free month of FixAFlood Pro.</b> We'll apply it to your account and confirm by email.</p>`;
  }
  await mail(v.email, "Your video is live on FixAFlood Learn", box(`<h2 style="margin:0 0 10px">You're a FixAFlood Expert</h2><p>"${esc(v.title)}" is now live on FixAFlood Learn.</p><p style="margin:18px 0"><a href="${url}" style="background:#1f6feb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">See your video</a></p><p>Your video also shows on your city page and with your FixAFlood listing, with an Expert badge. ${count && count < 3 ? `Share ${3 - count} more approved video${3 - count === 1 ? "" : "s"} to earn a free month of FixAFlood Pro.` : ""}</p>${extra}<p><a href="${SITE}/learn/share/">Share another video</a></p>`));
}


// Free estimator workspace: a portal company (kind "estimator") with estimates, price lists, templates and the claim
// package, priced for its city. Created when an estimating service confirms its email.
async function makeWorkspace(c: any) {
  if (c.company_id || !(c.vertical === "estimator" || c.wants_tool)) return null;
  const email = String(c.email).toLowerCase();
  const { data: mem } = await sb.from("company_members").select("company_id").ilike("email", email).limit(1);
  if (mem && mem.length) { await sb.from("claims_pro_profiles").update({ company_id: mem[0].company_id }).eq("id", c.id); return null; }
  let terr: any = null;
  if (c.territory_slug) { const { data } = await sb.from("territories").select("id,city,state").eq("slug", c.territory_slug).maybeSingle(); terr = data; }
  const slug = slugify(c.company) + "-" + crypto.randomUUID().slice(0, 6);
  let link = "", uid: string | null = null;
  const inv = await sb.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: SITE + "/portal/" } });
  if (inv.error) {
    const rec = await sb.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo: SITE + "/portal/" } });
    if (rec.error) { console.log("WORKSPACE LOGIN FAILED " + rec.error.message); return null; }
    link = rec.data.properties.action_link; uid = rec.data.user?.id || null;
  } else { link = inv.data.properties.action_link; uid = inv.data.user?.id || null; }
  const { data: co, error } = await sb.from("companies").insert({ name: c.company, slug, kind: "estimator", owner_id: uid, email, phone: c.phone || null, website: c.website || null,
    home_territory_id: terr?.id || null, city: terr?.city || null, state: terr?.state || null, onboarding_status: "live", live_at: new Date().toISOString() }).select("id").single();
  if (error) { console.log("WORKSPACE FAILED " + error.message); return null; }
  await sb.from("company_members").insert({ company_id: co.id, email, name: c.name, role: "owner", notify_leads: false, invited_at: new Date().toISOString() });
  await sb.from("claims_pro_profiles").update({ company_id: co.id }).eq("id", c.id);
  const rb = await sb.rpc("rebuild_company_prices", { cid: co.id }); if (rb.error) console.log("PRICE REBUILD " + rb.error.message);
  // starter estimate templates (Allied's job templates; they reprice from the new company's own list)
  const { data: src } = await sb.from("companies").select("id").eq("name", "Allied Restoration Company").order("created_at").limit(1);
  if (src && src.length) { const ct = await sb.rpc("copy_estimate_templates", { src: src[0].id, dst: co.id }); if (ct.error) console.log("TEMPLATE COPY " + ct.error.message); }
  await mail(email, "Your free FixAFlood estimating workspace is ready", box(`<h2 style="margin:0 0 10px">Your estimating workspace is ready</h2><p>Hi ${esc(String(c.name || "").split(" ")[0] || "there")},</p><p>Along with your directory profile, <b>${esc(c.company)}</b> now has a free estimating workspace in the FixAFlood Pro Portal:</p><ul><li>Write line-item restoration estimates from a 400+ item price list${terr ? ", already priced for " + esc(terr.city) : ""}</li><li>Raise or lower the whole list, change single items, and save lists for TPA, carrier or cash jobs</li><li>Import Xactimate or carrier estimate PDFs, start from templates, send e-sign documents and PDF claim packages</li><li>Tell us what to build next with the <b>Suggest a feature</b> button. Estimators shape this tool.</li></ul><p style="margin:18px 0"><a href="${link}" style="background:#1f6feb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Set your password and sign in</a></p><p style="font-size:13px;color:#6b7385">This link works once. After that, sign in at fixaflood.com/portal with ${esc(email)}.</p>`));
  return co.id;
}



async function fbSig(id: string, st: string) {
  const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(sec?.value || "x")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const b = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(id + ":" + st)));
  return Array.from(b.slice(0, 12)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Weekly digest of portal suggestions (Monday 7am Pacific via pg_cron, or on demand from admin).
async function feedbackDigest(sendTo: string) {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data: fresh } = await sb.from("portal_feedback").select("id,kind,body,email,page,plan,source,shots,created_at,companies(name,kind)").eq("status", "new").order("created_at");
  const { data: queue } = await sb.from("portal_feedback").select("body,priority,theme,companies(name)").eq("status", "planned").order("priority", { ascending: true, nullsFirst: false }).limit(30);
  const { count: weekCount } = await sb.from("portal_feedback").select("id", { count: "exact", head: true }).gte("created_at", since);
  const items = (fresh || []).map((f: any, i: number) => `${i + 1}. [${f.kind}] ${(f.companies?.name || "") + (f.companies?.kind === "estimator" ? " (estimator)" : "")}: ${String(f.body).slice(0, 600)}`).join("\n");
  let summary = "";
  if (items && ANTHROPIC) {
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, max_tokens: 1500, messages: [{ role: "user", content: `These are new feature suggestions and problem reports from users of the FixAFlood Pro Portal (restoration companies and independent estimators). Write a short weekly digest for the owner in plain HTML (only <h3>, <p>, <ul>, <li>, <b>): 1) group them into themes with a count each and the item numbers, 2) list any problems that sound like bugs first, 3) recommend the top 3 to build next and why (value to paying users, how many asked, effort guess S/M/L), 4) note anything to decline. Be concise.\n\n${items}` }] }) });
      if (r.ok) { const j = await r.json(); summary = (j.content || []).map((c: any) => c.text || "").join("").replace(/```html|```/g, "").trim(); }
    } catch (e) { console.log("DIGEST AI " + (e as Error).message); }
  }
  const q = (queue || []).map((x: any) => `<li>${x.priority ? "#" + x.priority + " " : ""}${esc(String(x.body).slice(0, 160))}${x.companies?.name ? " <span style=\"color:#6b7385\">(" + esc(x.companies.name) + ")</span>" : ""}</li>`).join("");
  const act = async (id: string, st: string, label: string, color: string) => `<a href="${FN}?fbq=${id}&s=${st}&k=${await fbSig(id, st)}" style="color:${color};font-weight:bold;text-decoration:none;margin-right:10px">${label}</a>`;
  const rows: string[] = [];
  for (let i = 0; i < (fresh || []).length; i++) {
    const f: any = (fresh as any[])[i];
    let shotLinks = "";
    if ((f.shots || []).length) { const { data: sg } = await sb.storage.from("feedback-shots").createSignedUrls(f.shots, 7 * 86400); shotLinks = (sg || []).filter((x: any) => x.signedUrl).map((x: any, k: number) => ` <a href="${x.signedUrl}">screenshot${f.shots.length > 1 ? " " + (k + 1) : ""}</a>`).join(""); }
    rows.push(`<li style="margin-bottom:10px"><b>${i + 1}.</b> ${esc(String(f.body).slice(0, 300))}${shotLinks} <span style="color:#6b7385">(${f.source === "site" ? "website visitor" + (f.page ? " on " + esc(f.page) : "") : esc(f.companies?.name || f.email || "")}, ${esc(f.kind)})</span><br>${await act(f.id, "planned", "Add to build queue", "#1a7f37")}${await act(f.id, "later", "Later", "#8a5a00")}${await act(f.id, "declined", "Decline", "#b42318")}</li>`);
  }
  const list = rows.join("");
  const html = box(`<h2 style="margin:0 0 6px">Portal suggestions this week</h2><p style="color:#6b7385;margin:0 0 14px">${weekCount || 0} received this week &middot; ${(fresh || []).length} waiting for a decision &middot; ${(queue || []).length} in the build queue</p>${summary || (list ? "" : "<p>No new suggestions this week.</p>")}${list ? "<h3>All new suggestions</h3><p style=\"color:#6b7385;font-size:13px\">One tap files it. Add a priority in admin.</p><ul style=\"padding-left:18px;list-style:none\">" + list + "</ul>" : ""}${q ? "<h3>Build queue</h3><ul>" + q + "</ul>" : ""}<p style="margin-top:16px"><a href="${SITE}/admin/#videos" style="background:#1f6feb;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Queue, park or decline in admin</a></p>`);
  await mail(sendTo, `FixAFlood weekly: ${(fresh || []).length} new feature suggestion${(fresh || []).length === 1 ? "" : "s"}`, html);
  return { fresh: (fresh || []).length, queued: (queue || []).length };
}

async function staff(token: string) {
  const { data: u } = await sb.auth.getUser(token); const email = u?.user?.email?.toLowerCase(); if (!email) return null;
  const { data: a } = await sb.from("admins").select("role").ilike("email", email).maybeSingle(); return a ? email : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const u = new URL(req.url);
    const confirm = u.searchParams.get("confirm");
    if (req.method === "GET" && confirm) {
      const { data: v } = await sb.from("pro_videos").select("id,status").eq("token", confirm).maybeSingle();
      if (!v) return Response.redirect(SITE + "/learn/share/?r=missing", 302);
      if (v.status === "unverified") { await sb.from("pro_videos").update({ status: "reviewing", verified_at: new Date().toISOString() }).eq("id", v.id); later(review(v.id)); }
      return Response.redirect(SITE + "/learn/share/?r=confirmed", 302);
    }
    const fbq = u.searchParams.get("fbq");
    if (req.method === "GET" && fbq) {
      const st = String(u.searchParams.get("s") || ""), k = String(u.searchParams.get("k") || "");
      const ok = ["planned", "later", "declined"].includes(st) && k === (await fbSig(fbq, st));
      if (ok) await sb.from("portal_feedback").update({ status: st }).eq("id", fbq);
      const msg = ok ? { planned: "Added to the build queue.", later: "Parked for later.", declined: "Declined." }[st] : "That link didn't work. Use admin instead.";
      return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Arial;padding:40px;color:#14213d"><h2>${msg}</h2><p><a href="${SITE}/admin/#videos">Open the suggestion queue in admin</a></p></body>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    const pconfirm = u.searchParams.get("pconfirm");
    if (req.method === "GET" && pconfirm) {
      const { data: c } = await sb.from("claims_pro_profiles").select("*").eq("token", pconfirm).maybeSingle();
      if (!c) return Response.redirect(SITE + "/claims-pros/?r=missing", 302);
      if (c.status === "unverified") {
        await sb.from("claims_pro_profiles").update({ status: "pending", confirmed_at: new Date().toISOString() }).eq("id", c.id);
        try { await makeWorkspace(c); } catch (e) { console.log("WORKSPACE ERROR " + (e as Error).message); }
        await mail(PARTNERS, "Profile to verify: " + c.company + " (" + (PRO_V[c.vertical] || c.vertical) + ")", box(`<p><b>${esc(c.company)}</b>, ${esc(c.name)}${c.title ? " (" + esc(c.title) + ")" : ""}, ${esc(PRO_V[c.vertical] || c.vertical)}.</p><p>${esc(c.email)} &middot; ${esc(c.phone || "")} &middot; ${esc(c.website || "")}<br>License: ${esc(c.license_no || "none given")} ${esc(c.license_states || "")}</p><p>${c.prospect_id ? "Claiming an existing listing." : "New profile."}</p><p><a href="${SITE}/admin/#videos">Verify in admin</a></p>`));
      }
      return Response.redirect(SITE + "/claims-pros/?r=confirmed", 302);
    }
    const b = await req.json().catch(() => ({}));
    if (b.action === "feedback_digest" && req.headers.get("x-cron-secret")) {
      const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
      if (!sec || req.headers.get("x-cron-secret") !== sec.value) return out({ error: "Not allowed" }, 403);
      later(feedbackDigest(PARTNERS).then((r) => console.log("DIGEST SENT " + JSON.stringify(r))));
      return out({ ok: true, started: true });
    }
    if (b.action === "site_feedback") {
      if (b.website_url) return out({ ok: true });
      const body = clip(b.body, 4000), email = clip(b.email, 200).toLowerCase();
      if (body.length < 5) return out({ error: "Write a little more first." }, 400);
      if (email && !okEmail(email)) return out({ error: "That email doesn't look right." }, 400);
      const { count } = await sb.from("portal_feedback").select("id", { count: "exact", head: true }).eq("source", "site").gte("created_at", new Date(Date.now() - 3600e3).toISOString());
      if ((count || 0) > 60) return out({ error: "Lots of suggestions right now. Try again in a bit." }, 429);
      const shots = (Array.isArray(b.shots) ? b.shots : []).map(String).filter((x: string) => /^f\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(x)).slice(0, 3);
      await sb.from("portal_feedback").insert({ shots, source: "site", kind: ["idea", "problem", "other"].includes(b.kind) ? b.kind : "idea", body, email: email || null, page: clip(b.page, 200) || null, plan: "site" });
      return out({ ok: true });
    }
    if (b.action === "profile_submit") {
      if (b.website_url) return out({ ok: true });
      const email = clip(b.email, 200).toLowerCase(), company = clip(b.company, 160), name = clip(b.name, 120);
      if (!okEmail(email)) return out({ error: "Enter a valid email." }, 400);
      if (!company || !name) return out({ error: "Add your name and company." }, 400);
      if (!PRO_V[b.vertical]) return out({ error: "Pick what you do." }, 400);
      if (!b.agree) return out({ error: "Please confirm you work for this business." }, 400);
      let prospect_id = null;
      if (b.prospect_id) { const { data: pr } = await sb.from("bd_prospects").select("id,vertical").eq("id", b.prospect_id).maybeSingle(); if (pr && PRO_V[pr.vertical]) prospect_id = pr.id; }
      const { count } = await sb.from("claims_pro_profiles").select("id", { count: "exact", head: true }).ilike("email", email).gte("created_at", new Date(Date.now() - 864e5).toISOString());
      if ((count || 0) >= 5) return out({ error: "Too many submissions today. Try again tomorrow." }, 429);
      const { data: row, error } = await sb.from("claims_pro_profiles").insert({ prospect_id, vertical: b.vertical, territory_slug: clip(b.territory_slug, 80) || null, name, company, title: clip(b.title, 80),
        email, phone: clip(b.phone, 40), website: clip(b.website, 200), address: clip(b.address, 200), license_no: clip(b.license_no, 80), license_states: clip(b.license_states, 120),
        areas: clip(b.areas, 300), bio: clip(b.bio, 1500), xactimate: !!b.xactimate, languages: clip(b.languages, 120), wants_tool: b.vertical === "estimator" || !!b.wants_tool }).select("token").single();
      if (error) return out({ error: error.message }, 400);
      await mail(email, "Confirm your FixAFlood profile", box(`<h2 style="margin:0 0 10px">One click to confirm</h2><p>Thanks for ${prospect_id ? "claiming" : "adding"} <b>${esc(company)}</b> on the FixAFlood Adjuster &amp; Estimator Directory. Confirm your email and our team will verify your profile, usually within one business day.</p><p style="margin:18px 0"><a href="${FN}?pconfirm=${row.token}" style="background:#1f6feb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Confirm my email</a></p><p style="font-size:13px;color:#6b7385">Listing on FixAFlood is free. Didn't request this? Ignore this email.</p>`));
      return out({ ok: true });
    }
    if (b.action === "fb_shot_url") {
      // one-time signed link for a suggestion screenshot (private bucket, staff-only viewing)
      const ext = String(b.ext || "png").toLowerCase().replace(/[^a-z0-9]/g, "").replace("jpeg", "jpg").slice(0, 4);
      if (!["png", "jpg", "webp", "gif"].includes(ext)) return out({ error: "Use a PNG or JPG screenshot." }, 400);
      if (Number(b.size) > 8388608) return out({ error: "That screenshot is over 8 MB." }, 400);
      const path = "f/" + crypto.randomUUID() + "." + ext;
      const { data, error } = await sb.storage.from("feedback-shots").createSignedUploadUrl(path);
      if (error) return out({ error: error.message }, 500);
      return out({ path, url: data.signedUrl });
    }
    if (b.action === "upload_url") {
      // one-time signed link so the browser can upload the video file straight to storage
      const ext = String(b.ext || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "mp4";
      if (!["mp4", "mov", "webm", "m4v"].includes(ext)) return out({ error: "Upload an MP4, MOV or WEBM video." }, 400);
      if (Number(b.size) > 52428800) return out({ error: "That file is over 50 MB. Trim it, or paste a YouTube link instead." }, 400);
      const path = "u/" + crypto.randomUUID() + "." + ext;
      const { data, error } = await sb.storage.from("learn-videos").createSignedUploadUrl(path);
      if (error) return out({ error: error.message }, 500);
      return out({ path, url: data.signedUrl, token: data.token });
    }
    if (b.action === "submit") {
      if (b.website_url) return out({ ok: true }); // honeypot
      const email = clip(b.email, 200).toLowerCase(), title = clip(b.title, 140), summary = clip(b.summary, 3000);
      if (!okEmail(email)) return out({ error: "Enter a valid email." }, 400);
      if (title.length < 8) return out({ error: "Add a title for the video." }, 400);
      if (summary.length < 120) return out({ error: "Tell us what the video teaches in at least a few sentences (120 characters or more)." }, 400);
      if (!b.agree) return out({ error: "Please confirm the video is yours to share and is educational." }, 400);
      const PUB = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "") + "/storage/v1/object/public/learn-videos/";
      let v: { provider: string; id: string; url: string } | null = null, upThumb: string | null = null, frames: string[] = [];
      if (b.upload_path) {
        const up = String(b.upload_path);
        if (!/^u\/[0-9a-f-]{36}\.(mp4|mov|webm|m4v)$/.test(up)) return out({ error: "Upload problem. Try again." }, 400);
        const { data: ex } = await sb.storage.from("learn-videos").list("u", { search: up.slice(2) });
        if (!ex || !ex.length) return out({ error: "The video didn't finish uploading. Try again." }, 400);
        v = { provider: "upload", id: up, url: PUB + up };
        const base = up.replace(/\.[a-z0-9]+$/, "");
        const fr = (Array.isArray(b.frames) ? b.frames : []).slice(0, 6);
        for (let i = 0; i < fr.length; i++) {
          const m = String(fr[i] || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/); if (!m || m[1].length > 400000) continue;
          const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
          const fp = `${base}-f${i}.jpg`;
          const { error: fe } = await sb.storage.from("learn-videos").upload(fp, bytes, { contentType: "image/jpeg", upsert: true });
          if (!fe) frames.push(PUB + fp);
        }
        upThumb = frames[Math.min(1, frames.length - 1)] || null;
      } else {
        v = parseVideo(b.video_url); if (!v) return out({ error: "Paste a YouTube or Vimeo link, or upload a video file." }, 400);
      }
      const { data: dupe } = await sb.from("pro_videos").select("id,status").eq("video_id", v.id).neq("status", "removed").limit(1);
      if (dupe && dupe.length) return out({ error: "That video has already been shared on FixAFlood Learn." }, 400);
      const { count: recent } = await sb.from("pro_videos").select("id", { count: "exact", head: true }).ilike("email", email).gte("created_at", new Date(Date.now() - 864e5).toISOString());
      if ((recent || 0) >= 5) return out({ error: "That's 5 videos today. Please share more tomorrow." }, 429);
      const meta = v.provider === "upload" ? { author_name: clip(b.company, 160), thumbnail_url: upThumb } : await oembed(v);
      if (!meta) return out({ error: "We couldn't open that video. Make sure it's public or unlisted, not private." }, 400);
      let company_id = null;
      const { data: mem } = await sb.from("company_members").select("company_id").ilike("email", email).limit(1);
      if (mem && mem.length) company_id = mem[0].company_id;
      const { data: row, error } = await sb.from("pro_videos").insert({
        email, name: clip(b.name, 120), company: clip(b.company, 160), profession: PROFESSIONS.includes(b.profession) ? b.profession : "Other",
        phone: clip(b.phone, 40), website: clip(b.website, 200), territory_slug: clip(b.territory_slug, 80) || null, listing_id: clip(b.listing_id, 200) || null, company_id,
        video_url: v.url, provider: v.provider, video_id: v.id, thumb_url: meta.thumbnail_url || (v.provider === "youtube" ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : null),
        frames: frames.length ? frames : null, channel: clip(meta.author_name, 160), title, topic: TOPICS[b.topic] ? b.topic : "water", summary, transcript: clip(b.transcript, 30000) || null,
      }).select("id,token").single();
      if (error) return out({ error: error.message }, 400);
      await mail(email, "Confirm your FixAFlood Learn video", box(`<h2 style="margin:0 0 10px">One click to send it for review</h2><p>Thanks for sharing "${esc(title)}". Confirm your email and we'll review it right away.</p><p style="margin:18px 0"><a href="${FN}?confirm=${row.token}" style="background:#1f6feb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">Confirm and submit</a></p><p style="font-size:13px;color:#6b7385">Didn't share a video? Ignore this email.</p>`));
      return out({ ok: true });
    }
    // ---- a workspace member edits its own directory listing (adjusters and estimators)
    if (b.action === "my_listing" || b.action === "my_listing_save") {
      const { data: u } = await sb.auth.getUser(String(b.access_token || "")); const em = u?.user?.email?.toLowerCase();
      if (!em) return out({ error: "Please sign in again." }, 401);
      const cid = clip(b.company_id, 60);
      const { data: m } = await sb.from("company_members").select("role").eq("company_id", cid).ilike("email", em).maybeSingle();
      if (!m) return out({ error: "Not allowed" }, 403);
      const { data: p } = await sb.from("claims_pro_profiles").select("id,status,vertical,name,company,title,phone,website,address,license_no,license_states,areas,bio,xactimate,languages,territory_slug").eq("company_id", cid).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (b.action === "my_listing") return out({ listing: p || null });
      if (!p) return out({ error: "No directory listing for this workspace." }, 404);
      const patch: any = { name: clip(b.name, 120) || p.name, company: clip(b.company, 160) || p.company, title: clip(b.title, 120) || null, phone: clip(b.phone, 40) || null,
        website: clip(b.website, 200) || null, address: clip(b.address, 300) || null, license_no: clip(b.license_no, 120) || null, license_states: clip(b.license_states, 200) || null,
        areas: clip(b.areas, 600) || null, bio: clip(b.bio, 1500) || null, xactimate: !!b.xactimate, languages: clip(b.languages, 200) || null };
      const { error } = await sb.from("claims_pro_profiles").update(patch).eq("id", p.id);
      return error ? out({ error: error.message }, 400) : out({ ok: true });
    }
    // ---- staff
    const who = await staff(String(b.access_token || ""));
    if (!who) return out({ error: "Not allowed" }, 403);
    if (b.action === "admin_list") {
      const { data } = await sb.from("pro_videos").select("id,slug,status,email,name,company,profession,territory_slug,listing_id,video_url,thumb_url,channel,title,topic,audience,summary,ai,ai_score,ai_reason,featured,views,created_at,approved_at").neq("status", "removed").order("created_at", { ascending: false }).limit(300);
      const { data: rw } = await sb.from("video_rewards").select("*").order("created_at", { ascending: false }).limit(100);
      return out({ videos: data || [], rewards: rw || [], topics: TOPICS });
    }
    if (b.action === "set") {
      const { data: v } = await sb.from("pro_videos").select("*").eq("id", b.id).maybeSingle(); if (!v) return out({ error: "Not found" }, 404);
      const p: Record<string, unknown> = {};
      if (b.status && ["approved", "rejected", "review", "removed"].includes(b.status)) { p.status = b.status; if (b.status === "approved" && !v.approved_at) p.approved_at = new Date().toISOString(); }
      if (typeof b.featured === "boolean") p.featured = b.featured;
      if (b.topic && TOPICS[b.topic]) p.topic = b.topic;
      if ("listing_id" in b) p.listing_id = clip(b.listing_id, 200) || null;
      if ("territory_slug" in b) p.territory_slug = clip(b.territory_slug, 80) || null;
      if (b.status === "approved" && !v.slug) p.slug = slugify(v.title) + "-" + v.id.slice(0, 6);
      await sb.from("pro_videos").update(p).eq("id", v.id);
      if (b.status === "approved" && v.status !== "approved") await approvedEmail({ ...v, ...p });
      if (b.status === "rejected" && v.status !== "rejected" && b.reason) await mail(v.email, "About your FixAFlood Learn video", box(`<p>Thanks for sharing "${esc(v.title)}". We can't add it to FixAFlood Learn: ${esc(clip(b.reason, 600))}</p><p><a href="${SITE}/learn/share/">Share a different video</a></p>`));
      return out({ ok: true });
    }
    if (b.action === "rereview") { later(review(String(b.id))); return out({ ok: true }); }
    if (b.action === "profiles_list") {
      const { data } = await sb.from("claims_pro_profiles").select("*").neq("status", "removed").order("created_at", { ascending: false }).limit(300);
      return out({ profiles: data || [] });
    }
    if (b.action === "profile_set") {
      const { data: c } = await sb.from("claims_pro_profiles").select("*").eq("id", b.id).maybeSingle(); if (!c) return out({ error: "Not found" }, 404);
      if (!["verified", "rejected", "removed"].includes(b.status)) return out({ error: "Bad status" }, 400);
      await sb.from("claims_pro_profiles").update({ status: b.status, ...(b.status === "verified" ? { verified_at: new Date().toISOString() } : {}) }).eq("id", c.id);
      if (b.status === "verified" && !c.company_id) { try { await makeWorkspace(c); } catch (e) { console.log("WORKSPACE ERROR " + (e as Error).message); } }
      if (b.status === "verified" && c.status !== "verified") await mail(c.email, "Your FixAFlood profile is verified", box(`<h2 style="margin:0 0 10px">You're verified</h2><p><b>${esc(c.company)}</b> now shows as Verified on the FixAFlood Adjuster &amp; Estimator Directory, where restoration companies in your area look for adjusters and estimators.</p><p><a href="${SITE}/claims-pros/">See the directory</a></p>${(c.company_id || c.wants_tool || c.vertical === "estimator") ? `<p><b>Your estimating workspace and listing</b></p><ol><li>Sign in at <a href="${SITE}/portal/">fixaflood.com/portal</a> with ${esc(c.email)} (use "Forgot password" if you haven't set one).</li><li>Open <b>Company</b>, then <b>Branding &amp; profile</b>: upload your logo and set your address and license so every estimate and PDF carries your brand.</li><li>On the same page, <b>Your directory listing</b> lets you edit your bio, service areas, licenses and contact details anytime.</li><li>Click <b>+ Add lead</b> to start a project, open it and click <b>Estimate</b>.</li></ol>` : ""}<p>Want more visibility? Share a short how-to video on <a href="${SITE}/learn/share/">FixAFlood Learn</a> and earn an Expert badge.</p>`));
      if (b.status === "rejected" && c.status !== "rejected" && b.reason) await mail(c.email, "About your FixAFlood profile", box(`<p>We couldn't verify <b>${esc(c.company)}</b>: ${esc(clip(b.reason, 600))}</p><p>Reply to this email if you have questions.</p>`));
      return out({ ok: true });
    }
    if (b.action === "feedback_list") {
      const { data } = await sb.from("portal_feedback").select("*, companies(name,kind)").order("created_at", { ascending: false }).limit(500);
      const all = (data || []).flatMap((x: any) => x.shots || []);
      const urls: Record<string, string> = {};
      if (all.length) { const { data: sg } = await sb.storage.from("feedback-shots").createSignedUrls(all, 3600); (sg || []).forEach((x: any) => { if (x.signedUrl) urls[x.path] = x.signedUrl; }); }
      return out({ feedback: (data || []).map((x: any) => ({ ...x, shot_urls: (x.shots || []).map((p: string) => urls[p]).filter(Boolean) })) });
    }
    if (b.action === "feedback_set") {
      if (!["new", "planned", "later", "done", "declined"].includes(b.status)) return out({ error: "Bad status" }, 400);
      const pr = Number(b.priority); 
      await sb.from("portal_feedback").update({ status: b.status, admin_note: clip(b.note, 1000) || null, priority: Number.isFinite(pr) && pr > 0 ? Math.round(pr) : null }).eq("id", b.id);
      return out({ ok: true });
    }
    if (b.action === "feedback_digest") return out(await feedbackDigest(who));
    if (b.action === "reward_applied") { await sb.from("video_rewards").update({ applied: true }).eq("id", b.id); return out({ ok: true }); }
    return out({ error: "Unknown action" }, 400);
  } catch (e) {
    console.log("LEARN ERROR " + (e as Error).message);
    return out({ error: (e as Error).message }, 500);
  }
});
