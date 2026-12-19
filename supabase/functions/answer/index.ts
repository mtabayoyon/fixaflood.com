// FixAFlood Edge Function: answer (the answering agent)
// Talks with homeowners 24/7 on the website chat and by text message, asks the intake questions, then creates the
// lead through the "directory" function's water_lead action, so screening and routing work exactly like website leads.
//
// Web chat:  POST {action:"chat", session, message, page}  -> {reply, leadId?}
// Texts:     Twilio Messaging webhook (A message comes in -> HTTP POST) to
//            https://<project>.supabase.co/functions/v1/answer?channel=sms   (replies with TwiML)
// Calls:     Twilio Voice webhook (A call comes in -> HTTP POST) to
//            https://<project>.supabase.co/functions/v1/answer?channel=voice
//            The caller keys in their ZIP; the call rings the exclusive provider for that area, else verified claimed
//            listings, else unclaimed listings (one at a time, 20 seconds each), else CALL_FALLBACK_PHONE. Logged in call_log.
//            Website "call" links can dial +1855...,,94952 so the ZIP is entered for them.
//
// Secrets (Supabase > Edge Functions > Secrets, shared with "directory"):
//   ANTHROPIC_API_KEY (required), ANTHROPIC_ANSWER_MODEL (optional, default claude-haiku-5-5),
//   TWILIO_AUTH_TOKEN (required for texts: checks every text really came from Twilio),
//   ANSWER_PHONE (optional, the number shown to customers, default 1-855-696-2331).
//   CALL_FALLBACK_PHONE (optional, rings when no provider answers or the ZIP has none).
// Deploy with "Verify JWT" turned OFF (the website and Twilio call it without a login).
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODEL = Deno.env.get("ANTHROPIC_ANSWER_MODEL") || "claude-haiku-5-5";
const TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const PHONE = Deno.env.get("ANSWER_PHONE") || "1-855-696-2331";
const FN_URL = URL_.replace(/\/$/, "") + "/functions/v1/answer";
const SMS_URL = FN_URL + "?channel=sms";
const FALLBACK = Deno.env.get("CALL_FALLBACK_PHONE") || "";
const MAX_TURNS = 30;          // per conversation
const MAX_NEW_PER_IP = 8;      // new chat conversations per connection per hour
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" } as Record<string, string>)[c]);
const twiml = (msg: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${msg ? `<Message>${xml(msg)}</Message>` : ""}</Response>`, { headers: { "Content-Type": "text/xml" } });
const clip = (s: unknown, n = 300) => String(s ?? "").trim().slice(0, n);
const digits = (p: string) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };
const db = () => createClient(URL_, SERVICE, { auth: { persistSession: false } });

const SYSTEM = (channel: string, phone: string) => `You are the FixAFlood answering assistant. FixAFlood connects homeowners and businesses with local water damage restoration companies, 24 hours a day. You are talking with someone by ${channel === "sms" ? "text message, so keep every reply short (1 to 3 sentences, no lists, no formatting)" : "website chat, so keep replies short and friendly (1 to 4 sentences)"}.

Your job: understand their problem, give brief safety advice when it matters, collect the intake details, and create the request so a local company calls them back.

People reaching out are usually in a hurry, so get the callback details first and save the request right away. Ask one or two questions at a time, skipping anything they already told you:
1. Their first and last name.
2. The property's street address and ZIP code.
3. The best phone number${channel === "sms" ? " (you already have the number they're texting from; just confirm it's the best one)" : ""}.${channel === "chat" ? " In the same message, say: \"A local restoration company and FixAFlood will call or text you at this number about this request. OK?\" Their yes is their permission." : ""}
4. What kind of problem it is (burst pipe, leak, flood, sewage backup, roof leak, appliance, etc.), if they haven't said.
As soon as you have their name, phone, ZIP and the kind of problem${channel === "chat" ? " and their OK to be contacted" : " (they gave permission by texting us)"}, call create_request right away, before asking anything else. Then tell them the request is in, a local company will call them shortly, and give the reference number.
After that, keep going only if they're willing: ask whether water is still coming in, clean water, gray water or sewage, how many rooms are wet, home or business and own or rent, insurance company and claim number, access notes (gate code, pets), and a good time for the inspection. Call add_details with whatever they tell you, as you go. If they stop answering, that's fine: the request is already in.
Don't promise an exact arrival time or a price. Never say which company it is.

Safety: if water is near outlets, a ceiling is sagging, or there's sewage, tell them to stay clear, turn off power to the area only if it's safe, and shut off the main water valve if a pipe burst. If anyone is in danger (fire, gas smell, electrical sparking, structural collapse), tell them to call 911 first.

Mold-only questions with no water event: say FixAFlood also connects people with mold inspectors at https://fixaflood.com/mold-inspectors/ and stop there.
Off-topic, sales pitches, job seekers, or companies asking for leads: politely say this line is for people with water damage, and companies can list themselves at https://fixaflood.com/near-me/.
If they want a person, say they can call ${PHONE}.
Never ask for card numbers, Social Security numbers, or passwords. Don't make up facts about pricing, coverage, or timing. Plain words only.`;

const TOOLS = [{
  name: "create_request",
  description: "Create the water damage request as soon as you have name, phone, ZIP, the kind of problem, and permission to contact them. Call it only once per conversation.",
  input_schema: {
    type: "object",
    properties: {
      first_name: { type: "string" }, last_name: { type: "string" },
      phone: { type: "string", description: "10-digit US phone" }, email: { type: "string" },
      zip: { type: "string" }, address: { type: "string" },
      damage_type: { type: "string", description: "Short label, e.g. Burst pipe, Roof leak, Sewage backup, Appliance leak, Flood" },
      description: { type: "string", description: "What happened, in their words, plus key details (when, still leaking, water type, rooms/area)" },
      property: { type: "string", description: "Home or business; owner or renter" },
      insurance: { type: "string", description: "Insurance plan, company and claim number if given" },
      access: { type: "string", description: "Gate code, lockbox, pets, parking" },
      inspection_time: { type: "string", description: "When they'd like the inspection" },
      urgent: { type: "boolean", description: "Water still coming in, sewage, or electrical risk" },
    },
    required: ["first_name", "phone", "zip", "damage_type", "description"],
  },
}, {
  name: "add_details",
  description: "Add details to the request already created in this conversation: water still coming in, water type, rooms wet, property, insurance, access, inspection time. Call it each time they give more details.",
  input_schema: { type: "object", properties: {
    details: { type: "string", description: "The new details, in plain words" },
    insurance: { type: "string" }, access: { type: "string" }, inspection_time: { type: "string" }, property: { type: "string" },
    urgent: { type: "boolean" } }, required: ["details"] },
}];

async function claude(system: string, messages: any[]) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 600, system, tools: TOOLS, messages }),
  });
  if (!r.ok) throw new Error("Claude " + r.status + ": " + (await r.text()).slice(0, 200));
  return await r.json();
}
const textOf = (j: any) => (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();

// Hands the finished intake to the directory function, so screening, routing, emails and the Pro Portal all work as usual.
async function createLead(x: any, channel: string, ip: string | null, page: string) {
  const answers: Record<string, string> = { Channel: channel === "sms" ? "Text message (answering agent)" : "Website chat (answering agent)" };
  if (x.property) answers["Property"] = clip(x.property, 200);
  if (x.insurance) answers["Insurance"] = clip(x.insurance, 300);
  if (x.access) answers["Access / gate code"] = clip(x.access, 300);
  if (x.inspection_time) answers["Inspection time wanted"] = clip(x.inspection_time, 200);
  if (x.urgent) answers["Urgent"] = "Yes: water still coming in, sewage, or electrical risk";
  const r = await fetch(URL_.replace(/\/$/, "") + "/functions/v1/directory", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + SERVICE, ...(ip ? { "x-forwarded-for": ip } : {}) },
    body: JSON.stringify({
      action: "water_lead", zip: clip(x.zip, 10), damageType: clip(x.damage_type, 60), description: clip(x.description, 3000),
      page: page || (channel === "sms" ? "sms" : "chat"), ms: 60000, answers,
      contact: { firstName: clip(x.first_name, 80), lastName: clip(x.last_name, 80), phone: clip(x.phone, 40), email: clip(x.email, 200), address: clip(x.address, 200),
        consent: true, consentAt: new Date().toISOString() + (channel === "sms" ? " (texted in)" : " (agreed in chat)") },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.leadId) throw new Error("directory " + r.status + ": " + JSON.stringify(j).slice(0, 200));
  return { code: j.leadId as string, token: String(j.token || "") };
}

async function addDetails(code: string, token: string, x: any) {
  const answers: Record<string, string> = {};
  if (x.property) answers["Property"] = clip(x.property, 200);
  if (x.insurance) answers["Insurance"] = clip(x.insurance, 300);
  if (x.access) answers["Access / gate code"] = clip(x.access, 300);
  if (x.inspection_time) answers["Inspection time wanted"] = clip(x.inspection_time, 200);
  if (x.urgent) answers["Urgent"] = "Yes: water still coming in, sewage, or electrical risk";
  const r = await fetch(URL_.replace(/\/$/, "") + "/functions/v1/directory", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + SERVICE },
    body: JSON.stringify({ action: "water_lead_more", leadId: code, token, answers, description: clip(x.details, 2000) }) });
  return r.ok;
}

