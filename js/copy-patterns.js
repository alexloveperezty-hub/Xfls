/* Bullcrest Trade — copy-trader patterns.
   A pattern is the ready-made trading behaviour of a copy trader. Admins pick one when
   they create a trader (admin.html); the trade page (js/trade.js) uses it to simulate
   that trader's trades. Each trade is 50/50 buy or sell with no edge, so results go
   up and down like real trading.

     cats       markets it trades (market-engine categories)
     risk       1-7, shown on the card; also scales the simulated stats
     every      seconds between new trades [min, max]
     marginPct  share of the copier's allocation used as margin per trade
     hold       seconds a trade stays open [min, max] (unless SL/TP hits first)

   Changing a pattern here changes every trader that uses it. Keys are stored in
   public.copy_traders.pattern, so rename a key only with a database update. */
(() => {
  "use strict";
  const PATTERNS = {
    forex_intraday:    { label: "Forex intraday",          summary: "Intraday trades on forex majors",          cats: ["forex"],                     risk: 3, every: [45, 110],  marginPct: 0.08, hold: [90, 400] },
    metals_swing:      { label: "Metals & indices swing",  summary: "Longer holds on gold, silver and indices", cats: ["metals", "indices"],         risk: 4, every: [80, 180],  marginPct: 0.10, hold: [240, 900] },
    crypto_momentum:   { label: "Crypto momentum",         summary: "Momentum trades on major coins",           cats: ["crypto"],                    risk: 6, every: [40, 100],  marginPct: 0.15, hold: [90, 500] },
    macro_diversified: { label: "Diversified, low risk",   summary: "Diversified, few trades, small size",      cats: ["forex", "metals", "energy"], risk: 2, every: [120, 260], marginPct: 0.05, hold: [300, 1200] },
    energy_swing:      { label: "Energy (oil & gas)",      summary: "Crude oil and natural gas",                cats: ["energy"],                    risk: 5, every: [70, 160],  marginPct: 0.10, hold: [150, 600] },
    fast_scalper:      { label: "Fast scalper",            summary: "Quick in-and-out on forex and indices",    cats: ["forex", "indices"],          risk: 5, every: [25, 60],   marginPct: 0.06, hold: [40, 160] },
    index_trader:      { label: "Stock indices",           summary: "Day trades on US, European and Asian indices", cats: ["indices"],              risk: 4, every: [60, 150],  marginPct: 0.08, hold: [120, 600] },
    gold_specialist:   { label: "Gold & metals",           summary: "Gold, silver and platinum, medium holds",  cats: ["metals"],                    risk: 3, every: [70, 160],  marginPct: 0.07, hold: [180, 700] },
  };
  const DEFAULT = "forex_intraday";
  const MAX_OPEN = 3;              // a trader never has more than this many copied trades open per user
  const CAT_NAME = { forex: "Forex", metals: "Metals", indices: "Indices", energy: "Energy", crypto: "Crypto" };

  const get = (key) => PATTERNS[key] || PATTERNS[DEFAULT];

  // Stable pseudo-random numbers from a string, so a trader's simulated stats never change.
  function seeded(str) {
    let h = 2166136261;
    for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  }
  // Simulated track record for a trader id + risk (same numbers the hardcoded traders had).
  function stats(id, risk) {
    const r = seeded(id);
    return {
      ret: +((r() * 30 - 7) * (risk / 4)).toFixed(1),   // 90-day return, can be negative
      win: Math.round(44 + r() * 17),
      dd: +(3 + r() * 6 * risk).toFixed(1),
      trades: Math.round(40 + r() * 260),
      copiers: Math.round(20 + r() * 900),
    };
  }

  const dur = (s) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
  // Plain-language description of what a pattern does (for the admin form).
  function describe(key) {
    const p = get(key);
    return [
      ["Markets", p.cats.map((c) => CAT_NAME[c] || c).join(", ")],
      ["New trade", `every ${dur(p.every[0])} – ${dur(p.every[1])}`],
      ["Holds", `${dur(p.hold[0])} – ${dur(p.hold[1])}, or until stop loss / take profit`],
      ["Size", `${Math.round(p.marginPct * 100)}% of the copier's allocation per trade, max ${MAX_OPEN} open`],
      ["Risk", `${p.risk} of 7`],
    ];
  }

  window.BTCopy = { PATTERNS, DEFAULT, MAX_OPEN, get, stats, describe };
})();
