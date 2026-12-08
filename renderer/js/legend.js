// Map key: a collapsible panel in the bottom-right corner explaining every
// line, marker and shading on the map. Swatches are built from the same
// tables and CSS classes the map uses, so the key can't drift from the map.

import { state, saveSettings } from './state.js';
import { h, svg, $ } from './dom.js';
import { DIFFICULTY, CAMP_TYPES, CORRIDOR_STYLES, WAYPOINT_ICONS } from '../../shared/trail-logic.js';
import { TILE_SOURCES } from '../../shared/tile-sources.js';
import { MVUM_LEGEND } from '../../shared/mvum-legend.js';
import { campGlyph, pinHtml, overlayOn } from './map.js';

const SW = 34; // swatch box width (px)

// A short line sample drawn the way the map draws trails: white casing under
// a colored line.
// Main route with a thinner, lighter branch, as spurs appear on the map.
function spurSwatch(color) {
  return svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    svg('path', { d: `M3 10H${SW - 3}`, stroke: '#fff', 'stroke-width': 7, 'stroke-linecap': 'round' }),
    svg('path', { d: `M3 10H${SW - 3}`, stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.35 }),
    svg('path', { d: `M14 10L24 3`, stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.9 }));
}

function lineSwatch(color, { width = 3, dash = null, opacity = 1, casing = true, casingColor = '#fff' } = {}) {
  return svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    casing ? svg('path', { d: `M3 7H${SW - 3}`, stroke: casingColor, 'stroke-width': width + 3, 'stroke-linecap': 'round', opacity: Math.min(1, opacity + 0.1) }) : null,
    svg('path', { d: `M3 7H${SW - 3}`, stroke: color, 'stroke-width': width, 'stroke-linecap': dash ? 'butt' : 'round', 'stroke-dasharray': dash, opacity }),
  );
}

// Static, trusted markup produced by map.js helpers (no user data).
function htmlSwatch(html, cls = '') {
  const el = h('span', { class: `key-mark ${cls}`, 'aria-hidden': 'true' });
  el.innerHTML = html;
  return el;
}

function row(swatch, label, note) {
  return h('li', { class: 'key-row' },
    h('span', { class: 'key-swatch' }, swatch),
    h('span', { class: 'key-label' }, label, note ? h('span', { class: 'key-note' }, note) : null));
}

function section(title, rows, { note, id } = {}) {
  return h('section', { class: 'key-section', 'aria-labelledby': id },
    h('h4', { id }, title),
    note ? h('p', { class: 'key-hint' }, note) : null,
    h('ul', { class: 'key-list' }, rows));
}

function trailsSection() {
  const rows = Object.values(DIFFICULTY).map((d) =>
    row(lineSwatch(d.color, { width: 4, dash: d.dash ?? null }), d.label, d.dash ? 'dashed line' : null));
  // Map styles for these states, shown on an Easy (green) trail.
  const sample = DIFFICULTY[1].color;
  rows.push(
    row(spurSwatch(sample), 'Side road / spur', 'thin branch off the main route'),
    row(lineSwatch(sample, { width: 3, opacity: 0.25 }), 'Doesn’t match filters', 'faded out'),
    row(lineSwatch(sample, { width: 4, casingColor: '#ffe066' }), 'Hovered trail', 'yellow outline'),
  );
  return section('Trails', rows, { id: 'key-trails', note: 'Colored by difficulty. Featured routes are drawn slightly wider and show at every zoom.' });
}

