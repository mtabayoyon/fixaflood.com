(function(){
"use strict";
const CFG = window.FAF_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = n => "$" + Math.round(n).toLocaleString("en-US");
const chat = $("#chat"), composer = $("#composer"), box = $("#box");

const FLOWS = {
  water: { label:"water damage", qs:[
    {k:"problem", q:"What best describes it?", o:["Active leak","Burst pipe","Standing water / flooding","Ceiling or wall stain","Appliance leak","Sewage or toilet backup","Roof or storm leak"]},
    {k:"active", q:"Is water still coming in?", o:["Yes, right now","It stopped","I shut the water off","Not sure"]},
    {k:"started", q:"When did it start?", o:["Last few hours","Today","1–3 days ago","About a week ago","Longer / not sure"]},
    {k:"extent", q:"How much of the property is affected?", o:["One small area","One room","Several rooms","Multiple floors"]}]},
  fire: { label:"fire or smoke damage", qs:[
    {k:"problem", q:"What happened?", o:["House fire","Kitchen fire","Smoke damage only","Nearby wildfire smoke","Electrical fire"]},
    {k:"safe", q:"Has the fire department cleared the property?", o:["Yes","No / not yet","Fire department wasn't called"]},
    {k:"started", q:"When did it happen?", o:["Today","1–3 days ago","About a week ago","Longer ago"]},
    {k:"water", q:"Was water used to put it out?", o:["Yes, a lot (fire hoses)","Some (extinguisher / sprinklers)","No","Not sure"]},
    {k:"extent", q:"How much of the property is affected?", o:["One room","Several rooms","Whole property","Smoke odor throughout"]}]},
  mold: { label:"mold", qs:[
    {k:"problem", q:"What are you noticing?", o:["Visible mold growth","Musty smell, no visible mold","Mold after a past leak","Mold in bathroom or attic","Mold in HVAC / vents"]},
    {k:"size", q:"Roughly how big is the visible area?", o:["Smaller than a sheet of paper","Up to about 10 sq ft","Larger than 10 sq ft","Can't see it, just smell"]},
    {k:"source", q:"Is there a known water source?", o:["Yes, an active leak","A past leak or flood","High humidity / condensation","Not sure"]},
    {k:"health", q:"Is anyone in the home sensitive, such as kids, elderly, or someone with asthma?", o:["Yes","No","Prefer not to say"]}]}
};
const COMMON = [
  {k:"property", q:"What type of property is it?", o:["Single-family home","Condo or townhome","Apartment","Commercial building"]},
  {k:"role", q:"Are you the owner, a renter, or a property manager?", o:["Owner","Renter","Property manager"]},
  {k:"insurance", q:"Do you have property insurance?", o:["Yes","No","Not sure"]}
];

const S = { type:null, steps:[], i:0, answers:{}, description:"", zip:"", photos:[], frames:[], video:null };

function bot(html){ const d=document.createElement("div"); d.className="msg bot"; d.innerHTML=html; chat.appendChild(d); d.scrollIntoView({block:"end",behavior:"smooth"}); return d; }
function me(t){ const d=document.createElement("div"); d.className="msg me"; d.textContent=t; chat.appendChild(d); }
function opts(list, cb){ const w=document.createElement("div"); w.className="opts"; list.forEach(o=>{ const b=document.createElement("button"); b.type="button"; b.textContent=o; b.onclick=()=>{ w.remove(); me(o); cb(o); }; w.appendChild(b); }); chat.appendChild(w); }
let onText = null;
function ask(q, ph, cb){ bot(esc(q)); composer.hidden=false; box.placeholder=ph||"Type your answer…"; box.value=""; box.focus(); onText=cb; }
composer.addEventListener("submit", e=>{ e.preventDefault(); const v=box.value.trim(); if(!v) return;
  if(!onText){ // typed before picking Water / Fire / Mold, or while choosing an option: start (or restart) a flow from the text
    const t=/mold|mildew|musty|fungus/i.test(v)?"mold":/fire|smoke|soot|burn/i.test(v)?"fire":"water";
    box.value=""; S.pre=v;
    document.querySelectorAll("#types button").forEach(x=>x.setAttribute("aria-pressed", String(x.dataset.t===t)));
    start(t); return; }
  const cb=onText; onText=null; composer.hidden=true; me(v); cb(v); });
box.addEventListener("keydown", e=>{ if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); composer.requestSubmit(); } });

