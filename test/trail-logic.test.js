import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterTrails, sortTrails, filterCamps, matchesQuery, hasCamping, regionFor, DEFAULT_FILTERS,
  estimateDriveTime, countActiveFilters, campDisplayName, vehiclesForDifficulty, normalize, offersDispersed,
} from '../shared/trail-logic.js';
import { M_PER_MILE } from '../shared/geo.js';

const trail = (over) => ({
  id: 'x', name: 'Trail', curated: false, difficulty: 2, vehicles: ['suv', 'sxs'], dispersed: false,
  description: '', highlights: [], ref: '', region: 'san-juans', center: [37.9, -107.7], bbox: [37.8, -107.8, 38, -107.6],
  length: 10 * M_PER_MILE, elevation: { gain: 500, max: 3500, min: 3000 }, campsNearby: { dispersed: 0, developed: 0, backcountry: 0 },
  ...over,
});

const TRAILS = [
  trail({ id: 'bb', name: 'Black Bear Pass', curated: true, difficulty: 4, vehicles: ['modified', 'sxs'], length: 7 * M_PER_MILE, elevation: { gain: 800, max: 3913, min: 3000 } }),
  trail({ id: 'kb', name: 'Kebler Pass', curated: true, difficulty: 1, vehicles: ['car', 'awd', 'suv'], dispersed: true, length: 30 * M_PER_MILE, region: 'elk', elevation: { gain: 1200, max: 3045, min: 1900 }, highlights: ['Aspen groves'] }),
  trail({ id: 'mp', name: 'Medano Pass', curated: true, difficulty: 2, vehicles: ['suv', 'modified'], length: 16 * M_PER_MILE, region: 'sangres', ref: 'FR 559', elevation: { gain: 577, max: 3037, min: 2500 } }),
  trail({ id: 'osm1', name: 'Spring Creek Road', difficulty: 2, length: 3 * M_PER_MILE, campsNearby: { dispersed: 2, developed: 0, backcountry: 0 } }),
  trail({ id: 'osm2', name: 'Cañon Road', difficulty: 3, length: 12 * M_PER_MILE, campsNearby: { dispersed: 0, developed: 1, backcountry: 0 }, region: 'front-range' }),
];

const ids = (list) => list.map((t) => t.id);

test('no filters returns everything, featured first', () => {
  const r = filterTrails(TRAILS, {});
  assert.equal(r.length, TRAILS.length);
  assert.deepEqual(r.slice(0, 3).map((t) => t.curated), [true, true, true]);
});

test('search matches name prefixes, refs, regions and highlights', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'black' })), ['bb']);
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'pass', sort: 'name' })), ['bb', 'kb', 'mp']);
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'FR 559' })), ['mp']);
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'aspen' })), ['kb']);
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'elk mountains' })), ['kb']);
  // Accent-insensitive: "canon" finds "Cañon".
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'canon' })), ['osm2']);
  // Words are prefix matches, not substrings ("ear" doesn't match "Bear").
  assert.deepEqual(ids(filterTrails(TRAILS, { query: 'ear' })), []);
});

test('difficulty filter', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { difficulties: [1, 4], sort: 'name' })), ['bb', 'kb']);
});

test('vehicle filter requires at least one selected vehicle', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { vehicles: ['car'] })), ['kb']);
  assert.deepEqual(ids(filterTrails(TRAILS, { vehicles: ['car', 'modified'], sort: 'name' })), ['bb', 'kb', 'mp']);
});

test('camping filter', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { camping: 'dispersed', sort: 'name' })), ['kb', 'osm1']);
  assert.deepEqual(ids(filterTrails(TRAILS, { camping: 'any-camping', sort: 'name' })), ['osm2', 'kb', 'osm1']);
  assert.equal(hasCamping(trail({}), 'any'), true);
});

test('length and elevation filters', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { minMiles: 0, maxMiles: 5 })), ['osm1']);
  assert.deepEqual(ids(filterTrails(TRAILS, { minMiles: 15, maxMiles: Infinity, sort: 'name' })), ['kb', 'mp']);
  assert.deepEqual(ids(filterTrails(TRAILS, { maxElevationFt: 10000, sort: 'name' })), ['kb', 'mp']);
});

test('region, featured and favorites filters', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { regions: ['front-range'] })), ['osm2']);
  assert.equal(filterTrails(TRAILS, { featuredOnly: true }).length, 3);
  assert.deepEqual(ids(filterTrails(TRAILS, { favoritesOnly: true }, { favorites: new Set(['mp']) })), ['mp']);
});

test('filters combine with AND', () => {
  assert.deepEqual(ids(filterTrails(TRAILS, { difficulties: [2], camping: 'dispersed' })), ['osm1']);
});

