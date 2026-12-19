(function () {
  // Capture attribution once per session
  var qs = new URLSearchParams(location.search), attr = {};
  ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "msclkid", "fbclid"].forEach(function (k) {
    if (qs.get(k)) attr[k] = qs.get(k);
  });
  try {
    if (Object.keys(attr).length) sessionStorage.setItem("faf_attr", JSON.stringify(attr));
    else attr = JSON.parse(sessionStorage.getItem("faf_attr") || "{}");
    if (!sessionStorage.getItem("faf_landing")) sessionStorage.setItem("faf_landing", location.pathname);
  } catch (e) {}

  // "Request a Callback" links on pages without a form go to /contact/
  if (!document.getElementById("get-help")) {
    document.querySelectorAll('a[href="#get-help"]').forEach(function (a) { a.href = (window.FAF.base || "") + "/contact/#get-help"; });
  }

  function track(ev, data) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: ev }, data || {}));
    if (window.gtag) window.gtag("event", ev, data || {});
  }
  document.querySelectorAll('a[href^="tel:"]').forEach(function (a) {
    a.addEventListener("click", function () { track("phone_click", { page: location.pathname }); });
  });

  document.querySelectorAll("form[data-form]").forEach(function (f) {
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var msg = f.querySelector(".form-msg"), btn = f.querySelector("button[type=submit]");
      if (!f.checkValidity()) { f.reportValidity(); return; }
      var kind = f.getAttribute("data-form"), data = {};
      new FormData(f).forEach(function (v, k) {
        if (data[k] !== undefined) data[k] = [].concat(data[k], v); else data[k] = v;
      });
      if (kind === "territory") {
        data.territories = Array.prototype.map.call(f.querySelector("[name=territories]").selectedOptions, function (o) { return o.value; });
      }
      var landing = ""; try { landing = sessionStorage.getItem("faf_landing") || ""; } catch (e) {}
      Object.assign(data, attr, { form: kind, page_url: location.href, landing_page: landing, referrer: document.referrer, submitted_at: new Date().toISOString() });
      var url = kind === "territory" ? window.FAF.territory : window.FAF.lead;
      btn.disabled = true; btn.textContent = "Sending...";
      if (window.FAF_FN && ["claim", "listing", "territory"].indexOf(kind) > -1) {
        data.action = kind;
        window.FAF_FN(data).then(function (j) {
          if (j.error) throw new Error(j.error);
          f.classList.add("done"); msg.className = "form-msg ok";
          msg.textContent = kind === "territory" ? "Application received. We'll be in touch within one business day."
            : kind === "claim" ? (data.program ? "Application received. We'll verify your details and send your badge, usually within 2 business days." : "Claim received. We'll verify your details and mark your listing Verified, usually within 2 business days.")
            : data.plan === "waitlist" ? "You're on the waitlist. We'll contact you if " + data.city + " opens up." : "Listing received.";
          track(kind === "territory" ? "territory_application" : "generate_lead", {});
          if (kind === "listing" && data.plan === "exclusive") {
            if (j.url) { msg.textContent = "Listing received. Opening secure checkout for your city..."; location.href = j.url; }
            else msg.textContent = "Listing received. " + (j.error || "Checkout isn't available for that city right now; we'll email you.");
          }
        }).catch(function (err) {
          btn.disabled = false; btn.textContent = "Try Again"; msg.className = "form-msg err";
          msg.textContent = (err && err.message && !/fetch|network/i.test(err.message) ? err.message + " " : "Something went wrong. ") + "Or email " + (window.FAF.email || "partners@fixaflood.com") + ".";
        });
        return;
      }
      if (!url || /YOUR-DOMAIN/.test(url)) {
        // Webhook not configured yet: hand off to email so nothing is lost
        var body = Object.keys(data).filter(function (k) { return data[k] !== "" && k !== "company_website"; })
          .map(function (k) { return k + ": " + data[k]; }).join("\n");
        location.href = "mailto:" + (window.FAF.email || "") + "?subject=" + encodeURIComponent(kind === "territory" ? "Territory application: " + (data.company || "") : "FixAFlood request") + "&body=" + encodeURIComponent(body);
        msg.className = "form-msg ok"; msg.textContent = "Your email app should open with your details filled in. Just hit send.";
        btn.disabled = false; btn.textContent = "Submit";
        return;
      }
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json().catch(function () { return {}; }); })
        .then(function () {
          f.classList.add("done");
          msg.className = "form-msg ok";
          msg.textContent = kind === "territory"
            ? "Application received. We'll be in touch within one business day."
            : "Got it. A local restoration specialist will call you shortly. If water is actively coming in, call us now.";
          track(kind === "territory" ? "territory_application" : "generate_lead", { territory_id: data.territory_id || "", loss_type: data.loss_type || "" });
        })
        .catch(function () {
          btn.disabled = false; btn.textContent = "Try Again";
          msg.className = "form-msg err";
          var tel = document.querySelector('a[href^="tel:"]');
          msg.innerHTML = "Something went wrong sending your request. Please call " + (tel ? '<a href="' + tel.href + '">' + tel.textContent.trim() + "</a>" : "us") + " now.";
        });
    });
  });
})();

