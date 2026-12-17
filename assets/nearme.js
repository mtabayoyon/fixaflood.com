/* FixAFlood "near me" search, shared by /near-me/ and the homepage.
   Order served: exclusive partner (only), else Verified claimed listings, then up to 3 local companies to fill in. */
(function () {
  if (!document.getElementById("nmc-css")) { var st = document.createElement("style"); st.id = "nmc-css"; st.textContent = ".nmc{border:1px solid #d9e0e8;border-radius:14px;padding:14px 16px;background:#fff;color:#14202e}\n.nmc h3{margin:0;font-size:1.05rem;line-height:1.3;color:#00264d}\n.nmc-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}\n.nmc p{margin:5px 0}.nmc-rate b{color:#b7791f}.nmc-rate span,.nmc-addr{color:#5b6676;font-size:.88rem}\n.nmc-badge{font-size:.7rem;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap;text-transform:uppercase;letter-spacing:.03em}\n.nmc-badge.ok{background:#e3f6ea;color:#11743b}.nmc-badge.ex{background:#e8590c;color:#fff}\n.nmc-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px!important}\n.nmc-btn{font-size:.85rem;font-weight:600;padding:6px 11px;border:1px solid #d9e0e8;border-radius:999px;text-decoration:none;color:#00264d;background:#fff}\n.nmc-btn:hover{border-color:#00264d}.nmc-call{background:#00264d;color:#fff;border-color:#00264d}.nmc-req{border-color:#e8590c;color:#c2410c}"; document.head.appendChild(st); }
  var HOUSE_ZIP3 = ["940","941","943","944","945","946","947","948","949","950","951","954"];
  var HOUSE_METROS = ["ca-oakland","ca-petaluma","ca-san-francisco","ca-san-jose","ca-santa-rosa","ca-sunnyvale","ca-walnut-creek"];
  var ALLIED = { company: "Allied Restoration Company", phone: "", website: "https://alliedrestorationcompany.com", note: "Serving the San Francisco Bay Area since 2011" };
  var data = null, status = {};
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function load() {
    if (data) return Promise.resolve(data);
    return fetch("/data/nearme.json").then(function (r) { return r.json(); }).then(function (j) { data = j; return j; });
  }
  function getStatus(s) {
    if (status[s]) return Promise.resolve(status[s]);
    if (!window.FAF_FN) return Promise.resolve({});
    return window.FAF_FN({ action: "status", service: s }).then(function (j) { status[s] = j || {}; return status[s]; }).catch(function () { return {}; });
  }
  function km(a, b) { var p = Math.PI / 180, x = Math.sin((b[0] - a[0]) * p / 2), y = Math.sin((b[1] - a[1]) * p / 2); return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a[0] * p) * Math.cos(b[0] * p) * y * y)); }
  // where: {zip:"94952"} or {ll:[lat,lng]} -> {id, km, zip, zip3}
  function locate(where) {
    return load().then(function () {
      if (where.zip) {
        var z3 = String(where.zip).slice(0, 3), hit = data.zip3[z3];
        if (!hit) throw new Error("zip");
        return { id: hit[0], km: hit[1], zip: where.zip, zip3: z3 };
      }
      var best = null;
      Object.keys(data.metros).forEach(function (id) { var d = km(where.ll, data.metros[id].ll); if (!best || d < best.km) best = { id: id, km: d }; });
      return best;
    });
  }
  function host(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } }
  // listing row: [lid, name, phone, rating, reviews, address, profileUrl, website]
  function card(l, badge, opts) {
    opts = opts || {};
    var phone = l[2], web = l[7];
    var links = "";
    if (phone) links += '<a class="nmc-btn nmc-call" href="tel:' + esc(phone.replace(/[^0-9+]/g, "")) + '">Call ' + esc(phone) + "</a>";
    if (web) links += '<a class="nmc-btn" href="' + esc(web) + '" target="_blank" rel="noopener nofollow">Website</a>';
    if (l[6]) links += '<a class="nmc-btn" href="' + esc(l[6]) + '">Profile</a>';
    links += opts.requestHref ? '<a class="nmc-btn nmc-req" href="' + esc(opts.requestHref) + '">Request a callback</a>' : '<a class="nmc-btn nmc-req" href="#nmReq" data-nm-req="1">Request a callback</a>';
    var rate = l[3] ? '<p class="nmc-rate"><b>&#9733; ' + l[3] + "</b> <span>(" + Number(l[4]).toLocaleString() + " Google reviews)</span></p>" : "";
    return '<article class="nmc"><div class="nmc-top"><h3>' + esc(l[1]) + "</h3>" + (badge || "") + "</div>" + rate +
      (l[5] ? '<p class="nmc-addr">' + esc(l[5]) + "</p>" : "") +
      (web ? '<p class="nmc-addr">' + esc(host(web)) + "</p>" : "") +
      '<p class="nmc-links">' + links + "</p></article>";
  }
  // -> {metro, slug, partner(bool), house(bool), items:[[row, badgeHtml]], more, note, what}
  function results(svc, loc) {
    return Promise.all([load(), getStatus(svc)]).then(function (r) {
      var st = r[1] || {}, m = data.metros[loc.id], slug = svc === "mold" ? "mold-" + loc.id : loc.id;
      var list = (svc === "mold" ? m.m : m.w) || [], items = [], note = "";
      var miles = Math.round(loc.km * 0.621);
      if (miles > 40) note = "The closest area we cover is " + m.c + ", " + m.s + ", about " + miles + " miles away.";
      var p = (st.partners || {})[slug];
      var house = svc === "water" && (loc.zip3 ? HOUSE_ZIP3.indexOf(loc.zip3) > -1 : HOUSE_METROS.indexOf(loc.id) > -1);
      var ex = '<span class="nmc-badge ex">Exclusive FixAFlood partner</span>';
      if (p) {
        var own = (list.filter(function (l) { return l[0] === p.listing; })[0] || ["", p.company, "", 0, 0, "", "", ""]).slice();
        if (p.phone) own[2] = p.phone;
        if (p.website) own[7] = p.website;
        items.push([own, ex]);
      } else if (house) {
        items.push([["", ALLIED.company, ALLIED.phone, 0, 0, ALLIED.note, "", ALLIED.website], ex]);
      } else {
        var ver = st.verified || [];
        list.filter(function (l) { return ver.indexOf(l[0]) > -1; }).forEach(function (l) { items.push([l, '<span class="nmc-badge ok">Verified</span>']); });
        list.filter(function (l) { return ver.indexOf(l[0]) < 0; }).slice(0, Math.max(0, 3 - items.length)).forEach(function (l) { items.push([l, ""]); });
      }
      return { metro: m, slug: slug, partner: !!p, partnerName: p ? p.company : house ? ALLIED.company : "", house: house, items: items,
        more: !p && !house ? (svc === "mold" ? m.mu : m.wu) : "", note: note, what: svc === "mold" ? "mold inspectors" : "water damage companies" };
    });
  }
  window.FAF_NEAR = { load: load, locate: locate, results: results, card: card, esc: esc };
})();
