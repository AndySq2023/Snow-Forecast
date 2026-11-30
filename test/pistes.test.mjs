import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pisteStats, difficultyOf, liftLabel } from '../js/pistes.js';
import { RESORTS } from '../lib/resorts.js';

const line = (coords, props) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: props });
// 0.01° of latitude ≈ 1.11 km
const north = (km) => [[6.6, 45.3], [6.6, 45.3 + (km / 111.2)]];

test('stats sum run length by difficulty (expert counts as black) and count lifts by type', () => {
  const s = pisteStats({ features: [
    line(north(2), { kind: 'run', difficulty: 'easy', resort: 'courchevel' }),
    line(north(1), { kind: 'run', difficulty: 'expert', resort: 'courchevel' }),
    line(north(1), { kind: 'run', difficulty: 'advanced', resort: 'courchevel' }),
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[6.6, 45.3], [6.7, 45.3], [6.7, 45.4], [6.6, 45.3]]] }, properties: { kind: 'run', difficulty: 'easy', resort: 'courchevel' } },
    line(north(1), { kind: 'lift', liftType: 'chair_lift', resort: 'courchevel' }),
    line(north(1), { kind: 'lift', liftType: 'gondola', resort: 'courchevel' }),
    line(north(1), { kind: 'run', difficulty: 'easy', resort: null }),
  ] }).courchevel;
  assert.equal(Math.round(s.km), 4); // polygons (piste areas) don't add length
  assert.equal(Math.round(s.byDifficulty.easy), 2);
  assert.equal(Math.round(s.byDifficulty.advanced), 2);
  assert.equal(s.lifts, 2);
  assert.deepEqual(s.liftsByType, { Chairlift: 1, Gondola: 1 });
});

test('labels for difficulties and lift types', () => {
  assert.equal(difficultyOf('intermediate').label, 'Red');
  assert.equal(difficultyOf('expert').label, 'Black');
  assert.equal(difficultyOf('nonsense'), undefined);
  assert.equal(liftLabel('platter'), 'Button lift');
  assert.equal(liftLabel('unknown_kind'), 'Lift');
});

test('the committed extract covers every resort with plausible totals', () => {
  const data = JSON.parse(readFileSync(new URL('../data/pistes.json', import.meta.url)));
  assert.match(data.license, /ODbL/);
  const s = pisteStats(data);
  for (const r of RESORTS) {
    assert.ok(s[r.id]?.km > 60, `${r.id}: ${s[r.id]?.km} km`);
    assert.ok(s[r.id]?.lifts > 15, `${r.id}: ${s[r.id]?.lifts} lifts`);
  }
  for (const f of data.features) assert.ok(['run', 'lift'].includes(f.properties.kind));
});
