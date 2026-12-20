// "Normal" snow depth for the day: how this winter compares with past winters.
// Pure functions, shared by scripts/update-normals.mjs (which builds
// data/normals.json once a year) and the page (which reads it).

const DAY = 864e5;
const SEASON_DAYS = 303; // 1 September → 30 June

/** The season a date belongs to, named by its starting year: 2026-12-20 and 2027-03-01 → 2026. */
export function seasonOf(dateIso) {
  const y = Number(dateIso.slice(0, 4)), m = Number(dateIso.slice(5, 7));
  return m >= 9 ? y : y - 1;
}

/** Days since 1 September of the date's season. */
export function dayOfSeason(dateIso) {
  return Math.round((Date.parse(dateIso.slice(0, 10)) - Date.parse(`${seasonOf(dateIso)}-09-01`)) / DAY);
}

function percentile(sorted, p) {
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * From daily readings ({date, depthCm}, any number of seasons) to the 25th/50th/75th
 * percentile of depth per day of the season. Readings are irregular (patrols skip
 * days), so each season is interpolated between readings up to `maxGap` days apart;
 * longer gaps and days outside a season's readings stay unknown, never zero.
 */
export function buildNormals(daily, { excludeSeason = null, minWinters = 10, maxGap = 10, smooth = 7 } = {}) {
  const bySeason = new Map();
  for (const r of daily) {
    if (r.depthCm == null) continue;
    const s = seasonOf(r.date);
    if (s === excludeSeason) continue;
    const d = dayOfSeason(r.date);
    if (d < 0 || d > SEASON_DAYS) continue;
    if (!bySeason.has(s)) bySeason.set(s, []);
    bySeason.get(s).push([d, r.depthCm]);
  }
  const seasons = [];
  for (const [s, pts] of bySeason) {
    pts.sort((a, b) => a[0] - b[0]);
    const v = new Array(SEASON_DAYS + 1).fill(null);
    for (let k = 0; k < pts.length; k++) {
      const [d0, c0] = pts[k];
      v[d0] = c0;
      const next = pts[k + 1];
      if (next && next[0] - d0 <= maxGap) {
        for (let d = d0 + 1; d < next[0]; d++) v[d] = c0 + ((next[1] - c0) * (d - d0)) / (next[0] - d0);
      }
    }
    seasons.push({ s, v });
  }
  if (!seasons.length) return null;

  const raw = { p25: [], p50: [], p75: [] };
  for (let d = 0; d <= SEASON_DAYS; d++) {
    const vals = seasons.map((x) => x.v[d]).filter((x) => x != null).sort((a, b) => a - b);
    const ok = vals.length >= minWinters;
    raw.p25.push(ok ? percentile(vals, 0.25) : null);
    raw.p50.push(ok ? percentile(vals, 0.5) : null);
    raw.p75.push(ok ? percentile(vals, 0.75) : null);
  }
  // 7-day centred mean, so one odd winter's storm doesn't make a spike.
  const half = Math.floor(smooth / 2);
  const sm = (arr) => arr.map((x, i) => {
    if (x == null) return null;
    const win = arr.slice(Math.max(0, i - half), i + half + 1).filter((y) => y != null);
    return Math.round(win.reduce((a, b) => a + b, 0) / win.length);
  });
  const out = { p25: sm(raw.p25), p50: sm(raw.p50), p75: sm(raw.p75) };
  const first = out.p50.findIndex((x) => x != null);
  if (first < 0) return null;
  let last = out.p50.length - 1;
  while (out.p50[last] == null) last--;
  const years = seasons.map((x) => x.s).sort((a, b) => a - b);
  return {
    winters: seasons.length,
    firstSeason: years[0],
    lastSeason: years.at(-1),
    start: first,
    p25: out.p25.slice(first, last + 1),
    p50: out.p50.slice(first, last + 1),
    p75: out.p75.slice(first, last + 1),
  };
}

/** The normal for a station on a date, or null outside the days it covers. */
export function normalOn(station, dateIso) {
  if (!station) return null;
  const i = dayOfSeason(dateIso) - station.start;
  const p50 = station.p50?.[i];
  if (i < 0 || p50 == null) return null;
  return { p25: station.p25[i], p50, p75: station.p75[i], winters: station.winters };
}

/** below / normal / above: outside the middle half of past winters counts as below or above. */
export function compareToNormal(depthCm, n) {
  if (depthCm == null || !n) return null;
  if (depthCm < n.p25) return 'below';
  if (depthCm > n.p75) return 'above';
  return 'normal';
}
