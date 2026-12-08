import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversine, lineLength, pointAlong, resample, simplify, nearestOnLine, elevationStats, maxGrade,
  parseLatLon, formatLatLon, tilesInBounds, countTilesInBounds, lonToTileX, latToTileY, bbox, cumulativeDistances,
} from '../shared/geo.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${a} ≈ ${b} ±${tol}`);

test('haversine: Denver to Colorado Springs is ~100 km', () => {
  near(haversine([39.7392, -104.9903], [38.8339, -104.8214]), 101_700, 1500);
});

test('haversine: one degree of latitude ≈ 111.2 km', () => {
  near(haversine([39, -106], [40, -106]), 111_195, 50);
});

test('lineLength and cumulativeDistances agree', () => {
  const line = [[39, -106], [39.01, -106], [39.01, -106.01], [39.02, -106.02]];
  const cum = cumulativeDistances(line);
  assert.equal(cum[0], 0);
  near(cum.at(-1), lineLength(line), 1e-6);
  assert.ok(cum.every((d, i) => i === 0 || d >= cum[i - 1]));
});

test('pointAlong interpolates and clamps', () => {
  const line = [[39, -106], [39.02, -106]];
  const total = lineLength(line);
  const mid = pointAlong(line, total / 2);
  near(mid[0], 39.01, 1e-6);
  assert.deepEqual(pointAlong(line, -5), line[0]);
  assert.deepEqual(pointAlong(line, total * 2), line[1]);
});

test('resample keeps endpoints and spacing', () => {
  const line = [[39, -106], [39.05, -106]];
  const pts = resample(line, 500);
  assert.deepEqual(pts[0], line[0]);
  near(pts.at(-1)[0], 39.05, 1e-9);
  near(haversine(pts[0], pts[1]), lineLength(line) / (pts.length - 1), 1);
});

test('simplify removes collinear points but keeps corners', () => {
  const straight = Array.from({ length: 50 }, (_, i) => [39 + i * 0.001, -106]);
  assert.equal(simplify(straight, 1).length, 2);
  const corner = [[39, -106], [39.01, -106], [39.01, -105.99]];
  assert.equal(simplify(corner, 5).length, 3);
});

test('nearestOnLine finds perpendicular distance and position along', () => {
  const line = [[39, -106], [39.02, -106]];
  const r = nearestOnLine([39.01, -105.99], line);
  near(r.distance, haversine([39.01, -106], [39.01, -105.99]), 2);
  near(r.along, lineLength(line) / 2, 2);
});

test('elevationStats ignores noise below threshold', () => {
  const profile = [0, 1, 0, 1, 0, 10, 20, 15, 30].map((e, i) => ({ d: i * 100, e }));
  const s = elevationStats(profile, 3);
  assert.equal(s.gain, 35); // 0→10→20, then 15→30 (the 1 m wiggles are ignored)
  assert.equal(s.loss, 5);
  assert.equal(s.max, 30);
  assert.equal(s.min, 0);
});

test('maxGrade over a window', () => {
  const profile = [{ d: 0, e: 0 }, { d: 100, e: 10 }, { d: 200, e: 40 }, { d: 300, e: 40 }];
  near(maxGrade(profile, 100), 30, 1e-9);
  near(maxGrade(profile, 200), 20, 1e-9);
});

test('parseLatLon accepts decimal and DMS', () => {
  assert.deepEqual(parseLatLon('39.0587, -106.3833'), [39.0587, -106.3833]);
  assert.deepEqual(parseLatLon('39.0587 -106.3833'), [39.0587, -106.3833]);
  const dms = parseLatLon(`37°54'00"N 107°43'30"W`);
  near(dms[0], 37.9, 1e-9);
  near(dms[1], -107.725, 1e-9);
  const pretty = parseLatLon('37°54′N 107°43′W');
  near(pretty[0], 37.9, 1e-9);
  near(pretty[1], -(107 + 43 / 60), 1e-9);
  assert.equal(parseLatLon('hello'), null);
  assert.equal(parseLatLon('95, 10'), null);
  assert.equal(parseLatLon(''), null);
});

test('formatLatLon round-trips through parseLatLon', () => {
  const p = [38.123456, -107.654321];
  const back = parseLatLon(formatLatLon(p, 'dms'));
  near(back[0], p[0], 1e-4);
  near(back[1], p[1], 1e-4);
  assert.equal(formatLatLon(p), '38.12346, -107.65432');
});

test('tile math matches the standard slippy-map scheme', () => {
  // Known tile for Denver at z10.
  assert.equal(lonToTileX(-104.99, 10), 213);
  assert.equal(latToTileY(39.74, 10), 388);
  const bounds = [39.0, -106.5, 39.5, -106.0];
  assert.equal(tilesInBounds(bounds, 8, 11).length, countTilesInBounds(bounds, 8, 11));
});

test('bbox', () => {
  assert.deepEqual(bbox([[1, 2], [3, -1], [2, 5]]), [1, -1, 3, 5]);
});
