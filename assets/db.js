// FixAFlood database client (Supabase). Load after config.js.
// Usage: const db = await window.fafDb(); const { data } = await db.from('public_territories').select('*');
(function () {
  var promise = null;
  window.fafDb = function () {
    if (promise) return promise;
    promise = new Promise(function (resolve, reject) {
      var cfg = window.FAF_CONFIG || {};
      if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY) return reject(new Error('Supabase is not configured in config.js'));
      function make() { resolve(window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY)); }
      if (window.supabase && window.supabase.createClient) return make();
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      s.onload = make;
      s.onerror = function () { reject(new Error('Could not load the Supabase library')); };
      document.head.appendChild(s);
    });
    return promise;
  };
})();