/* Territory map: filters, state focus, tooltip, claim -> application form */
(function () {
  var map = document.getElementById("tmap");
  if (!map) return;
  var tip = document.getElementById("tmap-tip"), list = document.getElementById("tmap-list");
  var stateSel = document.getElementById("tmap-state");
  var sel = null;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function claim(tid) {
    var s = document.querySelector('form[data-form="territory"] select[name="territories"]');
    if (s) {
      Array.prototype.forEach.call(s.options, function (o) { if (o.value === tid && !o.disabled) o.selected = true; });
      s.dispatchEvent(new Event("change"));
    }
    var f = document.getElementById("get-help");
    if (f) f.scrollIntoView({ behavior: "smooth", block: "start" });
    var c = document.querySelector('form[data-form="territory"] [name="company"]');
    if (c) setTimeout(function () { c.focus({ preventScroll: true }); }, 600);
  }
  function buyUrl(tid) { return "#get-help"; }
  /* Live status: territories sold or in checkout since the last site update show as taken */
  (function () {
    if (!window.FAF_FN || !window.fetch) return;
    window.FAF_FN({ action: "status", service: "water" }).then(function (j) {
      [].concat(j.sold || [], j.pending || [], j.house || []).forEach(function (tid) {
        Array.prototype.forEach.call(document.querySelectorAll('[data-tid="' + tid + '"]'), function (el) {
          el.classList.remove("open"); el.classList.add("taken");
          var i = el.querySelector("i"); if (i && el.classList.contains("tchip")) i.textContent = "Claimed";
        });
        var o = document.querySelector('form[data-form="territory"] option[value="' + tid + '"]'); if (o) o.disabled = true;
      });
    }).catch(function () {});
  })();
  function buy(a) {
    if (!window.FAF_FN || !window.fetch) { location.href = a.href; return; }
    var label = a.textContent; a.textContent = "Opening secure checkout..."; a.setAttribute("aria-busy", "true");
    window.FAF_FN({ action: "checkout", t: a.getAttribute("data-buy") })
      .then(function (j) {
        if (j.url) { location.href = j.url; return; }
        a.textContent = label; a.removeAttribute("aria-busy");
        var m = document.createElement("p"); m.className = "tmsg"; m.textContent = j.error || "Checkout isn't available right now. Use Apply instead.";
        a.parentNode.insertBefore(m, a.nextSibling);
      })
      .catch(function () { location.href = a.href; });
  }
  function hide() { tip.hidden = true; if (sel) sel.classList.remove("sel"); sel = null; }
  function show(g) {
    if (sel) sel.classList.remove("sel");
    sel = g; g.classList.add("sel");
    var d = g.dataset, open = g.classList.contains("open");
    var c = g.querySelector(".dot").getBoundingClientRect(), box = map.getBoundingClientRect();
    var x = c.left + c.width / 2 - box.left, y = c.top + c.height / 2 - box.top;
    if (map.getAttribute("data-mode") === "find") {
      tip.innerHTML = '<button type="button" class="x" aria-label="Close">&times;</button><h4>' + esc(d.city) + ", " + esc(d.st) + "</h4><p>24/7 water damage help</p>" +
        '<a class="btn btn-primary" href="' + esc(d.href) + '">See ' + esc(d.city) + " page</a>";
    } else
    tip.innerHTML = '<button type="button" class="x" aria-label="Close">&times;</button><h4>' + esc(d.city) + ", " + esc(d.st) + "</h4><p>" + esc(d.size) +
      ' &middot; <span class="st ' + (open ? "open" : "taken") + '">' + (open ? "Open" : "Taken") + "</span></p>" +
      (open ? '<p class="tprice"><b>$' + Math.round(d.price / 12).toLocaleString("en-US") + '</b> / month &middot; billed yearly ($' + Number(d.price).toLocaleString("en-US") + ') &middot; every lead included</p>' +
        '<a class="btn btn-call" data-buy="' + esc(d.tid) + '" href="' + esc(buyUrl(d.tid)) + '">Buy this territory</a>' +
        '<button type="button" class="linkbtn" data-claim="' + esc(d.tid) + '">Apply instead</button>'
        : '<p style="margin:0">Join the waitlist through the application form.</p>') +
      (d.href ? '<p style="margin:8px 0 0"><a href="' + esc(d.href) + '">See the ' + esc(d.city) + ' page &rarr;</a></p>' : '');
    tip.hidden = false;
    tip.style.transform = "translateX(-50%)";
    var tw = tip.offsetWidth, th = tip.offsetHeight, H = map.clientHeight, W = map.clientWidth;
    var top = y - th - 14;                       // prefer above the dot
    if (top < 4) top = y + 14;                   // else below it
    if (top + th > H - 4) top = Math.max(4, H - th - 4);  // else keep inside the map
    tip.style.left = Math.max(tw / 2 + 6, Math.min(W - tw / 2 - 6, x)) + "px";
    tip.style.top = top + "px";
  }
  map.addEventListener("click", function (e) {
    var y = e.target.closest("[data-buy]");
    if (y) { e.preventDefault(); buy(y); return; }
    var b = e.target.closest("[data-claim]");
    if (b) { claim(b.getAttribute("data-claim")); return; }
    if (e.target.closest(".x")) { hide(); return; }
    var g = e.target.closest(".mdot");
    var h = e.target.closest(".mhit");
    if (!g && h) g = map.querySelector('.mdot[data-tid="' + h.getAttribute("data-tid") + '"]');
    if (g) show(g); else if (!e.target.closest(".tmap-tip")) hide();
  });
  map.addEventListener("keydown", function (e) {
    var g = e.target.closest(".mdot");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); show(g); }
    if (e.key === "Escape") hide();
  });
  document.querySelectorAll("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll("[data-filter]").forEach(function (x) { x.classList.toggle("on", x === b); });
      map.classList.toggle("f-open", b.getAttribute("data-filter") === "open");
      hide();
    });
  });
  stateSel.addEventListener("change", function () {
    var st = stateSel.value; hide();
    var dots = map.querySelectorAll(".mdot");
    Array.prototype.forEach.call(map.querySelectorAll(".mdot,.mhit"), function (g) { g.classList.toggle("dim", !!st && g.getAttribute("data-st") !== st); });
    zoomTo(st ? Array.prototype.filter.call(dots, function (g) { return g.dataset.st === st; }) : null);
    if (!st) { list.hidden = true; return; }
    var findMode = map.getAttribute("data-mode") === "find";
    var chips = Array.prototype.filter.call(dots, function (g) { return g.dataset.st === st; }).map(function (g) {
      if (findMode) return '<a class="tchip open" href="' + esc(g.dataset.href) + '">' + esc(g.dataset.city) + "<i>View page</i></a>";
      var open = g.classList.contains("open");
      return '<span class="tchip ' + (open ? "open" : "taken") + '" data-pick="' + esc(g.dataset.tid) + '">' + esc(g.dataset.city) + "<i>" + (open ? "Open" : "Taken") + "</i></span>";
    }).join("");
    list.innerHTML = "<h3>" + esc(stateSel.options[stateSel.selectedIndex].text) + "</h3><div>" + chips + "</div>";
    list.hidden = false;
  });
  list.addEventListener("click", function (e) {
    var c = e.target.closest("[data-pick]");
    if (!c) return;
    var g = map.querySelector('.mdot[data-tid="' + c.getAttribute("data-pick") + '"]');
    if (g) { map.scrollIntoView({ behavior: "smooth", block: "center" }); show(g); }
  });
  var zoomEl = document.getElementById("tmap-zoom"), zoomSet = null;
  function zoomTo(set) {
    zoomSet = set;
    if (!set || !set.length) { zoomEl.style.transform = ""; return; }
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    set.forEach(function (g) { var c = g.querySelector(".dot"), x = +c.getAttribute("cx"), y = +c.getAttribute("cy");
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    var pad = 60, w = Math.max(x1 - x0 + pad * 2, 160), h = Math.max(y1 - y0 + pad * 2, 100);
    var s = Math.min(975 / w, 610 / h, 6), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var W = map.clientWidth, k = W / 975, H = map.clientHeight;
    var tx = W / 2 - cx * k * s, ty = H / 2 - cy * k * s;
    tx = Math.min(0, Math.max(W - W * s, tx)); ty = Math.min(0, Math.max(H - H * s, ty));
    zoomEl.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + s + ")";
  }
  map.addEventListener("transitionend", function () { if (sel) show(sel); });
  window.addEventListener("resize", function () { hide(); if (zoomSet) zoomTo(zoomSet); });
})();

