// FixAFlood 24/7 chat (answering agent). Add to any page, before </body>:
//   <script src="/assets/answer-chat.js" defer></script>
(function () {
  var API = "https://ndmpnrolasnmififwhah.supabase.co/functions/v1/answer";
  var PHONE = "1-855-349-2356", TEL = "+18553492356";
  if (window.__fafChat) return; window.__fafChat = 1;

  function sid() {
    var k = "faf_chat_session", v = null;
    try { v = localStorage.getItem(k); } catch (e) {}
    if (!v || v.length < 16) {
      v = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
      try { localStorage.setItem(k, v); } catch (e) {}
    }
    return v;
  }
  var session = sid();

  var css = document.createElement("style");
  css.textContent =
    "#faf-chat-btn{position:fixed;right:18px;bottom:18px;z-index:9999;background:#0b5cd5;color:#fff;border:0;border-radius:999px;padding:13px 18px;font:600 15px/1 Arial,Helvetica,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer}" +
    "#faf-chat{position:fixed;right:18px;bottom:76px;z-index:9999;width:min(370px,calc(100vw - 24px));height:min(540px,calc(100vh - 110px));background:#fff;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.3);display:none;flex-direction:column;overflow:hidden;font:15px/1.45 Arial,Helvetica,sans-serif;color:#14213d}" +
    "#faf-chat.open{display:flex}" +
    "#faf-chat header{background:#0b5cd5;color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between}" +
    "#faf-chat header b{font-size:16px}#faf-chat header small{display:block;opacity:.85;font-size:12px}" +
    "#faf-chat header button{background:none;border:0;color:#fff;font-size:22px;cursor:pointer;line-height:1}" +
    "#faf-log{flex:1;overflow-y:auto;padding:12px;background:#f4f6f9}" +
    ".faf-m{max-width:85%;padding:9px 12px;border-radius:12px;margin:6px 0;white-space:pre-wrap;word-wrap:break-word}" +
    ".faf-a{background:#fff;border:1px solid #e1e5ec}.faf-u{background:#0b5cd5;color:#fff;margin-left:auto}" +
    "#faf-form{display:flex;border-top:1px solid #e1e5ec}" +
    "#faf-in{flex:1;border:0;padding:12px;font:15px Arial,Helvetica,sans-serif;outline:none;resize:none;height:46px}" +
    "#faf-send{background:#0b5cd5;color:#fff;border:0;padding:0 16px;font-weight:700;cursor:pointer}" +
    "#faf-chat .faf-call{display:block;text-align:center;font-size:13px;padding:6px;background:#fff;border-top:1px solid #e1e5ec;color:#0b5cd5;text-decoration:none}";
  document.head.appendChild(css);

  var btn = document.createElement("button");
  btn.id = "faf-chat-btn"; btn.type = "button"; btn.textContent = "Water damage? Chat 24/7";
  var box = document.createElement("div");
  box.id = "faf-chat"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "FixAFlood chat");
  box.innerHTML = '<header><div><b>FixAFlood</b><small>Local water damage help, 24/7</small></div><button type="button" aria-label="Close">&times;</button></header>' +
    '<div id="faf-log" aria-live="polite"></div>' +
    '<form id="faf-form"><textarea id="faf-in" placeholder="Tell us what happened..." aria-label="Your message"></textarea><button id="faf-send" type="submit">Send</button></form>' +
    '<a class="faf-call" href="tel:' + TEL + '">Rather talk? Call ' + PHONE + '</a>';
  document.body.appendChild(btn); document.body.appendChild(box);

  var log = box.querySelector("#faf-log"), input = box.querySelector("#faf-in"), form = box.querySelector("#faf-form"), busy = false, greeted = false;
  function add(text, who) {
    var d = document.createElement("div"); d.className = "faf-m " + (who === "u" ? "faf-u" : "faf-a"); d.textContent = text;
    log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
  }
  function open() {
    box.classList.add("open"); btn.style.display = "none";
    if (!greeted) { greeted = true; add("Hi, I'm the FixAFlood assistant. What's going on? If water is still coming in, shut off the main water valve if you can do it safely."); }
    setTimeout(function () { input.focus(); }, 50);
  }
  btn.onclick = open;
  box.querySelector("header button").onclick = function () { box.classList.remove("open"); btn.style.display = ""; };
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit")); } });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var msg = input.value.trim(); if (!msg || busy) return;
    busy = true; input.value = ""; add(msg, "u");
    var wait = add("...");
    fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "chat", session: session, message: msg, page: location.pathname }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        wait.textContent = j.reply || ("Sorry, please call " + PHONE + ".");
        if (j.leadId && window.gtag) try { gtag("event", "generate_lead", { method: "chat" }); } catch (e) {}
      })
      .catch(function () { wait.textContent = "Sorry, we couldn't connect. Please call " + PHONE + "."; })
      .then(function () { busy = false; log.scrollTop = log.scrollHeight; input.focus(); });
  });

  if (/[?&]chat=1\b/.test(location.search)) open();
})();
