/* Bullcrest Trade — live prices + signal feed.
   Real signals come from TradingView via public.signals (see supabase/functions/tradingview-webhook).
   The randomized engine keeps running alongside them; real signals take the hero card
   while one is open, and the generator never touches them. */
(() => {
  "use strict";

  // ---------- Instruments & prices: js/market-engine.js ----------
  const { INST, BY, CAT, tickPrices, seedForex, pollCrypto } = window.BTMarket;

  // ---------- Helpers ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const weighted = (pairs) => { let r = Math.random() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };
  const fmt = (i, v) => Number(v).toLocaleString("en-US", { minimumFractionDigits: i.dp, maximumFractionDigits: i.dp });
  const $ = (id) => document.getElementById(id);
  // Render a price, colouring only the digits that changed since the last tick.
  function setPrice(el, i) {
    const next = fmt(i, i.price), prev = el.dataset.v || "";
    el.dataset.v = next;
    let k = 0;
    while (k < next.length && next[k] === prev[k]) k++;
    if (!prev || k >= next.length) { el.textContent = next; return; }
    el.innerHTML = next.slice(0, k) + `<span class="dg ${i.dir > 0 ? "up" : "down"}">${next.slice(k)}</span>`;
  }

  // ---------- Ticker ----------
  function renderTicker() {
    const items = INST.filter((_, k) => k % 2 === 0 || INST[k].cat !== "forex");
    const html = items.map((i) => `<span class="tk" data-s="${i.sym}"><b>${i.name}</b><span class="mono p"></span><span class="c"></span></span>`).join("");
    $("tickerTrack").innerHTML = html + html; // doubled for continuous loop
  }
  function updateTicker() {
    document.querySelectorAll(".tk").forEach((el) => {
      const i = BY[el.dataset.s];
      const chg = (i.price - i.open) / i.open * 100;
      setPrice(el.querySelector(".p"), i);
      const c = el.querySelector(".c");
      c.textContent = (chg >= 0 ? "▲ " : "▼ ") + Math.abs(chg).toFixed(2) + "%";
      c.className = "c " + (chg >= 0 ? "up" : "down");
    });
  }

  // ---------- Session clock ----------
  // Local trading hours per centre; Intl handles daylight saving.
  const SESSIONS = [["Sydney", "Australia/Sydney", 7, 16], ["Tokyo", "Asia/Tokyo", 9, 18],
    ["London", "Europe/London", 8, 17], ["New York", "America/New_York", 8, 17]];
  const TZF = {};
  function tzNow(tz, d) {
    TZF[tz] = TZF[tz] || new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
    const p = Object.fromEntries(TZF[tz].formatToParts(d).map((x) => [x.type, x.value]));
    return { wd: p.weekday, min: (+p.hour % 24) * 60 + +p.minute };
  }
  const span = (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  function updateSessions() {
    const box = $("sessions"); if (!box) return;
    const d = new Date();
    box.innerHTML = SESSIONS.map(([name, tz, o, c]) => {
      const { wd, min } = tzNow(tz, d), open = o * 60, close = c * 60;
      const weekend = wd === "Sat" || wd === "Sun";
      let live = false, note;
      if (!weekend && min >= open && min < close) { live = true; note = "closes " + span(close - min); }
      else if (!weekend && min < open) note = "opens " + span(open - min);
      else if (weekend || wd === "Fri") note = "opens Mon";
      else note = "opens " + span(1440 - min + open);
      return `<span class="ss${live ? " open" : ""}"><i></i><b>${name}</b><em>${note}</em></span>`;
    }).join("");
    $("utcClock").textContent = d.toISOString().slice(11, 19) + " UTC";
  }

  // ---------- Markets grid ----------
  let mkFilter = "all", mkQuery = "";
  function renderMarkets() {
    const grid = $("marketGrid"); if (!grid) return;
    let list = INST;
    if (grid.dataset.pick) list = grid.dataset.pick.split(",").map((s) => BY[s]).filter(Boolean);
    else list = INST.filter((i) => (mkFilter === "all" || i.cat === mkFilter) &&
      (!mkQuery || (i.name + i.sym).toLowerCase().includes(mkQuery)));
    if (grid.dataset.limit) list = list.slice(0, +grid.dataset.limit);
    grid.innerHTML = list.length ? list.map((i) => `
      <div class="mk" data-s="${i.sym}">
        <div class="mk-top"><span class="mk-name">${i.name}</span><span class="mk-cat">${CAT[i.cat].label}</span></div>
        <div class="mk-price mono"></div>
        <div class="mk-chg mono"></div>
        <canvas width="200" height="40"></canvas>
      </div>`).join("") : `<p class="muted">No instruments match your search.</p>`;
    updateMarkets();
  }
  function updateMarkets() {
    document.querySelectorAll(".mk").forEach((el) => {
      const i = BY[el.dataset.s];
      const p = el.querySelector(".mk-price");
      setPrice(p, i);
      const chg = (i.price - i.open) / i.open * 100;
      const c = el.querySelector(".mk-chg");
      c.textContent = (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%";
      c.className = "mk-chg mono " + (chg >= 0 ? "up" : "down");
      spark(el.querySelector("canvas"), i.hist, chg >= 0);
    });
  }
  function spark(cv, data, up, fill = true) {
    if (!cv || data.length < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
    if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const min = Math.min(...data), max = Math.max(...data), rng = max - min || 1;
    const col = up ? "#22d39a" : "#ff5c7a";
    ctx.beginPath();
    data.forEach((v, k) => { const x = k / (data.length - 1) * w, y = h - 3 - (v - min) / rng * (h - 6); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
    if (fill) {
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, up ? "rgba(34,211,154,.25)" : "rgba(255,92,122,.25)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fill();
    }
  }

  // ---------- Signal pool ----------
  const TF = [["M5", 1], ["M15", 3], ["M30", 3], ["H1", 4], ["H4", 3], ["D1", 1]];
  const ORDER = [["", 6], [" LIMIT", 2], [" STOP", 1.5]];
  const CAT_WEIGHT = [["forex", 9], ["crypto", 5], ["metals", 3], ["indices", 3.5], ["energy", 2]];
  const SETUPS_BUY = [
    "Bullish engulfing at daily support", "Break and retest of descending trendline", "Higher low confirmed above 50 EMA",
    "RSI bullish divergence on oversold", "Golden cross on the 50/200 EMA", "Bounce off 61.8% Fibonacci retracement",
    "Ascending triangle breakout", "Liquidity sweep below Asian low", "Double bottom neckline break",
    "Bull flag continuation", "Demand zone reaction with volume", "MACD crossover above zero line",
    "Inverse head and shoulders completion", "VWAP reclaim after London open", "Order block mitigation, bullish BOS",
    "Hammer candle at key round number", "Breakout above weekly range high", "Stochastic cross from oversold",
  ];
  const SETUPS_SELL = [
    "Bearish engulfing at daily resistance", "Rejection from supply zone", "Lower high confirmed below 50 EMA",
    "RSI bearish divergence on overbought", "Death cross on the 50/200 EMA", "Rejection at 61.8% Fibonacci retracement",
    "Descending triangle breakdown", "Liquidity sweep above Asian high", "Double top neckline break",
    "Bear flag continuation", "Shooting star at key round number", "MACD crossover below zero line",
    "Head and shoulders completion", "VWAP loss after New York open", "Order block mitigation, bearish BOS",
    "Breakdown below weekly range low", "Stochastic cross from overbought", "Failed breakout, trapped buyers",
  ];
  const ANALYSTS = ["Desk A", "Desk B", "Quant Model v4", "Momentum Engine", "Asia Desk", "London Desk", "NY Desk", "Swing Model"];
  const NEWS = [
    ["USD", "High-impact USD data due shortly. Expect volatility on USD pairs."],
    ["EUR", "ECB speaker scheduled. EUR pairs may see wider spreads."],
    ["GBP", "UK data release ahead. Consider tightening stops on GBP crosses."],
    ["JPY", "Yen strengthening across the board. Watch JPY crosses."],
    ["XAU", "Gold testing a key intraday level."],
    ["OIL", "Inventory report due. Crude volatility is expected."],
    ["BTC", "BTC volume spike detected on the 15m chart."],
    ["IDX", "US cash open approaching. Index liquidity is increasing."],
    ["CAD", "CAD reacting to oil moves. Monitor USD/CAD."],
    ["AUD", "RBA commentary is driving AUD flows."],
    ["ETH", "ETH breaking out of its intraday range."],
    ["MKT", "Risk-off tone building. Safe havens are bid."],
    ["MKT", "Volatility is compressing across majors. A breakout setup is forming."],
  ];

  let nextId = 4100 + randi(0, 800);
  const signals = []; // newest first
  let issuedToday = randi(18, 34);

  function makeSignal(at = new Date()) {
    const cat = weighted(CAT_WEIGHT);
    const pool = INST.filter((i) => i.cat === cat);
    const i = pick(pool);
    const buy = Math.random() < 0.52;
    const order = weighted(ORDER);
    const tf = weighted(TF);
    const tfMul = { M5: 0.45, M15: 0.65, M30: 0.8, H1: 1, H4: 1.5, D1: 2.2 }[tf];
    const slPct = rand(...CAT[cat].sl) * tfMul / 100;
    const rr1 = rand(1.0, 1.6), rr2 = rand(1.8, 3.2);
    let entry = i.price;
    if (order === " LIMIT") entry = i.price * (1 + (buy ? -1 : 1) * slPct * rand(0.15, 0.4));
    if (order === " STOP") entry = i.price * (1 + (buy ? 1 : -1) * slPct * rand(0.15, 0.4));
    const d = entry * slPct;
    const s = buy ? -1 : 1;
    return {
      id: nextId++, inst: i, buy, action: (buy ? "BUY" : "SELL") + order, tf,
      entry, sl: entry + s * d, tp1: entry - s * d * rr1, tp2: entry - s * d * rr2,
      setup: pick(buy ? SETUPS_BUY : SETUPS_SELL), analyst: pick(ANALYSTS),
      conf: randi(62, 94), at, status: "active",
    };
  }

  // ---------- Feed table ----------
  let filter = "all";
  const rowKey = (sg) => (sg.real ? "r" : "g") + sg.id;   // real and generated ids can overlap
  const rrOf = (sg) => Math.abs((sg.tp2 || sg.tp1) - sg.entry) / Math.abs(sg.entry - (sg.slRisk || sg.sl));
  function rowHTML(sg) {
    const st = { pending: ["st-active", "Pending"], active: ["st-active", "Active"], tp1: ["st-tp", "TP1 Hit"], tp2: ["st-tp", "TP2 Hit"], sl: ["st-sl", "SL Hit"], be: ["st-be", "Breakeven"], closed: ["st-be", "Closed"], cancel: ["st-be", "Cancelled"] }[sg.status] || ["st-be", sg.status];
    const i = sg.inst;
    const rr = rrOf(sg);
    return `<td class="mono muted">#${sg.id}</td>
      <td class="mono muted">${sg.at.toISOString().slice(11, 19)}</td>
      <td class="inst">${i.name}</td>
      <td><span class="tag ${sg.buy ? "buy" : "sell"}">${sg.action}</span></td>
      <td class="mono">${fmt(i, sg.entry)}</td>
      <td class="mono down">${fmt(i, sg.sl)}</td>
      <td class="mono up">${fmt(i, sg.tp1)}</td>
      <td class="mono up">${sg.tp2 ? fmt(i, sg.tp2) : "—"}</td>
      <td class="mono">1:${rr.toFixed(1)}</td>
      <td class="mono muted">${sg.tf}</td>
      <td><span class="status ${st[0]}">${st[1]}</span></td>`;
  }
  function renderFeed() {
    if (!$("feedBody")) return;
    $("feedBody").innerHTML = signals
      .filter((s) => filter === "all" || s.inst.cat === filter)
      .slice(0, 40)
      .map((s) => `<tr data-id="${rowKey(s)}">${rowHTML(s)}</tr>`).join("");
  }
  function addRow(sg) {
    if (!$("feedBody")) return;
    if (filter !== "all" && sg.inst.cat !== filter) return;
    const tr = document.createElement("tr");
    tr.dataset.id = rowKey(sg); tr.className = "new"; tr.innerHTML = rowHTML(sg);
    const body = $("feedBody");
    body.prepend(tr);
    while (body.children.length > 40) body.lastChild.remove();
  }
  function refreshRow(sg) {
    const tr = document.querySelector(`#feedBody tr[data-id="${rowKey(sg)}"]`);
    if (tr) { tr.innerHTML = rowHTML(sg); tr.classList.remove("new"); void tr.offsetWidth; tr.classList.add("new"); }
  }
  function chipGroup(id, onPick) {
    const el = $(id); if (!el) return;
    el.addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      el.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
      onPick(b.dataset.f);
    });
  }
  chipGroup("filters", (f) => { filter = f; renderFeed(); });
  chipGroup("marketFilters", (f) => { mkFilter = f; renderMarkets(); });
  if ($("marketSearch")) $("marketSearch").addEventListener("input", (e) => { mkQuery = e.target.value.trim().toLowerCase(); renderMarkets(); });

  // ---------- Hero card ----------
  let heroSig = null, heroCandles = [];
  // Synthetic candle history sized to the trade's risk, ending at the live price.
  function buildCandles(sg) {
    const i = sg.inst, sd = Math.abs(sg.entry - sg.sl) * 0.28, N = 42, dir = sg.buy ? 1 : -1;
    const closes = [0];
    for (let k = 1; k < N; k++) closes.push(closes[k - 1] + (k > N - 12 ? dir * sd * 0.2 : -dir * sd * 0.04) + (Math.random() - 0.5) * 2 * sd);
    const shift = i.price - closes[N - 1], out = [];
    closes.forEach((v, k) => {
      const c = v + shift, o = k ? out[k - 1].c : c - (Math.random() - 0.5) * sd;
      out.push({ o, c, h: Math.max(o, c) + Math.random() * sd * 0.7, l: Math.min(o, c) - Math.random() * sd * 0.7 });
    });
    return out;
  }
  function drawHero() {
    const cv = $("hcChart"); if (!cv || !heroSig) return;
    const sg = heroSig, i = sg.inst, C = heroCandles, last = C[C.length - 1];
    last.c = i.price; last.h = Math.max(last.h, i.price); last.l = Math.min(last.l, i.price);
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const gut = 96, pw = w - gut;
    const far = sg.tp2 || sg.tp1;
    let lo = Math.min(...C.map((k) => k.l), sg.sl, far, sg.entry), hi = Math.max(...C.map((k) => k.h), sg.sl, far, sg.entry);
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const Y = (v) => 6 + (hi - v) / (hi - lo) * (h - 12);
    // risk / reward zones from the signal candle onward
    const zx = Math.round(pw * 0.7);
    const zone = (a, b, col) => { ctx.fillStyle = col; ctx.fillRect(zx, Math.min(Y(a), Y(b)), pw - zx, Math.abs(Y(a) - Y(b))); };
    zone(sg.entry, sg.sl, "rgba(255,92,122,.10)"); zone(sg.entry, far, "rgba(34,211,154,.08)");
    // candles
    const cw = pw / C.length;
    C.forEach((k, n) => {
      const x = Math.round(n * cw + cw / 2) + 0.5, col = k.c >= k.o ? "#22d39a" : "#ff5c7a";
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, Y(k.h)); ctx.lineTo(x, Y(k.l)); ctx.stroke();
      const top = Math.min(Y(k.o), Y(k.c));
      ctx.fillRect(x - cw * 0.32, top, cw * 0.64, Math.max(1, Math.abs(Y(k.o) - Y(k.c))));
    });
    // level lines
    const levels = [["TP2", sg.tp2, "#22d39a", [4, 4]], ["TP1", sg.tp1, "#22d39a", []], ["Entry", sg.entry, "#c9d2e3", [2, 3]], ["SL", sg.sl, "#ff5c7a", []]].filter((l) => l[1]);
    levels.forEach(([, v, col, dash]) => {
      const y = Math.round(Y(v)) + 0.5;
      ctx.setLineDash(dash); ctx.strokeStyle = col; ctx.globalAlpha = 0.75;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
    });
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    // right-axis labels, nudged apart so they never overlap
    const tags = levels.map(([lab, v, col]) => ({ text: `${lab} ${fmt(i, v)}`, y: Y(v), col }));
    tags.push({ text: fmt(i, i.price), y: Y(i.price), col: "#04121f", box: true });
    tags.sort((a, b) => a.y - b.y);
    for (let k = 1; k < tags.length; k++) tags[k].y = Math.max(tags[k].y, tags[k - 1].y + 14);
    const over = tags[tags.length - 1].y - (h - 7);
    if (over > 0) tags.forEach((t) => (t.y -= over));
    ctx.font = "500 10px 'IBM Plex Mono', ui-monospace, monospace"; ctx.textBaseline = "middle";
    tags.forEach((t) => {
      if (t.box) { ctx.fillStyle = "#22c4f0"; ctx.fillRect(pw + 2, t.y - 7, gut - 2, 14); }
      ctx.fillStyle = t.col; ctx.fillText(t.text, pw + 6, t.y + 0.5);
    });
  }
  function setHero(sg) {
    if (!$("heroCard") || !sg) return;
    heroSig = sg;
    const i = sg.inst;
    heroCandles = buildCandles(sg);
    requestAnimationFrame(drawHero);
    $("hcPair").textContent = i.name;
    delete $("hcPrice").dataset.v;
    const side = $("hcSide"); side.textContent = sg.action; side.className = "tag " + (sg.buy ? "buy" : "sell");
    $("hcEntry").textContent = fmt(i, sg.entry);
    $("hcSL").textContent = fmt(i, sg.sl);
    $("hcTP").textContent = fmt(i, sg.tp1);
    $("hcNote").textContent = [sg.setup, sg.tf, `R:R 1:${rrOf(sg).toFixed(1)}`, sg.conf ? `${sg.conf}% confidence` : ""].filter(Boolean).join(" · ");
    const card = $("heroCard"); card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 900);
  }
  function updateHero() {
    if (!heroSig) return;
    const i = heroSig.inst;
    setPrice($("hcPrice"), i);
    const secs = Math.round((Date.now() - heroSig.at) / 1000);
    $("hcTime").textContent = secs < 5 ? "just now" : secs < 60 ? secs + "s ago" : Math.floor(secs / 60) + "m ago";
    drawHero();
  }

  // ---------- Toasts ----------
  // neutral line icons (no emoji)
  const ICONS = {
    up: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    down: '<path d="m3 7 6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    stop: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M9 12h6"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    scale: '<path d="M12 3v18M5 21h14M6 7h12M6 7l-3 7h6zM18 7l-3 7h6z"/>',
    x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    split: '<path d="M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6M18 3v6a6 6 0 0 1-3 5.2"/>',
    news: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10M7 13h6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };
  function toast({ kind, icon, title, body }) {
    const box = $("toasts"); if (!box) return;
    const el = document.createElement("div");
    el.className = "toast " + kind;
    el.innerHTML = `<div class="t-icon"><svg class="i" viewBox="0 0 24 24">${ICONS[icon] || ICONS.news}</svg></div><div><div class="t-title">${title}</div><div class="t-body">${body}</div></div><button class="t-close" aria-label="Dismiss">×</button>`;
    const kill = () => { el.classList.add("out"); setTimeout(() => el.remove(), 350); };
    el.querySelector(".t-close").onclick = kill;
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(kill, rand(5500, 8000));
  }

  // ---------- Event engine ----------
  function eventNewSignal() {
    const sg = makeSignal();
    signals.unshift(sg);
    if (signals.length > 120) { const k = signals.map((x) => !x.real).lastIndexOf(true); if (k >= 0) signals.splice(k, 1); }
    issuedToday++; if ($("liveCount")) $("liveCount").textContent = issuedToday;
    addRow(sg); if (!realHeroOpen()) setHero(sg);
    const i = sg.inst;
    toast({
      kind: sg.buy ? "buy" : "sell", icon: sg.buy ? "up" : "down",
      title: `New signal: ${sg.action} ${i.name}`,
      body: `Entry <span class="mono">${fmt(i, sg.entry)}</span> · SL <span class="mono">${fmt(i, sg.sl)}</span> · TP <span class="mono">${fmt(i, sg.tp1)}</span><br>${sg.setup} (${sg.tf})`,
    });
  }

  function eventUpdate() {
    const open = signals.filter((s) => !s.real && !s.done && (s.status === "active" || s.status === "tp1" || s.status === "be"));
    if (!open.length) return eventNewSignal();
    const sg = pick(open);
    const i = sg.inst;
    let outcome;
    if (sg.status === "active") outcome = weighted([["tp1", 4], ["sl", 2.6], ["be", 2], ["cancel", sg.action.includes(" ") ? 1.2 : 0.2], ["partial", 1.5]]);
    else if (sg.status === "tp1") outcome = weighted([["tp2", 3], ["be-out", 2]]);
    else outcome = weighted([["tp1", 2], ["be-out", 2]]);

    const pips = (a, b) => {
      const diff = Math.abs(a - b);
      if (i.cat === "forex") return (diff / (i.dp === 3 ? 0.01 : 0.0001)).toFixed(1) + " pips";
      return fmt(i, diff) + " pts";
    };

    switch (outcome) {
      case "tp1":
        sg.status = "tp1";
        toast({ kind: "tp", icon: "target", title: `TP1 hit: ${i.name} #${sg.id}`, body: `${sg.action} from <span class="mono">${fmt(i, sg.entry)}</span> closed +${pips(sg.tp1, sg.entry)}. The rest runs to TP2 <span class="mono">${fmt(i, sg.tp2)}</span>.` });
        break;
      case "tp2":
        sg.status = "tp2";
        toast({ kind: "tp", icon: "check", title: `TP2 hit: ${i.name} #${sg.id}`, body: `Full target reached, +${pips(sg.tp2, sg.entry)}. The signal is closed.` });
        break;
      case "sl":
        sg.status = "sl";
        toast({ kind: "sell", icon: "stop", title: `Stop loss hit: ${i.name} #${sg.id}`, body: `${sg.action} stopped at <span class="mono">${fmt(i, sg.sl)}</span>, −${pips(sg.sl, sg.entry)}. Risk was contained.` });
        break;
      case "be":
        sg.status = "be";
        toast({ kind: "info", icon: "lock", title: `Move SL to breakeven: ${i.name}`, body: `Signal #${sg.id} is in profit. The stop is now at entry <span class="mono">${fmt(i, sg.entry)}</span>.` });
        break;
      case "be-out":
        if (sg.status !== "tp1") sg.status = "be";
        sg.done = true;
        toast({ kind: "info", icon: "scale", title: `Closed at breakeven: ${i.name}`, body: `Signal #${sg.id} came back to entry. ${sg.status === "tp1" ? "TP1 profit was kept." : "It closed flat."}` });
        break;
      case "cancel":
        sg.status = "cancel";
        toast({ kind: "info", icon: "x", title: `Signal cancelled: ${i.name}`, body: `The pending ${sg.action} #${sg.id} was withdrawn because conditions changed before entry.` });
        break;
      case "partial":
        toast({ kind: "info", icon: "split", title: `Partial close: ${i.name}`, body: `Take 50% off #${sg.id} at <span class="mono">${fmt(i, i.price)}</span> and let the rest run.` });
        break;
    }
    refreshRow(sg);
  }

  function eventNews() {
    const [tag, text] = pick(NEWS);
    toast({ kind: "info", icon: "news", title: `Market alert · ${tag}`, body: text });
  }

  function eventActivity() {
    const sg = pick(signals.slice(0, 8));
    if (!sg) return eventNewSignal();
    const i = sg.inst;
    const moved = ((i.price - sg.entry) / sg.entry * 100) * (sg.buy ? 1 : -1);
    toast({
      kind: moved >= 0 ? "tp" : "sell", icon: "clock",
      title: `Running: ${i.name} #${sg.id}`,
      body: `${sg.action} is ${moved >= 0 ? "up" : "down"} ${Math.abs(moved).toFixed(2)}% from entry. Live price is <span class="mono">${fmt(i, i.price)}</span>.`,
    });
  }

  function scheduleNext() {
    const delay = Math.random() < 0.18 ? rand(1200, 2600) : rand(4500, 11000); // occasional bursts
    setTimeout(() => {
      const ev = weighted([["new", 4], ["update", 3.5], ["news", 1], ["activity", 1.2]]);
      ({ new: eventNewSignal, update: eventUpdate, news: eventNews, activity: eventActivity })[ev]();
      scheduleNext();
    }, delay);
  }

  // ---------- Real signals (TradingView -> public.signals) ----------
  const sb = window.BT && window.BT.sb;
  const real = new Map();                       // db id -> feed object
  const DONE = new Set(["tp2", "sl", "be", "closed", "cancel"]);
  // TradingView intervals: "15" -> M15, "240" -> H4, "D" -> D1, "1W" -> W1
  function tfLabel(tf) {
    if (!tf) return "";
    const m = /^(\d+)?([SDWM])?$/i.exec(tf.trim()); if (!m) return tf;
    const n = +(m[1] || 1), u = (m[2] || "").toUpperCase();
    if (u) return (u === "S" ? "S" : u === "D" ? "D" : u === "W" ? "W" : "MN") + n;
    return n % 1440 === 0 ? "D" + n / 1440 : n % 60 === 0 ? "H" + n / 60 : "M" + n;
  }
  function fromRow(r) {
    const inst = BY[r.symbol]; if (!inst) return null;
    const buy = r.side === "buy";
    return {
      id: r.id, real: true, inst, buy,
      action: (buy ? "BUY" : "SELL") + (r.order_type === "market" ? "" : " " + r.order_type.toUpperCase()),
      tf: tfLabel(r.timeframe), entry: +r.entry, sl: +r.sl, slRisk: +r.sl_initial, tp1: +r.tp1, tp2: r.tp2 ? +r.tp2 : null,
      setup: r.note || r.strategy || "TradingView", at: new Date(r.issued_at), status: r.status, done: DONE.has(r.status),
      exit: r.exit_price ? +r.exit_price : null, r: r.result_r == null ? null : +r.result_r,
    };
  }
  const realHeroOpen = () => heroSig && heroSig.real && !heroSig.done;
  const STATUS_TOAST = {
    active: (sg) => ({ kind: "info", icon: "check", title: `Order filled: ${sg.inst.name} #${sg.id}`, body: `${sg.action} is now active from <span class="mono">${fmt(sg.inst, sg.entry)}</span>.` }),
    tp1: (sg) => ({ kind: "tp", icon: "target", title: `TP1 hit: ${sg.inst.name} #${sg.id}`, body: sg.tp2 ? `The rest runs to TP2 <span class="mono">${fmt(sg.inst, sg.tp2)}</span>.` : "First target reached." }),
    tp2: (sg) => ({ kind: "tp", icon: "check", title: `TP2 hit: ${sg.inst.name} #${sg.id}`, body: "Full target reached. The signal is closed." }),
    sl: (sg) => ({ kind: "sell", icon: "stop", title: `Stop loss hit: ${sg.inst.name} #${sg.id}`, body: `${sg.action} stopped at <span class="mono">${fmt(sg.inst, sg.exit || sg.sl)}</span>.` }),
    be: (sg) => ({ kind: "info", icon: "scale", title: `Closed at breakeven: ${sg.inst.name} #${sg.id}`, body: "The signal came back to entry." }),
    closed: (sg) => ({ kind: "info", icon: "x", title: `Signal closed: ${sg.inst.name} #${sg.id}`, body: sg.exit ? `Closed at <span class="mono">${fmt(sg.inst, sg.exit)}</span>.` : "The signal is closed." }),
    cancel: (sg) => ({ kind: "info", icon: "x", title: `Signal cancelled: ${sg.inst.name} #${sg.id}`, body: `The pending ${sg.action} was withdrawn before entry.` }),
  };

  // first = initial load: fill the feed quietly. Later polls toast new signals and status changes.
  async function syncReal(first) {
    if (!sb) return;
    const { data, error } = await sb.from("signals")
      .select("id, symbol, side, order_type, timeframe, entry, sl, sl_initial, tp1, tp2, status, strategy, note, exit_price, result_r, issued_at")
      .order("issued_at", { ascending: false }).limit(40);
    if (error || !data) return;
    let changed = false;
    for (const r of data.slice().reverse()) {     // oldest first, so the newest ends on top
      const prev = real.get(r.id), sg = fromRow(r);
      if (!sg) continue;
      if (!prev) {
        real.set(r.id, sg); signals.push(sg); changed = true;
        if (!first) {
          addRow(sg); setHero(sg);
          if (sg.at.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)) { issuedToday++; if ($("liveCount")) $("liveCount").textContent = issuedToday; }
          toast({ kind: sg.buy ? "buy" : "sell", icon: sg.buy ? "up" : "down", title: `New signal: ${sg.action} ${sg.inst.name}`,
            body: `Entry <span class="mono">${fmt(sg.inst, sg.entry)}</span> · SL <span class="mono">${fmt(sg.inst, sg.sl)}</span> · TP <span class="mono">${fmt(sg.inst, sg.tp1)}</span>${sg.tf ? ` (${sg.tf})` : ""}` });
        }
      } else if (prev.status !== sg.status || prev.sl !== sg.sl || prev.tp1 !== sg.tp1 || prev.tp2 !== sg.tp2 || prev.entry !== sg.entry) {
        const statusMoved = prev.status !== sg.status;
        Object.assign(prev, sg);                   // keep the same object: the feed and hero point at it
        refreshRow(prev);
        if (statusMoved && !first && STATUS_TOAST[prev.status]) toast(STATUS_TOAST[prev.status](prev));
        if (heroSig === prev) setHero(prev);
      }
    }
    if (first && changed) {
      signals.sort((a, b) => b.at - a.at);
      const today = new Date().toISOString().slice(0, 10);
      issuedToday += [...real.values()].filter((sg) => sg.at.toISOString().slice(0, 10) === today).length;
    }
  }

  // ---------- Backfill history ----------
  function backfill() {
    const now = Date.now();
    for (let k = 14; k >= 1; k--) {
      const sg = makeSignal(new Date(now - k * rand(3, 9) * 60000));
      sg.status = k > 3 ? weighted([["tp1", 3], ["tp2", 2.5], ["sl", 2.4], ["be", 1.2], ["cancel", 0.4]]) : "active";
      if (sg.status !== "active") sg.done = true;
      signals.unshift(sg);
    }
    signals.sort((a, b) => b.at - a.at);
  }

  // ---------- Track record (simulated; stable per calendar day) ----------
  const seeded = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const REC_CATS = [["forex", "Forex", 44], ["crypto", "Crypto", 22], ["metals", "Metals", 14], ["indices", "Indices", 14], ["energy", "Energy", 6]];
  const fR = (v, dp = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(dp) + "R";
  function renderRecord() {
    if (!$("recKpis")) return;
    const DAY = 864e5, today = Math.floor(Date.now() / DAY);
    const cats = Object.fromEntries(REC_CATS.map(([c, label]) => [c, { label, n: 0, w: 0, r: 0 }]));
    const curve = [0];
    let n = 0, wins = 0, gross = 0, loss = 0, eq = 0, peak = 0, dd = 0;
    for (let d = today - 30; d < today; d++) {
      const r = seeded(d * 7919 + 13), count = 4 + Math.floor(r() * 7);
      for (let k = 0; k < count; k++) {
        let x = r() * 100, cat = REC_CATS[0][0];
        for (const [c, , w] of REC_CATS) { if ((x -= w) <= 0) { cat = c; break; } }
        const o = r(); // outcome: TP2, TP1 then breakeven, flat, stop loss
        const R = o < 0.18 ? 1.6 + r() * 1.4 : o < 0.53 ? 0.5 + r() * 0.5 : o < 0.64 ? 0 : -(0.9 + r() * 0.15);
        n++; cats[cat].n++; cats[cat].r += R;
        if (R > 0) { wins++; cats[cat].w++; gross += R; } else loss -= R;
        eq += R; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); curve.push(eq);
      }
    }
    const d0 = new Date((today - 30) * DAY), d1 = new Date((today - 1) * DAY);
    const day = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    $("recRange").textContent = `${day(d0)} – ${day(d1)} ${d1.getUTCFullYear()} · ${n} closed signals`;
    const kpis = [
      ["Closed signals", n, ""], ["Hit rate", (wins / n * 100).toFixed(1) + "%", ""],
      ["Avg per signal", fR(eq / n, 2), eq >= 0 ? "up" : "down"], ["Net result", fR(eq), eq >= 0 ? "up" : "down"],
      ["Max drawdown", fR(-dd), "down"], ["Profit factor", (gross / (loss || 1)).toFixed(2), ""],
    ];
    $("recKpis").innerHTML = kpis.map(([l, v, c]) => `<div class="rec-kpi"><span>${l}</span><b class="mono ${c}">${v}</b></div>`).join("");
    $("recNet").textContent = fR(eq);
    $("recTable").innerHTML = REC_CATS.map(([c]) => cats[c]).filter((x) => x.n).map((x) =>
      `<tr><td>${x.label}</td><td class="mono">${x.n}</td><td class="mono">${(x.w / x.n * 100).toFixed(1)}%</td><td class="mono ${x.r >= 0 ? "up" : "down"}">${fR(x.r)}</td></tr>`).join("");
    // equity curve
    const W = 640, H = 220, pad = 10, lo = Math.min(0, ...curve), hi = Math.max(...curve), rng = hi - lo || 1;
    const X = (k) => k / (curve.length - 1) * W, Y = (v) => pad + (hi - v) / rng * (H - pad * 2);
    const line = curve.map((v, k) => `${k ? "L" : "M"}${X(k).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
    const grid = [0.25, 0.5, 0.75].map((f) => `<path d="M0 ${(pad + f * (H - pad * 2)).toFixed(1)}H${W}" class="rc-grid"/>`).join("");
    $("recCurve").innerHTML = `${grid}<path d="M0 ${Y(0).toFixed(1)}H${W}" class="rc-zero"/><path d="${line}" class="rc-line"/>`;
    const mid = new Date((today - 15) * DAY);
    $("recAxis").innerHTML = `<span>${day(d0)}</span><span>${day(mid)}</span><span>${day(d1)}</span>`;
  }

  // ---------- Boot ----------
  async function boot() {
    const setText = (id, v) => { if ($(id)) $(id).textContent = v; };
    setText("aboutInstruments", INST.length);
    renderRecord();
    setText("liveCount", issuedToday);

    // billing period switch: m = monthly, q = quarterly (-10%), y = yearly (-20%)
    const billing = $("billing");
    if (billing) billing.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      billing.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b));
      const mode = b.dataset.b, disc = { m: 1, q: 0.9, y: 0.8 }[mode], months = { m: 1, q: 3, y: 12 }[mode];
      document.querySelectorAll(".plan[data-m]").forEach((p) => {
        const per = Math.round(+p.dataset.m * disc);
        p.querySelector(".price").textContent = "$" + per;
        p.querySelector(".billed").textContent = mode === "m" ? "Billed monthly"
          : `$${(per * months).toLocaleString("en-US")} billed ${mode === "q" ? "every 3 months" : "yearly"}`;
      });
    });

    // pre-fill sparkline history
    for (let k = 0; k < 40; k++) tickPrices();
    updateSessions(); setInterval(updateSessions, 1000);
    renderTicker(); renderMarkets();

    await Promise.race([Promise.all([seedForex(), pollCrypto(true)]), new Promise((r) => setTimeout(r, 2500))]);
    for (let k = 0; k < 40; k++) tickPrices();

    backfill();
    if ($("feedBody")) await syncReal(true);
    renderFeed();
    setHero(signals.find((x) => x.real && !x.done) || signals[0]);
    if ($("liveCount")) $("liveCount").textContent = issuedToday;
    updateTicker(); updateMarkets(); updateHero();

    setInterval(() => { tickPrices(); updateTicker(); updateMarkets(); updateHero(); }, 1000);
    setInterval(() => pollCrypto(false), 6000);
    setTimeout(eventNewSignal, 2200);
    setTimeout(scheduleNext, 5000);
    if (sb && $("feedBody")) setInterval(() => syncReal(false), 15000);
  }

  boot();
})();
