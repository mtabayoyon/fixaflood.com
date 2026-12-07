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
            msg.textContent = kind === "territory" ? "Application received. We'll be in touch within one business day." : "Got it. A local restoration specialist will call you shortly.";
            track(kind === "territory" ? "territory_application" : "generate_lead", {});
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
