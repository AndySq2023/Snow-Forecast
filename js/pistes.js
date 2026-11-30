// Runs and lifts of Les 3 Vallées (data/pistes.json, extracted from OpenSkiMap —
// © OpenStreetMap contributors, ODbL; regenerate with scripts/update-pistes.mjs).
// Loaded once and shared by the 3D map and the resort cards.

// French piste colours. These are the signage convention, not a chart palette.
export const DIFFICULTY = [
  { id: 'novice', label: 'Green', color: '#22a447' },
  { id: 'easy', label: 'Blue', color: '#2f7fe0' },
  { id: 'intermediate', label: 'Red', color: '#e0322f' },
  { id: 'advanced', label: 'Black', color: '#111418' },
  { id: 'freeride', label: 'Off-piste', color: '#f08c00' },
];
const LIFT_TYPES = {
  chair_lift: 'Chairlift', gondola: 'Gondola', cable_car: 'Cable car', funicular: 'Funicular',
  platter: 'Button lift', t_bar: 'T-bar', 't-bar': 'T-bar', drag_lift: 'Drag lift', rope_tow: 'Rope tow', magic_carpet: 'Magic carpet', mixed_lift: 'Mixed lift',
};
export const liftLabel = (t) => LIFT_TYPES[t] ?? 'Lift';
export const difficultyOf = (d) => DIFFICULTY.find((x) => x.id === (d === 'expert' ? 'advanced' : d));

let promise = null;
export function loadPistes() {
  promise ??= fetch('/data/pistes.json').then((r) => {
    if (!r.ok) throw new Error(`pistes: HTTP ${r.status}`);
    return r.json();
  });
  return promise;
}

function km(coords) {
  let s = 0;
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]], p = Math.PI / 180;
    s += 2 * 6371 * Math.asin(Math.sqrt(Math.sin((b[1] - a[1]) * p / 2) ** 2 + Math.cos(a[1] * p) * Math.cos(b[1] * p) * Math.sin((b[0] - a[0]) * p / 2) ** 2));
  }
  return s;
}

/**
 * Per resort: km of runs by difficulty and the number of lifts by type. Length,
 * not a run count — OpenStreetMap splits one piste into many segments, so counts
 * overstate; summed length matches the resorts' published km closely.
 */
export function pisteStats(data) {
  const out = {};
  for (const f of data.features) {
    const p = f.properties;
    if (!p.resort) continue;
    const o = (out[p.resort] ??= { km: 0, byDifficulty: {}, lifts: 0, liftsByType: {} });
    if (p.kind === 'run' && f.geometry.type === 'LineString') {
      const d = difficultyOf(p.difficulty)?.id;
      if (!d) continue;
      const k = km(f.geometry.coordinates);
      o.km += k;
      o.byDifficulty[d] = (o.byDifficulty[d] ?? 0) + k;
    } else if (p.kind === 'lift') {
      o.lifts++;
      const t = liftLabel(p.liftType);
      o.liftsByType[t] = (o.liftsByType[t] ?? 0) + 1;
    }
  }
  return out;
}
