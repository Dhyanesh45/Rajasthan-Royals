/* Halla BOL motion layer: entrance sequence, strip reveals, text wipes, count-ups, scroll reveals.
   Presentation only. It reads what app.js has already rendered and never computes or changes a value:
   a count-up always finishes on the exact string the dashboard printed.
   Everything is skipped under prefers-reduced-motion, and simplified on small screens.
   Easing and timings follow one motion language (see the brief): no bounce, no scale, transform/opacity/clip/mask only. */
(function () {
  if (typeof window === "undefined") return;
  const EASE = { out: "cubic-bezier(0.25, 0.6, 0.3, 1)", reveal: "cubic-bezier(0.3, 0, 0.2, 1)", inOut: "cubic-bezier(0.45, 0, 0.35, 1)" };
  const mq = (q) => window.matchMedia(q).matches;
  const reduced = () => mq("(prefers-reduced-motion: reduce)");
  const lite = () => mq("(max-width: 720px)");
  const english = () => (document.documentElement.lang || "en") === "en";
  let booting = true;                       // until the intro runs, renders behind the loader are not animated

  // strip reveal needs an animatable custom property; without it we fall back to a fade
  let stripOK = false;
  try {
    if (window.CSS && CSS.registerProperty) {
      CSS.registerProperty({ name: "--mo-p", syntax: "<number>", inherits: false, initialValue: "1" });
    }
    stripOK = !!(window.CSS && CSS.supports && CSS.supports("mask-image", "linear-gradient(#000, #000)") && CSS.registerProperty);
  } catch (e) { stripOK = !!(window.CSS && CSS.registerProperty); }   // already registered: fine

  /* ---------------------------------------------------------------- primitives */
  function fadeUp(el, { delay = 0, dur = 380, y = 8 } = {}) {
    if (!el || reduced() || !el.animate) return null;
    // `translate` (not `transform`) so it composes with transforms the element already has (e.g. the sidebar)
    return el.animate([{ opacity: 0, translate: `0 ${y}px` }, { opacity: 1, translate: "0 0" }],
      { duration: dur, delay, easing: EASE.out, fill: "backwards" });
  }
  function fade(el, { delay = 0, dur = 400 } = {}) {
    if (!el || reduced() || !el.animate) return null;
    return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur, delay, easing: EASE.out, fill: "backwards" });
  }
  /* whole-element wipe from the top edge down: clip-path inset(0 0 100% 0) -> inset(0) */
  function wipe(el, { delay = 0, dur = 460 } = {}) {
    if (!el || reduced() || !el.animate) return null;
    return el.animate([{ clipPath: "inset(0 0 100% 0)", opacity: 0.2 }, { clipPath: "inset(0 0 0 0)", opacity: 1 }],
      { duration: dur, delay, easing: EASE.reveal, fill: "backwards" });
  }
  /* chart sweep: left-to-right clip so bars and lines draw in without changing any value */
  function sweep(el, { delay = 0, dur = 650 } = {}) {
    if (!el || reduced() || !el.animate) return null;
    return el.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
      { duration: dur, delay, easing: EASE.inOut, fill: "backwards" });
  }
  /* strip reveal: content shows through horizontal bands that grow from the top of each band (CSS mask).
     The mask is removed when the animation ends, so nothing stays masked and there is no layout shift. */
  function strip(el, { delay = 0, dur = 560, band = 26 } = {}) {
    if (!el || reduced()) return;
    if (!stripOK) { fade(el, { delay, dur }); return; }
    el.classList.remove("mo-strip"); void el.offsetWidth;
    el.style.setProperty("--mo-band", band + "px");
    el.style.setProperty("--mo-dur", dur + "ms");
    el.style.setProperty("--mo-delay", delay + "ms");
    el.classList.add("mo-strip");
    const done = (e) => { if (e && e.animationName !== "mo-strip") return; el.classList.remove("mo-strip"); el.removeEventListener("animationend", done); };
    el.addEventListener("animationend", done);
    setTimeout(done, delay + dur + 400);       // safety: never leave a mask behind
  }
  /* letter wipe for short headings: one span per character, clip-path inset(0 0 100% 0) -> inset(0),
     about 110 ms per letter with a stagger capped so the whole heading finishes in ~550 ms. Original markup
     is restored afterwards (keeps the DOM clean for the Hindi translator and for screen readers). */
  function chars(el, { delay = 0 } = {}) {
    if (!el || reduced() || lite() || !english()) return fade(el, { delay });
    const text = el.textContent;
    if (!text.trim() || !/^[\x20-\x7E· ]+$/.test(text)) return fade(el, { delay });
    const saved = el.innerHTML, n = text.replace(/\s/g, "").length;
    const st = Math.min(22, Math.max(8, 440 / Math.max(n, 1))), per = 110 * 3.2;   // ~350 ms per letter wipe
    let i = 0;
    const walk = (node) => {
      for (const c of [...node.childNodes]) {
        if (c.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const ch of c.nodeValue) {
            if (/\s/.test(ch)) { frag.appendChild(document.createTextNode(ch)); continue; }
            const s = document.createElement("span"); s.className = "mo-ch"; s.textContent = ch;
            s.style.animationDelay = `${delay + i * st}ms`; s.style.animationDuration = `${per}ms`; i++;
            frag.appendChild(s);
          }
          c.replaceWith(frag);
        } else if (c.nodeType === 1) walk(c);
      }
    };
    el.setAttribute("aria-label", text.trim());
    walk(el);
    setTimeout(() => { if (el.isConnected && el.textContent === text) { el.innerHTML = saved; } el.removeAttribute("aria-label"); },
      delay + i * st + per + 80);
    return null;
  }

  /* ---------------------------------------------------------------- numbers: count to the printed value */
  const LAST = new Map(), RUN = new Map();
  const NUM = /^([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)$/;
  function count(root) {
    if (!root) return;
    root.querySelectorAll("[data-mo-key]").forEach((el) => {
      const key = el.dataset.moKey, final = el.textContent.trim(), m = NUM.exec(final);
      if (booting) return;                                               // behind the loader: the intro counts these
      const prev = LAST.get(key); LAST.set(key, final);
      if (!m || reduced() || prev === final) return;                     // same value: never replay
      const dec = m[3] ? m[3].length - 1 : 0, commas = m[2].includes(","), plus = m[1] === "+", neg = m[1] === "-" || m[1] === "−";
      const to = (neg ? -1 : 1) * parseFloat(m[2].replace(/,/g, "") + (m[3] || ""));
      const pm = prev ? NUM.exec(prev) : null;
      const from = pm ? ((pm[1] === "-" || pm[1] === "−") ? -1 : 1) * parseFloat(pm[2].replace(/,/g, "") + (pm[3] || "")) : 0;
      if (from === to) return;
      const fmt = (v) => {
        let s = Math.abs(v).toFixed(dec);
        if (commas) { const [a, b] = s.split("."); s = a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (b ? "." + b : ""); }
        return (v < 0 ? m[1] || "-" : plus ? "+" : "") + s + m[4];
      };
      cancelAnimationFrame(RUN.get(key));
      const t0 = performance.now(), dur = 620;
      const tick = (t) => {
        if (!el.isConnected) return;
        const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        if (k < 1) { el.textContent = fmt(from + (to - from) * e); RUN.set(key, requestAnimationFrame(tick)); }
        else el.textContent = final;                                   // exact printed value, always
      };
      el.textContent = fmt(from);
      RUN.set(key, requestAnimationFrame(tick));
    });
  }
  function bump(el) {
    if (!el || reduced() || booting || !el.animate) return;
    el.animate([{ opacity: 0.45, translate: "0 3px" }, { opacity: 1, translate: "0 0" }], { duration: 170, easing: EASE.out });
  }

  /* ---------------------------------------------------------------- player feature (spotlight + profile header) */
  const SPOT = new Map();
  function feature(card, key, slot = "spot", force = false) {
    if (!card) return;
    if (!force && SPOT.get(slot) === key) return;                      // same player redrawn (theme, filters): no replay
    SPOT.set(slot, key);
    if (booting && !force) return;
    count(card);
    if (reduced()) return;
    const q = (s) => card.querySelector(s), qa = (s) => [...card.querySelectorAll(s)];
    strip(q(".portrait"), { dur: lite() ? 420 : 560, band: lite() ? 32 : 26 });
    wipe(q(".pname"), { delay: 140, dur: 440 });
    fadeUp(q(".kicker"), { delay: 90, dur: 320, y: 6 });
    fadeUp(q(".pmeta") || q(".meta"), { delay: 220, dur: 340, y: 6 });
    qa(".pm").forEach((el, i) => fadeUp(el, { delay: 300 + i * 70, dur: 360, y: 8 }));
    [q(".spot-note"), q(".pdet"), q(".spot-foot")].forEach((el, i) => fadeUp(el, { delay: 470 + i * 60, dur: 340, y: 6 }));
  }

  /* ---------------------------------------------------------------- panels: tab change + scroll reveals */
  const OBS = new Map();
  function isChart(el) { return el.querySelector && (el.matches(".card") && el.querySelector(".js-plotly-plot, .chart, [id$='_chart']")); }
  function revealChild(el, i, base = 0) {
    if (isChart(el)) { fade(el, { delay: base + i * 45, dur: 260 }); sweep(el.querySelector(".js-plotly-plot") || el, { delay: base + i * 45 + 60 }); }
    else fadeUp(el, { delay: base + i * (lite() ? 25 : 45), dur: lite() ? 260 : 360, y: lite() ? 4 : 8 });
  }
  function reveal(panel, { base = 0 } = {}) {
    if (!panel || reduced() || booting) return;
    const old = OBS.get(panel.id); if (old) old.disconnect();
    const kids = [...panel.children].filter((c) => c.id !== "spot" && c.offsetParent !== null);
    const vh = window.innerHeight, now = [], later = [];
    kids.forEach((c) => (c.getBoundingClientRect().top < vh * 0.96 ? now : later).push(c));
    now.slice(0, 8).forEach((c, i) => revealChild(c, i, base));
    if (!later.length || !("IntersectionObserver" in window)) return;
    later.forEach((c) => c.classList.add("mo-wait"));
    const io = new IntersectionObserver((entries) => {
      let i = 0;
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        en.target.classList.remove("mo-wait"); revealChild(en.target, i++); io.unobserve(en.target);   // once only
      }
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });
    later.forEach((c) => io.observe(c));
    OBS.set(panel.id, io);
  }
  function panel(el) {
    if (!el) return;
    if (reduced() || booting) return;
    fade(el, { dur: 220 });
    reveal(el, { base: 40 });
    count(el);
  }

  /* ---------------------------------------------------------------- tab underline that slides to the active tab */
  let ind = null, ro = null;
  function tabs() {
    const nav = document.getElementById("tabs"); if (!nav) return;
    if (!ind) {
      ind = document.createElement("span"); ind.className = "tab-ind"; ind.setAttribute("aria-hidden", "true");
      nav.appendChild(ind); nav.classList.add("has-ind");
      if ("ResizeObserver" in window) { ro = new ResizeObserver(() => place(false)); nav.querySelectorAll("button").forEach((b) => ro.observe(b)); ro.observe(nav); }
      place(false); return;
    }
    place(true);
  }
  function place(animate) {
    const nav = document.getElementById("tabs"), a = nav && nav.querySelector('button[aria-selected="true"]');
    if (!ind || !a) return;
    if (!animate) ind.classList.add("no-anim");
    ind.style.transform = `translateX(${a.offsetLeft}px) scaleX(${a.offsetWidth})`;
    if (!animate) { void ind.offsetWidth; ind.classList.remove("no-anim"); }
  }

  /* ---------------------------------------------------------------- chat */
  function pop(el, open) {
    if (!el || reduced() || !el.animate) return Promise.resolve();
    const k = [{ opacity: 0, translate: "0 10px" }, { opacity: 1, translate: "0 0" }];
    const a = el.animate(open ? k : k.reverse(), { duration: open ? 240 : 170, easing: open ? EASE.out : EASE.inOut, fill: open ? "none" : "forwards" });
    return a.finished.catch(() => {}).then(() => { if (!open) a.cancel(); });
  }
  function msgs(box) {
    if (!box || reduced()) return;
    [...box.querySelectorAll(".m")].slice(-2).forEach((m, i) => fadeUp(m, { delay: i * 120, dur: 280, y: 6 }));
  }

  /* ---------------------------------------------------------------- first load
     No entrance sequence on the home page (removed at the user's request, 16 Nov): the dashboard appears
     exactly as rendered. We only place the tab underline and remember the values on screen, so a later
     filter change counts from them instead of from zero. Interaction animations stay. */
  function intro() {
    booting = false;
    tabs();
    document.querySelectorAll("[data-mo-key]").forEach((el) => LAST.set(el.dataset.moKey, el.textContent.trim()));
  }

  window.HBMotion = { EASE, reduced, fadeUp, fade, wipe, sweep, strip, chars, count, bump, feature, reveal, panel, tabs, pop, msgs, intro,
    get booting() { return booting; } };
})();
