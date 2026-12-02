/* Bullcrest Trade — homepage plan buttons.
   Keeps each "Fund plan" button pointing at subscribe.html for its plan.
   All account plans are one-time amounts. */
(() => {
  "use strict";
  document.querySelectorAll("a[data-plan]").forEach((a) => {
    a.href = `subscribe.html?plan=${encodeURIComponent(a.dataset.plan)}&period=once`;
  });
})();
