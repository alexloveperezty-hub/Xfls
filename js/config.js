/* Bullcrest Trade — site configuration.
   Paste your Supabase project's values here (Dashboard → Project Settings → API).
   The anon / publishable key is meant to be public; NEVER put the service-role key here. */
window.BT_CONFIG = {
  SUPABASE_URL: "https://juowrtpbinxdspbfzxio.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp1b3dydHBiaW54ZHNwYmZ6eGlvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAzODcsImV4cCI6MjExMTcyNjM4N30.ANnMig45lUypnb8A_QRKNSW0jupqLKVc4GF5OXpsvFQ",
  MIN_PASSWORD: 10,

  // Deposit receiving addresses. Add one entry per supported asset/network pair.
  // Example shape: { asset: "USDT", network: "TRC20", network_label: "TRON (TRC20)", address: "YOUR_REAL_RECEIVING_ADDRESS" }
  // Do not use withdrawal testnet examples as deposit addresses.
  DEPOSIT_WALLETS: [
    {
      asset: "BTC",
      network: "BITCOIN",
      network_label: "Bitcoin",
      address: "bc1q50z9ua80nn2y85dre6y6ucvgf3c6q9pgej5ahn",
    },
    {
      asset: "USDT",
      network: "TRC20",
      network_label: "TRON (TRC20)",
      address: "TW9rjivivxnqgMDKKbyLUbPemTdFFbLs1o",
    },
    {
      asset: "SOL",
      network: "SOLANA",
      network_label: "Solana",
      address: "YE7JK2YAogm5cAEPmEDdfa7k8xCqrcUwLr1iAUJtphR",
    },
    {
      asset: "ETH",
      network: "ERC20",
      network_label: "Ethereum (ERC20)",
      address: "0x1a41dBb88a11537363CF621d121687a6231aD267",
    },
    {
      asset: "BNB",
      network: "BEP20",
      network_label: "BNB Smart Chain (BEP20)",
      address: "0x1a41dBb88a11537363CF621d121687a6231aD267",
    },
  ],

  // Account plans (USD, one-time funding amount). Single source of truth for subscribe.html.
  PLANS: {
    bronze:  { name: "Bronze",              prices: { once: 1000 },   features: ["200+ pairs", "Leverage up to 1:500", "Spreads from 1.2 pips"] },
    silver:  { name: "Silver",              prices: { once: 5000 },   features: ["300+ pairs", "Leverage up to 1:500", "Spreads from 0.8 pips"] },
    gold:    { name: "Gold",                prices: { once: 10000 },  features: ["400+ pairs", "No swap fees", "Leverage up to 1:500", "Spreads from 0.8 pips"] },
    premium: { name: "Premium",             prices: { once: 50000 },  features: ["500+ pairs", "No swap fees", "Leverage up to 1:500", "Spreads from 0.3 pips"] },
    vip:     { name: "VIP Trading Ultimate", prices: { once: 150000 }, features: ["Everything in Premium"] },
  },
  PERIODS: { m: "Monthly", q: "Quarterly", y: "Yearly", once: "One-time" },
};
