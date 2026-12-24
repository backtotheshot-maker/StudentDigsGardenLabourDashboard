// Connections tab: a tree of the business — cities across the top, each
// city's students listed down beneath it, and each student's homeowners
// fanning out to their right. Every box is clickable: the view zooms smoothly
// onto it and the box grows into a fact file.
//
// The rest of the dashboard re-renders by replacing HTML, which would be far
// too heavy for dragging and zooming. So renderConnections() draws the tree
// once, and mountConnections() (called after each render) moves and zooms it
// by changing one SVG transform directly, and opens/closes the fact file
// card itself. The view and the open card are kept in this module, so a
// re-render (e.g. after saving something) puts you back where you were.
import { money, hours, escapeHtml } from './utils.js';
import { enrichJobs } from './derive.js';
import { CONNECTIONS_HIDDEN_EMPLOYEE_IDS } from './config.js';

const G = '#1b4a31';      // dashboard green
const MUTED = '#3d6b51';  // softer green for labels
const SEEN_KEY = 'sd-connections-seen';

let model = null;         // { nodes, edges, info, branch, bounds }
let view = null;          // { k, tx, ty } — current zoom and position
let prevView = null;      // where to zoom back to when a fact file closes
let openId = null;        // id of the node whose fact file is open
let raf = 0;
let keyBound = false;

const shortDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const cleanName = (n) => (n || '').replace(/\s+\.$/, '').trim();
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Call when leaving the tab, so coming back starts fresh.
export function resetConnections() { openId = null; prevView = null; view = null; }

