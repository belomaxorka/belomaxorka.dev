// Live guests (site-api's /events, Server-Sent Events):
//   online   other guests as patch cords from the patch panel to the switch (app.js draws them by data-guests on <html>);
//            people only: a bot's stream is not counted (site-api, by the visit counter's rule), and a tab left in
//            the background for a minute closes its stream until it is shown again;
//   visit    a packet along the fibre to the server; gb: a packet to the KVM;
//   act      once a second the server's real work: requests, sources fetched, state files written, Gatus checks run;
//   fresh    units whose source brought new data refresh at once, once a packet reaches them;
//   torches  take the one on the wall and a spot follows the cursor; the other guests of this rack see it.
// Besides, background chatter: dim packets and flickering lamps that stand for nothing. No packets without the
// internet, the switch or the router, none to a unit without a link; none without animation or in a background tab;
// "steady light" (BIOS) stops the blinks.
(() => {
  if (!window.EventSource) return;
  const { motion, here } = Rack;
  const root = document.documentElement;
  let cords = [], wires = [], token = '';

  document.addEventListener('rack:laidout', (e) => {
    clearPackets();
    cords = e.detail?.cords || [];
    wires = [...document.querySelectorAll('#cables > g')].map(g => g.children[1]);
    torch();
  });

  let failed = 0; // answers in a row that were not a stream
  let stream = null, retry = 0; // the open stream, and the timer of the next try after a refusal
  // A guest is somebody looking at the page. A tab that has been in the background for AWAY is nobody's to look at:
  // its stream is closed, so the others' cord for it comes out, and opened again when the tab is shown. Shorter than
  // that (a glance at another tab, a file dialog) the guest has not left.
  const AWAY = 60000;
  let away = false, leaving = 0;
  function connect() {
    clearTimeout(retry);
    if (stream || away) return;
    const es = stream = new EventSource('/events');
    // A stream that drops (site-api restarting, the network) the browser opens again by itself. An answer that is not
    // a stream it takes for good: the fallback server's 404 while site-api restarts, 503 for too many streams, an error
    // page of the proxy. Then the page would stay without its guests and packets until a reload, so it asks again
    // itself, later each time: after 10 s, 20 s, ... up to 2 minutes, give or take, so the pages do not all come at once.
    es.addEventListener('error', () => {
      if (es.readyState !== EventSource.CLOSED || stream !== es) return;
      stream = null;
      retry = setTimeout(connect, Math.min(120000, 10000 * 2 ** failed++) * (0.75 + Math.random() / 2));
    });
    // Every event came from the server along this stream: the lamps on the way to it blink. A broadcast (a guest came
    // or left, a visit, a guestbook entry) reached the guests too: their ports blink.
    es.addEventListener('hello', (e) => { failed = 0; try { token = JSON.parse(e.data).token || ''; } catch {} pulse(site()); });
    es.addEventListener('beam', (e) => { try { if (Rack.reached()) spot(JSON.parse(e.data)); } catch {} pulse(site()); });
    es.addEventListener('beam-off', (e) => { try { gone(JSON.parse(e.data).id); } catch {} pulse(site()); });
    es.addEventListener('online', (e) => {
      let n = 0;
      try { n = JSON.parse(e.data).n || 0; } catch {}
      const g = String(Math.max(0, n - 1));
      // Only eight spare switch ports can light guest cords. Keep the real
      // count but don't rebuild the rack when the visible count hasn't changed.
      const last = Number(root.dataset.guests) || 0;
      if (last !== +g) {
        root.dataset.guests = g;
        if (Math.min(last, 8) !== Math.min(+g, 8) && up() && document.querySelector('#rack .pp-free')?.offsetWidth) {
          document.dispatchEvent(new Event('rack:layout'));
        }
      }
      pulse(site());
      guests();
    });
    es.addEventListener('visit', () => { run(site()); guests(); });
    es.addEventListener('gb', () => { feeds('guestbook').forEach((k) => run(k)); guests(); });
    // The server's real work, once a second when there was any (site-api: live.Hub's act).
    es.addEventListener('act', (e) => { try { act(JSON.parse(e.data)); } catch { /* not ours */ } });
    // Units whose source brought new data: refreshed now, not at their next poll (hx-trigger "fresh").
    es.addEventListener('fresh', (e) => {
      let units = [];
      try { units = JSON.parse(e.data); } catch { /* not ours */ }
      for (const u of units) {
        const el = document.getElementById('unit-' + u);
        if (el && window.htmx) htmx.trigger(el, 'fresh');
      }
    });
  }
  function watch() {
    clearTimeout(leaving);
    if (document.hidden) {
      leaving = setTimeout(() => {
        away = true;
        clearTimeout(retry);
        stream?.close();
        stream = null;
      }, AWAY);
    } else if (away) {
      away = false;
      connect();
    }
  }
  document.addEventListener('visibilitychange', watch);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', connect);
  else connect();
  watch(); // a tab opened in the background is not looked at either

  // ---------- torches ----------
  const rackBox = () => document.getElementById('rack')?.getBoundingClientRect();
  const spots = new Map(); // a guest's id -> { el, t: when the last one came }
  let taken = false, mine = null, sent = 0, pending = null, hook = null;

  // The torch on the wall: the template's button in the room by the light switch (hidden without JS), shown and wired
  // once in each room.
  function torch() {
    const room = document.getElementById('room');
    const b = room?.querySelector(':scope > button.torch');
    if (!b || b === hook) return;
    hook = b;
    hook.hidden = false;
    hook.addEventListener('click', () => take(!taken));
    show();
    // Others' torch spots stayed in the old room (a swap between racks): spot() draws them anew in the new one.
    spots.forEach((s) => s.el.remove());
    spots.clear();
    if (mine) room.appendChild(mine);
  }
  function show() {
    if (!hook) return;
    hook.setAttribute('aria-pressed', String(taken));
    hook.setAttribute('aria-label', taken ? hook.dataset.back : hook.dataset.take);
    hook.title = hook.getAttribute('aria-label');
    root.classList.toggle('torch-on', taken);
  }
  function take(on) {
    taken = on;
    show();
    if (!on) {
      mine?.remove();
      mine = null;
      post({ t: token, off: true });
    }
  }
  function post(b) {
    if (!b.t) return;
    pulse(site());
    fetch('/events/beam', { method: 'POST', body: JSON.stringify(b), headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
  }
  // My torch: a spot following the cursor, its position in fractions of the rack, at most every 100 ms (the last one always).
  addEventListener('pointermove', (e) => {
    if (!taken || document.hidden) return;
    const room = document.getElementById('room'), R = room?.getBoundingClientRect(), B = rackBox();
    if (!room || !B) return;
    if (!mine) { mine = document.createElement('i'); mine.className = 'beam me'; room.appendChild(mine); }
    mine.style.left = (e.clientX - R.left) + 'px';
    mine.style.top = (e.clientY - R.top) + 'px';
    pending = { t: token, r: here(), x: +((e.clientX - B.left) / B.width).toFixed(4), y: +((e.clientY - B.top) / B.height).toFixed(4) };
    const now = performance.now();
    if (now - sent > 100) { sent = now; post(pending); pending = null; }
  }, { passive: true });
  setInterval(() => {
    if (pending && taken) { post(pending); pending = null; sent = performance.now(); }
    const now = Date.now();
    spots.forEach((s, id) => { if (now - s.t > 15000) gone(id); });
  }, 250);
  // The rack lost the internet: the other visitors' torches go out (they come back with their next move).
  document.addEventListener('rack:net', (e) => { if (!e.detail?.on) [...spots.keys()].forEach(gone); });
  // Another's torch on this rack: a spot in the room; on another rack: remove it.
  function spot(b) {
    if (!b?.id) return;
    if (b.r !== here()) { gone(b.id); return; }
    const room = document.getElementById('room'), R = room?.getBoundingClientRect(), B = rackBox();
    if (!room || !B) return;
    let s = spots.get(b.id);
    if (!s || !s.el.isConnected) {
      s?.el.remove();
      const el = document.createElement('i');
      el.className = 'beam';
      room.appendChild(el);
      s = { el };
      spots.set(b.id, s);
    }
    s.t = Date.now();
    s.el.style.left = (B.left - R.left + b.x * B.width) + 'px';
    s.el.style.top = (B.top - R.top + b.y * B.height) + 'px';
  }
  function gone(id) {
    const s = spots.get(id);
    if (!s) return;
    s.el.classList.add('out');
    setTimeout(() => s.el.remove(), 400);
    spots.delete(id);
  }

  // ---------- activity lamps and packets ----------
  const cord = (k) => cords.find((c) => c.key === k);
  // A cord's path in app.js's SVG: the group number wire, the coloured line in it is the second child.
  const path = (c) => c && wires[c.wire];
  const unitOf = Rack.unitOf;
  // The units that show a source's data (data-feed, rack.js): where its packets go. The server shows "site": it
  // serves the pages and keeps the state.
  const feeds = (src) => [...(Rack.body()?.querySelectorAll(`:scope > .u[data-feed~="${CSS.escape(src)}"]`) || [])].map(Rack.keyOf).filter(Boolean);
  const site = () => feeds('site')[0] || '';
  // The lamps at a unit's end of its cord: its network card's, and its own net lamp if it has one.
  const ends = (u) => [u.querySelector(':scope > .nic .led'), u.querySelector('.led.net')];
  // A switch port's lamp, if it has a link (net.js lights it).
  const port = (c) => (c?.port?.classList.contains('link') ? c.port.querySelector('.led') : null);

  // A blink: data went through the lamp. No more often than it can go dark and light again.
  function flash(led) {
    if (!led?.isConnected || !motion() || document.hidden || root.classList.contains('steady') || led.classList.contains('tx')) return;
    led.classList.add('tx');
    setTimeout(() => led.classList.remove('tx'), 90);
  }

  // The rack is online: it has the internet (net.js: the switch, the router or the uplink, the rack feeding it) and power.
  const up = Rack.reached;

  // The way to a unit: from outside along the fibre (the router's WAN or the switch's uplink, drawn from the jack, so
  // walked backwards), the router's LAN into the switch, then the unit's cord (backwards too). Legs are [path, direction,
  // lamps at the leg's end]. A container is reached through its host's cord; a unit not on this rack: no way.
  function route(target) {
    if (!up()) return null;
    const body = Rack.body();
    const via = unitOf(body, target)?.dataset.host || target;
    const fiber = cord('wan') || cord('uplink'), nic = cord(via), unit = nic && unitOf(body, via);
    if (!fiber || !path(fiber) || !unit) return null;
    const rtr = Rack.roleOf(body, 'router');
    const legs = [[path(fiber), -1, rtr ? [rtr.querySelector('.led.wan'), rtr.querySelector('.led.lan')] : [port(fiber)]]];
    const lan = cord('lan');
    if (lan && path(lan)) legs.push([path(lan), 1, [port(lan)]]);
    legs[legs.length - 1][2].push(port(nic));
    // A packet does not reach a unit without a link.
    if (path(nic) && Rack.linked(unit)) {
      legs.push([path(nic), -1, ends(unit)]);
    }
    return legs;
  }

  // Data went through without a packet (an answer without new data, a stream event): the lamps on the way blink at once.
  function pulse(target) {
    if (document.hidden || !motion() || root.classList.contains('steady')) return;
    route(target)?.forEach(([, , leds]) => leds.forEach(flash));
  }
  // A broadcast reached the guests too: their ports blink.
  function guests() {
    if (up()) cords.filter((c) => c.type === 'guest').forEach((c) => flash(port(c)));
  }

  // Sends a packet; returns how long it will run (ms), or 0 when it did not go.
  function run(target) {
    return travel(route(target));
  }

  // A cable only changes when the rack is laid out. Sample it once, in local pixels,
  // then let the compositor translate a small, pre-painted light along that line.
  // Never alternate SVG geometry reads and writes for each packet on each frame.
  const tracks = new WeakMap();
  function track(line) {
    let t = tracks.get(line);
    if (!t) {
      const length = line.getTotalLength(), steps = Math.max(1, Math.ceil(length / 9));
      const transform = [];
      for (let i = 0; i <= steps; i++) {
        const { x, y } = line.getPointAtLength(length * i / steps);
        transform.push(`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`);
      }
      t = { transform, duration: Math.max(260, length * 1.1) };
      tracks.set(line, t);
    }
    return t;
  }

  const packets = new Set();
  function clearPackets() {
    for (const dot of packets) {
      dot.getAnimations().forEach(a => a.cancel());
      dot.remove();
    }
    packets.clear();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearPackets(); });

  // One trip, leg by leg. A burst can light many ports but needs only a few
  // representative dots. A zero return also lets HTMX update immediately.
  function travel(legs, bg = false) {
    if (!legs?.length || !motion() || document.hidden || root.classList.contains('hop') || packets.size >= (bg ? 2 : 8)) return 0;
    const cab = document.getElementById('cables');
    if (!cab || !Element.prototype.animate) return 0;
    const route = legs.map(([line, dir, leds]) => ({ ...track(line), dir, leds }));
    let layer = document.getElementById('packets');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'packets';
      layer.className = 'cables packets';
      layer.setAttribute('aria-hidden', 'true');
      cab.parentElement.append(layer);
    }
    const dot = document.createElement('i');
    dot.className = bg ? 'packet bg' : 'packet';
    packets.add(dot);
    layer.append(dot);
    function play(i) {
      const { transform, duration, dir, leds } = route[i];
      const a = dot.animate({ transform }, { duration, direction: dir > 0 ? 'normal' : 'reverse', fill: 'both' });
      a.onfinish = () => {
        if (!packets.has(dot)) return;
        leds.forEach(flash);
        if (i + 1 < route.length) { play(i + 1); return; }
        dot.animate({ opacity: 0 }, { duration: 250, fill: 'forwards' }).onfinish = () => {
          packets.delete(dot);
          dot.remove();
        };
      };
    }
    play(0);
    return route.reduce((ms, leg) => ms + leg.duration, 0);
  }

  // ---------- the server's work (act) ----------
  // hop: from one unit to another through the switch (none without a link at either end); lan: the server's way.
  const lan = (from, to) => (up() ? hop(from, to) : null);
  function hop(from, to) {
    const body = Rack.body();
    const a = cord(from), b = cord(to), ua = a && unitOf(body, from), ub = b && unitOf(body, to);
    if (!path(a) || !path(b) || !Rack.linked(ua) || !Rack.linked(ub)) return null;
    return [
      [path(a), 1, [port(a)]],
      [path(b), -1, ends(ub)],
    ];
  }

  // blinks n times, spread over the next second: requests come in bunches, not all in one frame.
  function blinks(leds, n) {
    for (let i = 0; i < Math.min(n, 8); i++) setTimeout(() => leds.forEach(flash), i === 0 ? 0 : Math.random() * 900);
  }

  function act(a) {
    if (document.hidden || !motion()) return;
    const body = Rack.body();
    if (!body) return;
    const srv = site();
    // Requests served: in through the WAN, the router's LAN port and the switch to the server.
    if (a.r > 0) {
      const legs = route(srv);
      if (legs) blinks(legs.flatMap(([, , leds]) => leds), a.r);
    }
    // Each source fetched, to every unit here that shows it (data-feed): from outside (x) in through the WAN, from inside
    // from the server and back. A source no unit here shows: from outside, the lamps on the way blink.
    const away = new Set(a.x || []), sent = new Set();
    for (const src of a.p || []) {
      const to = feeds(src).filter((k) => cord(unitOf(body, k)?.dataset.host || k));
      if (!to.length) {
        if (away.has(src)) pulse(srv);
        continue;
      }
      for (const k of to) {
        // Several sources can update the same display in a single event.
        const external = away.has(src) || !cord(srv);
        const key = (external ? 'wan/' : 'lan/') + k;
        if (sent.has(key)) continue;
        sent.add(key);
        if (external) { travel(route(k)); continue; }
        const ms = travel(lan(srv, k));
        if (ms) setTimeout(() => { if (body.isConnected && !document.hidden) travel(lan(k, srv)); }, ms + 120);
      }
    }
    // A state file written: the server's disk lamp, while the server is online (the writes follow what reaches it).
    const server = Rack.unitOf(body, srv);
    if (a.d > 0 && Rack.live(server)) blinks([server.querySelector('.led.hdd')], a.d);
    // The checks Gatus ran: each lamp blinks with the others' real spacing (they arrive together, every 30 s).
    const first = Math.min(...(a.c || []).map((c) => c.t));
    for (const c of a.c || []) setTimeout(() => checked(c.n), Math.min(30000, c.t - first));
  }

  // A monitoring check ran: its lamp on the monitoring unit and on the neighbour racks, which show the same checks.
  function checked(name) {
    document.querySelectorAll(`[data-check="${CSS.escape(name)}"]`).forEach((el) => {
      const u = el.closest('#rack-body > .u');
      if (!u || Rack.live(u)) flash(el.matches('i') ? el : el.querySelector('.led')); // an offline monitor hears of no check
    });
  }

  // ---------- the background chatter ----------
  // Dim packets now and then, flickering ports, the server's disk; by the same rules of power, links and animation.
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  // every(min, max, fn): fn again and again, between min and max ms apart.
  function every(min, max, fn) {
    const next = () => setTimeout(() => {
      if (!document.hidden && motion() && !root.classList.contains('steady')) fn();
      next();
    }, min + Math.random() * (max - min));
    next();
  }
  // The units that can talk now: their cord in a port with a link, on and linked.
  function talkers() {
    const body = Rack.body();
    return cords.filter((c) => c.type === 'nic' && port(c)).map((c) => unitOf(body, c.key))
      .filter((u) => Rack.linked(u));
  }
  // The lamps at both ends of a cord with a link: its port on the switch and the unit's (ends), the router's LAN, the
  // router's WAN for the fibre while the rack is online; the ring's and the guests' cords lead outside, so only then.
  function both(c) {
    const body = Rack.body(), rtr = Rack.roleOf(body, 'router');
    if (c.type === 'wan') return up() ? [rtr?.querySelector('.led.wan')] : [];
    if (!port(c) || ((c.type === 'ring' || c.type === 'guest') && !up())) return [];
    const u = c.type === 'nic' && unitOf(body, c.key);
    return [port(c), ...(u ? ends(u) : []), c.type === 'lan' ? rtr?.querySelector('.led.lan') : null];
  }
  every(1200, 3600, () => {
    if (packets.size >= 2) return;
    const units = talkers();
    if (!units.length) return;
    const to = pick(units), others = units.filter((u) => u !== to);
    if (to.dataset.net === 'wan' && up() && (!others.length || Math.random() < 0.5)) {
      travel(route(Rack.keyOf(to)), true);
    } else if (others.length) {
      const from = pick(others);
      ends(from).forEach(flash);
      travel(hop(Rack.keyOf(from), Rack.keyOf(to)), true);
    }
  });
  every(250, 900, () => {
    const busy = cords.map(both).filter((l) => l.length);
    if (busy.length) pick(busy).forEach(flash);
  });
  // The server's disk: short bursts, while it has power.
  every(250, 1500, () => {
    const srv = unitOf(Rack.body(), site());
    const hdd = Rack.on(srv) ? srv.querySelector('.led.hdd') : null;
    if (!hdd) return;
    for (let i = 0, n = 1 + Math.floor(Math.random() * 4); i < n; i++) setTimeout(() => flash(hdd), i * (110 + Math.random() * 60));
  });

  // An answer to a unit's request came. A poll with news (data-news on the element whose text, or markup, changes): a
  // packet to the unit and the swap when it arrives (swap:...ms). Otherwise the lamps on the way just blink.
  const news = (root) => {
    const n = root?.querySelector('[data-news]');
    return n ? (n.dataset.news === 'markup' ? n.innerHTML : n.textContent).replace(/\s+/g, ' ').trim() : null;
  };
  // The key of a unit on the network, '' for one that is not: a packet has no way to it.
  const netKey = (u) => (u?.matches('[data-net]') ? Rack.keyOf(u) : '');
  document.addEventListener('htmx:beforeSwap', (e) => {
    const t = e.detail.target, elt = e.detail.requestConfig?.elt || e.detail.elt;
    if (!(elt instanceof Element)) return;
    const unit = elt.closest('#rack-body > .u') || elt.closest('#rack-body > .drawer')?.previousElementSibling;
    const target = netKey(unit);
    if (!target) return;
    const now = t === unit && t.hasAttribute('hx-get') && e.detail.shouldSwap ? news(t) : null;
    if (now !== null && now !== (news(new DOMParser().parseFromString(e.detail.serverResponse, 'text/html')) ?? '')) {
      const ms = run(target);
      if (ms) { e.detail.swapOverride = `outerHTML swap:${Math.round(ms)}ms`; return; }
    }
    pulse(target);
  });
})();