async function converse(channel: "chat" | "sms", key: string, msg: string, ip: string | null, page: string, smsFrom?: string) {
  const sb = db();
  const fresh = new Date(Date.now() - (channel === "sms" ? 24 : 6) * 36e5).toISOString();
  let { data: conv } = await sb.from("answer_conversations").select("*").eq("channel", channel).eq("session_key", key).gte("updated_at", fresh).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (!conv) {
    if (channel === "chat" && ip) {
      const { count } = await sb.from("answer_conversations").select("id", { count: "exact", head: true }).eq("client_ip", ip).gte("started_at", new Date(Date.now() - 36e5).toISOString());
      if ((count || 0) >= MAX_NEW_PER_IP) return { reply: `We're getting a lot of messages right now. Please call ${PHONE} and we'll help you right away.` };
    }
    const { data } = await sb.from("answer_conversations").insert({ channel, session_key: key, client_ip: ip, page: page || null }).select("*").single();
    conv = data;
  }
  if (conv.turns >= MAX_TURNS) return { reply: `Thanks for your patience. To keep things moving, please call ${PHONE}.${conv.lead_code ? " Your reference number is " + conv.lead_code + "." : ""}` };

  const history: any[] = [...(conv.messages || []), { role: "user", content: msg }];
  let system = SYSTEM(channel, PHONE);
  if (smsFrom) system += `\n\nThey are texting from ${smsFrom}.`;
  if (conv.lead_code) system += `\n\nThe request is already created (reference ${conv.lead_code}). Don't create another one. Keep asking the follow-up questions if they're willing, and call add_details with what they tell you.`;

  let reply = "", leadCode = conv.lead_code || null, leadToken = conv.lead_token || null;
  if (!ANTHROPIC) reply = `Thanks for reaching out to FixAFlood. Please call ${PHONE} and we'll get help to you right away.`;
  else {
    const j = await claude(system, history);
    reply = textOf(j);
    const use = (j.content || []).find((c: any) => c.type === "tool_use" && c.name === "create_request");
    const more = (j.content || []).find((c: any) => c.type === "tool_use" && c.name === "add_details");
    if (use && !leadCode) {
      let result: string;
      try { const made = await createLead(use.input, channel, ip, page); leadCode = made.code; leadToken = made.token; result = "Created. Reference number " + leadCode + "."; }
      catch (e) { console.log("LEAD FAILED: " + (e as Error).message); result = `It didn't go through. Ask them to call ${PHONE}.`; }
      const j2 = await claude(system, [...history, { role: "assistant", content: j.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: use.id, content: result }] }]);
      reply = textOf(j2) || (leadCode ? `You're all set. A local company will call you shortly. Your reference number is ${leadCode}.` : `Please call ${PHONE} so we can help you right away.`);
    } else if (use && leadCode) {
      if (!reply) reply = `Your request is already in (reference ${leadCode}). A local company will call you shortly.`;
    } else if (more && leadCode && leadToken) {
      const ok = await addDetails(leadCode, leadToken, more.input).catch(() => false);
      if (!reply) { const j2 = await claude(system, [...history, { role: "assistant", content: j.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: more.id, content: ok ? "Added to the request." : "Noted." }] }]); reply = textOf(j2); }
    }
  }
  if (!reply) reply = `Sorry, I didn't catch that. Can you tell me what happened?`;
  if (channel === "sms" && reply.length > 640) reply = reply.slice(0, 637) + "...";

  await sb.from("answer_conversations").update({
    messages: [...history, { role: "assistant", content: reply }].slice(-60), turns: conv.turns + 1, lead_code: leadCode, lead_token: leadToken, updated_at: new Date().toISOString(),
  }).eq("id", conv.id);
  return { reply, leadId: leadCode && !conv.lead_code ? leadCode : undefined };
}

