/* Mold inspector directory: claims, exclusive checkout and competitor lockout through the Supabase "directory" function (no Apps Script). */
(function () {
  var C = window.FAF_CONFIG || {};
  var FN = (C.SUPABASE_URL || "") + "/functions/v1/directory";
  function call(body) {
    return fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", apikey: C.SUPABASE_KEY || "" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok && !j.error) j.error = "Something went wrong."; return j; }); });
  }
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function note(el, t) { var m = document.createElement("p"); m.className = "tmsg"; m.textContent = t; el.parentNode.insertBefore(m, el.nextSibling); }

  // Go exclusive -> Stripe Checkout
  document.addEventListener("click", function (e) {
    var a = e.target.closest("[data-mold-buy]");
    if (!a) return;
    var t = a.getAttribute("data-mold-buy");
    if (!t) return;
    e.preventDefault();
    var label = a.textContent; a.textContent = "Opening secure checkout...";
    call({ action: "checkout", t: t, l: a.getAttribute("data-listing") || "" })
      .then(function (j) { if (j.url) location.href = j.url; else { a.textContent = label; note(a, j.error || "Checkout isn't available right now."); } })
      .catch(function () { a.textContent = label; note(a, "Checkout isn't available right now. Please email partners@fixaflood.com."); });
  });

  // Free claim
  var f = document.querySelector("form[data-mold-form]");
  if (f) f.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    var msg = f.querySelector(".form-msg"), btn = f.querySelector("button[type=submit]"), d = { action: "claim", page_url: location.href };
    new FormData(f).forEach(function (v, k) { d[k] = v; });
    btn.disabled = true; btn.textContent = "Sending...";
    call(d).then(function (j) {
      if (j.error) throw new Error(j.error);
      f.classList.add("done"); msg.className = "form-msg ok";
      msg.textContent = "Claim received. We'll verify your details and mark your listing Verified, usually within 2 business days.";
    }).catch(function (err) {
      btn.disabled = false; btn.textContent = "Try again"; msg.className = "form-msg err";
      msg.textContent = (err && err.message) || "Something went wrong. Please email partners@fixaflood.com.";
    });
  });

  // City pages: Verified badges, and a taken territory shows only its exclusive inspector
  var holder = document.getElementById("mpartner");
  if (holder) call({ action: "status", service: "mold" }).then(function (j) {
    (j.verified || []).forEach(function (lid) {
      var b = document.querySelector('[data-lid="' + lid + '"] .dbadge'); if (b) { b.className = "dbadge ok"; b.textContent = "Verified"; }
    });
    var tid = holder.getAttribute("data-tid"), city = holder.getAttribute("data-city");
    if ((j.taken || []).indexOf(tid) < 0) return;
    Array.prototype.forEach.call(document.querySelectorAll("[data-mold-buy]"), function (a) {
      var n = document.createElement("p"); n.className = "muted small";
      n.textContent = city + " already has an exclusive FixAFlood mold inspector. Claim your free listing to join the waitlist.";
      a.parentNode.replaceChild(n, a);
    });
    var p = (j.partners || {})[tid]; if (!p) return;
    var card = p.listing && document.querySelector('.dcard[data-lid="' + p.listing + '"]');
    if (!card) {
      card = document.createElement("article"); card.className = "dcard";
      card.innerHTML = '<div class="dtop"><h3>' + esc(p.company) + '</h3><span class="dbadge"></span></div><p class="dcontact">' +
        (p.phone ? '<a class="dlink" href="tel:' + esc(p.phone.replace(/[^0-9+]/g, "")) + '">' + esc(p.phone) + "</a>" : "") +
        (p.website ? '<a class="dlink" href="' + esc(p.website) + '" target="_blank" rel="noopener">Website</a>' : "") + "</p>";
    }
    var badge = card.querySelector(".dbadge"); badge.className = "dbadge ex"; badge.textContent = "Exclusive mold inspector";
    var cl = card.querySelector(".dclaim"); if (cl) cl.remove();
    holder.innerHTML = '<p class="dpartner-h">Exclusive FixAFlood mold inspector for ' + esc(city) + "</p>";
    holder.appendChild(card); holder.hidden = false;
    Array.prototype.forEach.call(document.querySelectorAll(".dothers, #dlist, #mx"), function (h) { h.style.display = "none"; });
  }).catch(function () {});

  // Welcome page after checkout
  var w = document.getElementById("mwelcome");
  if (w) {
    var sid = new URLSearchParams(location.search).get("session_id");
    if (!sid) { w.textContent = "No checkout found."; return; }
    call({ action: "confirm", session_id: sid }).then(function (j) {
      w.innerHTML = j.ok ? "<b>Payment received. " + esc(j.city || "Your territory") + " is held for you.</b> Check your email for the next step, a quick verification within 2 business days."
        : "We couldn't confirm the payment yet. If you were charged, email partners@fixaflood.com and we'll sort it out.";
    }).catch(function () { w.textContent = "We couldn't confirm the payment yet. If you were charged, email partners@fixaflood.com."; });
  }
})();

