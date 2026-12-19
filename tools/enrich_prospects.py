#!/usr/bin/env python3
"""Find a contact email and (when the site names one) an owner / manager name on each prospect's own website.
Runs in GitHub Actions. Reads and writes bd_prospects through the Supabase Management API.
Prints only counts: the repo is public, so no prospect data goes in the logs."""
import asyncio, json, os, re, sys, urllib.parse
import aiohttp
import gender_guesser.detector as gd
GD = gd.Detector(case_sensitive=False)

REF = os.environ.get("PROJECT_REF", "ndmpnrolasnmififwhah")
TOKEN = os.environ["SUPABASE_ACCESS_TOKEN"]
VERTICAL = os.environ.get("VERTICAL", "roofer")
LIMIT = int(os.environ.get("LIMIT", "6000"))
API = f"https://api.supabase.com/v1/projects/{REF}/database/query"
UA = "Mozilla/5.0 (compatible; FixAFloodBot/1.0; +https://fixaflood.com)"
PAGES = ["", "contact", "contact-us", "about", "about-us", "our-team", "team"]
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
JUNK = re.compile(r"(example|sentry|wixpress|godaddy|domain\.com|yourdomain|email\.com|@2x|\.png|\.jpg|\.gif|\.webp|\.svg|noreply|no-reply|privacy@|abuse@|webmaster@|wordpress|squarespace|schema\.org)", re.I)
TITLES = r"(Owner|Co-Owner|Founder|Co-Founder|President|CEO|General Manager|Operations Manager|Office Manager|Principal|Managing Partner|Vice President)"
NAME = r"([A-Z][a-z]{1,15}(?:\s[A-Z]\.)?\s[A-Z][a-zA-Z'\-]{1,20})"
NAME_RES = [re.compile(NAME + r"\s*[,\-–|]\s*" + TITLES), re.compile(TITLES + r"\s*[:,\-–]?\s*" + NAME),
            re.compile(r"(?:founded|owned|started)\s+(?:in \d{4}\s+)?by\s+" + NAME)]
BAD_NAME = re.compile(r"\b(Roofing|Roof|Company|Services|Contact|Call|Free|Our|The|About|Home|Inc|LLC|Read|More|Learn|Click|Get|Request|Quote|Estimate|Google|Facebook|Privacy|Terms|Copyright)\b", re.I)

async def q(session, sql):
    async with session.post(API, json={"query": sql}, headers={"Authorization": "Bearer " + TOKEN}) as r:
        t = await r.text()
        if r.status >= 300: raise RuntimeError(f"query failed {r.status}")
        return json.loads(t)

def clean_text(html):
    html = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html)
    return re.sub(r"\s+", " ", re.sub(r"(?s)<[^>]+>", " ", html))

def pick_email(emails, host):
    good = [urllib.parse.unquote(e).strip(" .").lower() for e in emails]
    good = [e for e in good if EMAIL_RE.fullmatch(e) and not JUNK.search(e)]
    if not good: return None
    base = host.lower().removeprefix("www.")
    same = [e for e in good if e.split("@")[1].endswith(base.split(":")[0])]
    pref = same or good
    for k in ("info@", "office@", "contact@", "sales@", "hello@", "service@"):
        for e in pref:
            if e.startswith(k): return e
    return pref[0]

def pick_name(text):
    for rx in NAME_RES:
        for m in rx.finditer(text):
            g = [x for x in m.groups() if x]
            title = next((x for x in g if re.fullmatch(TITLES, x)), None)
            name = next((x for x in g if not re.fullmatch(TITLES, x)), None)
            if name and not BAD_NAME.search(name) and GD.get_gender(name.split()[0]) != "unknown": return name.strip(), title
    return None, None

async def fetch(session, url):
    try:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=12), allow_redirects=True, ssl=False) as r:
            if r.status != 200 or "html" not in r.headers.get("content-type", ""): return ""
            return (await r.content.read(600_000)).decode("utf-8", "ignore")
    except Exception:
        return ""

async def one(session, row, sem):
    try:
        return await one_(session, row, sem)
    except Exception:
        return None

async def one_(session, row, sem):
    site = (row.get("website") or "").strip()
    if not site: return None
    if not site.startswith("http"): site = "https://" + site
    u = urllib.parse.urlparse(site); host = u.netloc
    if not host or re.search(r"(facebook|yelp|google|instagram|linkedin|nextdoor|angi|homeadvisor)\.", host): return None
    root = f"{u.scheme}://{host}/"
    async with sem:
        emails, name, title = [], None, None
        for i, pg in enumerate(PAGES):
            html = await fetch(session, urllib.parse.urljoin(root, pg))
            if not html:
                if i == 0: break
                continue
            emails += re.findall(r"mailto:([^\"'?>\s]+)", html, re.I) + EMAIL_RE.findall(clean_text(html))
            if not name: name, title = pick_name(clean_text(html))
            if emails and name: break
            if i >= 3 and emails: break
        return {"id": row["id"], "email": pick_email(emails, host), "name": name, "title": title}

async def main():
    conn = aiohttp.TCPConnector(limit=40)
    async with aiohttp.ClientSession(connector=conn, headers={"User-Agent": UA}) as s:
        api = aiohttp.ClientSession()
        rows = await q(api, f"select id, website from bd_prospects where vertical = '{VERTICAL}' and enriched_at is null and website is not null limit {LIMIT}")
        print(f"{len(rows)} {VERTICAL} websites to check")
        sem = asyncio.Semaphore(30); done = 0; found_e = found_n = 0
        for i in range(0, len(rows), 200):
            res = await asyncio.gather(*[one(s, r, sem) for r in rows[i:i + 200]])
            batch = [{"id": r["id"], "email": (x or {}).get("email"), "contact_name": (x or {}).get("name"), "contact_title": (x or {}).get("title")} for r, x in zip(rows[i:i + 200], res)]
            found_e += sum(1 for b in batch if b["email"]); found_n += sum(1 for b in batch if b["contact_name"])
            js = json.dumps(batch).replace("'", "''")
            await q(api, f"""update bd_prospects p set email = coalesce(x.email, p.email), contact_name = coalesce(x.contact_name, p.contact_name),
              contact_title = coalesce(x.contact_title, p.contact_title), enriched_at = now()
              from jsonb_to_recordset('{js}'::jsonb) as x(id uuid, email text, contact_name text, contact_title text) where p.id = x.id""")
            done += len(batch); print(f"checked {done}, emails {found_e}, names {found_n}", flush=True)
        await api.close()

asyncio.run(main())
