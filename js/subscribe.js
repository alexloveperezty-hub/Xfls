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

  function lookupKey() { return planKey; }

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

  // ---- Payment display ------------------------------------------------------
  // Placeholder addresses only. Payment processing is not
  // connected yet, so the modal must continue to tell visitors not to send funds.
  const PAYMENT_WALLETS = [
    { coin: "Bitcoin",  ticker: "BTC",  network: "Bitcoin",             address: "XXXXXX-PLACEHOLDER-BTC-ADDRESS" },
    { coin: "Tether",   ticker: "USDT", network: "Tron (TRC-20)",        address: "XXXXXX-PLACEHOLDER-USDT-TRC20" },
    { coin: "Solana",   ticker: "SOL",  network: "Solana",              address: "XXXXXX-PLACEHOLDER-SOL-ADDRESS" },
    { coin: "Ethereum", ticker: "ETH",  network: "Ethereum (ERC-20)",   address: "XXXXXX-PLACEHOLDER-ETH-ADDRESS" },
    { coin: "BNB",      ticker: "BNB",  network: "BNB Smart Chain (BEP-20)", address: "XXXXXX-PLACEHOLDER-BNB-ADDRESS" },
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
      <p class="pay-demo" role="note"><strong>Payments are not active yet.</strong> Payment processing is not connected, and transfers will not activate or change your plan. Do not send funds until payment processing is enabled.</p>
      <button type="button" class="pay-amount pay-tap" data-copy-amount>
        <span class="pay-tap-main"><span class="muted small">Amount</span><span class="mono" data-amount></span></span>
        <span class="pay-tap-hint" aria-hidden="true">Tap to copy</span>
      </button>
      <span class="pay-label">Choose a coin and tap to copy its address</span>
      <ul class="pay-coins">
        ${PAYMENT_WALLETS.map((w, i) => `
        <li><button type="button" class="pay-coin pay-tap" data-i="${i}" aria-label="Copy ${w.coin} ${w.ticker} address on ${w.network}">
          <span class="pay-coin-tick mono">${w.ticker}</span>
          <span class="pay-tap-main"><span class="pay-coin-name">${w.coin} <span class="muted small">· ${w.network}</span></span><code class="mono">${w.address}</code></span>
          <span class="pay-tap-hint" aria-hidden="true">Tap to copy</span>
        </button></li>`).join("")}
      </ul>
      <p class="pay-status small" role="status" aria-live="polite"></p>`;
    document.body.appendChild(dlg);

    const status = dlg.querySelector(".pay-status");
    // Tap a row: copy, flash "Copied" on that row, and announce it for screen readers.
    const tap = async (btn, text, label) => {
      const ok = await copyText(text);
      status.textContent = ok ? `${label} copied.` : "Couldn't copy. Select and copy it manually.";
      if (!ok) return;
      dlg.querySelectorAll(".pay-tap.copied").forEach((b) => b !== btn && b.classList.remove("copied"));
      btn.classList.remove("copied"); void btn.offsetWidth;          // restart the animation on repeat taps
      btn.classList.add("copied");
      clearTimeout(btn._t); btn._t = setTimeout(() => btn.classList.remove("copied"), 1600);
    };
    dlg.querySelectorAll(".pay-coin").forEach((btn) => btn.addEventListener("click", () => {
      const w = PAYMENT_WALLETS[btn.dataset.i];
      tap(btn, w.address, `${w.ticker} (${w.network}) address`);
    }));
    const amt = dlg.querySelector("[data-copy-amount]");
    amt.addEventListener("click", () => tap(amt, dlg.dataset.amount, "Amount"));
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
    modal.querySelectorAll(".pay-tap.copied").forEach((b) => b.classList.remove("copied"));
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