/* Directory: Verified badges, exclusive partner, competitor lockout, Lock-in buttons */
(function () {
  if (window.FAF_MOLD) return;   // mold inspector pages use /assets/mold.js and the Supabase "directory" function
  var base = !!window.FAF_FN;
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var buyBtns = document.querySelectorAll("a[data-buy]");
  Array.prototype.forEach.call(buyBtns, function (a) {
    a.addEventListener("click", function (e) {
      var tid = a.getAttribute("data-buy");
      if (!tid || !base || !window.fetch) return;
      e.preventDefault();
      var label = a.textContent; a.textContent = "Opening secure checkout...";
      var l = a.getAttribute("data-listing") || "";
      window.FAF_FN({ action: "checkout", t: tid, l: l })
        .then(function (j) { if (j.url) location.href = j.url; else { a.textContent = label; alertBox(a, j.error); } })
        .catch(function () { a.textContent = label; alertBox(a, "Checkout isn't available right now. Please email partners@fixaflood.com."); });
    });
  });
  function alertBox(a, t) { var m = document.createElement("p"); m.className = "tmsg"; m.textContent = t || "Not available."; a.parentNode.insertBefore(m, a.nextSibling); }
  var holder = document.getElementById("dpartner"), prof = document.querySelector(".dprofile");
  if (!base || !window.fetch || (!holder && !prof && !document.querySelector(".dcard"))) return;
  window.FAF_FN({ action: "status", service: "water" }).then(function (j) {
    (j.verified || []).forEach(function (lid) {
      Array.prototype.forEach.call(document.querySelectorAll('[data-lid="' + lid + '"] .dbadge'), function (b) { b.className = "dbadge ok"; b.textContent = "Verified"; });
    });
    var ctx = holder || prof; if (!ctx) return;
    // A city with an exclusive partner shows only that partner: competitors come off the page
    function hideOthers() {
      var list = document.getElementById("dlist"); if (list) list.style.display = "none";
      Array.prototype.forEach.call(document.querySelectorAll(".dothers"), function (h) { h.style.display = "none"; });
    }
    if (holder && holder.getAttribute("data-static")) { hideOthers(); return; }
    var tid = ctx.getAttribute("data-tid"), city = ctx.getAttribute("data-city");
    var taken = (j.sold || []).concat(j.pending || [], j.house || []).indexOf(tid) > -1, p = (j.partners || {})[tid];
    if (!taken) return;
    // Territory is licensed: competitors can't buy it
    Array.prototype.forEach.call(document.querySelectorAll('a[data-buy="' + tid + '"]'), function (a) {
      var n = document.createElement("p"); n.className = "muted small";
      n.textContent = city + " is exclusively licensed to another company. Claim your free listing to join the waitlist.";
      a.parentNode.replaceChild(n, a);
    });
    if (!p) return;
    if (prof) {
      var b = prof.querySelector(".dbadge");
      if (p.listing === prof.getAttribute("data-lid")) { b.className = "dbadge ex"; b.textContent = "Exclusive FixAFlood partner"; }
      return;
    }
    var card = p.listing && document.querySelector('.dcard[data-lid="' + p.listing + '"]');
    if (!card) {
      card = document.createElement("article"); card.className = "dcard";
      card.innerHTML = '<div class="dtop"><h3>' + esc(p.company) + '</h3></div><p class="dcontact">' +
        (p.phone ? '<a class="dlink" href="tel:' + esc(p.phone.replace(/[^0-9+]/g, "")) + '">' + esc(p.phone) + "</a>" : "") +
        (p.website ? '<a class="dlink" href="' + esc(p.website) + '" target="_blank" rel="noopener">Website</a>' : "") + "</p>";
    }
    var badge = card.querySelector(".dbadge") || card.querySelector(".dtop").appendChild(document.createElement("span"));
    badge.className = "dbadge ex"; badge.textContent = "Exclusive FixAFlood partner";
    var cl = card.querySelector(".dclaim"); if (cl) cl.remove();
    holder.innerHTML = '<p class="dpartner-h">Exclusive FixAFlood partner for ' + esc(city) + "</p>";
    holder.appendChild(card); holder.hidden = false;
    hideOthers();
  }).catch(function () {});
})();

