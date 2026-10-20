// FixAFlood API — Cloudflare Worker
// Endpoints: POST /api/assess  (requires contact + consent; runs AI assessment, routes lead, forwards to n8n)
//            POST /api/followup
// Secrets:  ANTHROPIC_API_KEY, N8N_WEBHOOK_URL   Vars: SITE_URL, ALLOWED_ORIGIN, MODEL

export default {
  async fetch(req, env) {
    const cors = { "access-control-allow-origin": env.ALLOWED_ORIGIN || "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "content-type": "application/json" } });
    try {
      if (req.method === "POST" && url.pathname === "/api/assess") return json(await assess(await req.json(), env));
      if (req.method === "POST" && url.pathname === "/api/upload-video") return json(await uploadVideo(req, env));
      if (req.method === "GET" && url.pathname.startsWith("/api/video/")) return serveVideo(url.pathname.slice(11), env);
      if (req.method === "POST" && url.pathname === "/api/followup") return json(await followup(await req.json(), env));
      return json({ error: "not_found" }, 404);
    } catch (e) { return json({ error: e.message || "server_error" }, e.status || 500); }
  }
};

const bad = m => Object.assign(new Error(m), { status: 400 });

async function uploadVideo(req, env) {
  if (!env.VIDEOS) return { error: "video storage not configured" };
  const type = req.headers.get("content-type") || "";
  const size = Number(req.headers.get("content-length") || 0);
  if (!type.startsWith("video/")) return { error: "not a video" };
  if (size > 100 * 1048576) return { error: "video too large" };
  const key = new Date().toISOString().slice(0, 10) + "/" + crypto.randomUUID();
  await env.VIDEOS.put(key, req.body, { httpMetadata: { contentType: type } });
  return { key };
}

async function serveVideo(key, env) {
  // Keys are unguessable UUIDs and are only shared inside the lead sent to n8n.
  const obj = env.VIDEOS && await env.VIDEOS.get(decodeURIComponent(key));
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType || "video/mp4", "cache-control": "private, max-age=3600" } });
}

async function assess(p, env) {
  const c = p.contact || {};
  if (!c.firstName || !c.lastName || (c.phone || "").replace(/\D/g, "").length < 10 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email || "") || c.consent !== true) throw bad("contact_and_consent_required");
  if (!["water", "fire", "mold"].includes(p.damageType)) throw bad("invalid_damage_type");
  if (!/^\d{5}$/.test(p.zip || "")) throw bad("invalid_zip");

  const routing = await route(p.zip, env);
  let assessment;
  try { assessment = await claudeAssess(p, env); }
  catch (e) { assessment = { urgency: "urgent", urgency_reason: "We couldn't complete the full assessment, but a pro will review your details.", headline: "", do_now: [], avoid: [], likely_causes: [] }; }
  try {
    const est = await price(assessment, p.zip, env);
    assessment.cost_low = est.cost_low; assessment.cost_high = est.cost_high;
    assessment.cost_note = "Mitigation estimate (" + est.region + " pricing) for water removal, drying, cleaning and containment. " + (assessment.scope_note || "") + " Repairs and rebuild are separate.";
    assessment._estimate = est;
  } catch (e) { assessment.cost_low = 0; assessment.cost_high = 0; }

  const score = scoreLead(p, assessment);
  const leadId = "FAF-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + crypto.randomUUID().slice(0, 4).toUpperCase();
  const lead = {
    leadId, createdAt: new Date().toISOString(), source: "fixaflood.com", page: p.page,
    damageType: p.damageType, answers: p.answers, description: p.description, zip: p.zip, photoCount: (p.photos || []).length, videoUrl: p.videoKey ? (env.API_URL || "").replace(/\/$/, "") + "/api/video/" + p.videoKey : null,
    contact: c, ip: undefined,
    routing: { territoryId: routing.territoryId, territory: routing.territory, providerSlug: routing.provider?.slug || null, providerName: routing.provider?.name || null },
    assessment: { urgency: assessment.urgency, headline: assessment.headline, serviceNeeded: assessment.service_needed, jobSize: assessment.job_size, costLow: assessment.cost_low, costHigh: assessment.cost_high, summary: assessment.lead_summary, estimate: assessment._estimate || null, scope: assessment.scope || null },
    score
  };
  if (env.N8N_WEBHOOK_URL) {
    await fetch(env.N8N_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...lead, photos: p.photos || [] }) }).catch(() => {});
  }
  const pub = routing.provider ? { name: routing.provider.name, blurb: routing.provider.blurb, response: routing.provider.response } : null;
  const { _estimate, scope, ...publicAssessment } = assessment;
  return { leadId, routing: { territory: routing.territory, provider: pub }, assessment: publicAssessment };
}

async function route(zip, env) {
  const base = (env.SITE_URL || "").replace(/\/$/, "");
  const [t, pr] = await Promise.all([fetch(base + "/data/territories.json").then(r => r.json()), fetch(base + "/data/providers.json").then(r => r.json())]);
  const hit = t.territories.find(x => x.zip3.includes(zip.slice(0, 3)));
  if (!hit) return { territoryId: null, territory: "Unassigned ZIP3 " + zip.slice(0, 3), provider: null };
  return { territoryId: hit.id, territory: hit.name, provider: hit.provider ? pr[hit.provider] : null };
}

