// On a local /lab preview with guests, lamps and a powered rack (a fresh browser profile):
// node tools/shot.mjs http://127.0.0.1:8099/lab --sizes 320x800,840x900,1440x900 --eval (Get-Content -Raw tools/check-lab.js)
(async () => {
  const all = s => [...document.querySelectorAll(s)];
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const body = Rack.body(), host = body.querySelector('.pve');
  const guests = () => Rack.guestsOf(body, Rack.keyOf(host));
  const lamps = all('.matrix .cell .silk');
  await document.fonts.ready;
  check(guests().length && lamps.length, 'Need guests and lamps in this preview');
  check(host.querySelectorAll('.psu').length === 1 && !body.querySelector('.ct .psu, .ct .nic'), 'Guest wiring');
  check(!body.querySelector('.ct.others'), 'Extra guest row');
  const ru = 2 * parseFloat(getComputedStyle(body).getPropertyValue('--U'));
  const units = body.offsetHeight / ru;
  const array = body.querySelector('#unit-storage');
  check(array && array.offsetHeight === 2 * ru && array.offsetTop % ru === 0, 'Disk shelf alignment');
  check(array.querySelectorAll('.psu').length === 1, 'Disk shelf wiring');
  for (const tray of array.querySelectorAll('.array-bay, .array-id, .array-state, .lcd')) {
    check(tray.scrollWidth <= tray.clientWidth + 1, 'Disk shelf overflow');
  }
  for (const rail of all('#rack-body .rail')) {
    const ticks = [...rail.querySelectorAll('.n')];
    check(ticks.length === units && ticks.every((n, i) => +n.textContent === i + 1), 'Rail numbering');
  }
  check(guests()[0].offsetTop % ru === 0 && guests().at(-1).nextElementSibling.offsetTop % ru === 0, 'Chassis alignment');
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
  verify(false);
  key(first()).focus({ preventScroll: true });
  key(first()).click();
  verify(true);
  check(document.activeElement === key(first()), 'Lost keyboard focus');
  const ups = body.querySelector('.ups .pwr');
  ups.click();
  check(guests().every(g => !Rack.on(g) && key(g).disabled), 'Guest still active without its host');
  check(!Rack.on(array), 'Disk shelf still powered');
  // Replace the module with server-like markup while it has no supply.
  htmx.swap(first(), markup, { swapStyle: 'outerHTML', settleDelay: 20 });
  await new Promise(resolve => setTimeout(resolve, 100));
  check(!Rack.on(first()) && key(first()).disabled, 'Swap restored power');
  ups.click();
  await new Promise(resolve => setTimeout(resolve, Rack.motion() ? 2000 : 100));
  check(Rack.on(body.querySelector('#unit-storage')), 'Disk shelf failed to power up');
  verify(true);
  key(first()).click();
  verify(false);
  check(body.offsetHeight === units * ru, 'Rack changed height');
  return { guests: guests().length, lamps: lamps.length, units };
})().catch(error => { console.error(error.message); throw error; })
