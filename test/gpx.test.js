import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGpx, buildGpx } from '../shared/gpx.js';

test('round-trips waypoints and tracks', () => {
  const xml = buildGpx({
    name: 'Trip & <stuff>',
    waypoints: [{ name: 'Camp "A" & co', desc: 'Flat <spot>', lat: 37.9, lon: -107.7, ele: 3500.25, sym: 'Campground' }],
    tracks: [{ name: 'Imogene', points: [[37.9, -107.7, 3000], [37.91, -107.71, 3100], [37.92, -107.72]] }],
  });
  assert.match(xml, /^<\?xml/);
  assert.match(xml, /Trip &amp; &lt;stuff&gt;/);
  const out = parseGpx(xml);
  assert.equal(out.waypoints.length, 1);
  assert.equal(out.waypoints[0].name, 'Camp "A" & co');
  assert.equal(out.waypoints[0].desc, 'Flat <spot>');
  assert.equal(out.waypoints[0].ele, 3500.3);
  assert.equal(out.tracks.length, 1);
  assert.equal(out.tracks[0].name, 'Imogene');
  assert.equal(out.tracks[0].points.length, 3);
  assert.equal(out.tracks[0].points[2].ele, null);
});

test('parses GPX from other apps (namespaces, routes, multiple segments, CDATA, comments)', () => {
  const xml = `<?xml version="1.0"?>
  <gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxx="http://www.garmin.com/xmlschemas/GpxExtensions/v3" version="1.1">
    <wpt lat='38.5' lon='-106.2'><name><![CDATA[Site <1>]]></name><sym>Campground</sym></wpt>
    <!-- <wpt lat="1" lon="1"><name>commented</name></wpt> -->
    <wpt lat="38.6" lon="-106.3"/>
    <trk><name>Day 1</name><trkseg><trkpt lat="38.1" lon="-106.1"><ele>3000</ele><time>2024-07-01T10:00:00Z</time></trkpt><trkpt lat="38.2" lon="-106.2"/></trkseg>
      <trkseg><trkpt lat="38.3" lon="-106.3"/></trkseg></trk>
    <rte><name>Planned</name><rtept lat="39" lon="-105"/><rtept lat="39.1" lon="-105.1"/></rte>
  </gpx>`;
  const out = parseGpx(xml);
  assert.equal(out.waypoints.length, 2);
  assert.equal(out.waypoints[0].name, 'Site <1>');
  assert.equal(out.waypoints[0].sym, 'Campground');
  assert.equal(out.waypoints[1].name, null);
  assert.equal(out.tracks.length, 2);
  assert.equal(out.tracks[0].name, 'Day 1');
  assert.equal(out.tracks[0].points.length, 3);
  assert.equal(out.tracks[0].points[0].ele, 3000);
  assert.equal(out.tracks[1].name, 'Planned');
});

test('rejects non-GPX input and skips invalid points', () => {
  assert.throws(() => parseGpx('<kml></kml>'), /Not a GPX/);
  assert.throws(() => parseGpx(null), /Not a GPX/);
  const out = parseGpx('<gpx><wpt lat="abc" lon="1"/><wpt lat="1" lon="2"/></gpx>');
  assert.equal(out.waypoints.length, 1);
});