document.querySelectorAll("#types button").forEach(b=>b.onclick=()=>{
  document.querySelectorAll("#types button").forEach(x=>x.setAttribute("aria-pressed", String(x===b)));
  start(b.dataset.t);
});

function start(t){
  const pre=S.pre||""; S.pre="";
  chat.innerHTML=""; composer.hidden=true;
  Object.assign(S,{type:t,steps:[...FLOWS[t].qs,...COMMON],i:0,answers:{},description:"",zip:"",photos:[],frames:[],video:null,pretext:pre});
  if(pre) me(pre);
  Object.assign(S,{contact:null,lead:null});
  contactFirst();
}
// Contact first: the lead is saved and sent to a local pro the moment they give name, phone and address.
// The questions, description and photos come after and are added to the same lead.
function contactFirst(){
  const d=bot(`Let's get a local pro on your ${esc(FLOWS[S.type].label)}. Who should they call, and where's the property?
<form class="card" id="qlead" novalidate style="margin-top:10px;color:var(--ink)">
<div class="row"><div><label class="f" for="qfn">First name</label><input id="qfn" autocomplete="given-name"></div><div><label class="f" for="qln">Last name</label><input id="qln" autocomplete="family-name"></div></div>
<div class="row"><div><label class="f" for="qph">Mobile phone</label><input id="qph" type="tel" autocomplete="tel"></div><div><label class="f" for="qzip">ZIP code</label><input id="qzip" inputmode="numeric" maxlength="5" autocomplete="postal-code"></div></div>
<div style="margin-bottom:10px"><label class="f" for="qad">Street address</label><input id="qad" autocomplete="street-address"></div>
<div style="margin-bottom:10px"><label class="f" for="qem">Email (optional)</label><input id="qem" type="email" autocomplete="email"></div>
<label class="check"><input type="checkbox" id="qok"><span>By checking this box, I agree that FixAFlood and the independent restoration company serving my area may contact me by call or text, including automated means, at the number above about my request. Consent isn\'t a condition of purchase. Message and data rates may apply. I agree to the Terms and Privacy Policy.</span></label>
<p class="err" id="qerr"></p><button class="btn" style="width:100%">Have a local pro call me</button></form>`);
  d.style.maxWidth="100%";
  const f=d.querySelector("#qlead");
  f.onsubmit=async e=>{ e.preventDefault();
    const v=id=>f.querySelector("#"+id).value.trim(), err=f.querySelector("#qerr");
    if(!v("qfn")) return err.textContent="Enter your first name.";
    if(v("qph").replace(/\D/g,"").length<10) return err.textContent="Enter a 10-digit phone number.";
    if(!/^\d{5}$/.test(v("qzip"))) return err.textContent="Enter the 5-digit ZIP code of the property.";
    if(v("qem") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("qem"))) return err.textContent="That email doesn't look right, or leave it blank.";
    if(!f.querySelector("#qok").checked) return err.textContent="Check the box so the local pro can call or text you.";
    S.zip=v("qzip");
    S.contact={firstName:v("qfn"),lastName:v("qln"),phone:v("qph"),email:v("qem"),address:v("qad"),consent:true,consentAt:new Date().toISOString(),consentText:f.querySelector(".check span").textContent};
    f.querySelectorAll("input,button").forEach(x=>x.disabled=true); err.textContent="";
    let j={};
    try{ const r=await fetch(CFG.SUPABASE_URL.replace(/\/$/,"")+"/functions/v1/directory",{method:"POST",headers:{"content-type":"application/json",apikey:CFG.SUPABASE_KEY||""},
      body:JSON.stringify({action:"water_lead",quick:true,ms:Date.now()-T0,damageType:S.type,zip:S.zip,contact:S.contact,description:S.pretext||"",page:location.href})}); j=await r.json(); }catch(e){}
    if(!j.leadId){ f.querySelectorAll("input,button").forEach(x=>x.disabled=false); return err.textContent=(j.error||"That didn't go through.")+(CFG.PHONE?" You can also call "+CFG.PHONE+".":""); }
    S.lead={leadId:j.leadId,token:j.token};
    bot(`Thanks, ${esc(S.contact.firstName)}. Your request is in (${esc(j.leadId)}). A local pro serving ${esc(S.zip)} will call you shortly.`);
    bot("While you wait, a few quick taps give the pro a head start and get you a free assessment of your " + esc(FLOWS[S.type].label) + (S.pretext ? ". We'll use what you wrote too." : "."));
    next();
  };
}
function next(){
  if (S.i < S.steps.length){ const s=S.steps[S.i++]; bot(esc(s.q)); opts(s.o, v=>{ S.answers[s.k]=v; next(); }); return; }
  if (S.pretext){ ask("Anything to add to what you wrote? Where it is, what it looks or smells like. Or type \"no\".","Add details, or type no", v=>{
    S.description=S.pretext+(/^(no|nope|n|none)\.?$/i.test(v)?"":"\n"+v); zipStep(); }); return; }
  ask("In your own words, describe what you see: where it is, what it looks or smells like, anything else that seems important.","Example: brown stain on the kitchen ceiling under the upstairs bathroom, drywall sagging…", v=>{
    S.description=v;
    zipStep();
  });
}
function zipStep(){
  if(S.zip) return photoStep();
  ask("What's the ZIP code of the property?","5-digit ZIP", v=>{
    if(!/^\d{5}$/.test(v)){ bot("That doesn't look like a 5-digit ZIP code."); return zipStep(); }
    S.zip=v; photoStep();
  });
}
function photoStep(){
  const max=CFG.MAX_PHOTOS||6;
  const d=bot('Photos and a short video help us estimate the job. Add up to '+max+' photos and 1 video (walk the room slowly, show floors, walls, ceiling and the source). Or skip.<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><label class="btn" style="display:inline-block">Add photos / video<input type="file" accept="image/*,video/*" multiple hidden></label><button class="btn" type="button" style="background:none;border:1.5px solid var(--line);color:var(--ink)">Skip</button></div>');
  const input=d.querySelector("input"), skip=d.querySelector("button");
  input.onchange=async()=>{
    const box=d.querySelector("div"); box.innerHTML="<em>Processing media…</em>";
    let nP=0, nV=0;
    for(const f of [...input.files]){
      try{
        if(f.type.startsWith("video/") && !S.video){
          if(f.size>(CFG.MAX_VIDEO_MB||100)*1048576){ bot("That video is over "+(CFG.MAX_VIDEO_MB||100)+" MB. Try a shorter clip (30–60 seconds is plenty)."); continue; }
          S.video=f; S.frames=await frames(f, CFG.VIDEO_FRAMES||6); nV++;
        } else if(f.type.startsWith("image/") && S.photos.length<max){ S.photos.push(await shrink(f)); nP++; }
      }catch(err){}
    }
    box.remove(); me([nP?nP+" photo(s)":"", nV?"1 video":""].filter(Boolean).join(" + ")||"No usable files"); gate();
  };
  skip.onclick=()=>{ d.querySelector("div").remove(); me("Skip"); gate(); };
}
async function frames(file,n){
  const url=URL.createObjectURL(file);
  const v=document.createElement("video"); v.muted=true; v.playsInline=true; v.preload="auto"; v.src=url;
  await new Promise((ok,bad)=>{ v.onloadedmetadata=ok; v.onerror=bad; });
  const out=[], dur=v.duration||1;
  for(let i=0;i<n;i++){
    v.currentTime=Math.min(dur-0.1, dur*(i+0.5)/n);
    await new Promise(ok=>{ v.onseeked=ok; });
    const k=Math.min(1,1024/Math.max(v.videoWidth,v.videoHeight)), c=document.createElement("canvas");
    c.width=Math.round(v.videoWidth*k); c.height=Math.round(v.videoHeight*k);
    c.getContext("2d").drawImage(v,0,0,c.width,c.height);
    out.push(c.toDataURL("image/jpeg",0.75).split(",")[1]);
  }
  URL.revokeObjectURL(url); return out;
}
async function uploadVideo(){
  if(!S.video||!CFG.API_BASE) return null;
  try{
    const res=await fetch(CFG.API_BASE.replace(/\/$/,"")+"/api/upload-video",{method:"POST",headers:{"content-type":S.video.type||"video/mp4"},body:S.video});
    return (await res.json()).key||null;
  }catch(e){ return null; }
}
async function shrink(file){
  const url=URL.createObjectURL(file);
  try{ const img=await new Promise((r,j)=>{const i=new Image();i.onload=()=>r(i);i.onerror=j;i.src=url;});
    const k=Math.min(1,1280/Math.max(img.width,img.height)); const c=document.createElement("canvas");
    c.width=Math.round(img.width*k); c.height=Math.round(img.height*k); c.getContext("2d").drawImage(img,0,0,c.width,c.height);
    return c.toDataURL("image/jpeg",0.8).split(",")[1];
  } finally{ URL.revokeObjectURL(url); }
}

