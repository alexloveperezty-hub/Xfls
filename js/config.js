/* Bullcrest Trade — site configuration.
   Paste your Supabase project's values here (Dashboard → Project Settings → API).
   The anon / publishable key is meant to be public; NEVER put the service-role key here. */
window.BT_CONFIG = {
  SUPABASE_URL: "https://juowrtpbinxdspbfzxio.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp1b3dydHBiaW54ZHNwYmZ6eGlvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAzODcsImV4cCI6MjExMTcyNjM4N30.ANnMig45lUypnb8A_QRKNSW0jupqLKVc4GF5OXpsvFQ",
  MIN_PASSWORD: 10,

  // Plans and prices (USD). Single source of truth for subscribe.html.
  // m = monthly, q = quarterly (billed every 3 months), y = yearly. Lifetime is one-time.
  PLANS: {
    starter:  { name: "Starter",  prices: { m: 29,  q: 78,  y: 276  }, features: ["Forex majors & minors", "Up to 6 signals / day", "Email + push alerts", "30-day signal history"] },
    pro:      { name: "Pro",      prices: { m: 79,  q: 213, y: 756  }, features: ["Forex, metals & indices", "Unlimited signals", "Push, email & Telegram", "Trade management updates", "Full signal history"] },
    elite:    { name: "Elite",    prices: { m: 149, q: 402, y: 1428 }, features: ["All markets incl. crypto & energy", "Priority alerts", "Weekly market outlook", "Webhook & API access", "Priority support"] },
    vip:      { name: "VIP Desk", prices: { m: 299, q: 807, y: 2868 }, features: ["Everything in Elite", "Private signal channel", "Monthly 1:1 strategy call", "Custom watchlist coverage"] },
    lifetime: { name: "Lifetime", prices: { once: 1999 },               features: ["Elite features, permanently", "No renewals", "Founding-member badge", "Early access to new markets"] },
  },
  PERIODS: { m: "Monthly", q: "Quarterly", y: "Yearly", once: "One-time" },
};
