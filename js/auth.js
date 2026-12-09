/* Bullcrest Trade — register / login / forgot / reset forms.
   Each page includes one form; this file wires up whichever is present.
   Forms are real <form> elements with proper autocomplete attributes, so
   browser password managers offer to save and autofill credentials. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const cfg = window.BT_CONFIG || {};
  const MIN = cfg.MIN_PASSWORD || 10;
  const sb = () => window.BT && window.BT.sb;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ---------- helpers ----------
  function say(form, text, kind = "error") {
    const box = form.querySelector(".form-msg");
    if (!box) return;
    box.textContent = text || "";
    box.className = "form-msg" + (text ? " " + kind : "");
  }
  function fieldError(input, text) {
    const wrap = input.closest(".field");
    const slot = wrap && wrap.querySelector(".field-error");
    if (slot) slot.textContent = text || "";
    input.setAttribute("aria-invalid", text ? "true" : "false");
    return !text;
  }
  function busy(form, on, label) {
    const btn = form.querySelector("button[type=submit]");
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }
  // Only allow same-origin relative paths for ?next= (no open redirects).
  function nextUrl(fallback = "account.html") {
    const n = new URLSearchParams(location.search).get("next");
    if (!n || !/^[a-z0-9_\-./?=&#]+$/i.test(n) || n.startsWith("//") || /^[a-z]+:/i.test(n)) return fallback;
    return n;
  }
  const siteUrl = (page) => new URL(page, location.href).href;

  function requireConfig(form) {
    if (sb()) return true;
    say(form, "Supabase isn't connected yet. Add your project URL and anon key in js/config.js.");
    return false;
  }

  // Password show/hide toggles
  document.querySelectorAll(".pw-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = btn.parentElement.querySelector("input");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
      btn.setAttribute("aria-pressed", String(show));
    });
  });

  // ---------- register ----------
  const reg = $("registerForm");
  if (reg) {
    const plan = new URLSearchParams(location.search).get("plan");
    reg.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(reg, "");
      const name = reg.elements.full_name.value.trim();
      const email = reg.elements.email.value.trim();
      const pw = reg.elements.password.value;
      let ok = true;
      ok = fieldError(reg.elements.full_name, name ? "" : "Enter your name.") && ok;
      ok = fieldError(reg.elements.email, EMAIL_RE.test(email) ? "" : "Enter a valid email address.") && ok;
      ok = fieldError(reg.elements.password, pw.length >= MIN ? "" : `Use at least ${MIN} characters.`) && ok;
      ok = fieldError(reg.elements.terms, reg.elements.terms.checked ? "" : "You need to accept the terms to continue.") && ok;
      if (!ok || !requireConfig(reg)) return;

      busy(reg, true, "Creating account…");
      const { data, error } = await sb().auth.signUp({
        email, password: pw,
        options: { emailRedirectTo: siteUrl("account.html"), data: { full_name: name, intended_plan: plan || null } },
      });
      busy(reg, false);
      if (error) { say(reg, error.message || "Couldn't create the account. Try again."); return; }

      if (data.session) { location.href = "account.html"; return; }   // email confirmation turned off
      reg.hidden = true;
      const done = $("registerDone");
      done.hidden = false;
      done.querySelector("[data-email]").textContent = email;
      wireResend($("resendBtn"), email);
    });
  }

  function wireResend(btn, email) {
    if (!btn) return;
    let left = 0, timer;
    const tick = () => {
      btn.disabled = left > 0;
      btn.textContent = left > 0 ? `Resend email (${left}s)` : "Resend email";
      if (left-- <= 0) clearInterval(timer);
    };
    const cool = () => { left = 60; clearInterval(timer); tick(); timer = setInterval(tick, 1000); };
    cool();
    btn.onclick = async () => {
      await sb().auth.resend({ type: "signup", email, options: { emailRedirectTo: siteUrl("account.html") } });
      cool();
    };
  }

  // ---------- login ----------
  const login = $("loginForm");
  if (login) {
    login.elements.remember.checked = window.BT ? window.BT.remember() : true;
    // Came here from a plan button? Carry the plan over to the "Create an account" link.
    const nextPlan = new URLSearchParams(nextUrl("").split("?")[1] || "").get("plan");
    const regLink = document.querySelector('.auth-alt a[href="register.html"]');
    if (nextPlan && regLink) regLink.href = "register.html?plan=" + encodeURIComponent(nextPlan);
    const BLOCKED_MSG = "This account has been blocked, so you can't sign in. If you think this is a mistake, contact support.";
    const wasBlocked = new URLSearchParams(location.search).get("blocked") === "1";
    if (wasBlocked) say(login, BLOCKED_MSG);
    // Already signed in? Go straight on. (Not after a block: that session is being signed out.)
    else if (sb()) sb().auth.getSession().then(({ data }) => { if (data.session) location.replace(nextUrl()); });

    login.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(login, "");
      const email = login.elements.email.value.trim();
      const pw = login.elements.password.value;
      let ok = true;
      ok = fieldError(login.elements.email, EMAIL_RE.test(email) ? "" : "Enter a valid email address.") && ok;
      ok = fieldError(login.elements.password, pw ? "" : "Enter your password.") && ok;
      if (!ok || !requireConfig(login)) return;

      window.BT.setRemember(login.elements.remember.checked);   // must be set before the session is stored
      busy(login, true, "Signing in…");
      const { error } = await sb().auth.signInWithPassword({ email, password: pw });
      busy(login, false);
      if (error) {
        if (/banned/i.test(error.message)) {
          say(login, BLOCKED_MSG);
        } else if (/confirm/i.test(error.message)) {
          say(login, "Please confirm your email first. Check your inbox for the link from Bullcrest Trade.");
          const r = $("loginResend"); r.hidden = false; wireResend(r, email);
        } else {
          say(login, "Email or password is incorrect.");   // generic: don't reveal which emails exist
        }
        return;
      }
      location.href = nextUrl();
    });
  }

  // ---------- forgot password ----------
  const forgot = $("forgotForm");
  if (forgot) {
    forgot.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(forgot, "");
      const email = forgot.elements.email.value.trim();
      if (!fieldError(forgot.elements.email, EMAIL_RE.test(email) ? "" : "Enter a valid email address.")) return;
      if (!requireConfig(forgot)) return;
      busy(forgot, true, "Sending…");
      await sb().auth.resetPasswordForEmail(email, { redirectTo: siteUrl("reset.html") });
      busy(forgot, false);
      say(forgot, "If an account exists for that email, we've sent a reset link.", "success");
      const mn = document.getElementById("mailNote"); if (mn) mn.hidden = false;
      forgot.reset();
    });
  }

  // ---------- reset password (arrived from the email link) ----------
  const reset = $("resetForm");
  if (reset) {
    const waiting = $("resetWaiting");
    const show = (session) => {
      if (!session) return;
      waiting.hidden = true; reset.hidden = false;
      reset.elements.username.value = session.user.email;     // hidden field so password managers update the right entry
    };
    if (sb()) {
      sb().auth.onAuthStateChange((evt, session) => { if (evt === "PASSWORD_RECOVERY" || session) show(session); });
      sb().auth.getSession().then(({ data }) => show(data.session));
      setTimeout(() => { if (reset.hidden) waiting.textContent = "This reset link is invalid or has expired. Request a new one from the forgot-password page."; }, 4000);
    } else {
      waiting.textContent = "Supabase isn't connected yet. Add your project URL and anon key in js/config.js.";
    }

    reset.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(reset, "");
      const pw = reset.elements.password.value;
      let ok = fieldError(reset.elements.password, pw.length >= MIN ? "" : `Use at least ${MIN} characters.`);
      ok = fieldError(reset.elements.confirm, reset.elements.confirm.value === pw ? "" : "Passwords don't match.") && ok;
      if (!ok) return;
      busy(reset, true, "Saving…");
      const { error } = await sb().auth.updateUser({ password: pw });
      busy(reset, false);
      if (error) { say(reset, error.message || "Couldn't update the password."); return; }
      say(reset, "Password updated. Taking you to your account…", "success");
      setTimeout(() => (location.href = "account.html"), 1200);
    });
  }
})();