function gate(){
  if(S.contact) return run(S.contact);
  const d=bot(`Your assessment is ready to run. Where should we send it? A certified restoration pro serving ${esc(S.zip)} may also call to help.
<form class="card" id="lead" novalidate style="margin-top:10px;color:var(--ink)">
<div class="row"><div><label class="f" for="fn">First name</label><input id="fn" autocomplete="given-name"></div><div><label class="f" for="ln">Last name</label><input id="ln" autocomplete="family-name"></div></div>
<div class="row"><div><label class="f" for="ph">Mobile phone</label><input id="ph" type="tel" autocomplete="tel"></div><div><label class="f" for="em">Email</label><input id="em" type="email" autocomplete="email"></div></div>
<div style="margin-bottom:10px"><label class="f" for="ad">Street address (optional, speeds up dispatch)</label><input id="ad" autocomplete="street-address"></div>
<label class="check"><input type="checkbox" id="ok"><span>By checking this box, I agree that FixAFlood and the independent restoration company serving my area may contact me by call or text, including automated means, at the number above about my request. Consent isn't a condition of purchase. Message and data rates may apply. I agree to the Terms and Privacy Policy.</span></label>
<p class="err" id="err"></p><button class="btn" style="width:100%">Get my assessment</button></form>`);
  d.style.maxWidth="100%";
  const f=d.querySelector("#lead");
  f.onsubmit=e=>{ e.preventDefault();
    const v=id=>f.querySelector("#"+id).value.trim(), err=f.querySelector("#err");
    if(!v("fn")||!v("ln")) return err.textContent="Enter your first and last name.";
    if(v("ph").replace(/\D/g,"").length<10) return err.textContent="Enter a 10-digit phone number.";
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("em"))) return err.textContent="Enter a valid email address.";
    if(!f.querySelector("#ok").checked) return err.textContent="Check the consent box to get your assessment.";
    const contact={firstName:v("fn"),lastName:v("ln"),phone:v("ph"),email:v("em"),address:v("ad"),consent:true,consentAt:new Date().toISOString(),
      consentText:f.querySelector(".check span").textContent};
    f.querySelectorAll("input,button").forEach(x=>x.disabled=true);
    run(contact);
  };
}