/* Homeowner mold inspection requests, and the accept link for offered requests */
(function () {
  var C = window.FAF_CONFIG || {}, FN = (C.SUPABASE_URL || "") + "/functions/v1/directory";
  function call(body) {
    return fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", apikey: C.SUPABASE_KEY || "" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  function esc(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var T0 = Date.now();   // time on page before sending, for the screener
  var f = document.querySelector("form[data-mold-request]");
  if (f) f.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    var msg = f.querySelector(".form-msg"), btn = f.querySelector("button[type=submit]"), d = { action: "mold_request", page_url: location.href, ms: Date.now() - T0 };
    new FormData(f).forEach(function (v, k) { d[k] = v; });
    btn.disabled = true; btn.textContent = "Sending...";
    call(d).then(function (j) {
      if (j.error) throw new Error(j.error);
      f.classList.add("done"); msg.className = "form-msg ok";
      msg.textContent = "Got it. A mold inspection company serving your area will call you shortly.";
      btn.style.display = "none";
      try { (window.dataLayer = window.dataLayer || []).push({ event: "generate_lead", service: "mold" }); } catch (x) {}
    }).catch(function (err) {
      btn.disabled = false; btn.textContent = "Try again"; msg.className = "form-msg err";
      msg.textContent = (err && err.message) || "Something went wrong. Please call (855) 349-2356.";
    });
  });
  var a = document.getElementById("maccept");
  if (a) {
    var k = new URLSearchParams(location.search).get("k");
    if (!k) { a.textContent = "This link isn't valid."; return; }
    a.innerHTML = '<button class="btn btn-call" id="maccbtn">Accept this request</button>';
    document.getElementById("maccbtn").onclick = function () {
      this.disabled = true; this.textContent = "Accepting...";
      call({ action: "accept", k: k }).then(function (j) {
        if (j.error) { a.textContent = j.error; return; }
        if (!j.won) { a.innerHTML = "<b>Another company accepted this request first.</b> Requests go to whoever accepts first, or own your city to get them all."; return; }
        var l = j.lead || {};
        a.innerHTML = "<b>It's yours. Call them now.</b><br>" + esc(l.name) + "<br>" + (l.phone ? '<a href="tel:' + esc(String(l.phone).replace(/[^0-9+]/g, "")) + '">' + esc(l.phone) + "</a><br>" : "") +
          (l.email ? esc(l.email) + "<br>" : "") + (l.zip ? "ZIP " + esc(l.zip) + "<br>" : "") + (l.description ? esc(l.description) : "") + "<br><span class=\"small muted\">We also emailed you these details.</span>";
      }).catch(function () { a.textContent = "Something went wrong. Please try the link again."; });
    };
  }

  // Unsubscribe page: a listed company stops teaser emails (button, so link scanners don't trigger it)
  var u = document.getElementById("munsub");
  if (u) {
    var uk = new URLSearchParams(location.search).get("k");
    if (!uk) { u.textContent = "This link isn't valid."; }
    else {
      u.innerHTML = 'Click below and we won\'t email you about mold inspection requests again.<br><button class="btn btn-call" id="munsubbtn" style="margin-top:14px">Unsubscribe</button>';
      document.getElementById("munsubbtn").onclick = function () {
        this.disabled = true; this.textContent = "Unsubscribing...";
        call({ action: "unsubscribe", k: uk }).then(function (j) {
          u.textContent = j.error ? j.error : "Done. " + (j.company || "Your company") + " won't get request emails from FixAFlood again.";
        }).catch(function () { u.textContent = "Something went wrong. Please try the link again."; });
      };
    }
  }

  // Review page: partners@ decides on a request the screener held (button, so link scanners don't trigger it)
  var rv = document.getElementById("mreview");
  if (rv) {
    var q = new URLSearchParams(location.search), rk = q.get("k"), isClaim = q.get("t") === "claim", ra = q.get("a");
    if (!isClaim) ra = ra === "spam" ? "spam" : "release";
    var ask = isClaim ? { verify: ["Mark this company Verified and email them?", "Yes, verify"], needs_info: ["Mark this claim Needs info?", "Yes, needs info"], reject: ["Reject this claim? Nobody will be emailed.", "Yes, reject"] }[ra] || ["Mark this company Verified and email them?", "Yes, verify"]
      : ra === "spam" ? ["Drop this request as spam? Nobody will be contacted.", "Yes, drop it"] : ["Send this request out now?", "Yes, send it out"];
    if (!rk) { rv.textContent = "This link isn't valid."; }
    else {
      rv.innerHTML = ask[0] + '<br><button class="btn btn-call" id="mrvbtn" style="margin-top:14px">' + ask[1] + "</button>";
      document.getElementById("mrvbtn").onclick = function () {
        this.disabled = true; this.textContent = "Working...";
        call(isClaim ? { action: "claim_review", k: rk, a: ra } : { action: "review", k: rk, a: ra }).then(function (j) {
          rv.textContent = j.error ? j.error : j.already ? "Already handled: " + (j.result || "") : (j.result || "Done.");
        }).catch(function () { rv.textContent = "Something went wrong. Please try the link again."; });
      };
    }
  }
})();
