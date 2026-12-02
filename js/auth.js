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
        options: { data: { full_name: name, intended_plan: plan || null } },
      });
      busy(reg, false);
      if (error) { say(reg, error.message || "Couldn't create the account. Try again."); return; }

      if (data.session) { location.href = "account.html"; return; }   // email confirmation turned off
      showVerify(email);
    });

    // Came from login with an unverified email: register.html?verify=<email>
    const pending = new URLSearchParams(location.search).get("verify");
    if (pending && EMAIL_RE.test(pending)) showVerify(pending, true);
  }

  // ---------- verification code ----------
  // The "Confirm signup" email template must contain {{ .Token }} (the code).
  function showVerify(email, sendNow = false) {
    const form = $("verifyForm");
    if (!form) return;
    if (reg) reg.hidden = true;
    form.hidden = false;
    form.querySelector("[data-email]").textContent = email;
    const code = form.elements.code;
    code.value = ""; code.focus();
    code.addEventListener("input", () => { code.value = code.value.replace(/\D/g, "").slice(0, 10); });
    wireResend($("resendBtn"), email, sendNow);

    form.onsubmit = async (e) => {
      e.preventDefault();
      say(form, "");
      const token = code.value.trim();
      if (!fieldError(code, /^\d{6,10}$/.test(token) ? "" : "Enter the code from the email.")) return;
      if (!requireConfig(form)) return;
      busy(form, true, "Checking…");
      const { error } = await sb().auth.verifyOtp({ email, token, type: "signup" });
      busy(form, false);
      if (error) { fieldError(code, "That code is wrong or has expired. Check the email or resend a new code."); return; }
      say(form, "Email verified. Taking you to your account…", "success");
      setTimeout(() => (location.href = nextUrl()), 800);
    };
  }

  function wireResend(btn, email, sendNow = false) {
    const send = () => sb() && sb().auth.resend({ type: "signup", email });
    if (sendNow) send();
    cooldown(btn, send);
  }

  // Resend button with a 60 s cooldown. Starts cooling down straight away.
  function cooldown(btn, send) {
    if (!btn) return;
    let left = 0, timer;
    const tick = () => {
      btn.disabled = left > 0;
      btn.textContent = left > 0 ? `Resend code (${left}s)` : "Resend code";
      if (left-- <= 0) clearInterval(timer);
    };
    const cool = () => { left = 60; clearInterval(timer); tick(); timer = setInterval(tick, 1000); };
    cool();
    btn.onclick = async () => { await send(); cool(); };
  }

  // ---------- login ----------
  const login = $("loginForm");
  if (login) {
    login.elements.remember.checked = window.BT ? window.BT.remember() : true;
    // Came here from a plan button? Carry the plan over to the "Create an account" link.
    const nextPlan = new URLSearchParams(nextUrl("").split("?")[1] || "").get("plan");
    const regLink = document.querySelector('.auth-alt a[href="register.html"]');
    if (nextPlan && regLink) regLink.href = "register.html?plan=" + encodeURIComponent(nextPlan);
    // Already signed in? Go straight on.
    if (sb()) sb().auth.getSession().then(({ data }) => { if (data.session) location.replace(nextUrl()); });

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
        if (/confirm/i.test(error.message)) {
          // Not verified yet: send a fresh code and go to the code screen.
          const next = new URLSearchParams(location.search).get("next");
          location.href = `register.html?verify=${encodeURIComponent(email)}` + (next ? `&next=${encodeURIComponent(next)}` : "");
        } else {
          say(login, "Email or password is incorrect.");   // generic: don't reveal which emails exist
        }
        return;
      }
      location.href = nextUrl();
    });
  }

  // ---------- forgot password (code) ----------
  // The "Reset password" email template must contain {{ .Token }} (the code).
  const forgot = $("forgotForm");
  const resetCode = $("resetCodeForm");
  if (forgot && resetCode) {
    let email = "";
    const send = () => sb().auth.resetPasswordForEmail(email);

    forgot.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(forgot, "");
      email = forgot.elements.email.value.trim();
      if (!fieldError(forgot.elements.email, EMAIL_RE.test(email) ? "" : "Enter a valid email address.")) return;
      if (!requireConfig(forgot)) return;
      busy(forgot, true, "Sending…");
      await send();                       // same message either way: don't reveal which emails exist
      busy(forgot, false);
      forgot.hidden = true;
      $("forgotIntro").hidden = true;
      resetCode.hidden = false;
      resetCode.querySelector("[data-email]").textContent = email;
      resetCode.elements.username.value = email;   // so password managers update the right entry
      resetCode.elements.code.focus();
      cooldown($("resetResend"), send);
    });

    const code = resetCode.elements.code;
    code.addEventListener("input", () => { code.value = code.value.replace(/\D/g, "").slice(0, 10); });

    resetCode.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(resetCode, "");
      const token = code.value.trim();
      const pw = resetCode.elements.password.value;
      let ok = fieldError(code, /^\d{6,10}$/.test(token) ? "" : "Enter the code from the email.");
      ok = fieldError(resetCode.elements.password, pw.length >= MIN ? "" : `Use at least ${MIN} characters.`) && ok;
      ok = fieldError(resetCode.elements.confirm, resetCode.elements.confirm.value === pw ? "" : "Passwords don't match.") && ok;
      if (!ok) return;

      busy(resetCode, true, "Saving…");
      const v = await sb().auth.verifyOtp({ email, token, type: "recovery" });
      if (v.error) { busy(resetCode, false); fieldError(code, "That code is wrong or has expired. Resend a new code."); return; }
      const { error } = await sb().auth.updateUser({ password: pw });
      busy(resetCode, false);
      if (error) { say(resetCode, error.message || "Couldn't update the password."); return; }
      say(resetCode, "Password updated. Taking you to your account…", "success");
      setTimeout(() => (location.href = "account.html"), 1200);
    });
  }
})();
