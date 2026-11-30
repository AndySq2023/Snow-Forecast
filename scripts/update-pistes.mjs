// Regenerates data/pistes.json: every downhill run and lift of Les 3 Vallées,
// from OpenSkiMap (built from OpenStreetMap; © OpenStreetMap contributors, ODbL).
//
//   node scripts/update-pistes.mjs        (needs network; ~15 s)
//
// OpenSkiMap publishes one GeoJSON feature per line, so the multi-GB world files
// are streamed and filtered by the 3 Vallées ski-area id without parsing the rest.
// The output is a derived database and stays under the ODbL — see NOTICE.

import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { writeFile } from 'node:fs/promises';

const BASE = 'https://tiles.openskimap.org/geojson';
const SKI_AREA = '68b126bc3175516c9263aed7635d14e37ff360dc'; // "Les Trois Vallées"
import { RESORTS } from '../lib/resorts.js';

// OpenSkiMap's sub-area names → this site's resort ids (lib/resorts.js). Orelle is
// reached from Val Thorens, so it counts there. OpenSkiMap has one "Méribel" area
// for both villages; each of its runs and lifts goes to the nearer village.
const AREA_TO_RESORT = {
  Courchevel: 'courchevel', 'Méribel': ['meribel', 'mottaret'], 'Les Ménuires': 'menuires', 'Les Menuires': 'menuires',
  'Val Thorens': 'valthorens', 'Val Thorens - Orelle': 'valthorens', Orelle: 'valthorens',
};
const village = Object.fromEntries(RESORTS.map((r) => [r.id, r.village]));
const OUT = new URL('../data/pistes.json', import.meta.url);

async function* features(file) {
  const res = await fetch(`${BASE}/${file}`, { headers: { 'accept-encoding': 'gzip' } });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  for await (const line of createInterface({ input: Readable.fromWeb(res.body), crlfDelay: Infinity })) {
    if (!line.includes(SKI_AREA)) continue;
    yield JSON.parse(line.trim().replace(/,$/, ''));
  }
}

// Douglas–Peucker on [lon, lat], ~3 m tolerance; then 5 decimals (~1 m).
const TOL = 0.00003;
function simplify(pts) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts.at(-1)];
  let max = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1];
    const d = dx || dy
      ? Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / Math.hypot(dx, dy)
      : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > max) { max = d; idx = i; }
  }
  return max > TOL ? [...simplify(pts.slice(0, idx + 1)).slice(0, -1), ...simplify(pts.slice(idx))] : [a, b];
}
const clean = (line) => simplify(line.map(([x, y]) => [x, y])).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
function geometry(g) {
  if (g.type === 'LineString') return { type: 'LineString', coordinates: clean(g.coordinates) };
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.coordinates.map(clean) };
  return null;
}
// Which resort a run or lift belongs to (OpenSkiMap lists the sub-area as well as 3 Vallées).
const areaOf = (p) => (p.skiAreas ?? []).map((s) => s.properties?.name).find((n) => n && n !== 'Les Trois Vallées') ?? null;
function resortOf(p, geom) {
  const r = AREA_TO_RESORT[areaOf(p)] ?? null;
  if (!Array.isArray(r)) return r;
  // midpoint of the feature, then the nearer village (flat distance is fine at this scale)
  const pts = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates;
  const [x, y] = pts[Math.floor(pts.length / 2)];
  const d = (id) => Math.hypot((x - village[id].lon) * Math.cos(y * Math.PI / 180), y - village[id].lat);
  return r.reduce((a, b) => (d(b) < d(a) ? b : a));
}

const out = [];
const counts = { runs: 0, lifts: 0 };
for await (const f of features('runs.geojson')) {
  const p = f.properties;
  if (p.status !== 'operating' || !p.uses?.includes('downhill')) continue;
  const geometryOut = geometry(f.geometry);
  if (!geometryOut) continue;
  out.push({ type: 'Feature', geometry: geometryOut, properties: {
    kind: 'run', name: p.name ?? null, ref: p.ref ?? null, difficulty: p.difficulty ?? 'unknown', resort: resortOf(p, geometryOut),
  } });
  counts.runs++;
}
for await (const f of features('lifts.geojson')) {
  const p = f.properties;
  if (p.status !== 'operating') continue;
  const geometryOut = geometry(f.geometry);
  if (!geometryOut) continue;
  out.push({ type: 'Feature', geometry: geometryOut, properties: {
    kind: 'lift', name: p.name ?? null, ref: p.ref ?? null, liftType: p.liftType ?? null, resort: resortOf(p, geometryOut),
    capacity: p.capacity ?? null, occupancy: p.occupancy ?? null, duration: p.duration ?? null, bubble: p.bubble ?? null,
  } });
  counts.lifts++;
}

const json = {
  type: 'FeatureCollection',
  generatedAt: new Date().toISOString(),
  source: 'OpenSkiMap (https://openskimap.org), data © OpenStreetMap contributors',
  license: 'ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)',
  features: out,
};
await writeFile(OUT, JSON.stringify(json));
const per = {};
for (const f of out) { const k = f.properties.resort ?? '(shared/unassigned)'; per[k] = (per[k] ?? 0) + 1; }
console.log(`${counts.runs} runs, ${counts.lifts} lifts → data/pistes.json (${Math.round(JSON.stringify(json).length / 1024)} KB)`);
console.log('per resort:', JSON.stringify(per));
