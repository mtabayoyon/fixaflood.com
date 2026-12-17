/* FixAFlood "near me" search, shared by /near-me/ and the homepage.
   Order served: exclusive partner (only), else Verified claimed listings, then up to 3 local companies to fill in. */
(function () {
  if (!document.getElementById("nmc-css")) { var st = document.createElement("style"); st.id = "nmc-css"; st.textContent = ".nmc{border:1px solid #d9e0e8;border-radius:14px;padding:14px 16px;background:#fff;color:#14202e}\n.nmc h3{margin:0;font-size:1.05rem;line-height:1.3;color:#00264d}\n.nmc-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}\n.nmc p{margin:5px 0}.nmc-rate b{color:#b7791f}.nmc-rate span,.nmc-addr{color:#5b6676;font-size:.88rem}\n.nmc-badge{font-size:.7rem;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap;text-transform:uppercase;letter-spacing:.03em}\n.nmc-badge.ok{background:#e3f6ea;color:#11743b}.nmc-badge.ex{background:#e8590c;color:#fff}\n.nmc-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px!important}\n.nmc-btn{font-size:.85rem;font-weight:600;padding:6px 11px;border:1px solid #d9e0e8;border-radius:999px;text-decoration:none;color:#00264d;background:#fff}\n.nmc-btn:hover{border-color:#00264d}.nmc-call{background:#00264d;color:#fff;border-color:#00264d}.nmc-mail{display:grid;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid #e6ebf1}.nmc-mail input,.nmc-mail textarea{padding:9px 11px;border:1px solid #d9e0e8;border-radius:9px;font:inherit;font-size:.92rem;width:100%;box-sizing:border-box;background:#fff;color:#14202e}.nmc-mh{font-weight:700;margin:0!important;color:#00264d}.nmc-mmsg{font-size:.85rem;color:#b42318;margin:0!important}.nmc-mok{color:#11743b;font-weight:600}.nmc-hp{position:absolute!important;left:-9999px;width:1px!important}.nmc-mail button{justify-self:start;cursor:pointer;font:inherit;font-size:.85rem;font-weight:600}button.nmc-btn{cursor:pointer;font-family:inherit}.nmc-svc{font-size:.84rem;color:#5b6676}.nmc-svc a{color:#00264d;font-weight:600}.nmc-phone{font-weight:700;font-size:1rem}.nmc-phone a{color:#00264d;text-decoration:none}"; document.head.appendChild(st); }
  var HOUSE_ZIP3 = ["940","941","943","944","945","946","947","948","949","950","951","954"];
  var HOUSE_METROS = ["ca-oakland","ca-petaluma","ca-san-francisco","ca-san-jose","ca-santa-rosa","ca-sunnyvale","ca-walnut-creek"];
  var ALLIED = { company: "Allied Restoration Company", phone: "(707) 533-4993", website: "https://alliedrestorationcompany.com", note: "Serving the San Francisco Bay Area since 2011" };
  var data = null, status = {}, last = {}, T0 = Date.now();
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
    if (phone) links += '<a class="nmc-btn nmc-call" href="tel:' + esc(phone.replace(/[^0-9+]/g, "")) + '">Call now</a>';
    if (web) links += '<a class="nmc-btn" href="' + esc(web) + '" target="_blank" rel="noopener nofollow">Website</a>';
    if (l[8] || opts.mailT) links += '<button type="button" class="nmc-btn" data-nm-mail="' + esc(l[0] || "") + '" data-nm-t="' + esc(opts.mailT || "") + '" data-nm-co="' + esc(l[1]) + '">Email</button>';
    if (l[6]) links += '<a class="nmc-btn" href="' + esc(l[6]) + '">Profile</a>';
    var rate = l[3] ? '<p class="nmc-rate"><b>&#9733; ' + l[3] + "</b> <span>(" + Number(l[4]).toLocaleString() + " Google reviews)</span></p>" : "";
    return '<article class="nmc"><div class="nmc-top"><h3>' + esc(l[1]) + "</h3>" + (badge || "") + "</div>" + rate +
      (phone ? '<p class="nmc-phone">Phone: <a href="tel:' + esc(phone.replace(/[^0-9+]/g, "")) + '">' + esc(phone) + "</a></p>" : "") +
      (l[5] ? '<p class="nmc-addr">' + esc(l[5]) + "</p>" : "") +
      (web ? '<p class="nmc-addr">' + esc(host(web)) + "</p>" : "") +
      (web ? '<p class="nmc-svc">Services: ' + (/^mold-/.test(l[0] || "") ? ["Mold testing", "Air quality testing", "Hazardous materials testing"] : ["Water damage restoration", "Fire damage restoration", "Mold remediation"]).map(function (t) { return '<a href="' + esc(web) + '" target="_blank" rel="noopener">' + t + "</a>"; }).join(" &middot; ") + "</p>" : "") +
      '<p class="nmc-links">' + links + "</p></article>";
  }
  // -> {metro, slug, partner(bool), house(bool), items:[[row, badgeHtml]], more, note, what}
  function results(svc, loc) {
    last = { svc: svc, zip: loc.zip || "" };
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
        items.push([own, ex, slug]);
      } else if (house) {
        items.push([["allied", ALLIED.company, ALLIED.phone, 0, 0, ALLIED.note, "", ALLIED.website, 1], ex]);
      } else {
        var ver = st.verified || [];
        list.filter(function (l) { return ver.indexOf(l[0]) > -1; }).forEach(function (l) { items.push([l, '<span class="nmc-badge ok">Verified</span>']); });
        list.filter(function (l) { return ver.indexOf(l[0]) < 0; }).slice(0, Math.max(0, 3 - items.length)).forEach(function (l) { items.push([l, ""]); });
      }
      return { metro: m, slug: slug, partner: !!p, partnerName: p ? p.company : house ? ALLIED.company : "", house: house, items: items,
        more: !p && !house ? (svc === "mold" ? m.mu : m.wu) : "", note: note, what: svc === "mold" ? "mold inspectors" : "water damage companies" };
    });
  }
  // Email button: inline message form; the company's address is never shown (the server relays it)
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-nm-mail]"); if (!b) return;
    var c = b.closest(".nmc"), f = c.querySelector(".nmc-mail");
    if (f) { f.remove(); return; }
    f = document.createElement("form"); f.className = "nmc-mail";
    f.innerHTML = '<p class="nmc-mh">Email ' + esc(b.getAttribute("data-nm-co")) + '</p>' +
      '<input name="name" placeholder="Your name" autocomplete="name" required>' +
      '<input name="phone" type="tel" placeholder="Phone" autocomplete="tel" required>' +
      '<input name="email" type="email" placeholder="Email (so they can reply)" autocomplete="email">' +
      '<input name="zip" inputmode="numeric" maxlength="5" placeholder="ZIP code" value="' + esc(last.zip || "") + '">' +
      '<textarea name="message" rows="3" placeholder="What do you need help with?" required></textarea>' +
      '<input name="company_website" class="nmc-hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<button class="nmc-btn nmc-call" type="submit">Send email</button><p class="nmc-mmsg" aria-live="polite"></p>';
    c.appendChild(f); f.elements.name.focus();
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = function (n) { return (f.elements[n].value || "").trim(); }, m = f.querySelector(".nmc-mmsg"), btn = f.querySelector("button");
      if (!v("name") || !v("message")) { m.textContent = "Please add your name and a message."; return; }
      if (v("phone").replace(/\D/g, "").length < 10) { m.textContent = "Please add your phone number."; return; }
      if (!window.FAF_FN) { m.textContent = "Please call them instead."; return; }
      btn.disabled = true; m.textContent = "Sending...";
      window.FAF_FN({ action: "message", l: b.getAttribute("data-nm-mail"), t: b.getAttribute("data-nm-t"), name: v("name"), phone: v("phone"), email: v("email"),
        zip: v("zip"), message: v("message"), company_website: v("company_website"), page: location.href, ms: Date.now() - T0 })
        .then(function (j) {
          if (j && j.ok) { f.innerHTML = '<p class="nmc-mok">Sent. ' + esc(b.getAttribute("data-nm-co")) + ' will reply to you directly.</p>'; }
          else { btn.disabled = false; m.textContent = (j && j.error) || "That didn't go through. Please call them instead."; }
        }).catch(function () { btn.disabled = false; m.textContent = "That didn't go through. Please call them instead."; });
    });
  });
  window.FAF_NEAR = { load: load, locate: locate, results: results, card: card, esc: esc };
})();
