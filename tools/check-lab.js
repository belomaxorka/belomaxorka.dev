// On a local /lab preview with guests, lamps and a powered rack (a fresh browser profile).
// Also run with --light, --dark and --reduced. Use a mix of busy, idle and unknown bays.
// node tools/shot.mjs http://127.0.0.1:8099/lab --sizes 320x800,840x900,1440x900 --eval (Get-Content -Raw tools/check-lab.js)
(async () => {
  const all = s => [...document.querySelectorAll(s)];
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (test, message) => {
    const end = performance.now() + 3500;
    while (!test()) {
      check(performance.now() < end, message);
      await wait(25);
    }
  };
  const body = Rack.body(), host = body.querySelector('.pve');
  const guests = () => Rack.guestsOf(body, Rack.keyOf(host));
  const lamps = all('.matrix .cell .silk');
  await document.fonts.ready;
  check(guests().length && lamps.length, 'Need guests and lamps in this preview');
  check(host.querySelectorAll('.psu').length === 1 && !body.querySelector('.ct .psu, .ct .nic'), 'Guest wiring');
  check(!body.querySelector('.ct.others'), 'Extra guest row');
  const ru = 2 * parseFloat(getComputedStyle(body).getPropertyValue('--U'));
  const units = body.offsetHeight / ru;
  const array = () => body.querySelector('#unit-storage');
  const lcd = () => array().querySelector('.lcd');
  const bays = () => all('#unit-storage .array-bay');
  const io = () => all('#unit-storage [data-io]');
  const motion = () => Rack.motion() && !document.documentElement.classList.contains('steady');
  const post = Rack.store.json('bios', {}).logo !== false;
  check(array() && array().offsetHeight === 2 * ru && array().offsetTop % ru === 0, 'Disk shelf alignment');
  check(array().querySelectorAll('.psu').length === 1, 'Disk shelf wiring');
  for (const tray of array().querySelectorAll('.array-bay, .array-id, .array-state, .lcd')) {
    check(tray.scrollWidth <= tray.clientWidth + 1, 'Disk shelf overflow');
  }
  for (const rail of all('#rack-body .rail')) {
    const ticks = [...rail.querySelectorAll('.n')];
    check(ticks.length === units && ticks.every((n, i) => +n.textContent === i + 1), 'Rail numbering');
  }
  const chassis = () => {
    const rows = guests(), heights = rows.map(g => g.offsetHeight);
    const top = rows[0].offsetTop, bottom = rows.at(-1).nextElementSibling.offsetTop;
    check(top % ru === 0 && bottom % ru === 0, 'Chassis alignment');
    check(heights.reduce((n, h) => n + h, 0) === bottom - top, 'Chassis height');
    check(Math.max(...heights) - Math.min(...heights) <= 1, 'Unequal guest rows');
    check(rows.every(g => g.scrollHeight <= g.clientHeight + 1), 'Guest overflow');
    const keys = rows.map(g => g.querySelector('.pwr').getBoundingClientRect().right);
    check(Math.max(...keys) - Math.min(...keys) < 1, 'Misaligned guest switches');
    return heights.join(',');
  };
  const heights = chassis();
  // A row that wraps must still fit, and its extra height must not stick after it shrinks.
  const face = guests()[0].querySelector('.face');
  face.style.minHeight = guests()[0].offsetHeight + 10 + 'px';
  document.dispatchEvent(new Event('rack:layout'));
  chassis();
  face.style.minHeight = '';
  document.dispatchEvent(new Event('rack:layout'));
  check(chassis() === heights, 'Rows drifted on remeasurement');
  for (const label of lamps) {
    const range = document.createRange();
    for (const word of label.textContent.matchAll(/\S+/g)) {
      range.setStart(label.firstChild, word.index);
      range.setEnd(label.firstChild, word.index + word[0].length);
      const box = range.getBoundingClientRect(), cell = label.parentElement.getBoundingClientRect();
      check(range.getClientRects().length === 1 && box.left >= cell.left - 1 && box.right <= cell.right + 1,
        'Split or overflowing caption: ' + word[0]);
    }
  }

  const key = g => g.querySelector('button.pwr');
  const first = () => guests()[0];
  const markup = first().outerHTML;
  const verify = off => guests().forEach((g, i) => {
    const b = key(g), on = i !== 0 || !off;
    check(b && !b.disabled && b.offsetWidth >= 24 && b.getAttribute('aria-label'), 'Missing or disabled key');
    check(Rack.on(g) === on && b.getAttribute('aria-pressed') === String(on), 'Wrong switch state');
    check(!g.inert && g.querySelector('.face').inert === !on, 'Wrong focus boundary');
  });
  // Sample the theme's actual lamp colours, including the unlit plastic.
  const sample = document.createElement('i');
  document.body.append(sample);
  const color = el => getComputedStyle(el).backgroundColor;
  const lamp = state => { sample.className = 'led ' + state; return color(sample); };
  const off = lamp('off'), red = lamp('err'), green = lamp(''), amber = lamp('warn');
  sample.remove();
  const dark = () => {
    check(all('#unit-storage .array-state .led').every(el => color(el) === off &&
      getComputedStyle(el).animationName === 'none' && getComputedStyle(el, '::after').animationName === 'none'),
      'Lamp lit without power or link');
  };
  const running = () => {
    check(Rack.live(array()) && !array().matches('.posting, .off') && !lcd().matches('.post, [data-frame]'), 'Stuck in POST');
    check(io().length === bays().length, 'Missing activity lamps');
    const periods = new Map(), phases = new Set();
    for (const bay of bays()) {
      const smart = bay.querySelector('.smart'), disk = bay.querySelector('[data-io]');
      check(color(smart) === (smart.matches('.err') ? red : smart.matches('.off') ? off : green), 'SMART colour');
      const level = Number(disk.dataset.io), css = getComputedStyle(disk);
      check(Number.isInteger(level) && level >= 0 && level <= 5, 'Invalid I/O intensity');
      if (!level || !motion()) {
        check(css.animationName === 'none' && color(disk) === (level ? amber : off), 'Idle or steady lamp changed');
      } else {
        check(css.animationName === 'array-io' && parseFloat(css.animationDuration) > 0, 'Missing I/O animation');
        periods.set(level, parseFloat(css.animationDuration));
        const phase = (parseFloat(css.animationDelay) / periods.get(level) % 1).toFixed(3);
        check(!phases.has(phase), 'Synchronised I/O lamps');
        phases.add(phase);
      }
    }
    const ordered = [...periods].sort(([a], [b]) => a - b);
    check(ordered.every(([, t], i) => !i || ordered[i - 1][1] > t), 'Activity rate reversed');
  };
  const shelfMarkup = await fetch(array().getAttribute('hx-get')).then(r => r.text());
  const replaceShelf = async () => {
    const prev = array();
    htmx.swap(prev, shelfMarkup, { swapStyle: 'outerHTML', settleDelay: 20 });
    await wait(100);
    check(array() !== prev && array().querySelectorAll('.psu').length === 1, 'Shelf replacement failed');
  };
  const frames = lcd().dataset.post.split('|');
  check(frames.length === 3 && frames.every(Boolean), 'Shelf boot frames');
  running();
  // The face and the open history refresh independently. Neither may replace the scroll container.
  const handle = () => array().querySelector('.pull');
  handle().focus({ preventScroll: true });
  if (!body.querySelector('#storage-history')) handle().click();
  await until(() => body.querySelector('#storage-history'), 'Missing shelf drawer');
  const detail = body.querySelector('.array-detail'), history = detail.querySelector('#storage-history');
  detail.focus({ preventScroll: true });
  detail.scrollTop = 90;
  const scroll = detail.scrollTop, prev = array();
  htmx.trigger(prev, 'fresh');
  await until(() => array() !== prev, 'No fresh shelf');
  await htmx.ajax('GET', history.getAttribute('hx-get'), { source: history, target: history, swap: 'outerHTML', select: '#storage-history' });
  await wait(100);
  check(!history.isConnected && detail.isConnected && detail.scrollTop === scroll && document.activeElement === detail, 'Drawer scroll or focus lost');
  check(handle().getAttribute('aria-expanded') === 'true', 'Handle closed on refresh');
  if (bays().length) check(detail.querySelectorAll('.array-trace').length === 3 + 2 * bays().length, 'Missing history graphs');
  body.querySelector('#drawer-storage .shut').click();
  await until(() => !detail.isConnected, 'Drawer stuck open');
  await replaceShelf();
  check(document.activeElement === handle() && handle().getAttribute('aria-expanded') === 'false', 'Handle focus lost');
  running();
  if (motion()) {
    const active = io().filter(el => +el.dataset.io);
    await until(() => active.every(el => el.getAnimations().some(a => a.animationName === 'array-io' && a.startTime === 0)),
      'Swap reset I/O phase');
  }
  verify(false);
  key(first()).focus({ preventScroll: true });
  key(first()).click();
  verify(true);
  check(document.activeElement === key(first()), 'Lost keyboard focus');
  const ups = body.querySelector('.ups .pwr');
  ups.click();
  check(guests().every(g => !Rack.on(g) && key(g).disabled), 'Guest still active without its host');
  check(!Rack.on(array()) && array().inert && !lcd().matches('.post'), 'Disk shelf still powered');
  if (io().length) check((getComputedStyle(io()[0], '::after').animationName === 'array-out') === motion(), 'Shutdown flash');
  // Replace the module with server-like markup while it has no supply.
  htmx.swap(first(), markup, { swapStyle: 'outerHTML', settleDelay: 20 });
  await wait(380);
  check(!Rack.on(first()) && key(first()).disabled, 'Swap restored power');
  dark();
  await replaceShelf();
  dark();
  check(!Rack.on(array()) && !array().querySelector('.discharging'), 'Swap replayed shutdown');
  ups.click();
  await until(() => Rack.on(array()), 'Disk shelf failed to power up');
  for (const frame of post ? frames : []) {
    await until(() => lcd().dataset.frame === frame, 'Missing POST frame ' + frame);
    check(array().matches('.posting') && lcd().matches('.post'), 'Missing LCD overlay');
    check(lcd().scrollHeight <= lcd().clientHeight + 1 && lcd().scrollWidth <= lcd().clientWidth + 1, 'POST clipped');
    check(io().every(el => getComputedStyle(el).animationName === (motion() ? 'post-lamp' : 'none')), 'Lamp test mode');
    if (frame === frames[1]) {
      await replaceShelf();
      check(lcd().dataset.frame === frame && array().matches('.posting'), 'Swap restarted POST');
      if (motion() && io().length) check(parseFloat(getComputedStyle(io()[0]).animationDelay) < 0, 'Swap restarted lamp test');
    }
  }
  if (post) await until(() => !array().matches('.posting'), 'Shelf POST timed out');
  else check(!array().matches('.posting'), 'BIOS disabled POST');
  running();
  await until(() => guests().every(g => !key(g).disabled), 'Guest boot timed out');
  verify(true);
  key(first()).click();
  verify(false);
  // Use the real grab zones. On a phone the absent plugs always count as in.
  const hit = id => document.querySelector('#' + id + ' .hit[data-key="storage"]');
  const tap = id => {
    const el = hit(id);
    for (const type of ['pointerdown', 'pointerup']) {
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1 }));
    }
  };
  if (innerWidth > 760) {
    check(hit('power') && hit('net'), 'Missing shelf plugs');
    tap('power'); tap('power'); tap('power');
    await wait(380);
    check(!Rack.on(array()) && !array().matches('.posting') && !lcd().matches('.post'), 'Interrupted boot survived');
    dark();
    tap('net'); tap('power');
    await until(() => !array().matches('.posting'), 'Offline POST timed out');
    check(Rack.on(array()) && !Rack.linked(array()) && getComputedStyle(lcd(), '::after').content.includes(lcd().dataset.nolink), 'Offline LCD');
    dark();
    tap('net');
    await until(() => Rack.live(array()), 'Link never came back');
    running();
  }
  check(chassis() === heights && body.offsetHeight === units * ru, 'Rack changed height');
  return { heights, lamps: lamps.length, units, levels: io().map(el => +el.dataset.io), motion: motion(), post, scroll };
})().catch(error => { console.error(error.message); throw error; })