// ---- data → tree --------------------------------------------------------------
function buildModel(state) {
  const db = state.db;
  const jobs = enrichJobs(db);
  const s = db.settings || {};
  const hidden = new Set(CONNECTIONS_HIDDEN_EMPLOYEE_IDS || []);
  const students = db.employees.filter((e) => e.active !== false && !hidden.has(e.id));

  // Group students by city; cities ordered by size, "No city yet" last.
  const byCity = {};
  for (const e of students) (byCity[(e.city || '').trim() || 'No city yet'] ||= []).push(e);
  const ownersIn = (city) => db.clients.filter((c) => byCity[city].some((e) => e.id === c.primary_employee_id)).length;
  const cities = Object.keys(byCity).sort((a, b) =>
    (a === 'No city yet') - (b === 'No city yet') || ownersIn(b) - ownersIn(a) || byCity[b].length - byCity[a].length || a.localeCompare(b));

  const done = (j) => j.stage !== 'booked';
  const sum = (arr, f) => arr.reduce((t, x) => t + (f(x) || 0), 0);
  const nodes = [], edges = [], info = {}, branch = {};
  const boxW = (label, fs, pad) => Math.round(label.length * fs * 0.58 + pad);
  const seg = (x1, y1, x2, y2, lvl, a, b) => edges.push({ x1, y1, x2, y2, lvl, a, b });

  // Fuel for a homeowner (only for the student whose drives are tracked).
  const base = s.fuel_base_lat != null ? { lat: Number(s.fuel_base_lat), lng: Number(s.fuel_base_lng) } : null;
  const crow = (p, q) => {
    const r = (d) => (d * Math.PI) / 180;
    const h = Math.sin(r(q.lat - p.lat) / 2) ** 2 + Math.cos(r(p.lat)) * Math.cos(r(q.lat)) * Math.sin(r(q.lng - p.lng) / 2) ** 2;
    return 2 * 3958.8 * Math.asin(Math.sqrt(h));
  };

  let colX = 0;
  cities.forEach((city) => {
    const cid = 'city:' + city;
    const ghost = city === 'No city yet';
    const studs = byCity[city].slice().sort((a, b) => a.name.localeCompare(b.name));
    branch[cid] = new Set([cid]);
    const cw = boxW(city, 18, 44), ch = 52;
    nodes.push({ id: cid, kind: 'City', ghost, x: colX + cw / 2, y: 0, w: cw, h: ch, fs: 18, label: city });

    const cityJobs = jobs.filter((j) => studs.some((e) => e.id === j.employee_id) && done(j));
    info[cid] = {
      kind: 'City', title: city, sub: `${studs.length} student${studs.length === 1 ? '' : 's'}`,
      stats: [
        ['Students', String(studs.length)],
        ['Homeowners', String(db.clients.filter((c) => studs.some((e) => e.id === c.primary_employee_id)).length)],
        ['Jobs done', String(cityJobs.length)],
        ['Billed', money(sum(cityJobs, (j) => j.billed))],
      ],
      listTitle: null, list: [],
      rows: [['Hours worked', hours(sum(cityJobs, (j) => j.hours))], ['Paid to students', money(sum(cityJobs.filter((j) => j.stage === 'paid'), (j) => j.pay))]],
      chipTitle: 'Students here', chips: [], actions: '',
    };

    const spineX = colX + 26;
    let cur = 62, prevY = ch / 2, right = colX + cw;
    studs.forEach((e) => {
      const eid = 'emp:' + e.id;
      branch[cid].add(eid); branch[eid] = new Set([cid, eid]);
      info[cid].chips.push(eid);
      const theirClients = db.clients.filter((c) => c.primary_employee_id === e.id).sort((a, b) => a.name.localeCompare(b.name));
      const nc = theirClients.length, rowH = 40;
      const blockH = Math.max(nc ? 64 : 52, nc * rowH);
      const sy = cur + blockH / 2; cur += blockH + 14;
      const fs = nc ? 19 : 14;
      const sw = boxW(e.name, fs, nc ? 40 : 28), sh = nc ? 52 : 38, sLeft = spineX + 30;
      nodes.push({ id: eid, kind: 'Student', x: sLeft + sw / 2, y: sy, w: sw, h: sh, fs, label: e.name.trim() });
      seg(spineX, prevY, spineX, sy, 0, cid, eid); seg(spineX, sy, sLeft, sy, 0, cid, eid);
      prevY = sy;

      const ej = jobs.filter((j) => j.employee_id === e.id);
      const ejDone = ej.filter(done).sort((a, b) => b.date.localeCompare(a.date));
      const owed = sum(ejDone.filter((j) => j.stage === 'done'), (j) => j.pay);
      const billed = sum(ejDone, (j) => j.billed), earned = sum(ejDone, (j) => j.pay);
      const first = e.name.trim().split(' ')[0];
      info[eid] = {
        kind: 'Student', title: e.name.trim(),
        sub: [city === 'No city yet' ? 'No city saved' : city, e.started_date ? 'with us since ' + longDate(e.started_date) : null, e.logs_by_hand ? 'logs work by hand' : 'logs work in the app'].filter(Boolean).join(' · '),
        stats: [['Jobs done', String(ejDone.length)], ['Worked', hours(sum(ejDone, (j) => j.hours))], ['Earned', money(earned)], ['Still to pay', money(owed), true]],
        listTitle: 'Latest jobs',
        list: ejDone.slice(0, 5).map((j) => [`${shortDate(j.date)} · ${cleanName(j.homeowner?.name) || '—'}`, hours(j.hours)]),
        rows: [['Billed to homeowners', money(billed)], ['Kept by the business', money(billed - earned)], ['Phone', e.phone || '—'], ['Booked ahead', String(ej.filter((j) => j.stage === 'booked').length)]],
        chipTitle: nc ? `Their ${nc} homeowner${nc === 1 ? '' : 's'}` : 'No homeowners yet', chips: [],
        actions: `${owed > 0 ? `<button class="btn btn-primary" data-act="nav" data-screen="payments">Pay ${escapeHtml(first)} · ${money(owed)}</button>` : ''}
          ${e.logs_by_hand ? `<button class="btn btn-secondary" data-act="open-manual-job" data-emp="${e.id}">+ Log a job</button>` : ''}
          <button class="btn btn-secondary" data-act="open-student" data-id="${e.id}">Open their Students page</button>`,
      };

      const fanX = sLeft + sw + 70;
      theirClients.forEach((c, k) => {
        const kid = 'cli:' + c.id;
        branch[cid].add(kid); branch[eid].add(kid); branch[kid] = new Set([cid, eid, kid]);
        info[eid].chips.push(kid);
        const ky = sy + (k - (nc - 1) / 2) * rowH;
        const label = cleanName(c.name);
        const kw = boxW(label, 13, 24);
        nodes.push({ id: kid, kind: 'Homeowner', x: fanX + kw / 2, y: ky, w: kw, h: 30, fs: 13, label });
        seg(sLeft + sw, sy, fanX, ky, 1, eid, kid);
        right = Math.max(right, fanX + kw);

        const cj = jobs.filter((j) => j.client_id === c.id);
        const cjDone = cj.filter(done).sort((a, b) => b.date.localeCompare(a.date));
        let drive = null;
        if (base && c.lat != null && e.id === s.fuel_employee_id) {
          const mi = 2 * crow(base, { lat: Number(c.lat), lng: Number(c.lng) }) * Number(s.fuel_road_factor ?? 1.3);
          drive = `${hours(mi).replace(' hrs', ' mi')} · ${money(mi * Number(s.fuel_rate ?? 0.55))} fuel`;
        }
        info[kid] = {
          kind: 'Homeowner', title: label, sub: [c.address, c.city].filter(Boolean).join(', ') || 'No address saved',
          stats: [['Visits', String(cjDone.length)], ['Billed so far', money(sum(cjDone, (j) => j.billed))], ['Last visit', cjDone[0] ? shortDate(cjDone[0].date).replace(/^\w+ /, '') : '—', true]],
          listTitle: 'Recent visits',
          list: cjDone.slice(0, 5).map((j) => [`${shortDate(j.date)} · ${hours(j.hours)}`, money(j.billed)]),
          rows: [
            ['Best contact', c.preferred_contact || '—'], ['Phone', c.phone || '—'],
            ['First visit', cjDone.length ? longDate(cjDone[cjDone.length - 1].date) : '—'],
            ...(drive ? [['Drive there and back', drive]] : []),
            ['Work', c.notes || '—'],
          ],
          chipTitle: 'Their student', chips: [eid],
          actions: `${e.logs_by_hand ? `<button class="btn btn-primary" data-act="open-manual-job" data-emp="${e.id}">Log a job for ${escapeHtml(label.split(' ')[0])}</button>` : ''}
            <button class="btn btn-secondary" data-act="open-edit-homeowner" data-id="${c.id}">Edit their details</button>`,
        };
      });
      right = Math.max(right, sLeft + sw);
    });
    colX = right + 90;
  });

  const maxY = nodes.length ? Math.max(...nodes.map((n) => n.y + n.h / 2)) + 30 : 100;
  return { nodes, edges, info, branch, bounds: { minX: -40, maxX: Math.max(200, colX - 50), minY: -50, maxY },
    counts: { cities: cities.filter((c) => c !== 'No city yet').length, students: students.length, homeowners: nodes.filter((n) => n.kind === 'Homeowner').length } };
}

