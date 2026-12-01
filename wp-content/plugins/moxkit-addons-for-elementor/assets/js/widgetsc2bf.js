/* MoxKit Addons for Elementor. No third-party frontend libraries. */
(() => {
  'use strict';
  const initialized = new WeakSet();
  const navigationObserver = 'ResizeObserver' in window ? new ResizeObserver(entries => {
    entries.forEach(({ target }) => target.moxkitResize?.());
  }) : null;
  if (navigationObserver && 'MutationObserver' in window) {
    new MutationObserver(records => records.forEach(record => record.removedNodes.forEach(node => {
      if (!node || node.nodeType !== 1 || node.isConnected) return;
      const observed = '.moxkit-navmenu__container, .moxkit-process-list';
      if (node.matches(observed)) navigationObserver.unobserve(node);
      node.querySelectorAll(observed).forEach(el => navigationObserver.unobserve(el));
    }))).observe(document.documentElement, { childList: true, subtree: true });
  }
  window.addEventListener('resize', () => {
    document.querySelectorAll('.moxkit-navmenu__container').forEach(nav => nav.moxkitResize?.());
    document.querySelectorAll('.moxkit-pfs[data-design=expand]').forEach(pfs => pfs.moxkitWiden?.());
  }, { passive: true });
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // In the editor, controls with CSS selectors restyle the preview without rendering the widget
  // again, so anything a script measured or copied from the styles must be redone when they change.
  const restyled = new Map();
  let restyleObserver = null, restyleTimer = 0;
  function onRestyle(el, redo) {
    const editing = !!(window.elementorFrontend && window.elementorFrontend.isEditMode && window.elementorFrontend.isEditMode());
    if (!editing || !('MutationObserver' in window)) return;
    restyled.set(el, redo);
    if (restyleObserver) return;
    const run = () => restyled.forEach((fn, node) => { if (node.isConnected) fn(); else restyled.delete(node); });
    const queue = () => { clearTimeout(restyleTimer); restyleTimer = setTimeout(run, 120); };
    restyleObserver = new MutationObserver(queue);
    restyleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
    // A new font family arrives after its stylesheet: measure again once it has loaded.
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', queue);
  }
  function clampPercent(n) { return Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0)); }
  function inView(el, cb) {
    if (reduceMotion || !('IntersectionObserver' in window)) { cb(); return; }
    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) { io.disconnect(); cb(); } });
    }, { threshold: 0.35 });
    io.observe(el);
  }
  function fmtNumber(value, decimals) {
    return value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  const COUNTER_EASING = {
    out: p => (p === 1 ? 1 : 1 - Math.pow(2, -10 * p)),
    linear: p => p,
    'in-out': p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    elastic: p => (p === 0 || p === 1 ? p : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * (2 * Math.PI) / 3) + 1),
  };
  function animateCount(el, from, to, decimals, duration, easing, done) {
    const ease = COUNTER_EASING[easing] || COUNTER_EASING.out;
    const start = performance.now();
    (function tick(now) {
      if (!el.isConnected) return;
      const p = Math.min(1, (now - start) / duration);
      el.textContent = fmtNumber(from + (to - from) * ease(p), decimals);
      if (p < 1) requestAnimationFrame(tick); else { el.textContent = fmtNumber(to, decimals); done(); }
    })(start);
  }
  const isDigit = ch => ch >= '0' && ch <= '9';
  const randomDigit = () => String(Math.floor(Math.random() * 10));
  // Split the number into animated parts; a hidden copy keeps it readable for assistive tech.
  function splitNumber(el, text, makePart) {
    const visual = document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    const parts = [...text].map(ch => {
      const part = makePart(ch);
      visual.append(part.node);
      return part;
    });
    const label = document.createElement('span');
    label.className = 'moxkit-sr-only';
    label.textContent = text;
    el.replaceChildren(label, visual);
    return { parts, visual };
  }
  // A clipped column of cells that scrolls to its last cell; used by odometer and slot.
  function digitStrip(ch, cells) {
    const node = document.createElement('span');
    const strip = document.createElement('span');
    node.className = 'moxkit-odo-digit';
    strip.className = 'moxkit-odo-strip';
    cells.forEach(value => {
      const cell = document.createElement('span');
      cell.textContent = value;
      strip.append(cell);
    });
    node.append(strip);
    return { node, strip, index: cells.length - 1, ch };
  }
  function charPart(ch, className, shown = ch) {
    const node = document.createElement('span');
    node.className = className;
    node.textContent = shown;
    return { node, ch };
  }
  function rollStrips(strips, duration, stagger) {
    // Two frames so the strips paint at their first cell before the transition starts.
    requestAnimationFrame(() => requestAnimationFrame(() => strips.forEach(({ strip, index }, i) => {
      strip.style.transitionDuration = duration + 'ms';
      strip.style.transitionDelay = (i * stagger) + 'ms';
      strip.style.transform = `translateY(${-1.1 * index}em)`;
    })));
  }
  function cssSequence(num, text, duration, finish, effect) {
    const { parts } = splitNumber(num, text, ch => charPart(ch, 'moxkit-counter-char is-waiting ' + effect));
    const each = Math.min(700, Math.max(300, duration * 0.4));
    const stagger = parts.length > 1 ? (duration - each) / (parts.length - 1) : 0;
    parts.forEach((p, i) => { p.node.style.animationDuration = each + 'ms'; p.node.style.animationDelay = (i * stagger) + 'ms'; });
    return () => {
      parts.forEach(p => p.node.classList.remove('is-waiting'));
      setTimeout(finish, duration + 50);
    };
  }
  const COUNTER_MODES = {
    // Every digit rolls a full turn plus its value, staggered left to right.
    odometer(num, text, duration, finish) {
      const { parts } = splitNumber(num, text, ch => isDigit(ch)
        ? digitStrip(ch, [...'0123456789', ...'0123456789'.slice(0, Number(ch) + 1)])
        : charPart(ch, 'moxkit-counter-char'));
      const strips = parts.filter(p => p.strip);
      const stagger = Math.min(120, duration / 8);
      return () => { rollStrips(strips, duration, stagger); setTimeout(finish, duration + strips.length * stagger); };
    },
    // Reels of random digits spin and land with a bounce, one after another.
    slot(num, text, duration, finish) {
      const { parts } = splitNumber(num, text, ch => isDigit(ch)
        ? digitStrip(ch, [...Array.from({ length: 18 }, randomDigit), ch])
        : charPart(ch, 'moxkit-counter-char'));
      const strips = parts.filter(p => p.strip);
      strips.forEach(({ strip }) => strip.classList.add('is-slot'));
      const reel = duration * 0.55;
      const stagger = strips.length > 1 ? (duration - reel) / (strips.length - 1) : 0;
      return () => { rollStrips(strips, reel, stagger); setTimeout(finish, duration + 150); };
    },
    // Random digits flicker, then lock into place from left to right.
    scramble(num, text, duration, finish) {
      const { parts } = splitNumber(num, text, ch => charPart(ch, isDigit(ch) ? 'moxkit-counter-char is-scrambling' : 'moxkit-counter-char', isDigit(ch) ? randomDigit() : ch));
      const digits = parts.filter(p => isDigit(p.ch));
      return () => {
        const start = performance.now();
        (function tick(now) {
          if (!num.isConnected) return;
          const elapsed = now - start;
          digits.forEach((p, i) => {
            const locked = elapsed >= duration * (i + 1) / digits.length;
            p.node.textContent = locked ? p.ch : randomDigit();
            p.node.classList.toggle('is-locked', locked);
          });
          if (elapsed < duration) requestAnimationFrame(tick); else finish();
        })(start);
      };
    },
    // Characters are typed one at a time behind a blinking caret.
    typewriter(num, text, duration, finish) {
      const { parts, visual } = splitNumber(num, text, ch => charPart(ch, 'moxkit-counter-char is-hidden'));
      const caret = document.createElement('span');
      caret.className = 'moxkit-counter-caret';
      visual.prepend(caret);
      return () => {
        const step = duration / parts.length;
        parts.forEach((p, i) => setTimeout(() => { p.node.classList.remove('is-hidden'); p.node.after(caret); }, step * (i + 1)));
        setTimeout(finish, duration + 500);
      };
    },
    // Each character rises in sequence with a small overshoot.
    wave: (num, text, duration, finish) => cssSequence(num, text, duration, finish, 'is-wave'),
    // Each character flips down into place like a split-flap board.
    flip: (num, text, duration, finish) => cssSequence(num, text, duration, finish, 'is-flip'),
    // Each character sharpens out of a heavy blur, one after another.
    blur: (num, text, duration, finish) => cssSequence(num, text, duration, finish, 'is-blur'),
    // Each character drops in from above and bounces to rest.
    drop: (num, text, duration, finish) => cssSequence(num, text, duration, finish, 'is-drop'),
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
    return el;
  }
  // Rounded orthogonal path through the given corner points.
  function roundedPath(points, radius) {
    let d = `M${points[0][0]},${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [px, py] = points[i - 1], [x, y] = points[i], [nx, ny] = points[i + 1];
      const r = Math.max(0, Math.min(radius, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2));
      const inX = x - Math.sign(x - px) * r, inY = y - Math.sign(y - py) * r;
      const outX = x + Math.sign(nx - x) * r, outY = y + Math.sign(ny - y) * r;
      d += ` L${inX},${inY} Q${x},${y} ${outX},${outY}`;
    }
    const last = points[points.length - 1];
    return d + ` L${last[0]},${last[1]}`;
  }
  // Draw the connectors that carry the flow from the end of one row to the start of the next.
  function drawWrapLines(process, rows, mode) {
    const box = process.getBoundingClientRect();
    const style = getComputedStyle(process);
    const offset = parseFloat(style.getPropertyValue('--moxkit-connector-offset')) || 0;
    const width = parseFloat(style.getPropertyValue('--moxkit-connector-width')) || 2;
    const speed = parseFloat(style.getPropertyValue('--moxkit-line-speed')) || 2.4;
    const anim = process.dataset.lineAnim || 'none';
    const lineStyle = anim === 'flow' && process.dataset.line === 'solid' ? 'dashed' : process.dataset.line;
    const svg = svgEl('svg', { class: 'moxkit-process-wraps', width: box.width, height: box.height, viewBox: `0 0 ${box.width} ${box.height}`, 'aria-hidden': 'true', focusable: 'false' });
    const rel = r => ({ left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top, cx: (r.left + r.right) / 2 - box.left, cy: (r.top + r.bottom) / 2 - box.top });
    for (let i = 0; i < rows.length - 1; i++) {
      const from = rows[i].items[rows[i].items.length - 1], to = rows[i + 1].items[0];
      const a = rel(from.querySelector('.moxkit-process-marker').getBoundingClientRect());
      const b = rel(to.querySelector('.moxkit-process-marker').getBoundingClientRect());
      const fromStep = rel(from.getBoundingClientRect());
      const rowBottom = Math.max(...rows[i].items.map(step => rel(step.getBoundingClientRect()).bottom));
      const nextTop = Math.min(...rows[i + 1].items.map(step => rel(step.getBoundingClientRect()).top));
      let points;
      if (mode === 'snake') {
        // Rows alternate direction, so the next step sits under this one: U-turn on the outer side.
        const right = from.classList.contains('is-reversed') === false;
        const edge = right ? fromStep.right : fromStep.left;
        const startX = right ? a.right + offset : a.left - offset, endX = right ? b.right + offset : b.left - offset;
        points = [[startX, a.cy], [edge, a.cy], [edge, b.cy], [endX, b.cy]];
      } else {
        // Out to the row edge, down into the row gap, across, then down into the next marker.
        const edge = fromStep.right, gapY = (rowBottom + nextTop) / 2;
        points = [[a.right + offset, a.cy], [edge, a.cy], [edge, gapY], [b.cx, gapY], [b.cx, b.top - offset]];
      }
      const d = roundedPath(points, 22);
      const group = svgEl('g', { class: 'moxkit-process-wrap', style: `--moxkit-i:${Number(from.style.getPropertyValue('--moxkit-i')) || 0}` });
      const base = svgEl('path', { d, class: 'moxkit-process-wrap-base' });
      if (lineStyle === 'dashed') base.setAttribute('stroke-dasharray', `${width * 4} ${width * 3}`);
      if (lineStyle === 'dotted') base.setAttribute('stroke-dasharray', `0 ${width * 3}`);
      group.append(base);
      svg.append(group);
      const length = base.getTotalLength();
      group.style.setProperty('--len', length);
      group.style.setProperty('--period', lineStyle === 'dotted' ? width * 3 : width * 7);
      if (reduceMotion) continue;
      if (anim === 'beam' || anim === 'draw') {
        const overlay = svgEl('path', { d, class: `moxkit-process-wrap-${anim}` });
        if (anim === 'beam') { const seg = Math.min(90, length * 0.3); overlay.style.setProperty('--seg', seg); overlay.setAttribute('stroke-dasharray', `${seg} ${length + seg}`); }
        else overlay.setAttribute('stroke-dasharray', `${length} ${length}`);
        group.append(overlay);
      }
      if (anim === 'dot') {
        const dot = svgEl('circle', { r: Math.max(4, width * 2), class: 'moxkit-process-wrap-dot' });
        dot.append(svgEl('animateMotion', { dur: `${speed * 1.5}s`, repeatCount: 'indefinite', path: d }));
        group.append(dot);
      }
    }
    process.append(svg);
  }
  // Group a horizontal Process into rows, reverse alternate rows for the snake path, and mark row edges.
  function layoutProcess(process) {
    const list = process.querySelector(':scope > .moxkit-process-list');
    if (!list) return;
    const steps = [...list.children];
    const mode = process.dataset.wrap || 'return';
    process.querySelector(':scope > .moxkit-process-wraps')?.remove();
    steps.forEach(step => {
      step.classList.remove('is-row-start', 'is-row-end', 'is-reversed');
      step.style.gridRow = step.style.gridColumn = '';
    });
    const rows = [];
    steps.forEach(step => {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row.top - step.offsetTop) < 2) row.items.push(step);
      else rows.push({ top: step.offsetTop, items: [step] });
    });
    const stacked = rows.length > 1 && rows.every(row => row.items.length === 1);
    process.classList.toggle('is-stacked', stacked);
    if (stacked || rows.length < 2) return;
    const cols = rows[0].items.length;
    rows.forEach((row, r) => row.items.forEach((step, k) => {
      if (mode === 'snake') {
        step.style.gridRow = String(r + 1);
        step.style.gridColumn = String(r % 2 ? cols - k : k + 1);
        if (r % 2) step.classList.add('is-reversed');
      }
      if (k === 0 && r > 0) step.classList.add('is-row-start');
      if (k === row.items.length - 1 && r < rows.length - 1) step.classList.add('is-row-end');
    }));
    if (mode !== 'fade') drawWrapLines(process, rows, mode);
  }
  // Ink bleed & liquify reveals for Advanced Image, inspired by Ryan Yu's "Ink Transition" pen.
  // Both are procedural (SVG turbulence), so no sprite sheet or remote asset is needed.
  let inkSeed = 0;
  // The Reveal duration setting, else the effect's own default from the stylesheet, else 1.8 s.
  function revealDuration(el) {
    const style = getComputedStyle(el);
    const raw = style.getPropertyValue('--moxkit-aimg-reveal-dur').trim() || style.getPropertyValue('--moxkit-aimg-reveal-def').trim();
    const ms = parseFloat(raw) * (raw.endsWith('ms') ? 1 : raw.endsWith('s') ? 1000 : 1);
    return Number.isFinite(ms) && ms > 0 ? ms : 1800;
  }
  // Wipe, iris, diamond and curtain are clip-path transitions in the stylesheet; JS only times the settle zoom.
  function clipReveal(aimg) {
    aimg.classList.add('is-revealed', 'is-settling');
    setTimeout(() => aimg.classList.remove('is-settling'), revealDuration(aimg) + 50);
  }
  // Blinds, tiles and brush strokes: an animated SVG mask on the frame while the picture settles from a zoom.
  function maskReveal(aimg, build) {
    const frame = aimg.querySelector('.moxkit-aimg-frame');
    if (!frame) { aimg.classList.add('is-revealed'); return; }
    const duration = revealDuration(aimg);
    setMask(frame, build(duration, aimg.getAttribute('data-reveal-dir') || 'left', (++inkSeed % 97) + 1));
    aimg.classList.add('is-revealed', 'is-settling');
    setTimeout(() => {
      setMask(frame, '');
      aimg.classList.remove('is-settling');
    }, duration + 80);
  }
  const svgMask = (body, defs = '') => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'><!--${Date.now()}--><defs>${defs}</defs>${body}</svg>`)}")`;
  const smil = (attr, from, to, dur, begin) => `<animate attributeName='${attr}' values='${from};${to}' calcMode='spline' keyTimes='0;1' keySplines='.65 0 .35 1' dur='${(dur / 1000).toFixed(2)}s' begin='${(begin / 1000).toFixed(2)}s' fill='freeze'/>`;
  // Eight slats that each open from one side, one after another in the reveal direction.
  function blindsMask(duration, dir) {
    const n = 8, across = dir === 'left' || dir === 'right', size = 100 / n, dur = duration * 0.5;
    return svgMask(`<g shape-rendering='crispEdges'>${Array.from({ length: n }, (_, i) => {
      const k = dir === 'right' || dir === 'up' ? n - 1 - i : i, pos = (k * size).toFixed(2), begin = i * (duration - dur) / (n - 1);
      const grow = dir === 'right' || dir === 'up' ? [`${(+pos + size).toFixed(2)}`, pos] : [pos, pos];
      return across
        ? `<rect x='${grow[0]}' y='0' width='0' height='100' fill='#fff'>${smil('width', 0, size + 1, dur, begin)}${smil('x', grow[0], grow[1], dur, begin)}</rect>`
        : `<rect x='0' y='${grow[0]}' width='100' height='0' fill='#fff'>${smil('height', 0, size + 1, dur, begin)}${smil('y', grow[0], grow[1], dur, begin)}</rect>`;
    }).join('')}</g>`);
  }
  // A 6 by 6 mosaic; every tile grows from its own centre in a random order.
  function tilesMask(duration, dir, seed) {
    let rnd = seed * 7919;
    const rand = () => ((rnd = (rnd * 16807) % 2147483647) - 1) / 2147483646;
    const n = 6, size = 100 / n, dur = duration * 0.4;
    let body = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const cx = (x + 0.5) * size, cy = (y + 0.5) * size, begin = rand() * (duration - dur), s = size + 1;
      body += `<rect x='${cx.toFixed(2)}' y='${cy.toFixed(2)}' width='0' height='0' fill='#fff'>${smil('x', cx.toFixed(2), (cx - s / 2).toFixed(2), dur, begin)}${smil('y', cy.toFixed(2), (cy - s / 2).toFixed(2), dur, begin)}${smil('width', 0, s.toFixed(2), dur, begin)}${smil('height', 0, s.toFixed(2), dur, begin)}</rect>`;
    }
    return svgMask(`<g shape-rendering='crispEdges'>${body}</g>`);
  }
  // Four wide paint strokes laid back and forth across the frame, with bristle-rough edges.
  function brushMask(duration, dir, seed) {
    const across = dir === 'left' || dir === 'right', n = 4, dur = duration * 0.34, step = (duration * 0.9 - dur) / (n - 1);
    let body = '';
    for (let i = 0; i < n; i++) {
      const lane = (i + 0.5) * (100 / n), wobble = i % 2 ? 4 : -4;
      // The first stroke starts at the reveal side; the next ones come back the other way.
      const forward = (dir === 'left' || dir === 'down') === (i % 2 === 0);
      const a = forward ? -10 : 110, b = forward ? 110 : -10, m1 = forward ? 30 : 70, m2 = forward ? 70 : 30;
      const d = across ? `M${a} ${lane} C${m1} ${lane + wobble} ${m2} ${lane - wobble} ${b} ${lane}` : `M${lane} ${a} C${lane + wobble} ${m1} ${lane - wobble} ${m2} ${lane} ${b}`;
      body += `<path d='${d}' pathLength='1' stroke-dasharray='1 1' stroke-dashoffset='1'>${smil('stroke-dashoffset', 1, 0, dur, i * step)}</path>`;
    }
    const filter = `<filter id='b' x='-10%' y='-10%' width='120%' height='120%'><feTurbulence type='fractalNoise' baseFrequency='0.9 0.08' numOctaves='2' seed='${seed}'/><feDisplacementMap in='SourceGraphic' scale='7' xChannelSelector='R' yChannelSelector='G'/></filter>`;
    return svgMask(`<g filter='url(#b)' fill='none' stroke='#fff' stroke-width='${100 / n + 12}' stroke-linecap='round'>${body}</g><rect width='100' height='100' fill='#fff' opacity='0'><set attributeName='opacity' to='1' begin='${(duration * 0.97 / 1000).toFixed(2)}s' fill='freeze'/></rect>`, filter);
  }
  // An animated SVG mask: a ragged ink blot grows from the centre while small splatters bloom around it.
  // reach scales the blot; ~0.8 covers the frame's corners right at the end of the timeline.
  // Each call returns a unique document so every image starts its own timeline.
  function inkMask(duration, delay, reach) {
    const seed = (++inkSeed % 97) + 1;
    const d = (duration / 1000).toFixed(2), b = (delay / 1000).toFixed(2);
    const grow = (cx, cy, to, dur, begin) => `<circle cx='${cx}' cy='${cy}' r='0'><animate attributeName='r' values='0;${to}' keyTimes='0;1' calcMode='spline' keySplines='.45 0 .2 1' dur='${dur}s' begin='${begin}s' fill='freeze'/></circle>`;
    const splats = [[22, 30, 12], [78, 26, 10], [70, 78, 14], [26, 74, 9], [50, 14, 8]]
      .map(([x, y, r], i) => grow(x, y, r * reach, (d * 0.55).toFixed(2), (+b + d * (0.12 + i * 0.07)).toFixed(2))).join('');
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'><!--${seed}-${Date.now()}--><defs><filter id='k' x='-30%' y='-30%' width='160%' height='160%'><feTurbulence type='fractalNoise' baseFrequency='0.045' numOctaves='3' seed='${seed}'/><feDisplacementMap in='SourceGraphic' scale='22' xChannelSelector='R' yChannelSelector='G'/></filter></defs><g filter='url(#k)' fill='#fff'>${grow(50, 50, 95 * reach, d, b)}${splats}</g></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  function setMask(el, value) {
    el.style.webkitMaskImage = el.style.maskImage = value;
    el.style.webkitMaskSize = el.style.maskSize = value === '' ? '' : '100% 100%';
    el.style.webkitMaskRepeat = el.style.maskRepeat = value === '' ? '' : 'no-repeat';
  }
  function inkReveal(aimg) {
    const frame = aimg.querySelector('.moxkit-aimg-frame');
    const img = frame && frame.querySelector('img');
    if (!img) { aimg.classList.add('is-revealed'); return; }
    const duration = revealDuration(aimg);
    // Ink spreads first on the frame; the picture follows a moment later through a slightly smaller blot.
    setMask(frame, inkMask(duration * 0.55, 0, 0.9));
    setMask(img, inkMask(duration * 0.65, duration * 0.35, 0.78));
    aimg.classList.add('is-inking', 'is-revealed');
    setTimeout(() => {
      setMask(frame, ''); setMask(img, '');
      aimg.classList.remove('is-inking');
    }, duration * 1.25);
  }
  function liquifyReveal(aimg) {
    const img = aimg.querySelector('.moxkit-aimg-frame img');
    if (!img) { aimg.classList.add('is-revealed'); return; }
    const id = 'moxkit-liquify-' + (++inkSeed);
    const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    holder.setAttribute('aria-hidden', 'true');
    holder.setAttribute('focusable', 'false');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    holder.innerHTML = `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.015" numOctaves="3" result="warp"/><feDisplacementMap in="SourceGraphic" in2="warp" scale="0" xChannelSelector="R" yChannelSelector="B"/></filter>`;
    aimg.appendChild(holder);
    const map = holder.querySelector('feDisplacementMap');
    const from = Math.max(120, img.getBoundingClientRect().width * 0.6);
    const duration = revealDuration(aimg);
    img.style.filter = `url(#${id})`;
    aimg.classList.add('is-liquifying', 'is-revealed');
    const start = performance.now();
    (function tick(now) {
      const p = Math.min(1, (now - start) / duration);
      map.setAttribute('scale', (from * Math.pow(1 - p, 4)).toFixed(1));
      img.style.opacity = String(Math.min(1, p * 2.5));
      if (p < 1 && aimg.isConnected) { requestAnimationFrame(tick); return; }
      img.style.filter = ''; img.style.opacity = '';
      holder.remove();
      aimg.classList.remove('is-liquifying');
    })(start);
  }
  // Liquid swirl reveal, after Creative Ocean's "Liquid mask" pen: broken rings swirl in from the centre and
  // thicken until they cover the frame. Drawn here as an animated SVG mask instead of the pen's sprite sheet.
  // stepped plays it in short held frames like a hand-drawn loop; reach scales the rings (1 covers the corners).
  function swirlMask(duration, delay, seed, stepped) {
    const d = duration / 1000, b = delay / 1000;
    let rnd = seed * 7919;
    const rand = () => ((rnd = (rnd * 16807) % 2147483647) - 1) / 2147483646;
    const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // One SMIL animation between two numbers (or two number lists); stepped mode samples the eased
    // curve into held frames, about 12 per second.
    const anim = (attr, from, to, dur, begin, type) => {
      const head = type ? `<animateTransform attributeName='transform' type='${type}'` : `<animate attributeName='${attr}'`;
      const lerp = t => [].concat(from).map((v, k) => v + ([].concat(to)[k] - v) * t);
      const fmt = t => type ? `${lerp(t)[0].toFixed(1)} 50 50` : lerp(t).map(v => v.toFixed(2)).join(' ');
      if (!stepped) return `${head} values='${fmt(0)};${fmt(1)}' calcMode='spline' keyTimes='0;1' keySplines='.65 0 .35 1' dur='${dur.toFixed(2)}s' begin='${begin.toFixed(2)}s' fill='freeze'/>`;
      const n = Math.max(3, Math.round(dur * 12));
      const values = Array.from({ length: n + 1 }, (_, i) => fmt(ease(i / n))).join(';');
      return `${head} values='${values}' calcMode='discrete' dur='${dur.toFixed(2)}s' begin='${begin.toFixed(2)}s' fill='freeze'/>`;
    };
    // Rings start from the centre outwards and all close up (wider strokes, shrinking gaps) by 92% of the run.
    const rings = [], count = 14, gap = 5.4, end = b + d * 0.92;
    for (let i = 0; i < count; i++) {
      const r = 3 + i * gap, c = 2 * Math.PI * r, parts = 1 + Math.floor(rand() * 3);
      const dash = (c / parts) * (0.35 + rand() * 0.4), space = c / parts - dash;
      const start = b + d * (0.02 + 0.45 * (i / count) + rand() * 0.05);
      const dur = Math.min(d * (0.38 + rand() * 0.12), end - start);
      const offset = rand() * c;
      rings.push(`<circle cx='50' cy='50' r='${r.toFixed(1)}' stroke-dasharray='${dash.toFixed(1)} ${space.toFixed(1)}' stroke-width='0'>`
        + anim('stroke-width', 0, gap * 1.3, dur, start)
        + anim('stroke-dasharray', [dash, space], [c / parts, 0], dur, start)
        + anim('stroke-dashoffset', offset, offset - c * (0.25 + rand() * 0.2), dur, start) + '</circle>');
    }
    const blobs = [[47, 44, 4], [56, 55, 3], [41, 58, 2.5], [60, 40, 2]].map(([x, y, s], i) =>
      `<ellipse cx='${x}' cy='${y}' rx='0' ry='0'>${anim('rx', 0, s * 1.6, d * 0.4, b + d * 0.03 * i)}${anim('ry', 0, s, d * 0.4, b + d * 0.03 * i)}</ellipse>`).join('');
    const boil = stepped ? `<animate attributeName='seed' values='${Array.from({ length: 12 }, (_, i) => seed + i).join(';')}' calcMode='discrete' dur='${(d / 3).toFixed(2)}s' begin='${b.toFixed(2)}s' repeatCount='3'/>` : '';
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='xMidYMid slice'><!--${seed}-${Date.now()}--><defs><filter id='s' x='-20%' y='-20%' width='140%' height='140%'><feTurbulence type='fractalNoise' baseFrequency='0.05' numOctaves='2' seed='${seed}'>${boil}</feTurbulence><feDisplacementMap in='SourceGraphic' scale='8' xChannelSelector='R' yChannelSelector='G'/></filter></defs>`
      + `<g filter='url(#s)' fill='#fff'><g fill='none' stroke='#fff' stroke-linecap='round'>${anim('', -160, 0, d * 0.9, b, 'rotate')}${rings.join('')}</g>${blobs}</g>`
      + `<rect width='100' height='100' fill='#fff' opacity='0'><set attributeName='opacity' to='1' begin='${(b + d * 0.96).toFixed(2)}s' fill='freeze'/></rect></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  // Film bulge: the frame grows a little and a clip-path keeps its outline on the
  // original box, except near the cursor, where the edge swells out and ripples.
  function bulgeHover(aimg) {
    const frame = aimg.querySelector('.moxkit-aimg-frame');
    if (!frame) return;
    let on = 0, power = 0, raf = 0, last = 0, size = 10, tau = 125;
    let tx = 0.5, ty = 0.5, mx = 0.5, my = 0.5;
    const reset = () => { frame.style.clipPath = ''; frame.style.scale = ''; };
    const draw = now => {
      const dt = Math.min(64, now - (last || now));
      last = now;
      power += ((on ? 1 : 0) - power) * (1 - Math.exp(-dt / tau));
      const follow = 1 - Math.exp(-dt / 90);
      mx += (tx - mx) * follow;
      my += (ty - my) * follow;
      if (!on && power < 0.004) { reset(); raf = 0; last = 0; return; }
      const w = frame.offsetWidth, h = frame.offsetHeight;
      if (!w || !h) { raf = requestAnimationFrame(draw); return; }
      const amp = size * power;
      const s = 1 + 2 * size / Math.min(w, h) * power;
      const ix = w * (s - 1) / 2 / s, iy = h * (s - 1) / 2 / s;
      const cx = mx * w, cy = my * h, sigma = 0.22 * Math.max(w, h);
      const step = Math.max(8, Math.round(Math.max(w, h) / 70));
      const swell = (along, perp, span, t) => {
        const near = Math.exp(-(along * along) / (2 * sigma * sigma)) * (0.35 + 0.65 * Math.max(0, 1 - perp / span));
        const wave = Math.sin(along * 0.031 + t * 0.003) * 0.65 + Math.sin(along * 0.083 - t * 0.005) * 0.35;
        return Math.max(0, Math.min(amp, amp * near + wave * (0.35 + 0.05 * size) * power)) / s;
      };
      const pts = [];
      const push = (x, y) => pts.push(x.toFixed(1) + 'px ' + y.toFixed(1) + 'px');
      for (let x = 0; x < w; x += step) push(ix + x * (1 - 2 * ix / w), iy - swell(x - cx, cy, h, now));
      for (let y = 0; y < h; y += step) push(w - ix + swell(y - cy, w - cx, w, now + 900), iy + y * (1 - 2 * iy / h));
      for (let x = w; x > 0; x -= step) push(ix + x * (1 - 2 * ix / w), h - iy + swell(x - cx, h - cy, h, now + 1800));
      for (let y = h; y > 0; y -= step) push(ix - swell(y - cy, cx, w, now + 2700), iy + y * (1 - 2 * iy / h));
      frame.style.scale = s.toFixed(4);
      frame.style.clipPath = 'polygon(' + pts.join(',') + ')';
      raf = requestAnimationFrame(draw);
    };
    const aim = event => {
      const r = frame.getBoundingClientRect();
      if (!r.width || !r.height) return;
      tx = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
      ty = Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
    };
    frame.addEventListener('pointerenter', event => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const style = getComputedStyle(aimg);
      size = Math.min(40, Math.max(2, parseFloat(style.getPropertyValue('--moxkit-aimg-bulge')) || 10));
      tau = Math.max(30, (parseFloat(style.getPropertyValue('--moxkit-aimg-dur')) || 500) / 4);
      aim(event);
      if (!power) { mx = tx; my = ty; }
      on = 1;
      if (!raf) raf = requestAnimationFrame(draw);
    });
    frame.addEventListener('pointermove', event => { if (on) aim(event); }, { passive: true });
    frame.addEventListener('pointerleave', () => { on = 0; });
  }
  function swirlReveal(aimg) {
    const frame = aimg.querySelector('.moxkit-aimg-frame');
    const img = frame && frame.querySelector('img');
    if (!img) { aimg.classList.add('is-revealed'); return; }
    const duration = revealDuration(aimg);
    const stepped = aimg.getAttribute('data-reveal-steps') !== 'no';
    const seed = (++inkSeed % 97) + 1;
    // A copy of the picture swirls in first underneath; the picture itself follows, settling from a slight zoom.
    const ghost = img.cloneNode(false);
    const fr = frame.getBoundingClientRect(), ir = img.getBoundingClientRect();
    ['id', 'loading', 'fetchpriority'].forEach(name => ghost.removeAttribute(name));
    ghost.alt = '';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.classList.add('moxkit-aimg-ghost');
    ghost.style.cssText = `position:absolute;z-index:0;left:${ir.left - fr.left}px;top:${ir.top - fr.top}px;width:${ir.width}px;height:${ir.height}px;max-width:none;margin:0;pointer-events:none`;
    frame.insertBefore(ghost, frame.firstChild);
    setMask(ghost, swirlMask(duration * 0.95, 0, seed, stepped));
    setMask(img, swirlMask(duration * 0.62, duration * 0.3, seed, stepped));
    aimg.classList.add('is-swirling', 'is-revealed');
    setTimeout(() => {
      setMask(img, '');
      ghost.remove();
      aimg.classList.remove('is-swirling');
    }, duration * 1.1);
  }
  // Flip Box: click/tap trigger, and the morphs drawn by script (liquid, blob, drip, tide).
  let morphUid = 0;
  const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const smoothStep = t => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
  // Seeded 1D noise in -1..1 made of three sines: smooth everywhere, so shapes never tear.
  const sineNoise = seed => {
    const a = seed * 1.7, b = seed * 3.1, c = seed * 5.3;
    return x => 0.5 * Math.sin(2.1 * x + a) + 0.3 * Math.sin(4.7 * x + b) + 0.2 * Math.sin(9.3 * x + c);
  };
  // Displacement fields for the liquid morph. x and y run over -1..1 of the map image and each field
  // returns [dx, dy] in -1..1. Melt and wave repeat every 1 unit of y, so their image can scroll.
  const LIQUID_MAPS = {
    ripple: (x, y, k) => {
      const d = Math.hypot(x, y) || 1e-6;
      // Quiet in the middle (a strong radial shift there would fold the content over itself).
      const a = 0.8 * Math.sin(d * k * Math.PI) * smoothStep(d / 0.45) * Math.max(0, 1 - d / 1.5);
      return [x / d * a, y / d * a];
    },
    swirl: (x, y, k) => {
      const d = Math.hypot(x, y) || 1e-6;
      const fall = Math.max(0, 1 - d / 1.7);
      const s = smoothStep(d / 0.3) * fall * (0.8 + 0.2 * Math.sin(d * k));
      return [-y / d * s, x / d * s];
    },
    melt: (x, y, k, noise) => {
      // Columns of different strength pull the picture down, like paint running.
      const column = 0.5 + 0.5 * noise(x * (1 + k * 0.35));
      return [0.1 * Math.sin(Math.PI * 2 * y), -(0.25 + 0.75 * column * column)];
    },
    wave: (x, y, k) => {
      const bands = Math.max(1, Math.round(k / 2));
      return [Math.sin(Math.PI * 2 * bands * y) * (0.8 + 0.2 * Math.cos(Math.PI * x)), 0.15 * Math.cos(Math.PI * 2 * bands * y)];
    },
  };
  // Paint a field into a PNG: red = x shift, green = y shift, 128 = no shift.
  function liquidMap(style, detail, seed) {
    const scroll = style === 'melt' || style === 'wave';
    const w = 128, h = scroll ? 256 : 128;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(w, h);
    const field = LIQUID_MAPS[style] || LIQUID_MAPS.ripple;
    const noise = sineNoise(seed);
    const k = 1 + detail * 0.8;
    for (let j = 0; j < h; j++) {
      // Scrolling maps hold two periods (y 0..2) so the image can slide by half its height.
      const y = scroll ? j / h * 2 : j / (h - 1) * 2 - 1;
      for (let i = 0; i < w; i++) {
        const [dx, dy] = field(i / (w - 1) * 2 - 1, y, k, noise);
        const o = (j * w + i) * 4;
        img.data[o] = 128 + 127 * Math.max(-1, Math.min(1, dx));
        img.data[o + 1] = 128 + 127 * Math.max(-1, Math.min(1, dy));
        img.data[o + 2] = 128;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }
  const fixed = n => n.toFixed(1);
  // A smooth closed path through points (quadratic curves between their midpoints).
  function smoothPath(pts) {
    const n = pts.length;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const start = mid(pts[n - 1], pts[0]);
    let d = `M${fixed(start[0])} ${fixed(start[1])}`;
    for (let i = 0; i < n; i++) {
      const m = mid(pts[i], pts[(i + 1) % n]);
      d += `Q${fixed(pts[i][0])} ${fixed(pts[i][1])} ${fixed(m[0])} ${fixed(m[1])}`;
    }
    return d + 'Z';
  }
  function blobPoints(cx, cy, r, wobble, phase, seed, count) {
    const pts = [];
    for (let i = 0; i < count; i++) {
      const t = i / count * Math.PI * 2;
      const k = 1 + wobble * (0.55 * Math.sin(3 * t + seed + phase) + 0.3 * Math.sin(5 * t - seed * 2 - phase * 1.4) + 0.15 * Math.sin(8 * t + seed * 3 + phase * 2));
      pts.push([cx + Math.cos(t) * r * k, cy + Math.sin(t) * r * k]);
    }
    return pts;
  }
  // Clip shapes for the masked morphs. Each returns the path that shows the back face at eased
  // progress e (0 = nothing, 1 = the whole card).
  const MASKS = {
    blob(e, box) {
      const { w, h, ox, oy, seed } = box;
      const far = Math.max(Math.hypot(ox, oy), Math.hypot(w - ox, oy), Math.hypot(ox, h - oy), Math.hypot(w - ox, h - oy));
      const r = far * 1.02 * e;
      const wobble = 0.22 * Math.sin(Math.PI * e);
      let d = smoothPath(blobPoints(ox, oy, r, wobble, e * Math.PI * 3, seed, 40));
      // Droplets thrown ahead of the edge that the growing blob swallows again.
      for (let i = 0; i < 3; i++) {
        const life = Math.sin(Math.PI * Math.min(1, e * 1.7));
        if (life < 0.05) break;
        const angle = seed * 2.3 + i * 2.1;
        const dist = r + far * (0.08 + 0.05 * i) * life;
        d += smoothPath(blobPoints(ox + Math.cos(angle) * dist, oy + Math.sin(angle) * dist, far * (0.05 - 0.01 * i) * life, 0.2, e * 6, seed + i, 12));
      }
      return d;
    },
    drip(e, box) {
      const { w, h, seed, detail, drips } = box;
      const reach = h * 0.42;
      const edge = -reach + (h + reach + 24) * e;
      const grow = 0.45 + 0.55 * smoothStep(e * 2);
      const pad = 24, steps = 72, pts = [[-pad, -pad], [w + pad, -pad]];
      for (let i = steps; i >= 0; i--) {
        const x = -pad + (w + pad * 2) * i / steps;
        let y = edge + h * 0.015 * Math.sin(x / w * Math.PI * (2 + detail * 0.3) + seed);
        drips.forEach(drop => {
          const t = (x - drop.at * w) / (drop.width * w);
          if (t > -1 && t < 1) { const c = (1 + Math.cos(Math.PI * t)) / 2; y += reach * drop.length * grow * c * c; }
        });
        pts.push([x, y]);
      }
      return smoothPath(pts);
    },
    tide(e, box) {
      const { w, h, seed, detail } = box;
      const amp = h * 0.07;
      const level = h + amp * 1.6 - (h + amp * 3.2 + 8) * e;
      const waves = 1 + detail * 0.25;
      const swell = 0.5 + 0.5 * Math.sin(Math.PI * e);
      const pad = 24, steps = 64, pts = [[w + pad, h + pad], [-pad, h + pad]];
      for (let i = 0; i <= steps; i++) {
        const x = -pad + (w + pad * 2) * i / steps;
        const u = x / w * Math.PI * 2;
        pts.push([x, level + amp * swell * (Math.sin(u * waves + e * 7 + seed) * 0.7 + Math.sin(u * waves * 1.9 - e * 5 + seed * 2) * 0.3)]);
      }
      return smoothPath(pts);
    },
  };
  function morphFlip(flip) {
    const inner = flip.querySelector('.moxkit-flip-inner');
    const front = flip.querySelector('.moxkit-flip-front');
    const back = flip.querySelector('.moxkit-flip-back');
    if (!inner || !front || !back) return null;
    const kind = MASKS[flip.dataset.effect] ? flip.dataset.effect : 'liquid';
    const uid = ++morphUid;
    const seed = (uid * 7919) % 97 / 9.7;
    const detail = Math.max(1, Math.min(10, parseFloat(flip.dataset.detail) || 5));
    const duration = Math.max(300, Math.min(3000, parseFloat(flip.dataset.duration) || 900));
    const box = { w: 0, h: 0, ox: 0, oy: 0, seed, detail, drips: [] };
    // Drips of different width and length, spread across the card.
    const dripCount = 3 + Math.round(detail);
    for (let i = 0; i < dripCount; i++) {
      const jitter = Math.sin(seed * 13.7 + i * 7.1);
      box.drips.push({ at: (i + 0.5 + jitter * 0.3) / dripCount, width: (0.5 + 0.25 * Math.abs(Math.sin(i * 3.3 + seed))) / dripCount, length: 0.35 + 0.65 * Math.abs(Math.sin(i * 5.7 + seed * 2)) });
    }
    let liquid = null;
    if (kind === 'liquid') {
      const doc = flip.ownerDocument;
      const style = LIQUID_MAPS[flip.dataset.liquid] ? flip.dataset.liquid : 'ripple';
      const url = liquidMap(style, detail, seed);
      const id = 'moxkit-liquid-flip-' + uid;
      const ns = 'http://www.w3.org/2000/svg';
      const holder = doc.createElementNS(ns, 'svg');
      holder.setAttribute('aria-hidden', 'true');
      holder.setAttribute('focusable', 'false');
      holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
      const filter = doc.createElementNS(ns, 'filter');
      filter.id = id;
      filter.setAttribute('filterUnits', 'userSpaceOnUse');
      filter.setAttribute('color-interpolation-filters', 'sRGB');
      const image = doc.createElementNS(ns, 'feImage');
      image.setAttribute('preserveAspectRatio', 'none');
      image.setAttribute('result', 'map');
      image.setAttribute('href', url);
      image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', url);
      const map = doc.createElementNS(ns, 'feDisplacementMap');
      map.setAttribute('in', 'SourceGraphic');
      map.setAttribute('in2', 'map');
      map.setAttribute('scale', '0');
      map.setAttribute('xChannelSelector', 'R');
      map.setAttribute('yChannelSelector', 'G');
      filter.append(image, map);
      holder.appendChild(filter);
      flip.appendChild(holder);
      liquid = { id, filter, image, map, style, peak: Math.max(10, Math.min(250, parseFloat(flip.dataset.intensity) || 90)), scroll: style === 'melt' || style === 'wave' };
    }
    const measure = () => {
      box.w = inner.offsetWidth;
      box.h = inner.offsetHeight;
      if (!liquid) return;
      // The intensity is tuned for a card about 360px across; smaller cards bend proportionally less.
      liquid.fit = Math.max(0.45, Math.min(1, Math.min(box.w, box.h) / 360));
      // The filter region reaches past the card so displaced edges are not cut off.
      const mx = box.w * 0.2, my = box.h * 0.2;
      liquid.region = { x: -mx, y: -my, w: box.w + mx * 2, h: box.h + my * 2 };
      ['x', 'y'].forEach(a => liquid.filter.setAttribute(a, liquid.region[a]));
      liquid.filter.setAttribute('width', liquid.region.w);
      liquid.filter.setAttribute('height', liquid.region.h);
    };
    const place = (x, y, w, h) => {
      liquid.image.setAttribute('x', fixed(x));
      liquid.image.setAttribute('y', fixed(y));
      liquid.image.setAttribute('width', fixed(w));
      liquid.image.setAttribute('height', fixed(h));
    };
    let progress = 0, target = 0, last = 0, frame = 0, shown = false;
    const paint = () => {
      const e = easeInOut(progress);
      const open = e > 0.5;
      back.style.pointerEvents = open ? 'auto' : 'none';
      front.style.pointerEvents = open ? 'none' : 'auto';
      if (liquid) {
        // Distortion swells and settles; the faces swap inside the strongest part of it.
        const bend = Math.sin(Math.PI * e);
        const mix = smoothStep((e - 0.32) / 0.36);
        back.style.opacity = String(mix);
        front.style.opacity = String(1 - mix);
        inner.style.scale = bend > 0.001 ? String(1 - 0.03 * bend) : '';
        if (bend < 0.004 || !liquid.region) { inner.style.filter = ''; return; }
        const r = liquid.region;
        if (liquid.scroll) {
          place(r.x, r.y - r.h * (1 - e), r.w, r.h * 2);
        } else {
          // Ripples spread outwards; a swirl tightens towards the middle.
          const s = liquid.style === 'swirl' ? 1.5 - 0.5 * e : 1 + 0.9 * e;
          place(r.x - r.w * (s - 1) / 2, r.y - r.h * (s - 1) / 2, r.w * s, r.h * s);
        }
        liquid.map.setAttribute('scale', fixed(liquid.peak * (liquid.fit || 1) * Math.pow(bend, 1.3)));
        inner.style.filter = `url(#${liquid.id})`;
        return;
      }
      if (e <= 0.001) {
        back.style.visibility = 'hidden';
        back.style.clipPath = '';
        return;
      }
      back.style.visibility = 'visible';
      back.style.opacity = '1';
      back.style.clipPath = e >= 0.999 ? '' : `path('${MASKS[kind](e, box)}')`;
    };
    const step = now => {
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      progress = target > progress ? Math.min(target, progress + dt / duration) : Math.max(target, progress - dt / duration);
      paint();
      if (progress !== target && flip.isConnected) { frame = requestAnimationFrame(step); return; }
      frame = 0; last = 0;
    };
    flip.classList.add('is-liquid-ready');
    paint();
    return {
      set(open, point) {
        target = open ? 1 : 0;
        if (!frame || !shown) { measure(); shown = true; }
        // A blob grows from where the pointer entered (or from the middle for keyboard and taps).
        if (open && progress === 0) {
          const rect = inner.getBoundingClientRect();
          box.ox = point && rect.width ? Math.max(0, Math.min(box.w, (point.x - rect.left) / rect.width * box.w)) : box.w / 2;
          box.oy = point && rect.height ? Math.max(0, Math.min(box.h, (point.y - rect.top) / rect.height * box.h)) : box.h / 2;
        }
        if (reduceMotion) { progress = target; paint(); return; }
        if (!frame) frame = requestAnimationFrame(step);
      },
    };
  }
  function initFlip(flip) {
    const morph = /^(liquid|blob|drip|tide)$/.test(flip.dataset.effect || '') ? morphFlip(flip) : null;
    const setOpen = (open, point) => {
      flip.classList.add('is-touched');
      flip.classList.toggle('is-flipped', open);
      if (flip.dataset.trigger === 'click') flip.setAttribute('aria-pressed', String(open));
      if (morph) morph.set(open, point);
    };
    if (flip.dataset.trigger === 'click') {
      flip.addEventListener('click', event => {
        if (event.target.closest('a, button, input, select, textarea')) return;
        // Keyboard-made clicks have no pointer position (detail 0).
        setOpen(!flip.classList.contains('is-flipped'), event.detail ? { x: event.clientX, y: event.clientY } : null);
      });
      flip.addEventListener('keydown', event => {
        if (event.target !== flip || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        setOpen(!flip.classList.contains('is-flipped'));
      });
    } else if (morph) {
      flip.addEventListener('pointerenter', event => setOpen(true, { x: event.clientX, y: event.clientY }));
      flip.addEventListener('pointerleave', () => { if (!flip.contains(flip.ownerDocument.activeElement)) setOpen(false); });
      flip.addEventListener('focusin', () => setOpen(true));
      flip.addEventListener('focusout', event => { if (!flip.contains(event.relatedTarget) && !flip.matches(':hover')) setOpen(false); });
    } else {
      // CSS runs the hover flip; the class only lets the elastic wobble play on the way back too.
      const touch = () => flip.classList.add('is-touched');
      flip.addEventListener('pointerenter', touch);
      flip.addEventListener('focusin', touch);
    }
  }
  function initCounter(stat, num) {
    const target = parseFloat(num.dataset.target) || 0;
    const decimals = Math.max(0, Math.min(4, parseInt(num.dataset.decimals, 10) || 0));
    const finalText = fmtNumber(target, decimals);
    const mode = stat.dataset.animation || 'count';
    if (reduceMotion || 'none' === mode) { num.textContent = finalText; return; }
    const duration = Math.max(300, Math.min(8000, parseInt(stat.dataset.duration, 10) || 2000));
    const pulse = () => {
      if (stat.dataset.pulse !== 'yes') return;
      stat.classList.remove('is-done');
      void stat.offsetWidth;
      stat.classList.add('is-done');
    };
    // Split-character modes end by restoring plain text so the number copies and reads normally.
    const finish = () => { if (num.isConnected) num.textContent = finalText; pulse(); };
    let run;
    if (COUNTER_MODES[mode]) {
      run = COUNTER_MODES[mode](num, finalText, duration, finish);
    } else {
      const from = parseFloat(stat.dataset.start) || 0;
      num.textContent = fmtNumber(from, decimals);
      run = () => animateCount(num, from, target, decimals, duration, stat.dataset.easing, pulse);
    }
    inView(stat, run);
  }
  // Pie Chart: --moxkit-pie (0-100) draws the arc; the number counts to data-value with its prefix and suffix.
  function animatePie(pie, num) {
    const target = clampPercent(parseFloat(pie.dataset.target));
    const end = parseFloat(pie.dataset.value);
    const value = Number.isFinite(end) ? end : target;
    const decimals = Math.max(0, Math.min(2, parseInt(pie.dataset.decimals, 10) || 0));
    const prefix = pie.dataset.prefix || '';
    const suffix = pie.dataset.suffix ?? '%';
    const mode = pie.dataset.anim || 'fill';
    const show = v => { if (num) num.textContent = prefix + fmtNumber(v, decimals) + suffix; };
    // Elastic easing overshoots; the arc stops at its end, the number may swing past it.
    const set = p => {
      pie.style.setProperty('--moxkit-pie', Math.max(0, Math.min(100, target * p)).toFixed(3));
      if (mode === 'fill') show(value * p);
    };
    if (reduceMotion || mode === 'none') { pie.style.setProperty('--moxkit-pie', target); show(value); return; }
    if (mode !== 'fill') show(value);
    const ease = COUNTER_EASING[pie.dataset.easing] || COUNTER_EASING.out;
    const duration = Math.max(300, Math.min(8000, parseInt(pie.dataset.duration, 10) || 1400));
    const start = performance.now();
    (function tick(now) {
      if (!pie.isConnected) return;
      const p = Math.min(1, (now - start) / duration);
      if (p < 1) { set(ease(p)); requestAnimationFrame(tick); } else set(1);
    })(start);
  }
  function initCountdown(cd) {
    const due = parseInt(cd.dataset.due, 10);
    if (!due) return;
    const units = cd.querySelector('.moxkit-countdown-units');
    const message = cd.querySelector('.moxkit-countdown-message');
    const cells = {
      days: cd.querySelector('[data-unit="days"]'),
      hours: cd.querySelector('[data-unit="hours"]'),
      minutes: cd.querySelector('[data-unit="minutes"]'),
      seconds: cd.querySelector('[data-unit="seconds"]')
    };
    const pad = n => String(n).padStart(2, '0');
    let timer = 0;
    function render() {
      // The editor replaces the widget on every change; the old timer must not keep running.
      if (!cd.isConnected) { clearInterval(timer); return; }
      const diff = due - Date.now();
      if (diff <= 0) {
        if (cells.days) cells.days.textContent = '0';
        ['hours', 'minutes', 'seconds'].forEach(k => { if (cells[k]) cells[k].textContent = '00'; });
        if (units && message) { units.hidden = true; message.hidden = false; }
        if (timer) clearInterval(timer);
        return;
      }
      const total = Math.floor(diff / 1000);
      if (cells.days) cells.days.textContent = String(Math.floor(total / 86400));
      if (cells.hours) cells.hours.textContent = pad(Math.floor((total % 86400) / 3600));
      if (cells.minutes) cells.minutes.textContent = pad(Math.floor((total % 3600) / 60));
      if (cells.seconds) cells.seconds.textContent = pad(total % 60);
    }
    render();
    timer = setInterval(render, 1000);
  }
  // Accordion open/close: the body's height animates while the content plays the chosen effect.
  const ACC_EASING = {
    smooth: 'cubic-bezier(.4,0,.2,1)',
    out: 'cubic-bezier(.16,1,.3,1)',
    'in-out': 'cubic-bezier(.65,0,.35,1)',
    spring: 'cubic-bezier(.34,1.45,.64,1)',
    linear: 'linear',
  };
  // How the content looks while closed; it animates to its natural state when opening.
  const ACC_EFFECTS = {
    slide: {},
    fade: { opacity: 0 },
    zoom: { opacity: 0, transform: 'scale(.94)' },
    lift: { opacity: 0, transform: 'translateY(18px)' },
    drop: { opacity: 0, transform: 'translateY(-18px)' },
    blur: { opacity: 0, filter: 'blur(8px)' },
    flip: { opacity: 0, transform: 'perspective(700px) rotateX(-28deg)' },
  };
  function initAccordion(accordion) {
    const items = [...accordion.querySelectorAll(':scope > details')];
    const motion = accordion.dataset.motion || 'slide';
    const animated = !reduceMotion && motion !== 'none' && typeof Element.prototype.animate === 'function';
    const duration = Math.max(100, Math.min(1500, parseInt(accordion.dataset.duration, 10) || 380));
    const easing = ACC_EASING[accordion.dataset.easing] || ACC_EASING.smooth;
    // The spring overshoot reads well on the content effect but not on the height itself.
    const heightEasing = accordion.dataset.easing === 'spring' ? ACC_EASING.out : easing;
    const closed = ACC_EFFECTS[motion] || {};
    const rest = Object.fromEntries(Object.keys(closed).map(key => [key, key === 'opacity' ? 1 : 'none']));
    const state = new WeakMap();
    const single = () => accordion.dataset.multiple !== 'yes';
    // The native "name" group closes siblings instantly; JavaScript takes over so they animate.
    items.forEach(item => item.removeAttribute('name'));
    function stop(item) {
      const st = state.get(item);
      if (!st) return null;
      const body = item.querySelector(':scope > .moxkit-accordion-body');
      const content = body && body.firstElementChild;
      const now = { height: body ? body.getBoundingClientRect().height : 0, opacity: content ? parseFloat(getComputedStyle(content).opacity) : 1 };
      st.animations.forEach(a => a.cancel());
      state.delete(item);
      return now;
    }
    function run(item, opening) {
      const body = item.querySelector(':scope > .moxkit-accordion-body');
      const content = body && body.firstElementChild;
      if (!body || !content || !animated) { item.open = opening; return; }
      const from = stop(item);
      if (opening) item.open = true;
      const full = body.scrollHeight;
      const start = from ? from.height : (opening ? 0 : full);
      const end = opening ? full : 0;
      const remaining = Math.abs(end - start) / Math.max(1, full);
      const time = Math.max(80, duration * (from ? remaining : 1));
      body.style.overflow = 'hidden';
      const frames = opening
        ? [Object.assign({}, closed, from ? { opacity: from.opacity } : {}), rest]
        : [Object.assign({}, rest, from ? { opacity: from.opacity } : {}), closed];
      const animations = [
        body.animate([{ height: start + 'px' }, { height: end + 'px' }], { duration: time, easing: heightEasing, fill: 'forwards' }),
      ];
      if (Object.keys(closed).length) animations.push(content.animate(frames, { duration: time, easing, fill: 'both' }));
      const st = { opening, animations };
      state.set(item, st);
      animations[0].onfinish = () => {
        if (state.get(item) !== st) return;
        state.delete(item);
        animations.forEach(a => a.cancel());
        body.style.overflow = '';
        if (!opening) item.open = false;
      };
    }
    function isOpening(item) {
      const st = state.get(item);
      return st ? st.opening : item.open;
    }
    function closeOthers(item) {
      if (!single()) return;
      items.forEach(other => { if (other !== item && isOpening(other)) run(other, false); });
    }
    items.forEach(item => {
      const summary = item.querySelector(':scope > summary');
      summary?.addEventListener('click', event => {
        if (!animated) return;
        event.preventDefault();
        const opening = !isOpening(item);
        run(item, opening);
        if (opening) closeOthers(item);
      });
      // Also covers items opened by the browser itself (find-in-page) or without animation.
      item.addEventListener('toggle', () => { if (item.open) closeOthers(item); });
    });
  }
  // ---- Custom Heading: split into animated pieces, keep image/gradient fills continuous. ----
  const XH_LOOPS = ['float', 'pulse', 'wiggle', 'wave', 'flow', 'shine', 'spin'];
  const XH_FILLED = '.moxkit-xh-fill--gradient, .moxkit-xh-fill--image, .moxkit-xh-is-shine';
  const xhImages = new Map();
  // Position of el inside owner, ignoring transforms (offsets, not bounding boxes).
  function xhOffset(el, owner) {
    let x = 0, y = 0;
    while (el && el !== owner) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    return [x, y];
  }
  // Natural size of a picture: known right away once loaded; until then null, and done() runs
  // when it arrives (the fill is laid out at once with a stand-in size, then corrected).
  function xhImageSize(url, done) {
    let entry = xhImages.get(url);
    if (!entry) {
      entry = { size: null, waiting: [] };
      xhImages.set(url, entry);
      const img = new Image();
      img.onload = () => { entry.size = [img.naturalWidth, img.naturalHeight]; entry.waiting.splice(0).forEach(fn => fn()); };
      img.onerror = () => { entry.waiting.length = 0; };
      img.src = url;
    }
    if (!entry.size && done) entry.waiting.push(done);
    return entry.size;
  }
  const XH_POS = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  // Size and place of the owner's picture, in owner pixels: what background-size/position resolve to.
  function xhGeometry(owner, relayout) {
    const w = owner.offsetWidth, h = owner.offsetHeight;
    if (owner.classList.contains('moxkit-xh-is-shine')) return { w: w * 2.5, h, x: 0, y: 0 };
    if (!owner.classList.contains('moxkit-xh-fill--image')) return { w, h, x: 0, y: 0 };
    const cs = getComputedStyle(owner);
    const match = /url\(["']?([^"')]+)["']?\)/.exec(cs.getPropertyValue('--moxkit-xh-img'));
    const natural = match ? xhImageSize(match[1], relayout) : null;
    if (!natural) return { w, h, x: 0, y: 0 };
    const mode = cs.getPropertyValue('--moxkit-xh-size').trim() || 'cover';
    let scale = mode === 'contain' ? Math.min(w / natural[0], h / natural[1]) : mode === 'auto' ? 1 : Math.max(w / natural[0], h / natural[1]);
    const bw = natural[0] * scale, bh = natural[1] * scale;
    const [px, py] = (cs.getPropertyValue('--moxkit-xh-pos').trim() || 'center center').split(/\s+/).map(k => XH_POS[k] ?? 0.5);
    return { w: bw, h: bh, x: (w - bw) * px, y: (h - bh) * py };
  }
  // When anything under a filled element moves, its text no longer clips cleanly to the parent's
  // picture (browsers paint moving children in their own layer, and a text clip nested inside
  // another breaks). So every piece of text under that owner gets its own cut of the picture,
  // placed where it sits, and the owner stops painting it itself. The fill still looks whole.
  function xhLayoutFill(root) {
    const owners = [...root.querySelectorAll(XH_FILLED)];
    const SOLO = XH_FILLED + ', .moxkit-xh-part.moxkit-xh-fill--solid, .moxkit-xh-part.moxkit-xh-fill--outline';
    for (const owner of owners) {
      const mine = el => el.parentElement.closest(SOLO) === owner && !el.matches(SOLO);
      const moving = [...owner.querySelectorAll('.moxkit-xh-moves')].filter(mine);
      const geo = xhGeometry(owner, () => { if (root.isConnected) xhLayoutFill(root); });
      const image = getComputedStyle(owner).getPropertyValue('--moxkit-xh-bg').trim();
      owner.classList.toggle('is-split-fill', moving.length > 0 && !!image);
      owner.style.setProperty('--moxkit-xh-flow-w', geo.w.toFixed(1) + 'px');
      owner.style.setProperty('--moxkit-xh-flow-x', geo.x.toFixed(1) + 'px');
      owner.style.setProperty('--moxkit-xh-flow-y', geo.y.toFixed(1) + 'px');
      if (!moving.length || !image) continue;
      // Text parts that stay still (and hold nothing that moves) need their cut too.
      const still = [...owner.querySelectorAll('.moxkit-xh-part.is-text')].filter(p => mine(p) && !p.classList.contains('moxkit-xh-moves') && !p.querySelector('.moxkit-xh-moves'));
      still.forEach(p => p.classList.add('is-boxed'));
      moving.concat(still).forEach(piece => {
        const [x, y] = xhOffset(piece, owner);
        piece.classList.add('has-fill');
        // The owner's own variable (inherited), so a new image or color shows at once.
        piece.style.backgroundImage = 'var(--moxkit-xh-bg)';
        piece.style.backgroundSize = geo.w.toFixed(1) + 'px ' + geo.h.toFixed(1) + 'px';
        piece.style.backgroundPosition = `calc(${(geo.x - x).toFixed(1)}px + var(--moxkit-xh-shift, 0px)) ${(geo.y - y).toFixed(1)}px`;
        piece.style.backgroundRepeat = owner.classList.contains('is-loop-flow') ? 'repeat-x' : 'no-repeat';
      });
    }
  }
  function xhSplit(part, mode, makePiece) {
    const text = part.textContent;
    part.textContent = '';
    text.split(/(\s+)/).forEach(chunk => {
      if (!chunk) return;
      if (/^\s+$/.test(chunk)) { part.append(document.createTextNode(chunk)); return; }
      if (mode === 'letters') {
        const word = document.createElement('span');
        word.className = 'moxkit-xh-word';
        [...chunk].forEach(ch => word.append(makePiece(ch)));
        part.append(word);
      } else {
        part.append(makePiece(chunk));
      }
    });
  }
  function initHeading(root) {
    const title = root.querySelector('.moxkit-xh-title');
    const inner = root.querySelector('.moxkit-xh-inner');
    if (!title || !inner) return;
    const entrance = root.dataset.entrance || 'none';
    const headSplit = root.dataset.split || 'words';
    const headLoop = XH_LOOPS.includes(root.dataset.loop) ? root.dataset.loop : '';
    const animated = !reduceMotion && entrance !== 'none';
    const parts = [...inner.querySelectorAll('.moxkit-xh-part')];
    const label = parts.map(p => (p.classList.contains('is-image') ? (p.querySelector('img') || {}).alt || '' : p.textContent.trim())).filter(Boolean).join(' ');
    let index = 0, maxDelay = 0, letterIndex = 0, split = false;
    const effectFor = part => {
      if (entrance === 'typewriter' && !part.dataset.anim) return 'type';
      return part.dataset.anim || (entrance === 'typewriter' ? 'type' : entrance);
    };
    const register = (el, part, isLetter) => {
      const fx = effectFor(part);
      el.classList.add('moxkit-xh-piece', 'moxkit-xh-moves');
      el.dataset.fx = fx;
      el.style.setProperty('--moxkit-xh-i', index++);
      const delay = parseInt(part.dataset.delay, 10) || 0;
      if (delay) { el.style.setProperty('--moxkit-xh-delay', delay + 'ms'); maxDelay = Math.max(maxDelay, delay); }
      if (isLetter) el.style.setProperty('--moxkit-xh-w', letterIndex++);
      // Reveal slides each piece up out of its own clipped box.
      if (fx === 'reveal') {
        const clip = document.createElement('span');
        clip.className = 'moxkit-xh-clip';
        if (el.parentNode) el.replaceWith(clip);
        clip.append(el);
        return clip;
      }
      return el;
    };
    if (animated && headSplit === 'whole' && headLoop !== 'wave' && !parts.some(p => p.dataset.anim || (p.dataset.split && p.dataset.split !== 'whole'))) {
      // One piece: the whole heading.
      register(inner, parts[0] || inner);
    } else {
      parts.forEach(part => {
        const loop = part.dataset.loop || headLoop;
        let mode = part.classList.contains('is-text') ? (part.dataset.split || (headSplit === 'parts' || headSplit === 'whole' ? 'whole' : headSplit)) : 'whole';
        if (entrance === 'typewriter' && !part.dataset.anim && part.classList.contains('is-text')) mode = 'letters';
        if (loop === 'wave' && part.classList.contains('is-text')) mode = 'letters';
        if (!animated && loop !== 'wave') return;
        if (mode === 'whole') {
          part.classList.add('is-boxed');
          register(part, part);
        } else {
          split = true;
          xhSplit(part, mode, ch => register(Object.assign(document.createElement('span'), { textContent: ch }), part, mode === 'letters'));
          if (part.matches(XH_FILLED)) part.classList.add('is-boxed');
        }
      });
    }
    // Owners of a fill measure their own box; boxed parts become positioned so offsets add up.
    parts.forEach(part => { if (part.matches(XH_FILLED)) part.classList.add('is-owner', 'is-boxed'); });
    // Looping effects: on the heading, or per part (a part's own choice wins).
    const applyLoop = (target, part, loop) => {
      if (!loop || loop === 'none') return;
      if (loop === 'wave') { target.querySelectorAll('.moxkit-xh-word .moxkit-xh-piece').forEach(p => p.classList.add('is-loop-wave')); return; }
      if (loop === 'shine') {
        // Shine replaces a plain color with a moving bright band through the letters.
        if (!target.matches(XH_FILLED)) target.classList.remove('moxkit-xh-fill--solid');
        if (!target.matches(XH_FILLED)) target.classList.add('moxkit-xh-is-shine');
        target.classList.add('is-loop-flow');
        if (part) part.classList.add('is-owner', 'is-boxed');
        return;
      }
      if (loop === 'flow') { if (target.matches(XH_FILLED)) target.classList.add('is-loop-flow'); return; }
      if (loop === 'spin') { (part ? [part] : [...inner.querySelectorAll('.moxkit-xh-part.is-image')]).forEach(el => { if (el.classList.contains('is-image')) { el.classList.add('is-boxed', 'is-loop-spin', 'moxkit-xh-moves'); } }); return; }
      if (part) part.classList.add('is-boxed', 'moxkit-xh-moves');
      target.classList.add('is-loop-' + loop);
    };
    if (!reduceMotion) {
      applyLoop(inner, null, headLoop);
      parts.forEach(part => { if (part.dataset.loop) applyLoop(part, part, part.dataset.loop); });
    }
    if (split || inner.classList.contains('moxkit-xh-piece')) {
      title.setAttribute('aria-label', label);
      inner.setAttribute('aria-hidden', 'true');
      const link = title.querySelector('.moxkit-xh-link');
      if (link) link.setAttribute('aria-label', label);
    }
    const layout = () => xhLayoutFill(root);
    layout();
    onRestyle(root, layout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
    if ('ResizeObserver' in window) {
      let width = inner.offsetWidth;
      new ResizeObserver(() => { if (inner.offsetWidth !== width) { width = inner.offsetWidth; layout(); } }).observe(inner);
    }
    // Markers with their own draw-in play with the heading, or on their own when it has no entrance.
    const marks = reduceMotion ? [] : [...inner.querySelectorAll('.moxkit-xh-mark[data-draw]:not([data-draw="none"])')];
    marks.forEach(m => m.classList.add('is-mark-armed'));
    const drawMarks = on => marks.forEach(m => m.classList.toggle('is-mark-in', on));
    if (!animated) {
      root.classList.add('is-done');
      if (marks.length) inView(root, () => drawMarks(true));
      return;
    }
    const style = getComputedStyle(root);
    const stagger = parseFloat(style.getPropertyValue('--moxkit-xh-stagger')) || 90;
    const duration = entrance === 'typewriter' ? stagger : (parseFloat(style.getPropertyValue('--moxkit-xh-dur')) || 700);
    const total = Math.max(0, index - 1) * stagger + maxDelay + duration + 60;
    let timer = 0;
    const play = () => {
      clearTimeout(timer);
      root.classList.remove('is-in', 'is-done', 'is-typed');
      drawMarks(false);
      void root.offsetWidth;
      root.classList.add('is-in');
      drawMarks(true);
      timer = setTimeout(() => root.classList.add('is-done', ...(entrance === 'typewriter' ? ['is-typed'] : [])), total);
    };
    root.classList.add('is-armed');
    const trigger = root.dataset.trigger || 'view';
    if (trigger === 'load') { play(); return; }
    if (trigger === 'repeat' && 'IntersectionObserver' in window) {
      new IntersectionObserver(entries => entries.forEach(entry => {
        if (entry.isIntersecting) play();
        else { clearTimeout(timer); root.classList.remove('is-in', 'is-done', 'is-typed'); drawMarks(false); }
      }), { threshold: 0.35 }).observe(root);
      return;
    }
    inView(root, play);
    if (trigger === 'hover') root.addEventListener('mouseenter', () => { if (root.classList.contains('is-done')) play(); });
  }
  // Testimonials: the carousel arrows, the avatar picker and autoplay.
  function initTestimonials(root) {
    const track = root.querySelector('.moxkit-testimonials__track');
    if (!track) return;
    const prev = root.querySelector('.moxkit-testimonials__arrow--prev'), next = root.querySelector('.moxkit-testimonials__arrow--next');
    const delay = (Number(root.dataset.autoplay) || 0) * 1000;
    let move = null;
    if (root.classList.contains('moxkit-testimonials--carousel')) {
      // One card per press; past either end it wraps around.
      move = dir => {
        const card = track.querySelector('.moxkit-testimonial');
        const width = card ? card.getBoundingClientRect().width + (parseFloat(getComputedStyle(track).columnGap) || 0) : track.clientWidth;
        const rtl = getComputedStyle(track).direction === 'rtl' ? -1 : 1;
        const max = track.scrollWidth - track.clientWidth;
        const at = Math.abs(track.scrollLeft);
        let to = at + dir * width;
        if (dir > 0 && at >= max - 2) to = 0;
        else if (dir < 0 && at <= 2) to = max;
        track.scrollTo({ left: Math.max(0, Math.min(max, to)) * rtl, behavior: reduceMotion ? 'auto' : 'smooth' });
      };
    } else if (root.classList.contains('moxkit-testimonials--switcher')) {
      const picks = [...root.querySelectorAll('.moxkit-testimonials__pick')];
      const panels = [...track.children];
      let current = Math.max(0, panels.findIndex(panel => !panel.hidden));
      const show = i => {
        current = (i + panels.length) % panels.length;
        panels.forEach((panel, n) => { panel.hidden = n !== current; });
        picks.forEach((pick, n) => pick.setAttribute('aria-pressed', String(n === current)));
      };
      picks.forEach((pick, n) => pick.addEventListener('click', () => show(n)));
      move = dir => show(current + dir);
    }
    if (!move) return;
    prev?.addEventListener('click', () => move(-1));
    next?.addEventListener('click', () => move(1));
    // Autoplay stops while the pointer or keyboard focus is inside, and for visitors who prefer reduced motion.
    if (delay && !reduceMotion) {
      let paused = false;
      root.addEventListener('pointerenter', () => { paused = true; });
      root.addEventListener('pointerleave', () => { paused = false; });
      root.addEventListener('focusin', () => { paused = true; });
      root.addEventListener('focusout', event => { if (!root.contains(event.relatedTarget)) paused = false; });
      setInterval(() => { if (!paused && !document.hidden && root.isConnected) move(1); }, delay);
    }
  }
  // Navigation Menu, desktop: a mega menu stays on screen.
  function placeMega(sub) {
    const nav = sub.closest('.moxkit-navmenu__container');
    if (!nav) return;
    if (nav.classList.contains('moxkit-navmenu--mega-screen')) {
      nav.style.setProperty('--moxkit-nav-x', nav.getBoundingClientRect().left + 'px');
      nav.style.setProperty('--moxkit-vw', document.documentElement.clientWidth + 'px');
      return;
    }
    sub.style.setProperty('--moxkit-mega-shift', '0px');
    const r = sub.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    const shift = r.left < 16 ? 16 - r.left : r.right > vw - 16 ? vw - 16 - r.right : 0;
    if (shift) sub.style.setProperty('--moxkit-mega-shift', shift + 'px');
  }
  // Navigation Menu, desktop: pointers that move or roll, and hover-opened submenus.
  function initNavDesktop(nav, menu) {
    const collapsed = () => nav.classList.contains('moxkit-navmenu--collapsed');
    const rows = [...menu.children].map(li => li.querySelector(':scope > .moxkit-navmenu__item-row')).filter(Boolean);
    menu.querySelectorAll('.sub-menu').forEach(ul => [...ul.children].forEach((li, i) => li.style.setProperty('--moxkit-i', i)));
    // Text roll: the words roll up and a copy follows. Only the words sit in the clipped box,
    // so a badge after them stays on the same line and is not cut off.
    if (nav.classList.contains('moxkit-navmenu--pointer-roll')) {
      rows.forEach(row => {
        const text = row.querySelector('.moxkit-menu-text');
        const node = text && [...text.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        if (!node || text.querySelector('.moxkit-navmenu__roll')) return;
        const box = Object.assign(document.createElement('span'), { className: 'moxkit-navmenu__rollbox' });
        const roll = Object.assign(document.createElement('span'), { className: 'moxkit-navmenu__roll', textContent: node.textContent.trim() });
        roll.dataset.t = roll.textContent;
        box.append(roll);
        node.replaceWith(box);
      });
    }
    // Sliding pill or underline: one shape that glides to the item under the pointer, and rests on the current one.
    let glideTo = null;
    if (nav.classList.contains('moxkit-navmenu--pointer-glide') || nav.classList.contains('moxkit-navmenu--pointer-glide-line')) {
      const glide = Object.assign(document.createElement('span'), { className: 'moxkit-navmenu__glide' });
      glide.setAttribute('aria-hidden', 'true');
      nav.prepend(glide);
      const line = nav.classList.contains('moxkit-navmenu--pointer-glide-line');
      const resting = () => rows.find(row => row.querySelector(':scope > a[aria-current="page"]'));
      glideTo = row => {
        row = row || resting();
        if (!row || collapsed()) { nav.style.setProperty('--moxkit-glide-o', '0'); return; }
        const a = row.querySelector(':scope > a').getBoundingClientRect(), n = nav.getBoundingClientRect();
        nav.style.setProperty('--moxkit-glide-x', (a.left - n.left) + 'px');
        nav.style.setProperty('--moxkit-glide-y', (line ? a.bottom - n.top - 2 : a.top - n.top) + 'px');
        nav.style.setProperty('--moxkit-glide-w', a.width + 'px');
        nav.style.setProperty('--moxkit-glide-h', (line ? 2 : a.height) + 'px');
        nav.style.setProperty('--moxkit-glide-o', '1');
      };
      rows.forEach(row => {
        row.addEventListener('pointerenter', () => glideTo(row));
        row.addEventListener('focusin', () => glideTo(row));
      });
      menu.addEventListener('pointerleave', () => glideTo(null));
      menu.addEventListener('focusout', event => { if (!menu.contains(event.relatedTarget)) glideTo(null); });
      window.addEventListener('resize', () => glideTo(null), { passive: true });
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => glideTo(null));
      glideTo(null);
    }
    // Submenus that open on hover (desktop), with a short grace period for the pointer to cross gaps.
    if (nav.classList.contains('moxkit-navmenu--sub-hover')) {
      menu.querySelectorAll('li').forEach(li => {
        const trigger = li.querySelector(':scope > .moxkit-navmenu__item-row > .moxkit-navmenu__submenu-toggle');
        if (!trigger || !trigger.moxkitSet) return;
        let timer = 0;
        li.addEventListener('pointerenter', event => {
          if (event.pointerType === 'touch' || collapsed() || trigger.closest('.moxkit-navmenu__mega')) return;
          clearTimeout(timer);
          [...li.parentElement.children].forEach(other => { if (other !== li) other.querySelector(':scope > .moxkit-navmenu__item-row > .moxkit-navmenu__submenu-toggle')?.moxkitReset?.(); });
          trigger.moxkitSet(true);
        });
        li.addEventListener('pointerleave', event => {
          if (event.pointerType === 'touch' || collapsed() || trigger.closest('.moxkit-navmenu__mega')) return;
          clearTimeout(timer);
          timer = setTimeout(() => { if (!li.contains(document.activeElement)) trigger.moxkitReset(); }, 260);
        });
      });
    }
  }
  // MoxKit Button: the effects that follow the pointer, the letter wave and the click ripple.
  function initButton(btn) {
    const fx = (btn.dataset.moxkitBtn || '').split(/\s+/);
    const on = name => fx.includes(name);
    const text = btn.querySelector('.moxkit-btn-text');
    if (on('wave') && text && !text.querySelector('.moxkit-btn-ch')) {
      // Screen readers get the words once; the animated letters are hidden from them.
      const words = text.textContent;
      const read = Object.assign(document.createElement('span'), { className: 'moxkit-sr-only', textContent: words });
      const shown = document.createElement('span');
      shown.setAttribute('aria-hidden', 'true');
      [...words].forEach((ch, i) => {
        const piece = Object.assign(document.createElement('span'), { className: 'moxkit-btn-ch', textContent: ch });
        piece.style.setProperty('--mx-i', i);
        shown.append(piece);
      });
      text.replaceChildren(read, shown);
    }
    if (reduceMotion) return;
    const point = e => { const r = btn.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r]; };
    if (on('bloom')) {
      // The circle starts where the pointer came in and grows until it covers the far corner.
      const grow = (x, y, r) => {
        btn.style.setProperty('--mx-x', x + 'px');
        btn.style.setProperty('--mx-y', y + 'px');
        btn.style.setProperty('--mx-r', Math.ceil(Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)) / 5) + 1);
      };
      btn.addEventListener('pointerenter', e => grow(...point(e)));
      btn.addEventListener('focus', () => { const r = btn.getBoundingClientRect(); grow(r.width / 2, r.height / 2, r); });
    }
    if (on('spotlight')) btn.addEventListener('pointermove', e => { const [x, y] = point(e); btn.style.setProperty('--mx-x', x + 'px'); btn.style.setProperty('--mx-y', y + 'px'); });
    if (on('tilt')) {
      btn.addEventListener('pointermove', e => {
        const [x, y, r] = point(e); const dx = x / r.width - 0.5, dy = y / r.height - 0.5;
        btn.style.transform = `perspective(500px) rotateX(${(-dy * 18).toFixed(2)}deg) rotateY(${(dx * 18).toFixed(2)}deg)`;
      });
      btn.addEventListener('pointerleave', () => { btn.style.transform = ''; });
    }
    if (on('magnetic')) {
      // The button leans toward the pointer anywhere over the widget, and springs back when it leaves.
      const zone = btn.closest('.moxkit-button-wrap') || btn;
      zone.addEventListener('pointermove', e => {
        const r = btn.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        btn.style.transform = `translate(${(dx * 0.25).toFixed(1)}px, ${(dy * 0.35).toFixed(1)}px)`;
      });
      zone.addEventListener('pointerleave', () => { btn.style.transform = ''; });
    }
    if (on('ripple')) {
      btn.addEventListener('pointerdown', e => {
        const layers = btn.querySelector('.moxkit-btn-layers');
        if (!layers) return;
        const [x, y] = point(e);
        const ripple = Object.assign(document.createElement('span'), { className: 'moxkit-btn-ripple' });
        ripple.style.left = x + 'px';
        ripple.style.top = y + 'px';
        layers.append(ripple);
        setTimeout(() => ripple.remove(), 650);
      });
    }
  }
  // MoxKit Advanced List: markers draw, pop or slide in one after another when the list
  // scrolls into view. Library SVG icons get pathLength 1 and a pen width in their own units.
  function initAdvancedList(root) {
    const anim = root.getAttribute('data-anim') || 'none';
    if (reduceMotion || (anim === 'none' && root.getAttribute('data-rows') !== 'yes')) return;
    if (anim === 'draw') {
      root.querySelectorAll('.moxkit-al-glyph:not(.moxkit-al-glyph--mark) > svg').forEach(svg => {
        const shapes = svg.querySelectorAll('path,circle,rect,ellipse,polygon,polyline,line');
        if (!shapes.length) return;
        shapes.forEach(shape => shape.setAttribute('pathLength', '1'));
        const box = svg.viewBox && svg.viewBox.baseVal;
        const size = svg.getBoundingClientRect().width || 20;
        const units = box && box.width ? box.width : size;
        svg.style.setProperty('--al-ink', (units / size * 1.4).toFixed(3));
        svg.parentElement.classList.add('is-ink');
      });
    }
    root.classList.add('is-armed');
    inView(root, () => root.classList.add('is-in'));
  }
  // MoxKit Portfolio Showcase: the project under the mouse (or chosen with Click, a tap or the keyboard)
  // shows its picture. On touch, and with Click, the first click shows a project and the next one follows its link.
  function initShowcase(root) {
    const items = [...root.querySelectorAll(':scope > .moxkit-pfs-items > .moxkit-pfs-item')];
    const slides = [...root.querySelectorAll(':scope > .moxkit-pfs-media > .moxkit-pfs-slide')];
    const start = Math.max(0, items.findIndex(item => item.classList.contains('is-active')));
    const onHover = root.dataset.trigger !== 'click';
    let current = start, pointer = 'mouse';
    // Expanding columns: the active column grows while all projects fit in one row (the column count is per device).
    const widen = () => {
      if (root.dataset.design !== 'expand') return;
      const cols = parseFloat(getComputedStyle(root).getPropertyValue('--moxkit-pfs-cols')) || items.length;
      root.classList.toggle('is-row', cols >= items.length);
    };
    const show = index => {
      if (index === current) return;
      // Slide, Wipe and the Accent line follow the pointer: from the left when it moves right.
      root.dataset.dir = index > current ? 'next' : 'prev';
      slides.forEach((slide, i) => slide.classList.toggle('is-prev', i === current));
      // Slide and Wipe start from the side set above: apply it before the picture becomes active.
      if (/^(slide|wipe)$/.test(root.dataset.effect)) void root.offsetWidth;
      current = index;
      items.forEach((item, i) => item.classList.toggle('is-active', i === index));
      slides.forEach((slide, i) => slide.classList.toggle('is-active', i === index));
    };
    if (root.dataset.design === 'expand') {
      widen();
      // The column count changes per device (one shared resize listener), and the editor restyles without rendering again.
      root.moxkitWiden = widen;
      onRestyle(root, widen);
    }
    root.addEventListener('pointerdown', event => { pointer = event.pointerType || 'mouse'; }, { passive: true });
    items.forEach((item, i) => {
      item.addEventListener('pointerenter', event => { if (onHover && event.pointerType === 'mouse') show(i); });
      // Keyboard focus only: a mouse press focuses the link too, and that must not count as the first click.
      item.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) show(i); });
      item.addEventListener('click', event => {
        if (i === current || (onHover && pointer === 'mouse')) return;
        event.preventDefault();
        show(i);
      });
    });
    root.addEventListener('pointerleave', event => {
      if (onHover && root.dataset.stay === 'no' && event.pointerType === 'mouse') show(start);
    });
  }
  // MoxKit Crypto Prices. Numbers are written exactly like the PHP render (data-fmt: symbol, decimals, separators).
  function cryptoNumbers(fmt) {
    const plain = (v, d) => {
      const parts = Math.abs(v).toFixed(d).split('.');
      return (v < 0 ? '-' : '') + parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, fmt.ts || ',') + (parts[1] ? (fmt.dp || '.') + parts[1] : '');
    };
    const decimals = (v, dec) => {
      v = Math.abs(v);
      if (v >= 1 || v === 0) return v >= 1 && dec > 4 ? 4 : dec;
      if (v >= 0.01) return 4;
      return Math.min(12, 3 - Math.floor(Math.log10(v)));
    };
    const money = (usd, rate, compact) => {
      if (usd === null || usd === '' || !Number.isFinite(+usd)) return '–';
      const v = usd * rate;
      if (compact && Math.abs(v) >= 1e3) {
        for (const [size, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
          if (Math.abs(v) >= size) return fmt.sym + plain(v / size, 2) + unit;
        }
      }
      return fmt.sym + plain(v, decimals(v, fmt.dec));
    };
    const percent = p => (p === null || p === '' || !Number.isFinite(+p)) ? '–' : (p > 0 ? '+' : p < 0 ? '−' : '') + plain(Math.abs(p), 2) + '%';
    return { plain, decimals, money, percent };
  }
  // Widgets that ask for fresh prices at the same moment share one request (the route takes up to 50 coins).
  const cryptoQueue = new Map();
  function cryptoFetch(rest, ids) {
    let batch = cryptoQueue.get(rest);
    if (!batch) {
      batch = { ids: new Set(), waiting: [] };
      cryptoQueue.set(rest, batch);
      setTimeout(() => {
        cryptoQueue.delete(rest);
        const all = [...batch.ids], parts = [];
        for (let i = 0; i < all.length; i += 50) parts.push(all.slice(i, i + 50));
        Promise.all(parts.map(part => fetch(rest + (rest.indexOf('?') < 0 ? '?' : '&') + 'ids=' + encodeURIComponent(part.join(',')))
          .then(r => (r.ok ? r.json() : null)).catch(() => null)))
          .then(results => {
            const merged = { coins: {}, rates: null, t: 0 };
            results.forEach(data => {
              if (!data || !data.coins) return;
              Object.assign(merged.coins, data.coins);
              merged.rates = merged.rates || data.rates;
              merged.t = merged.t ? Math.min(merged.t, data.t || merged.t) : data.t;
            });
            batch.waiting.forEach(done => done(Object.keys(merged.coins).length ? merged : null));
          });
      }, 50);
    }
    ids.split(',').forEach(id => id && batch.ids.add(id));
    return new Promise(done => batch.waiting.push(done));
  }
  function initCrypto(root) {
    let fmt = {};
    try { fmt = JSON.parse(root.dataset.fmt || '{}'); } catch (e) { /* keep the defaults */ }
    const num = cryptoNumbers(fmt);
    let rate = parseFloat(root.dataset.rate) || 1;
    // Ticker: enough copies of the coin list to fill the bar, moving by exactly one copy for a seamless loop.
    const ticker = root.querySelector('.moxkit-cp-ticker');
    if (ticker) {
      const track = ticker.querySelector('.moxkit-cp-track'), run = track && track.querySelector('.moxkit-cp-run');
      const speed = Math.max(10, parseFloat(ticker.dataset.speed) || 50);
      const fit = () => {
        const width = run.getBoundingClientRect().width;
        if (!width) return;
        const need = Math.ceil(ticker.clientWidth / width) + 1;
        while (track.children.length < need) {
          const copy = run.cloneNode(true);
          copy.setAttribute('aria-hidden', 'true');
          track.appendChild(copy);
        }
        track.style.setProperty('--moxkit-cp-shift', -width + 'px');
        track.style.setProperty('--moxkit-cp-dur', (width / speed).toFixed(2) + 's');
      };
      if (run) {
        fit();
        // The bar, and the coin list itself: its width changes when fonts or logos arrive, and the loop must move by exactly that.
        if ('ResizeObserver' in window) {
          const watch = new ResizeObserver(() => requestAnimationFrame(fit));
          watch.observe(ticker);
          watch.observe(run);
        }
      }
    }
    // Table: a column title sorts the rows; numbers start with the largest, the rank and the name with the first.
    const table = root.querySelector('.moxkit-cp-table[data-sortable]');
    if (table) {
      table.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => {
        const th = button.closest('th'), key = button.dataset.sort, now = th.getAttribute('aria-sort');
        const ascending = now ? now === 'descending' : (key === 'coin' || key === 'rank');
        table.querySelectorAll('thead th').forEach(cell => cell.removeAttribute('aria-sort'));
        th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
        const value = row => {
          const cell = row.querySelector('.moxkit-cp-c-' + key);
          const source = cell && (cell.hasAttribute('data-sort-v') ? cell : cell.querySelector('[data-v]'));
          const raw = source ? (source.getAttribute('data-sort-v') ?? source.dataset.v) : '';
          return key === 'coin' ? String(raw).toLowerCase() : parseFloat(raw);
        };
        const body = table.tBodies[0];
        [...body.rows].sort((a, b) => {
          const x = value(a), y = value(b);
          if (key !== 'coin' && (Number.isNaN(x) || Number.isNaN(y))) return Number.isNaN(x) - Number.isNaN(y);
          const order = key === 'coin' ? String(x).localeCompare(String(y)) : x - y;
          return ascending ? order : -order;
        }).forEach(row => body.appendChild(row));
      }));
    }
    // Converter: any choice into any other, through what one unit of each is worth in US dollars.
    const conv = root.querySelector('.moxkit-cp-conv');
    let units = null;
    if (conv) {
      try { units = JSON.parse(conv.dataset.units || '{}'); } catch (e) { units = {}; }
      const amount = conv.querySelector('input'), from = conv.querySelector('[data-role=from]'), to = conv.querySelector('[data-role=to]');
      const out = conv.querySelector('.moxkit-cp-result'), swap = conv.querySelector('.moxkit-cp-swap');
      const calc = () => {
        const a = parseFloat(amount.value), one = units[from.value], two = units[to.value];
        if (!one || !two || !(a >= 0)) { out.textContent = '–'; return; }
        const v = a * one[0] / two[0];
        out.textContent = two[2] + num.plain(v, num.decimals(v, two[3])) + (two[2] ? '' : ' ' + two[1]);
      };
      amount.addEventListener('input', calc);
      from.addEventListener('change', calc);
      to.addEventListener('change', calc);
      swap.addEventListener('click', () => {
        const first = from.value;
        from.value = to.value;
        to.value = first;
        swap.classList.toggle('is-turned');
        calc();
      });
      conv.moxkitCalc = calc;
    }
    // Fresh prices from this site's REST route (never from CoinGecko), only while the page is visible.
    const every = parseInt(root.dataset.refresh, 10) || 0;
    const editing = !!(window.elementorFrontend && window.elementorFrontend.isEditMode && window.elementorFrontend.isEditMode());
    if (!every || editing || !root.dataset.rest || !root.dataset.ids || !window.fetch) return;
    const slot = { price: 0, '1h': 1, '24h': 2, '7d': 3, mcap: 4, vol: 5, high: 6, low: 7 };
    const apply = data => {
      if (!data || !data.coins) return;
      if (data.rates && data.rates[fmt.code]) rate = data.rates[fmt.code];
      root.querySelectorAll('[data-coin]').forEach(item => {
        const row = data.coins[item.dataset.coin];
        if (!row) return;
        item.querySelectorAll('[data-f]').forEach(cell => {
          const kind = cell.dataset.f, v = row[slot[kind]];
          if (v === undefined) return;
          const before = parseFloat(cell.dataset.v);
          cell.dataset.v = v === null ? '' : v;
          if (kind === '1h' || kind === '24h' || kind === '7d') {
            cell.textContent = num.percent(v);
            cell.classList.toggle('is-up', v > 0);
            cell.classList.toggle('is-down', v < 0);
            cell.classList.toggle('is-flat', !v);
            return;
          }
          cell.textContent = num.money(v, rate, !!fmt.cmp && (kind === 'mcap' || kind === 'vol'));
          if (kind === 'price' && Number.isFinite(before) && v !== null && v !== before) {
            cell.classList.remove('is-tick-up', 'is-tick-down');
            void cell.offsetWidth; // restart the flash
            cell.classList.add(v > before ? 'is-tick-up' : 'is-tick-down');
          }
        });
      });
      if (units) {
        Object.keys(data.coins).forEach(id => { if (units['c:' + id] && data.coins[id][0]) units['c:' + id][0] = data.coins[id][0]; });
        Object.keys(units).forEach(key => { const code = key.slice(2); if (key.startsWith('f:') && data.rates && data.rates[code]) units[key][0] = 1 / data.rates[code]; });
        conv.moxkitCalc();
      }
      if (data.t) root.dataset.t = data.t;
    };
    const load = () => {
      if (!root.isConnected) { clearInterval(timer); return; }
      if (document.hidden) return;
      cryptoFetch(root.dataset.rest, root.dataset.ids).then(apply);
    };
    const stale = () => Date.now() / 1000 - (parseInt(root.dataset.t, 10) || 0) > every;
    const timer = setInterval(load, every * 1000);
    // A page served from a page cache can be old: bring it up to date at once, and again when the tab comes back.
    if (stale()) load();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && stale()) load(); });
  }
  function init(scope = document) {
    scope.querySelectorAll('.moxkit-cp').forEach(root => {
      if (initialized.has(root)) return;
      initialized.add(root);
      initCrypto(root);
    });
    scope.querySelectorAll('.moxkit-pfs').forEach(root => {
      if (initialized.has(root)) return;
      initialized.add(root);
      initShowcase(root);
    });
    scope.querySelectorAll('.moxkit-al').forEach(list => {
      if (initialized.has(list)) return;
      initialized.add(list);
      initAdvancedList(list);
    });
    scope.querySelectorAll('.moxkit-xh').forEach(heading => {
      if (initialized.has(heading)) return;
      initialized.add(heading);
      initHeading(heading);
    });
    scope.querySelectorAll('.moxkit-testimonials').forEach(list => {
      if (initialized.has(list)) return;
      initialized.add(list);
      initTestimonials(list);
    });
    scope.querySelectorAll('[data-moxkit-btn]').forEach(btn => {
      if (initialized.has(btn)) return;
      initialized.add(btn);
      initButton(btn);
    });
    // Popular Posts swipeable row: the buttons move by one post and switch off at either end.
    scope.querySelectorAll('.moxkit-pp--carousel').forEach(pp => {
      const list = pp.querySelector('.moxkit-pp-list');
      const prev = pp.querySelector('.moxkit-pp-prev'), next = pp.querySelector('.moxkit-pp-next');
      if (!list || !prev || !next || initialized.has(pp)) return;
      initialized.add(pp);
      const step = () => {
        const item = list.querySelector('.moxkit-pp-item');
        return item ? item.getBoundingClientRect().width + (parseFloat(getComputedStyle(list).columnGap) || 0) : list.clientWidth;
      };
      // Right-to-left pages scroll toward negative positions.
      const rtl = getComputedStyle(list).direction === 'rtl' ? -1 : 1;
      const update = () => {
        const max = list.scrollWidth - list.clientWidth - 2;
        const at = Math.abs(list.scrollLeft);
        prev.disabled = at <= 2;
        next.disabled = at >= max;
      };
      prev.addEventListener('click', () => list.scrollBy({ left: -step() * rtl, behavior: reduceMotion ? 'auto' : 'smooth' }));
      next.addEventListener('click', () => list.scrollBy({ left: step() * rtl, behavior: reduceMotion ? 'auto' : 'smooth' }));
      list.addEventListener('scroll', update, { passive: true });
      if ('ResizeObserver' in window) new ResizeObserver(update).observe(list);
      update();
    });
    scope.querySelectorAll('.moxkit-accordion').forEach(accordion => {
      if (initialized.has(accordion)) return;
      initialized.add(accordion);
      initAccordion(accordion);
    });
    scope.querySelectorAll('.moxkit-progress').forEach(bar => {
      if (initialized.has(bar)) return;
      initialized.add(bar);
      const fill = bar.querySelector('.moxkit-progress-fill');
      const ring = bar.querySelector('.moxkit-progress-ring-fill');
      const num = bar.querySelector('[data-progress-count]');
      const target = clampPercent(parseFloat(bar.dataset.target));
      if (fill) fill.style.width = target + '%';
      const set = value => {
        if (fill) fill.style.transform = `scaleX(${target > 0 ? value / target : 0})`;
        if (ring) {
          ring.setAttribute('stroke-dashoffset', String(100 - value));
          ring.style.visibility = value > 0 ? 'visible' : 'hidden';
        }
        if (num) num.textContent = fmtNumber(Math.round(value), 0);
      };
      if (reduceMotion || bar.dataset.animate === 'no') { set(target); return; }
      inView(bar, () => {
        const start = performance.now();
        (function tick(now) {
          if (!bar.isConnected) return;
          const p = Math.min(1, (now - start) / 1200);
          set(target * (1 - Math.pow(1 - p, 3)));
          if (p < 1) requestAnimationFrame(tick); else set(target);
        })(start);
      });
    });
    scope.querySelectorAll('.moxkit-pie').forEach(pie => {
      if (initialized.has(pie)) return;
      initialized.add(pie);
      const num = pie.querySelector('[data-pie-count]');
      inView(pie, () => animatePie(pie, num));
    });
    scope.querySelectorAll('.moxkit-stat').forEach(stat => {
      if (initialized.has(stat)) return;
      initialized.add(stat);
      const num = stat.querySelector('[data-stat-count]');
      if (num) initCounter(stat, num);
    });
    scope.querySelectorAll('.moxkit-process--horizontal.moxkit-process--connected').forEach(process => {
      const list = process.querySelector(':scope > .moxkit-process-list');
      if (!list || list.moxkitResize) return;
      list.moxkitResize = () => layoutProcess(process);
      layoutProcess(process);
      onRestyle(process, list.moxkitResize);
      if (navigationObserver) navigationObserver.observe(list);
      else window.addEventListener('resize', list.moxkitResize, { passive: true });
    });
    scope.querySelectorAll('.moxkit-flip').forEach(flip => {
      if (initialized.has(flip)) return;
      initialized.add(flip);
      initFlip(flip);
    });
    // Chart entrance: hide the marks, then play the chosen animation once the chart is visible.
    scope.querySelectorAll('.moxkit-chart').forEach(chart => {
      const anim = chart.dataset.anim;
      if (initialized.has(chart) || reduceMotion || !anim || anim === 'none') return;
      initialized.add(chart);
      chart.querySelectorAll('.moxkit-chart-line').forEach(line => line.style.setProperty('--moxkit-len', Math.ceil(line.getTotalLength())));
      chart.classList.add('is-armed');
      inView(chart, () => requestAnimationFrame(() => {
        chart.classList.add('is-inview');
        // Drop the finished animations so hover styles (e.g. dimming other bars) apply again.
        const duration = parseFloat(getComputedStyle(chart).getPropertyValue('--moxkit-chart-dur')) || 900;
        setTimeout(() => chart.classList.add('is-done'), duration * 3 + 400);
      }));
    });
    // Process "draw" connectors: hide lines and markers, then reveal them in order once visible.
    scope.querySelectorAll('.moxkit-process[data-line-anim="draw"]').forEach(process => {
      if (initialized.has(process) || reduceMotion) return;
      initialized.add(process);
      process.classList.add('is-armed');
      inView(process, () => requestAnimationFrame(() => requestAnimationFrame(() => process.classList.add('is-inview'))));
    });
    // Advanced Rating entrance: hide the fill / icons, then play once the rating is visible.
    scope.querySelectorAll('.moxkit-arating').forEach(rating => {
      const anim = rating.dataset.anim;
      if (initialized.has(rating) || reduceMotion || !anim || anim === 'none') return;
      initialized.add(rating);
      rating.classList.add('is-armed');
      inView(rating, () => requestAnimationFrame(() => requestAnimationFrame(() => rating.classList.add('is-inview'))));
    });
    scope.querySelectorAll('.moxkit-countdown').forEach(cd => {
      if (initialized.has(cd)) return;
      initialized.add(cd);
      initCountdown(cd);
    });
    scope.querySelectorAll('.moxkit-navmenu__container').forEach(nav => {
      if (initialized.has(nav)) return;
      initialized.add(nav);
      const toggle = nav.querySelector('.moxkit-navmenu__toggle');
      const menu = nav.querySelector('.moxkit-navmenu');
      const panel = nav.querySelector('.moxkit-navmenu__panel');
      const closeButton = panel?.querySelector('.moxkit-navmenu__close');
      if (!menu) return;
      nav.classList.add('moxkit-navmenu--ready');
      const foot = panel?.querySelector('.moxkit-navmenu__panel-foot') || null;
      const effect = nav.dataset.pageEffect || 'dim';
      const root = document.documentElement;
      const drill = nav.classList.contains('moxkit-navmenu--drill');
      // Items enter one after another: each top-level item knows its place.
      [...menu.children].forEach((item, i) => item.style.setProperty('--moxkit-i', i));
      let closing = 0, openWidth = 0;
      // The page behind a side panel can be pushed aside or shrink back (classes on <html>, read by nav-menu.css).
      const pageFx = open => {
        if (reduceMotion || !panel || !['push', 'scale'].includes(effect)) return;
        if (open) {
          const width = panel.getBoundingClientRect().width;
          const fromLeft = panel.classList.contains('moxkit-navmenu__panel--left');
          root.style.setProperty('--moxkit-sy', window.scrollY + 'px');
          root.style.setProperty('--moxkit-push', (fromLeft ? width : -width) + 'px');
          root.classList.add('moxkit-navfx', 'moxkit-navfx--' + effect);
          requestAnimationFrame(() => root.classList.add('moxkit-navfx-open'));
        } else if (root.classList.contains('moxkit-navfx')) {
          root.classList.remove('moxkit-navfx-open');
          setTimeout(() => {
            if (!root.classList.contains('moxkit-navfx-open')) root.classList.remove('moxkit-navfx', 'moxkit-navfx--push', 'moxkit-navfx--scale');
          }, 520);
        }
      };
      const finish = focus => {
        clearTimeout(closing);
        closing = 0;
        panel?.classList.remove('is-closing');
        if (panel?.open) panel.close();
        if (panel?.contains(menu)) nav.insertBefore(menu, panel);
        if (focus && toggle && nav.classList.contains('moxkit-navmenu--collapsed')) toggle.focus();
      };
      const close = (focus = false, now = false) => {
        menu.classList.remove('moxkit-navmenu--open');
        toggle?.setAttribute('aria-expanded', 'false');
        nav.querySelectorAll('.moxkit-navmenu__submenu-toggle').forEach(button => {
          button.moxkitReset?.();
        });
        closeButton?.classList.remove('is-x');
        pageFx(false);
        // The panel plays its way out before the dialog closes, unless the layout switched or motion is reduced.
        if (panel?.open && !now && !reduceMotion) {
          if (!closing) {
            panel.classList.add('is-closing');
            closing = setTimeout(() => finish(focus), panel.classList.contains('moxkit-navmenu__panel--circle') ? 400 : 260);
          }
          return;
        }
        finish(focus);
      };
      nav.moxkitClose = close;
      nav.moxkitResize = () => {
        // The open panel locks the page scroll, so the scrollbar's width returns to the layout. That alone must not
        // switch to the desktop menu, which would close the panel right after it opened. A real window resize still does.
        if (panel?.open && window.innerWidth === openWidth) return;
        const custom = nav.dataset.breakpoint === 'custom';
        const size = Number(nav.dataset.breakpointSize) || 1024;
        const unit = nav.dataset.breakpointUnit;
        const viewport = document.documentElement.clientWidth;
        const units = { px: 1, em: parseFloat(getComputedStyle(nav).fontSize), rem: parseFloat(getComputedStyle(document.documentElement).fontSize), '%': viewport / 100, vw: viewport / 100, vh: window.innerHeight / 100 };
        const collapsed = !!toggle && nav.dataset.breakpoint !== 'none' && (custom ? nav.clientWidth : viewport) <= size * (units[unit] || 1);
        if (collapsed !== nav.classList.contains('moxkit-navmenu--collapsed')) {
          const restore = menu.contains(document.activeElement) || !!panel?.contains(document.activeElement);
          const restoreDesktop = restore || document.activeElement === toggle;
          nav.classList.toggle('moxkit-navmenu--collapsed', collapsed);
          close(restore && collapsed, true);
          if (!collapsed && restoreDesktop) menu.querySelector('a')?.focus();
        }
      };
      // A full-width dropdown lines up with the left edge of the screen.
      const fullWidth = () => {
        const custom = nav.classList.contains('moxkit-navmenu--dd-custom');
        if (!custom && !nav.classList.contains('moxkit-navmenu--dd-full') && !nav.classList.contains('moxkit-navmenu--mega-screen')) return;
        const box = nav.getBoundingClientRect(), vw = document.documentElement.clientWidth;
        nav.style.setProperty('--moxkit-nav-x', box.left + 'px');
        nav.style.setProperty('--moxkit-vw', vw + 'px');
        if (!custom || !nav.classList.contains('moxkit-navmenu--collapsed')) return;
        // A custom width opens toward the middle of the screen and stays 16px clear of both edges.
        const probe = parseFloat(getComputedStyle(menu).width) || 300;
        const width = Math.min(probe, vw - 32);
        let x = box.left + box.width / 2 > vw / 2 ? box.width - width : 0;
        x = Math.min(Math.max(x, 16 - box.left), vw - 16 - width - box.left);
        nav.style.setProperty('--moxkit-dd-x', x + 'px');
      };
      window.addEventListener('resize', fullWidth, { passive: true });
      toggle?.addEventListener('click', () => {
        fullWidth();
        const open = menu.classList.toggle('moxkit-navmenu--open');
        toggle.setAttribute('aria-expanded', String(open));
        if (!open) { close(); return; }
        // Measured again now that the dropdown is shown, so a custom width can be placed.
        fullWidth();
        if (nav.classList.contains('moxkit-navmenu--collapsed') && panel && typeof panel.showModal === 'function') {
          finish(false);
          // The circle grows out of the button that opened it.
          const r = toggle.getBoundingClientRect();
          panel.style.setProperty('--moxkit-ox', (r.left + r.width / 2) + 'px');
          panel.style.setProperty('--moxkit-oy', (r.top + r.height / 2) + 'px');
          panel.insertBefore(menu, foot);
          openWidth = window.innerWidth;
          panel.showModal();
          closeButton?.focus();
          pageFx(true);
          requestAnimationFrame(() => requestAnimationFrame(() => closeButton?.classList.add('is-x')));
        }
      });
      // A side drawer closes when the dimmed page beside it is tapped.
      panel?.addEventListener('click', event => {
        if (event.target !== panel) return;
        const r = panel.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close(true);
      });
      closeButton?.addEventListener('click', () => close(true));
      panel?.addEventListener('cancel', event => { event.preventDefault(); close(true); });
      panel?.addEventListener('close', () => {
        // A queued close event must not dismiss a panel that has already reopened.
        if (!panel.open && panel.contains(menu)) close(true, true);
      });
      // Drill-down submenus: the menu grows to the open level, and each level gets a Back row.
      const drillHeight = () => {
        if (!drill) return;
        const open = [...menu.querySelectorAll('.moxkit-navmenu--submenu-open > .sub-menu')].pop();
        menu.style.minHeight = open && nav.classList.contains('moxkit-navmenu--collapsed') ? open.scrollHeight + 'px' : '';
      };
      if (drill) {
        menu.querySelectorAll('.sub-menu').forEach(sub => {
          const trigger = sub.parentElement.querySelector(':scope > .moxkit-navmenu__item-row > .moxkit-navmenu__submenu-toggle');
          if (!trigger || sub.querySelector(':scope > .moxkit-navmenu__back')) return;
          const back = document.createElement('li');
          back.className = 'moxkit-navmenu__back';
          const button = document.createElement('button');
          button.type = 'button';
          button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          const label = document.createElement('span');
          label.textContent = (nav.dataset.backLabel || 'Back') + ': ' + (trigger.querySelector('.moxkit-menu-text')?.textContent || trigger.textContent).trim();
          button.append(label);
          button.addEventListener('click', () => { trigger.moxkitReset?.(); trigger.focus(); });
          back.append(button);
          sub.prepend(back);
        });
      }
      menu.addEventListener('click', event => {
        const link = event.target.closest('a');
        if (panel?.open && link && !event.defaultPrevented && link.getAttribute('href') && link.getAttribute('href') !== '#') close(true);
      });
      nav.querySelectorAll('.moxkit-navmenu__submenu-toggle').forEach(trigger => {
        const item = trigger.closest('li');
        // A parent with its own URL stays a link: its text opens the page and only the arrow opens the submenu.
        // A parent linked to "#" (or set to open the submenu) acts as a disclosure button as a whole.
        const href = (trigger.getAttribute('href') || '').trim();
        const split = !nav.classList.contains('moxkit-navmenu--parent-toggle') && href !== '' && href !== '#' && !/^javascript:/i.test(href);
        if (split) trigger.classList.add('moxkit-navmenu__submenu-toggle--link');
        else trigger.setAttribute('role', 'button');
        const setOpen = open => {
          item.classList.toggle('moxkit-navmenu--submenu-open', open);
          trigger.setAttribute('aria-expanded', String(open));
          if (!open) {
            item.querySelectorAll('.moxkit-navmenu__submenu-toggle').forEach(child => {
              if (child !== trigger) child.moxkitReset?.();
            });
          }
          drillHeight();
          const sub = item.querySelector(':scope > .moxkit-navmenu__mega');
          if (open && sub && !nav.classList.contains('moxkit-navmenu--collapsed')) placeMega(sub);
        };
        trigger.moxkitReset = () => setOpen(false);
        trigger.moxkitSet = setOpen;
        const inMega = () => !!trigger.closest('.moxkit-navmenu__mega') && !nav.classList.contains('moxkit-navmenu--collapsed');
        trigger.addEventListener('click', event => {
          if (inMega()) return;
          if (split && !event.target.closest('.moxkit-submenu-indicator')) return;
          event.preventDefault();
          const open = trigger.getAttribute('aria-expanded') !== 'true';
          setOpen(open);
          // In a drill-down the new level covers the trigger, so focus moves to its Back row.
          if (open && drill && nav.classList.contains('moxkit-navmenu--collapsed')) item.querySelector(':scope > .sub-menu > .moxkit-navmenu__back > button')?.focus({ preventScroll: true });
        });
        trigger.addEventListener('keydown', event => {
          // Anchors already synthesize clicks for Enter; add native-button Space behavior.
          // On a parent that is a link, Enter opens the page, and Space or Arrow Down opens the submenu.
          if (inMega()) return;
          if (event.key === ' ') {
            event.preventDefault();
            setOpen(trigger.getAttribute('aria-expanded') !== 'true');
          } else if (split && event.key === 'ArrowDown' && trigger.getAttribute('aria-expanded') !== 'true') {
            event.preventDefault();
            setOpen(true);
            item.querySelector(':scope > .sub-menu a, :scope > .sub-menu button')?.focus();
          }
        });
      });
      initNavDesktop(nav, menu);
      nav.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const item = event.target.closest('.moxkit-navmenu--submenu-open');
        if (item) {
          const button = item.querySelector('.moxkit-navmenu__submenu-toggle');
          button.moxkitReset();
          button.focus();
        } else close(true);
        event.preventDefault();
        event.stopPropagation();
      });
      nav.moxkitResize();
      navigationObserver?.observe(nav);
    });
    scope.querySelectorAll('.moxkit-aimg').forEach(aimg => {
      if (initialized.has(aimg)) return;
      initialized.add(aimg);
      const reveal = aimg.getAttribute('data-reveal');
      if (reveal && reveal !== 'none' && !reduceMotion) {
        aimg.classList.add('moxkit-aimg-armed');
        const masks = { blinds: blindsMask, tiles: tilesMask, brush: brushMask };
        const play = reveal === 'ink' ? inkReveal : reveal === 'liquify' ? liquifyReveal : reveal === 'swirl' ? swirlReveal
          : masks[reveal] ? el => maskReveal(el, masks[reveal])
          : ['wipe', 'iris', 'diamond', 'curtain'].includes(reveal) ? clipReveal : el => el.classList.add('is-revealed');
        inView(aimg, () => play(aimg));
      }
      if (aimg.classList.contains('moxkit-aimg-hover--bulge') && !reduceMotion) bulgeHover(aimg);
      if (aimg.getAttribute('data-ripple') === 'yes' && !reduceMotion) {
        const frame = aimg.querySelector('.moxkit-aimg-frame');
        const cont = aimg.querySelector('.moxkit-aimg-ripples');
        if (frame && cont) {
          let last = 0;
          frame.addEventListener('pointermove', event => {
            const now = performance.now();
            if (now - last < 90) return;
            last = now;
            const rect = frame.getBoundingClientRect();
            const dot = document.createElement('span');
            dot.className = 'moxkit-aimg-ripple';
            dot.style.left = (event.clientX - rect.left) + 'px';
            dot.style.top = (event.clientY - rect.top) + 'px';
            cont.appendChild(dot);
            dot.addEventListener('animationend', () => dot.remove());
          }, { passive: true });
        }
      }
    });
  }
  document.addEventListener('click', event => {
    // nodeType, not instanceof: editor previews hold elements created by the editor window.
    if (!event.target || event.target.nodeType !== 1) return;
    const target = event.target;
    const cover = target.closest('.moxkit-video-cover');
    if (cover) {
      const frame = cover.closest('.moxkit-video-frame');
      const template = frame.querySelector('template');
      if (!template) return;
      const player = template.content.firstElementChild.cloneNode(true);
      // A deliberate play click may start playback; privacy embeds stay inert until this point.
      if (player.tagName === 'IFRAME') {
        const url = new URL(player.src);
        url.searchParams.set('autoplay', '1');
        player.src = url.toString();
      }
      frame.append(player);
      cover.remove();
      template.remove();
      player.setAttribute('tabindex', '0');
      player.focus();
      if (player.tagName === 'VIDEO') player.play().catch(() => { player.controls = true; });
    }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
  else init();
  function registerElementor() {
    window.elementorFrontend?.hooks.addAction('frontend/element_ready/global', scope => init(scope[0]));
  }
  if (window.elementorFrontend?.hooks) registerElementor();
  else if (window.jQuery) window.jQuery(window).on('elementor/frontend/init', registerElementor);
})();