async function run(contact){
  const wait=bot('<span class="thinking">Reviewing your situation. This usually takes 20–40 seconds…</span>');
  const payload={ damageType:S.type, answers:S.answers, description:S.description, zip:S.zip, contact, photos:S.photos, frames:S.frames, page:location.href };
  payload.videoKey=await uploadVideo();
  if(S.lead) sendMore(payload); else sendLead(payload);
  let res;
  try{
    if(!CFG.API_BASE) throw new Error("demo");
    const r=await fetch(CFG.API_BASE.replace(/\/$/,"")+"/api/assess",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
    if(!r.ok) throw new Error("http "+r.status);
    res=await r.json();
  }catch(e){
    res=await demo(payload);
  }
  wait.remove(); show(res);
}

// Every lead goes to the FixAFlood directory function (Supabase): saved, screened, photos stored, routed to the right company
const T0=Date.now();
function sendLead(p){
  if(!CFG.SUPABASE_URL) return;
  const url=CFG.SUPABASE_URL.replace(/\/$/,"")+"/functions/v1/directory";
  try{ fetch(url,{method:"POST",headers:{"content-type":"application/json",apikey:CFG.SUPABASE_KEY||""},body:JSON.stringify(Object.assign({action:"water_lead",ms:Date.now()-T0},p))}).catch(()=>{}); }catch(e){}
}

function sendMore(p){
  if(!CFG.SUPABASE_URL) return;
  const url=CFG.SUPABASE_URL.replace(/\/$/,"")+"/functions/v1/directory";
  const desc=S.pretext && p.description.startsWith(S.pretext) ? p.description.slice(S.pretext.length).trim() : p.description;
  try{ fetch(url,{method:"POST",headers:{"content-type":"application/json",apikey:CFG.SUPABASE_KEY||""},body:JSON.stringify({action:"water_lead_more",leadId:S.lead.leadId,token:S.lead.token,answers:p.answers,description:desc,photos:p.photos,frames:p.frames,damageType:p.damageType})}).catch(()=>{}); }catch(e){}
}

// Demo mode: routing from data files + rule-based assessment
async function demo(p){
  let routing={territory:"Unassigned",provider:null};
  try{
    const [t,pr]=await Promise.all([fetch("data/territories.json").then(r=>r.json()),fetch("data/providers.json").then(r=>r.json())]);
    const z3=p.zip.slice(0,3), hit=t.territories.find(x=>x.zip3.includes(z3));
    if(hit){ routing={territory:hit.name,provider:hit.provider?pr[hit.provider]:null}; }
  }catch(e){}
  const a=p.answers, active=/Yes, right now/.test(a.active||""), sewage=/Sewage/.test(a.problem||""), unsafe=/No|wasn't/.test(a.safe||"");
  const urgency= active||sewage||unsafe ? "emergency" : /hours|Today/.test(a.started||"") ? "urgent" : "soon";
  const steps={water:["Shut off the water supply if you can safely.","Turn off power to wet areas at the breaker if it's safe to reach.","Photograph everything for insurance.","Move valuables off wet floors."],
    fire:["Don't enter until the fire department says it's safe.","Photograph all damage before cleanup.","Don't turn on HVAC; it spreads soot.","Call your insurer to open a claim."],
    mold:["Fix or stop any water source.","Keep the door to the affected area closed.","Don't disturb or scrub large areas of mold.","Run a dehumidifier if you have one."]}[p.damageType];
  console.log("[FixAFlood demo] lead payload", p);
  return { demo:true, routing, assessment:{ urgency, urgency_reason: urgency==="emergency" ? "There's an active safety or damage risk, so act right away." : "Damage and mold risk grow with time, so don't wait too long.",
    headline:"Here's a quick assessment based on your answers. A certified restoration pro will follow up with a full evaluation.", do_now:steps, avoid:[], likely_causes:[], cost_low:0, cost_high:0 } };
}

const LV={emergency:"Emergency: act now",urgent:"Urgent: within 24 hours",soon:"Schedule soon",monitor:"Monitor it"};
function show(r){
  const a=r.assessment||{}, pro=r.routing&&r.routing.provider;
  const wrap=document.createElement("div"); wrap.style.cssText="display:flex;flex-direction:column;gap:12px;width:100%";
  wrap.innerHTML=`
  <div class="meter ${esc(a.urgency)}"><p class="l">${esc(LV[a.urgency]||a.urgency)}</p><p>${esc(a.urgency_reason)}</p></div>
  <div class="card pro">${pro ? `<h3>${esc(pro.name)} has your request</h3><p style="margin:0">${esc(pro.blurb||"")} ${pro.response?esc(pro.response)+".":""}</p>`
     : `<h3>Your request is in</h3><p style="margin:0">We're matching you with a certified restoration company near ${esc(S.zip)}. Expect a call soon.</p>`}
     ${r.leadId?`<p class="fine" style="margin:8px 0 0">Request ${esc(r.leadId)}</p>`:""}${CFG.PHONE?`<p class="fine" style="margin:8px 0 0">Water coming in right now? Call <a href="tel:+1${CFG.PHONE.replace(/\D/g,"")}">${CFG.VANITY?esc(CFG.VANITY)+" ("+esc(CFG.PHONE.replace(/[()]/g,"").replace(" ","-"))+")":esc(CFG.PHONE)}</a></p>`:""}</div>
  ${a.headline?`<div class="card"><h3>What's probably going on</h3><p style="margin:0 0 6px">${esc(a.headline)}</p>${(a.likely_causes||[]).length?"<ul>"+a.likely_causes.map(c=>`<li>${esc(c.cause)} (${esc(c.likelihood)} likelihood)</li>`).join("")+"</ul>":""}</div>`:""}
  ${(a.do_now||[]).length?`<div class="card"><h3>Do this now</h3><ol>${a.do_now.map(x=>`<li>${esc(x)}</li>`).join("")}</ol></div>`:""}
  ${(a.avoid||[]).length?`<div class="card"><h3>Avoid</h3><ul>${a.avoid.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>`:""}
  ${a.cost_high?`<div class="card"><h3>Typical professional cost</h3><p class="cost">${money(a.cost_low)} – ${money(a.cost_high)}</p><p class="fine" style="font-size:14px">${esc(a.cost_note)}</p></div>`:""}
  ${a.insurance_note?`<div class="card"><h3>Insurance</h3><p style="margin:0">${esc(a.insurance_note)}</p></div>`:""}
  <p class="fine">This is general guidance based on what you shared, not a professional inspection. Costs vary with the actual scope found on site.</p>`;
  chat.appendChild(wrap); wrap.scrollIntoView({behavior:"smooth"});
  opts(["Ask a follow-up question","Start over"], v=>{ if(v==="Start over") return location.reload(); followUp(r); });
}
function followUp(r){
  ask("What would you like to know?","Your question…", async q=>{
    if(!CFG.API_BASE){ bot("Follow-up questions work once the AI service is connected. A local pro will also be able to answer this when they call."); return followUp(r); }
    const w=bot('<span class="thinking">Thinking…</span>');
    try{ const x=await fetch(CFG.API_BASE.replace(/\/$/,"")+"/api/followup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({leadId:r.leadId,damageType:S.type,answers:S.answers,description:S.description,assessment:r.assessment,question:q})}).then(x=>x.json());
      w.innerHTML=esc(x.answer||"I couldn't answer that. Your local pro can help when they call.");
    }catch(e){ w.textContent="That didn't go through. Try again in a moment."; }
    followUp(r);
  });
}
})();

/* FAF_TYPE_PARAM: preselect damage type from ?type= (links from city/state pages) */
(function(){try{var t=new URLSearchParams(location.search).get("type");var b=t&&document.querySelector('#types button[data-t="'+t+'"]');if(b)b.click();}catch(e){}})();
