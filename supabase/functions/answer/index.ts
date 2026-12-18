// FixAFlood Edge Function: answer (the answering agent)
// Talks with homeowners 24/7 on the website chat and by text message, asks the intake questions, then creates the
// lead through the "directory" function's water_lead action, so screening and routing work exactly like website leads.
//
// Web chat:  POST {action:"chat", session, message, page}  -> {reply, leadId?}
// Texts:     Twilio Messaging webhook (A message comes in -> HTTP POST) to
//            https://<project>.supabase.co/functions/v1/answer?channel=sms   (replies with TwiML)
//
// Secrets (Supabase > Edge Functions > Secrets, shared with "directory"):
//   ANTHROPIC_API_KEY (required), ANTHROPIC_ANSWER_MODEL (optional, default claude-haiku-5-5),
//   TWILIO_AUTH_TOKEN (required for texts: checks every text really came from Twilio),
//   ANSWER_PHONE (optional, the number shown to customers, default 1-855-349-2356).
// Deploy with "Verify JWT" turned OFF (the website and Twilio call it without a login).
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODEL = Deno.env.get("ANTHROPIC_ANSWER_MODEL") || "claude-haiku-5-5";
const TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const PHONE = Deno.env.get("ANSWER_PHONE") || "1-855-349-2356";
const SMS_URL = URL_.replace(/\/$/, "") + "/functions/v1/answer?channel=sms";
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

Ask one or two questions at a time, in roughly this order, skipping anything they already told you:
1. What happened (burst pipe, leak, flood, sewage backup, roof leak, appliance, etc.) and when it started.
2. Is water still coming in? Is it clean water, gray water, or sewage? Roughly how many rooms or square feet are wet?
3. Home or business, and do they own or rent?
4. ZIP code and street address.
5. First and last name, and the best phone number${channel === "sms" ? " (you already have the number they're texting from; just confirm it's the best one)" : ""}. Email is optional.
6. Do they plan to use insurance? If yes, the insurance company and claim number if they have one.
7. Anything the crew needs to get in: gate code, lockbox, pets, parking.
8. When is a good time for the inspection visit (today, a time window, or as soon as possible)?
${channel === "chat" ? "9. Before you create the request, ask if it's OK for the local company and FixAFlood to call and text them about this request. Only create it if they say yes.\n" : ""}
When you have at least their name, phone, ZIP and what happened (and permission${channel === "chat" ? "" : ", which they gave by texting us"}), call create_request. Then tell them the request is in, a local company will call them shortly to confirm the inspection time, and give the reference number. Don't promise an exact arrival time or a price. Never say which company it is.

Safety: if water is near outlets, a ceiling is sagging, or there's sewage, tell them to stay clear, turn off power to the area only if it's safe, and shut off the main water valve if a pipe burst. If anyone is in danger (fire, gas smell, electrical sparking, structural collapse), tell them to call 911 first.

Mold-only questions with no water event: say FixAFlood also connects people with mold inspectors at https://fixaflood.com/mold-inspectors/ and stop there.
Off-topic, sales pitches, job seekers, or companies asking for leads: politely say this line is for people with water damage, and companies can list themselves at https://fixaflood.com/near-me/.
If they want a person, say they can call ${PHONE}.
Never ask for card numbers, Social Security numbers, or passwords. Don't make up facts about pricing, coverage, or timing. Plain words only.`;

const TOOLS = [{
  name: "create_request",
  description: "Create the water damage request once you have name, phone, ZIP, what happened, and permission to contact them. Call it only once per conversation.",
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
  return j.leadId as string;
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
  if (conv.lead_code) system += `\n\nThe request is already created (reference ${conv.lead_code}). Don't create another one. Answer follow-up questions; if they add details, say you've noted them for the company.`;

  let reply = "", leadCode = conv.lead_code || null;
  if (!ANTHROPIC) reply = `Thanks for reaching out to FixAFlood. Please call ${PHONE} and we'll get help to you right away.`;
  else {
    const j = await claude(system, history);
    reply = textOf(j);
    const use = (j.content || []).find((c: any) => c.type === "tool_use" && c.name === "create_request");
    if (use && !leadCode) {
      let result: string;
      try { leadCode = await createLead(use.input, channel, ip, page); result = "Created. Reference number " + leadCode + "."; }
      catch (e) { console.log("LEAD FAILED: " + (e as Error).message); result = `It didn't go through. Ask them to call ${PHONE}.`; }
      const j2 = await claude(system, [...history, { role: "assistant", content: j.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: use.id, content: result }] }]);
      reply = textOf(j2) || (leadCode ? `You're all set. A local company will call you shortly. Your reference number is ${leadCode}.` : `Please call ${PHONE} so we can help you right away.`);
    } else if (use && leadCode) {
      if (!reply) reply = `Your request is already in (reference ${leadCode}). A local company will call you shortly.`;
    }
  }
  if (!reply) reply = `Sorry, I didn't catch that. Can you tell me what happened?`;
  if (channel === "sms" && reply.length > 640) reply = reply.slice(0, 637) + "...";

  await sb.from("answer_conversations").update({
    messages: [...history, { role: "assistant", content: reply }].slice(-60), turns: conv.turns + 1, lead_code: leadCode, updated_at: new Date().toISOString(),
  }).eq("id", conv.id);
  return { reply, leadId: leadCode && !conv.lead_code ? leadCode : undefined };
}

// Twilio signs every webhook: base64(HMAC-SHA1(auth token, url + sorted key/value pairs)).
async function twilioOk(sig: string, params: URLSearchParams) {
  if (!TW_TOKEN || !sig) return false;
  const keys = [...new Set([...params.keys()])].sort();
  const data = SMS_URL + keys.map((k) => k + params.getAll(k).join("")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TW_TOKEN), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...mac)) === sig;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  const url = new URL(req.url);
  try {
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
    return url.searchParams.get("channel") === "sms" ? twiml(msg) : out({ reply: msg });
  }
});
