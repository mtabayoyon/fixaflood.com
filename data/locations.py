"""States, hazard profiles, and top metros for FixAFlood.com.

hazards: keys into HAZARDS in build.py (first = primary risk for that state).
cities: top metros / population centers. Add or remove freely — the build
regenerates every page, sitemap, and territory record from this file.
"""

STATES = [
    ("Alabama", "AL", ["hurricane", "humid", "storm"], ["Birmingham", "Huntsville", "Montgomery", "Mobile", "Tuscaloosa"]),
    ("Alaska", "AK", ["freeze", "snowmelt"], ["Anchorage", "Fairbanks", "Juneau", "Wasilla"]),
    ("Arizona", "AZ", ["monsoon", "slab", "hardwater"], ["Phoenix", "Tucson", "Mesa", "Chandler", "Scottsdale", "Gilbert", "Glendale", "Tempe", "Peoria", "Flagstaff"]),
    ("Arkansas", "AR", ["storm", "humid", "basement"], ["Little Rock", "Fayetteville", "Fort Smith", "Springdale", "Jonesboro", "Bentonville"]),
    ("California", "CA", ["atmospheric", "slab", "aging"], ["Los Angeles", "San Diego", "San Jose", "San Francisco", "Fresno", "Sacramento", "Long Beach", "Oakland", "Bakersfield", "Anaheim", "Santa Ana", "Riverside", "Irvine", "Stockton", "Fremont", "Santa Rosa", "Walnut Creek", "Petaluma", "Santa Clara", "Sunnyvale", "Pasadena", "Ontario", "Modesto", "Oxnard", "Huntington Beach"]),
    ("Colorado", "CO", ["freeze", "snowmelt", "storm"], ["Denver", "Colorado Springs", "Aurora", "Fort Collins", "Lakewood", "Boulder", "Pueblo", "Thornton"]),
    ("Connecticut", "CT", ["noreaster", "freeze", "basement"], ["Bridgeport", "New Haven", "Hartford", "Stamford", "Waterbury", "Norwalk"]),
    ("Delaware", "DE", ["noreaster", "hurricane", "basement"], ["Wilmington", "Dover", "Newark", "Middletown"]),
    ("Florida", "FL", ["hurricane", "humid", "storm"], ["Jacksonville", "Miami", "Tampa", "Orlando", "St. Petersburg", "Fort Lauderdale", "Tallahassee", "Cape Coral", "Fort Myers", "Sarasota", "West Palm Beach", "Naples", "Pensacola", "Gainesville", "Port St. Lucie", "Boca Raton"]),
    ("Georgia", "GA", ["storm", "humid", "hurricane"], ["Atlanta", "Augusta", "Columbus", "Savannah", "Athens", "Macon", "Marietta", "Alpharetta"]),
    ("Hawaii", "HI", ["tropical", "humid"], ["Honolulu", "Hilo", "Kailua", "Kahului"]),
    ("Idaho", "ID", ["freeze", "snowmelt"], ["Boise", "Meridian", "Nampa", "Idaho Falls", "Coeur d'Alene"]),
    ("Illinois", "IL", ["basement", "freeze", "storm"], ["Chicago", "Aurora", "Naperville", "Joliet", "Rockford", "Springfield", "Peoria", "Schaumburg", "Evanston"]),
    ("Indiana", "IN", ["basement", "freeze", "storm"], ["Indianapolis", "Fort Wayne", "Evansville", "South Bend", "Carmel", "Bloomington"]),
    ("Iowa", "IA", ["basement", "freeze", "river"], ["Des Moines", "Cedar Rapids", "Davenport", "Sioux City", "Iowa City"]),
    ("Kansas", "KS", ["storm", "basement", "freeze"], ["Wichita", "Overland Park", "Kansas City", "Olathe", "Topeka", "Lawrence"]),
    ("Kentucky", "KY", ["river", "basement", "storm"], ["Louisville", "Lexington", "Bowling Green", "Owensboro", "Covington"]),
    ("Louisiana", "LA", ["hurricane", "humid", "river"], ["New Orleans", "Baton Rouge", "Shreveport", "Lafayette", "Lake Charles", "Metairie"]),
    ("Maine", "ME", ["freeze", "noreaster"], ["Portland", "Lewiston", "Bangor", "South Portland"]),
    ("Maryland", "MD", ["noreaster", "basement", "hurricane"], ["Baltimore", "Columbia", "Germantown", "Silver Spring", "Frederick", "Rockville", "Annapolis"]),
    ("Massachusetts", "MA", ["noreaster", "freeze", "basement"], ["Boston", "Worcester", "Springfield", "Cambridge", "Lowell", "Brockton", "Quincy", "Newton"]),
    ("Michigan", "MI", ["basement", "freeze", "snowmelt"], ["Detroit", "Grand Rapids", "Warren", "Sterling Heights", "Ann Arbor", "Lansing", "Troy", "Kalamazoo"]),
    ("Minnesota", "MN", ["freeze", "basement", "snowmelt"], ["Minneapolis", "St. Paul", "Rochester", "Duluth", "Bloomington", "Plymouth"]),
    ("Mississippi", "MS", ["hurricane", "humid", "river"], ["Jackson", "Gulfport", "Southaven", "Hattiesburg", "Biloxi"]),
    ("Missouri", "MO", ["basement", "river", "storm"], ["Kansas City", "St. Louis", "Springfield", "Columbia", "Independence", "Lee's Summit"]),
    ("Montana", "MT", ["freeze", "snowmelt"], ["Billings", "Missoula", "Great Falls", "Bozeman", "Helena"]),
    ("Nebraska", "NE", ["basement", "freeze", "storm"], ["Omaha", "Lincoln", "Bellevue", "Grand Island"]),
    ("Nevada", "NV", ["slab", "monsoon", "hardwater"], ["Las Vegas", "Henderson", "Reno", "North Las Vegas", "Sparks"]),
    ("New Hampshire", "NH", ["freeze", "noreaster"], ["Manchester", "Nashua", "Concord", "Portsmouth"]),
    ("New Jersey", "NJ", ["noreaster", "basement", "hurricane"], ["Newark", "Jersey City", "Paterson", "Elizabeth", "Edison", "Toms River", "Trenton", "Cherry Hill", "Princeton"]),
    ("New Mexico", "NM", ["monsoon", "freeze"], ["Albuquerque", "Las Cruces", "Rio Rancho", "Santa Fe"]),
    ("New York", "NY", ["noreaster", "freeze", "aging"], ["New York City", "Brooklyn", "Queens", "Bronx", "Staten Island", "Buffalo", "Rochester", "Yonkers", "Syracuse", "Albany", "White Plains", "Long Island"]),
    ("North Carolina", "NC", ["hurricane", "storm", "humid"], ["Charlotte", "Raleigh", "Greensboro", "Durham", "Winston-Salem", "Fayetteville", "Wilmington", "Asheville", "Cary"]),
    ("North Dakota", "ND", ["freeze", "river", "snowmelt"], ["Fargo", "Bismarck", "Grand Forks", "Minot"]),
    ("Ohio", "OH", ["basement", "freeze", "storm"], ["Columbus", "Cleveland", "Cincinnati", "Toledo", "Akron", "Dayton", "Canton"]),
    ("Oklahoma", "OK", ["storm", "freeze", "slab"], ["Oklahoma City", "Tulsa", "Norman", "Broken Arrow", "Edmond"]),
    ("Oregon", "OR", ["pacificrain", "freeze"], ["Portland", "Salem", "Eugene", "Gresham", "Hillsboro", "Bend", "Beaverton", "Medford"]),
    ("Pennsylvania", "PA", ["basement", "freeze", "aging"], ["Philadelphia", "Pittsburgh", "Allentown", "Erie", "Reading", "Scranton", "Lancaster", "Harrisburg"]),
    ("Rhode Island", "RI", ["noreaster", "hurricane", "freeze"], ["Providence", "Warwick", "Cranston", "Pawtucket", "Newport"]),
    ("South Carolina", "SC", ["hurricane", "humid", "storm"], ["Charleston", "Columbia", "North Charleston", "Mount Pleasant", "Greenville", "Myrtle Beach", "Rock Hill"]),
    ("South Dakota", "SD", ["freeze", "basement"], ["Sioux Falls", "Rapid City", "Aberdeen"]),
    ("Tennessee", "TN", ["storm", "river", "humid"], ["Nashville", "Memphis", "Knoxville", "Chattanooga", "Clarksville", "Murfreesboro", "Franklin"]),
    ("Texas", "TX", ["hurricane", "storm", "slab"], ["Houston", "San Antonio", "Dallas", "Austin", "Fort Worth", "El Paso", "Arlington", "Corpus Christi", "Plano", "Lubbock", "Irving", "Frisco", "McKinney", "Sugar Land", "The Woodlands", "Galveston", "Round Rock", "Waco"]),
    ("Utah", "UT", ["freeze", "snowmelt", "hardwater"], ["Salt Lake City", "West Valley City", "Provo", "West Jordan", "Orem", "St. George", "Ogden"]),
    ("Vermont", "VT", ["freeze", "snowmelt", "river"], ["Burlington", "South Burlington", "Rutland", "Montpelier"]),
    ("Virginia", "VA", ["hurricane", "noreaster", "basement"], ["Virginia Beach", "Norfolk", "Chesapeake", "Richmond", "Arlington", "Alexandria", "Newport News", "Fairfax", "Roanoke"]),
    ("Washington", "WA", ["pacificrain", "freeze", "aging"], ["Seattle", "Spokane", "Tacoma", "Vancouver", "Bellevue", "Kent", "Everett", "Redmond", "Olympia"]),
    ("West Virginia", "WV", ["river", "freeze", "basement"], ["Charleston", "Huntington", "Morgantown", "Parkersburg"]),
    ("Wisconsin", "WI", ["freeze", "basement", "snowmelt"], ["Milwaukee", "Madison", "Green Bay", "Kenosha", "Racine", "Appleton"]),
    ("Wyoming", "WY", ["freeze", "snowmelt"], ["Cheyenne", "Casper", "Laramie", "Gillette"]),
]

# Metros Michael's own companies serve directly ("house" territories).
HOUSE_TERRITORIES = {
    "CA": {
        "company": "Allied Restoration Company",
        "cities": ["San Francisco", "Oakland", "San Jose", "Walnut Creek", "Petaluma",
                   "Santa Rosa", "Fremont", "Santa Clara", "Sunnyvale"],
    },
}
