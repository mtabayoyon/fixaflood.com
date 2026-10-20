# FixAFlood

AI-assisted triage for water, fire & smoke, and mold damage. Homeowners answer a few guided questions, give contact info and consent, get an instant assessment, and the lead is routed to the licensed restoration company for their territory.

## Structure
```
index.html            Assistant (guided chat + lead gate + results)
pros/index.html       Coverage directory (Allied featured for SF Bay Area)
pros/partners.html    Territory license page for contractors
assets/               style.css, app.js, config.js
data/territories.json Territories keyed by ZIP3 (SF Bay Area licensed, others open placeholders)
data/providers.json   Provider profiles (Allied Restoration Company + placeholder)
data/pricing.json     ARC Standard rates + Bay Area region factors used for cost ranges
worker/               Cloudflare Worker API (AI assessment, routing, n8n forwarding)
CNAME                 fixaflood.com
```

## 1. Deploy the site (GitHub Pages)
1. Create a repo (e.g. `fixaflood`) and push these files.
2. Settings → Pages → Deploy from branch `main`, root folder.
3. DNS for fixaflood.com: point the web records only.
   - Apex `A` records: 185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153
   - `www` `CNAME` → `<your-github-username>.github.io`
   - **Leave MX and email TXT records (SPF/DKIM/DMARC) untouched** so fixaflood.com email keeps working.
4. Enable "Enforce HTTPS" once the certificate is issued.

Until step 2 below is done the site runs in **demo mode**: a basic rule-based assessment, and the lead is logged to the browser console only.

## 2. Deploy the API (Cloudflare Worker)
```
cd worker
npx wrangler login
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put N8N_WEBHOOK_URL
npx wrangler deploy
```
Copy the Worker URL into `assets/config.js` → `API_BASE`, commit, push.

The Worker enforces the lead gate server-side: no name, phone, email and consent means no assessment.

## 3. n8n
Create a Webhook node (POST). Each lead arrives as JSON with `leadId`, `contact`, `routing.providerSlug`, `assessment`, `score {points, tier}`, and base64 `photos`. Branch on `routing.providerSlug`: send SMS/email to the provider; open territories go to your own queue. Optional: enrich with property data (ATTOM, Regrid) using the address.

## Adding a licensee
1. Add a profile to `data/providers.json`.
2. In `data/territories.json` set the territory's `provider` to that slug, `status` to `licensed`, and fill `zip3`.
3. Update the provider phone placeholder for Allied before launch.

## Before launch
- Attorney review of the consent language, Terms, and Privacy Policy (TCPA/CCPA).
- Replace Allied's placeholder phone in `data/providers.json`.
- Add rate limiting / Turnstile to the Worker to block spam.

## Pricing / estimating
The AI never invents prices. It estimates scope quantities (labor hours, air mover-days, dehumidifier-days, SF of antimicrobial, etc.), and the Worker prices them from `data/pricing.json` × the region factor, with the $750 minimum. The homeowner sees a range (85%–125% of the computed total); the full line-item estimate goes to n8n with the lead.
- Rates come from ARC_pricing_with_ESWA (Standard rates only; commercial ESWA contract rates excluded).
- Equipment rates are marked "2020 list" — update before launch.
- South Bay factor (1.08) and all non–Bay Area regions (1.0) are placeholders.
- To add a metro: add a region with its ZIP3s and factor.

## Photos & video
- Homeowners can add up to 6 photos and 1 video (max 100 MB).
- The browser samples 6 still frames from the video; those frames plus the photos go to the AI for the assessment and scope.
- The original video uploads to Cloudflare R2 (`fixaflood-videos` bucket) and the lead sent to n8n includes a `videoUrl` your techs can open.
- Setup: `npx wrangler r2 bucket create fixaflood-videos`, set `API_URL` in wrangler.toml to the Worker's URL, then deploy.
- Consider an R2 lifecycle rule to delete videos after 90 days, and mention video storage in the Privacy Policy.