// Share buttons on every company profile (.dprofile)
(function () {
  function run() {
    var box = document.querySelector(".dprofile");
    if (!box || box.querySelector(".faf-share")) return;
    var url = location.origin + location.pathname, h = box.querySelector("h1"), name = h ? h.textContent.trim() : document.title;
    var text = name + " on FixAFlood", u = encodeURIComponent(url), t = encodeURIComponent(text);
    var links = [
      ["Facebook", "https://www.facebook.com/sharer/sharer.php?u=" + u],
      ["X", "https://twitter.com/intent/tweet?url=" + u + "&text=" + t],
      ["LinkedIn", "https://www.linkedin.com/sharing/share-offsite/?url=" + u],
      ["Email", "mailto:?subject=" + t + "&body=" + encodeURIComponent(text + ": " + url)]
    ];
    var d = document.createElement("div"); d.className = "faf-share";
    var html = '<span class="faf-share-l">Share:</span>';
    if (navigator.share) html += '<button type="button" data-native>Share</button>';
    links.forEach(function (l) { html += '<a href="' + l[1] + '"' + (l[0] === "Email" ? "" : ' target="_blank" rel="noopener"') + ">" + l[0] + "</a>"; });
    html += '<button type="button" data-copy>Copy link</button>';
    d.innerHTML = html; box.appendChild(d);
    var n = d.querySelector("[data-native]");
    if (n) n.addEventListener("click", function () { navigator.share({ title: text, url: url }).catch(function () {}); });
    var c = d.querySelector("[data-copy]");
    c.addEventListener("click", function () {
      var done = function () { c.textContent = "Copied"; setTimeout(function () { c.textContent = "Copy link"; }, 2000); };
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { prompt("Copy this link:", url); });
      else prompt("Copy this link:", url);
    });
    var st = document.createElement("style");
    st.textContent = ".faf-share{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}.faf-share-l{font-weight:700;color:#5b6676;font-size:.9rem}.faf-share a,.faf-share button{font:inherit;font-size:.88rem;font-weight:600;padding:6px 12px;border-radius:999px;border:1px solid #d6dde7;background:#fff;color:#0b2545;text-decoration:none;cursor:pointer}.faf-share a:hover,.faf-share button:hover{border-color:#0b2545}";
    document.head.appendChild(st);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
})();

