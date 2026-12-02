/* Bullcrest Trade — shared market engine: instruments and prices.
   Real forex rates (Frankfurter) and crypto (Binance, CoinGecko fallback) where
   reachable, simulated movement everywhere else. Used by the homepage, markets
   page and the practice trading page. Exposes window.BTMarket. */
(() => {
  "use strict";

  // ---------- Instruments ----------
  // [symbol, display, category, seed price, decimals, binance symbol?]
  const RAW = [
    // Forex
    ["EURUSD", "EUR/USD", "forex", 1.085, 5], ["GBPUSD", "GBP/USD", "forex", 1.27, 5],
    ["USDJPY", "USD/JPY", "forex", 151.2, 3], ["USDCHF", "USD/CHF", "forex", 0.885, 5],
    ["AUDUSD", "AUD/USD", "forex", 0.655, 5], ["USDCAD", "USD/CAD", "forex", 1.365, 5],
    ["NZDUSD", "NZD/USD", "forex", 0.598, 5], ["EURGBP", "EUR/GBP", "forex", 0.854, 5],
    ["EURJPY", "EUR/JPY", "forex", 164.1, 3], ["GBPJPY", "GBP/JPY", "forex", 192.0, 3],
    ["AUDJPY", "AUD/JPY", "forex", 99.0, 3], ["EURCHF", "EUR/CHF", "forex", 0.958, 5],
    ["EURAUD", "EUR/AUD", "forex", 1.656, 5], ["GBPCHF", "GBP/CHF", "forex", 1.124, 5],
    ["CADJPY", "CAD/JPY", "forex", 110.8, 3], ["AUDNZD", "AUD/NZD", "forex", 1.095, 5],
    ["USDSGD", "USD/SGD", "forex", 1.345, 5], ["USDZAR", "USD/ZAR", "forex", 18.4, 4],
    ["USDMXN", "USD/MXN", "forex", 17.9, 4], ["USDTRY", "USD/TRY", "forex", 34.2, 4],
    ["EURNZD", "EUR/NZD", "forex", 1.814, 5], ["GBPAUD", "GBP/AUD", "forex", 1.939, 5],
    // Crypto (live from Binance when reachable)
    ["BTCUSD", "BTC/USD", "crypto", 68000, 1, "BTCUSDT"], ["ETHUSD", "ETH/USD", "crypto", 3400, 2, "ETHUSDT"],
    ["SOLUSD", "SOL/USD", "crypto", 160, 2, "SOLUSDT"], ["XRPUSD", "XRP/USD", "crypto", 0.6, 4, "XRPUSDT"],
    ["BNBUSD", "BNB/USD", "crypto", 580, 2, "BNBUSDT"], ["ADAUSD", "ADA/USD", "crypto", 0.45, 4, "ADAUSDT"],
    ["DOGEUSD", "DOGE/USD", "crypto", 0.15, 5, "DOGEUSDT"], ["AVAXUSD", "AVAX/USD", "crypto", 35, 3, "AVAXUSDT"],
    ["LINKUSD", "LINK/USD", "crypto", 15, 3, "LINKUSDT"], ["LTCUSD", "LTC/USD", "crypto", 80, 2, "LTCUSDT"],
    ["DOTUSD", "DOT/USD", "crypto", 6.5, 3, "DOTUSDT"], ["TRXUSD", "TRX/USD", "crypto", 0.13, 5, "TRXUSDT"],
    // Metals
    ["XAUUSD", "Gold", "metals", 2650, 2], ["XAGUSD", "Silver", "metals", 31, 3], ["XPTUSD", "Platinum", "metals", 960, 2],
    // Indices
    ["US30", "Dow 30", "indices", 43000, 1], ["US500", "S&P 500", "indices", 5900, 1],
    ["NAS100", "Nasdaq 100", "indices", 20800, 1], ["GER40", "DAX 40", "indices", 19500, 1],
    ["UK100", "FTSE 100", "indices", 8200, 1], ["JPN225", "Nikkei 225", "indices", 38800, 0],
    ["FRA40", "CAC 40", "indices", 7300, 1], ["AUS200", "ASX 200", "indices", 8300, 1],
    // Energy
    ["USOIL", "WTI Crude", "energy", 70, 2], ["UKOIL", "Brent Crude", "energy", 74, 2], ["NATGAS", "Natural Gas", "energy", 3.1, 3],
  ];

  // per-tick volatility and SL/TP distance ranges (% of price) by category
  const CAT = {
    forex:   { tick: 0.00006, sl: [0.18, 0.55], label: "Forex" },
    crypto:  { tick: 0.00025, sl: [1.2, 3.8],  label: "Crypto" },
    metals:  { tick: 0.00012, sl: [0.45, 1.3], label: "Metals" },
    indices: { tick: 0.0001,  sl: [0.35, 1.0], label: "Index" },
    energy:  { tick: 0.00018, sl: [0.9, 2.4],  label: "Energy" },
  };

  const INST = RAW.map(([sym, name, cat, seed, dp, binance]) => ({
    sym, name, cat, seed, dp, binance, price: seed, open: seed, hist: [], live: false,
  }));
  const BY = Object.fromEntries(INST.map((i) => [i.sym, i]));

  // ---------- Seed real data where possible ----------
  async function seedForex() {
    try {
      const r = await fetch("https://api.frankfurter.dev/v1/latest?base=USD");
      if (!r.ok) return;
      const { rates } = await r.json();
      const usd = { USD: 1, ...rates }; // units of X per 1 USD
      const cross = (a, b) => usd[b] / usd[a]; // price of A in B
      INST.filter((i) => i.cat === "forex").forEach((i) => {
        const a = i.sym.slice(0, 3), b = i.sym.slice(3);
        if (usd[a] && usd[b]) { const v = cross(a, b); i.seed = i.price = i.open = v; i.hist = []; }
      });
    } catch (_) { /* fall back to built-in seeds */ }
  }

  async function pollCrypto(first) {
    const syms = INST.filter((i) => i.binance).map((i) => i.binance);
    const url = "https://api.binance.com/api/v3/ticker/24hr?symbols=" + encodeURIComponent(JSON.stringify(syms));
    try {
      const r = await fetch(url);
      if (!r.ok) throw 0;
      const data = await r.json();
      data.forEach((d) => {
        const i = INST.find((x) => x.binance === d.symbol);
        if (!i) return;
        const p = parseFloat(d.lastPrice);
        if (first || !i.live) { i.hist = []; i.seed = p; }
        i.open = parseFloat(d.openPrice);
        i.price = p; i.live = true;
      });
    } catch (_) {
      await pollCoinGecko(first);
    }
  }

  // Fallback when Binance is geo-blocked: CoinGecko (rate-limited, so throttled to every 30s)
  const GECKO = { BTCUSDT: "bitcoin", ETHUSDT: "ethereum", SOLUSDT: "solana", XRPUSDT: "ripple", BNBUSDT: "binancecoin", ADAUSDT: "cardano",
    DOGEUSDT: "dogecoin", AVAXUSDT: "avalanche-2", LINKUSDT: "chainlink", LTCUSDT: "litecoin", DOTUSDT: "polkadot", TRXUSDT: "tron" };
  let lastGecko = 0;
  async function pollCoinGecko(first) {
    if (!first && Date.now() - lastGecko < 30000) return;
    lastGecko = Date.now();
    try {
      const r = await fetch("https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&include_24hr_change=true&ids=" + Object.values(GECKO).join(","));
      if (!r.ok) return;
      const data = await r.json();
      INST.filter((i) => i.binance).forEach((i) => {
        const d = data[GECKO[i.binance]]; if (!d) return;
        if (first || !i.live) { i.hist = []; i.seed = d.usd; }
        i.price = d.usd; i.open = d.usd / (1 + (d.usd_24h_change || 0) / 100); i.live = true;
      });
    } catch (_) { /* stay simulated */ }
  }

  // ---------- Price engine ----------
  function tickPrices() {
    INST.forEach((i) => {
      const prev = i.price;
      if (i.live) {
        // micro-jitter between real polls so it never looks frozen
        i.price = i.price * (1 + (Math.random() - 0.5) * CAT[i.cat].tick * 0.6);
      } else {
        const vol = CAT[i.cat].tick;
        const revert = (i.seed - i.price) / i.seed * 0.02;
        i.price = i.price * (1 + (Math.random() - 0.5) * 2 * vol + revert);
      }
      i.dir = i.price >= prev ? 1 : -1;
      i.hist.push(i.price);
      if (i.hist.length > 60) i.hist.shift();
    });
  }

  // ---------- Lifecycle ----------
  let started = null;
  const listeners = new Set();
  // start(): seeds real data, then ticks every second and polls crypto every 6s.
  // Safe to call more than once; returns the same promise.
  function start() {
    if (started) return started;
    started = (async () => {
      for (let k = 0; k < 40; k++) tickPrices();
      await Promise.race([Promise.all([seedForex(), pollCrypto(true)]), new Promise((r) => setTimeout(r, 2500))]);
      for (let k = 0; k < 40; k++) tickPrices();
      setInterval(() => { tickPrices(); listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }, 1000);
      setInterval(() => pollCrypto(false), 6000);
    })();
    return started;
  }
  const onTick = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const fmt = (i, v) => Number(v).toLocaleString("en-US", { minimumFractionDigits: i.dp, maximumFractionDigits: i.dp });

  window.BTMarket = { INST, BY, CAT, fmt, tickPrices, seedForex, pollCrypto, start, onTick };
})();