// Yellow dots over a sample road, as corridors appear on the map (wider swatch
// so several dots show).
function corridorSwatch(style) {
  const w = 46;
  const d = `M4 7H${w - 4}`;
  return svg('svg', { class: 'key-line', viewBox: `0 0 ${w} 14`, width: w, height: 14, 'aria-hidden': 'true' },
    svg('path', { d, stroke: '#fff', 'stroke-width': 7, 'stroke-linecap': 'round', opacity: 0.85 }),
    svg('path', { d, stroke: DIFFICULTY[1].color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
    svg('path', { d, stroke: style.casing, 'stroke-width': style.casingWeight, 'stroke-linecap': 'round', 'stroke-dasharray': style.dash, opacity: style.casingOpacity }),
    svg('path', { d, stroke: style.color, 'stroke-width': style.weight, 'stroke-linecap': 'round', 'stroke-dasharray': style.dash, opacity: style.opacity }));
}

function corridorsSection() {
  const rows = Object.values(CORRIDOR_STYLES).map((s) => row(corridorSwatch(s), s.label, s.blurb));
  const sec = section('Dispersed camping along roads', rows, {
    id: 'key-corridors',
    note: 'Yellow dots along a road mean you can pull off and camp roadside — no campground needed. Shown from zoom 9. Use existing pull-outs, stay 100+ ft from water, and obey posted closures and stay limits (usually 14 days).',
  });
  sec.classList.add('wide-swatch');
  return sec;
}

function selectedSection() {
  const selected = svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    svg('path', { d: `M3 7H${SW - 3}`, stroke: '#fff', 'stroke-width': 10, 'stroke-linecap': 'round' }),
    svg('path', { d: `M3 7H${SW - 3}`, stroke: '#0a64d8', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.35 }),
    svg('path', { d: `M3 7H${SW - 3}`, stroke: DIFFICULTY[1].color, 'stroke-width': 4, 'stroke-linecap': 'round' }));
  return section('Selected trail', [
    row(selected, 'Selected trail', 'wide white-and-blue halo'),
    row(htmlSwatch('<div class="trail-end start"></div>'), 'Start of route'),
    row(htmlSwatch('<div class="trail-end end"></div>'), 'End of route'),
    row(htmlSwatch('<div class="profile-cursor"></div>'), 'Point on elevation profile', 'while hovering the chart'),
  ], { id: 'key-selected' });
}

function campsSection() {
  const rows = Object.entries(CAMP_TYPES).map(([key, t]) =>
    row(htmlSwatch(`<div class="camp-marker" style="background:${t.color}">${campGlyph(key)}</div>`), t.label, t.blurb));
  rows.push(
    row(htmlSwatch(`<div class="camp-marker selected-camp" style="background:${CAMP_TYPES.dispersed.color}">${campGlyph('dispersed')}</div>`), 'Selected camp site', 'blue ring'),
  );
  // Cluster color rule mirrors renderCamps() in map.js.
  const cluster = (type, n) => htmlSwatch(`<div class="camp-cluster" style="width:24px;height:24px;background:${CAMP_TYPES[type].color}">${n}</div>`);
  rows.push(
    row(cluster('dispersed', 12), 'Group: mostly dispersed'),
    row(cluster('developed', 4), 'Group: all campgrounds'),
    row(cluster('backcountry', 30), 'Group: mixed / backcountry'),
  );
  return section('Camp sites', rows, { id: 'key-camps', note: 'When zoomed out, nearby sites merge into a numbered circle. Click one to zoom in.' });
}

function waypointsSection() {
  const rows = Object.values(WAYPOINT_ICONS).map(({ glyph, label }) =>
    row(htmlSwatch(pinHtml('#e8590c', glyph), 'key-pin'), label));
  const sec = section('Your waypoints', rows, { id: 'key-waypoints', note: 'Pin color is whatever you choose when saving. Drag a pin to move it.' });
  sec.querySelector('.key-list').classList.add('two-col');
  return sec;
}

function otherSection() {
  const track = svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    svg('path', { d: `M3 7H${SW - 3}`, stroke: '#fff', 'stroke-width': 7, 'stroke-linecap': 'round', opacity: 0.8 }),
    svg('path', { d: `M3 7H${SW - 3}`, stroke: '#7048e8', 'stroke-width': 4, 'stroke-linecap': 'round' }));
  const measure = svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    svg('path', { d: `M5 7H${SW - 5}`, stroke: '#fff', 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.9 }),
    svg('path', { d: `M5 7H${SW - 5}`, stroke: '#e8590c', 'stroke-width': 3, 'stroke-dasharray': '6 5' }),
    svg('circle', { cx: 5, cy: 7, r: 4, fill: '#fff', stroke: '#e8590c', 'stroke-width': 2 }),
    svg('circle', { cx: SW - 5, cy: 7, r: 4, fill: '#fff', stroke: '#e8590c', 'stroke-width': 2 }));
  return section('Other', [
    row(track, 'Imported GPX track', 'shown in the color assigned on import'),
    row(measure, 'Measurement'),
    row(htmlSwatch('<div class="location-dot"></div>'), 'Your location'),
  ], { id: 'key-other' });
}

