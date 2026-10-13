"""Copy blocks for FixAFlood.com: hazards, services, intro variants, FAQs."""

HAZARDS = {
    "hurricane": {
        "title": "Hurricanes, tropical storms and storm surge",
        "text": "Coastal and inland {state} properties take wind-driven rain, roof breaches and storm-surge flooding during tropical systems. After a named storm, demand for drying equipment spikes within hours. Calling early gets you in the queue before the backlog builds.",
        "tip": "Photograph every room and the exterior before anything is moved. Your adjuster will ask for it.",
    },
    "humid": {
        "title": "High humidity that speeds up mold growth",
        "text": "In {state}'s humid climate, wet drywall, insulation and subfloors can grow mold within 24–48 hours. Professional drying uses commercial dehumidifiers and moisture mapping to get materials back to dry standard, not just dry to the touch.",
        "tip": "Run the A/C and close windows to pull humidity down while help is on the way.",
    },
    "storm": {
        "title": "Severe thunderstorms, hail and flash flooding",
        "text": "Spring and summer storms across {state} bring hail-damaged roofs, overwhelmed gutters and flash flooding that pushes water into basements, crawl spaces and slab-level rooms. Wind-driven rain often soaks wall cavities where you can't see it.",
        "tip": "Check ceilings and the top of exterior walls for staining after a big storm, even if the roof looks fine.",
    },
    "freeze": {
        "title": "Frozen and burst pipes",
        "text": "Hard freezes in {state} split pipes in exterior walls, attics, garages and crawl spaces. The leak often starts when the pipe thaws, sometimes days later, and a single split line can release hundreds of gallons an hour.",
        "tip": "Know where your main water shut-off is before winter. Shutting it off fast is the single biggest way to limit damage.",
    },
    "snowmelt": {
        "title": "Snowmelt, ice dams and spring runoff",
        "text": "Ice dams on {state} roofs force meltwater under shingles and into ceilings and walls, and spring runoff saturates the soil around foundations. Slow leaks from ice dams often go unnoticed until stains or mold show up.",
        "tip": "Watch for icicles along the roof edge and water stains on top-floor ceilings in late winter.",
    },
    "basement": {
        "title": "Basement flooding and sump pump failures",
        "text": "Many {state} homes have basements, and heavy rain, high groundwater and power outages that knock out sump pumps all lead to flooded lower levels. Finished basements with carpet, drywall and stored belongings need fast extraction to save what can be saved.",
        "tip": "A battery-backup sump pump and a water alarm are cheap insurance for a finished basement.",
    },
    "river": {
        "title": "River and flash flooding",
        "text": "Communities along {state}'s rivers and creeks see rising-water flooding after heavy rain or upstream snowmelt. Floodwater is treated as Category 3 (contaminated) water and needs removal, sanitizing and documented drying, not just a shop-vac.",
        "tip": "Don't re-enter a flooded structure until power is off and it's safe. Floodwater can hide electrical and structural hazards.",
    },
    "noreaster": {
        "title": "Nor'easters and coastal storms",
        "text": "Nor'easters bring days of wind-driven rain, heavy snow loads and coastal flooding to {state}. Roof leaks, ice dams and flooded basements often show up at the same time across a whole region, so restoration crews get booked fast.",
        "tip": "Clear gutters and downspouts before storm season so water drains away from the foundation.",
    },
    "monsoon": {
        "title": "Monsoon storms and flash floods",
        "text": "Summer monsoon storms in {state} can dump inches of rain in under an hour onto hard desert soil that doesn't absorb it. Flat roofs, low-lying lots and homes near washes are especially exposed to sudden water intrusion.",
        "tip": "Check flat-roof drains and scuppers before monsoon season. Clogged ones are a leading cause of ceiling leaks.",
    },
    "slab": {
        "title": "Slab leaks and supply-line failures",
        "text": "Many {state} homes are built on concrete slabs, and pressurized lines running under or through the slab can leak for weeks before anyone notices: warm spots on floors, a running water meter, or buckling flooring. Leak detection and targeted drying limit how much flooring has to come out.",
        "tip": "If your water bill jumps with no change in usage, turn off every fixture and check whether the meter still moves.",
    },
    "hardwater": {
        "title": "Hard water and failing fixtures",
        "text": "Hard water across much of {state} wears out water heaters, washing-machine hoses, ice-maker lines and supply valves faster than average. These sudden appliance failures are among the most common indoor water losses.",
        "tip": "Replace rubber washer hoses with braided stainless lines and flush your water heater every year.",
    },
    "atmospheric": {
        "title": "Atmospheric river storms",
        "text": "{state}'s winter atmospheric rivers bring days of heavy rain that overwhelm roofs, drainage and hillside lots. Water often comes in through windows, roof penetrations and below-grade walls at the same time across a whole region.",
        "tip": "Clear roof valleys, gutters and yard drains in the fall, before the first big storm.",
    },
    "aging": {
        "title": "Older plumbing and building stock",
        "text": "Much of {state}'s housing stock includes older homes and multi-unit buildings with galvanized or cast-iron plumbing. Pinhole leaks, failed drain lines and water from an upstairs unit are common, and multi-unit losses often involve more than one insurance policy.",
        "tip": "In a multi-unit building, notify your property manager and neighbors right away. The source may be another unit.",
    },
    "pacificrain": {
        "title": "Months of steady Pacific Northwest rain",
        "text": "Long rainy seasons in {state} mean slow, persistent water intrusion through roofs, siding, windows and crawl spaces. Constant moisture lets mold and rot take hold in hidden cavities long before visible damage appears.",
        "tip": "Get under the house once a season. Standing water or a musty smell in the crawl space is an early warning.",
    },
    "tropical": {
        "title": "Tropical storms and heavy trade-wind rain",
        "text": "Heavy rain bands, tropical storms and persistent humidity in {state} drive water into homes and create ideal mold conditions. Island logistics make fast mitigation even more important, because waiting on materials stretches the timeline.",
        "tip": "Move valuables and electronics off the floor and run fans and dehumidifiers immediately.",
    },
}