// ---- render -----------------------------------------------------------------------
export function renderConnections(state) {
  model = buildModel(state);
  // New boxes since the last visit get a spring-in (first visit: none).
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch { seen = null; }
  const seenSet = seen ? new Set(seen) : null;
  const isNew = (id) => seenSet && !seenSet.has(id);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(model.nodes.map((n) => n.id))); } catch {}

  const edges = model.edges.map((e) => `<line data-a="${e.a}" data-b="${e.b}" class="cn-edge${isNew(e.b) ? ' cn-newline' : ''}" x1="${e.x1}" y1="${e.y1}" x2="${e.x2}" y2="${e.y2}" stroke="${G}" stroke-width="${e.lvl ? 1.4 : 2.25}" stroke-opacity="${e.lvl ? 0.5 : 0.75}" stroke-linecap="round"/>`).join('');
  const nodes = model.nodes.map((n, i) => `
    <g class="cn-node${isNew(n.id) ? ' cn-pop' : ''}" data-id="${escapeHtml(n.id)}" transform="translate(${n.x.toFixed(1)},${n.y.toFixed(1)})" tabindex="0" role="button" aria-label="${escapeHtml(n.kind + ': ' + n.label)}. Open fact file">
      <g class="cn-float" style="animation-delay:-${((i * 0.7) % 7).toFixed(1)}s"><g class="cn-body">
        <rect class="cn-box" x="${-n.w / 2}" y="${-n.h / 2}" width="${n.w}" height="${n.h}" rx="4" fill="#fff" stroke="${n.ghost ? '#6f8f7c' : G}" stroke-width="${n.kind === 'City' ? 2.5 : n.kind === 'Student' ? 1.75 : 1}"${n.ghost ? ' stroke-dasharray="6 4"' : ''}/>
        <text y="${(n.fs * 0.36).toFixed(1)}" text-anchor="middle" font-size="${n.fs}" font-weight="${n.kind === 'Homeowner' ? 600 : 800}" fill="${G}">${escapeHtml(n.label)}</text>
      </g></g>
    </g>`).join('');
  const legendBox = (bw) => `<span style="width:24px;height:16px;border:${bw}px solid ${G};background:#fff;box-sizing:border-box;display:inline-block"></span>`;
  const c = model.counts;
  return `
    <div class="cn-wrap">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:12px">
        <div>
          <h1 style="font-size:32px;margin:0 0 2px;color:${G}">Connections</h1>
          <p style="margin:0;font-size:13px;color:${MUTED}">${c.cities} cit${c.cities === 1 ? 'y' : 'ies'} · ${c.students} students · ${c.homeowners} homeowners</p>
        </div>
        <div style="display:flex;gap:16px;align-items:center;font-size:12px;color:${G}">
          <span style="display:inline-flex;gap:6px;align-items:center">${legendBox(2.5)}City</span>
          <span style="display:inline-flex;gap:6px;align-items:center">${legendBox(1.75)}Student</span>
          <span style="display:inline-flex;gap:6px;align-items:center">${legendBox(1)}Homeowner</span>
        </div>
      </div>
      <div id="cn-stage" class="cn-stage">
        <svg id="cn-svg" width="100%" height="100%" role="img" aria-label="Cities, students and homeowners">
          <defs><pattern id="cnDots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="rgba(27,74,49,0.12)"/></pattern></defs>
          <rect width="100%" height="100%" fill="url(#cnDots)"/>
          <g id="cn-view">${edges}${nodes}</g>
        </svg>
        <div id="cn-card-layer"></div>
        <span class="cn-hint">Click any name for its fact file · drag to move · scroll to zoom this panel only</span>
        <div class="cn-controls">
          <button class="cn-ctl" data-cn="out" aria-label="Zoom out">−</button>
          <button class="cn-ctl cn-pct" data-cn="reset" aria-label="Reset view" id="cn-pct">100%</button>
          <button class="cn-ctl" data-cn="in" aria-label="Zoom in">+</button>
        </div>
      </div>
    </div>`;
}

