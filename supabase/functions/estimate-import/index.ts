// FixAFlood Edge Function: estimate-import
// Reads an estimate PDF (Xactimate, Symbility, a carrier's estimate or a contractor's own) and returns line items
// for the estimate writer, matched to the company's price list where the item is clearly the same.
// POST {access_token, company_id, pdf_base64, filename}  ->  {lines:[{section,description,qty,unit,unit_price,item_code,matched}], meta}
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } });
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY") || "";
const MODEL = Deno.env.get("ANTHROPIC_IMPORT_MODEL") || "claude-sonnet-5-5";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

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
    if (!ANTHROPIC) return out({ error: "Import isn't set up yet." }, 500);
    const pdf = String(b.pdf_base64 || "").replace(/^data:application\/pdf;base64,/, "");
    if (!pdf || pdf.length < 100) return out({ error: "Choose a PDF estimate to import." }, 400);
    if (pdf.length > 24_000_000) return out({ error: "That PDF is too large (over about 18 MB). Export a smaller copy, or split it." }, 400);
    const { data: items } = await sb.from("price_items").select("item_code,category,description,unit").eq("company_id", b.company_id).eq("active", true).limit(2000);
    const catalog = (items || []).map((p: any) => `${p.item_code} | ${p.category || ""} | ${p.description} | ${p.unit || ""}`).join("\n");
    const tool = { name: "estimate", description: "Return every line item in the estimate.", input_schema: { type: "object", properties: {
      meta: { type: "object", properties: { source: { type: "string", description: "Xactimate, Symbility, carrier, contractor or other" }, insured: { type: "string" }, claim_number: { type: "string" }, carrier: { type: "string" }, price_list: { type: "string", description: "e.g. CASF8X_DEC26 if shown" }, total_rcv: { type: "number" }, notes: { type: "string" } } },
      lines: { type: "array", items: { type: "object", properties: {
        section: { type: "string", description: "Room or section heading the line is under" },
        description: { type: "string" }, qty: { type: "number" }, unit: { type: "string" },
        unit_price: { type: "number", description: "Unit price (Xactimate's 'Unit Price' / remove+replace combined price per unit). Not the line total." },
        source_code: { type: "string", description: "The estimate's own item code if shown, e.g. WTR DRYOUT" },
        item_code: { type: ["string", "null"], description: "item_code from the company's price list ONLY if it is clearly the same work and unit; otherwise null" } },
        required: ["description", "qty", "unit", "unit_price"] } } }, required: ["lines"] } };
    const prompt = `Extract every line item from this restoration/insurance estimate PDF, in order, keeping room/section headings. Skip subtotals, taxes, O&P lines, depreciation, summary pages and notes-only lines. Use the unit price (not the line total). Quantities and prices are numbers.\n\nFor each line, set item_code to a code from this company's price list ONLY when it's clearly the same work in the same unit; otherwise null.\n\nCompany price list (item_code | category | description | unit):\n${catalog.slice(0, 120000)}\n\nCall the estimate tool with the result.`;
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 32000, tools: [tool], tool_choice: { type: "auto" },
        messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }, { type: "text", text: prompt }] }] }) });
    if (!r.ok) { const t = await r.text(); console.log("IMPORT AI " + r.status + " " + t.slice(0, 400)); return out({ error: r.status === 413 ? "That PDF is too large to read in one go. Split it and import each part." : "We couldn't read that PDF. Try again, or export it again from Xactimate." }, 502); }
    const j = await r.json();
    const res = (j.content || []).find((c: any) => c.type === "tool_use")?.input;
    if (!res?.lines?.length) return out({ error: "We didn't find line items in that PDF. Is it the full estimate (not just the summary)?" }, 422);
    const codes = new Set((items || []).map((p: any) => p.item_code));
    const lines = res.lines.slice(0, 1500).map((l: any) => ({ section: String(l.section || "").slice(0, 120) || null, description: String(l.description || "").slice(0, 500),
      qty: Number(l.qty) || 0, unit: String(l.unit || "").slice(0, 12), unit_price: Math.round((Number(l.unit_price) || 0) * 100) / 100,
      source_code: l.source_code || null, item_code: l.item_code && codes.has(l.item_code) ? l.item_code : null }));
    return out({ lines, meta: res.meta || {}, matched: lines.filter((l: any) => l.item_code).length, truncated: j.stop_reason === "max_tokens" });
  } catch (e) {
    console.log("IMPORT ERROR " + (e as Error).message);
    return out({ error: (e as Error).message }, 500);
  }
});
