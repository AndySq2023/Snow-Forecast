import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seasonOf, dayOfSeason, buildNormals, normalOn, compareToNormal } from '../lib/normals.js';

test('seasons run September to June and are named by their first year', () => {
  assert.equal(seasonOf('2026-12-20'), 2026);
  assert.equal(seasonOf('2027-03-01'), 2026);
  assert.equal(seasonOf('2026-09-01'), 2026);
  assert.equal(dayOfSeason('2026-09-01'), 0);
  assert.equal(dayOfSeason('2026-12-21'), 111);
  assert.equal(dayOfSeason('2027-01-01'), 122);
});

// One reading every 5 days from 1 Dec to 31 Mar, depth = base + days since 1 Dec.
function winter(season, base) {
  const out = [];
  for (let t = Date.parse(`${season}-12-01`); t <= Date.parse(`${season + 1}-03-31`); t += 5 * 864e5) {
    out.push({ date: new Date(t).toISOString().slice(0, 10), depthCm: base + Math.round((t - Date.parse(`${season}-12-01`)) / 864e5) });
  }
  return out;
}

test('normals are percentiles across winters, interpolated between readings', () => {
  const daily = [10, 20, 30, 40, 50].flatMap((base, k) => winter(2000 + k, base));
  const n = buildNormals(daily, { minWinters: 5, smooth: 1 });
  assert.equal(n.winters, 5);
  assert.equal(n.firstSeason, 2000);
  assert.equal(n.lastSeason, 2004);
  const at = normalOn(n, '2010-12-03'); // 2 days after 1 Dec: interpolated, base + 2
  assert.deepEqual([at.p25, at.p50, at.p75], [22, 32, 42]);
});

test('the current season is excluded, and days with too few winters are unknown', () => {
  const daily = [10, 20, 30].flatMap((base, k) => winter(2000 + k, base));
  assert.equal(buildNormals(daily, { excludeSeason: 2002, minWinters: 3 }), null);
  assert.equal(buildNormals(daily, { excludeSeason: 2002, minWinters: 2 }).winters, 2);
});

test('long gaps between readings are not filled in', () => {
  const daily = [2000, 2001].flatMap((s) => [{ date: `${s}-12-01`, depthCm: 10 }, { date: `${s + 1}-01-15`, depthCm: 100 }]);
  const n = buildNormals(daily, { minWinters: 2, smooth: 1 });
  assert.equal(normalOn(n, '2010-12-20'), null);
  assert.equal(normalOn(n, '2010-12-01').p50, 10);
});

test('compare: outside the middle half of winters is below or above', () => {
  const n = { p25: 30, p50: 45, p75: 70 };
  assert.equal(compareToNormal(20, n), 'below');
  assert.equal(compareToNormal(45, n), 'normal');
  assert.equal(compareToNormal(80, n), 'above');
  assert.equal(compareToNormal(null, n), null);
});

test('the committed normals cover every station that has a reading', () => {
  const data = JSON.parse(readFileSync(new URL('../data/normals.json', import.meta.url)));
  for (const id of ['7893', '7892', '7889']) assert.ok(data.stations[id].winters >= 25, id);
  assert.ok(data.stations['73257005'].winters >= 5);
  const c = normalOn(data.stations['7893'], '2026-12-21');
  assert.ok(c.p25 <= c.p50 && c.p50 <= c.p75 && c.p50 > 10);
});
