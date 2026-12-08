// Elevation profile: single-series area chart with a snapping crosshair,
// tooltip, keyboard stepping and a table view. Hovering reports the matching
// position along the trail so the map can show it.

import { h, svg } from './dom.js';
import * as fmt from '../../shared/format.js';
import { M_PER_MILE, FT_PER_M } from '../../shared/geo.js';

const W = 400;
const H = 140;
const M = { top: 12, right: 8, bottom: 20, left: 38 };

function niceStep(range, target) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
}

// profile: [[distanceMeters, elevationMeters], ...]
export function renderProfile(profile, { units = 'imperial', onHover = () => {}, label = 'Elevation profile' } = {}) {
  const toX = (m) => (units === 'metric' ? m / 1000 : m / M_PER_MILE);
  const toY = (m) => (units === 'metric' ? m : m * FT_PER_M);
  const xs = profile.map((p) => toX(p[0]));
  const ys = profile.map((p) => toY(p[1]));
  const xMax = xs[xs.length - 1] || 1;
  let yMin = Math.min(...ys);
  let yMax = Math.max(...ys);
  const yStep = niceStep(Math.max(yMax - yMin, units === 'metric' ? 50 : 150), 3);
  yMin = Math.floor(yMin / yStep) * yStep;
  yMax = Math.ceil(yMax / yStep) * yStep;
  if (yMax === yMin) yMax += yStep;

  const iw = W - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const sx = (v) => M.left + (v / xMax) * iw;
  const sy = (v) => M.top + ih - ((v - yMin) / (yMax - yMin)) * ih;

  const linePts = xs.map((x, i) => `${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`);
  const linePath = `M${linePts.join('L')}`;
  const areaPath = `${linePath}L${sx(xMax).toFixed(1)},${sy(yMin)}L${sx(0)},${sy(yMin)}Z`;

  const grid = svg('g', { class: 'grid' });
  const axis = svg('g', { class: 'axis' });
  for (let v = yMin; v <= yMax + 1e-6; v += yStep) {
    grid.append(svg('line', { x1: M.left, x2: W - M.right, y1: sy(v), y2: sy(v) }));
    // One format per axis: compact thousands for feet (8K, 10.5K), plain for meters.
    const lbl = units === 'metric' ? Math.round(v).toLocaleString('en-US') : `${Number((v / 1000).toFixed(1))}K`;
    axis.append(svg('text', { x: M.left - 6, y: sy(v) + 3, 'text-anchor': 'end' }, lbl));
  }
  const xStep = niceStep(xMax, 5);
  for (let v = 0; v <= xMax + 1e-6; v += xStep) {
    const lbl = `${Number(v.toFixed(2))}${v === 0 ? ` ${fmt.distanceUnit(units)}` : ''}`;
    axis.append(svg('text', { x: sx(v), y: H - 5, 'text-anchor': v === 0 ? 'start' : 'middle' }, lbl));
  }

  // Summit marker (selective direct label: the one value worth calling out).
  const peakIdx = ys.indexOf(Math.max(...ys));
  const summit = svg('g', {},
    svg('circle', { class: 'marker-summit', cx: sx(xs[peakIdx]), cy: sy(ys[peakIdx]), r: 3 }),
    svg('text', {
      class: 'marker-summit-label',
      x: Math.min(Math.max(sx(xs[peakIdx]), M.left + 30), W - M.right - 30),
      y: Math.max(sy(ys[peakIdx]) - 6, 9),
      'text-anchor': 'middle',
    }, fmt.elevation(profile[peakIdx][1], units)),
  );

  const hair = svg('line', { class: 'hair', y1: M.top, y2: M.top + ih, visibility: 'hidden' });
  const dot = svg('circle', { class: 'dot', r: 4.5, visibility: 'hidden' });
  const hit = svg('rect', { class: 'hit', x: M.left, y: 0, width: iw, height: H });

  const chart = svg('svg', {
    viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': label,
  }, grid, svg('path', { class: 'area', d: areaPath }), svg('path', { class: 'line', d: linePath, 'vector-effect': 'non-scaling-stroke' }), axis, summit, hair, dot, hit);

  const tip = h('div', { class: 'chart-tip', hidden: true });
  const wrap = h('div', { class: 'profile', tabindex: '0', 'aria-label': `${label}. Use left and right arrow keys to step along the trail.` }, chart, tip);

  let current = -1;
  const show = (i) => {
    current = Math.max(0, Math.min(profile.length - 1, i));
    const x = sx(xs[current]);
    const y = sy(ys[current]);
    hair.setAttribute('x1', x);
    hair.setAttribute('x2', x);
    hair.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    dot.setAttribute('visibility', 'visible');
    // Position tooltip in CSS pixels (the SVG is stretched horizontally).
    const rect = chart.getBoundingClientRect();
    const scaleX = rect.width / W || 1;
    const scaleY = rect.height / H || 1;
    tip.hidden = false;
    tip.replaceChildren(
      h('strong', {}, fmt.elevation(profile[current][1], units)),
      h('span', {}, `at ${fmt.distance(profile[current][0], units, 1)}`),
    );
    const left = Math.min(Math.max(x * scaleX, 60), rect.width - 60);
    tip.style.left = `${left}px`;
    tip.style.top = `${y * scaleY}px`;
    onHover(profile[current][0]);
  };
  const hide = () => {
    current = -1;
    hair.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    tip.hidden = true;
    onHover(null);
  };
  const nearestIndex = (clientX) => {
    const rect = chart.getBoundingClientRect();
    const vx = ((clientX - rect.left) / rect.width) * W;
    const target = ((vx - M.left) / iw) * xMax;
    let lo = 0;
    let hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < target) lo = mid;
      else hi = mid;
    }
    return Math.abs(xs[lo] - target) <= Math.abs(xs[hi] - target) ? lo : hi;
  };
  hit.addEventListener('pointermove', (e) => show(nearestIndex(e.clientX)));
  hit.addEventListener('pointerleave', hide);
  wrap.addEventListener('blur', hide);
  wrap.addEventListener('keydown', (e) => {
    const step = Math.max(1, Math.round(profile.length / 40));
    if (e.key === 'ArrowRight') { show(current < 0 ? 0 : current + step); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { show(current < 0 ? profile.length - 1 : current - step); e.preventDefault(); }
    else if (e.key === 'Home') { show(0); e.preventDefault(); }
    else if (e.key === 'End') { show(profile.length - 1); e.preventDefault(); }
    else if (e.key === 'Escape') hide();
  });

  // Table view — every ~1/20th of the route.
  const every = Math.max(1, Math.round(profile.length / 20));
  const rows = profile.filter((_, i) => i % every === 0 || i === profile.length - 1);
  const table = h('details', { class: 'table-view' },
    h('summary', {}, 'Show as table'),
    h('div', { class: 'wrap' },
      h('table', { class: 'chart-table' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, `Distance (${fmt.distanceUnit(units)})`), h('th', { scope: 'col' }, `Elevation (${fmt.elevationUnit(units)})`))),
        h('tbody', {}, rows.map((p) => h('tr', {},
          h('td', {}, fmt.distanceValue(p[0], units).toFixed(2)),
          h('td', {}, Math.round(toY(p[1])).toLocaleString('en-US')),
        ))),
      ),
    ),
  );

  return h('div', {}, wrap, table);
}
