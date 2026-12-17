// Set API_BASE to your deployed Cloudflare Worker URL (see README).
// Leave empty for demo mode: rule-based assessment, lead logged to the browser console.
// LEAD_URL: the old Google Apps Script web app (legacy, no longer used by the site; kept so cached old pages keep working).
window.FAF_CONFIG = { API_BASE: "",
  LEAD_URL: "https://script.google.com/macros/s/AKfycbxVK8fnJNx5ah4v0lWeW2t4twVyOaCbAQEYpe1SjLWML3QeA1JmbVIMvLN9IvRFxN9r3w/exec",
  PHONE: "(855) 349-2356",
  VANITY: "1-855-FIX-AFLOOD",
  MAX_PHOTOS: 6,
  MAX_VIDEO_MB: 100,
  VIDEO_FRAMES: 6,
  // Supabase (database for listings, company logins and reviews). The publishable key is safe in public code; RLS guards the data.
  SUPABASE_URL: "https://ndmpnrolasnmififwhah.supabase.co",
  SUPABASE_KEY: "sb_publishable_ot2MXAmLgtCveWxysKXupg_umwBzofF"
};

// All forms, territory status and checkout go to the Supabase "directory" function (Apps Script is no longer used by the site).
window.FAF_FN = function (body) {
  var C = window.FAF_CONFIG || {};
  return fetch(String(C.SUPABASE_URL || "").replace(/\/$/, "") + "/functions/v1/directory", {
    method: "POST", headers: { "Content-Type": "application/json", apikey: C.SUPABASE_KEY || "" }, body: JSON.stringify(body)
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok && !j.error) j.error = "Something went wrong (" + r.status + ").";
      return j;
    });
  });
};
