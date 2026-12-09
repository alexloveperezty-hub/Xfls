/* Bullcrest Trade — shared Supabase client.
   Needs, in order: supabase-js (CDN), js/config.js, then this file.
   "Keep me signed in" decides where the session lives:
     on  → localStorage   (survives closing the browser)
     off → sessionStorage (cleared when the browser closes) */
(() => {
  "use strict";
  const cfg = window.BT_CONFIG || {};
  const REMEMBER = "bt-remember";

  const safe = (fn, fallback = null) => { try { return fn(); } catch (_) { return fallback; } };
  const remember = () => safe(() => localStorage.getItem(REMEMBER), null) !== "0";

  const storage = {
    getItem: (k) => safe(() => sessionStorage.getItem(k)) ?? safe(() => localStorage.getItem(k)),
    setItem: (k, v) => {
      const [keep, drop] = remember() ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
      safe(() => keep.setItem(k, v));
      safe(() => drop.removeItem(k));
    },
    removeItem: (k) => { safe(() => localStorage.removeItem(k)); safe(() => sessionStorage.removeItem(k)); },
  };

  const configured =
    /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.SUPABASE_URL || "") &&
    !!cfg.SUPABASE_ANON_KEY && !/YOUR-/.test(cfg.SUPABASE_ANON_KEY);

  let client = null;
  if (configured && window.supabase) {
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }

  // Blocked by an admin? Sign out on page load, and within a minute on pages left open.
  // (The server already refuses new sign-ins and deleted the saved sessions; this ends
  // the one still held in this browser.)
  if (client) {
    const checkBlocked = async () => {
      try {
        const { data: { session } } = await client.auth.getSession();
        if (!session) return;
        const { data } = await client.rpc("my_block_status");
        if (data && data.blocked) {
          await client.auth.signOut({ scope: "local" });
          if (!/login\.html$/.test(location.pathname)) location.replace("login.html?blocked=1");
        }
      } catch (_) { /* network hiccup: try again next time */ }
    };
    checkBlocked();
    setInterval(() => { if (!document.hidden) checkBlocked(); }, 60000);
  }

  window.BT = Object.assign(window.BT || {}, {
    sb: client,
    configured: !!client,
    setRemember: (on) => safe(() => localStorage.setItem(REMEMBER, on ? "1" : "0")),
    remember,
  });
})();