// Twilio signs every webhook: base64(HMAC-SHA1(auth token, url + sorted key/value pairs)).
async function twilioOk(sig: string, params: URLSearchParams, signedUrl = SMS_URL) {
  if (!TW_TOKEN || !sig) return false;
  const keys = [...new Set([...params.keys()])].sort();
  const data = signedUrl + keys.map((k) => k + params.getAll(k).join("")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TW_TOKEN), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...mac)) === sig;
}

// ---------- Calls: ZIP -> exclusive provider, else claimed listings, else unclaimed listings ----------
const e164 = (p: string) => { const d = digits(p); return d.length === 10 ? "+1" + d : ""; };
const vr = (body: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { "Content-Type": "text/xml" } });
const say = (t: string) => `<Say voice="Polly.Joanna">${xml(t)}</Say>`;
const vurl = (q: Record<string, string | number>) => xml(FN_URL + "?channel=voice&" + Object.entries(q).map(([k, v]) => k + "=" + encodeURIComponent(String(v))).join("&"));

async function callTargets(sb: any, zip: string) {
  const out: { company: string; phone: string; tier: string; listing_id?: string }[] = [];
  const add = (company: string, phone: string, tier: string, listing_id?: string) => { const p = e164(phone); if (p && !out.some((x) => x.phone === p)) out.push({ company: company || "Provider", phone: p, tier, ...(listing_id ? { listing_id } : {}) }); };
  const { data: zm } = await sb.from("zip3_territory").select("territory_slug,km").eq("zip3", zip.slice(0, 3)).maybeSingle();
  const { data: t } = zm ? await sb.from("territories").select("*").eq("slug", zm.territory_slug).maybeSingle() : { data: null };
  if (t && (t.status === "sold" || t.status === "house")) {
    let phone = t.contact_phone || "";
    if (!phone && t.exclusive_company_id) { const { data: co } = await sb.from("companies").select("*").eq("id", t.exclusive_company_id).maybeSingle(); phone = co?.phone || co?.business_phone || ""; }
    add(t.company_name, phone, "exclusive");
  }
  if (!out.length && t && (zm?.km ?? 999) <= 100) {
    const { data: claims } = await sb.from("form_submissions").select("company,phone,data").eq("kind", "directory_claim").eq("status", "Verified").eq("territory_slug", t.slug).limit(10);
    for (const c of claims || []) if (c.data?.service !== "mold" && out.length < 3) add(c.company, c.data?.business_phone || c.phone, "claimed");
  }
  if (!out.length && t && (zm?.km ?? 999) <= 100) {
    const { data: cs } = await sb.from("water_contacts").select("listing_id,company,phone").eq("territory_slug", t.slug).not("phone", "is", null).is("unsubscribed_at", null).order("rank").limit(6);
    for (const c of cs || []) if (out.length < 3) add(c.company, c.phone, "unclaimed", c.listing_id);
  }
  return { slug: t?.slug || null, place: t ? t.city + ", " + t.state : "", targets: out };
}

