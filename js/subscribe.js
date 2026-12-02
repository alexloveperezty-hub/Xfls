/* Bullcrest Trade — subscribe route: subscribe.html?plan=pro&period=y
   1. Validates the plan and period against BT_CONFIG.PLANS.
   2. Requires sign-in (sends signed-out visitors to login, then back here).
   3. Shows the order summary and lets the user switch billing period.
   4. "Continue" calls startPayment(), which is the hook for the payment step.

   Payment is NOT wired up yet. A user's plan can only be changed on the server
   (the profiles table blocks it from the browser), so the payment step must be a
   server function, e.g. the Stripe flow in design.md §4.4 / §6:
   call the `create-checkout-session` Edge Function with { lookup_key } and
   redirect to the URL it returns. The webhook then sets the plan. */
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

  function lookupKey() { return planKey === "lifetime" ? "lifetime" : `${planKey}_${period}`; }

  function render() {
    const price = plan.prices[period];
    $("subPlan").textContent = plan.name;
    $("subPeriodLabel").textContent = PERIODS[period] || period;
    $("subPrice").textContent = money(price);
    $("subBilled").textContent = BILLED[period];
    $("subPerMonth").textContent = MONTHS[period] > 1 ? `${money(Math.round(price / MONTHS[period]))} / month` : "";
    $("subFeatures").innerHTML = plan.features.map((f) => `<li>${f}</li>`).join("");
    document.querySelectorAll("#subPeriods button").forEach((b) => b.classList.toggle("active", b.dataset.p === period));
    try { history.replaceState(null, "", `?plan=${planKey}&period=${period}`); } catch (_) { /* not allowed on some origins */ }
  }

  // ---- Payment hook ---------------------------------------------------------
  // Opens the crypto payment modal. This is a demo: the addresses are
  // placeholders, nothing is processed, and the plan is not changed.
  const DEMO_WALLETS = [
    { coin: "Bitcoin",  ticker: "BTC",  network: "Bitcoin",        address: "XXXXXX-PLACEHOLDER-BTC-ADDRESS" },
    { coin: "Ethereum", ticker: "ETH",  network: "Ethereum (ERC-20)", address: "XXXXXX-PLACEHOLDER-ETH-ADDRESS" },
    { coin: "Tether",   ticker: "USDT", network: "Tron (TRC-20)",  address: "XXXXXX-PLACEHOLDER-USDT-TRC20" },
    { coin: "Tether",   ticker: "USDT", network: "Ethereum (ERC-20)", address: "XXXXXX-PLACEHOLDER-USDT-ERC20" },
    { coin: "Solana",   ticker: "SOL",  network: "Solana",         address: "XXXXXX-PLACEHOLDER-SOL-ADDRESS" },
    { coin: "Litecoin", ticker: "LTC",  network: "Litecoin",       address: "XXXXXX-PLACEHOLDER-LTC-ADDRESS" },
  ];

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      const t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      const ok = document.execCommand("copy"); t.remove(); return ok;
    }
  }

  function buildModal() {
    const dlg = document.createElement("dialog");
    dlg.className = "pay-modal";
    dlg.setAttribute("aria-labelledby", "payTitle");
    dlg.innerHTML = `
      <div class="pay-head">
        <h2 id="payTitle">Pay with crypto</h2>
        <button type="button" class="pay-close" aria-label="Close">&times;</button>
      </div>
      <p class="pay-demo" role="note"><strong>This is a demo.</strong> No payment is processed, these addresses are placeholders, and your plan will not change. Do not send any funds.</p>
      <div class="pay-amount">
        <div><span class="muted small">Amount</span><span class="mono" data-amount></span></div>
        <button type="button" class="btn btn-ghost pay-copy" data-copy-amount>Copy</button>
      </div>
      <label class="pay-label" for="payCoin">Coin and network</label>
      <select id="payCoin" class="pay-select">
        ${DEMO_WALLETS.map((w, i) => `<option value="${i}">${w.coin} (${w.ticker}) · ${w.network}</option>`).join("")}
      </select>
      <div class="pay-addr">
        <span class="muted small">Wallet address</span>
        <code class="mono" data-address></code>
        <button type="button" class="btn btn-primary btn-block pay-copy" data-copy-address>Copy address</button>
      </div>
      <p class="pay-status small" role="status" aria-live="polite"></p>`;
    document.body.appendChild(dlg);

    const status = dlg.querySelector(".pay-status");
    const sel = dlg.querySelector("#payCoin");
    const showAddr = () => { dlg.querySelector("[data-address]").textContent = DEMO_WALLETS[sel.value].address; status.textContent = ""; };
    sel.addEventListener("change", showAddr);
    showAddr();

    const flash = async (text, label) => { status.textContent = (await copyText(text)) ? `${label} copied.` : "Couldn't copy. Select and copy it manually."; };
    dlg.querySelector("[data-copy-address]").addEventListener("click", () => flash(DEMO_WALLETS[sel.value].address, "Address"));
    dlg.querySelector("[data-copy-amount]").addEventListener("click", () => flash(dlg.dataset.amount, "Amount"));
    dlg.querySelector(".pay-close").addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // click on backdrop
    return dlg;
  }

  let modal;
  async function startPayment() {
    modal = modal || buildModal();
    const price = plan.prices[period];
    modal.dataset.amount = String(price);
    modal.querySelector("[data-amount]").textContent = `${money(price)} USD · ${plan.name}, ${(PERIODS[period] || period).toLowerCase()}`;
    modal.querySelector(".pay-status").textContent = "";
    modal.showModal();
    return { ok: true };
  }
  // ---------------------------------------------------------------------------

  async function start() {
    if (!plan) return fail("That plan doesn't exist.");
    const allowed = Object.keys(plan.prices);
    if (!allowed.includes(period)) period = allowed[0];

    if (!sb) return fail("Supabase isn't connected yet.");
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      const next = `subscribe.html?plan=${planKey}&period=${period}`;
      location.replace(`login.html?next=${encodeURIComponent(next)}`);
      return;
    }

    const { data: prof } = await sb.from("profiles").select("plan, plan_status, trial_ends_at").eq("id", session.user.id).maybeSingle();
    const current = prof && prof.plan;
    if (current && current !== "trial" && current !== "none") {
      $("subCurrent").hidden = false;
      $("subCurrent").textContent = `You're currently on ${(PLANS[current] || {}).name || current}. Choosing a new plan will replace it.`;
    }

    // Period switcher (hidden for one-time plans)
    const periods = $("subPeriods");
    if (allowed.length > 1) {
      periods.innerHTML = allowed.map((p) => `<button type="button" data-p="${p}">${PERIODS[p]}</button>`).join("");
      periods.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-p]");
        if (b) { period = b.dataset.p; render(); }
      });
    } else periods.hidden = true;

    $("subLoading").hidden = true;
    $("subBody").hidden = false;
    $("subEmail").textContent = session.user.email;
    render();

    $("subGo").addEventListener("click", async () => {
      const btn = $("subGo"), msg = $("subMsg");
      btn.disabled = true; btn.textContent = "Please wait…";
      try {
        const res = await startPayment({ lookup_key: lookupKey(), user: session.user });
        msg.textContent = res.message || "";
        msg.className = "form-msg" + (res.message ? (res.ok ? " success" : " error") : "");
      } catch (err) {
        msg.textContent = "Something went wrong. Please try again.";
        msg.className = "form-msg error";
        console.error(err);
      }
      btn.disabled = false; btn.textContent = "Continue";
    });
  }

  start();
})();
