/* Bullcrest Trade — homepage plan buttons.
   Keeps each "Choose …" button pointing at subscribe.html with the plan and the
   billing period currently selected in the Monthly / Quarterly / Yearly toggle. */
(() => {
  "use strict";
  const billing = document.getElementById("billing");
  let period = "m";

  function update() {
    document.querySelectorAll("a[data-plan]").forEach((a) => {
      const plan = a.dataset.plan;
      const p = plan === "lifetime" ? "once" : period;
      a.href = `subscribe.html?plan=${encodeURIComponent(plan)}&period=${p}`;
    });
  }

  if (billing) billing.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-b]");
    if (!b) return;
    period = b.dataset.b;
    update();
  });
  update();
})();
