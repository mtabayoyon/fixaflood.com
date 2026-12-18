// FixAFlood Edge Function: gameplan
// Drafts sections of a company's business plan from the facts the portal sends (its numbers,
// vision and answers). The owner edits the draft; nothing is saved here.
// POST {access_token, company_id, section, facts}  ->  {text}
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODEL = Deno.env.get("ANTHROPIC_PLAN_MODEL") || Deno.env.get("ANTHROPIC_MODEL") || "claude-haiku-5-5";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const SECTIONS: Record<string, string> = {
  summary: "Executive summary: who the company is, what it does, where, the 1-year and 3-year targets, and the 2 or 3 things that will get it there. 120 to 180 words.",
  company: "Company overview: history, services and profit centers, service area and licenses or certifications. 100 to 160 words.",
  market: "Market and customers: the territories served, the ideal customer, who refers work, and the competition. 120 to 180 words.",
  marketing: "Marketing and sales plan: lead sources, referral partners and verticals, the sales process from first call to signed authorization, and targets. 120 to 200 words.",
  operations: "Operations plan: how jobs run from first visit to final invoice, equipment, systems and the weekly meeting rhythm. 120 to 180 words.",
  team: "Team and organization: current team, key seats, hires planned this year, and how people are trained and paid. 100 to 160 words.",
  financial: "Financial plan: last 12 months results from the facts, the 1-year and 3-year revenue and profit targets, what it takes in jobs per month to hit them, and any funding needs. Use the numbers given. 120 to 200 words.",
  risks: "Risks and how they are handled: the top 3 to 5 risks (for example lead flow, key people, cash flow, insurance carrier rules) and the plan for each. 100 to 160 words.",
};

async function member(token: string, companyId: string) {
  const { data: u } = await sb.auth.getUser(token);
  const email = u?.user?.email?.toLowerCase(); if (!email || !companyId) return false;
  const [{ data: m }, { data: co }, { data: staff }] = await Promise.all([
    sb.from("company_members").select("role").eq("company_id", companyId).ilike("email", email).maybeSingle(),
    sb.from("companies").select("id,owner_id").eq("id", companyId).maybeSingle(),
    sb.from("admins").select("role").ilike("email", email).maybeSingle()]);
  return !!co && (!!m || co.owner_id === u!.user!.id || !!staff);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    if (!(await member(String(b.access_token || ""), String(b.company_id || "")))) return out({ error: "Not allowed" }, 403);
    const goal = SECTIONS[String(b.section)]; if (!goal) return out({ error: "Unknown section" }, 400);
    if (!ANTHROPIC) return out({ error: "AI drafting isn't set up yet." }, 500);
    const facts = JSON.stringify(b.facts || {}).slice(0, 12000);
    const prompt = `You are helping the owner of a water damage restoration company write their business plan.\n\nWrite this section: ${goal}\n\nFacts about the company (use only these; where a fact is missing, write a short bracketed placeholder like [add your license number] instead of inventing it):\n${facts}\n\nRules: plain, direct business English in the company's voice ("we"), short paragraphs or a few bullet points, no hype, no exclamation marks, no headings, no markdown symbols other than "- " for bullets. Return only the section text.`;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 900, messages: [{ role: "user", content: prompt }] }),
    });
    if (!r.ok) { console.log("AI " + r.status + " " + (await r.text()).slice(0, 300)); return out({ error: "The AI draft didn't come back. Try again." }, 502); }
    const j = await r.json();
    const text = (j.content || []).map((c: any) => c.text || "").join("").trim();
    return out({ text });
  } catch (e) {
    console.log("GAMEPLAN ERROR " + (e as Error).message);
    return out({ error: (e as Error).message }, 500);
  }
});