SERVICES = [
    {
        "slug": "water-damage-restoration",
        "name": "Water Damage Restoration",
        "short": "Full mitigation and repair after leaks, bursts and floods.",
        "intro": "Water damage restoration covers everything from the first emergency call to putting the room back together: water extraction, moisture mapping, structural drying, antimicrobial treatment, and rebuilding drywall, flooring and finishes.",
        "steps": ["Emergency response and source shut-off", "Inspection, moisture mapping and photo documentation", "Water extraction with truck-mount or portable units", "Controlled demolition of unsalvageable materials", "Structural drying with air movers and dehumidifiers", "Daily moisture readings until dry standard is met", "Repairs and rebuild"],
        "signs": ["Standing water or soaked carpet", "Bubbling paint or sagging drywall", "Warped or cupping hardwood", "Musty odor that won't go away"],
    },
    {
        "slug": "flood-cleanup",
        "name": "Flood Cleanup",
        "short": "Rising-water, storm and groundwater flood response.",
        "intro": "Floodwater from storms, rivers or groundwater is Category 3 water: it carries bacteria, chemicals and debris. Flood cleanup means safe removal, cleaning and sanitizing, removing porous materials that can't be saved, and drying the structure to industry standards.",
        "steps": ["Safety assessment (power, gas, structural)", "Pump-out and extraction", "Debris and mud removal", "Removal of affected drywall, insulation and flooring", "Cleaning and antimicrobial application", "Structural drying and verification"],
        "signs": ["Water entered from outside or below grade", "Mud or silt left behind", "Sewage-like odor", "Water reached outlets or HVAC equipment"],
    },
    {
        "slug": "burst-pipe-repair",
        "name": "Burst & Frozen Pipe Water Damage",
        "short": "Fast response when a supply line fails.",
        "intro": "A burst supply line releases clean water under pressure, fast. The sooner extraction and drying start, the more of the structure and contents can be saved instead of torn out. Most burst-pipe losses that are handled quickly stay Category 1 (clean water) losses.",
        "steps": ["Shut off the main and isolate the line", "Extract standing water", "Open wall cavities only where needed", "Dry in place where possible", "Coordinate the plumbing repair", "Restore finishes"],
        "signs": ["Sudden loss of water pressure", "Water coming through a ceiling", "Hissing sound in walls", "Ice on exposed pipes"],
    },
    {
        "slug": "sewage-cleanup",
        "name": "Sewage Backup Cleanup",
        "short": "Safe removal and sanitizing of Category 3 water.",
        "intro": "Sewage backups from toilets, floor drains or a failed main line are a health hazard. Cleanup requires protective equipment, removal of contaminated porous materials, disinfection, and documented drying. It is not a DIY job.",
        "steps": ["Contain the affected area", "Remove sewage and contaminated materials", "Clean and disinfect all surfaces", "Dry the structure", "Deodorize", "Verify and rebuild"],
        "signs": ["Water coming up from floor drains or toilets", "Gurgling drains", "Strong sewage odor", "Multiple fixtures backing up at once"],
    },
    {
        "slug": "basement-flooding",
        "name": "Basement Flooding",
        "short": "Pump-out, drying and cleanup for flooded lower levels.",
        "intro": "Basements flood from heavy rain, high groundwater, failed sump pumps and plumbing failures. Finished basements need fast extraction and drying to save flooring, walls and stored belongings, and to keep mold out of the rest of the house.",
        "steps": ["Pump out standing water", "Move and protect contents", "Remove wet carpet pad and baseboards", "Dry walls, slab and framing", "Treat for mold prevention", "Restore finished areas"],
        "signs": ["Water at the base of foundation walls", "Sump pump running constantly or not at all", "Efflorescence (white residue) on concrete", "Damp, musty basement air"],
    },
    {
        "slug": "mold-remediation",
        "name": "Mold Remediation",
        "short": "Containment and removal when water damage leads to mold.",
        "intro": "Mold follows water. When moisture sits for more than a day or two, growth can start inside walls, under flooring and in crawl spaces. Proper remediation contains the area, removes affected materials, cleans the air with HEPA filtration, and fixes the moisture source so it doesn't come back.",
        "steps": ["Find and fix the moisture source", "Set up containment and negative air", "Remove contaminated materials", "HEPA vacuum and clean surfaces", "Dry and treat the structure", "Post-remediation verification"],
        "signs": ["Visible spotting on walls or ceilings", "Persistent musty smell", "Past leak that was never professionally dried", "Allergy-like symptoms that improve when you leave home"],
    },
    {
        "slug": "storm-damage",
        "name": "Storm Damage Restoration",
        "short": "Roof tarping, board-up and water removal after storms.",
        "intro": "Storms cause damage in layers: roof and window breaches first, then water intrusion, then secondary damage like mold. Storm response stabilizes the property with tarping and board-up, then moves into extraction, drying and repair.",
        "steps": ["Emergency tarping and board-up", "Water extraction", "Debris removal", "Structural drying", "Insurance documentation", "Repairs"],
        "signs": ["Missing shingles or exposed roof deck", "Broken windows or doors", "Water stains spreading across ceilings", "Fallen trees or limbs on the structure"],
    },
    {
        "slug": "water-extraction",
        "name": "Emergency Water Extraction",
        "short": "Remove standing water from carpet, floors and structure.",
        "intro": "Extraction is the most important first step in any water loss. Removing water with commercial extraction equipment cuts drying time dramatically compared with fans alone. Fast extraction is often the difference between drying carpet in place and replacing it.",
        "steps": ["Truck-mount or portable extraction", "Carpet and pad evaluation", "Hard-surface water removal", "Subfloor and wall moisture checks", "Set drying equipment", "Monitor until dry"],
        "signs": ["Squishy or soaked carpet", "Standing water on hard floors", "Water under appliances", "Wet baseboards"],
    },
]

INTROS = [
    "Water damage in {city} doesn't wait for business hours, and neither does FixAFlood. One call or form connects you with a licensed, independently owned restoration company that serves {city}, available 24/7 for extraction, drying and repair.",
    "When water is coming into your {city} home or business, the first hour matters most. FixAFlood connects you with one vetted local restoration company covering {city}, {st}. No call centers and no bidding wars, just a crew that can get moving.",
    "Burst pipe, flooded basement, roof leak or sewage backup? FixAFlood routes {city} property owners to a single licensed water damage specialist for their area: IICRC-trained, insured, and on call around the clock.",
    "FixAFlood gives {city} homeowners, landlords and businesses one number for water emergencies. Your request goes to the exclusive restoration partner for {city}, so you talk to the people who will actually show up.",
]

HOW_IT_WORKS = [
    ("Call or submit the form", "Tell us what happened and where. It takes about 60 seconds."),
    ("We connect you instantly", "Your request goes to the one licensed restoration company that serves your area. It is never sold to a list."),
    ("They call you back fast", "The local team confirms details, gives you an arrival window and tells you what to do in the meantime."),
    ("Mitigation and insurance help", "They extract water, dry the structure, document everything for your insurer and handle repairs."),
]
