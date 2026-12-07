/* Bullcrest Trade — account page: requires sign-in, shows plan, wallet balance and
   account manager. Profile and password live in the Settings panel. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const sb = window.BT && window.BT.sb;
  const MIN = (window.BT_CONFIG || {}).MIN_PASSWORD || 10;
  const PLANS = (window.BT_CONFIG || {}).PLANS || {};
  const PLAN_NAMES = { none: "No plan", trial: "Free plan", bronze: "Bronze", silver: "Silver", gold: "Gold", premium: "Premium", vip: "VIP Trading Ultimate" };
  const TRIAL_DAYS = 7;
  const fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const usd = (n, sign = false) => (sign && n > 0 ? "+" : n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const initial = (s) => (s || "?").trim().charAt(0).toUpperCase() || "?";

  function say(form, text, kind = "error") {
    const box = form.querySelector(".form-msg");
    box.textContent = text || "";
    box.className = "form-msg" + (text ? " " + kind : "");
  }

  const reduceMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Count a number from one value to another (first paint: from 0).
  function countTo(el, value, from = 0, dur = 900) {
    if (reduceMotion() || value === from) { el.textContent = usd(value); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = usd(from + (value - from) * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  let balance = 0;

  function setName(name) {
    $("acctHello").textContent = name ? `Welcome back, ${name.split(" ")[0]}` : "Welcome back";
    $("acctAvatar").textContent = initial(name || $("acctEmailTop").textContent);
  }

  function renderPlan(prof) {
    let plan = prof.plan || "trial";
    const ends = prof.trial_ends_at ? new Date(prof.trial_ends_at) : null;
    const trialLive = plan === "trial" && ends && ends > new Date();
    if (plan === "trial" && !trialLive && ends) plan = "none";
    const name = PLAN_NAMES[plan] || (PLANS[plan] || {}).name || plan;
    const paid = !["trial", "none"].includes(plan);

    $("acctPlanPill").textContent = name;
    $("acctPlanPill").dataset.tier = plan;
    $("acctPlan").textContent = name;
    $("acctPlanTag").textContent = paid ? "Active" : plan === "trial" ? "Free" : "Ended";
    $("acctPlanTag").dataset.state = paid ? "on" : plan === "trial" ? "free" : "off";

    if (plan === "trial") {
      const days = Math.max(0, Math.ceil((ends - new Date()) / 864e5));
      $("acctPlanNote").textContent = `${days} day${days === 1 ? "" : "s"} left`;
      $("acctPlanDetail").textContent = `Your free plan runs until ${fmtDate(ends)}. Upgrade any time to keep full access.`;
      $("acctMeterWrap").hidden = false;
      $("acctMeter").style.width = Math.min(100, Math.max(4, (days / TRIAL_DAYS) * 100)) + "%";
    } else if (plan === "none") {
      $("acctPlanNote").textContent = "Free plan ended";
      $("acctPlanDetail").textContent = "Choose a plan to pick up where you left off.";
    } else {
      $("acctPlanNote").textContent = "Active";
      const feats = (PLANS[plan] || {}).features || [];
      $("acctPlanDetail").textContent = feats.length ? feats.join(" · ") : "Your plan is active.";
      $("acctUpgrade").textContent = "Change plan";
    }

    // Picked a paid plan at sign-up? Offer to continue with it.
    if (!paid && PLANS[prof.intended_plan]) {
      const p = prof.intended_plan;
      $("acctUpgrade").textContent = `Continue with ${PLANS[p].name}`;
      $("acctUpgrade").href = `subscribe.html?plan=${p}&period=once`;
    }
  }

  async function renderWallet() {
    const { data, error } = await sb.rpc("practice_stats");
    if (error) { console.warn("practice_stats failed", error); return; }
    const st = (Array.isArray(data) ? data[0] : data) || {};
    const funded = Number(st.funded || 0), net = Number(st.net || 0);
    const n = Number(st.closed_count || 0), wins = Number(st.wins || 0);
    balance = funded + net;
    countTo($("acctBalance"), balance);
    const netEl = $("acctNet");
    netEl.textContent = usd(net, true);
    netEl.className = "mono " + (net > 0 ? "up" : net < 0 ? "down" : "");
    $("acctTrades").textContent = n.toLocaleString("en-US");
    $("acctWin").textContent = n ? Math.round(wins / n * 100) + "%" : "—";
  }

  // ---------- Fund wallet (practice top-up) ----------
  function fundWallet() {
    const dlg = $("fundModal"), chips = $("fwChips"), custom = $("fwCustom"), go = $("fwGo"), err = dlg.querySelector(".fw-err");
    let amt = 10000;
    const parse = (v) => Number(String(v).replace(/[^0-9.]/g, "")) || 0;
    const fmt0 = (n) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    const sync = () => {
      $("fwNow").textContent = usd(balance);
      $("fwAfter").textContent = usd(balance + amt);
      go.textContent = amt ? `Add ${fmt0(amt)}` : "Choose an amount";
      go.disabled = amt < 100 || amt > 100000;
      err.textContent = amt && amt < 100 ? "The minimum top-up is $100." : amt > 100000 ? "The most you can add at once is $100,000." : "";
    };
    const pick = (b) => chips.querySelectorAll("button").forEach((x) => { const on = x === b; x.classList.toggle("active", on); x.setAttribute("aria-checked", on); });
    const step = (name) => dlg.querySelectorAll(".fw-step").forEach((s) => (s.hidden = s.dataset.step !== name));

    chips.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-amt]"); if (!b) return;
      pick(b); custom.value = ""; amt = +b.dataset.amt; sync();
    });
    custom.addEventListener("input", () => {
      const v = parse(custom.value);
      pick(null); amt = Math.round(v * 100) / 100;
      if (!custom.value) { const b = chips.querySelector('[data-amt="10000"]'); pick(b); amt = 10000; }
      sync();
    });
    custom.addEventListener("blur", () => { if (custom.value) custom.value = amt.toLocaleString("en-US"); });

    go.addEventListener("click", async () => {
      go.disabled = true; go.classList.add("is-busy"); go.textContent = "Adding funds…";
      const { data, error } = await sb.rpc("practice_topup", { p_amount: amt });
      go.classList.remove("is-busy");
      if (error) { err.textContent = error.message || "Couldn't add funds. Try again."; sync(); go.disabled = false; return; }
      const before = balance;
      balance = Number(data);
      $("fwAdded").textContent = "+" + usd(amt);
      $("fwNewBal").textContent = usd(balance);
      step("done");
      // Page balance counts up behind the dialog and glows once.
      countTo($("acctBalance"), balance, before, 1400);
      const card = document.querySelector(".ac-wallet");
      card.classList.remove("funded"); void card.offsetWidth; card.classList.add("funded");
      renderWallet();          // refresh P&L / stats from the server
    });

    const open = () => { step("pick"); custom.value = ""; pick(chips.querySelector('[data-amt="10000"]')); amt = 10000; sync(); dlg.showModal(); };
    $("openFund").addEventListener("click", open);
    dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    if (location.hash === "#fund") open();
  }

  function settingsPanel() {
    const dlg = $("settings");
    const open = (tab) => {
      if (tab) pickTab(tab);
      dlg.showModal();
    };
    const pickTab = (id) => {
      dlg.querySelectorAll("[data-tab]").forEach((b) => {
        const on = b.dataset.tab === id;
        b.classList.toggle("active", on); b.setAttribute("aria-selected", on);
      });
      dlg.querySelectorAll(".ac-tab").forEach((p) => (p.hidden = p.id !== id));
    };
    $("openSettings").addEventListener("click", () => open());
    dlg.querySelector("[data-close]").addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // backdrop
    dlg.querySelector(".ac-tabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]"); if (b) pickTab(b.dataset.tab);
    });
    if (location.hash === "#settings") open();
    if (location.hash === "#security") open("tabSecurity");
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

    $("acctLoading").hidden = true;
    $("acctBody").hidden = false;

    const name = prof.display_name || (user.user_metadata && user.user_metadata.full_name) || "";
    $("acctEmailTop").textContent = user.email;
    $("acctEmail").textContent = user.email;
    $("acctSince").textContent = fmtDate(prof.created_at || user.created_at);
    setName(name);
    renderPlan(prof);
    renderWallet();

    // Admin shortcut: only shown to admins (the dashboard checks access again on its own).
    sb.rpc("is_admin").then(({ data }) => { if (data === true) $("acctAdminLink").hidden = false; });

    sb.rpc("my_account_manager").then(({ data }) => {
      const m = Array.isArray(data) ? data[0] : data;
      const has = !!(m && m.name);
      // No manager assigned: hide the card rather than show an empty one.
      $("acctMgrCard").hidden = !has;
      document.querySelector(".ac-grid").classList.toggle("no-mgr", !has);
      if (!has) return;
      $("acctMgr").textContent = m.name;
      $("acctMgrAvatar").textContent = initial(m.name);
      $("acctMgrContact").textContent = m.contact || "";
    });

    settingsPanel();
    fundWallet();

    // Profile form
    const pf = $("profileForm");
    pf.elements.display_name.value = name;
    pf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = pf.elements.display_name.value.trim();
      const { error } = await sb.from("profiles").update({ display_name: v, updated_at: new Date().toISOString() }).eq("id", user.id);
      say(pf, error ? "Couldn't save. Try again." : "Saved.", error ? "error" : "success");
      if (!error) setName(v);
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
