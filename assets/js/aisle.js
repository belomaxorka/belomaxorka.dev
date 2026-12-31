// The aisle: the rack changes without a reload. Links to the row's racks (<html data-racks>), the arrow keys and a
// swipe fetch the rack's page and swap #room; aisle.css moves the camera (View Transitions, or a copy of the old rack).
// rack:swap: the new room is in place (detail.quiet: no animation); rack:landed: it has arrived (detail.dir, and
// detail.quiet when the camera did not move: no animation, or a swap cut short by the next one). Without JS, or when
// the fetch fails, a plain navigation.
(() => {
  const root = document.documentElement;
  const order = (root.dataset.racks || '').trim().split(/\s+/);
  const $ = (sel) => document.querySelector(sel);
  const indexOf = (path) => order.indexOf(path);
  const pathOf = (a) => new URL(a.getAttribute('href'), location.href).pathname;
  const signs = () => [...document.querySelectorAll('#aisle .signs a')];

  // The rack on screen, by its lit sign (?open=<unit> is the same rack with a unit pulled out).
  const shown = () => { const a = $('#aisle .signs a[aria-current]'); return a ? indexOf(pathOf(a)) : -1; };
  let here = location.pathname + location.search; // the address of the page shown
  let aim = -1; // where we are going or have arrived: the arrow keys count from it (the sign changes only after the swap)

  // ---------- which links to take over ----------
  // The plain left click only, on this site, to a rack's path without a query (?open needs a real load).
  function linkOf(e) {
    if (e.defaultPrevented || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null;
    const url = new URL(a.getAttribute('href'), location.href);
    if (url.origin !== location.origin || url.search || indexOf(url.pathname) < 0) return null;
    return { a, url };
  }

  document.addEventListener('click', (e) => {
    const l = linkOf(e);
    if (!l) return;
    e.preventDefault();
    go(l.url, { via: l.a });
  });

  // A prepared page is a detached document. Nothing in it starts polling or counts as a
  // visit. swap() moves its nodes into the page, so each entry can only be used once.
  const prepared = new Map();
  const FRESH = 20000; // shorter than the lab's and the UPS's update intervals
  function take(path) {
    const item = prepared.get(path);
    if (!item) return;
    prepared.delete(path);
    clearTimeout(item.timer);
    // Timers can run late after the tab (or device) has slept.
    if (Date.now() >= item.until) { item.ctl.abort(); return; }
    return item;
  }

  function prepare(url, background) {
    const path = url.pathname;
    if (url.origin !== location.origin || url.search || path === location.pathname || indexOf(path) < 0) return;
    if (prepared.has(path) || path === order[aim]) return;
    const ctl = new AbortController();
    const ttl = background ? FRESH : 3000;
    const p = load(url, ctl.signal, background ? 'low' : 'auto');
    const discard = () => {
      if (prepared.get(path)?.ctl === ctl) take(path)?.ctl.abort();
    };
    const item = { p, ctl, ready: false, until: Date.now() + ttl, timer: setTimeout(discard, ttl) };
    prepared.set(path, item);
    p.then(() => { item.ready = true; }, discard);
  }

  function canWarm() {
    const c = navigator.connection;
    return !document.hidden && navigator.onLine !== false && !c?.saveData && !/2g/.test(c?.effectiveType);
  }

  // One idle pass from home, not a polling loop. Prioritise the home rack's own assets.
  function warm() {
    if (here !== '/' || !canWarm()) return;
    const start = () => {
      if (here !== '/' || !canWarm() || root.classList.contains('hop-wait')) return;
      for (const path of order.slice(1, 3)) prepare(new URL(path, location.href), true);
    };
    if (window.requestIdleCallback) requestIdleCallback(start, { timeout: 350 });
    else setTimeout(start, 250);
  }
  document.addEventListener('DOMContentLoaded', warm, { once: true });
  document.addEventListener('rack:landed', warm);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) warm();
    else for (const path of prepared.keys()) take(path)?.ctl.abort();
  });

  // If the visitor stayed longer than FRESH, hovering or tabbing to a sign gives
  // that rack a head start again. A touch that starts a scroll never does.
  function anticipate(e) {
    if (e.type === 'pointerover' && e.pointerType !== 'mouse') return;
    const a = e.target.closest?.('#aisle a[href]');
    if (!a || a.contains(e.relatedTarget) || !canWarm() || here !== '/') return;
    prepare(new URL(a.href), true);
  }
  document.addEventListener('pointerover', anticipate);
  document.addEventListener('focusin', anticipate);
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    const l = linkOf(e);
    if (l) prepare(l.url, false);
  });

  // ---------- the swap ----------
  let job = 0;    // the number of the latest swap: answers to the earlier ones are not needed any more
  let ctl = null; // its fetch

  async function go(url, { push = true, via = null } = {}) {
    const id = ++job;
    ctl?.abort();
    stop();
    if (url.pathname + url.search === here) { // the same rack: just to the top (or to the anchor)
      aim = -1;
      wait(-1);
      if (push && url.hash) history.pushState(history.state, '', url.hash);
      reveal(url);
      return;
    }
    const to = indexOf(url.pathname);
    aim = to;
    const item = url.search ? null : take(url.pathname);
    if (!item?.ready || scrollY > 0) wait(to, via);
    ctl = item?.ctl || new AbortController();
    const { signal } = ctl;
    let page;
    try {
      // Reuse even a request still on the wire. Retry a failed speculative load once
      // at normal priority, unless a newer navigation already cancelled this one.
      const p = item ? item.p.catch((err) => {
        if (signal.aborted) throw err;
        return load(url, signal);
      }) : load(url, signal);
      [page] = await Promise.all([p, toTop()]);
    } catch (err) {
      if (id !== job) return;
      aim = -1;
      wait(-1);
      location.href = url.href; // the server did not answer with a rack: let the browser go itself
      return;
    }
    if (id !== job) return;
    ctl = null;
    wait(-1);
    const dest = page.url.pathname + page.url.search;
    // A skipped View Transition still invokes its update callback. Commit the URL only
    // when the matching room actually replaces the old one.
    hop(shown(), to, url, (quiet) => {
      if (push) history.pushState({ rack: dest }, '', dest + url.hash);
      here = dest;
      swap(page.doc, quiet);
    });
  }

  // Preload visible images without blocking navigation on a slow cover or avatar.
  async function load(url, signal, priority = 'auto') {
    // X-Rack-Swap: not a visit yet (it may never be shown); swap() reports the rack it shows.
    const res = await fetch(url.href, { signal, priority, headers: { Accept: 'text/html', 'X-Rack-Swap': '1' } });
    const final = new URL(res.url || url.href);
    if (!res.ok || final.origin !== location.origin) throw new Error('HTTP ' + res.status);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    if (!doc.getElementById('room') || !doc.getElementById('rack')) throw new Error('not a rack page');
    for (const img of doc.querySelectorAll('#rack :is(.photo img, img.tray)[src]:not([loading="lazy"])')) {
      const i = new Image();
      i.src = img.getAttribute('src');
    }
    return { doc, url: final };
  }

  // While it loads: the sign we are going to blinks, the arrow nudges (aisle.css, .pending).
  function wait(to, via) {
    if (to < 0 && !root.classList.contains('hop-wait')) return;
    document.querySelectorAll('#aisle .pending').forEach((el) => el.classList.remove('pending'));
    const room = $('#room');
    root.classList.toggle('hop-wait', to >= 0);
    if (room) { if (to >= 0) room.setAttribute('aria-busy', 'true'); else room.removeAttribute('aria-busy'); }
    if (to < 0) return;
    signs().find((a) => indexOf(pathOf(a)) === to)?.classList.add('pending');
    if (via?.classList.contains('step')) via.classList.add('pending');
  }

  // Up to the aisle: the camera rises first, then moves. By hand (Rack.tween), not behavior: 'smooth', so it is the
  // same in every browser and we know when it ends. A new rise ends the one before at once.
  let rising = null; // { stop, done }
  function toTop() {
    if (rising) { rising.stop(); rising.done(); rising = null; }
    const y0 = scrollY;
    if (y0 < 1) return Promise.resolve();
    if (!Rack.motion()) { scrollTo(0, 0); return Promise.resolve(); }
    return new Promise((done) => {
      const me = rising = { done };
      me.stop = Rack.tween(Math.min(420, 160 + y0 / 8), (k) => scrollTo(0, y0 * (1 - k)), () => { if (rising === me) rising = null; done(); });
    });
  }

  function reveal(url) {
    const el = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (el) el.scrollIntoView({ behavior: Rack.motion() ? 'smooth' : 'auto' });
    else if (scrollY > 0) scrollTo({ top: 0, behavior: Rack.motion() ? 'smooth' : 'auto' });
  }

  // ---------- swapping the room ----------
  // The new page's <head> (title, meta, og:*, JSON-LD, the LCD palette) and <html> attributes come over, except viewport,
  // theme-color and what the visitor set.
  const HEAD = 'title, meta[name]:not([name="viewport"]):not([name="theme-color"]), meta[property], ' +
    'link[rel="canonical"], link[rel="alternate"], link[rel="me"], script[type="application/ld+json"]';
  const OWN = new Set(['class', 'style', 'data-theme', 'data-lcd']);

  function swap(doc, quiet = false) {
    const olds = [...document.head.querySelectorAll(HEAD)];
    const anchor = olds[0] || null;
    doc.head.querySelectorAll(HEAD).forEach((n) => document.head.insertBefore(n, anchor));
    olds.forEach((n) => n.remove());
    const pal = doc.getElementById('cover-palette'), mine = document.getElementById('cover-palette');
    if (pal && mine) mine.textContent = pal.textContent;
    for (const { name, value } of [...doc.documentElement.attributes]) {
      if (!OWN.has(name) && root.getAttribute(name) !== value) root.setAttribute(name, value);
    }
    const room = doc.getElementById('room'), old = $('#room');
    // The old units' components are destroyed here: Alpine's own clean-up skips a removed element it never started,
    // and the first page's #room is one, so its components (the guestbook's draft, listeners on window) would live on.
    // htmx polls of detached elements stop by themselves.
    window.Alpine?.destroyTree(old);
    old.replaceWith(room);
    if (window.htmx) htmx.process(room);
    fetch('/events/visit', { method: 'POST', keepalive: true }).catch(() => {}); // the rack is shown: a page view
    document.dispatchEvent(new CustomEvent('rack:swap', { detail: { quiet } }));
  }

  // After the swap: the old sign goes dark (.was), the focus goes where it was (an arrow or a sign), and screen
  // readers hear which rack this is.
  let live = null;
  function settle(from, focus, url) {
    signs().find((a) => indexOf(pathOf(a)) === from && !a.hasAttribute('aria-current'))?.classList.add('was');
    if (focus) (focus !== 'sign' && $(`#aisle a.step.${focus}`) || $('#aisle .signs a[aria-current]'))?.focus({ preventScroll: true });
    if (url.hash) reveal(url);
    const a = $('#aisle .signs a[aria-current]'), nav = $('#aisle');
    if (!a || !nav) return;
    if (!live) {
      live = document.createElement('p');
      live.className = 'sr-only';
      live.setAttribute('aria-live', 'polite');
      document.body.append(live);
    }
    const name = [...a.children].map((n) => n.textContent.trim()).filter(Boolean).join(' · ');
    live.textContent = (nav.dataset.now || '%s').replace('%s', name);
  }

  const focusOf = () => {
    const f = document.activeElement;
    return f instanceof Element && f.closest('#aisle') ? (f.dataset.step || 'sign') : null;
  };

  // ---------- the camera ----------
  const VARS = ['--hop-d', '--hop-s', '--cam0'];
  const CLASSES = ['hop', 'hop-vt', 'hop-fwd', 'hop-back', 'hop-signs'];
  let run = null; // the swap moving now: { dir, vt, ghost, timers, landed }

  function hop(from, to, url, update) {
    const dir = Math.sign(to - from), focus = focusOf();
    if (!Rack.motion() || !dir || !$('#rack') || !CSS.supports('grid-template-rows', 'subgrid')) {
      update(true);
      settle(from, focus, url);
      document.dispatchEvent(new CustomEvent('rack:landed', { detail: { dir, quiet: true } }));
      return;
    }
    // The row's step: from this rack to its neighbour in the hall; no neighbours in sight (a narrow screen): the
    // rack's width and the aisle.
    const room = $('#room'), rack = $('#rack'), nb = $('#room .hall .nb.r');
    const K = rack.getBoundingClientRect();
    const nbOn = nb && getComputedStyle(nb).display !== 'none';
    const D = nbOn ? nb.getBoundingClientRect().left + nb.offsetWidth / 2 - (K.left + K.width / 2) : K.width + 28;
    root.style.setProperty('--hop-d', dir * Math.round(D) + 'px');
    root.style.setProperty('--hop-s', dir);
    root.style.setProperty('--cam0', room.style.getPropertyValue('--cam') || from + 1);
    const me = run = { dir, timers: [], landed: false };
    const move = () => {
      if (run !== me) return;
      me.moved = true;
      update(false);
      if (me.ghost) $('#room').append(me.ghost);
      root.classList.add('hop', dir > 0 ? 'hop-fwd' : 'hop-back', 'hop-signs');
      settle(from, focus, url);
    };
    if (document.startViewTransition) {
      root.classList.add('hop-vt');
      me.vt = document.startViewTransition(move);
      me.vt.ready.catch(() => {}); // hidden tab or another click
      me.vt.updateCallbackDone.catch(() => { if (run === me) location.href = url.href; });
      me.vt.finished.then(() => land(me), () => land(me));
    } else {
      me.ghost = ghost(room, rack);
      move();
      // Wait for the real end of the animation, even if the first frame was late.
      const leaving = me.ghost.getAnimations().find((a) => a.animationName === 'hop-out');
      if (leaving) leaving.finished.then(() => land(me), () => land(me));
      else land(me);
    }
  }

  // Without View Transitions keep a single inert copy of the outgoing rack and all its cable layers.
  function ghost(room, rack) {
    const R = room.getBoundingClientRect(), K = rack.getBoundingClientRect();
    const g = rack.parentElement.cloneNode(true);
    g.className = 'hop-ghost';
    g.setAttribute('aria-hidden', 'true');
    g.setAttribute('x-ignore', '');
    g.inert = true;
    g.style.height = R.height + 'px';
    Object.assign(g.querySelector('.rack').style, {
      position: 'absolute', margin: '0', left: K.left - R.left + 'px', top: K.top - R.top + 'px', width: K.width + 'px',
    });
    g.querySelectorAll('[id], [x-data], [hx-trigger]').forEach((el) => {
      el.removeAttribute('id');
      el.removeAttribute('x-data');
      el.removeAttribute('hx-trigger');
    });
    return g;
  }

  function land(me) {
    if (run !== me || me.landed) return;
    me.landed = true;
    me.ghost?.remove();
    root.classList.remove('hop', 'hop-vt');
    document.dispatchEvent(new CustomEvent('rack:landed', { detail: { dir: me.dir } }));
    me.timers.push(setTimeout(() => { if (run === me) clean(); }, 1100));
  }

  function clean() {
    CLASSES.forEach((c) => root.classList.remove(c));
    VARS.forEach((v) => root.style.removeProperty(v));
    run = null;
  }

  // A new swap while the old one moves: the old one jumps to its end.
  function stop() {
    const me = run;
    if (!me) return;
    me.timers.forEach(clearTimeout);
    me.vt?.skipTransition();
    me.ghost?.remove();
    clean();
    if (!me.landed && me.moved) document.dispatchEvent(new CustomEvent('rack:landed', { detail: { dir: me.dir, quiet: true } }));
  }

  // Back and forward in the history: the same camera, the other way. Not a rack's address: load it.
  addEventListener('popstate', () => {
    if (location.pathname + location.search === here && !root.classList.contains('hop-wait') && (!run || run.moved)) return;
    if (indexOf(location.pathname) < 0) { location.reload(); return; }
    go(new URL(location.href), { push: false });
  });

  // ---------- the arrow keys and the swipe ----------
  function step(d) {
    const now = shown(), from = aim >= 0 ? aim : now, to = from + d;
    if (from < 0 || to < 0 || to >= order.length) return;
    go(new URL(order[to], location.href), { via: from === now ? $(`#aisle a.step.${d < 0 ? 'prev' : 'next'}`) : null });
  }
  // Where the arrows and gestures have their own job: inputs, the avatar gallery, the canvas, dialogs, the cables, the
  // belts of buttons.
  const busy = (t) => t instanceof Element && t.closest('input, textarea, select, [contenteditable], .slides, .pad, canvas, dialog, svg, .bars, .belt');

  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (busy(e.target) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  });

  // A swipe: fast and mostly horizontal, otherwise it is a scroll.
  let start = null;
  addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    start = e.touches.length === 1 && !busy(e.target) ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
  }, { passive: true });
  addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0], dx = t.clientX - start.x, dy = t.clientY - start.y, quick = e.timeStamp - start.at < 700;
    start = null;
    if (quick && Math.abs(dx) > 80 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx > 0 ? -1 : 1);
  }, { passive: true });
})();