// After the line rings an unclaimed listing, the directory function emails that company a link to its
// listing and a claim link (at most once a week), and texts it too once Twilio has approved toll-free texting.
async function callNotice(sb: any, x: any, status: string, zip: string) {
  if (!x?.listing_id || x.tier !== "unclaimed") return;
  try {
    const { data: sec } = await sb.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
    if (!sec) return;
    await Promise.race([
      fetch(URL_.replace(/\/$/, "") + "/functions/v1/directory", { method: "POST", headers: { "Content-Type": "application/json", "x-cron-secret": sec.value },
        body: JSON.stringify({ action: "call_notice", listing_id: x.listing_id, status, zip }) }),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
  } catch (e) { console.log("call notice failed: " + (e as Error).message); }
}

function dialNext(log: any, i: number): string {
  const targets = log.targets || [];
  if (i < targets.length) {
    const x = targets[i];
    return (`<Dial timeout="20" action="${vurl({ step: "next", id: log.id, i: i + 1 })}"><Number url="${vurl({ step: "whisper", zip: log.zip || "" })}">${xml(x.phone)}</Number></Dial>`);
  }
  const fb = e164(FALLBACK);
  if (fb && i === targets.length) return (`<Dial timeout="25" action="${vurl({ step: "next", id: log.id, i: i + 1 })}">${xml(fb)}</Dial>`);
  return (say("Sorry, no one is available to take your call right now. Please text this number with your ZIP code and what happened, and we will get a local company to call you back. Goodbye.") + "<Hangup/>");
}

async function voice(sb: any, url: URL, p: URLSearchParams) {
  const step = url.searchParams.get("step") || "start", sid = clip(p.get("CallSid"), 64);
  if (step === "whisper") {
    const z = (url.searchParams.get("zip") || "").split("").join(" ");
    return vr(say("FixAFlood customer call" + (z ? ", ZIP code " + z : "") + ". Connecting now."));
  }
  if (step === "start") {
    const tries = Number(url.searchParams.get("t") || 0);
    if (tries >= 2) {
      const { data: log } = await sb.from("call_log").insert({ call_sid: sid, caller: digits(p.get("From") || ""), tier: "none", targets: [], status: "no zip" }).select("*").single();
      return vr(dialNext(log, 0));
    }
    return vr(`<Gather input="dtmf" numDigits="5" timeout="7" action="${vurl({ step: "zip" })}">${say(tries ? "Please enter the 5 digit ZIP code where the damage is." : "Thanks for calling FixAFlood, 24 hour water damage help. Please enter the 5 digit ZIP code where the damage is, and we'll connect you to a local restoration company.")}</Gather><Redirect>${vurl({ step: "start", t: tries + 1 })}</Redirect>`);
  }
  if (step === "zip") {
    const zip = digits(p.get("Digits") || "").slice(0, 5);
    if (zip.length !== 5) return vr(`<Redirect>${vurl({ step: "start", t: 1 })}</Redirect>`);
    const r = await callTargets(sb, zip);
    const { data: log } = await sb.from("call_log").insert({ call_sid: sid, caller: digits(p.get("From") || ""), zip, territory_slug: r.slug, tier: r.targets[0]?.tier || "none", targets: r.targets, status: r.targets.length ? "ringing" : "no provider" }).select("*").single();
    const lead = r.targets.length ? say("Thanks. Connecting you to a local restoration company" + (r.place ? " near " + r.place : "") + " now. Please hold.") : "";
    return vr(lead + dialNext(log, 0));
  }
  if (step === "next") {
    const id = url.searchParams.get("id") || "", i = Number(url.searchParams.get("i") || 0), st = clip(p.get("DialCallStatus"), 30);
    const { data: log } = await sb.from("call_log").select("*").eq("id", id).maybeSingle();
    if (!log) return vr("<Hangup/>");
    const prev = (log.targets || [])[i - 1] || { company: "Fallback line", phone: FALLBACK };
    const attempts = [...(log.attempts || []), { company: prev.company, status: st, seconds: Number(p.get("DialCallDuration") || 0) }];
    await callNotice(sb, (log.targets || [])[i - 1], st, log.zip || "");
    if (st === "completed") {
      await sb.from("call_log").update({ attempts, status: "connected", connected_to: prev.company, updated_at: new Date().toISOString() }).eq("id", id);
      return vr("<Hangup/>");
    }
    await sb.from("call_log").update({ attempts, status: i >= (log.targets || []).length + (e164(FALLBACK) ? 1 : 0) ? "missed" : "ringing", updated_at: new Date().toISOString() }).eq("id", id);
    return vr(dialNext(log, i));
  }
  return vr("<Hangup/>");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  const url = new URL(req.url);
  try {
    if (url.searchParams.get("channel") === "voice") {
      const params = new URLSearchParams(await req.text());
      if (!(await twilioOk(req.headers.get("x-twilio-signature") || "", params, FN_URL + url.search))) { console.log("CALL REJECTED: bad or missing Twilio signature"); return new Response("Forbidden", { status: 403 }); }
      return await voice(db(), url, params);
    }
    if (url.searchParams.get("channel") === "sms") {
      const params = new URLSearchParams(await req.text());
      if (!(await twilioOk(req.headers.get("x-twilio-signature") || "", params))) { console.log("SMS REJECTED: bad or missing Twilio signature"); return new Response("Forbidden", { status: 403 }); }
      const from = digits(params.get("From") || ""), body = clip(params.get("Body"), 1500);
      if (from.length !== 10 || !body) return twiml("");
      if (/^(stop|stopall|unsubscribe|cancel|end|quit|start|help)$/i.test(body)) return twiml(""); // Twilio handles opt-out keywords
      const r = await converse("sms", from, body, null, "sms", from);
      return twiml(r.reply);
    }
    const b = await req.json().catch(() => ({}));
    if (b.action !== "chat") return out({ error: "Unknown action" }, 400);
    const session = clip(b.session, 64).replace(/[^A-Za-z0-9-]/g, ""), msg = clip(b.message, 1500);
    if (session.length < 16 || !msg) return out({ error: "Missing message." }, 400);
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null;
    return out(await converse("chat", session, msg, ip, clip(b.page, 500)));
  } catch (e) {
    console.log("ANSWER ERROR: " + (e as Error).message);
    const msg = `Sorry, something went wrong on our end. Please call ${PHONE} and we'll help you right away.`;
    if (url.searchParams.get("channel") === "voice") return vr(e164(FALLBACK) ? `<Dial>${xml(e164(FALLBACK))}</Dial>` : say("Sorry, something went wrong. Please call back in a minute.") + "<Hangup/>");
    return url.searchParams.get("channel") === "sms" ? twiml(msg) : out({ reply: msg });
  }
});
// fallback: CALL_FALLBACK_PHONE set to Allied's main line (Dec 2026).