// Customer reviews on every company profile (.dprofile): list, average, write form (published after email confirm)
(function () {
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function stars(n) { var s = ""; for (var i = 1; i <= 5; i++) s += i <= n ? "\u2605" : "\u2606"; return s; }
  function run() {
    var box = document.querySelector(".dprofile"), two = document.querySelector("main .wrap.two");
    if (!box || !two || document.querySelector(".faf-reviews") || !window.FAF_FN) return;
    var listing = location.pathname.replace(/index\.html$/, ""), h = box.querySelector("h1"), company = h ? h.textContent.trim() : "";
    var sec = document.createElement("section"); sec.className = "faf-reviews";
    sec.innerHTML = '<div class="wrap"><h2>Customer reviews</h2><div class="fr-sum">Loading reviews...</div><div class="fr-list"></div>' +
      '<button type="button" class="btn btn-primary fr-open">Write a review</button>' +
      '<form class="fr-form" hidden novalidate><h3>Review ' + esc(company) + '</h3>' +
      '<div class="fr-stars" role="radiogroup" aria-label="Rating">' + [1, 2, 3, 4, 5].map(function (i) { return '<button type="button" data-r="' + i + '" aria-label="' + i + ' star' + (i > 1 ? "s" : "") + '">\u2606</button>'; }).join("") + '</div>' +
      '<label>Your review<textarea name="body" rows="4" maxlength="3000" placeholder="What did they do, and how did it go?"></textarea></label>' +
      '<div class="fr-row"><label>Your name<input name="name" maxlength="80" autocomplete="name"></label><label>City<input name="city" maxlength="80" autocomplete="address-level2"></label></div>' +
      '<label>Email (not shown, used to confirm your review)<input name="email" type="email" autocomplete="email"></label>' +
      '<input name="company_website" class="fr-hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<button class="btn btn-call" type="submit">Submit review</button><p class="fr-msg" aria-live="polite"></p></form></div>';
    two.closest("section").insertAdjacentElement("afterend", sec);
    var st = document.createElement("style");
    st.textContent = ".faf-reviews{padding:10px 0 30px}.fr-sum{font-size:1.05rem;margin:6px 0 14px}.fr-sum b{color:#b7791f;font-size:1.2rem}.fr-item{border:1px solid #e3e8ef;border-radius:14px;padding:14px 16px;margin:0 0 12px;background:#fff}.fr-item .fr-st{color:#b7791f;letter-spacing:2px}.fr-item .fr-meta{color:#5b6676;font-size:.85rem;margin-top:6px}.fr-reply{margin-top:10px;padding:10px 12px;background:#f4f7fb;border-radius:10px;font-size:.93rem}.fr-form{border:1px solid #e3e8ef;border-radius:14px;padding:16px 18px;margin-top:14px;max-width:720px}.fr-form label{display:block;font-weight:600;font-size:.92rem;margin:0 0 12px;flex:1 1 220px}.fr-form input,.fr-form textarea{display:block;width:100%;margin-top:5px;padding:10px 12px;border:1px solid #d6dde7;border-radius:10px;font:inherit;box-sizing:border-box}.fr-row{display:flex;gap:12px;flex-wrap:wrap}.fr-stars{margin:0 0 12px}.fr-stars button{font-size:2rem;line-height:1;background:none;border:0;color:#b7791f;cursor:pointer;padding:0 2px}.fr-hp{position:absolute;left:-9999px}.fr-msg.err{color:#b42318}";
    document.head.appendChild(st);
    var sum = sec.querySelector(".fr-sum"), list = sec.querySelector(".fr-list"), form = sec.querySelector(".fr-form"), msg = sec.querySelector(".fr-msg"), rating = 0;
    window.FAF_FN({ action: "reviews_list", listing: listing }).then(function (j) {
      var r = (j && j.reviews) || [];
      if (!r.length) { sum.textContent = "No FixAFlood reviews yet. Be the first to review " + company + "."; return; }
      var avg = r.reduce(function (a, x) { return a + x.rating; }, 0) / r.length;
      sum.innerHTML = "<b>\u2605 " + avg.toFixed(1) + "</b> from " + r.length + " FixAFlood review" + (r.length > 1 ? "s" : "");
      list.innerHTML = r.map(function (x) {
        return '<div class="fr-item"><div class="fr-st" aria-label="' + x.rating + ' out of 5">' + stars(x.rating) + '</div><p style="margin:6px 0 0">' + esc(x.body).replace(/\n/g, "<br>") + '</p><div class="fr-meta">' + esc(x.reviewer_name) + (x.reviewer_city ? ", " + esc(x.reviewer_city) : "") + " &middot; " + new Date(x.created_at).toLocaleDateString("en-US", { month: "short", year: "numeric" }) + '</div>' +
          (x.reply ? '<div class="fr-reply"><b>Response from ' + esc(company) + ':</b> ' + esc(x.reply).replace(/\n/g, "<br>") + '</div>' : "") + '</div>';
      }).join("");
    }).catch(function () { sum.textContent = ""; });
    sec.querySelector(".fr-open").addEventListener("click", function () { form.hidden = false; this.style.display = "none"; form.querySelector("textarea").focus(); });
    Array.prototype.forEach.call(form.querySelectorAll(".fr-stars button"), function (b) {
      b.addEventListener("click", function () { rating = +b.getAttribute("data-r"); Array.prototype.forEach.call(form.querySelectorAll(".fr-stars button"), function (x) { x.textContent = +x.getAttribute("data-r") <= rating ? "\u2605" : "\u2606"; }); });
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = function (n) { return (form.elements[n].value || "").trim(); };
      if (!rating) { msg.className = "fr-msg err"; msg.textContent = "Please pick a star rating."; return; }
      var btn = form.querySelector("button[type=submit]"); btn.disabled = true; msg.className = "fr-msg"; msg.textContent = "Sending...";
      window.FAF_FN({ action: "review_submit", listing: listing, listing_id: box.getAttribute("data-lid") || "", company: company, rating: rating, body: v("body"), name: v("name"), city: v("city"), email: v("email"), company_website: v("company_website") })
        .then(function (j) {
          if (!j || !j.ok) { btn.disabled = false; msg.className = "fr-msg err"; msg.textContent = (j && j.error) || "Something went wrong. Please try again."; return; }
          form.innerHTML = '<p><b>Almost done.</b> We sent a link to your email. Click it to publish your review.</p>';
        }).catch(function () { btn.disabled = false; msg.className = "fr-msg err"; msg.textContent = "Network problem. Please try again."; });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
})();

// 24/7 chat + "Call a local pro" buttons on every public page except the homepage (it has its own assistant).
(function () {
  var p = location.pathname;
  if (p === "/" || p === "/index.html" || /^\/(portal|admin|sign|invoice|worker|r|p|pros|pricing|territories|coaching)\//.test(p) || window.__fafChat) return;
  var s = document.createElement("script"); s.src = "/assets/answer-chat.js"; s.defer = true; document.body.appendChild(s);
})();

// "Suggest an idea" tab on public pages: goes into the same build queue as portal suggestions.
(function () {
  var p = location.pathname;
  if (/^\/(portal|admin|sign|invoice|worker)\//.test(p) || window.__fafNoIdea) return;
  var FN = "https://ndmpnrolasnmififwhah.supabase.co/functions/v1/learn";
  function go() {
    var b = document.createElement("button");
    b.textContent = "Suggest an idea"; b.type = "button";
    b.setAttribute("style", "position:fixed;left:12px;bottom:12px;z-index:9998;background:#fff;color:#14213d;border:1px solid #c9d3e0;border-radius:18px;padding:7px 13px;font:600 13px Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.12);cursor:pointer");
    var m = document.createElement("div");
    m.setAttribute("style", "display:none;position:fixed;inset:0;z-index:9999;background:rgba(10,20,40,.45);align-items:center;justify-content:center;padding:16px");
    m.innerHTML = '<div style="background:#fff;max-width:440px;width:100%;border-radius:12px;padding:18px;font:14px Arial,sans-serif;color:#14213d">'
      + '<b style="font-size:16px">How could FixAFlood work better?</b><p style="color:#55607a;margin:6px 0 10px">Ideas, something confusing, or something broken. We read every one.</p>'
      + '<select id="fafIdK" style="width:100%;padding:8px;margin-bottom:8px"><option value="idea">Idea or feature</option><option value="problem">Something broken or confusing</option><option value="other">Other</option></select>'
      + '<textarea id="fafIdB" rows="4" maxlength="4000" style="width:100%;box-sizing:border-box;padding:8px" placeholder="Your suggestion"></textarea>'
      + '<div style="margin-top:6px;font-size:13px"><a href="#" id="fafIdA" style="color:#1f6feb">+ Add a screenshot</a> <span style="color:#6b7385">or paste one</span><input id="fafIdF" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none"><div id="fafIdP" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div></div>'
      + '<input id="fafIdE" type="email" placeholder="Email (optional, if you want a reply)" style="width:100%;box-sizing:border-box;padding:8px;margin-top:8px">'
      + '<input id="fafIdW" name="website_url" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">'
      + '<div id="fafIdM" style="margin-top:8px;color:#55607a"></div>'
      + '<div style="margin-top:10px;text-align:right"><button type="button" id="fafIdX" style="background:none;border:0;color:#55607a;margin-right:10px;cursor:pointer">Close</button><button type="button" id="fafIdS" style="background:#1f6feb;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer">Send</button></div></div>';
    document.body.appendChild(b); document.body.appendChild(m);
    var $ = function (id) { return document.getElementById(id); };
    b.onclick = function () { m.style.display = "flex"; $("fafIdB").focus(); };
    var files = [], up = function(files, fn){ // upload up to 3 screenshots through one-time signed links; returns storage paths
      return Promise.all(files.slice(0,3).map(function(f){ var ext = (f.type.split('/')[1]||'png').replace('jpeg','jpg');
        return fetch(fn, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action:'fb_shot_url', ext: ext, size: f.size }) }).then(function(r){ return r.json(); })
          .then(function(j){ if (j.error) throw new Error(j.error); return fetch(j.url, { method:'PUT', headers:{ 'Content-Type': f.type || 'image/png', 'x-upsert':'false' }, body: f }).then(function(r){ if (!r.ok) throw new Error('Screenshot upload failed'); return j.path; }); }); })); };
    function draw() { $("fafIdP").innerHTML = files.map(function (f, i) { return '<span style="position:relative"><img src="' + URL.createObjectURL(f) + '" style="height:56px;border-radius:6px;border:1px solid #c9d3e0"><a href="#" data-rm="' + i + '" style="position:absolute;top:-6px;right:-4px;background:#fff;border-radius:50%;padding:0 5px;color:#b42318;text-decoration:none">&times;</a></span>'; }).join("");
      [].forEach.call($("fafIdP").querySelectorAll("[data-rm]"), function (a) { a.onclick = function (e) { e.preventDefault(); files.splice(+a.getAttribute("data-rm"), 1); draw(); }; }); }
    function add(list) { [].forEach.call(list, function (f) { if (/^image\//.test(f.type) && f.size <= 8388608 && files.length < 3) files.push(f); }); draw(); }
    $("fafIdA").onclick = function (e) { e.preventDefault(); $("fafIdF").click(); };
    $("fafIdF").onchange = function () { add($("fafIdF").files); $("fafIdF").value = ""; };
    m.addEventListener("paste", function (e) { var fl = e.clipboardData && e.clipboardData.files; if (fl && fl.length) { e.preventDefault(); add(fl); } });
    $("fafIdX").onclick = function () { m.style.display = "none"; };
    m.onclick = function (e) { if (e.target === m) m.style.display = "none"; };
    $("fafIdS").onclick = function () {
      var body = $("fafIdB").value.trim(); if (body.length < 5) { $("fafIdM").textContent = "Write a little more first."; return; }
      $("fafIdS").disabled = true; $("fafIdM").textContent = files.length ? "Uploading screenshot..." : "Sending...";
      (files.length ? up(files, FN) : Promise.resolve([])).then(function (shots) { return fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "site_feedback", kind: $("fafIdK").value, body: body, email: $("fafIdE").value.trim(), page: p, shots: shots, website_url: $("fafIdW").value }) }); })
        .then(function (r) { return r.json(); }).then(function (j) {
          $("fafIdS").disabled = false;
          if (j.error) { $("fafIdM").textContent = j.error; return; }
          $("fafIdB").value = ""; files = []; draw(); $("fafIdM").textContent = "Thanks! It's in our queue.";
          setTimeout(function () { m.style.display = "none"; $("fafIdM").textContent = ""; }, 1800);
        }).catch(function (e) { $("fafIdS").disabled = false; $("fafIdM").textContent = (e && e.message) || "Couldn't send. Try again."; });
    };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
