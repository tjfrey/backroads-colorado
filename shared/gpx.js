// Minimal GPX 1.1 reader/writer for waypoints, routes and tracks.
// Parsing uses a small regex tokenizer so it runs in both Node and the
// browser without a DOM.

const escapeXml = (s) =>
  String(s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

const unescapeXml = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

function childText(xml, tag) {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i'));
  return m ? unescapeXml(m[1].trim()) : null;
}

function attr(openTag, name) {
  const m = openTag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return m ? m[1] : null;
}

function points(xml, tag) {
  const out = [];
  const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'gi');
  for (const m of xml.matchAll(re)) {
    const lat = Number(attr(m[1], 'lat'));
    const lon = Number(attr(m[1], 'lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const body = m[2] || '';
    const ele = Number(childText(body, 'ele'));
    out.push({
      lat, lon,
      ele: Number.isFinite(ele) && childText(body, 'ele') !== null ? ele : null,
      name: childText(body, 'name'),
      desc: childText(body, 'desc') || childText(body, 'cmt'),
      sym: childText(body, 'sym'),
      time: childText(body, 'time'),
    });
  }
  return out;
}

export function parseGpx(xml) {
  if (typeof xml !== 'string' || !/<gpx\b/i.test(xml)) throw new Error('Not a GPX file');
  // Strip comments so commented-out points aren't imported.
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '');
  const waypoints = points(clean, 'wpt');
  const tracks = [];
  for (const m of clean.matchAll(/<trk\b[^>]*>([\s\S]*?)<\/trk>/gi)) {
    const body = m[1];
    const name = childText(body.replace(/<trkseg[\s\S]*<\/trkseg>/gi, ''), 'name');
    const segs = [...body.matchAll(/<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/gi)].map((s) => points(s[1], 'trkpt'));
    const coords = segs.flat();
    if (coords.length) tracks.push({ name, points: coords });
  }
  for (const m of clean.matchAll(/<rte\b[^>]*>([\s\S]*?)<\/rte>/gi)) {
    const body = m[1];
    const name = childText(body.replace(/<rtept[\s\S]*<\/rtept>/gi, ''), 'name');
    const coords = points(body, 'rtept');
    if (coords.length) tracks.push({ name, points: coords });
  }
  return { waypoints, tracks };
}

export function buildGpx({ name = 'Backroads Colorado export', waypoints = [], tracks = [] } = {}) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Backroads Colorado" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeXml(name)}</name><time>${new Date().toISOString()}</time></metadata>`,
  ];
  for (const w of waypoints) {
    lines.push(`  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}">`);
    if (w.ele != null) lines.push(`    <ele>${Number(w.ele).toFixed(1)}</ele>`);
    if (w.name) lines.push(`    <name>${escapeXml(w.name)}</name>`);
    if (w.desc) lines.push(`    <desc>${escapeXml(w.desc)}</desc>`);
    if (w.sym) lines.push(`    <sym>${escapeXml(w.sym)}</sym>`);
    lines.push('  </wpt>');
  }
  for (const t of tracks) {
    lines.push('  <trk>');
    if (t.name) lines.push(`    <name>${escapeXml(t.name)}</name>`);
    if (t.desc) lines.push(`    <desc>${escapeXml(t.desc)}</desc>`);
    lines.push('    <trkseg>');
    for (const p of t.points) {
      const [lat, lon, ele] = Array.isArray(p) ? p : [p.lat, p.lon, p.ele];
      lines.push(ele != null
        ? `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${Number(ele).toFixed(1)}</ele></trkpt>`
        : `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"/>`);
    }
    lines.push('    </trkseg>', '  </trk>');
  }
  lines.push('</gpx>', '');
  return lines.join('\n');
}
