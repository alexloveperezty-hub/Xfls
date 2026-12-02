/* Bullcrest Trade — test-project banner.
   Loaded first, in <head>, on every page. Pins a notice to the bottom of the
   viewport, carries its own styles (works even if styles.css fails), pads the
   page so nothing is hidden behind it, and puts itself back if removed. */
(() => {
  "use strict";
  const ID = "bt-test-banner";
  const DEFAULT_TEXT = "<strong>TEST SITE</strong> &mdash; This is a test project. All signals, prices, results and testimonials are made up. Not financial advice; no real services are offered.";
  // Pages can pick a variant with <html data-banner="demo">.
  const VARIANTS = {
    demo: "<strong>DEMO TRADING</strong> &mdash; Practice account with virtual money for training only. No real funds or trades. Withdrawals are simulated: nothing is ever sent to any wallet, and nothing can be deposited. Test project; not financial advice.",
  };
  const TEXT = VARIANTS[document.documentElement.dataset.banner] || DEFAULT_TEXT;

  const css =
    "#" + ID + "{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;background:#f5b942;color:#1a1300;" +
    "font:500 13.5px/1.4 'IBM Plex Sans','Segoe UI',system-ui,sans-serif;text-align:center;padding:8px 16px;" +
    "box-shadow:0 -2px 8px rgba(0,0,0,.15);display:block!important;visibility:visible!important;opacity:1!important}" +
    "#" + ID + " strong{letter-spacing:.08em;font-weight:700}" +
    "@media (max-width:560px){#" + ID + "{font-size:12.5px}}";

  function build() {
    const el = document.createElement("div");
    el.id = ID;
    el.setAttribute("role", "note");
    el.innerHTML = TEXT;
    return el;
  }

  function pad() {
    const el = document.getElementById(ID);
    if (el) document.body.style.paddingBottom = el.offsetHeight + "px";
  }

  function ensure() {
    if (!document.getElementById(ID + "-css")) {
      const s = document.createElement("style");
      s.id = ID + "-css";
      s.textContent = css;
      document.head.appendChild(s);
    }
    if (!document.getElementById(ID)) document.body.appendChild(build());
    pad();
  }

  function start() {
    ensure();
    new MutationObserver(ensure).observe(document.body, { childList: true });
    new MutationObserver(ensure).observe(document.head, { childList: true });
    addEventListener("resize", pad);
  }

  window.BT_TEST_BANNER = true;
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
