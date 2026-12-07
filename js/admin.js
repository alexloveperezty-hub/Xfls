/* Bullcrest Trade — admin dashboard.
   Funding, live positions (close one or all), freezing trading, and plans.
   The page is only a front end: every action calls an admin_* function in
   Supabase, and those functions refuse anyone who isn't in public.admins. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const sb = window.BT && window.BT.sb;

  const usd = (n, sign = false) => (sign && n > 0 ? "+" : n < 0 ? "−" : "") + "$" + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
  const when = (d) => d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
  const day = (d) => d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const errText = (e) => (e && e.message) || "Something went wrong.";
  const px = (n) => { const v = Number(n); return v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 1 : v >= 10 ? 3 : 5 }); };
  const isoDay = (d) => new Date(d).toISOString().slice(0, 10);

  const KIND = { starting: "Starting", credit: "Credit", debit: "Debit", adjustment: "Set balance", withdrawal: "Withdrawal (demo)", topup: "Top-up (by user)" };
  const REASON = { sl: "Stop loss", tp: "Take profit", stop_out: "Stop out", stop_copy: "Copy stopped", manual: "Closed", admin: "Closed by admin" };
  const PLAN = { none: "No plan", trial: "Free trial", bronze: "Bronze", silver: "Silver", gold: "Gold", premium: "Premium", vip: "VIP Trading Ultimate" };

  const S = { me: null, accounts: [], admins: [], networks: {}, funding: [], settings: null, current: null, mode: "credit",
    quotes: {}, open: [] };   // live: server quotes by symbol + every open trade (admins can read all)

  function note(text, kind = "info") {
    const box = $("admNote");
    box.textContent = text;
    box.className = "form-msg " + (kind === "error" ? "error" : "success");
    clearTimeout(note.t);
    note.t = setTimeout(() => { box.textContent = ""; box.className = "form-msg"; }, 6000);
  }
  function say(text, kind = "error") {
    const box = $("umMsg");
    box.textContent = text || "";
    box.className = "form-msg" + (text ? " " + kind : "");
  }
  async function busy(btn, fn) {
    if (btn) btn.disabled = true;
    try { return await fn(); } finally { if (btn) btn.disabled = false; }
  }

  // Effective plan, same rule as the account page: an expired trial counts as no plan.
  function planOf(r) {
    if (r.plan === "trial" && r.trial_ends_at && new Date(r.trial_ends_at) <= new Date()) return "none";
    return r.plan || "none";
  }
  function planText(r) {
    const p = planOf(r);
    if (p === "trial") return `Free trial until ${day(r.trial_ends_at)}`;
    if (p === "none") return r.plan === "trial" ? `No plan (trial ended ${day(r.trial_ends_at)})` : "No plan";
    return PLAN[p] || p;
  }

  // ---------- Live P&L ----------
  function livePnl(t) {
    const q = S.quotes[t.symbol]; if (!q) return null;
    const exit = t.side === "buy" ? q.bid : q.ask;
    return t.margin * t.leverage * ((exit - t.entry) / t.entry) * (t.side === "buy" ? 1 : -1);
  }
  function userOpen(id) { return S.open.filter((t) => t.user_id === id); }
  function userOpenPnl(id) { return userOpen(id).reduce((s, t) => s + (livePnl(t) || 0), 0); }

  async function pollLive() {
    const [q, o] = await Promise.all([
      sb.rpc("market_quotes"),
      sb.from("practice_trades").select("id,user_id,symbol,side,margin,leverage,entry,source,opened_at").eq("status", "open"),
    ]);
    if (q.error || o.error) throw q.error || o.error;
    S.quotes = Object.fromEntries((q.data || []).map((x) => [x.symbol, { bid: Number(x.bid), ask: Number(x.ask) }]));
    S.open = (o.data || []).map((t) => ({ ...t, margin: Number(t.margin), leverage: Number(t.leverage), entry: Number(t.entry) }));
  }
  function startLive() {
    const loop = async () => {
      if (!document.hidden) {
        try { await pollLive(); renderLive(); } catch (e) { console.error(e); }
      }
      setTimeout(loop, 3000);
    };
    loop();
  }
  function renderLive() {
    document.querySelectorAll("[data-livepnl]").forEach((el) => {
      const id = el.dataset.livepnl, n = userOpen(id).length, p = userOpenPnl(id);
      el.textContent = n ? usd(p, true) : "—"; el.className = "mono " + (n ? cls(p) : "muted");
    });
    document.querySelectorAll("[data-livecount]").forEach((el) => {
      const rows = userOpen(el.dataset.livecount);
      el.innerHTML = rows.length ? `${rows.length} <span class="muted">(${usd(rows.reduce((s, t) => s + t.margin, 0))})</span>` : '<span class="muted">0</span>';
    });
    if (S.current) renderUserLive();
  }

  // ---------- Data ----------
  async function load() {
    const [a, f, s, ad, nw] = await Promise.all([
      sb.rpc("admin_list_accounts"),
      sb.rpc("admin_funding_history", { p_user: null, p_limit: 50 }),
      sb.from("practice_settings").select("*").maybeSingle(),
      sb.rpc("admin_list_admins"),
      sb.from("withdrawal_networks").select("id,name"),
    ]);
    const err = a.error || f.error || s.error || ad.error || nw.error;
    if (err) throw err;
    S.accounts = (a.data || []).map((r) => ({ ...r, funded: Number(r.funded), withdrawn: Number(r.withdrawn), net: Number(r.net), open_margin: Number(r.open_margin),
      balance: Number(r.funded) - Number(r.withdrawn) + Number(r.net) }));
    S.admins = ad.data || [];
    S.networks = Object.fromEntries((nw.data || []).map((n) => [n.id, n.name]));
    S.funding = f.data || [];
    S.settings = s.data || { starting_funding: 0 };
  }
  async function reload() {
    try {
      await Promise.all([load(), pollLive()]);
      render();
      if (S.current) { S.current = S.accounts.find((x) => x.user_id === S.current.user_id) || null; if (S.current) renderUser(true); }
    } catch (e) { console.error(e); note("Couldn't load data. " + errText(e), "error"); }
  }

  // ---------- Page ----------
  function render() {
    const tot = S.accounts.reduce((o, r) => ({ funded: o.funded + r.funded, balance: o.balance + r.balance }), { funded: 0, balance: 0 });
    $("mAccounts").textContent = S.accounts.length;
    $("mFunded").textContent = usd(tot.funded);
    $("mBalance").textContent = usd(tot.balance);
    $("mStart").textContent = usd(S.settings.starting_funding);
    if (document.activeElement !== $("startAmt")) $("startAmt").value = Number(S.settings.starting_funding);
    renderAccounts(); renderFunding(); renderAdmins(); renderLive();
  }

  function badges(r) {
    const p = planOf(r);
    return (r.frozen ? '<span class="adm-tag warn">Frozen</span>' : "")
      + (r.is_admin ? '<span class="adm-tag">Admin</span>' : "")
      + `<span class="adm-tag plain">${PLAN[p] || esc(p)}</span>`;
  }

  function renderAccounts() {
    const q = $("accSearch").value.trim().toLowerCase();
    const list = S.accounts.filter((r) => !q || (r.email || "").toLowerCase().includes(q) || (r.display_name || "").toLowerCase().includes(q));
    $("accCount").textContent = list.length;
    $("accBody").innerHTML = list.length ? list.map((r) => `
      <tr>
        <td><strong>${esc(r.display_name || r.email)}</strong>${r.frozen ? ' <span class="adm-tag warn">Frozen</span>' : ""}${r.is_admin ? ' <span class="adm-tag">Admin</span>' : ""}
          <span class="tr-src mono">${esc(r.display_name ? r.email : "")}</span><span class="tr-src">Joined ${day(r.signed_up)}</span></td>
        <td class="small">${esc(planText(r))}${r.is_admin ? "" : `<span class="tr-src">Manager: ${esc(r.manager_name || "none")}</span>`}</td>
        <td class="mono"><strong>${usd(r.balance)}</strong></td>
        <td class="mono" data-livecount="${r.user_id}"></td>
        <td class="mono" data-livepnl="${r.user_id}"></td>
        <td>${r.opened ? when(r.last_activity) : '<span class="muted">Never opened</span>'}</td>
        <td><button type="button" class="btn btn-ghost tr-close" data-manage="${r.user_id}">Manage</button></td>
      </tr>`).join("") : `<tr><td colspan="7" class="tr-empty muted">No accounts found.</td></tr>`;
    renderLive();
  }

  const fundRow = (f, withUser) => `
    <tr>
      <td>${when(f.created_at)}</td>
      ${withUser ? `<td class="mono">${esc(f.email || "—")}</td>` : ""}
      <td>${KIND[f.kind] || esc(f.kind)}</td>
      <td class="mono ${cls(Number(f.amount))}">${usd(Number(f.amount), true)}</td>
      <td>${esc(f.note || "")}</td>
      <td class="mono small">${f.kind === "starting" ? '<span class="muted">Automatic</span>' : esc(f.created_by_email || "—")}</td>
    </tr>`;

  function renderFunding() {
    $("fundBody").innerHTML = S.funding.length ? S.funding.map((f) => fundRow(f, true)).join("")
      : `<tr><td colspan="6" class="tr-empty muted">No funding yet.</td></tr>`;
  }

  function renderAdmins() {
    $("admAdmins").innerHTML = S.admins.map((a) => `
      <li><span><strong>${esc(a.name)}</strong>${a.user_id === S.me.id ? ' <span class="muted small">(you)</span>' : ""}<span class="tr-src mono">${esc(a.email)} · ${a.is_manager ? `Account manager · ${a.managed} user${a.managed === 1 ? "" : "s"}` : "General admin"}</span></span>
        <span class="adm-admin-actions">
          <button type="button" class="btn btn-ghost tr-close" data-manager="${a.user_id}" data-on="${a.is_manager ? "0" : "1"}">${a.is_manager ? "Make general admin" : "Make account manager"}</button>
          ${a.user_id === S.me.id ? "" : `<button type="button" class="btn btn-ghost tr-close" data-unadmin="${esc(a.email)}">Remove</button>`}
        </span></li>`).join("");
    const me = S.admins.find((a) => a.user_id === S.me.id);
    $("meForm").hidden = !(me && me.is_manager);
    if (me && !$("meForm").contains(document.activeElement)) { $("meName").value = me.display_name || ""; $("meContact").value = me.contact || ""; }
  }

  // ---------- One account ----------
  function openUser(id) {
    S.current = S.accounts.find((x) => x.user_id === id);
    if (!S.current) return;
    setMode("credit"); $("fundAmt").value = ""; $("fundNote").value = ""; say("");
    showTab("umFunds");
    renderUser(false);
    $("userModal").showModal();
  }

  function renderUser(refresh) {
    const r = S.current;
    $("umTitle").textContent = r.display_name || r.email;
    $("umEmail").textContent = r.email;
    $("umBadges").innerHTML = badges(r);
    $("umFundLine").textContent = `Funded ${usd(r.funded)} · withdrawn ${usd(r.withdrawn)} (demo) · closed-trade P&L ${usd(r.net, true)} · manager: ${r.manager_name || "none"}`;
    if (!refresh || !$("mgrForm").contains(document.activeElement)) {
      $("mgrSel").innerHTML = `<option value="">No manager</option>` + S.admins.filter((a) => a.is_manager).map((a) => `<option value="${a.user_id}">${esc(a.name)} (${esc(a.email)})</option>`).join("");
      $("mgrSel").value = r.manager_id || "";
    }
    renderUserLive();

    // Plan form
    $("planNow").textContent = "Current: " + planText(r);
    if (!refresh || !$("planForm").contains(document.activeElement)) {
      const p = planOf(r);
      $("planSel").value = p;
      const end = p === "trial" ? r.trial_ends_at : null;
      $("planUntil").value = end && new Date(end) > new Date() ? isoDay(end) : "";
      planFields();
    }
    // Freeze form
    $("freezeNow").innerHTML = r.frozen
      ? `<strong class="down">Frozen.</strong> This user can't open new trades.${r.frozen_reason ? ` Reason: “${esc(r.frozen_reason)}”` : ""}`
      : "Active. This user can trade normally.";
    $("freezeReasonField").hidden = r.frozen;
    $("freezeGo").textContent = r.frozen ? "Unfreeze trading" : "Freeze trading";

    if (!refresh) loadUserHistory(r);
  }

  function renderUserLive() {
    const r = S.current; if (!r) return;
    const rows = userOpen(r.user_id), pnl = userOpenPnl(r.user_id), used = rows.reduce((s, t) => s + t.margin, 0);
    $("umBalance").textContent = usd(r.balance);
    const op = $("umOpenPnl"); op.textContent = usd(pnl, true); op.className = "mono " + cls(pnl);
    $("umEquity").textContent = usd(r.balance + pnl);
    $("umUsed").textContent = usd(used);
    $("umPosCount").textContent = rows.length ? `(${rows.length})` : "";
    $("closeAll").disabled = !rows.length;
    const body = $("umOpen");
    const ids = rows.map((t) => t.id).join(",");
    if (body.dataset.ids !== ids) {          // rebuild only when the set of trades changes
      body.dataset.ids = ids;
      body.innerHTML = rows.length ? rows.map((t) => `
        <tr data-id="${t.id}">
          <td>${when(t.opened_at)}</td>
          <td><strong>${esc(t.symbol)}</strong><span class="tr-src">${t.source === "manual" ? "Own trade" : "Copy: " + esc(t.source)}</span></td>
          <td><span class="tr-side ${t.side === "buy" ? "buy" : "sell"}">${t.side === "buy" ? "BUY" : "SELL"}</span></td>
          <td class="mono">${usd(t.margin)}<span class="tr-src">${t.leverage}:1</span></td>
          <td class="mono">${px(t.entry)}</td>
          <td class="mono" data-now></td>
          <td class="mono" data-pnl></td>
          <td><button type="button" class="btn btn-ghost tr-close" data-close="${t.id}">Close</button></td>
        </tr>`).join("") : `<tr><td colspan="8" class="tr-empty muted">No open positions.</td></tr>`;
    }
    rows.forEach((t) => {
      const tr = body.querySelector(`tr[data-id="${t.id}"]`); if (!tr) return;
      const q = S.quotes[t.symbol], p = livePnl(t);
      tr.querySelector("[data-now]").textContent = q ? px(t.side === "buy" ? q.bid : q.ask) : "—";
      const c = tr.querySelector("[data-pnl]"); c.textContent = p == null ? "—" : usd(p, true); c.className = "mono " + cls(p);
    });
  }

  async function loadUserHistory(r) {
    $("umFunding").innerHTML = $("umTrades").innerHTML = $("umWithdrawals").innerHTML = `<tr><td colspan="6" class="tr-empty muted">Loading…</td></tr>`;
    const [f, t, w] = await Promise.all([
      sb.rpc("admin_funding_history", { p_user: r.user_id, p_limit: 100 }),
      sb.from("practice_trades").select("symbol,side,margin,pnl,close_reason,closed_at").eq("user_id", r.user_id).eq("status", "closed").order("closed_at", { ascending: false }).limit(50),
      sb.from("practice_withdrawals").select("*").eq("user_id", r.user_id).order("created_at", { ascending: false }).limit(50),
    ]);
    if (!S.current || S.current.user_id !== r.user_id) return;
    $("umWithdrawals").innerHTML = w.error ? `<tr><td colspan="5" class="tr-empty muted">Couldn't load.</td></tr>`
      : (w.data || []).length ? w.data.map((x) => `
        <tr><td>${when(x.created_at)}</td><td>${esc(S.networks[x.network] || x.network)}</td>
        <td class="mono small" title="${esc(x.address)}">${esc(x.address.length > 18 ? x.address.slice(0, 10) + "…" + x.address.slice(-6) : x.address)}</td>
        <td class="mono">${usd(Number(x.amount))}</td><td class="mono small">${esc(x.reference)}</td></tr>`).join("")
      : `<tr><td colspan="5" class="tr-empty muted">No demo withdrawals.</td></tr>`;
    $("umFunding").innerHTML = f.error ? `<tr><td colspan="5" class="tr-empty muted">Couldn't load.</td></tr>`
      : (f.data || []).length ? f.data.map((x) => fundRow(x, false)).join("") : `<tr><td colspan="5" class="tr-empty muted">No funding yet.</td></tr>`;
    $("umTrades").innerHTML = t.error ? `<tr><td colspan="6" class="tr-empty muted">Couldn't load.</td></tr>`
      : (t.data || []).length ? t.data.map((x) => `
        <tr><td>${when(x.closed_at)}</td><td>${esc(x.symbol)}</td><td><span class="tr-side ${x.side === "buy" ? "buy" : "sell"}">${x.side === "buy" ? "BUY" : "SELL"}</span></td>
        <td class="mono">${usd(Number(x.margin))}</td><td>${REASON[x.close_reason] || esc(x.close_reason || "")}</td>
        <td class="mono ${cls(Number(x.pnl))}">${usd(Number(x.pnl), true)}</td></tr>`).join("")
      : `<tr><td colspan="6" class="tr-empty muted">No closed trades yet.</td></tr>`;
  }

  function showTab(id) {
    document.querySelectorAll("#umTabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
    document.querySelectorAll(".adm-pane").forEach((p) => (p.hidden = p.id !== id));
  }
  function setMode(m) {
    S.mode = m;
    $("fundMode").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
    $("fundAmtLabel").textContent = { credit: "Amount to add (USD)", debit: "Amount to take away (USD)", set: "New balance (USD)" }[m];
    $("fundGo").textContent = { credit: "Credit account", debit: "Debit account", set: "Set balance" }[m];
  }
  function planFields() {
    const p = $("planSel").value;
    $("untilField").hidden = p !== "trial";
    $("untilLabel").textContent = "Trial ends on";
    $("planHint").textContent =
      p === "trial" ? "Leave the date empty for 7 days from today."
      : p === "none" ? "Removes the user's plan straight away."
      : "Account plans don't expire. No payment is taken.";
  }

  // ---------- Events ----------
  function wire() {
    $("admRefresh").addEventListener("click", (e) => busy(e.currentTarget, reload));
    $("accSearch").addEventListener("input", renderAccounts);
    $("accBody").addEventListener("click", (e) => { const b = e.target.closest("[data-manage]"); if (b) openUser(b.dataset.manage); });
    $("umClose").addEventListener("click", () => $("userModal").close());
    $("userModal").addEventListener("close", () => { S.current = null; $("umOpen").dataset.ids = ""; });
    $("umTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) { showTab(b.dataset.tab); say(""); } });
    $("fundMode").addEventListener("click", (e) => { const b = e.target.closest("[data-mode]"); if (b) { setMode(b.dataset.mode); say(""); } });
    $("planSel").addEventListener("change", planFields);

    // Funds
    $("fundForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = S.current; if (!r) return;
      const amt = parseFloat($("fundAmt").value), memo = $("fundNote").value.trim() || null;
      if (S.mode === "set" ? !(amt >= 0) : !(amt > 0)) return say("Enter a valid amount.");
      if (S.mode === "debit" && amt > r.balance && !confirm(`This takes ${usd(amt)} from an account with a balance of ${usd(r.balance)}, leaving it negative. Continue?`)) return;
      busy($("fundGo"), async () => {
        const { data, error } = S.mode === "set"
          ? await sb.rpc("admin_set_balance", { p_user: r.user_id, p_balance: amt, p_note: memo })
          : await sb.rpc("admin_fund", { p_user: r.user_id, p_amount: S.mode === "debit" ? -amt : amt, p_note: memo });
        if (error) return say(errText(error));
        say(S.mode === "set" ? (Number(data) === 0 ? "Balance was already that amount." : `Balance set to ${usd(amt)} (${usd(Number(data), true)}).`)
          : `${S.mode === "credit" ? "Credited" : "Debited"} ${usd(amt)}.`, "success");
        $("fundAmt").value = ""; $("fundNote").value = "";
        await reload(); if (S.current) loadUserHistory(S.current);
      });
    });

    // Positions
    $("umOpen").addEventListener("click", (e) => {
      const b = e.target.closest("[data-close]"); if (!b) return;
      busy(b, async () => {
        const { data, error } = await sb.rpc("admin_close_trade", { p_id: Number(b.dataset.close) });
        if (error) return say(errText(error));
        say(data && data.id != null ? `Closed ${data.symbol} ${data.side.toUpperCase()} at ${usd(Number(data.pnl), true)}.` : "That trade was already closed.", "success");
        await reload(); if (S.current) loadUserHistory(S.current);
      });
    });
    $("closeAll").addEventListener("click", (e) => {
      const r = S.current; if (!r) return;
      const n = userOpen(r.user_id).length;
      if (!n || !confirm(`Close all ${n} open positions for ${r.email} at current prices?`)) return;
      busy(e.currentTarget, async () => {
        const { data, error } = await sb.rpc("admin_close_all", { p_user: r.user_id });
        if (error) return say(errText(error));
        say(`Closed ${data} position${data === 1 ? "" : "s"}.`, "success");
        await reload(); if (S.current) loadUserHistory(S.current);
      });
    });

    // Plan
    $("planForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = S.current; if (!r) return;
      const plan = $("planSel").value;
      const d = $("planUntil").value;
      // End of the chosen day, so "today" isn't already in the past
      const until = plan === "trial" && d ? new Date(d + "T23:59:59").toISOString() : null;
      if (until && new Date(until) <= new Date()) return say("The end date must be in the future.");
      if (plan === "none" && !confirm(`Remove ${r.email}'s plan?`)) return;
      busy($("planGo"), async () => {
        const { error } = await sb.rpc("admin_set_plan", { p_user: r.user_id, p_plan: plan, p_period: null, p_until: until });
        if (error) return say(errText(error));
        await reload();
        say(`Plan saved: ${S.current ? planText(S.current) : PLAN[plan]}.`, "success");
      });
    });

    // General admin <-> account manager
    $("admAdmins").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-manager]"); if (!b) return;
      const on = b.dataset.on === "1", a = S.admins.find((x) => x.user_id === b.dataset.manager);
      const msg = on ? `Make ${a ? a.name : "this admin"} an account manager? They'll pick up any users without a manager, and new sign-ups can be assigned to them.`
        : `Make ${a ? a.name : "this admin"} a general admin? Their users move to the other account managers (or have no manager if there are none). They keep full admin access.`;
      if (!confirm(msg)) return;
      busy(b, async () => {
        const { data, error } = await sb.rpc("admin_set_is_manager", { p_user: b.dataset.manager, p_on: on });
        if (error) return note(errText(error));
        await reload();
        note(on ? `Now an account manager${data ? `, with ${data} user${data === 1 ? "" : "s"} picked up` : ""}.` : `Now a general admin${data ? `; ${data} user${data === 1 ? "" : "s"} reassigned` : ""}.`);
      });
    });

    // Account manager
    $("mgrForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = S.current; if (!r) return;
      busy($("mgrGo"), async () => {
        const { error } = await sb.rpc("admin_assign_manager", { p_user: r.user_id, p_manager: $("mgrSel").value || null });
        if (error) return say(errText(error));
        await reload();
        say(S.current && S.current.manager_name ? `Account manager set to ${S.current.manager_name}.` : "Account manager removed.", "success");
      });
    });
    $("meForm").addEventListener("submit", (e) => {
      e.preventDefault();
      busy(e.submitter || e.target.querySelector("button"), async () => {
        const { error } = await sb.rpc("admin_set_manager_profile", { p_name: $("meName").value, p_contact: $("meContact").value });
        if (error) return note(errText(error), "error");
        note("Manager profile saved. Your users will see it on their account and trade pages.");
        await reload();
      });
    });

    // Freeze
    $("freezeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = S.current; if (!r) return;
      const on = !r.frozen, reason = $("freezeReason").value.trim() || null;
      if (on && !confirm(`Freeze trading for ${r.email}? Their open positions stay open unless you close them.`)) return;
      busy($("freezeGo"), async () => {
        const { error } = await sb.rpc("admin_set_frozen", { p_user: r.user_id, p_frozen: on, p_reason: reason });
        if (error) return say(errText(error));
        $("freezeReason").value = "";
        say(on ? "Trading frozen. The user can't open new trades." : "Trading unfrozen.", "success");
        await reload();
      });
    });

    // Settings
    $("startForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("startAmt").value);
      if (!(amt >= 0)) return note("Enter a starting amount of 0 or more.", "error");
      busy(e.submitter || e.target.querySelector("button"), async () => {
        const { error } = await sb.rpc("admin_set_starting_funding", { p_amount: amt });
        if (error) return note(errText(error), "error");
        note(`New practice accounts will start with ${usd(amt)}.`);
        await reload();
      });
    });
    $("allForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("allAmt").value), memo = $("allNote").value.trim() || null;
      if (!(amt > 0)) return note("Enter an amount above 0.", "error");
      if (!confirm(`Credit ${usd(amt)} to all ${S.accounts.length} accounts?`)) return;
      busy(e.submitter || e.target.querySelector("button"), async () => {
        const { data, error } = await sb.rpc("admin_fund_all", { p_amount: amt, p_note: memo });
        if (error) return note(errText(error), "error");
        note(`Credited ${usd(amt)} to ${data} accounts.`);
        e.target.reset();
        await reload();
      });
    });

    // Admins
    $("adminForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = $("adminEmail").value.trim();
      if (!email) return;
      busy(e.submitter || e.target.querySelector("button"), async () => {
        const { error } = await sb.rpc("admin_set_admin", { p_email: email, p_on: true });
        if (error) return note(errText(error), "error");
        note(`${email} is now an admin.`);
        e.target.reset();
        await reload();
      });
    });
    $("admAdmins").addEventListener("click", (e) => {
      const b = e.target.closest("[data-unadmin]");
      if (!b || !confirm(`Remove admin access from ${b.dataset.unadmin}?`)) return;
      busy(b, async () => {
        const { error } = await sb.rpc("admin_set_admin", { p_email: b.dataset.unadmin, p_on: false });
        if (error) return note(errText(error), "error");
        note(`${b.dataset.unadmin} is no longer an admin.`);
        await reload();
      });
    });
  }

  // ---------- Boot ----------
  async function start() {
    if (!sb) { $("admLoading").textContent = "Supabase isn't connected yet."; return; }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.replace("login.html?next=admin.html"); return; }
    S.me = session.user;
    const { data: ok, error } = await sb.rpc("is_admin");
    $("admLoading").hidden = true;
    if (error || ok !== true) { $("admDenied").hidden = false; return; }
    try { await load(); }
    catch (e) { console.error(e); $("admLoading").hidden = false; $("admLoading").textContent = "Couldn't load the dashboard. " + errText(e); return; }
    $("admBody").hidden = false;
    wire(); render(); startLive();
    setInterval(() => { if (!document.hidden && !$("userModal").open) reload(); }, 30000);   // balances, new sign-ups
  }
  start();
})();
