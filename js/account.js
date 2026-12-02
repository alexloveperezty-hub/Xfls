/* Bullcrest Trade — account page: requires sign-in, shows the profile,
   lets the user edit their name, change password and sign out everywhere. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const sb = window.BT && window.BT.sb;
  const MIN = (window.BT_CONFIG || {}).MIN_PASSWORD || 10;
  const PLAN_NAMES = { none: "No plan", trial: "Free trial", starter: "Starter", pro: "Pro", elite: "Elite", vip: "VIP Desk", lifetime: "Lifetime" };
  const fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

  function say(form, text, kind = "error") {
    const box = form.querySelector(".form-msg");
    box.textContent = text || "";
    box.className = "form-msg" + (text ? " " + kind : "");
  }

  async function start() {
    if (!sb) {
      $("acctLoading").textContent = "Supabase isn't connected yet. Add your project URL and anon key in js/config.js.";
      return;
    }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.replace("login.html?next=account.html"); return; }
    const user = session.user;

    const { data: p, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) console.warn("profile load failed", error);
    const prof = p || {};

    sb.rpc("is_admin").then(({ data }) => { if (data === true) $("acctAdmin").hidden = false; });
    sb.rpc("my_account_manager").then(({ data }) => {
      const m = Array.isArray(data) ? data[0] : data;
      $("acctMgr").textContent = m && m.name ? m.name : "Not assigned yet";
      $("acctMgrContact").textContent = m && m.contact ? m.contact : "";
      if (!(m && m.name)) $("acctMgrNote").textContent = "An admin will be assigned to you as your account manager.";
    });

    $("acctLoading").hidden = true;
    $("acctBody").hidden = false;

    const name = prof.display_name || (user.user_metadata && user.user_metadata.full_name) || "";
    $("acctHello").textContent = name ? `Welcome, ${name.split(" ")[0]}` : "Your account";
    $("acctEmail").textContent = user.email;
    $("acctSince").textContent = fmtDate(prof.created_at || user.created_at);

    // Plan card (trial expires automatically by date)
    let plan = prof.plan || "trial";
    const trialLive = plan === "trial" && prof.trial_ends_at && new Date(prof.trial_ends_at) > new Date();
    if (plan === "trial" && !trialLive && prof.trial_ends_at) plan = "none";
    $("acctPlan").textContent = PLAN_NAMES[plan] || plan;
    $("acctPlanNote").textContent =
      plan === "trial" ? `Trial ends ${fmtDate(prof.trial_ends_at)}`
      : plan === "none" ? "Your trial has ended. Choose a plan to keep receiving signals."
      : plan === "lifetime" ? "Lifetime access"
      : prof.current_period_end ? `Renews ${fmtDate(prof.current_period_end)}` : "";

    // Picked a paid plan at sign-up? Offer to continue with it.
    const plans = (window.BT_CONFIG || {}).PLANS || {};
    if ((plan === "trial" || plan === "none") && plans[prof.intended_plan]) {
      const p = prof.intended_plan;
      const box = document.createElement("p");
      box.className = "form-msg success acct-continue";
      box.innerHTML = `You picked <strong>${plans[p].name}</strong> when you signed up. <a href="subscribe.html?plan=${p}&period=${p === "lifetime" ? "once" : "m"}">Continue with ${plans[p].name}</a>`;
      document.querySelector(".acct-grid").before(box);
    }

    // Profile form
    const pf = $("profileForm");
    pf.elements.display_name.value = name;
    pf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = pf.elements.display_name.value.trim();
      const { error } = await sb.from("profiles").update({ display_name: v, updated_at: new Date().toISOString() }).eq("id", user.id);
      say(pf, error ? "Couldn't save. Try again." : "Saved.", error ? "error" : "success");
      if (!error) $("acctHello").textContent = v ? `Welcome, ${v.split(" ")[0]}` : "Your account";
    });

    // Change password
    const pw = $("passwordForm");
    pw.elements.username.value = user.email;
    pw.addEventListener("submit", async (e) => {
      e.preventDefault();
      const a = pw.elements.password.value, b = pw.elements.confirm.value;
      if (a.length < MIN) return say(pw, `Use at least ${MIN} characters.`);
      if (a !== b) return say(pw, "Passwords don't match.");
      const { error } = await sb.auth.updateUser({ password: a });
      say(pw, error ? (error.message || "Couldn't update the password.") : "Password updated.", error ? "error" : "success");
      if (!error) pw.reset(), (pw.elements.username.value = user.email);
    });

    $("signOutAll").addEventListener("click", async () => {
      await sb.auth.signOut({ scope: "global" });
      location.href = "login.html";
    });

    sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_OUT") location.replace("login.html"); });
  }

  start();
})();