// ---- fact file card ------------------------------------------------------------------
function cardHtml(id) {
  const I = model.info[id];
  const stat = ([label, value, hl]) => `<div style="border:1.5px solid ${G};padding:10px 12px;display:flex;flex-direction:column;gap:2px;${hl ? 'background:#e6efe8' : ''}"><span style="font:800 22px var(--font-heading);color:${G}">${escapeHtml(value)}</span><span style="font-size:12px;color:${MUTED}">${escapeHtml(label)}</span></div>`;
  const row = ([l, v]) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(27,74,49,0.15);font-size:13px"><span style="color:${MUTED}">${escapeHtml(l)}</span><span style="font-weight:700;text-align:right">${escapeHtml(v)}</span></div>`;
  const label = (t) => `<span style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${MUTED};font-weight:700">${t}</span>`;
  const chips = I.chips.map((cid) => `<button class="cn-chip" data-cn-open="${escapeHtml(cid)}">${escapeHtml(model.info[cid].title)}</button>`).join('');
  return `
    <div class="cn-cardin">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
          ${label(I.kind + ' · fact file')}
          <h2 style="margin:0;font-size:30px;line-height:1.05;color:${G}">${escapeHtml(I.title)}</h2>
          <span style="font-size:13px;color:${MUTED}">${escapeHtml(I.sub || '')}</span>
        </div>
        <button class="cn-ctl" data-cn="close" aria-label="Close fact file" style="flex:none">✕</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(${I.stats.length > 3 ? 4 : 3},minmax(0,1fr));gap:10px">${I.stats.map(stat).join('')}</div>
      <div style="display:grid;grid-template-columns:${I.list.length || I.listTitle ? 'minmax(0,1.1fr) minmax(0,1fr)' : '1fr'};gap:20px">
        ${I.listTitle ? `<div style="display:flex;flex-direction:column">${label(I.listTitle)}${I.list.length ? I.list.map(row).join('') : `<p style="font-size:13px;color:${MUTED};margin:8px 0">Nothing done yet.</p>`}</div>` : ''}
        <div style="display:flex;flex-direction:column">${label('Details')}${I.rows.map(row).join('')}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">${label(escapeHtml(I.chipTitle))}<div style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div></div>
      ${I.actions && I.actions.trim() ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${I.actions}</div>` : ''}
    </div>`;
}

// ---- interaction ------------------------------------------------------------------------
export function mountConnections(root) {
  const stage = root.querySelector('#cn-stage');
  if (!stage || !model) return;
  const svg = stage.querySelector('#cn-svg');
  const g = stage.querySelector('#cn-view');
  const layer = stage.querySelector('#cn-card-layer');
  const pct = stage.querySelector('#cn-pct');
  const W = () => stage.clientWidth, H = () => stage.clientHeight;
  const byId = Object.fromEntries(model.nodes.map((n) => [n.id, n]));

  const fit = () => {
    const b = model.bounds;
    const k = Math.min(2.5, Math.min((W() - 40) / (b.maxX - b.minX), (H() - 90) / (b.maxY - b.minY)));
    return { k, tx: W() / 2 - ((b.minX + b.maxX) / 2) * k, ty: 30 - b.minY * k };
  };
  const apply = () => {
    g.setAttribute('transform', `translate(${view.tx.toFixed(1)},${view.ty.toFixed(1)}) scale(${view.k.toFixed(3)})`);
    pct.textContent = Math.round(view.k * 100) + '%';
  };
  if (!view) view = fit();
  apply();

  const animateTo = (target, ms, done) => {
    cancelAnimationFrame(raf);
    if (reduceMotion() || ms === 0) { view = { ...target }; apply(); if (done) done(); return; }
    const from = { ...view }, t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms), e = ease(t);
      view = { k: from.k + (target.k - from.k) * e, tx: from.tx + (target.tx - from.tx) * e, ty: from.ty + (target.ty - from.ty) * e };
      apply();
      if (t < 1) raf = requestAnimationFrame(step); else if (done) done();
    };
    raf = requestAnimationFrame(step);
  };
  const zoomAt = (nk, px, py, ms = 0) => {
    nk = Math.max(0.3, Math.min(2.5, nk));
    const target = { k: nk, tx: px - ((px - view.tx) * nk) / view.k, ty: py - ((py - view.ty) * nk) / view.k };
    if (ms) animateTo(target, ms); else { view = target; apply(); }
  };

  const dim = (id) => {
    const keep = id ? model.branch[id] : null;
    g.querySelectorAll('.cn-node').forEach((el) => el.classList.toggle('cn-dim', !!keep && !keep.has(el.dataset.id)));
    g.querySelectorAll('.cn-edge').forEach((el) => el.classList.toggle('cn-dim', !!keep && !(keep.has(el.dataset.a) && keep.has(el.dataset.b))));
  };
  const boxRect = (n) => ({ l: view.tx + (n.x - n.w / 2) * view.k, t: view.ty + (n.y - n.h / 2) * view.k, w: n.w * view.k, h: n.h * view.k });
  const endW = () => Math.min(620, W() - 32);
  const endRect = (card) => {
    const w = endW();
    const inner = card.querySelector('.cn-cardin');
    const h = Math.min(H() - 32, inner.offsetHeight + 5);
    return { l: (W() - w) / 2, t: Math.max(16, (H() - h) / 2 - 20), w, h };
  };
  const place = (el, r) => Object.assign(el.style, { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px' });

  const showCard = (id, instant) => {
    const n = byId[id]; if (!n) return;
    openId = id;
    dim(id);
    layer.innerHTML = `<div class="cn-scrim" data-cn="close"></div><section class="cn-card" role="dialog" aria-label="${escapeHtml(model.info[id].title)} fact file">${cardHtml(id)}</section>`;
    const card = layer.querySelector('.cn-card');
    // The contents keep the final width throughout, so text doesn't reflow
    // while the box grows; the card just reveals more of it.
    card.querySelector('.cn-cardin').style.width = endW() + 'px';
    const target = endRect(card);
    if (instant || reduceMotion()) { place(card, target); card.classList.add('is-open'); return; }
    place(card, boxRect(n));
    card.getBoundingClientRect(); // start the transition from the box
    requestAnimationFrame(() => { place(card, target); card.classList.add('is-open'); });
    card.querySelector('[data-cn="close"]')?.focus({ preventScroll: true });
  };
  const closeCard = (then) => {
    const card = layer.querySelector('.cn-card');
    const n = byId[openId];
    const finish = () => {
      layer.innerHTML = ''; openId = null; dim(null);
      if (then) then();
      else if (prevView) { const p = prevView; prevView = null; animateTo(p, 480); }
    };
    if (!card || !n || reduceMotion()) return finish();
    card.classList.remove('is-open');
    place(card, boxRect(n));
    setTimeout(finish, 400);
  };
  const openNode = (id) => {
    const n = byId[id]; if (!n) return;
    const go = () => {
      prevView = prevView || { ...view };
      const k = Math.max(view.k, 1.5);
      animateTo({ k, tx: W() / 2 - n.x * k, ty: H() / 2 - n.y * k }, 520, () => showCard(id));
    };
    if (openId) closeCard(go); else go();
  };

  // Re-rendered with a fact file open (e.g. after editing): show it straight away.
  if (openId && byId[openId]) showCard(openId, true); else openId = null;

  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); // the page itself never scrolls or zooms from here
    if (openId) return;
    const r = stage.getBoundingClientRect();
    zoomAt(view.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (openId || e.target.closest('.cn-node')) return;
    e.preventDefault(); // stop the browser starting a text selection
    cancelAnimationFrame(raf);
    window.getSelection?.().removeAllRanges();
    document.body.classList.add('cn-dragging');
    drag = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    svg.setPointerCapture(e.pointerId);
    stage.classList.add('is-dragging');
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    view = { ...view, tx: drag.tx + (e.clientX - drag.x), ty: drag.ty + (e.clientY - drag.y) };
    apply();
  });
  const endDrag = () => { drag = null; stage.classList.remove('is-dragging'); document.body.classList.remove('cn-dragging'); };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  stage.addEventListener('click', (e) => {
    const node = e.target.closest('.cn-node');
    if (node && !openId) return openNode(node.dataset.id);
    const chip = e.target.closest('[data-cn-open]');
    if (chip) return openNode(chip.dataset.cnOpen);
    const ctl = e.target.closest('[data-cn]');
    if (!ctl) return;
    const a = ctl.dataset.cn;
    if (a === 'close') closeCard();
    else if (a === 'in') zoomAt(view.k * 1.25, W() / 2, H() / 2, 260);
    else if (a === 'out') zoomAt(view.k / 1.25, W() / 2, H() / 2, 260);
    else if (a === 'reset') { if (openId) closeCard(() => { prevView = null; animateTo(fit(), 420); }); else animateTo(fit(), 420); }
  });
  stage.addEventListener('keydown', (e) => {
    const node = e.target.closest && e.target.closest('.cn-node');
    if (node && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openNode(node.dataset.id); }
  });
  if (!keyBound) {
    keyBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !openId) return;
      const live = document.getElementById('cn-stage');
      if (live && !document.querySelector('.sd-modal-backdrop')) live.querySelector('[data-cn="close"]')?.click();
    });
  }
}