function publicLandsSection() {
  const src = TILE_SOURCES.publicLands;
  if (!overlayOn('publicLands')) return offSection('Public land', 'Turn on “Public land ownership” in Map layers to see who manages the land.');
  const rows = src.legend.map(([color, label]) =>
    row(h('span', { class: 'key-fill', style: color ? { background: tint(color, src.opacity ?? 1) } : {} }), label));
  return section('Public land', rows, { id: 'key-lands', note: 'Dispersed camping is generally allowed on Forest Service and BLM land unless posted otherwise.' });
}

function mvumSection() {
  if (!overlayOn('mvum')) return offSection('Motor vehicle use (USFS)', 'Turn on “USFS Motor Vehicle Use” in Map layers to see which vehicles each forest road allows (zoom 10+).');
  const trailAllVehicles = svg('svg', { class: 'key-line', viewBox: `0 0 ${SW} 14`, width: SW, height: 14, 'aria-hidden': 'true' },
    svg('path', { d: `M3 7H${SW - 3}`, stroke: '#808080', 'stroke-width': 4, 'stroke-dasharray': '4 1.5' }));
  const rows = MVUM_LEGEND.map(({ label, image }) => row(h('img', { class: 'key-img', src: image, alt: '', width: 20, height: 20 }), label));
  rows.splice(2, 0, row(trailAllVehicles, 'Trail, all vehicles'));
  return section('Motor vehicle use (USFS)', rows, { id: 'key-mvum', note: 'Official Forest Service designations. Routes not shown are closed to motor vehicles.' });
}

// The overlay is drawn semi-transparent; show each fill as it looks over a
// light base map (the color blended with white at the layer's opacity).
function tint(hex, opacity) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c * opacity + 255 * (1 - opacity));
  return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

function offSection(title, hint) {
  return h('section', { class: 'key-section off' }, h('h4', {}, title), h('p', { class: 'key-hint' }, hint));
}

// ---------------------------------------------------------------------------

export function renderLegend() {
  const body = $('#legend-body');
  if (!body) return;
  const scroll = body.scrollTop;
  body.replaceChildren(
    trailsSection(),
    corridorsSection(),
    selectedSection(),
    campsSection(),
    waypointsSection(),
    publicLandsSection(),
    mvumSection(),
    otherSection(),
  );
  body.scrollTop = scroll;
}

export function setLegendOpen(open, { persist = true } = {}) {
  const panel = $('#legend');
  const btn = $('#legend-toggle');
  panel.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  document.querySelector('.map-wrap').classList.toggle('legend-open', open);
  if (open) renderLegend();
  if (persist) saveSettings({ legendOpen: open });
}

export function toggleLegend() {
  setLegendOpen($('#legend').hidden);
}

export function initLegend() {
  $('#legend-toggle').addEventListener('click', toggleLegend);
  $('#legend-close').addEventListener('click', () => {
    setLegendOpen(false);
    $('#legend-toggle').focus();
  });
  $('#legend').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setLegendOpen(false);
      $('#legend-toggle').focus();
    }
  });
  // Overlay sections depend on which layers are on.
  document.addEventListener('overlays-changed', () => { if (!$('#legend').hidden) renderLegend(); });
  setLegendOpen(Boolean(state.user.settings.legendOpen), { persist: false });
}
