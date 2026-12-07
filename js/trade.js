/* Bullcrest Trade — practice (demo) trading and copy trading.
   Virtual money only: admins fund each account (see admin.html).
   Balance = funding from the practice_funding ledger + P&L of closed trades.
   Prices come from the server (market_quotes(), moved every 2 s by pg_cron);
   js/market-engine.js only supplies the instrument list and formatting here.
   Trades are opened and closed by practice_open / practice_close, which price
   them on the server. Stop loss, take profit and stop out also run on the server.

   Copy traders are fictional strategies. Their trades are generated at random
   with no built-in edge, so copied results go up and down like real trading.
   They only place trades while this page is open. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const sb = window.BT && window.BT.sb;
  const M = window.BTMarket;

  // ---------- Settings ----------
  // Display only: the server's market_categories table sets the real leverage and spread.
  const LEV = { forex: 30, metals: 20, indices: 20, energy: 10, crypto: 2 };          // retail-style caps
  const SPREAD = { forex: 0.00008, metals: 0.0002, indices: 0.0002, energy: 0.0004, crypto: 0.0008 };
  const STOP_OUT = 0.5;            // close everything when equity falls to 50% of margin in use
  const TRADERS = [
    { id: "atlas",     name: "Atlas FX",          style: "Intraday trades on forex majors",          cats: ["forex"],                     risk: 3, every: [45, 110], marginPct: 0.08, hold: [90, 400] },
    { id: "northwind", name: "Northwind Swing",   style: "Longer holds on gold, silver and indices", cats: ["metals", "indices"],         risk: 4, every: [80, 180], marginPct: 0.10, hold: [240, 900] },
    { id: "kestrel",   name: "Kestrel Crypto",    style: "Momentum trades on major coins",           cats: ["crypto"],                    risk: 6, every: [40, 100], marginPct: 0.15, hold: [90, 500] },
    { id: "meridian",  name: "Meridian Macro",    style: "Diversified, few trades, small size",      cats: ["forex", "metals", "energy"], risk: 2, every: [120, 260], marginPct: 0.05, hold: [300, 1200] },
    { id: "tidewater", name: "Tidewater Energy",  style: "Crude oil and natural gas",                cats: ["energy"],                    risk: 5, every: [70, 160], marginPct: 0.10, hold: [150, 600] },
    { id: "orchid",    name: "Orchid Scalper",    style: "Quick in-and-out on forex and indices",    cats: ["forex", "indices"],          risk: 5, every: [25, 60],  marginPct: 0.06, hold: [40, 160] },
  ];
  const TRADER = Object.fromEntries(TRADERS.map((t) => [t.id, t]));

  // ---------- Helpers ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const usd = (n, sign = false) => (sign && n > 0 ? "+" : n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const time = (d) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const fmtP = (sym, v) => (M.BY[sym] ? M.fmt(M.BY[sym], v) : String(v));
  const half = (i) => SPREAD[i.cat] / 2;
  const ask = (i) => (i.ask != null ? i.ask : i.price * (1 + half(i)));
  const bid = (i) => (i.bid != null ? i.bid : i.price * (1 - half(i)));
  const exitPrice = (t) => { const i = M.BY[t.symbol]; return t.side === "buy" ? bid(i) : ask(i); };
  const pnlAt = (t, px) => t.margin * t.leverage * ((px - t.entry) / t.entry) * (t.side === "buy" ? 1 : -1);

  // Stable pseudo-random numbers from a string (for each trader's simulated stats)
  function seeded(str) {
    let h = 2166136261;
    for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  }
  TRADERS.forEach((t) => {
    const r = seeded(t.id);
    t.ret = +((r() * 30 - 7) * (t.risk / 4)).toFixed(1);   // simulated 90-day return, can be negative
    t.win = Math.round(44 + r() * 17);
    t.dd = +(3 + r() * 6 * t.risk).toFixed(1);
    t.trades = Math.round(40 + r() * 260);
    t.copiers = Math.round(20 + r() * 900);
  });

  // ---------- State ----------
  const S = { user: null, trades: [], follows: new Map(), sym: "EURUSD", side: "buy", filter: "all", busy: new Set(), nextCopy: {}, closeAt: {},
    stats: { count: 0, wins: 0, net: 0, funded: 0 },   // closed-trade totals + admin funding, from the database
    leader: false,
    withdrawals: [], networks: [], manager: null };                        // only one open tab runs the trading engine
  // Only trades on instruments we still know about (guards against renamed/removed symbols)
  const open = () => S.trades.filter((t) => t.status === "open" && M.BY[t.symbol]);
  const closed = () => S.trades.filter((t) => t.status === "closed");

  function totals() {
    const balance = S.stats.funded + S.stats.net;
    let openPnl = 0, used = 0;
    open().forEach((t) => { openPnl += pnlAt(t, exitPrice(t)); used += Number(t.margin); });
    const equity = balance + openPnl;
    return { balance, openPnl, equity, used, free: equity - used };
  }

  // Messages stack (newest on top, max 4) so two events in one refresh are both seen.
  function note(text, kind = "info") {
    const box = $("trNotes");
    const p = document.createElement("p");
    p.className = "form-msg " + (kind === "error" ? "error" : "success");
    p.textContent = text;
    box.prepend(p);
    while (box.children.length > 4) box.lastElementChild.remove();
    setTimeout(() => p.remove(), 7000);
  }

  // ---------- Database ----------
  // All open trades + the latest 200 closed ones for the history table.
  // The balance comes from practice_stats(), which totals every closed trade.
  async function load() {
    await sb.from("practice_accounts").upsert({ user_id: S.user.id }, { onConflict: "user_id", ignoreDuplicates: true });
    const [r1, r2, r3, r4, r5, r6] = await Promise.all([
      sb.from("practice_trades").select("*").eq("status", "open").order("opened_at", { ascending: false }),
      sb.from("practice_trades").select("*").eq("status", "closed").order("closed_at", { ascending: false }).limit(200),
      sb.from("practice_follows").select("*"),
      sb.rpc("practice_stats"),
      sb.from("practice_accounts").select("frozen,frozen_reason").maybeSingle(),
      sb.from("practice_withdrawals").select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    const err = r1.error || r2.error || r3.error || r4.error || r5.error || r6.error;
    if (err) throw err;
    const wasOpen = new Set(open().map((t) => t.id));
    S.trades = [...(r1.data || []), ...(r2.data || [])].map(normalize);
    if (S.loaded) {
      const label = { sl: "Stop loss hit", tp: "Take profit hit", stop_out: "Stop out", admin: "Closed by an admin" };
      const done = S.trades.filter((t) => t.status === "closed" && wasOpen.has(t.id) && label[t.close_reason]);
      if (done.some((t) => t.close_reason === "stop_out")) note("Stop out: equity fell to half the margin in use, so all positions were closed.", "error");
      else done.forEach((t) => note(`${label[t.close_reason]}: ${M.BY[t.symbol] ? M.BY[t.symbol].name : t.symbol} ${t.side.toUpperCase()} ${usd(t.pnl, true)}`, t.pnl < 0 ? "error" : "info"));
    }
    S.follows = new Map((r3.data || []).map((f) => [f.trader_id, Number(f.allocation)]));
    const st = (Array.isArray(r4.data) ? r4.data[0] : r4.data) || {};
    const funded = Number(st.funded || 0);
    if (S.loaded && Math.abs(funded - S.stats.funded) >= 0.005) fundingNotice(funded - S.stats.funded);
    S.stats = { count: Number(st.closed_count || 0), wins: Number(st.wins || 0), net: Number(st.net || 0), funded };
    S.frozen = !!(r5.data && r5.data.frozen);
    S.frozenReason = (r5.data && r5.data.frozen_reason) || "";
    S.withdrawals = r6.data || [];
    S.loaded = true;
  }

  // Say what kind of change it was, from the newest ledger entry.
  async function fundingNotice(d) {
    const { data } = await sb.from("practice_funding").select("kind").order("id", { ascending: false }).limit(1).maybeSingle();
    const kind = data && data.kind;
    if (kind === "withdrawal") note(`Demo withdrawal of ${usd(-d)} recorded.`);
    else if (kind === "topup") note(`Wallet funded: ${usd(d)} added.`);
    else if (d > 0) note(`Your account was credited ${usd(d)}.`);
    else note(`Your account manager adjusted your balance by ${usd(d, true)}.`, "error");
  }
  const mgrLabel = () => (S.manager ? `${S.manager.name}${S.manager.contact ? ` (${S.manager.contact})` : ""}` : "an admin");

  // Server prices. Every quote poll is one "tick" for the page.
  async function pollQuotes() {
    const { data, error } = await sb.rpc("market_quotes");
    if (error) throw error;
    (data || []).forEach((q) => {
      const i = M.BY[q.symbol]; if (!i) return;
      const prev = i.price, px = Number(q.price);
      i.price = px; i.bid = Number(q.bid); i.ask = Number(q.ask); i.open = Number(q.open_24h); i.live = q.live;
      i.dir = px >= prev ? 1 : -1;
      i.hist.push(px); if (i.hist.length > 60) i.hist.shift();
      i.stale = Date.now() - new Date(q.updated_at).getTime() > 30000;
    });
    const stale = M.INST.every((i) => i.stale);
    if (stale && !S.staleNoted) note("Prices are paused on the server, so trading is unavailable right now.", "error");
    S.staleNoted = stale;
  }
  function startQuotes() {
    const loop = async () => {
      if (!document.hidden) { try { await pollQuotes(); tick(); } catch (e) { console.error(e); } }
      setTimeout(loop, 1500);
    };
    setTimeout(loop, 1500);
  }

  // Re-read everything (used when another tab changed the account).
  let resyncTimer;
  function resync() {
    clearTimeout(resyncTimer);
    resyncTimer = setTimeout(async () => {
      try { await load(); renderAll(); } catch (e) { console.error(e); }
    }, 250);
  }

  // ---------- Multiple tabs and devices ----------
  // Only one place per user runs the engine (SL/TP, stop out, copy trading):
  //  1. within a browser, the tab holding a Web Lock is the candidate;
  //  2. across devices, the candidate must also hold a lease in the database,
  //     renewed every 6 s. Another device takes over after 20 s of silence.
  // Everyone else only displays, and re-syncs to pick up changes.
  const ENGINE_ID = (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
  const LEASE_FRESH = 15000;     // act as leader only if the lease was confirmed this recently
  let channel = null, localLead = false, leaseOkAt = 0;
  const isLeader = () => localLead && Date.now() - leaseOkAt < LEASE_FRESH;

  function setLeader(on) {
    const was = S.leader;
    S.leader = on;
    if (on && !was) { S.nextCopy = {}; resync(); }
    if (on !== was) renderEngineState();
  }
  async function heartbeat() {
    if (!localLead) return setLeader(false);
    const { data, error } = await sb.rpc("claim_practice_engine", { p_engine: ENGINE_ID });
    if (!error && data === true) leaseOkAt = Date.now();
    setLeader(isLeader());
  }
  function setupTabs() {
    try { channel = new BroadcastChannel("bt-practice-" + S.user.id); channel.onmessage = () => resync(); } catch (_) {}
    const gotLock = () => { localLead = true; heartbeat(); };
    if (navigator.locks && navigator.locks.request) {
      navigator.locks.request("bt-practice-engine-" + S.user.id, () => { gotLock(); return new Promise(() => {}); });
    } else gotLock();                                   // very old browser: rely on the database lease alone
    setInterval(heartbeat, 6000);
    setInterval(() => { if (!document.hidden) resync(); }, 5000);    // funding, server-side closes, other devices
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { heartbeat(); resync(); } });
    addEventListener("pagehide", () => { if (S.leader) sb.rpc("release_practice_engine", { p_engine: ENGINE_ID }); });
  }
  function renderEngineState() {
    let el = $("engineState");
    if (!el) {
      el = document.createElement("p");
      el.id = "engineState"; el.className = "small tr-engine";
      $("trTraders").before(el);
    }
    el.textContent = S.leader
      ? "Copy trading is running in this window. Stop losses, take profits and stop out run on our server, even when this page is closed."
      : "Copy trading is running in another window or device signed in to this account. This window updates every few seconds.";
  }
  const broadcast = () => { try { channel && channel.postMessage("changed"); } catch (_) {} };
  const normalize = (t) => ({ ...t, margin: Number(t.margin), leverage: Number(t.leverage), entry: Number(t.entry),
    sl: t.sl == null ? null : Number(t.sl), tp: t.tp == null ? null : Number(t.tp), pnl: t.pnl == null ? null : Number(t.pnl) });

  async function openTrade({ symbol, side, margin, sl = null, tp = null, source = "manual" }) {
    const i = M.BY[symbol];
    const t = totals();
    if (!(margin > 0)) return { error: "Enter an amount." };
    if (margin > t.free) return { error: `Not enough free margin. Available: ${usd(Math.max(0, t.free))}.` };
    const { data, error } = await sb.rpc("practice_open", { p_symbol: symbol, p_side: side, p_margin: +margin.toFixed(2), p_sl: sl, p_tp: tp, p_source: source });
    if (error) return { error: error.message || "Couldn't place the trade. Try again." };
    const trade = normalize(data);
    S.trades.unshift(trade);
    renderAll(); broadcast();
    return { trade };
  }

  async function closeTrade(t, reason = "manual") {
    if (t.status !== "open" || S.busy.has(t.id)) return;
    S.busy.add(t.id);
    // The server prices the close. It returns null if the trade was already closed (SL/TP, another tab).
    const { data, error } = await sb.rpc("practice_close", { p_id: t.id, p_reason: reason });
    S.busy.delete(t.id);
    if (error) { note(error.message || "Couldn't close the trade. Try again.", "error"); return; }
    if (!data || data.id == null) { resync(); return; }
    const c = normalize(data), pnl = c.pnl;
    Object.assign(t, c);
    delete S.closeAt[t.id];
    S.stats.count++; S.stats.net += pnl; if (pnl > 0) S.stats.wins++;
    renderAll(); broadcast();
    const label = { sl: "Stop loss hit", tp: "Take profit hit", stop_out: "Stop out", stop_copy: "Copy stopped", manual: "Closed" }[reason] || "Closed";
    note(`${label}: ${M.BY[t.symbol].name} ${t.side.toUpperCase()} ${usd(pnl, true)}`, pnl < 0 ? "error" : "info");
  }

  // ---------- Engine (runs every tick) ----------
  function tick() {
    // If prices say the server has probably just closed something, re-read sooner.
    const tt = totals();
    const crossed = open().some((t) => { const px = exitPrice(t), buy = t.side === "buy";
      return (t.sl != null && (buy ? px <= t.sl : px >= t.sl)) || (t.tp != null && (buy ? px >= t.tp : px <= t.tp)); });
    if (crossed || (tt.used > 0 && tt.equity <= tt.used * STOP_OUT)) resync();
    if (S.leader && !isLeader()) setLeader(false);     // lease went stale (e.g. tab was asleep)
    if (!S.leader) { renderLive(); return; }
    // Copy-trader exits (SL, TP and stop out are handled by the server)
    open().forEach((t) => { if (S.closeAt[t.id] && Date.now() >= S.closeAt[t.id]) closeTrade(t, "manual"); });
    copyEngine();
    renderLive();
  }

  function copyEngine() {
    if (S.frozen) return;                      // the server would refuse every copied trade
    const now = Date.now();
    S.follows.forEach((alloc, id) => {
      const tr = TRADER[id]; if (!tr) return;
      // give re-loaded copy trades an exit time
      open().filter((t) => t.source === id && !S.closeAt[t.id]).forEach((t) => (S.closeAt[t.id] = now + rand(...tr.hold) * 1000));
      if (!S.nextCopy[id]) { S.nextCopy[id] = now + rand(5, 15) * 1000; return; }
      if (now < S.nextCopy[id]) return;
      S.nextCopy[id] = now + rand(...tr.every) * 1000;
      if (open().filter((t) => t.source === id).length >= 3) return;

      const cat = pick(tr.cats);
      const i = pick(M.INST.filter((x) => x.cat === cat));
      const side = Math.random() < 0.5 ? "buy" : "sell";                 // no edge: 50/50
      const margin = Math.min(alloc * tr.marginPct, totals().free * 0.9);
      if (margin < 1) return;
      const slPct = rand(...M.CAT[cat].sl) / 100;
      const tpPct = slPct * rand(1.2, 2.2);
      const px = side === "buy" ? ask(i) : bid(i);
      const s = side === "buy" ? 1 : -1;
      openTrade({ symbol: i.sym, side, margin, sl: px * (1 - s * slPct), tp: px * (1 + s * tpPct), source: id }).then((r) => {
        if (r.trade) {
          S.closeAt[r.trade.id] = Date.now() + rand(...tr.hold) * 1000;
          note(`${tr.name} opened ${side.toUpperCase()} ${i.name}. Copied with ${usd(r.trade.margin)} margin.`);
        }
      });
    });
  }

  // ---------- Rendering ----------
  function renderSummary() {
    const t = totals();
    $("sBalance").textContent = usd(t.balance);
    $("sEquity").textContent = usd(t.equity);
    const op = $("sOpen"); op.textContent = usd(t.openPnl, true); op.className = "mono " + cls(t.openPnl);
    $("sUsed").textContent = usd(t.used);
    $("sFree").textContent = usd(t.free);
    const total = t.equity - S.stats.funded, base = S.stats.funded;
    const never = S.stats.funded <= 0 && S.stats.count === 0 && !open().length;
    const broke = !never && !open().length && t.balance < 1;
    const uf = $("trUnfunded");
    uf.hidden = S.frozen || !(never || broke);
    if (never) uf.innerHTML = `Your wallet has no funds yet. <a href="account.html#fund">Fund your wallet</a> to start trading.`;
    else if (broke) uf.innerHTML = `Your balance is ${usd(t.balance)}, so you can't open trades. <a href="account.html#fund">Fund your wallet</a> to keep trading.`;
    const fz = $("trFrozen");
    fz.hidden = !S.frozen;
    if (S.frozen) fz.textContent = "Trading is paused on your account by an admin. You can close open positions but can't open new ones." + (S.frozenReason ? ` Reason: ${S.frozenReason}.` : "") + ` Questions? Contact your account manager, ${mgrLabel()}.`;
    renderWithdrawLive(t);
    $("tkGo").disabled = S.frozen || !!S.placing;
    const tot = $("sTotal"); tot.textContent = base > 0 ? `${usd(total, true)} (${((total / base) * 100).toFixed(2)}%)` : usd(total, true); tot.className = "mono " + cls(total);
  }

  function renderMarkets() {
    const q = $("trSearch").value.trim().toLowerCase();
    const list = M.INST.filter((i) => (S.filter === "all" || i.cat === S.filter) && (!q || i.name.toLowerCase().includes(q) || i.sym.toLowerCase().includes(q)));
    $("trMarkets").innerHTML = list.map((i) => `
      <button type="button" class="tr-mk${i.sym === S.sym ? " on" : ""}" data-sym="${i.sym}">
        <span class="tr-mk-name">${i.name}</span>
        <span class="mono tr-mk-px" data-px="${i.sym}">${M.fmt(i, i.price)}</span>
      </button>`).join("") || `<p class="muted small" style="padding:12px">No markets match.</p>`;
  }

  function renderTicket() {
    const i = M.BY[S.sym];
    $("tkName").textContent = i.name;
    $("tkLev").textContent = `${LEV[i.cat]}:1`;
    document.querySelectorAll("#tkSide button").forEach((b) => b.classList.toggle("on", b.dataset.side === S.side));
    $("tkGo").textContent = `Place ${S.side}`;
    $("tkGo").className = "btn btn-block " + (S.side === "buy" ? "tk-buy" : "tk-sell");
    renderTicketLive();
  }
  function renderTicketLive() {
    const i = M.BY[S.sym];
    $("tkBid").textContent = M.fmt(i, bid(i));
    $("tkAsk").textContent = M.fmt(i, ask(i));
    const m = parseFloat($("tkMargin").value) || 0;
    const exp = m * LEV[i.cat];
    $("tkExposure").textContent = `${usd(exp)} position · ${usd(exp / 100)} per 1% move`;
    const px = S.side === "buy" ? ask(i) : bid(i), s = S.side === "buy" ? 1 : -1, d = M.CAT[i.cat].sl[0] / 100;
    $("tkSl").placeholder = "e.g. " + M.fmt(i, px * (1 - s * d));
    $("tkTp").placeholder = "e.g. " + M.fmt(i, px * (1 + s * d * 1.5));
  }

  function srcLabel(src) { return src === "manual" ? "You" : (TRADER[src] ? TRADER[src].name : src); }

  function renderPositions() {
    const rows = open();
    $("posCount").textContent = rows.length;
    $("posBody").innerHTML = rows.length ? rows.map((t) => `
      <tr data-id="${t.id}">
        <td><strong>${M.BY[t.symbol].name}</strong><span class="tr-src">${srcLabel(t.source)}</span></td>
        <td><span class="tr-side ${t.side}">${t.side.toUpperCase()}</span></td>
        <td class="mono">${usd(t.margin)}<span class="tr-src">${t.leverage}:1</span></td>
        <td class="mono">${fmtP(t.symbol, t.entry)}</td>
        <td class="mono" data-now></td>
        <td class="mono tr-sltp">${t.sl != null ? fmtP(t.symbol, t.sl) : "—"}<br>${t.tp != null ? fmtP(t.symbol, t.tp) : "—"}</td>
        <td class="mono" data-pnl></td>
        <td><button type="button" class="btn btn-ghost tr-close" data-close="${t.id}">Close</button></td>
      </tr>`).join("") : `<tr><td colspan="8" class="muted tr-empty">No open positions. Place a trade or copy a trader.</td></tr>`;
    renderPositionsLive();
  }
  function renderPositionsLive() {
    open().forEach((t) => {
      const tr = $("posBody").querySelector(`tr[data-id="${t.id}"]`); if (!tr) return;
      const px = exitPrice(t), p = pnlAt(t, px);
      tr.querySelector("[data-now]").textContent = fmtP(t.symbol, px);
      const c = tr.querySelector("[data-pnl]"); c.textContent = usd(p, true); c.className = "mono " + cls(p);
    });
  }

  function renderHistory() {
    const rows = closed().sort((a, b) => new Date(b.closed_at) - new Date(a.closed_at)).slice(0, 200);
    const reason = { sl: "Stop loss", tp: "Take profit", stop_out: "Stop out", stop_copy: "Copy stopped", manual: "Closed", admin: "Closed by admin" };
    $("histBody").innerHTML = rows.length ? rows.map((t) => `
      <tr>
        <td>${time(t.closed_at)}</td>
        <td><strong>${M.BY[t.symbol] ? M.BY[t.symbol].name : t.symbol}</strong><span class="tr-src">${srcLabel(t.source)}</span></td>
        <td><span class="tr-side ${t.side}">${t.side.toUpperCase()}</span></td>
        <td class="mono">${usd(t.margin)}</td>
        <td class="mono">${fmtP(t.symbol, t.entry)} → ${fmtP(t.symbol, t.exit_price)}</td>
        <td>${reason[t.close_reason] || t.close_reason || ""}</td>
        <td class="mono ${cls(t.pnl)}">${usd(t.pnl, true)}</td>
      </tr>`).join("") : `<tr><td colspan="7" class="muted tr-empty">Closed trades will show here.</td></tr>`;
    const st = S.stats;
    $("histStats").textContent = st.count
      ? `${st.count} closed · ${Math.round((st.wins / st.count) * 100)}% profitable · net ${usd(st.net, true)}${st.count > rows.length ? ` · showing latest ${rows.length}` : ""}`
      : "";
  }

  function renderTraders() {
    // Don't wipe an allocation the user is typing
    if (document.activeElement && document.activeElement.closest("#trTraders form")) return;
    $("trTraders").innerHTML = TRADERS.map((t) => {
      const alloc = S.follows.get(t.id);
      const mine = [...open(), ...closed()].filter((x) => x.source === t.id);
      const myPnl = mine.reduce((s, x) => s + (x.status === "open" ? pnlAt(x, exitPrice(x)) : x.pnl), 0);
      return `
      <article class="acct-card ct${alloc ? " following" : ""}" data-trader="${t.id}">
        <div class="ct-head">
          <div class="ct-avatar" aria-hidden="true">${t.name.split(" ").map((w) => w[0]).join("")}</div>
          <div><h3>${t.name}</h3><p class="muted small">${t.style}</p></div>
        </div>
        <div class="ct-stats">
          <div><span>90-day return</span><strong class="mono ${cls(t.ret)}">${t.ret > 0 ? "+" : ""}${t.ret}%</strong></div>
          <div><span>Win rate</span><strong class="mono">${t.win}%</strong></div>
          <div><span>Max drawdown</span><strong class="mono">−${t.dd}%</strong></div>
          <div><span>Risk</span><strong class="ct-risk" title="Risk ${t.risk} of 7">${"■".repeat(t.risk)}<i>${"■".repeat(7 - t.risk)}</i></strong></div>
        </div>
        <p class="muted small">${t.trades} trades · ${t.copiers} copiers · simulated history</p>
        ${alloc ? `
          <p class="ct-mine small">Copying with <strong>${usd(alloc)}</strong> · your result <strong class="mono ${cls(myPnl)}">${usd(myPnl, true)}</strong></p>
          <button type="button" class="btn btn-ghost btn-block" data-unfollow="${t.id}">Stop copying</button>`
        : `
          <form class="ct-form" data-follow="${t.id}">
            <label class="small" for="alloc-${t.id}">Amount to allocate</label>
            <div class="ct-row"><input id="alloc-${t.id}" name="alloc" type="number" min="100" step="100" value="1000" inputmode="decimal" /><button type="submit" class="btn btn-primary">Copy</button></div>
          </form>`}
      </article>`;
    }).join("");
  }

  // ---------- Withdraw (demo) ----------
  // Same rule as the server: open profit doesn't count, open losses do, margin in use is locked.
  const withdrawable = (t) => Math.max(0, Math.min(t.balance, t.equity) - t.used);
  const net = (id) => S.networks.find((n) => n.id === id);
  const shortAddr = (a) => (a && a.length > 18 ? a.slice(0, 10) + "…" + a.slice(-6) : a || "");

  function renderWithdrawLive(t) {
    $("wdAvail").textContent = usd(withdrawable(t));
    $("wdBal").textContent = usd(t.balance);
    $("wdGo").disabled = S.frozen || !!S.withdrawing;
  }
  function renderWithdraw() {
    $("wdBody").innerHTML = S.withdrawals.length ? S.withdrawals.map((w) => `
      <tr>
        <td>${time(w.created_at)}</td>
        <td>${net(w.network) ? esc(net(w.network).name) : esc(w.network)}</td>
        <td class="wd-addr" title="${esc(w.address)}">${esc(shortAddr(w.address))}</td>
        <td class="mono">${usd(Number(w.amount))}</td>
        <td class="mono small">${esc(w.reference)}</td>
        <td>Sent (demo)</td>
      </tr>`).join("") : `<tr><td colspan="6" class="muted tr-empty">Your demo withdrawals will show here.</td></tr>`;
  }
  function renderManager() {
    $("mgrName").textContent = S.manager ? S.manager.name : "Not assigned yet";
    $("mgrContact").textContent = S.manager && S.manager.contact ? S.manager.contact : "";
    if (!S.manager) $("mgrNote").textContent = "An admin will be assigned to you as your account manager.";
  }
  function renderNetworks() {
    $("wdNetwork").innerHTML = S.networks.map((n) => `<option value="${esc(n.id)}">${esc(n.name)} · ${esc(n.token)}</option>`).join("");
    networkHint();
  }
  function networkHint() {
    const n = net($("wdNetwork").value); if (!n) return;
    $("wdAddress").placeholder = n.example;
    $("wdHint").textContent = `Enter a ${n.name} address. Example format: ${shortAddr(n.example)}`;
  }

  function renderAll() { renderSummary(); renderPositions(); renderHistory(); renderTraders(); renderTicketLive(); renderWithdraw(); }
  function renderLive() {
    renderSummary(); renderPositionsLive(); renderTicketLive();
    document.querySelectorAll("[data-px]").forEach((el) => { const i = M.BY[el.dataset.px]; el.textContent = M.fmt(i, i.price); el.className = "mono tr-mk-px " + (i.dir > 0 ? "up" : "down"); });
  }

  // ---------- Events ----------
  function wire() {
    // tabs
    $("trTabs").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-tab]"); if (!b) return;
      document.querySelectorAll("#trTabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      document.querySelectorAll(".tr-panel").forEach((p) => (p.hidden = p.id !== b.dataset.tab));
      if (b.dataset.tab === "tabCopy") renderTraders();
    });
    // trade.html#copy opens the copy-trading tab (linked from the account page)
    if (location.hash === "#copy") { const b = document.querySelector('#trTabs button[data-tab="tabCopy"]'); if (b) b.click(); }
    // market list
    $("trFilters").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-f]"); if (!b) return;
      S.filter = b.dataset.f;
      document.querySelectorAll("#trFilters button").forEach((x) => x.classList.toggle("active", x === b));
      renderMarkets();
    });
    $("trSearch").addEventListener("input", renderMarkets);
    $("trMarkets").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-sym]"); if (!b) return;
      S.sym = b.dataset.sym; $("tkSl").value = ""; $("tkTp").value = "";
      renderMarkets(); renderTicket();
    });
    // ticket
    $("tkSide").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-side]"); if (!b) return;
      S.side = b.dataset.side; renderTicket();
    });
    $("tkMargin").addEventListener("input", renderTicketLive);
    $("tkForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const i = M.BY[S.sym], margin = parseFloat($("tkMargin").value);
      const sl = $("tkSl").value ? parseFloat($("tkSl").value) : null;
      const tp = $("tkTp").value ? parseFloat($("tkTp").value) : null;
      const px = S.side === "buy" ? ask(i) : bid(i), buy = S.side === "buy";
      if (sl != null && (buy ? sl >= px : sl <= px)) return note(`Stop loss must be ${buy ? "below" : "above"} the current price.`, "error");
      if (tp != null && (buy ? tp <= px : tp >= px)) return note(`Take profit must be ${buy ? "above" : "below"} the current price.`, "error");
      const btn = $("tkGo"); btn.disabled = S.placing = true;
      const r = await openTrade({ symbol: S.sym, side: S.side, margin, sl, tp });
      S.placing = false; btn.disabled = S.frozen;
      if (r.error) note(r.error, "error");
      else { note(`Opened ${S.side.toUpperCase()} ${i.name} at ${M.fmt(i, r.trade.entry)}.`); $("tkSl").value = ""; $("tkTp").value = ""; }
    });
    // demo withdrawal
    $("wdNetwork").addEventListener("change", networkHint);
    $("wdAgain").addEventListener("click", () => { $("wdDone").hidden = true; $("wdForm").hidden = false; $("wdAddress").focus(); });
    $("wdForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const n = net($("wdNetwork").value), addr = $("wdAddress").value.trim(), amt = parseFloat($("wdAmount").value);
      if (!n) return note("Choose a network.", "error");
      if (!new RegExp(n.pattern).test(addr)) return note(`That doesn't look like a valid address for ${n.name}.`, "error");
      if (!(amt >= 10)) return note("The minimum withdrawal is $10.", "error");
      const avail = withdrawable(totals());
      if (amt > avail + 0.005) return note(`You can withdraw up to ${usd(avail)}. Money in open trades can't be withdrawn until they close.`, "error");
      if (!confirm(`Demo withdrawal of ${usd(amt)} to your ${n.name} test wallet ${shortAddr(addr)}?\n\nThis is simulated: your practice balance goes down, nothing is sent.`)) return;
      S.withdrawing = true; $("wdGo").disabled = true;
      const { data, error } = await sb.rpc("practice_withdraw", { p_amount: amt, p_network: n.id, p_address: addr });
      S.withdrawing = false; $("wdGo").disabled = S.frozen;
      if (error) return note(error.message || "Couldn't complete the withdrawal. Try again.", "error");
      S.stats.funded -= Number(data.amount);            // so the next refresh doesn't announce it twice
      S.withdrawals.unshift(data);
      $("wdDoneAmount").textContent = usd(Number(data.amount));
      $("wdDoneText").textContent = `You've withdrawn your demo funds. ${usd(Number(data.amount))} in test tokens has been sent to your ${n.name} test wallet ${shortAddr(data.address)}. Reference ${data.reference}.`;
      $("wdDoneMgr").textContent = `If anything looks wrong, contact your account manager, ${mgrLabel()}.`;
      $("wdDone").hidden = false; $("wdForm").hidden = true;
      $("wdAddress").value = ""; $("wdAmount").value = "";
      renderAll(); broadcast();
      note(`Demo withdrawal of ${usd(Number(data.amount))} complete.`);
    });
    // close a position
    $("posBody").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-close]"); if (!b) return;
      const t = S.trades.find((x) => String(x.id) === b.dataset.close);
      if (t) closeTrade(t, "manual");
    });
    // copy / stop copying
    $("trTraders").addEventListener("submit", async (e) => {
      const f = e.target.closest("form[data-follow]"); if (!f) return;
      e.preventDefault();
      const id = f.dataset.follow, alloc = parseFloat(f.elements.alloc.value);
      if (!(alloc >= 100)) return note("Allocate at least $100.", "error");
      if (alloc > totals().free) return note(`You only have ${usd(Math.max(0, totals().free))} free margin.`, "error");
      const { error } = await sb.from("practice_follows").upsert({ user_id: S.user.id, trader_id: id, allocation: alloc });
      if (error) return note("Couldn't start copying. Try again.", "error");
      S.follows.set(id, alloc); S.nextCopy[id] = 0;
      if (document.activeElement) document.activeElement.blur();
      renderTraders(); broadcast();
      note(`Now copying ${TRADER[id].name}. Their next trade will be copied into your practice account.`);
    });
    $("trTraders").addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-unfollow]"); if (!b) return;
      const id = b.dataset.unfollow;
      const { error } = await sb.from("practice_follows").delete().eq("trader_id", id);
      if (error) return note("Couldn't stop copying. Try again.", "error");
      S.follows.delete(id); delete S.nextCopy[id];
      await Promise.all(open().filter((t) => t.source === id).map((t) => closeTrade(t, "stop_copy")));
      renderTraders(); broadcast();
      note(`Stopped copying ${TRADER[id].name}. Their open trades were closed.`);
    });
  }

  // ---------- Boot ----------
  async function start() {
    if (!sb || !M) { $("trLoading").textContent = "Supabase isn't connected yet."; return; }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.replace("login.html?next=trade.html"); return; }
    S.user = session.user;
    try {
      const [, , nets, mgr] = await Promise.all([load(), pollQuotes(),
        sb.from("withdrawal_networks").select("*").order("sort"), sb.rpc("my_account_manager")]);
      S.networks = nets.data || [];
      const m = Array.isArray(mgr.data) ? mgr.data[0] : mgr.data;
      S.manager = m && m.name ? m : null;
    }
    catch (err) { console.error(err); $("trLoading").textContent = "Couldn't load your practice account. Refresh to try again."; return; }
    $("trLoading").hidden = true;
    $("trBody").hidden = false;
    wire(); renderNetworks(); renderManager(); renderMarkets(); renderTicket(); renderAll(); renderEngineState(); setupTabs();
    startQuotes();
    setInterval(() => {
      if (!$("tabCopy").hidden) renderTraders();
    }, 5000);   // refresh "your result" on trader cards
  }
  start();
})();
