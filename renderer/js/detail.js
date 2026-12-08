// Detail card shown over the map for the selected trail, camp, waypoint or track.

import { state, subscribe, units, coordFormat, isFavorite } from './state.js';
import { h, $, icon, copyText } from './dom.js';
import { DIFFICULTY, VEHICLES, CAMP_TYPES, WAYPOINT_ICONS, offersDispersed, regionLabel, campDisplayName, estimateDriveTime, waypointGlyph } from '../../shared/trail-logic.js';
import { haversine, pointAlong, cumulativeDistances, lineLength, elevationStats, nearestOnLine } from '../../shared/geo.js';
import * as fmt from '../../shared/format.js';
import { renderProfile } from './profile-chart.js';
import { showProfilePoint } from './map.js';

const actions = {
  close: () => {},
  toggleFavorite: () => {},
  selectTrail: () => {},
  selectCamp: () => {},
  fitTrail: () => {},
  exportTrail: () => {},
  editWaypoint: () => {},
  deleteWaypoint: () => {},
  newWaypointAt: () => {},
  fly: () => {},
  fitTrack: () => {},
  exportTrack: () => {},
  deleteTrack: () => {},
};

export function onDetailAction(name, fn) {
  actions[name] = fn;
}

export function initDetail() {
  subscribe((changed) => {
    if (changed.has('selection') || changed.has('user')) render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#detail').hidden && !document.querySelector('dialog[open]')) actions.close();
  });
}

function stat(label, value, unit) {
  return h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value, unit ? h('small', {}, unit) : null));
}

// Splits "12.3 mi" into ["12.3", "mi"] for the stat tiles.
function split(text) {
  const i = text.lastIndexOf(' ');
  return i > 0 ? [text.slice(0, i), text.slice(i + 1)] : [text, ''];
}

function head(title, sub, tags, buttons) {
  return h('div', { class: 'detail-head' },
    h('div', {},
      h('h2', {}, title),
      sub ? h('div', { class: 'sub' }, sub) : null,
      tags?.length ? h('div', { class: 'tags' }, tags) : null),
    h('div', { class: 'head-actions' }, buttons,
      h('button', { type: 'button', class: 'fav-btn', title: 'Close (Esc)', 'aria-label': 'Close details', onclick: () => actions.close() }, icon('close'))),
  );
}

function favBtn(kind, id) {
  const on = isFavorite(kind, id);
  return h('button', {
    type: 'button', class: 'fav-btn', 'aria-pressed': String(on),
    title: on ? 'Remove from favorites' : 'Add to favorites',
    'aria-label': on ? 'Remove from favorites' : 'Add to favorites',
    onclick: () => actions.toggleFavorite(kind, id),
  }, icon(on ? 'star' : 'starOutline'));
}

let lastKey = null;

function render() {
  const panel = $('#detail');
  const host = $('#detail-content');
  const sel = state.selection;
  let content = null;
  if (sel?.kind === 'trail') content = trailCard(state.trailById.get(sel.id));
  else if (sel?.kind === 'camp') content = campCard(state.campById.get(sel.id));
  else if (sel?.kind === 'waypoint') content = waypointCard(state.user.waypoints.find((w) => w.id === sel.id));
  else if (sel?.kind === 'track') content = trackCard(state.user.tracks.find((t) => t.id === sel.id));
  if (!content) {
    panel.hidden = true;
    host.replaceChildren();
    lastKey = null;
    showProfilePoint(null);
    return;
  }
  const key = `${sel.kind}:${sel.id}`;
  const scroll = key === lastKey ? host.scrollTop : 0;
  host.replaceChildren(content);
  host.scrollTop = scroll;
  lastKey = key;
  panel.hidden = false;
}

// ---------------------------------------------------------------------------