function scoreLead(p, a) {
  let s = ({ emergency: 40, urgent: 30, soon: 18, monitor: 8 })[a.urgency] || 15;
  s += ({ large: 30, medium: 20, small: 10 })[a.job_size] || 15;
  const role = p.answers?.role, ins = p.answers?.insurance;
  if (role === "Owner" || role === "Property manager") s += 10;
  if (ins === "Yes") s += 10; else if (ins === "Not sure") s += 4;
  if ((p.photos || []).length || (p.frames || []).length) s += 5;
  if (p.videoKey) s += 5;
  if (p.contact?.address) s += 5;
  s = Math.min(100, s);
  return { points: s, tier: s >= 75 ? "A" : s >= 50 ? "B" : "C" };
}

const SYSTEM = `You are a senior IICRC-certified restoration estimator triaging homeowner requests for FixAFlood, covering water damage, fire and smoke damage, and mold. Safety first: electrical hazards, structural/ceiling collapse, Category 3 (sewage) water, re-entering fire-damaged structures, and mold exposure for sensitive occupants. Plain language for a stressed homeowner. Guidance only, never a guarantee or a substitute for inspection. urgency: emergency = act within hours; urgent = within 24h; soon = within days; monitor = minor.`;

const SCOPE_ITEMS = "L_TECH (hours), L_REMED (hours, mold/Cat 3/fire soot work), L_HAZ (hours, only if hazmat suspected), L_SUP (hours), L_PM (hours), EQ_AM_AX (air mover-days), EQ_DEHU_161 (dehumidifier-days), EQ_AFS_1000 (air scrubber-days), EQ_HEPA_VAC (HEPA vac-days), PPE_TYVEK (each), SUP_POLY_6MIL (rolls), SUP_ZIPPER (each), SUP_BAG6 (each), CHEM_ANTIMIC (square feet)";

const SHAPE = `Do NOT give dollar amounts. Instead estimate the likely mitigation scope as quantities of these price-list items (omit items that don't apply): ${SCOPE_ITEMS}. Typical drying is 3-5 days; roughly 1 air mover per 50-70 SF of wet floor plus wall linear footage, 1 dehumidifier per 3-5 air movers.
Respond with ONLY a JSON object:
{"urgency":"emergency|urgent|soon|monitor","urgency_reason":"1-2 sentences","headline":"one-sentence summary","likely_causes":[{"cause":"short","likelihood":"high|medium|low"}],"do_now":["3-6 steps, safest first"],"avoid":["2-4 don'ts"],"service_needed":"string","job_size":"small|medium|large","affected_sf_estimate":0,"scope":{"ITEM_ID":quantity},"scope_note":"what the scope assumes and what would change it (e.g. demolition, rebuild, contents not included)","insurance_note":"1-2 sentences","lead_summary":"2-3 sentence technician-facing dispatch summary"}`;

async function price(assessment, zip, env) {
  const base = (env.SITE_URL || "").replace(/\/$/, "");
  const P = await fetch(base + "/data/pricing.json").then(r => r.json());
  const z3 = zip.slice(0, 3);
  const region = P.regions.find(r => r.zip3.includes(z3)) || P.default_region;
  let subtotal = 0; const lines = [];
  for (const [id, qtyRaw] of Object.entries(assessment.scope || {})) {
    const it = P.items[id]; const qty = Number(qtyRaw);
    if (!it || !(qty > 0)) continue;
    const total = qty * it.price * region.factor;
    subtotal += total;
    lines.push({ id, desc: it.desc, qty: Math.round(qty * 100) / 100, unit: it.unit, unitPrice: Math.round(it.price * region.factor * 100) / 100, total: Math.round(total) });
  }
  const mid = Math.max(P.minimum, subtotal);
  return { region: region.name, factor: region.factor, lines, subtotal: Math.round(subtotal),
    cost_low: Math.round(Math.max(P.minimum, mid * P.range.low) / 50) * 50,
    cost_high: Math.round(Math.max(P.minimum, mid * P.range.high) / 50) * 50 };
}

async function claude(env, messages, max = 1500) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: env.MODEL || "claude-sonnet-4-5", max_tokens: max, system: SYSTEM, messages })
  });
  if (!r.ok) throw new Error("ai_" + r.status);
  const d = await r.json();
  return d.content.filter(b => b.type === "text").map(b => b.text).join("");
}

async function claudeAssess(p, env) {
  const details = `Damage type: ${p.damageType}\nTriage answers: ${JSON.stringify(p.answers)}\nHomeowner description: ${p.description}\nZIP: ${p.zip}\n\n${SHAPE}`;
  const imgs = [...(p.photos || []).slice(0, 6), ...(p.frames || []).slice(0, 6)];
  const content = [...imgs.map(b64 => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } })), { type: "text", text: ((p.frames || []).length ? "The last " + Math.min(6, p.frames.length) + " images are frames sampled in order from a walkthrough video of the damage. " : "") + details }];
  const text = await claude(env, [{ role: "user", content }]);
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

async function followup(p, env) {
  if (!p.question || p.question.length > 1000) throw bad("invalid_question");
  const text = await claude(env, [{ role: "user", content: `Context. Damage: ${p.damageType}. Answers: ${JSON.stringify(p.answers)}. Description: ${p.description}. Prior assessment: ${JSON.stringify(p.assessment)}.\n\nHomeowner's follow-up question: ${p.question}\n\nAnswer in 2-5 plain sentences. If it needs an on-site inspection, say so.` }], 600);
  return { answer: text.trim() };
}
