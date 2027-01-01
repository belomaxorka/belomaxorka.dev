// The rack's behaviour. site-api renders the markup and the data, htmx refreshes the live units; here only what needs
// the browser: the Alpine components, the units' heights, the rail numbers and the network cables.
(() => {
  const root = document.documentElement;
  const { store, motion, drawerURL } = Rack;
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches;

  // ---------- Alpine ----------
  document.addEventListener('alpine:init', () => {
    const Alpine = window.Alpine;

    // The LCD colour: from the cover (site-api sends the palette) or plain amber. The buttons' captions are in data
    // attributes.
    Alpine.store('lcd', {
      cover: root.dataset.lcd !== 'amber',
      toggle() {
        this.cover = !this.cover;
        root.dataset.lcd = this.cover ? 'cover' : 'amber';
        store.set('lcd', root.dataset.lcd);
      },
    });

    Alpine.data('lcdToggle', () => ({
      init() { this.$el.hidden = false; },
      get label() { return this.$store.lcd.cover ? this.$root.dataset.cover : this.$root.dataset.amber; },
      toggle() { this.$store.lcd.toggle(); },
    }));

    Alpine.data('themeToggle', () => ({
      dark: isDark(),
      init() { this.$el.hidden = false; },
      get label() { return this.dark ? this.$root.dataset.dark : this.$root.dataset.light; },
      toggle() {
        this.dark = !this.dark;
        root.dataset.theme = this.dark ? 'dark' : 'light';
        store.set('theme', root.dataset.theme);
      },
    }));

    // Lines that take turns on an LCD: the first one shows without JS too, the rest go round.
    Alpine.data('cycle', (ms) => ({
      init() {
        const items = [...this.$el.querySelectorAll('li')];
        if (items.length < 2 || !motion()) return;
        let i = 0;
        this.timer = setInterval(() => {
          if (!Rack.live(this.$root.closest('.u'))) return; // no power or offline: nothing new on the screen
          items[i].classList.remove('on');
          i = (i + 1) % items.length;
          items[i].classList.add('on');
        }, ms);
      },
      destroy() { clearInterval(this.timer); },
    }));

    // Both the meter and the belts sleep outside the viewport. The unit's or rack's
    // classes tell us when power or a link changes, without polling from a timer.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    function watchMotion(el, state, run) {
      let seen = !window.IntersectionObserver;
      const update = () => run(seen && el.isConnected && !document.hidden && motion());
      const io = window.IntersectionObserver && new IntersectionObserver(entries => {
        seen = entries[entries.length - 1].isIntersecting;
        update();
      });
      io?.observe(el);
      const changes = new MutationObserver(update);
      changes.observe(state, { attributes: true, attributeFilter: ['class'] });
      document.addEventListener('visibilitychange', update);
      reduced.addEventListener?.('change', update);
      if (!io) update();
      return () => {
        io?.disconnect();
        changes.disconnect();
        document.removeEventListener('visibilitychange', update);
        reduced.removeEventListener?.('change', update);
        run(false);
      };
    }

    // The VU meter: alive only while something plays. Koito names the track but gives no sound, position or tempo, so
    // the levels are made up, though like a real meter's: one programme level drives both channels, L and R part only
    // by a slow drift, the lamps rise fast and fall slowly, and the highest one holds for a moment. The tempo and the
    // loudness come from the track (its link on the LCD) and the motion from the clock, so every visitor sees the same.
    const hash = (a, b) => {
      let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35);
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    };
    const noise = (seed, x) => { // smooth, 0..1, a new value every 1 of x
      const k = Math.floor(x), f = x - k, s = f * f * (3 - 2 * f);
      return hash(seed, k) * (1 - s) + hash(seed, k + 1) * s;
    };
    Alpine.data('vu', (playing) => ({
      init() {
        const N = 14;
        const track = [...(this.$root.closest('.u')?.querySelector('.lcd a')?.getAttribute('href') || '')]
          .reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261); // FNV-1a of the track's link
        const rows = [...this.$el.querySelectorAll('.row')].map(r => {
          for (let i = 0; i < N; i++) {
            const s = document.createElement('i');
            if (i >= 12) s.className = 'e'; else if (i >= 9) s.className = 'w';
            s.style.setProperty('--i', i); // its place, for the test at power-up (toys.css)
            r.appendChild(s);
          }
          return [...r.children];
        });
        const show = (lv, pk) => rows.forEach((cs, k) => { // the held lamp only up in the yellow and red
          const n = Math.round(lv[k]), p = Math.round(pk[k]);
          cs.forEach((s, i) => s.classList.toggle('on', i < n || (p > n && p > 9 && i === p - 1)));
        });
        if (!playing) return show([0, 0], [0, 0]);

        // The track's character: 84–132 bpm, where the bars sit (in lamps), how far L and R wander apart.
        const beat = 60 / (84 + 48 * hash(track, -1)), loud = 6 + 1.6 * hash(track, -2), width = 0.5 + 0.6 * hash(track, -3);
        const programme = (t) => {
          const b = t / beat, n = Math.floor(b), ph = b - n;
          const kick = Math.exp(-ph * 3) * (n % 4 === 0 ? 1 : n % 2 === 0 ? 0.75 : 0.6); // the bar's first beat loudest
          const hat = ph > 0.5 ? Math.exp((0.5 - ph) * 12) * 0.6 : 0;                  // a lighter hit between beats
          return loud + (noise(track, t / 9) - 0.5) * 3.2                           // quieter and louder parts
            + (kick + hat) * 5 + (noise(track + 1, t * 6) - 0.5) * 1.8;             // the beat, and grain between
        };
        const target = (t) => {
          const m = programme(t), d = (noise(track + 2, t / 4) - 0.5) * width;
          return [0, 1].map(k => Math.min(N, Math.max(0, m + (k ? -d : d) + (noise(track + 3 + k, t * 5) - 0.5) * 0.5)));
        };
        const lv = target(Date.now() / 1000), pk = [...lv], held = [0, 0];
        show(lv, [0, 0]);
        const unit = this.$root.closest('.u');
        let last = performance.now(), timer = 0;
        const tick = () => {
          const now = performance.now(), dt = Math.min(200, now - last);
          last = now;
          target(Date.now() / 1000).forEach((x, k) => {
            lv[k] += (x - lv[k]) * (1 - Math.exp(-dt / (x > lv[k] ? 25 : 120))); // attack 25 ms, release 120 ms
            if (lv[k] >= pk[k]) { pk[k] = lv[k]; held[k] = now; }
            else if (now - held[k] > 800) pk[k] = Math.max(lv[k], pk[k] - dt / 110); // held, then a lamp per 110 ms
          });
          show(lv, pk);
        };
        this.stop = watchMotion(this.$el, unit, visible => {
          clearInterval(timer);
          if (visible && Rack.live(unit)) timer = setInterval(tick, 50);
        });
      },
      destroy() { this.stop?.(); },
    }));

    // The server's key stickers: a phone shows one "keys" sticker (server.css) that lays the others out under it.
    Alpine.data('keyring', () => ({
      init() { this.$root.classList.add('keyring'); },
      toggle() {
        const open = this.$root.classList.toggle('open');
        this.$root.querySelector('.keys-btn')?.setAttribute('aria-expanded', String(open));
        document.dispatchEvent(new Event('rack:layout')); // the unit's height changed: the cables and the snap follow
      },
    }));

    // A 88x31 button's code to the clipboard; the captions are in data attributes.
    Alpine.data('copyCode', () => ({
      label: '',
      init() { this.label = this.$root.querySelector('[data-copy]').dataset.copy; },
      copy(btn) {
        const done = () => { this.label = btn.dataset.done; setTimeout(() => { this.label = btn.dataset.copy; }, 1600); };
        // No clipboard (plain http, an old browser): open the code and select it.
        const fallback = () => {
          this.$root.querySelector('details').open = true;
          this.$root.querySelector('input.code').select();
        };
        if (!navigator.clipboard) return fallback();
        navigator.clipboard.writeText(btn.dataset.code).then(done, fallback);
      },
    }));

    // A belt of 88x31 buttons: one line that runs by itself, slowly, and round: a copy of the buttons follows them, and
    // once they are all past it jumps back by their length. It is a plain scroller, so a finger, a wheel or the Tab key
    // move it too, and it waits meanwhile, as it does under the mouse, laid out as a wall ("show all"), off the screen
    // and while the rack is dark. Without animation there is no copy, only the scroller.
    Alpine.data('belt', () => ({
      init() {
        const belt = this.$el, wall = belt.querySelector('.wall'), more = belt.parentElement.querySelector('.more');
        if (!window.IntersectionObserver) return;
        const rack = belt.closest('.rack');
        const SPEED = 28, REST = 1800; // px a second; ms of rest after a hand let go
        let copy = null; // made when the belt first comes into sight: most of the page's elements are these buttons
        const double = () => {
          copy = wall.cloneNode(true);
          copy.classList.add('copy');
          copy.setAttribute('aria-hidden', 'true');
          copy.querySelectorAll('a').forEach((a) => { a.tabIndex = -1; });
          belt.append(copy);
        };
        let x = 0, last = 0, len = 0, raf = 0, rest = 0, active = false, over = false, touch = false;
        const tick = (now) => {
          const dt = Math.min(50, now - last);
          last = now;
          const before = Math.round(x);
          x = (x + dt * SPEED / 1000) % len;
          if (Math.round(x) !== before) belt.scrollLeft = Math.round(x);
          raf = requestAnimationFrame(tick);
        };
        const run = () => {
          cancelAnimationFrame(raf);
          if (!active || more?.open || over || touch || rest || belt.querySelector(':focus-visible')) return;
          if (!copy) double();
          // Both walls are fixed-width rows. Recheck the gap only on resuming.
          len = copy.offsetLeft - wall.offsetLeft;
          x = belt.scrollLeft;
          last = performance.now();
          if (len > 0) raf = requestAnimationFrame(tick);
        };
        const stop = watchMotion(belt, rack, visible => {
          active = visible && !rack.classList.contains('powered-off');
          belt.classList.toggle('run', motion());
          if (!motion() && copy) { copy.remove(); copy = null; }
          run();
        });
        this.stop = () => { stop(); clearTimeout(rest); };
        more?.addEventListener('toggle', () => { belt.scrollLeft = 0; run(); });
        const hold = () => {
          clearTimeout(rest);
          rest = setTimeout(() => { rest = 0; run(); }, REST);
          run();
        };
        belt.addEventListener('focusin', run);
        belt.addEventListener('focusout', () => queueMicrotask(run));
        belt.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { over = true; run(); } });
        belt.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { over = false; run(); } });
        belt.addEventListener('touchstart', () => { touch = true; run(); }, { passive: true });
        ['touchend', 'touchcancel'].forEach((n) => belt.addEventListener(n, () => { touch = false; hold(); }, { passive: true }));
        belt.addEventListener('wheel', hold, { passive: true });
      },
      destroy() { this.stop?.(); },
    }));

    // A contact with no link, only a name (Discord): a click shows the name on the tape for a while and copies it.
    Alpine.data('copyName', () => ({
      shown: false,
      copied: false,
      timer: 0,
      copy() {
        clearTimeout(this.timer);
        this.shown = true;
        this.timer = setTimeout(() => { this.shown = this.copied = false; }, 2500);
        navigator.clipboard?.writeText(this.$root.dataset.name).then(() => { this.copied = true; }, () => {});
      },
    }));

    // Avatars: they scroll without JS too (scroll-snap); here the arrows, the counter and the wrap-around. n: how many
    // photos there are (the template knows).
    Alpine.data('gallery', (n) => ({
      i: 0,
      n,
      // The keys glide the strip themselves (Rack.tween), with the snap off: the browser's smooth scroll, restarted by
      // quick taps, stops short. While it glides (aim) the scroll position says nothing about i.
      aim: null,
      stop: null,
      init() {
        const s = this.$refs.slides;
        s.addEventListener('wheel', () => this.halt(), { passive: true });
        // A finger: the strip follows it and, let go, moves one photo at most. The browser's own snap lets a strong
        // flick fly past two despite scroll-snap-stop (phones). Up and down stay the page's scroll.
        s.style.touchAction = 'pan-y';
        let drag = null;
        s.addEventListener('pointerdown', (e) => {
          this.halt();
          drag = e.pointerType === 'mouse' ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, from: s.scrollLeft, t: e.timeStamp, on: false };
        }, { passive: true });
        s.addEventListener('pointermove', (e) => {
          if (!drag || e.pointerId !== drag.id) return;
          const dx = e.clientX - drag.x;
          if (!drag.on) {
            if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
            drag.on = true;
            this.aim = drag.from; // sync() waits until the photo is chosen
            s.style.scrollSnapType = 'none';
          }
          s.scrollLeft = drag.from - dx;
        }, { passive: true });
        const end = (e) => {
          if (!drag || e.pointerId !== drag.id) return;
          const d = drag;
          drag = null;
          if (!d.on) return;
          const w = s.clientWidth, dx = e.clientX - d.x, dt = e.timeStamp - d.t;
          const start = Math.round(d.from / w);
          // Far enough or quick enough: the next photo in that direction; otherwise back to this one.
          const step = e.type === 'pointerup' && (Math.abs(dx) > w * .2 || (Math.abs(dx) > 24 && dt < 300)) ? -Math.sign(dx) : 0;
          this.i = Math.min(this.n - 1, Math.max(0, start + step));
          this.light();
          this.aim = null;
          this.glide(this.i * w);
        };
        s.addEventListener('pointerup', end);
        s.addEventListener('pointercancel', end);
      },
      sync() {
        if (this.aim !== null) return;
        const s = this.$refs.slides;
        this.i = Math.round(s.scrollLeft / s.clientWidth);
        this.light();
      },
      go(d) {
        this.i = (this.i + d + this.n) % this.n;
        this.light();
        this.glide(this.i * this.$refs.slides.clientWidth);
      },
      glide(x) {
        const s = this.$refs.slides;
        this.stop?.(); // a tap during a glide: on from where the strip is, the snap still off
        if (!motion()) { this.halt(); s.scrollLeft = x; return; }
        this.aim = x;
        s.style.scrollSnapType = 'none';
        const from = s.scrollLeft;
        const ms = 260 + Math.min(240, (Math.abs(x - from) / s.clientWidth) * 60);
        this.stop = Rack.tween(ms, (k) => { s.scrollLeft = from + (x - from) * k; }, () => this.halt());
      },
      halt() {
        this.stop?.();
        this.stop = null;
        this.$refs.slides.style.scrollSnapType = '';
        this.aim = null;
      },
      // The lamps under the photo: the one of the photo on screen is lit.
      light() { [...(this.$refs.leds?.children || [])].forEach((l, k) => l.classList.toggle('off', k !== this.i)); },
    }));

    // The guestbook's drawings open large in a <dialog>, turned with the arrows and the keys.
    Alpine.data('lightbox', () => ({
      i: 0,
      n: 0,
      links: [],
      show(a) {
        this.links = [...this.$root.querySelectorAll('a.pic')];
        this.n = this.links.length;
        this.i = Math.max(0, this.links.indexOf(a));
        this.render();
        this.$refs.dlg.showModal();
      },
      step(d) { if (this.n) { this.i = (this.i + d + this.n) % this.n; this.render(); } },
      render() { this.$refs.img.src = this.links[this.i].href; },
      close() { this.$refs.dlg.close(); },
    }));

    // A unit that pulls out: the handle on its left ear. Without JS a link to ?open=<unit>; with JS htmx loads the drawer
    // (the request comes from the handle, so net.js knows whose drawer it is).
    // A handle htmx swapped in with its unit (a poll) takes the drawer's state from the drawer.
    Alpine.data('pull', () => ({
      init() {
        const box = document.getElementById('drawer-' + this.$el.dataset.unit);
        if (box) {
          this.$el.setAttribute('aria-controls', box.id);
          this.$el.setAttribute('aria-expanded', String(box.classList.contains('open')));
        }
      },
      toggle() {
        const el = this.$el, name = el.dataset.unit, box = document.getElementById('drawer-' + name);
        if (!box || !window.htmx) { location.href = el.href; return; }
        if (box.classList.contains('open')) { box.dispatchEvent(new CustomEvent('drawer:shut')); return; }
        el.setAttribute('aria-busy', 'true');
        htmx.ajax('GET', drawerURL(name), { source: el, target: box, swap: 'outerHTML' })
          .finally(() => el.removeAttribute('aria-busy'));
      },
    }));

    // The pulled-out drawer: slides out, sets aria-expanded on the handle, goes back with its button, Esc or the handle.
    Alpine.data('drawer', () => ({
      init() {
        // The drawer is the component's root. In the methods this.$el is the element of the event (the "push back"
        // button), so keep the drawer here.
        const el = this.box = this.$root;
        this.handle()?.setAttribute('aria-expanded', 'true');
        // htmx restores the server's class attribute when it settles the replacement.
        el.dataset.floating = '';
        // One tray out at a time. A click or keyboard focus behind it retracts it without stealing focus.
        const events = this.events = new AbortController();
        const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: events.signal });
        listen(el, 'drawer:shut', e => this.shut(!e.detail?.quiet));
        el.parentElement.querySelectorAll(':scope > .drawer[data-floating]').forEach(other => {
          if (other !== el) other.dispatchEvent(new CustomEvent('drawer:shut', { detail: { quiet: true } }));
        });
        const outside = e => {
          if (!el.contains(e.target) && !this.handle()?.contains(e.target)) this.shut(false);
        };
        listen(document, 'pointerdown', outside);
        listen(document, 'focusin', outside);
        listen(document, 'keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented) this.shut(); });
        const slide = el.firstElementChild;
        const detail = slide.querySelector('.detail') || slide;
        detail.tabIndex = 0;
        if (document.activeElement === this.handle()) {
          detail.focus({ preventScroll: true });
          slide.scrollIntoView({ block: 'nearest', behavior: motion() ? 'smooth' : 'instant' });
        }
      },
      destroy() {
        this.events?.abort();
      },
      // The handle now: a poll may have swapped the unit, and the handle with it, while the drawer was out.
      handle() { return document.querySelector(`.pull[data-unit="${this.box.id.replace('drawer-', '')}"]`); },
      shut(restore = true) {
        const el = this.box;
        if (el.classList.contains('closing')) return;
        this.events.abort();
        // Opened by ?open=<unit> (no JS drawer at first): the address goes back to the rack's, without a reload.
        const back = el.querySelector('.shut')?.getAttribute('href')?.split('#')[0];
        const done = () => {
          if (!el.isConnected) return;
          if (back && new URLSearchParams(location.search).has('open')) history.replaceState(history.state, '', back);
          const empty = document.createElement('div');
          empty.className = 'drawer';
          empty.id = el.id;
          el.replaceWith(empty);
          const handle = this.handle();
          if (handle) {
            handle.setAttribute('aria-expanded', 'false');
            if (restore) handle.focus({ preventScroll: true });
          }
        };
        if (!motion()) return done();
        el.classList.add('closing');
        el.addEventListener('transitionend', done, { once: true });
        setTimeout(done, 450);
      },
    }));
  });

  // A chassis always starts and ends on a whole U. Adjacent Proxmox guests share one chassis.
  // Drawers slide out in front of the rack and never move the mounting points.
  function snap() {
    const body = Rack.body();
    if (!body) return;
    const style = getComputedStyle(body);
    const slot = parseFloat(style.getPropertyValue('--U'));
    const capacity = parseInt(style.getPropertyValue('--capacity'), 10) || 0;
    const units = [...body.querySelectorAll(':scope > .u')];
    // Keep the room tall during measurement so the browser doesn't scroll away from its foot.
    const room = scrollY > 0 ? body.closest('.room') : null;
    if (room) room.style.minHeight = room.offsetHeight + 'px';
    units.forEach(u => { u.style.minHeight = ''; });
    // Read the unrounded CSS heights before writing any. Even a fraction of a pixel left over
    // would move the seams away from the graduations and cut a plate short.
    const heights = units.map(u => parseFloat(getComputedStyle(u).height) || 0);
    const ru = 2 * slot, rows = [];
    let used = 0, slots = 0, tallest = 0;
    units.forEach((u, i) => {
      if (heights[i]) {
        rows.push(u);
        slots += Math.ceil(heights[i] / slot);
        tallest = Math.max(tallest, Math.ceil(heights[i]));
      }
      if (u.classList.contains('ct') && u.nextElementSibling?.classList.contains('ct')) return;
      // Keep the space allocated in half units, growing the chassis only if a wrapped row needs more room.
      const size = Math.ceil(Math.max(slots * slot, tallest * rows.length) / ru);
      // Round the seams so the rows differ by at most one pixel and fill the chassis exactly.
      let top = 0;
      rows.forEach((row, j) => {
        const bottom = Math.round(size * ru * (j + 1) / rows.length);
        row.style.minHeight = (bottom - top) + 'px';
        top = bottom;
      });
      used += size;
      rows.length = slots = tallest = 0;
    });
    if (room) room.style.minHeight = '';
    const total = Math.max(used, capacity);
    body.querySelectorAll('.rail').forEach(rail => {
      if (rail.dataset.n === `${total}x${slot}`) return;
      rail.dataset.n = `${total}x${slot}`;
      rail.replaceChildren();
      for (let i = 1; i <= total; i++) {
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = i;
        n.style.top = (2 * (total - i) + 1) * slot + 'px';
        rail.appendChild(n);
      }
    });
  }

  // ---------- network cables ----------
  // Patch cords from the ring's jacks through the brush into the switch's top row; each unit's card up the left organiser
  // to the bottom row; the router's WAN and the switches' SFP+ fibres through the roof. One SVG
  // over the room; clicks pass through.
  const RING = ['#e0b93a', '#3a7bd5', '#e0b93a', '#e0b93a'];
  const GUEST = '#c9ccd2';  // the cords of the guests online (assets/js/live.js)
  let drawnGuests = 0;      // how many are drawn already: a new cord is pulled in, the others just stay
  const DATA = '#3a7bd5', MGMT = '#9b6bd6', LAN = '#3daa63', FIBER = '#e8c21a', UPFIBER = '#2bb3c0';
  const keyOf = Rack.keyOf;
  const el = Rack.svg;

  function cable(svg, d, color, w) {
    Rack.setCord(Rack.cord(el('g', {}, svg), color, w), d);
  }

  function plug(svg, x, y, color, w = 9, h = 11) {
    el('rect', { x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 2, fill: color, stroke: 'rgba(0,0,0,.45)' }, svg);
  }

  // A plug in a jack: centred on it and filling nearly all of it, only the frame shows.
  function seat(svg, b, color) {
    plug(svg, b.cx, b.cy, color, Math.max(6, b.w - 5), Math.max(6, b.h - 4));
    el('rect', { x: b.cx - b.w * .18, y: b.cy - b.h * .16, width: b.w * .36, height: b.h * .32, rx: 1, fill: 'rgba(0,0,0,.22)', class: 'boot' }, svg);
  }

  // Splits the cubic curve [a, b, c, d] at t in two (de Casteljau).
  function split([a, b, c, d], t) {
    const m = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const ab = m(a, b), bc = m(b, c), cd = m(c, d), abc = m(ab, bc), bcd = m(bc, cd), x = m(abc, bcd);
    return [[a, ab, abc, x], [x, bcd, cd, d]];
  }
  const xy = (p) => `${p.x} ${p.y}`;

  // The units' network cards and the vertical organiser: decoration that exists only with JS (like the power inlets).
  // A card on every unit on the network (data-net, rack.js) but the guests: they use their host's.
  function wire() {
    const body = Rack.body();
    if (!body || !Rack.roleOf(body, 'switch')) return [];
    if (!body.querySelector(':scope > .vm')) {
      const vm = document.createElement('div');
      vm.className = 'vm';
      vm.setAttribute('aria-hidden', 'true');
      body.prepend(vm);
    }
    const units = Rack.units(body, '[data-net]');
    // Offline captions for units on the network (network.css): "no link", and "no internet" for wan ones. htmx brings
    // units anew, so they are set on every layout. The photo counter (.gal-ctl) is not a network screen.
    const nolink = body.dataset.nolink || '', nonet = body.dataset.nonet || '';
    units.forEach(u => u.querySelectorAll('.lcd, .screen, .photo').forEach(d => {
      if (d.closest('.gal-ctl')) return;
      if (d.dataset.nolink !== nolink) d.dataset.nolink = nolink;
      if (u.dataset.net === 'wan') {
        if (d.dataset.nonet !== nonet) d.dataset.nonet = nonet;
      } else if ('nonet' in d.dataset) delete d.dataset.nonet;
    }));
    units.filter((u) => !u.dataset.host).forEach((u) => {
      // The class every time: htmx, swapping the unit, restores its class from the response on settle.
      if (!u.classList.contains('has-nic')) u.classList.add('has-nic');
      if (u.querySelector(':scope > .nic')) return;
      const n = document.createElement('span');
      n.className = 'nic';
      n.setAttribute('aria-hidden', 'true');
      n.innerHTML = '<i class="led"></i><i class="jack"></i>';
      u.appendChild(n);
    });
    return units;
  }

  // Where a cubic curve (monotonic in height) crosses the height y: t from 0 to 1.
  function cross(c, y) {
    const at = (t) => (1 - t) ** 3 * c[0].y + 3 * (1 - t) ** 2 * t * c[1].y + 3 * (1 - t) * t * t * c[2].y + t ** 3 * c[3].y;
    const up = at(1) < at(0);
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if ((at(m) > y) === up) lo = m; else hi = m; }
    return Math.min(.85, Math.max(.15, (lo + hi) / 2));
  }

  // The rack's cords for net.js (rack:laidout): key, switch port and wire number; pullable ones also their jack, tail and
  // grab point. cords.loose: units whose card found no free port; cords.cards: whether cards are drawn at this width.
  function cables() {
    const live = document.getElementById('cables');
    if (!live) return [];
    // Draw off the page: changing the live SVG between geometry reads would restyle the whole room.
    const svg = live.cloneNode(false);
    const R = live.getBoundingClientRect();
    const cords = route(svg, R);
    live.setAttribute('viewBox', `0 0 ${R.width} ${R.height}`);
    live.replaceChildren(...svg.childNodes);
    // net.js updates the links in place. Only extinguish ports that lost their cord altogether.
    const occupied = new Set(cords.map(c => c.port));
    Rack.roleOf(Rack.body(), 'switch')?.querySelectorAll(':is(.tp, .sfp-port):is(.link, .linking)').forEach(t => {
      if (!occupied.has(t)) t.classList.remove('link', 'linking');
    });
    return cords;
  }

  // route draws the rack's cables into svg (R: the room's box) and returns the cords; it only reads the page.
  function route(svg, R) {
    const cords = [];
    cords.loose = [];
    cords.cards = false;
    const box = (node) => {
      const b = node.getBoundingClientRect();
      return { x: b.left - R.left, y: b.top - R.top, r: b.right - R.left, b: b.bottom - R.top, cx: b.left - R.left + b.width / 2, cy: b.top - R.top + b.height / 2, w: b.width, h: b.height };
    };
    const rack = document.getElementById('rack');
    const tor = Rack.roleOf(Rack.body(), 'switch');
    if (!rack || !tor) return cords;
    const cap = box(rack.querySelector('.cap'));
    const ports = [...tor.querySelectorAll('.tp')];
    const port = (n) => ports[n - 1]; // template order, including the hidden ports
    const used = new Set();

    // net.js knows which cords of this rack are pulled: it draws their tail and plug; here the rest of the way to the
    // switch (or to the trays).
    const pulled = Rack.pulled();
    // A cord with the tail tail ([from the plug, ..., to the organiser]) and the way on, rest (a continuation: "L...",
    // "C..."). It seats the plug in the jack at itself; the far end is the caller's. hit: where to grab (the jack by default).
    const pullable = (key, type, port, at, color, w, tail, rest, hit) => {
      const out = pulled.has(key);
      cable(svg, out ? `M${xy(tail[3])} ${rest}` : `M${xy(tail[0])} C${xy(tail[1])}, ${xy(tail[2])}, ${xy(tail[3])} ${rest}`, color, w);
      if (!out) seat(svg, at, color);
      cords.push({ key, type, port, wire: cords.length, grab: true, color, w, tail, at: { x: at.cx, y: at.cy }, hit: hit || { x: at.cx, y: at.cy, r: 15 } });
      return out;
    };

    // The ring: patch panel jacks 1-4 -> ports 1, 3, 5, 7 (top row), down through the brush. When the jacks wrap to two
    // rows, cords from the lower row only: from the upper one they would cross the labels. A hidden jack (random, on a
    // phone) has none; the others keep their ports and colours.
    const jacks = [...rack.querySelectorAll('.patch .ring .jack')].map(j => j.offsetParent ? box(j) : null);
    const lowest = Math.max(...jacks.filter(Boolean).map(j => j.y));
    jacks.forEach((j, i) => {
      const n = 1 + i * 2, t = port(n);
      if (!j || !t || !t.offsetParent || lowest - j.y > 4) return;
      const p = box(t.querySelector('.jack'));
      cable(svg, `M${j.cx} ${j.b - 3} C${j.cx} ${j.b + 26}, ${p.cx} ${p.y - 30}, ${p.cx} ${p.y + 3}`, RING[i], 3.5);
      seat(svg, j, RING[i]);
      seat(svg, p, RING[i]);
      used.add(n);
      // The ring's cords cannot be pulled: their jacks are the ring's links, and the ring always works.
      cords.push({ key: 'ring' + (i + 1), type: 'ring', port: t, wire: cords.length });
    });

    // Guests online (data-guests on <html>, live.js): a cord per other guest from a free patch panel jack to a free port of
    // the switch's top row, as many as fit (none on a phone, none without the internet). A new one is .fresh.
    const guests = Rack.reached() ? +document.documentElement.dataset.guests || 0 : 0;
    const free = rack.querySelector('.patch .pp-free');
    // On the 24-port face the spares have two rows; leave the bottom row's numbers clear.
    const edge = guests && free?.offsetParent ? box(free).b : 0;
    const spare = edge ? [...free.querySelectorAll('.jack')].filter(j => j.offsetParent).map(box).filter(j => j.b <= edge && edge - j.b < 8) : [];
    let g = 0;
    for (let n = 9; g < guests && g < spare.length; g++, n += 2) {
      const t = port(n);
      if (!t || !t.offsetParent) break;
      const j = spare[g], p = box(t.querySelector('.jack'));
      cable(svg, `M${j.cx} ${j.b - 3} C${j.cx} ${j.b + 26}, ${p.cx} ${p.y - 30}, ${p.cx} ${p.y + 3}`, GUEST, 2.6);
      if (g >= drawnGuests && motion()) {
        const fresh = svg.lastElementChild;
        fresh.classList.add('fresh');
        fresh.querySelectorAll('path').forEach(q => q.setAttribute('pathLength', '100'));
      }
      seat(svg, j, GUEST);
      seat(svg, p, GUEST);
      used.add(n);
      cords.push({ key: 'guest' + (g + 1), type: 'guest', port: t, wire: cords.length });
    }
    drawnGuests = g;

    // Fibre (the router's WAN or the switch's SFP+): into the brush under the switch, left along it into the
    // vertical organiser, up along it through the roof entry to the trays. Data runs on the left, power on the right.
    const vmEl = rack.querySelector('#rack-body > .vm');
    // The brush under the switch, if it is on screen (a phone has none: network.css).
    const lowEl = tor.nextElementSibling?.classList.contains('brush') && tor.nextElementSibling.offsetParent ? tor.nextElementSibling : null;
    const low = lowEl ? box(lowEl) : null, lane = vmEl?.offsetParent ? box(vmEl) : null;
    // Up into the yellow duct on the ceiling: the entry on its axis (the .mark lines, hall.css); without the
    // marks or with the duct below the roof, straight up. The tail runs from the jack to the brush.
    // Without the organiser (narrow: network.css) the router's WAN goes out of its jack's top left, over the router's
    // name, and up the rack's left side; the switch's uplink would cross its ports, so it has none there.
    const [above, j] = [...rack.parentElement.querySelectorAll('.duct .mark')].map(box);
    const fiber = (key, from, color, label, port = null, track = 0) => {
      const side = !!lane;
      if (!side && key !== 'wan') return;
      const x = side ? lane.r - 2 - track * 4.5 : box(rack).x - 5;
      const y = side ? (low ? low.cy + 11 + track * 4 : from.y - 14) : Math.min(from.y - 4, box(rtr).cy - 12);
      const r = 14, s = j && Math.sign(j.cx - x) || 1;
      const top = j && j.cy < cap.y - 30
        ? `L${x} ${j.cy + r} Q${x} ${j.cy}, ${x + s * r} ${j.cy} L${j.cx} ${j.cy}`
        : `C${x} ${cap.y - 16}, ${x} ${cap.y - 30}, ${x} -10`;
      const tail = side
        ? [{ x: from.cx, y: port ? from.b - 2 : from.y + 2 }, { x: from.cx, y: port ? y - 8 : y + 8 }, { x: from.cx - 10, y }, { x: from.cx - 24, y }]
        : [{ x: from.cx, y: from.y + 2 }, { x: from.cx, y: y - 4 }, { x: from.cx - 6, y }, { x: from.cx - 16, y }];
      const up = side ? `C${x + 4} ${y}, ${x} ${y - 6}, ${x} ${y - 18}` : `Q${x} ${y}, ${x} ${y - 8}`;
      pullable(key, port ? 'uplink' : 'wan', port, from, color, 3, tail, `L${x + (side ? 14 : 8)} ${y} ${up} L${x} ${cap.y + 4} ${top}`);
      if (!track && j && j.cy < cap.y - 30) {
        const n = above;
        const len = Math.hypot(n.cx - j.cx, n.cy - j.cy) || 1;
        const ux = (n.cx - j.cx) / len * 11, uy = (n.cy - j.cy) / len * 11, vx = -uy * .6, vy = ux * .6;
        const p = (a, b) => `${(j.cx + a * ux + b * vx).toFixed(1)} ${(j.cy + a * uy + b * vy).toFixed(1)}`;
        el('path', { d: `M${p(-1, -1)} L${p(1, -1)} L${p(1, 1)} L${p(-1, 1)} Z`, class: 'inlet' }, svg);
      }
      if (label) {
        // Clear of the row's arrow back: on a narrow screen it stands right over the rack's corner, where this goes.
        const arrow = document.querySelector('#aisle .step.prev:not(.end) i');
        const a = arrow && box(arrow);
        const lx = a && a.b > cap.y - 30 && a.x < x + 100 ? Math.max(x + 10, a.r + 6) : x + 10;
        el('text', { x: lx, y: cap.y - 5, class: 'lbl small' }, svg).textContent = label;
      }
    };

    // The router: LAN -> the last port of the bottom row, WAN as fibre to the trays.
    const rtr = Rack.roleOf(Rack.body(), 'router');
    let next = 2; // bottom row: even ports in order
    const bottom = () => { while (next <= 24 && (used.has(next) || !port(next)?.offsetParent)) next += 2; return next <= 24 ? next : 0; };
    if (rtr) {
      const lan = box(rtr.querySelector('[data-port="lan"]'));
      const last = ports.findLast(t => Number(t.dataset.port) % 2 === 1 && t.offsetParent);
      if (last) {
        const p = box(last.querySelector('.jack')), n = Number(last.dataset.port) + 1;
        const c = [{ x: lan.cx, y: lan.y + 2 }, { x: lan.cx, y: lan.y - 22 }, { x: p.cx, y: p.b + 22 }, { x: p.cx, y: p.b - 3 }];
        // The tail runs from the router to the brush between it and the switch: a pulled cord hangs from it.
        const [tail, rest] = split(c, low ? cross(c, low.cy) : .5);
        pullable('lan', 'lan', last, lan, LAN, 3.5, tail, `C${xy(rest[1])}, ${xy(rest[2])}, ${xy(rest[3])}`);
        seat(svg, p, LAN);
        used.add(n);
      }
      // Separate lanes to the shared roof entry. Each plug at R1 belongs to just one other rack.
      tor.querySelectorAll('.sfp-port[data-peer]').forEach((port, i) => {
        if (port.offsetParent) fiber('to-' + port.dataset.peer, box(port.querySelector('.sfp')), UPFIBER, '', port, i + 1);
      });
      fiber('wan', box(rtr.querySelector('[data-port="wan"]')), FIBER, svg.dataset.uplink);
    } else {
      // The other racks: fibre from the switch's SFP towards R1; the SFP's lamp is its port's.
      const sfp = tor.querySelector('.sfp');
      if (sfp && sfp.offsetParent) fiber('uplink', box(sfp), UPFIBER, svg.dataset.uplinkR1, sfp.closest('.sfp-port'));
    }

    // Network cards: left into the vertical organiser, up along it to the switch, under it right to the port.
    if (!lane) return cords;
    cords.cards = true;
    const nics = [...rack.querySelectorAll('#rack-body > .u > .nic')];
    // Across through the brush organiser under the switch (if there is one), otherwise right under the switch.
    const yBase = low ? low.cy - 20 : box(tor).b + 6;
    nics.forEach((nic, i) => {
      const u = nic.parentElement, n = bottom();
      if (!n) { cords.loose.push(keyOf(u)); return; }
      used.add(n);
      const j = box(nic.querySelector('.jack')), p = box(port(n).querySelector('.jack'));
      const x = lane.x + 4 + (i % 6) * 2.2;              // the cords side by side in the organiser, not on top of each other
      const y = yBase + (i % 6) * 2;                     // and across, each in its own lane
      const color = u.dataset.vlan === 'mgmt' ? MGMT : DATA; // the management network's cords are purple
      // The tail runs from the network card to the organiser. Grab slightly right of the jack: the drawer's handle is on the ear.
      const tail = [{ x: j.x + 2, y: j.cy }, { x: j.x - 14, y: j.cy }, { x: x + 10, y: j.cy - 26 }, { x, y: j.cy - 32 }];
      pullable(keyOf(u), 'nic', port(n), j, color, 2.4, tail, `L${x} ${y + 10} C${x} ${y}, ${x + 6} ${y}, ${x + 14} ${y} L${p.cx - 12} ${y} C${p.cx - 3} ${y}, ${p.cx} ${y - 4}, ${p.cx} ${p.b - 3}`, { x: j.cx + 6, y: j.cy, r: 13 });
      seat(svg, p, color);
    });
    return cords;
  }

  // The plates give each unit the space it takes, so they can shrink while the rack stays the same height.
  // Ignore the initial observation and the sizes we just laid out. Writing heights inside the observer would
  // trigger another resize in the same frame, so coalesce outside changes into the next frame.
  let watched = null, filler = null, measured = '';
  const rackSize = () => {
    const s = getComputedStyle(watched); // fractional CSS pixels, independent of the aisle's transforms
    return `${s.width}x${s.height}/${filler && getComputedStyle(filler).height}`;
  };
  // Laid out: the cables are in place. The cords go to net.js; power.js redraws the power cables.
  const laidout = (cords) => document.dispatchEvent(new CustomEvent('rack:laidout', { detail: { cords, loose: cords.loose || [], cards: cords.cards !== false } }));
  const ro = window.ResizeObserver ? new ResizeObserver(() => {
    if (watched?.isConnected && rackSize() !== measured) later();
  }) : null;
  // A textarea the visitor drags smaller: snap's min-height keeps the unit (and the rack) as tall, so the observer above
  // stays quiet. So the textareas are watched themselves; the first call is the one observe() makes, not a drag.
  const fields = new Map(); // textarea -> its last height
  const fro = window.ResizeObserver ? new ResizeObserver((entries) => {
    let moved = false;
    entries.forEach(({ target, contentRect: { height } }) => {
      if (fields.get(target) !== undefined && fields.get(target) !== height) moved = true;
      fields.set(target, height);
    });
    if (moved) later();
  }) : null;
  function layout() {
    if (pending) { cancelAnimationFrame(pending); pending = 0; }
    const body = Rack.body();
    if (ro && body && body !== watched) { if (watched) ro.unobserve(watched); ro.observe(body); watched = body; }
    const plates = body?.querySelector(':scope > .plates') || null;
    if (ro && plates !== filler) { if (filler) ro.unobserve(filler); if (plates) ro.observe(plates); filler = plates; }
    if (fro) {
      fields.forEach((_, t) => { if (!t.isConnected) { fro.unobserve(t); fields.delete(t); } });
      body?.querySelectorAll('textarea').forEach((t) => { if (!fields.has(t)) { fields.set(t, undefined); fro.observe(t); } });
    }
    // PSU insets change the right-hand ports' positions. Fit them before measuring any jack.
    document.dispatchEvent(new Event('rack:mount'));
    wire();
    snap();
    if (ro && body) measured = rackSize();
    laidout(cables());
  }

  let pending = 0;
  const later = () => { pending ||= requestAnimationFrame(layout); };
  document.addEventListener('DOMContentLoaded', layout);
  addEventListener('load', layout);
  if (document.fonts) document.fonts.ready.then(later);
  let resizeTimer;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 120); });
  // htmx settles a swapped unit with the server's attributes: its style loses snap()'s min-height, so the page would be
  // shorter for whoever measures it first (and a visitor at its bottom scrolled up); its class loses the card's and the
  // inlet's insets (wire() here, power.js), so the unit is not its real width either. So the old unit's height back at
  // once (the first settled element may be an out-of-band one, the palette). One pass for the entire swap after
  // the handlers have restored their classes, before paint.
  let settling = false;
  document.addEventListener('htmx:afterSettle', (e) => {
    const was = e.detail.target, now = was?.id && document.getElementById(was.id);
    if (now && now !== was && !now.style.minHeight) now.style.minHeight = was.style.minHeight;
    if (settling) return;
    settling = true;
    queueMicrotask(() => { settling = false; layout(); });
  });
  // A unit or a drawer htmx swaps out: its components are destroyed now. Alpine's own clean-up skips a removed element
  // it never started, which a unit of the first page is, so the old guestbook form would keep its draft timer and its
  // listeners on window.
  document.addEventListener('htmx:beforeCleanupElement', (e) => {
    const el = e.target;
    if (window.Alpine && el instanceof Element && el.matches('#rack-body > .u, #rack-body > .drawer, .drawer > .slide')) Alpine.destroyTree(el);
  });
  // A poll whose answer equals the unit's last one is not swapped: every swap lays the whole rack out. The lamps on the
  // way still blink (live.js).
  const answers = new Map(); // unit id -> its last answer
  document.addEventListener('htmx:beforeSwap', (e) => {
    const t = e.detail.target;
    if (!e.detail.shouldSwap || !t?.id?.startsWith('unit-') || e.detail.requestConfig?.verb !== 'get') return;
    if (answers.get(t.id) === e.detail.serverResponse) e.detail.shouldSwap = false;
    answers.set(t.id, e.detail.serverResponse);
  });
  document.addEventListener('rack:swap', () => answers.clear()); // the new room was rendered anew
  // The log comes whole every minute: keep the list's scroll position.
  let logScroll = 0;
  document.addEventListener('htmx:beforeSwap', (e) => {
    if (e.detail.shouldSwap && e.detail.target?.id === 'unit-syslog') logScroll = e.detail.target.querySelector('ol')?.scrollTop || 0;
  });
  document.addEventListener('htmx:afterSettle', () => {
    const ol = document.querySelector('#unit-syslog ol');
    if (ol && logScroll) ol.scrollTop = logScroll;
  });
  // An explicit request (the canvas opened, a drawer came out): now, before this frame is painted.
  document.addEventListener('rack:layout', layout);
  // A <details> that changes the unit's height (the wall's "show all", a button's code): on close snap keeps the height
  // and the resize observer stays quiet, so lay out here (a MutationObserver runs before the paint).
  new MutationObserver((recs) => {
    if (recs.some((r) => r.target.classList?.contains('more') || r.target.getAttribute?.('name') === 'b88-code')) layout();
  }).observe(document, { subtree: true, attributeFilter: ['open'] });

  // The rack lost or got the internet (net.js): the other visitors' cords go or come.
  document.addEventListener('rack:net', later);
  document.addEventListener('rack:swap', layout);

  // ---------- the 88x31 buttons ----------
  // About 150 small pictures, a request each, far down the rack. They are lazy in the markup, so the page above them
  // loads first; but a wall that starts loading only as it scrolls into view shows empty frames for a moment (longer
  // on a slow link). Start idle batches just before the visitor reaches the wall, and pause when they leave.
  // A visitor saving data or on a 2g link keeps them lazy. What did not come is asked for again (mend).
  const buttons = () => [...document.querySelectorAll('#rack-body :is(.wall:not(.copy) .b88 img, img.b88)')];
  const idle = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 300);
  let warming = 0, near = false, repair = 0;
  const active = () => near && !document.hidden && navigator.onLine !== false;
  function warm() {
    const run = ++warming;
    clearTimeout(repair);
    repair = 0;
    if (!active()) return;
    mend();
    const c = navigator.connection;
    if (c && (c.saveData || /2g/.test(c.effectiveType || ''))) return;
    const queue = buttons().filter((i) => i.loading === 'lazy' && !i.complete);
    const next = () => {
      if (run !== warming || !active()) return;
      const batch = queue.splice(0, 8).filter((i) => i.isConnected && !i.complete);
      if (!batch.length) { if (queue.length) idle(next); return; }
      // The next few when these are in (or have failed), or after a while if one of them never says.
      let left = batch.length, went = false;
      const on = () => { if (!went) { went = true; idle(next); } };
      const one = () => { if (--left === 0) on(); };
      setTimeout(on, 8000);
      batch.forEach((i) => {
        i.addEventListener('load', one, { once: true });
        i.addEventListener('error', one, { once: true });
        i.loading = 'eager';
      });
      checkSoon();
    };
    if (queue.length) idle(next);
  }

  // A picture whose request failed (a blip of the network, the server restarting), before the scripts ran too, stays
  // broken, and one whose request got no answer waits for it for good, an empty frame: browsers give a picture no time
  // limit. So while some are missing the buttons are looked over, and those are asked for again, later each time, a few
  // at once. By an address of its own (?retry=): by the same one the browser would go on waiting for the first request.
  const TRIES = 4, HUNG = 6000, AT_ONCE = 8;
  let asked = new WeakMap(); // picture -> { n: times asked again, at: when it was last asked for }
  function checkSoon() {
    if (repair || !active()) return;
    repair = setTimeout(() => { repair = 0; mend(); }, 1000);
  }
  function mend() {
    if (!active()) return;
    const now = performance.now();
    let left = false, sent = 0;
    for (const i of buttons()) {
      if (i.complete ? i.naturalWidth : i.loading === 'lazy') continue;
      let a = asked.get(i);
      if (!a) asked.set(i, a = { n: 0, at: now });
      if (a.n >= TRIES) continue;
      left = true;
      if (now - a.at < (i.complete ? 1000 * 3 ** a.n : HUNG * (a.n + 1)) || sent >= AT_ONCE) continue;
      a.n++;
      a.at = now;
      sent++;
      const was = i.src, url = new URL(was);
      url.searchParams.set('retry', a.n);
      i.loading = 'eager';
      // The belt's copy waits for the same request.
      [i, ...document.querySelectorAll('.wall.copy .b88 img')].forEach((n) => { if (n.src === was) n.src = url.href; });
    }
    if (left) checkSoon();
  }
  // Native lazy loads (also on data-saving connections) can fail after the idle batches.
  document.addEventListener('error', e => {
    if (e.target.matches?.('#rack-body .b88 img, #rack-body img.b88')) checkSoon();
  }, true);
  const nearby = window.IntersectionObserver && new IntersectionObserver(entries => {
    const e = entries[entries.length - 1];
    if (!e.target.isConnected) return;
    near = e.isIntersecting;
    warm();
  }, { rootMargin: '900px 0px' });
  function watchButtons() {
    nearby?.disconnect();
    const block = document.querySelector('#rack-body .stick.mine');
    near = !!block && !nearby;
    if (block) nearby?.observe(block);
    warm();
  }
  // The network is back: whatever had run out of tries has them anew.
  addEventListener('online', () => { asked = new WeakMap(); warm(); });
  document.addEventListener('visibilitychange', warm);
  document.addEventListener('rack:swap', watchButtons);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchButtons);
  else watchButtons();
})();
