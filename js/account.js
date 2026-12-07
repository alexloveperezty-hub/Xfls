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

  // ---------- Crypto wallet deposit address picker ----------
  function fundWallet() {
    const dlg = $("fundModal"), choiceDlg = $("fundChoiceModal"), chips = $("fwChips"), custom = $("fwCustom");
    const crypto = $("fwCrypto"), chain = $("fwChain"), addressWrap = $("fwAddressWrap");
    const address = $("fwAddress"), copy = $("fwCopy"), status = $("fwCopyStatus"), err = $("fwErr");
    const wallets = Array.isArray((window.BT_CONFIG || {}).DEPOSIT_WALLETS)
      ? window.BT_CONFIG.DEPOSIT_WALLETS : [];
    let amount = 100;
    const amountPicked = $("fwAmountPicked");
    const formatAmount = (value) => "$" + Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
    const showAmount = () => { amountPicked.textContent = formatAmount(amount); };

    const validWallets = wallets.filter((w) => w && w.asset && w.network && typeof w.address === "string" && w.address.trim());
    const assets = [...new Set(validWallets.map((w) => String(w.asset).toUpperCase()))];
    assets.forEach((asset) => {
      const option = document.createElement("option");
      option.value = asset; option.textContent = asset;
      crypto.appendChild(option);
    });

    const setError = (message) => { err.textContent = message || ""; };
    const selectAmount = (button) => {
      chips.querySelectorAll("button").forEach((b) => {
        const active = b === button;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    };
    const clearAddress = () => {
      addressWrap.hidden = true; address.textContent = ""; copy.disabled = true;
      copy.textContent = "Copy"; copy.classList.remove("is-copied"); status.textContent = "";
    };
    const updateChains = () => {
      const asset = crypto.value;
      chain.replaceChildren();
      const first = document.createElement("option");
      first.value = ""; first.textContent = asset ? "Select network" : "Select a cryptocurrency first";
      chain.appendChild(first);
      const networks = validWallets.filter((w) => String(w.asset).toUpperCase() === asset);
      networks.forEach((w) => {
        const option = document.createElement("option");
        option.value = String(w.network); option.textContent = w.network_label || w.network;
        chain.appendChild(option);
      });
      chain.disabled = !asset || !networks.length;
      clearAddress();
      setError(validWallets.length ? "" : "Deposit addresses have not been configured yet.");
    };
    const updateAddress = () => {
      clearAddress();
      const selected = validWallets.find((w) => String(w.asset).toUpperCase() === crypto.value && String(w.network) === chain.value);
      if (!selected) return;
      address.textContent = selected.address.trim();
      addressWrap.hidden = false;
      copy.disabled = false;
      setError("");
    };

    chips.addEventListener("click", (e) => {
      const button = e.target.closest("button[data-amt]"); if (!button) return;
      amount = Number(button.dataset.amt); custom.value = ""; selectAmount(button); showAmount();
    });
    custom.addEventListener("input", () => {
      amount = Number(custom.value) || 0;
      selectAmount(null); showAmount();
    });
    crypto.addEventListener("change", updateChains);
    chain.addEventListener("change", updateAddress);
    copy.addEventListener("click", async () => {
      const value = address.textContent;
      if (!value) return;
      try {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(value);
        else {
          const field = document.createElement("textarea");
          field.value = value; field.style.position = "fixed"; field.style.opacity = "0";
          document.body.appendChild(field); field.select();
          const copied = document.execCommand("copy"); field.remove();
          if (!copied) throw new Error("Clipboard unavailable");
        }
        copy.textContent = "Copied"; copy.classList.add("is-copied");
        status.textContent = "Address copied.";
      } catch (_) {
        status.textContent = "Couldn't copy automatically. Select and copy the address.";
      }
    });

    const openCrypto = () => {
      choiceDlg.close();
      amount = 100; custom.value = "";
      selectAmount(chips.querySelector('[data-amt="100"]')); showAmount();
      crypto.value = ""; updateChains();
      setError(validWallets.length ? "" : "Deposit addresses have not been configured yet.");
      dlg.showModal();
    };
    const openChoice = () => choiceDlg.showModal();
    $("openFund").addEventListener("click", openChoice);
    $("openCryptoFunding").addEventListener("click", openCrypto);
    choiceDlg.querySelectorAll("[data-choice-close]").forEach((b) => b.addEventListener("click", () => choiceDlg.close()));
    choiceDlg.addEventListener("click", (e) => { if (e.target === choiceDlg) choiceDlg.close(); });
    dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    if (location.hash === "#fund") openChoice();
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

  function setManagerFundingContact(contact) {
    const action = $("contactManagerAction"), unavailable = $("managerUnavailable");
    const raw = String(contact || "").trim();
    if (!raw) { action.hidden = true; unavailable.hidden = false; return; }
    let href = "";
    if (/^(https?:\/\/)?(t\.me|telegram\.me)\//i.test(raw) || /^@[a-z0-9_]{5,}$/i.test(raw)) {
      href = raw.startsWith("http") ? raw : "https://t.me/" + raw.replace(/^@/, "").replace(/^(t\.me|telegram\.me)\//i, "");
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      href = "mailto:" + raw;
    } else {
      const phone = raw.replace(/[^+\d]/g, "");
      if (phone.length >= 7) href = "tel:" + phone;
    }
    if (!href) { action.hidden = true; unavailable.hidden = false; return; }
    action.href = href;
    if (/^https?:/.test(href)) { action.target = "_blank"; action.rel = "noopener noreferrer"; }
    else { action.removeAttribute("target"); action.removeAttribute("rel"); }
    action.hidden = false; unavailable.hidden = true;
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
      if (!has) { setManagerFundingContact(""); return; }
      $("acctMgr").textContent = m.name;
      $("acctMgrAvatar").textContent = initial(m.name);
      $("acctMgrContact").textContent = m.contact || "";
      setManagerFundingContact(m.contact);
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