test('sorting', () => {
  assert.deepEqual(ids(sortTrails(TRAILS, 'length')).slice(0, 2), ['kb', 'mp']);
  assert.equal(sortTrails(TRAILS, 'difficulty')[0].id, 'bb');
  assert.equal(sortTrails(TRAILS, 'elevation')[0].id, 'bb');
  assert.equal(sortTrails(TRAILS, 'gain')[0].id, 'kb');
  const fromElk = sortTrails(TRAILS.map((t) => (t.id === 'kb' ? { ...t, center: [38.86, -107.2] } : t)), 'distance', [38.87, -107.2]);
  assert.equal(fromElk[0].id, 'kb');
  // Sorting never mutates the input.
  const copy = TRAILS.slice();
  sortTrails(TRAILS, 'name');
  assert.deepEqual(TRAILS, copy);
});

test('countActiveFilters', () => {
  assert.equal(countActiveFilters(DEFAULT_FILTERS), 0);
  assert.equal(countActiveFilters({ difficulties: [1], vehicles: ['car'], camping: 'dispersed', maxMiles: 5 }), 4);
  assert.equal(countActiveFilters({ query: 'abc', sort: 'name' }), 0);
});

test('regions', () => {
  assert.equal(regionFor([37.9, -107.7]), 'san-juans');       // Ouray
  assert.equal(regionFor([39.25, -106.3]), 'sawatch');        // Leadville
  assert.equal(regionFor([38.87, -106.98]), 'elk');           // Crested Butte
  assert.equal(regionFor([39.74, -105.5]), 'front-range');    // Idaho Springs
  assert.equal(regionFor([37.8, -105.5]), 'sangres');         // Great Sand Dunes
  assert.equal(regionFor([39.07, -108.55]), 'western-slope'); // Grand Junction
  assert.equal(regionFor([39.0, -103.0]), 'eastern-plains');
});

test('camp filtering and names', () => {
  const camps = [
    { id: 'a', type: 'dispersed', name: null, nearTrail: { id: 'kb', name: 'Kebler Pass' }, fee: 'no', region: 'elk' },
    { id: 'b', type: 'developed', name: 'Lost Lake Campground', fee: 'yes', region: 'elk' },
    { id: 'c', type: 'backcountry', name: 'Hidden Camp', region: 'sawatch' },
  ];
  assert.deepEqual(filterCamps(camps, { types: ['dispersed'] }).map((c) => c.id), ['a']);
  assert.deepEqual(filterCamps(camps, { query: 'kebler' }).map((c) => c.id), ['a']);
  assert.deepEqual(filterCamps(camps, { freeOnly: true }).map((c) => c.id), ['a', 'c']);
  assert.equal(campDisplayName(camps[0]), 'Dispersed site near Kebler Pass');
  assert.equal(campDisplayName(camps[1]), 'Lost Lake Campground');
  assert.equal(campDisplayName({ type: 'backcountry' }), 'Backcountry site');
});

test('drive time estimate', () => {
  assert.equal(estimateDriveTime(18 * M_PER_MILE, 1), '1 hr');
  assert.equal(estimateDriveTime(3 * M_PER_MILE, 4), '1 hr');
  assert.equal(estimateDriveTime(1 * M_PER_MILE, 2), '5 min');
  assert.equal(estimateDriveTime(15 * M_PER_MILE, 2), '1 hr 30 min');
});

test('vehiclesForDifficulty', () => {
  assert.ok(vehiclesForDifficulty(1, true).includes('car'));
  assert.ok(!vehiclesForDifficulty(1, false).includes('car'));
  assert.ok(!vehiclesForDifficulty(4).includes('suv'));
});

test('normalize', () => {
  assert.equal(normalize('  Cañon  City—Road! '), 'canon city road');
});

test('search ranks name matches above description-only matches', () => {
  const list = [
    trail({ id: 'long', name: 'Boreas Pass', curated: true, length: 40 * M_PER_MILE, description: 'Views of Mosquito Pass country' }),
    trail({ id: 'mp', name: 'Mosquito Pass', curated: true, length: 16 * M_PER_MILE }),
    trail({ id: 'mpr', name: 'Mosquito Pass Road Spur', length: 2 * M_PER_MILE }),
  ];
  assert.deepEqual(ids(filterTrails(list, { query: 'mosquito pass' })), ['mp', 'mpr', 'long']);
  assert.deepEqual(ids(filterTrails(list, { query: 'pass' })), ['long', 'mp', 'mpr']);
});

test('a featured route marked not-dispersed stays that way despite nearby mapped sites', () => {
  const rampart = trail({ id: 'rr', name: 'Rampart Range Road', curated: true, dispersed: false, campsNearby: { dispersed: 3, developed: 0, backcountry: 2 } });
  const tail = trail({ id: 'tail', name: 'Spring Creek', curated: false, dispersed: null, campsNearby: { dispersed: 1, developed: 0, backcountry: 0 } });
  assert.equal(offersDispersed(rampart), false);
  assert.equal(offersDispersed(tail), true);
  assert.deepEqual(ids(filterTrails([rampart, tail], { camping: 'dispersed' })), ['tail']);
  // Backcountry sites still count as "any camping".
  assert.deepEqual(ids(filterTrails([rampart, tail], { camping: 'any-camping', sort: 'name' })), ['rr', 'tail']);
});
