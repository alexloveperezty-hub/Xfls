/* Bullcrest Trade — shared page shell: theme toggle, mobile menu, footer year,
   and nav auth state (Login/Register ↔ Account). Runs on every page. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  function initChrome() {
    const year = $("year");
    if (year) year.textContent = new Date().getFullYear();

    const toggle = $("themeToggle");
    if (toggle) toggle.addEventListener("click", () => {
      const root = document.documentElement;
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("bt-theme", next); } catch (_) {}
    });

    const menu = $("menuBtn"), links = $("navLinks");
    if (menu && links) {
      menu.addEventListener("click", () => links.classList.toggle("open"));
      links.addEventListener("click", (e) => { if (e.target.tagName === "A") links.classList.remove("open"); });
    }
  }

  // Elements marked data-auth="guest" show when signed out, data-auth="user" when signed in.
  function applyAuth(session) {
    const signedIn = !!session;
    document.documentElement.dataset.auth = signedIn ? "user" : "guest";
    document.querySelectorAll("[data-auth]").forEach((el) => {
      el.hidden = el.dataset.auth !== (signedIn ? "user" : "guest");
    });
    document.querySelectorAll("[data-user-email]").forEach((el) => {
      el.textContent = signedIn ? session.user.email : "";
    });
  }

  async function initAuth() {
    const sb = window.BT && window.BT.sb;
    if (!sb) { applyAuth(null); return; }
    const { data } = await sb.auth.getSession();
    applyAuth(data.session);
    sb.auth.onAuthStateChange((_evt, session) => applyAuth(session));
    document.querySelectorAll("[data-signout]").forEach((b) => b.addEventListener("click", async (e) => {
      e.preventDefault();
      await sb.auth.signOut();
      location.href = "index.html";
    }));
  }

  function start() { initChrome(); initAuth(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
