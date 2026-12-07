/* Bullcrest Trade — plan selection and manual crypto-address display.
   A selected plan fixes the USD amount. Visitors choose an asset/network and
   copy the configured receiving address; this page does not submit payments
   or change a user's plan. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const cfg = window.BT_CONFIG || {};
  const PLANS = cfg.PLANS || {};
  const PERIODS = cfg.PERIODS || {};
  const sb = window.BT && window.BT.sb;
  const money = (n) => "$" + Number(n).toLocaleString("en-US");
  const BILLED = { m: "Billed monthly", q: "Billed every 3 months", y: "Billed yearly", once: "One-time payment" };
  const MONTHS = { m: 1, q: 3, y: 12 };
  const qs = new URLSearchParams(location.search);
  const planKey = qs.get("plan");
  const plan = PLANS[planKey];
  let period = qs.get("period");

  function fail(text) {
    $("subLoading").innerHTML = `${text} <a href="index.html#plans">See plans</a>`;
  }

  function render() {
    const price = plan.prices[period];
    $("subPlan").textContent = plan.name;
    $("subPeriodLabel").textContent = PERIODS[period] || period;
    $("subPrice").textContent = money(price);
    $("subBilled").textContent = BILLED[period] || "One-time payment";
    $("subPerMonth").textContent = MONTHS[period] > 1 ? `${money(Math.round(price / MONTHS[period]))} / month` : "";
    $("subFeatures").innerHTML = plan.features.map((f) => `<li>${f}</li>`).join("");
    document.querySelectorAll("#subPeriods button").forEach((b) => b.classList.toggle("active", b.dataset.p === period));
    try { history.replaceState(null, "", `?plan=${encodeURIComponent(planKey)}&period=${encodeURIComponent(period)}`); } catch (_) {}
  }

  function setupWalletPicker() {
    const crypto = $("subCrypto"), chain = $("subChain");
    const wrap = $("subAddressWrap"), address = $("subAddress"), copy = $("subCopy");
    const status = $("subCopyStatus"), err = $("subWalletErr");
    const wallets = Array.isArray(cfg.DEPOSIT_WALLETS) ? cfg.DEPOSIT_WALLETS : [];
    const valid = wallets.filter((w) => w && w.asset && w.network && typeof w.address === "string" && w.address.trim());
    const assets = [...new Set(valid.map((w) => String(w.asset).toUpperCase()))];
    assets.forEach((asset) => {
      const option = document.createElement("option");
      option.value = asset; option.textContent = asset; crypto.appendChild(option);
    });
    if (!valid.length) err.textContent = "Receiving addresses have not been configured.";

    function clearAddress() {
      wrap.hidden = true; address.textContent = ""; copy.disabled = true;
      copy.textContent = "Copy"; copy.classList.remove("is-copied"); status.textContent = "";
    }
    function updateChains() {
      chain.replaceChildren();
      const first = document.createElement("option");
      first.value = ""; first.textContent = crypto.value ? "Select network" : "Select a cryptocurrency first";
      chain.appendChild(first);
      const matches = valid.filter((w) => String(w.asset).toUpperCase() === crypto.value);
      matches.forEach((w) => {
        const option = document.createElement("option");
        option.value = String(w.network); option.textContent = w.network_label || w.network;
        chain.appendChild(option);
      });
      chain.disabled = !matches.length;
      clearAddress();
      err.textContent = valid.length ? "" : "Receiving addresses have not been configured.";
    }
    function updateAddress() {
      clearAddress();
      const selected = valid.find((w) => String(w.asset).toUpperCase() === crypto.value && String(w.network) === chain.value);
      if (!selected) return;
      address.textContent = selected.address.trim(); wrap.hidden = false; copy.disabled = false;
    }
    crypto.addEventListener("change", updateChains);
    chain.addEventListener("change", updateAddress);
    copy.addEventListener("click", async () => {
      const value = address.textContent;
      if (!value) return;
      try {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(value);
        else {
          const field = document.createElement("textarea");
          field.value = value; field.setAttribute("readonly", "");
          field.style.position = "fixed"; field.style.opacity = "0";
          document.body.appendChild(field); field.select();
          const ok = document.execCommand("copy"); field.remove();
          if (!ok) throw new Error("Clipboard unavailable");
        }
        copy.textContent = "Copied"; copy.classList.add("is-copied"); status.textContent = "Address copied.";
      } catch (_) { status.textContent = "Couldn't copy automatically. Select and copy the address."; }
    });
  }

  async function start() {
    if (!plan) return fail("That plan doesn't exist.");
    const allowed = Object.keys(plan.prices || {});
    if (!allowed.length) return fail("This plan has no price configured.");
    if (!allowed.includes(period)) period = allowed[0];
    if (!sb) return fail("Supabase isn't connected yet.");
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      const next = `subscribe.html?plan=${encodeURIComponent(planKey)}&period=${encodeURIComponent(period)}`;
      location.replace(`login.html?next=${encodeURIComponent(next)}`); return;
    }
    const { data: prof } = await sb.from("profiles").select("plan, plan_status, trial_ends_at").eq("id", session.user.id).maybeSingle();
    const current = prof && prof.plan;
    if (current && current !== "trial" && current !== "none") {
      $("subCurrent").hidden = false;
      $("subCurrent").textContent = `You're currently on ${(PLANS[current] || {}).name || current}. Choosing a new plan will replace it.`;
    }
    const periods = $("subPeriods");
    if (allowed.length > 1) {
      periods.innerHTML = allowed.map((p) => `<button type="button" data-p="${p}">${PERIODS[p] || p}</button>`).join("");
      periods.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-p]");
        if (b) { period = b.dataset.p; render(); }
      });
    } else periods.hidden = true;
    $("subLoading").hidden = true;
    $("subBody").hidden = false;
    $("subEmail").textContent = session.user.email || "Signed in";
    render();
    setupWalletPicker();
  }
  start().catch((err) => { console.error(err); fail("Couldn't load this plan. Please try again."); });
})();