function trailCard(t) {
  if (!t) return null;
  const u = units();
  const d = DIFFICULTY[t.difficulty];
  const e = t.elevation;
  const myVehicle = state.user.settings.vehicle;
  const [lenV, lenU] = split(fmt.distance(t.length, u));
  const [gainV, gainU] = split(fmt.elevation(e.gain, u));
  const [maxV, maxU] = split(fmt.elevation(e.max, u));

  // Profile hover → marker on the map.
  const cum = cumulativeDistances(t.path);
  const totalPath = cum[cum.length - 1];
  const scale = totalPath / (t.profile[t.profile.length - 1][0] || 1);
  const chart = renderProfile(t.profile, {
    units: u,
    label: `Elevation profile of ${t.name}, from ${fmt.elevation(e.start, u)} to ${fmt.elevation(e.end, u)}, high point ${fmt.elevation(e.max, u)}`,
    onHover: (dist) => showProfilePoint(dist == null ? null : pointAlong(t.path, dist * scale)),
  });

  const camps = state.camps
    .filter((c) => c.nearTrail?.id === t.id)
    .sort((a, b) => (a.type === 'dispersed' ? 0 : 1) - (b.type === 'dispersed' ? 0 : 1) || a.nearTrail.distance - b.nearTrail.distance)
    .slice(0, 8);

  const notices = [];
  if (t.difficulty >= 3) notices.push(`${d.label}: ${d.blurb}`);
  if (t.oneWay) notices.push('Part of this route is one-way. Check signage before you go.');
  if (t.seasonalClosure) notices.push('Seasonal closure — typically gated in winter and spring.');
  if (e.max > 3500) notices.push('Above 11,500 ft: expect late-season snow, thin air and afternoon lightning. Be off high ground by early afternoon.');

  const startDir = e.start > e.end ? 'descends' : 'climbs';

  return h('div', {},
    head(t.name,
      [regionLabel(t.region), t.ref].filter(Boolean).join(' · '),
      [
        h('span', { class: 'tag diff', style: { background: d.color } }, d.label),
        t.curated ? h('span', { class: 'tag featured' }, 'Featured') : null,
        offersDispersed(t) ? h('span', { class: 'tag camp' }, 'Dispersed camping') : null,
        t.season ? h('span', { class: 'tag' }, t.season) : null,
      ],
      favBtn('trails', t.id)),
    h('div', { class: 'detail-body' },
      h('div', { class: 'stats' },
        stat('Distance', lenV, lenU),
        stat('Elev. gain', gainV, gainU),
        stat('High point', maxV, maxU),
        stat('Max grade', `${Math.round(e.maxGrade)}`, '%'),
      ),
      h('section', {},
        h('h4', {}, h('span', {}, 'Elevation profile'), h('span', { class: 'h4-note' }, `${fmt.elevation(e.start, u)} → ${fmt.elevation(e.end, u)} · ${fmt.elevation(e.loss, u)} descent`)),
        chart),
      t.description ? h('section', {}, h('h4', {}, 'About'), h('p', {}, t.description),
        t.highlights?.length ? h('ul', { class: 'highlights' }, t.highlights.map((x) => h('li', {}, x))) : null) : null,
      !t.description ? h('section', {}, h('h4', {}, 'About'), h('p', {},
        `A ${d.label.toLowerCase()} ${fmt.distance(t.length, u)} route in the ${regionLabel(t.region)} area that ${startDir} from ${fmt.elevation(e.start, u)} to ${fmt.elevation(e.end, u)}. `,
        `Difficulty is estimated from mapped surface conditions — verify locally before you go.`)) : null,
      h('section', {},
        h('h4', {}, 'Suitable vehicles'),
        h('div', { class: 'vehicle-list' }, Object.entries(VEHICLES).map(([key, v]) => {
          const ok = t.vehicles.includes(key);
          return h('span', { class: `tag ${ok ? (key === myVehicle ? 'fits' : '') : 'no'}`, title: ok ? `${v.label}: suitable` : `${v.label}: not recommended` }, `${ok ? '✓' : '✕'} ${v.short}`);
        }))),
      notices.length ? h('div', { class: 'notice', role: 'note' }, notices.map((n, i) => [i ? h('br') : null, n])) : null,
      h('section', {},
        h('h4', {}, 'Trip facts'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Est. drive time'), h('dd', {}, `${estimateDriveTime(t.length, t.difficulty)} one way`),
          t.networkLength > t.length * 1.05 ? [h('dt', {}, 'With side roads'), h('dd', {}, fmt.distance(t.networkLength, u))] : null,
          h('dt', {}, 'Low point'), h('dd', {}, fmt.elevation(e.min, u)),
          t.surface?.length ? [h('dt', {}, 'Surface'), h('dd', {}, t.surface.join(', ').replace(/_/g, ' '))] : null,
          h('dt', {}, 'Start'), h('dd', { class: 'mono' }, fmt.coords(t.path[0], coordFormat())),
        )),
      camps.length ? h('section', {},
        h('h4', {}, h('span', {}, 'Camp sites along this route'), h('span', { class: 'h4-note' }, String(state.camps.filter((c) => c.nearTrail?.id === t.id).length))),
        h('div', { class: 'nearby' }, camps.map((c) => h('button', { type: 'button', onclick: () => actions.selectCamp(c.id, { fly: true }) },
          h('span', {}, h('span', { style: { color: CAMP_TYPES[c.type].color } }, '● '), campDisplayName(c)),
          h('span', { class: 'd' }, `${CAMP_TYPES[c.type].label} · ${fmt.distance(c.nearTrail.distance, u)} off route`))))) : null,
      h('div', { class: 'detail-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => actions.fitTrail(t.id) }, icon('zoom'), 'Zoom to trail'),
        h('button', { type: 'button', class: 'btn', onclick: () => actions.exportTrail(t.id) }, icon('download'), 'Export GPX'),
        h('button', { type: 'button', class: 'btn', onclick: () => actions.newWaypointAt(t.path[0], `${t.name} trailhead`, 'trailhead') }, 'Save trailhead'),
      ),
      h('p', { class: 'muted small' }, t.curated
        ? 'Trail notes are general guidance. Conditions change — check with the local ranger district and obey all closures.'
        : 'Route data from OpenStreetMap contributors. Confirm the road is open to your vehicle on the USFS Motor Vehicle Use Map.'),
    ),
  );
}

function yesNo(v) {
  return v === true ? 'Yes' : v === false ? 'No' : 'Unknown';
}

function campCard(c) {
  if (!c) return null;
  const u = units();
  const type = CAMP_TYPES[c.type];
  const nearTrail = c.nearTrail ? state.trailById.get(c.nearTrail.id) : null;
  const nearbyTrails = state.trails
    .filter((t) => t.id !== nearTrail?.id && haversine([c.lat, c.lon], t.center) < 25000)
    .map((t) => ({ t, d: nearestOnLine([c.lat, c.lon], t.path).distance }))
    .filter((x) => x.d < 8000)
    .sort((a, b) => (b.t.curated - a.t.curated) || a.d - b.d)
    .slice(0, 5);
  const fee = c.fee === 'no' ? 'Free' : c.fee === 'yes' ? 'Fee required' : c.fee || 'Unknown';

  return h('div', {},
    head(campDisplayName(c), [type.label, regionLabel(c.region)].join(' · '), [
      h('span', { class: 'tag', style: { background: type.color, color: '#fff' } }, type.label),
      c.official ? h('span', { class: 'tag featured' }, 'USFS designated') : null,
      c.fee === 'no' ? h('span', { class: 'tag' }, 'Free') : null,
      c.fourWd ? h('span', { class: 'tag' }, '4WD access') : null,
    ], favBtn('camps', c.id)),
    h('div', { class: 'detail-body' },
      h('div', { class: 'stats' },
        stat('Elevation', ...split(fmt.elevation(c.elevation, u))),
        stat('Fee', fee.length > 12 ? 'See info' : fee),
        stat('Water', yesNo(c.water)),
        stat('Toilets', yesNo(c.toilets)),
      ),
      h('p', {}, type.blurb),
      c.description ? h('section', {}, h('h4', {}, 'Description'), h('p', { class: 'rules' }, c.description)) : null,
      c.rules ? h('section', {}, h('h4', {}, 'Rules & restrictions'), h('p', { class: 'rules' }, c.rules)) : null,
      c.type === 'dispersed' && !c.rules ? h('div', { class: 'notice', role: 'note' },
        'Dispersed camping on national forest land is generally limited to 14 days. Use existing sites, camp 100+ ft from water, pack out all trash and check current fire restrictions.') : null,
      h('section', {},
        h('h4', {}, 'Details'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Coordinates'), h('dd', { class: 'mono' }, fmt.coords([c.lat, c.lon], coordFormat())),
          c.operator ? [h('dt', {}, 'Managed by'), h('dd', {}, c.operator)] : null,
          c.capacity ? [h('dt', {}, 'Capacity'), h('dd', {}, String(c.capacity))] : null,
          c.fire != null ? [h('dt', {}, 'Campfires'), h('dd', {}, c.fire ? 'Allowed (check restrictions)' : 'Not allowed')] : null,
          c.rv != null ? [h('dt', {}, 'RVs / trailers'), h('dd', {}, c.rv ? 'Yes' : 'No')] : null,
          fee.length > 12 ? [h('dt', {}, 'Fees'), h('dd', {}, fee)] : null,
          h('dt', {}, 'Source'), h('dd', {}, c.source === 'USFS' ? 'USDA Forest Service' : 'OpenStreetMap'),
        )),
      nearTrail || nearbyTrails.length ? h('section', {},
        h('h4', {}, 'Nearby trails'),
        h('div', { class: 'nearby' },
          nearTrail ? h('button', { type: 'button', onclick: () => actions.selectTrail(nearTrail.id, { fit: true }) },
            h('span', {}, h('span', { style: { color: DIFFICULTY[nearTrail.difficulty].color } }, '● '), nearTrail.name),
            h('span', { class: 'd' }, `${fmt.distance(c.nearTrail.distance, u)} away`)) : null,
          nearbyTrails.map(({ t, d }) => h('button', { type: 'button', onclick: () => actions.selectTrail(t.id, { fit: true }) },
            h('span', {}, h('span', { style: { color: DIFFICULTY[t.difficulty].color } }, '● '), t.name),
            h('span', { class: 'd' }, `${fmt.distance(d, u)} away`))),
        )) : null,
      h('div', { class: 'detail-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => actions.fly([c.lat, c.lon], 15) }, icon('zoom'), 'Zoom to site'),
        h('button', { type: 'button', class: 'btn', onclick: () => actions.newWaypointAt([c.lat, c.lon], campDisplayName(c), 'camp') }, 'Save as waypoint'),
        h('button', { type: 'button', class: 'btn', onclick: () => copyText(fmt.coords([c.lat, c.lon], coordFormat())) }, icon('copy'), 'Copy coordinates'),
        c.website && /^https?:\/\//.test(c.website) ? h('button', { type: 'button', class: 'btn', onclick: () => window.backroads.openExternal(c.website.replace(/^http:/, 'https:')) }, 'Website ↗') : null,
      ),
    ),
  );
}

function waypointCard(w) {
  if (!w) return null;
  const u = units();
  const nearest = state.trails
    .filter((t) => haversine([w.lat, w.lon], t.center) < 30000)
    .map((t) => ({ t, d: nearestOnLine([w.lat, w.lon], t.path).distance }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
  return h('div', {},
    head(w.name, `Waypoint · saved ${fmt.relativeDate(w.createdAt)}`, [h('span', { class: 'tag', style: { background: w.color, color: '#fff' } }, `${waypointGlyph(w.icon)} ${WAYPOINT_ICONS[w.icon]?.label ?? 'Pin'}`)],
      h('button', { type: 'button', class: 'fav-btn', title: 'Edit', 'aria-label': 'Edit waypoint', onclick: () => actions.editWaypoint(w.id) }, icon('edit'))),
    h('div', { class: 'detail-body' },
      w.notes ? h('p', { class: 'rules' }, w.notes) : h('p', { class: 'muted' }, 'No notes. Click edit to add details.'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Coordinates'), h('dd', { class: 'mono' }, fmt.coords([w.lat, w.lon], coordFormat())),
        w.ele != null ? [h('dt', {}, 'Elevation'), h('dd', {}, fmt.elevation(w.ele, u))] : null,
        h('dt', {}, 'Updated'), h('dd', {}, fmt.relativeDate(w.updatedAt)),
      ),
      nearest.length ? h('section', {}, h('h4', {}, 'Nearest trails'),
        h('div', { class: 'nearby' }, nearest.map(({ t, d }) => h('button', { type: 'button', onclick: () => actions.selectTrail(t.id, { fit: true }) },
          h('span', {}, h('span', { style: { color: DIFFICULTY[t.difficulty].color } }, '● '), t.name),
          h('span', { class: 'd' }, `${fmt.distance(d, u)} away`))))) : null,
      h('p', { class: 'muted small' }, 'Tip: drag the pin on the map to move this waypoint.'),
      h('div', { class: 'detail-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => actions.fly([w.lat, w.lon], 15) }, icon('zoom'), 'Zoom to'),
        h('button', { type: 'button', class: 'btn', onclick: () => copyText(fmt.coords([w.lat, w.lon], coordFormat())) }, icon('copy'), 'Copy coordinates'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => actions.deleteWaypoint(w.id) }, icon('trash'), 'Delete'),
      ),
    ),
  );
}

function trackCard(t) {
  if (!t) return null;
  const u = units();
  const coords = t.points.map((p) => [p[0], p[1]]);
  const len = lineLength(coords);
  const hasEle = t.points.filter((p) => p.length > 2).length > t.points.length * 0.8;
  let chart = null;
  let stats = null;
  if (hasEle) {
    const cum = cumulativeDistances(coords);
    const step = Math.max(1, Math.floor(t.points.length / 300));
    const profile = t.points.map((p, i) => [cum[i], p[2] ?? 0]).filter((_, i) => i % step === 0 || i === t.points.length - 1);
    stats = elevationStats(profile.map(([d, e]) => ({ d, e })), 4);
    chart = renderProfile(profile, { units: u, label: `Elevation profile of ${t.name}`, onHover: () => {} });
  }
  return h('div', {},
    head(t.name, 'Imported GPX track', [], null),
    h('div', { class: 'detail-body' },
      h('div', { class: 'stats' },
        stat('Distance', ...split(fmt.distance(len, u))),
        stat('Elev. gain', ...(stats ? split(fmt.elevation(stats.gain, u)) : ['—'])),
        stat('High point', ...(stats ? split(fmt.elevation(stats.max, u)) : ['—'])),
        stat('Points', t.points.length.toLocaleString('en-US')),
      ),
      chart ? h('section', {}, h('h4', {}, 'Elevation profile'), chart) : h('p', { class: 'muted' }, 'This track has no elevation data.'),
      h('div', { class: 'detail-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => actions.fitTrack(t.id) }, icon('zoom'), 'Zoom to track'),
        h('button', { type: 'button', class: 'btn', onclick: () => actions.exportTrack(t.id) }, icon('download'), 'Export GPX'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => actions.deleteTrack(t.id) }, icon('trash'), 'Delete'),
      ),
    ),
  );
}
