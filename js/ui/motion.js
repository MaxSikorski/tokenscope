(function (s) {
  const TS = s.TS;
  const reduced = s.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Guide §5.1: hero entrance, power4.out, 1.2 s, staggered.
  function heroEntrance() {
    const timeline = gsap.timeline({ defaults: { ease: 'power4.out', duration: 1.2 } });
    gsap.set('.hero-label, .hero-title, .hero-subtitle', { opacity: 0, y: 30 });
    timeline.to('.hero-label', { opacity: 1, y: 0, delay: 0.2 })
      .to('.hero-title', { opacity: 1, y: 0 }, '-=0.9')
      .to('.hero-subtitle', { opacity: 1, y: 0 }, '-=0.9');
    return timeline;
  }

  // Guide §5.2: cards fade up as they scroll into view (IntersectionObserver, not ScrollTrigger).
  function scrollReveals() {
    const cards = [...document.querySelectorAll('.tool .card, .explainer-section .card')];
    gsap.set(cards, { opacity: 0, y: 20 });
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target;
        gsap.to(card, { opacity: 1, y: 0, duration: 0.8, ease: 'power4.out',
          delay: Number(card.dataset.delay || 0), clearProps: 'transform' });
        observer.unobserve(card);
      }
    }, { threshold: 0.05 });
    cards.forEach((card, index) => {
      card.dataset.delay = String(Math.min(index, 4) * 0.1);
      observer.observe(card);
    });
  }

  // SPEC §4.3: a short pop when a new token view appears.
  function popIn(elements) {
    if (reduced || !elements.length) return;
    gsap.fromTo(elements, { opacity: 0, scale: 0.85 },
      { opacity: 1, scale: 1, duration: 0.5, ease: 'power4.out', stagger: { amount: 0.35 },
        clearProps: 'opacity,transform' });
  }

  // SPEC §4.3: hovered chips grow slightly.
  function hover(element, on) {
    if (reduced) return;
    gsap.to(element, { scale: on ? 1.04 : 1, duration: 0.2, ease: 'power2.out' });
  }

  // Results: the big number settles in when it changes.
  function settle(element) {
    if (reduced) return;
    gsap.fromTo(element, { opacity: 0.35, y: 6 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power4.out' });
  }

  function fadeIn(element) {
    if (reduced) return;
    gsap.fromTo(element, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power4.out' });
  }

  function start() {
    heroEntrance();
    scrollReveals();
  }

  TS.motion = { reduced, start, popIn, hover, settle, fadeIn };
})(self);
