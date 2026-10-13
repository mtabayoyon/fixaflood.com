#!/usr/bin/env python3
"""FixAFlood.com static site generator.

    python3 build.py            -> builds ./docs (GitHub Pages: deploy from /docs)

Edit data/locations.py (markets), data/territories.json (who owns each metro),
content.py (copy) and config.json (phones, webhooks). Re-run to rebuild.
"""
import json, os, re, shutil, hashlib, datetime
from html import escape as esc

from data.locations import STATES, HOUSE_TERRITORIES
from content import HAZARDS, SERVICES, INTROS, HOW_IT_WORKS

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "docs")
CFG = json.load(open(os.path.join(ROOT, "config.json")))
BASE = CFG["base_url"].rstrip("/")
TODAY = datetime.date.today().isoformat()
SITEMAP = []


def slug(s):
    s = s.lower().replace("'", "").replace(".", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def pick(seq, key):
    return seq[int(hashlib.md5(key.encode()).hexdigest(), 16) % len(seq)]


def tel(p):
    return "+1" + re.sub(r"\D", "", p)[-10:]


# ---------------------------------------------------------------- territories
TERR_PATH = os.path.join(ROOT, "data", "territories.json")


def load_territories():
    existing = {}
    if os.path.exists(TERR_PATH):
        existing = {t["id"]: t for t in json.load(open(TERR_PATH))}
    out = []
    for name, st, _, cities in STATES:
        house = HOUSE_TERRITORIES.get(st, {})
        for c in cities:
            tid = f"{st.lower()}-{slug(c)}"
            t = existing.get(tid) or {
                "id": tid, "state": st, "state_name": name, "city": c,
                "status": "house" if c in house.get("cities", []) else "available",
                "licensee": house.get("company", "") if c in house.get("cities", []) else "",
                "tracking_phone": "", "tier": "", "license_start": "", "notes": "",
            }
            out.append(t)
    json.dump(out, open(TERR_PATH, "w"), indent=2)
    return {t["id"]: t for t in out}


TERR = load_territories()


# ---------------------------------------------------------------- layout
NAV = [("/water-damage/", "Locations"), ("/services/", "Services"), ("/how-it-works/", "How It Works"),
       ("/faq/", "FAQ"), ("/territories/", "For Contractors")]

LOGO = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path d="M16 2C16 2 6 13.5 6 20a10 10 0 0 0 20 0C26 13.5 16 2 16 2z" fill="var(--aqua)"/><path d="M11 20a5 5 0 0 0 5 5" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>'

ICONS = {
    "bolt": '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>',
    "shield": '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z" fill="currentColor"/></svg>',
    "pin": '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="currentColor"/></svg>',
    "doc": '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 2h9l5 5v15H6zM14 3v5h5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 13h8M9 17h6" stroke="currentColor" stroke-width="2"/></svg>',
    "phone": '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.6a1 1 0 0 1-.25 1z" fill="currentColor"/></svg>',
}


def page(path, title, desc, body, phone=None, schema=None, noindex=False, canonical=None):
    phone = phone or CFG["national_phone"]
    canon = canonical or (BASE + path)
    if not noindex and not canonical:
        SITEMAP.append(path)
    ld = ""
    for s in (schema or []):
        ld += f'<script type="application/ld+json">{json.dumps(s, separators=(",", ":"))}</script>\n'
    ga = ""
    if CFG.get("ga4_id"):
        g = CFG["ga4_id"]
        ga = f'<script async src="https://www.googletagmanager.com/gtag/js?id={g}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}gtag("js",new Date());gtag("config","{g}");</script>'
    ver = f'<meta name="google-site-verification" content="{CFG["google_site_verification"]}">' if CFG.get("google_site_verification") else ""
    nav = "".join(f'<a href="{h}">{t}</a>' for h, t in NAV)
    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{canon}">
{'<meta name="robots" content="noindex,follow">' if noindex else ''}
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{canon}">
<meta property="og:type" content="website">
<meta name="theme-color" content="#0b2545">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/style.css">
{ver}{ga}
{ld}</head>
<body>
<div class="topbar"><div class="wrap">24/7 emergency water damage help &middot; Licensed local pros nationwide <a href="tel:{tel(phone)}">{ICONS['phone']} {phone}</a></div></div>
<header class="site"><div class="wrap hdr">
<a class="brand" href="/">{LOGO}<span>Fix<b>A</b>Flood</span></a>
<button class="menu" aria-label="Menu" onclick="document.body.classList.toggle('nav-open')">&#9776;</button>
<nav>{nav}<a class="btn btn-call" href="tel:{tel(phone)}">{ICONS['phone']} Call Now</a></nav>
</div></header>
<main>
{body}
</main>
<footer class="site"><div class="wrap">
<div class="fgrid">
<div><a class="brand light" href="/">{LOGO}<span>Fix<b>A</b>Flood</span></a>
<p>One call connects you with a licensed, independently owned water damage restoration company in your area, 24 hours a day.</p>
<p><a class="fphone" href="tel:{tel(phone)}">{phone}</a></p></div>
<div><h4>Services</h4>{''.join(f'<a href="/services/{s["slug"]}/">{s["name"]}</a>' for s in SERVICES[:6])}</div>
<div><h4>Top Markets</h4>{''.join(f'<a href="/water-damage/{slug(n)}/{slug(c)}/">{esc(c)}, {st}</a>' for n, st, c in TOP_FOOTER)}</div>
<div><h4>Company</h4><a href="/how-it-works/">How It Works</a><a href="/about/">About</a><a href="/territories/">Own a Territory</a><a href="/contact/">Contact</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></div>
</div>
<p class="disclaimer">FixAFlood.com is a referral service operated by {CFG['network_name']}. FixAFlood does not perform restoration work. All services are performed by independently owned and operated restoration contractors who are responsible for their own licensing, insurance and workmanship. Contractor availability varies by market. Calling or submitting a request is free and does not obligate you to hire anyone.</p>
<p class="copy">&copy; {datetime.date.today().year} FixAFlood &middot; A member of {CFG['network_name']}</p>
</div></footer>
<a class="sticky-call" href="tel:{tel(phone)}">{ICONS['phone']} Call 24/7: {phone}</a>
<script>window.FAF={{lead:"{CFG['lead_webhook_url']}",territory:"{CFG['territory_webhook_url']}"}};</script>
<script src="/assets/app.js" defer></script>
</body>
</html>"""
    write(path, html)


def write(path, html):
    fp = os.path.join(OUT, path.strip("/"), "index.html") if path.endswith("/") else os.path.join(OUT, path.strip("/"))
    os.makedirs(os.path.dirname(fp), exist_ok=True)
    open(fp, "w").write(html)


TOP_FOOTER = [("New York", "NY", "New York City"), ("California", "CA", "Los Angeles"), ("Illinois", "IL", "Chicago"),
              ("Texas", "TX", "Houston"), ("Arizona", "AZ", "Phoenix"), ("Florida", "FL", "Miami"),
              ("Washington", "WA", "Seattle"), ("California", "CA", "San Francisco")]


# ---------------------------------------------------------------- components
STATE_OPTIONS = "".join(f'<option value="{st}">{esc(n)}</option>' for n, st, _, _ in STATES)


def lead_form(tid="", state="", city="", heading="Get help now"):
    loc = ""
    if not tid:
        loc = f"""<div class="row2"><label>State<select name="state" required><option value="">Select</option>{STATE_OPTIONS}</select></label>
<label>City<input name="city" required autocomplete="address-level2"></label></div>"""
    else:
        loc = f'<input type="hidden" name="state" value="{state}"><input type="hidden" name="city" value="{esc(city)}">'
    return f"""<form class="lead-form card" data-form="lead" novalidate>
<h3>{heading}</h3>
<p class="muted small">Free, no obligation. Connects you with one licensed local company.</p>
<input type="hidden" name="territory_id" value="{tid}">
{loc}
<label>Name<input name="name" required autocomplete="name"></label>
<div class="row2"><label>Phone<input name="phone" type="tel" required autocomplete="tel"></label>
<label>ZIP<input name="zip" inputmode="numeric" pattern="[0-9]{{5}}" maxlength="5" required autocomplete="postal-code"></label></div>
<label>What happened?<select name="loss_type" required><option value="">Select</option><option>Burst or leaking pipe</option><option>Flooded basement</option><option>Storm or roof leak</option><option>Sewage backup</option><option>Appliance leak (water heater, washer, etc.)</option><option>Flood / rising water</option><option>Mold from past water damage</option><option>Other</option></select></label>
<div class="row2"><label>Is water still coming in?<select name="active_leak"><option>Yes</option><option>No</option><option>Not sure</option></select></label>
<label>Property<select name="property_type"><option>Home I own</option><option>Rental I own</option><option>I rent</option><option>Commercial</option></select></label></div>
<label>Insurance claim?<select name="insurance"><option>Yes / planning to</option><option>No</option><option>Not sure yet</option></select></label>
<label>Details (optional)<textarea name="details" rows="2"></textarea></label>
<input class="hp" name="company_website" tabindex="-1" autocomplete="off" aria-hidden="true">
<label class="consent"><input type="checkbox" name="consent" value="yes" required> I agree that FixAFlood and the one independent restoration company serving my area may contact me by call or text at the number above, including by automated means, about my request. Consent isn't required to get service. Call {CFG['national_phone']} instead. Msg &amp; data rates may apply.</label>
<button class="btn btn-primary btn-block" type="submit">Get Connected Now</button>
<div class="form-msg" role="status"></div>
</form>"""


def hero(h1, sub, phone, form_html, crumbs=None):
    bc = ""
    if crumbs:
        bc = '<nav class="crumbs">' + " / ".join(f'<a href="{u}">{esc(t)}</a>' if u else esc(t) for t, u in crumbs) + "</nav>"
    return f"""<section class="hero"><div class="wrap hero-grid">
<div class="hero-copy">{bc}
<span class="pill">{ICONS['bolt']} Available 24/7/365</span>
<h1>{h1}</h1>
<p class="lead">{sub}</p>
<div class="cta-row"><a class="btn btn-call btn-lg" href="tel:{tel(phone)}">{ICONS['phone']} {phone}</a><a class="btn btn-ghost btn-lg" href="#get-help">Request a Callback</a></div>
<ul class="trust"><li>{ICONS['shield']} Licensed &amp; insured pros</li><li>{ICONS['pin']} Local to your area</li><li>{ICONS['doc']} Insurance documentation</li></ul>
</div>
<div id="get-help">{form_html}</div>
</div></section>"""


def how_block():
    items = "".join(f'<li><span class="n">{i+1}</span><h3>{t}</h3><p>{d}</p></li>' for i, (t, d) in enumerate(HOW_IT_WORKS))
    return f'<section class="band"><div class="wrap"><h2>How FixAFlood works</h2><ol class="steps">{items}</ol></div></section>'


def services_grid(prefix=""):
    cards = "".join(f'<a class="svc" href="/services/{s["slug"]}/"><h3>{s["name"]}</h3><p>{s["short"]}</p><span>Learn more &rarr;</span></a>' for s in SERVICES)
    return f'<section><div class="wrap"><h2>{prefix}Water damage services</h2><div class="grid4">{cards}</div></div></section>'


def first_steps():
    return """<section class="band alt"><div class="wrap two">
<div><h2>What to do right now</h2><ol class="check">
<li><b>Stop the water</b> if it's safe. Shut off the main valve or the fixture supply.</li>
<li><b>Kill the power</b> to wet areas at the breaker if you can reach it without standing in water.</li>
<li><b>Photograph everything</b> before you move or throw anything away.</li>
<li><b>Move valuables</b>, electronics and rugs off wet floors.</li>
<li><b>Don't use a household vacuum</b> on water, and stay out of sewage-contaminated areas.</li>
<li><b>Call for help.</b> Drying in the first 24–48 hours is what prevents mold.</li></ol></div>
<div class="card soft"><h3>Water damage categories</h3>
<p><b>Category 1 &ndash; Clean water:</b> supply lines, faucets, ice makers.</p>
<p><b>Category 2 &ndash; Gray water:</b> washing machines, dishwashers, toilet overflow (no solids).</p>
<p><b>Category 3 &ndash; Black water:</b> sewage, rising floodwater, anything that has sat long enough to grow bacteria.</p>
<p class="muted small">Clean water becomes contaminated over time. That's why speed matters.</p></div>
</div></section>"""


def faq_html(qas):
    return "".join(f"<details><summary>{esc(q)}</summary><p>{a}</p></details>" for q, a in qas)


def faq_schema(qas):
    return {"@context": "https://schema.org", "@type": "FAQPage",
            "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": re.sub("<[^>]+>", "", a)}} for q, a in qas]}


def crumbs_schema(crumbs):
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": t, "item": BASE + (u or "")} for i, (t, u) in enumerate(crumbs)]}


ORG = {"@context": "https://schema.org", "@type": "Organization", "name": "FixAFlood", "url": BASE,
       "logo": BASE + "/assets/favicon.svg", "telephone": CFG["national_phone_e164"],
       "parentOrganization": {"@type": "Organization", "name": CFG["network_name"]}}


def metro_faq(city, st, state):
    return [
        (f"How fast can someone get to my property in {city}?",
         f"Your request goes straight to the restoration company that covers {city}. Network partners are required to return emergency requests promptly, 24/7, and will give you an arrival window on the first call."),
        (f"Does homeowners insurance cover water damage in {state}?",
         "Most standard homeowners policies cover sudden and accidental water damage, such as a burst pipe or appliance failure. Damage from gradual leaks, poor maintenance, or outside flooding is often excluded. Flood is usually a separate policy (NFIP or private). Check your policy, and let the restoration company document the loss so your adjuster has what they need."),
        ("What does it cost to use FixAFlood?",
         "Nothing. FixAFlood is free for property owners. The restoration company quotes and bills its own work, and on covered claims it can often bill your insurance carrier directly."),
        ("Will my information be sold to multiple contractors?",
         f"No. Each FixAFlood market is served by one exclusive partner. Your request for {city}, {st} goes to that one company, not to a list of bidders."),
        ("How long does it take to dry out water damage?",
         "Structural drying usually takes about 3 to 5 days, depending on materials, how long the water sat, and how much water there was. The technician should take daily moisture readings and keep equipment running until materials reach dry standard."),
        ("Can I just use fans and a shop vac?",
         "For a small, clean-water spill caught right away, sometimes. But water wicks into drywall, subfloors and insulation where you can't see it. Without moisture meters and commercial dehumidifiers, hidden moisture often leads to mold and a bigger claim later."),
    ]


# ---------------------------------------------------------------- pages
def build_metro(name, st, hz, cities, c):
    tid = f"{st.lower()}-{slug(c)}"
    t = TERR[tid]
    phone = t.get("tracking_phone") or CFG["national_phone"]
    path = f"/water-damage/{slug(name)}/{slug(c)}/"
    cc = esc(c)
    crumbs = [("Home", "/"), ("Locations", "/water-damage/"), (name, f"/water-damage/{slug(name)}/"), (c, None)]
    intro = pick(INTROS, tid).format(city=cc, st=st)
    hzhtml = "".join(f'<div class="hz"><h3>{HAZARDS[h]["title"]}</h3><p>{HAZARDS[h]["text"].format(state=name)}</p><p class="tip"><b>Tip:</b> {HAZARDS[h]["tip"]}</p></div>' for h in hz)
    others = [x for x in cities if x != c][:10]
    near = "".join(f'<a href="/water-damage/{slug(name)}/{slug(x)}/">{esc(x)}</a>' for x in others)
    qas = metro_faq(cc, st, name)
    svc_links = "".join(f'<li><a href="/services/{s["slug"]}/">{s["name"]}</a> &ndash; {s["short"]}</li>' for s in SERVICES)
    body = hero(f"Water Damage Restoration in {cc}, {st}", intro, phone,
                lead_form(tid, st, c, f"Get help in {cc}"), crumbs)
    body += f"""<section><div class="wrap two">
<div><h2>Water damage services in {cc}</h2>
<p>The FixAFlood partner for {cc} handles residential and commercial water losses of every size, from a leaking water heater to a flooded multi-unit building.</p>
<ul class="links">{svc_links}</ul></div>
<div class="card soft"><h3>Why {cc} property owners call FixAFlood</h3>
<ul class="ticks"><li>One exclusive local company per market, so your info is never shared with a list</li>
<li>Answered 24 hours a day, including weekends and holidays</li>
<li>Licensed, insured, IICRC-trained technicians</li>
<li>Photo and moisture documentation for your insurance claim</li>
<li>Free to request, with no obligation to hire</li></ul>
<a class="btn btn-call" href="tel:{tel(phone)}">{ICONS['phone']} {phone}</a></div>
</div></section>
<section class="band"><div class="wrap"><h2>Common causes of water damage around {cc}</h2>
<p class="muted">Climate and building conditions in {esc(name)} that drive most local water damage calls:</p>
<div class="grid3">{hzhtml}</div></div></section>
{first_steps()}
{how_block()}
<section><div class="wrap narrow"><h2>{cc} water damage FAQ</h2>{faq_html(qas)}</div></section>
<section class="band"><div class="wrap"><h2>Also serving {esc(name)}</h2><div class="chips">{near}<a href="/water-damage/{slug(name)}/">All {esc(name)} locations &rarr;</a></div></div></section>
{cta_band(phone, f"Water emergency in {cc}?")}"""
    schema = [crumbs_schema(crumbs), faq_schema(qas),
              {"@context": "https://schema.org", "@type": "Service", "serviceType": "Water damage restoration referral",
               "name": f"Water Damage Restoration in {c}, {st}", "provider": ORG,
               "areaServed": {"@type": "City", "name": c, "containedInPlace": {"@type": "State", "name": name}}}]
    page(path, f"Water Damage Restoration {c}, {st} | 24/7 Emergency | FixAFlood",
         f"24/7 water damage help in {c}, {st}. Burst pipes, flooded basements, sewage backups and storm damage. One call connects you with a licensed local restoration company.",
         body, phone, schema)


def cta_band(phone, h="Water coming in right now?"):
    return f"""<section class="cta-band"><div class="wrap"><h2>{h}</h2><p>Every hour water sits, more of your home has to be torn out. Get a licensed local crew moving now.</p>
<div class="cta-row center"><a class="btn btn-call btn-lg" href="tel:{tel(phone)}">{ICONS['phone']} {phone}</a><a class="btn btn-light btn-lg" href="#get-help">Request a Callback</a></div></div></section>"""


def build_state(name, st, hz, cities):
    path = f"/water-damage/{slug(name)}/"
    crumbs = [("Home", "/"), ("Locations", "/water-damage/"), (name, None)]
    cards = "".join(f'<a class="city" href="/water-damage/{slug(name)}/{slug(c)}/">{esc(c)}<span>Water damage restoration &rarr;</span></a>' for c in cities)
    hzhtml = "".join(f'<div class="hz"><h3>{HAZARDS[h]["title"]}</h3><p>{HAZARDS[h]["text"].format(state=name)}</p></div>' for h in hz)
    body = hero(f"Water Damage Restoration in {esc(name)}",
                f"24/7 emergency water damage help across {esc(name)}. Pick your city below or tell us where you are, and we'll connect you with the licensed restoration company that serves your area.",
                CFG["national_phone"], lead_form("", st, "", f"Get help in {esc(name)}").replace(f'<option value="{st}">', f'<option value="{st}" selected>'), crumbs)
    body += f"""<section><div class="wrap"><h2>{esc(name)} service areas</h2><div class="cities">{cards}</div>
<p class="muted small">Don't see your city? Use the form or call. Partners serve the surrounding metro areas, not just the cities listed.</p></div></section>
<section class="band"><div class="wrap"><h2>Water damage risks in {esc(name)}</h2><div class="grid3">{hzhtml}</div></div></section>
{services_grid()}{how_block()}{cta_band(CFG['national_phone'])}"""
    page(path, f"{name} Water Damage Restoration | 24/7 Local Pros | FixAFlood",
         f"Find 24/7 water damage restoration in {name}. Licensed local pros for burst pipes, floods, sewage backups and storm damage in {', '.join(cities[:4])} and more.",
         body, schema=[crumbs_schema(crumbs)])


def build_locations_index():
    blocks = "".join(f'<div class="st"><a class="sth" href="/water-damage/{slug(n)}/">{esc(n)}</a>{"".join(f"<a href=\"/water-damage/{slug(n)}/{slug(c)}/\">{esc(c)}</a>" for c in cs)}</div>' for n, _, _, cs in STATES)
    body = f"""<section class="page-head"><div class="wrap"><h1>Water damage restoration near you</h1><p class="lead">FixAFlood connects property owners in all 50 states with licensed local restoration companies. Choose your state or city.</p></div></section>
<section><div class="wrap"><div class="states">{blocks}</div></div></section>{cta_band(CFG['national_phone'])}"""
    page("/water-damage/", "Water Damage Restoration Locations | All 50 States | FixAFlood",
         "Find 24/7 water damage restoration in your city. FixAFlood serves major metros in all 50 states with licensed local restoration companies.", body)


def build_services():
    for s in SERVICES:
        path = f"/services/{s['slug']}/"
        crumbs = [("Home", "/"), ("Services", "/services/"), (s["name"], None)]
        steps = "".join(f"<li>{x}</li>" for x in s["steps"])
        signs = "".join(f"<li>{x}</li>" for x in s["signs"])
        body = hero(s["name"], s["intro"], CFG["national_phone"], lead_form(), crumbs)
        body += f"""<section><div class="wrap two"><div><h2>What the process looks like</h2><ol class="check">{steps}</ol></div>
<div class="card soft"><h3>Signs you need {s['name'].lower()}</h3><ul class="ticks">{signs}</ul></div></div></section>
{first_steps()}{how_block()}
<section><div class="wrap"><h2>Find {s['name'].lower()} near you</h2><div class="chips">{''.join(f'<a href="/water-damage/{slug(n)}/">{esc(n)}</a>' for n, *_ in STATES)}</div></div></section>
{cta_band(CFG['national_phone'])}"""
        page(path, f"{s['name']} | 24/7 Nationwide | FixAFlood", f"{s['short']} FixAFlood connects you with licensed local pros 24/7 in all 50 states.", body, schema=[crumbs_schema(crumbs)])
    body = f"""<section class="page-head"><div class="wrap"><h1>Water damage restoration services</h1><p class="lead">Whatever the source of the water, one call connects you with a licensed local team equipped for it.</p></div></section>
{services_grid('')}{how_block()}{cta_band(CFG['national_phone'])}"""
    page("/services/", "Water Damage Services | FixAFlood", "Water extraction, structural drying, flood cleanup, sewage backup, mold remediation and storm damage restoration nationwide.", body)


def build_home():
    states = "".join(f'<a href="/water-damage/{slug(n)}/">{esc(n)}</a>' for n, *_ in STATES)
    total = sum(len(c) for *_, c in STATES)
    body = hero("Water damage? Get a licensed local crew moving now.",
                "FixAFlood is a 24/7 nationwide network of independently owned water damage restoration companies. One call or form connects you with the one vetted company that serves your area. No call-center runaround and no bidding wars.",
                CFG["national_phone"], lead_form())
    body += f"""<section class="stats"><div class="wrap grid4">
<div><b>24/7</b><span>Emergency response, including holidays</span></div>
<div><b>50</b><span>States covered</span></div>
<div><b>{total}+</b><span>Metro service areas</span></div>
<div><b>1</b><span>Company per market. Your info is never sold to a list.</span></div></div></section>
{services_grid()}{first_steps()}{how_block()}
<section><div class="wrap"><h2>Find water damage help in your state</h2><div class="chips">{states}</div></div></section>
<section class="band alt"><div class="wrap two"><div><h2>Restoration company owner?</h2><p>Own your market. FixAFlood licenses each metro to <b>one</b> restoration company, and every call and form lead in that territory goes only to you.</p></div>
<div class="center-v"><a class="btn btn-primary btn-lg" href="/territories/">Check territory availability &rarr;</a></div></div></section>
{cta_band(CFG['national_phone'])}"""
    schema = [ORG, {"@context": "https://schema.org", "@type": "WebSite", "name": "FixAFlood", "url": BASE}]
    page("/", "FixAFlood | 24/7 Water Damage Restoration Nationwide",
         "Water damage emergency? FixAFlood connects you 24/7 with a licensed local restoration company for burst pipes, flooding, sewage backups, mold and storm damage, in all 50 states.",
         body, schema=schema)


def build_territories():
    rows = ""
    avail_count = 0
    for name, st, _, cities in STATES:
        cells = ""
        for c in cities:
            t = TERR[f"{st.lower()}-{slug(c)}"]
            ok = t["status"] == "available"
            avail_count += ok
            cells += f'<span class="tchip {"open" if ok else "taken"}" data-tid="{t["id"]}">{esc(c)}<i>{"Available" if ok else "Claimed"}</i></span>'
        rows += f'<div class="trow"><h3>{esc(name)}</h3><div>{cells}</div></div>'
    metro_opts = "".join(f'<optgroup label="{esc(n)}">' + "".join(f'<option value="{st.lower()}-{slug(c)}"{"" if TERR[f"{st.lower()}-{slug(c)}"]["status"]=="available" else " disabled"}>{esc(c)}, {st}</option>' for c in cs) + "</optgroup>" for n, st, _, cs in STATES)
    form = f"""<form class="card lead-form" data-form="territory" novalidate>
<h3>Apply for a territory</h3>
<label>Company name<input name="company" required></label>
<div class="row2"><label>Your name<input name="name" required></label><label>Title<input name="title"></label></div>
<div class="row2"><label>Email<input name="email" type="email" required></label><label>Phone<input name="phone" type="tel" required></label></div>
<label>Website<input name="website" type="url" placeholder="https://"></label>
<label>Territories wanted<select name="territories" multiple size="6" required>{metro_opts}</select><span class="muted small">Hold Ctrl or Cmd to pick more than one.</span></label>
<div class="row2"><label>Contractor license #<input name="license_number"></label><label>Years in business<input name="years" inputmode="numeric"></label></div>
<div class="row2"><label>IICRC certified firm?<select name="iicrc"><option>Yes</option><option>Techs certified, firm not yet</option><option>No</option></select></label>
<label>24/7 emergency dispatch?<select name="dispatch247"><option>Yes</option><option>No</option></select></label></div>
<label>Anything else?<textarea name="notes" rows="2"></textarea></label>
<input class="hp" name="company_website" tabindex="-1" autocomplete="off" aria-hidden="true">
<button class="btn btn-primary btn-block" type="submit">Submit Application</button>
<div class="form-msg" role="status"></div></form>"""
    body = f"""<section class="hero partner"><div class="wrap hero-grid"><div class="hero-copy">
<span class="pill">{ICONS['shield']} Exclusive territory licensing</span>
<h1>Own your market. Every water damage lead in it goes to you.</h1>
<p class="lead">FixAFlood licenses each metro to <b>one</b> restoration company. No shared leads, no bidding against four competitors for the same homeowner, no pay-per-click guessing. You hold the territory, and every call and form submission from it routes to you within seconds.</p>
<ul class="trust"><li>{ICONS['bolt']} Real-time SMS + email delivery</li><li>{ICONS['pin']} Metro-exclusive</li><li>{ICONS['phone']} Dedicated tracking number</li></ul>
<p class="muted">{avail_count} territories currently open.</p></div>
<div id="get-help">{form}</div></div></section>
<section><div class="wrap"><h2>How territory licensing works</h2><ol class="steps">
<li><span class="n">1</span><h3>Apply</h3><p>Tell us which metros you want and how you operate.</p></li>
<li><span class="n">2</span><h3>Verification</h3><p>We confirm your contractor license, liability and workers' comp insurance, IICRC credentials and 24/7 dispatch.</p></li>
<li><span class="n">3</span><h3>Territory agreement</h3><p>Sign a monthly license for your metro. {CFG['territory_pricing_note']}</p></li>
<li><span class="n">4</span><h3>Go live</h3><p>Your metro pages switch to your tracking number and every lead routes straight to your team.</p></li></ol></div></section>
<section class="band"><div class="wrap two"><div><h2>Partner standards</h2><ul class="ticks">
<li>Active state contractor license where required</li><li>General liability and workers' comp insurance</li><li>IICRC-certified water damage technicians</li>
<li>24/7/365 live emergency answering</li><li>Prompt callback on every lead</li><li>Clear, honest pricing and insurance-compliant documentation</li></ul></div>
<div class="card soft"><h3>What you get</h3><ul class="ticks"><li>Exclusive rights to FixAFlood leads in your metro</li><li>A dedicated, recorded tracking line on every page for your market</li>
<li>Instant lead alerts by text and email with loss type, urgency and insurance status</li><li>Monthly lead report</li><li>National brand built for emergency search</li></ul></div></div></section>
<section><div class="wrap"><h2>Territory availability</h2><p class="muted">Updated whenever a territory is licensed. Grayed-out metros are taken.</p><div class="tgrid">{rows}</div></div></section>"""
    page("/territories/", "Exclusive Water Damage Lead Territories | FixAFlood for Contractors",
         "License an exclusive water damage restoration territory. Every FixAFlood call and form lead in your metro routes only to your company.", body)


def build_simple():
    nat = CFG["national_phone"]
    # How it works
    body = f"""<section class="page-head"><div class="wrap"><h1>How FixAFlood works</h1><p class="lead">A faster, simpler way to get the right restoration company to your door.</p></div></section>
{how_block()}
<section><div class="wrap narrow"><h2>Why a single partner per market?</h2>
<p>Most lead sites sell your phone number to several contractors, and your phone starts ringing nonstop. FixAFlood works differently. Each market is licensed to one vetted restoration company. You talk to one team, and that team has every reason to earn your business.</p>
<h2>Who are the partner companies?</h2>
<p>FixAFlood partners are independently owned and operated restoration contractors. Before a company can hold a territory, we verify its contractor license where required, its insurance, its IICRC-trained staff and its 24/7 dispatch capability.</p>
<h2>Is it really free?</h2><p>Yes. Property owners never pay FixAFlood. The restoration company provides its own estimate and works directly with you and your insurance carrier.</p></div></section>
{cta_band(nat)}"""
    page("/how-it-works/", "How FixAFlood Works | FixAFlood", "How FixAFlood connects you with one licensed local water damage restoration company, 24/7.", body)

    qas = [
        ("What is FixAFlood?", f"FixAFlood is a 24/7 referral network that connects property owners with licensed, independently owned water damage restoration companies. It is operated by {CFG['network_name']}."),
        ("Does FixAFlood do the restoration work?", "No. The work is performed by the independent restoration company that serves your area. FixAFlood connects you and sets the service standards partners agree to."),
        ("Is there a cost to use FixAFlood?", "No. It's free for property owners. You only deal with the restoration company's estimate, and on covered claims it often bills your insurer directly."),
        ("Will I get calls from a bunch of companies?", "No. Each market has one exclusive partner. Your request goes to that one company."),
        ("Do partner companies work with insurance?", "Yes. Partners document the loss with photos, moisture readings and drying logs, and they work with every major carrier. Coverage decisions are always up to your insurer and your policy."),
        ("How fast should water damage be dried?", "Start within 24–48 hours. That's the window in which mold commonly begins to grow on wet materials. Professional drying typically takes about 3 to 5 days."),
        ("What if my area isn't listed?", f"Call {nat} or submit the form anyway. Partners serve surrounding metro areas, and we'll tell you right away if we can't help."),
        ("Do you handle commercial properties?", "Yes. Partners handle offices, retail, restaurants, multi-family and other commercial water losses."),
    ]
    body = f"""<section class="page-head"><div class="wrap"><h1>Water damage FAQ</h1></div></section>
<section><div class="wrap narrow">{faq_html(qas)}</div></section>{cta_band(nat)}"""
    page("/faq/", "Water Damage FAQ | FixAFlood", "Answers to common questions about water damage restoration, insurance, drying time and how FixAFlood works.", body, schema=[faq_schema(qas)])

    body = f"""<section class="page-head"><div class="wrap"><h1>About FixAFlood</h1></div></section>
<section><div class="wrap narrow"><p class="lead">FixAFlood was started by restoration people, not marketers.</p>
<p>FixAFlood is part of {CFG['network_name']}, built by the team behind Allied Restoration Company, an IICRC-certified Bay Area restoration firm in operation since 2002. After two decades of answering emergency water calls, we built the referral service we wished homeowners had: one number, one trusted local company, no runaround.</p>
<p>Every FixAFlood market is served by one independently owned restoration company that meets our standards for licensing, insurance, training and 24/7 response.</p>
<p><a class="btn btn-primary" href="/territories/">Interested in becoming a partner?</a></p></div></section>{cta_band(nat)}"""
    page("/about/", "About FixAFlood | Allied Restoration Network", "FixAFlood is a nationwide water damage referral network from the team behind Allied Restoration Company.", body)

    body = hero("Contact FixAFlood", f"For a water emergency, call <a href=\"tel:{tel(nat)}\">{nat}</a> any time. For general questions email <a href=\"mailto:{CFG['contact_email']}\">{CFG['contact_email']}</a>. Restoration companies interested in a territory: <a href=\"/territories/\">apply here</a> or email <a href=\"mailto:{CFG['partners_email']}\">{CFG['partners_email']}</a>.", nat, lead_form())
    page("/contact/", "Contact FixAFlood | 24/7 Water Damage Help", "Contact FixAFlood for 24/7 water damage help or territory partnership inquiries.", body)

    body = f"""<section class="page-head"><div class="wrap"><h1>Water damage tips: the first 24 hours</h1></div></section>
{first_steps()}
<section><div class="wrap narrow"><h2>Preventing water damage</h2><ul class="ticks">
<li>Replace rubber washing-machine hoses with braided stainless lines every 5 years.</li>
<li>Know where your main shut-off is, and make sure it turns.</li>
<li>Insulate pipes in exterior walls, attics, garages and crawl spaces.</li>
<li>Keep gutters and downspouts clear and extended away from the foundation.</li>
<li>Test your sump pump every season, and consider a battery backup.</li>
<li>Put inexpensive water alarms under sinks, water heaters and appliances.</li>
<li>Watch your water bill. An unexplained jump can mean a hidden leak.</li></ul></div></section>{cta_band(nat)}"""
    page("/resources/water-damage-tips/", "Water Damage Tips: What to Do in the First 24 Hours | FixAFlood", "What to do immediately after water damage, and how to prevent it.", body)

    legal = lambda h, txt: f'<section class="page-head"><div class="wrap"><h1>{h}</h1></div></section><section><div class="wrap narrow legal">{txt}</div></section>'
    page("/privacy/", "Privacy Policy | FixAFlood", "FixAFlood privacy policy.", legal("Privacy Policy", f"""
<p><i>Last updated {TODAY}. Have counsel review before launch.</i></p>
<h3>What we collect</h3><p>When you submit a request we collect your name, phone, ZIP, city/state, a description of the damage, and technical data such as the page you came from and campaign parameters. Calls to our tracking numbers may be recorded for quality and lead verification.</p>
<h3>How we use it</h3><p>We share your request with the one independent restoration company that serves your area so it can contact you. We do not sell your information to lead lists or to multiple contractors.</p>
<h3>Texts and calls</h3><p>By submitting a request and giving consent, you agree to be contacted by FixAFlood and that partner about your request. Reply STOP to opt out of texts.</p>
<h3>Contact</h3><p>{CFG['contact_email']}</p>"""), noindex=True)
    page("/terms/", "Terms of Use | FixAFlood", "FixAFlood terms of use.", legal("Terms of Use", f"""
<p><i>Last updated {TODAY}. Have counsel review before launch.</i></p>
<p>FixAFlood.com is a free referral service operated by {CFG['network_name']}. FixAFlood does not perform restoration, construction or remediation work and is not a party to any agreement between you and a contractor. Partner companies are independently owned and operated and are solely responsible for their estimates, licensing, insurance, workmanship and warranties. Information on this site is general guidance, not professional, legal or insurance advice."""), noindex=True)


def build_redirects():
    """Old WordPress URLs -> new pages (meta refresh + canonical; GitHub Pages has no server redirects)."""
    m = {
        "/emergency-carpet-water-extraction-san-francisco/": "/water-damage/california/san-francisco/",
        "/carpetcleaning/": "/services/water-extraction/",
        "/water-damage-tips-san-francisco-ca/": "/resources/water-damage-tips/",
        "/water-damage-faq/": "/faq/",
        "/testimonials/": "/how-it-works/",
    }
    for old, new in m.items():
        write(old, f'<!doctype html><html><head><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="{BASE}{new}"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url={new}"></head><body><a href="{new}">This page has moved.</a><script>location.replace("{new}")</script></body></html>')
    return m


def build_404():
    body = f"""<section class="page-head"><div class="wrap"><h1>Page not found</h1><p class="lead">Water emergency? Don't wait. Call <a href="tel:{tel(CFG['national_phone'])}">{CFG['national_phone']}</a>.</p>
<p><a class="btn btn-primary" href="/water-damage/">Find your city</a></p></div></section>"""
    page("/404.html", "Page Not Found | FixAFlood", "Page not found.", body, noindex=True)


def build_static():
    os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
    for f in ("style.css", "app.js", "favicon.svg"):
        shutil.copy(os.path.join(ROOT, "assets", f), os.path.join(OUT, "assets", f))
    public = [{"id": t["id"], "city": t["city"], "state": t["state"], "status": "available" if t["status"] == "available" else "claimed",
               "phone": t.get("tracking_phone", "")} for t in TERR.values()]
    json.dump(public, open(os.path.join(OUT, "data", "territories.json"), "w"), separators=(",", ":"))
    open(os.path.join(OUT, "CNAME"), "w").write(CFG["domain"] + "\n")
    open(os.path.join(OUT, ".nojekyll"), "w").write("")
    open(os.path.join(OUT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\nSitemap: {BASE}/sitemap.xml\n")
    urls = "".join(f"<url><loc>{BASE}{p}</loc><lastmod>{TODAY}</lastmod></url>" for p in SITEMAP)
    open(os.path.join(OUT, "sitemap.xml"), "w").write(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>')


def main():
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    build_home()
    build_locations_index()
    for name, st, hz, cities in STATES:
        build_state(name, st, hz, cities)
        for c in cities:
            build_metro(name, st, hz, cities, c)
    build_services()
    build_territories()
    build_simple()
    build_404()
    build_redirects()
    build_static()
    print(f"Built {len(SITEMAP)} indexable pages -> {OUT}")


if __name__ == "__main__":
    main()
