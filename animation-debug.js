(() => {
  const attached = new WeakSet();

  function watchFirstJobCard() {
    const card = document.querySelector("#jobList .job-card:first-child");
    if (!card || attached.has(card)) return;
    attached.add(card);

    card.addEventListener("pointerenter", () => {
      requestAnimationFrame(() => {
        const animation = getComputedStyle(card).animationName;
        const active = animation.includes("slide-top-hover");
        console[active ? "info" : "warn"](
          `[مسار] حركة البطاقة عند المرور: ${active ? "تعمل" : "غير مطبّقة"}.`,
          { animation, className: card.className }
        );
      });
    });

    card.addEventListener("animationstart", event => {
      console.info(`[مسار] بدأت الحركة: ${event.animationName}`);
    });

    card.addEventListener("animationcancel", event => {
      console.warn(`[مسار] أُلغيت الحركة: ${event.animationName}`);
    });
  }

  watchFirstJobCard();
  new MutationObserver(watchFirstJobCard).observe(document.querySelector("#jobList"), {
    childList: true
  });
})();
