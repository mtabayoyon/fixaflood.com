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
      var sheet = window.FAF_CONFIG && window.FAF_CONFIG.LEAD_URL;
      if (sheet) {
        // Google Sheet lead catcher (logs + emails). no-cors: response is opaque, so treat send as success.
        fetch(sheet, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(data) })
          .then(function () {
            f.classList.add("done"); msg.className = "form-msg ok";
            msg.textContent = kind === "territory" ? "Application received. We'll be in touch within one business day."
              : kind === "claim" ? "Claim received. We'll verify your details and mark your listing Verified, usually within 2 business days."
              : "Got it. A local restoration specialist will call you shortly.";
            track(kind === "territory" ? "territory_application" : "generate_lead", {});
            if (kind === "listing") {
              msg.textContent = data.plan === "waitlist" ? "You're on the waitlist. We'll contact you if " + data.city + " opens up." : "Listing received.";
              if (data.plan === "exclusive") {
                msg.textContent = "Listing received. Opening secure checkout for your city...";
                fetch(sheet + "?action=checkout&format=json&city=" + encodeURIComponent(data.city) + "&st=" + encodeURIComponent(data.st) + "&company=" + encodeURIComponent(data.company))
                  .then(function (r) { return r.json(); })
                  .then(function (j) { if (j.url) location.href = j.url; else msg.textContent = "Listing received. " + (j.error || "Checkout isn't available right now; we'll email you."); })
                  .catch(function () { msg.textContent = "Listing received. Checkout isn't available right now; we'll email you."; });
              }
            }
          })
          .catch(function () { btn.disabled = false; btn.textContent = "Try Again"; msg.className = "form-msg err"; msg.textContent = "Something went wrong. Please email " + (window.FAF.email || "us") + "."; });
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
  function buyUrl(tid) {
    var base = (window.FAF_CONFIG || {}).LEAD_URL || "";
    return base ? base + "?action=checkout&t=" + encodeURIComponent(tid) : "#get-help";
  }
  /* Live status: territories sold or in checkout since the last site update show as taken */
  (function () {
    var base = (window.FAF_CONFIG || {}).LEAD_URL;
    if (!base || !window.fetch) return;
    fetch(base + "?action=status").then(function (r) { return r.json(); }).then(function (j) {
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
    var base = (window.FAF_CONFIG || {}).LEAD_URL;
    if (!base || !window.fetch) { location.href = a.href; return; }
    var label = a.textContent; a.textContent = "Opening secure checkout..."; a.setAttribute("aria-busy", "true");
    fetch(base + "?action=checkout&format=json&t=" + encodeURIComponent(a.getAttribute("data-buy")))
      .then(function (r) { return r.json(); })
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
        : '<p style="margin:0">Join the waitlist through the application form.</p>');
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
  var base = (window.FAF_CONFIG || {}).LEAD_URL;
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var buyBtns = document.querySelectorAll("a[data-buy]");
  Array.prototype.forEach.call(buyBtns, function (a) {
    a.addEventListener("click", function (e) {
      var tid = a.getAttribute("data-buy");
      if (!tid || !base || !window.fetch) return;
      e.preventDefault();
      var label = a.textContent; a.textContent = "Opening secure checkout...";
      var l = a.getAttribute("data-listing") || "";
      fetch(base + "?action=checkout&format=json&t=" + encodeURIComponent(tid) + (l ? "&l=" + encodeURIComponent(l) : ""))
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.url) location.href = j.url; else { a.textContent = label; alertBox(a, j.error); } })
        .catch(function () { a.textContent = label; alertBox(a, "Checkout isn't available right now. Please email partners@fixaflood.com."); });
    });
  });
  function alertBox(a, t) { var m = document.createElement("p"); m.className = "tmsg"; m.textContent = t || "Not available."; a.parentNode.insertBefore(m, a.nextSibling); }
  var holder = document.getElementById("dpartner"), prof = document.querySelector(".dprofile");
  if (!base || !window.fetch || (!holder && !prof && !document.querySelector(".dcard"))) return;
  fetch(base + "?action=status").then(function (r) { return r.json(); }).then(function (j) {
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
