// From the repo root, with a local preview running (PowerShell):
// node tools/shot.mjs http://127.0.0.1:8099/ --sizes 390x844,1440x900 --eval (Get-Content -Raw tools/check-aisle.js)
// Also run with --reduced. Like a real visit this changes history and sends page-view events.
(async () => {
  const $ = (s) => document.querySelector(s);
  const all = (s) => [...document.querySelectorAll(s)];
  const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const centre = (el) => {
    const b = el.getBoundingClientRect();
    return [b.left + b.width / 2, b.top + b.height / 2];
  };
  const distance = ([x, y], [a, b]) => Math.hypot(x - a, y - b);
  const errors = new Set();
  const check = (ok, message) => { if (!ok) errors.add(location.pathname + ' ' + message); };
  let layouts = 0, swaps = 0, moving = 0;
  document.addEventListener('rack:laidout', () => layouts++);
  document.addEventListener('rack:swap', () => swaps++);
  document.addEventListener('rack:net', (e) => check(e.detail.on, 'unexpected network outage'));

  function inspect() {
    const scene = $('#rack').parentElement;
    check(Rack.reached() && !$('#rack .unlinked, #rack .nonet'), 'lost link');
    const neighbours = all('.hall .nb').filter(el => el.offsetWidth);
    check(neighbours.length <= 2, 'extra backdrop behind the moving racks');
    if (innerWidth >= 1032) {
      const top = $('#rack').getBoundingClientRect().top;
      check(neighbours.every(el => Math.abs(el.getBoundingClientRect().top - top) < .5), 'exposed neighbour above rack');
    }
    for (const id of ['cables', 'net', 'power', 'packets']) {
      const layer = document.getElementById(id);
      if (id === 'packets' && !layer) continue;
      check(layer?.parentElement === scene && getComputedStyle(layer).opacity === '1', id + ' detached or hidden');
    }
    const jacks = all('#rack .jack, #rack .sfp').filter(el => el.offsetWidth).map(centre);
    const plugs = all('#cables .boot').map(centre);
    check(plugs.length && plugs.every(p => jacks.some(j => distance(p, j) < .5)), 'plug outside jack');
    const inlet = $('#cables .inlet');
    if (inlet) check(distance(centre(inlet), centre($('.duct .mark:last-child'))) < .5, 'detached ceiling inlet');
    const old = $('.hop-ghost');
    if (old) {
      check(old.inert && !old.querySelector('[id], .packet'), 'outgoing scene still active');
      const plug = old.querySelector('.inlet');
      if (plug) check(distance(centre(plug), centre(old.querySelector('.duct .mark:last-child'))) < .5, 'detached outgoing inlet');
    }
  }

  const click = (path) => $('#aisle .signs a[href="' + path + '"]').click();
  async function visit(path) {
    const moved = new Promise(resolve => document.addEventListener('rack:swap', resolve, { once: true }));
    const arrived = new Promise(resolve => document.addEventListener('rack:landed', () => resolve(true), { once: true }));
    click(path);
    if (!await Promise.race([moved, wait(3500)])) throw new Error('No swap to ' + path);
    if (document.documentElement.classList.contains('hop')) {
      // Start observing after the initial wiring. A real relayout (e.g. a
      // guest coming online) may redraw the SVG once, never on every frame.
      const mounted = layouts;
      const power = $('#power');
      let writes = 0;
      const observer = new MutationObserver(list => { writes += list.length; });
      observer.observe(power, { subtree: true, attributeFilter: ['d'] });
      await wait(120);
      observer.disconnect();
      check(layouts !== mounted || writes === 0, 'power paths redrawn mid-flight');
      moving++;
      inspect();
    }
    check(await Promise.race([arrived, wait(3500)]), 'no landing');
    check(location.pathname === path && $('#aisle .signs [aria-current]').pathname === path, 'wrong destination');
    check(!$('.hop-ghost, #cables.draw'), 'unfinished transition');
    inspect();
  }

  inspect();
  for (const path of ['/lab', '/', '/lab', '/projects', '/', '/projects', '/lab', '/']) await visit(path);
  click('/lab');
  await wait(55);
  click('/projects');
  await wait(90);
  click('/');
  await wait(1500);
  check(location.pathname === '/' && $('#aisle .signs [aria-current]').pathname === '/', 'interrupted navigation');
  check(!$('.hop, .hop-wait, .hop-ghost'), 'stale transition');
  inspect();
  if (errors.size) throw new Error([...errors].join(', '));
  return { swaps, layouts, moving };
})().catch(error => { console.error(error.message); throw error; })
