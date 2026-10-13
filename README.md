# FixAFlood.com: National Water Damage Lead Generation System

Static GitHub Pages site and n8n lead routing, sold as **exclusive metro territory licenses**.

## What's in here

| Path | What it is |
|---|---|
| `build.py` | Generator. Run `python3 build.py` and it rebuilds `/docs` (the deployable site). |
| `config.json` | National phone, webhook URLs, GA4 ID, emails. **Edit before launch.** |
| `data/locations.py` | 50 states, hazard profiles, 340 metros. Add or remove cities here. |
| `data/territories.json` | **Territory registry.** One record per metro: `status` (available / claimed / house), `licensee`, `tracking_phone`, `tier`, `license_start`. |
| `content.py` | All page copy: hazards, services, intros, how-it-works. |
| `assets/` | CSS, JS (form submit, UTM capture, call tracking events), favicon. |
| `n8n/fixaflood-lead-routing.json` | Import into n8n. Webhook → spam filter → territory lookup → email + SMS to the licensee → Google Sheet log. |
| `n8n/fixaflood-territory-applications.json` | Import into n8n. Contractor applications → email + Sheet. |
| `n8n/make_workflows.py` | Regenerates both workflows. |
| `docs/` | Built site: 416 indexable pages, sitemap, robots, CNAME, 404, old-URL redirects. |

## Site map

- `/`: national homepage and lead form (state + city routing)
- `/water-damage/`: all-states index
- `/water-damage/{state}/`: 50 state hubs with local hazard content
- `/water-damage/{state}/{city}/`: 340 metro pages. Each one shows that territory's tracking number, carries a lead form tagged with its `territory_id`, and has state-specific hazard content, FAQ schema and nearby-city links
- `/services/{8 services}/`
- `/territories/`: contractor sales page, live availability grid and application form
- `/how-it-works/`, `/faq/`, `/about/`, `/contact/`, `/resources/water-damage-tips/`, `/privacy/`, `/terms/`

## Selling a territory (the whole ops loop)

1. A contractor applies on `/territories/`. You get an email, and the application is logged to the Sheet.
2. Verify their license, GL and workers' comp, IICRC, and 24/7 dispatch. Sign the license agreement.
3. Buy a CallRail or Twilio number for the metro and forward it to the licensee's dispatch line.
4. In `data/territories.json`, set `"status": "claimed"`, `"licensee"`, `"tracking_phone"` and `"license_start"`.
5. In n8n, open **Route to Territory Owner** and add the licensee to `LICENSEES`: `"tx-houston": { company, emails:[...], sms:["+1..."] }`.
6. Run `python3 build.py`, then commit and push. The metro page now shows their number, and the chip on `/territories/` flips to Claimed.

Leads from **unsold** metros still come to `leads@fixaflood.com`, tagged `UNSOLD TERRITORY`. Use them two ways: send them to Allied or a trusted contractor, and show them to prospects as proof of demand ("Houston sent us 31 leads last month").

## Launch checklist

**Before DNS cutover**
- [ ] Get a national toll-free or vanity number (CallRail) and put it in `config.json` → `national_phone` / `_e164`. The current default is the old (415) number from the WordPress site.
- [ ] Set up n8n: import both workflows. Add SMTP credentials to the email nodes and Twilio credentials plus a `from` number to the SMS node. Create a Google Sheet with `Leads` and `Territory Applications` tabs and paste its ID into both Sheet nodes. Fill in `ARC` in the router with real dispatch emails and cells. **Activate** both workflows.
- [ ] Put the production webhook URLs (`https://<your n8n>/webhook/fixaflood-lead` and `/fixaflood-territory`) into `config.json`, then rebuild. n8n must be reachable over public HTTPS (Cloudflare Tunnel works well for the barn server).
- [ ] Set up mailboxes: `leads@`, `help@`, `partners@fixaflood.com`.
- [ ] Add your GA4 ID and Search Console verification to `config.json`.
- [ ] Have counsel review `/privacy/`, `/terms/`, the TCPA consent line on the form, and the territory license agreement. Also check state referral-service rules where they apply.
- [ ] Make sure the "prompt callback / 24/7" promise on the metro FAQ matches what the license agreement requires.

**Deploy (same model as your other sites)**
1. Create the repo `mtabayoyon/fixaflood` and push this folder.
2. Settings → Pages → Deploy from branch `main`, folder `/docs`.
3. At the DNS host, add an apex `A` record for GitHub Pages (185.199.108-111.153) and a `www` CNAME to `mtabayoyon.github.io`. Then turn on Enforce HTTPS.
4. Submit `https://fixaflood.com/sitemap.xml` in Search Console.
5. Shut down the WordPress hosting after DNS propagates.

**Old WordPress URLs** are covered by meta-refresh plus canonical stubs:
`/emergency-carpet-water-extraction-san-francisco/` → SF metro page, `/carpetcleaning/` → water extraction, `/water-damage-tips-san-francisco-ca/` → tips, `/water-damage-faq/` → FAQ, `/testimonials/` → How It Works. `/about/` and `/contact/` keep their URLs.

## Growth levers after launch
- Google Local Services Ads or PPC in metros you're selling first. Paid leads prove volume fastest.
- City × service pages (for example `/water-damage/texas/houston/burst-pipe/`) once metros are indexing.
- A licensee portal or monthly lead report built from the Sheet (n8n cron → per-licensee email).
- Move `LICENSEES` from the Code node into the Google Sheet so territories can be managed without editing code.
