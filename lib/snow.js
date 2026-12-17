// Combines measured (Météo-France stations) and modelled (Open-Meteo) snow into
// one report per resort, plus a valley-wide snow-line estimate for the 3D map.

import { RESORTS, STATION_IDS, FORECAST_POINTS, AUTO_STATION_IDS } from './resorts.js';
import { getStations, seasonStart } from './nivo.js';
import { getAutoStations } from './hourly.js';
import { getForecast } from './openmeteo.js';

// A station reading older than this is shown greyed out and not trusted for "new snow".
export const STALE_HOURS = 36;
// Older than this, a reading is last season's, not a late one from this season.
export const LAST_SEASON_HOURS = 21 * 24;
// Depth at which the ground counts as snow-covered for the snow-line estimate.
const COVER_CM = 5;
// When even the lowest point we know about is covered, the snow reaches at least this far below it.
const BELOW_LOWEST_M = 250;

/**
 * Estimate the altitude above which the ground is snow-covered, from every
 * depth we trust: recent patrol readings plus the model at villages and summits.
 * Returns null when nothing is covered. It's an estimate — the map says so.
 */
export function estimateSnowLine(points) {
  const pts = points.filter((p) => p.elevation != null && p.depthCm != null).sort((a, b) => a.elevation - b.elevation);
  const lowestCovered = pts.find((p) => p.depthCm >= COVER_CM);
  if (!lowestCovered) return null;
  const bare = pts.filter((p) => p.elevation < lowestCovered.elevation && p.depthCm < COVER_CM).pop();
  const m = bare ? (bare.elevation + lowestCovered.elevation) / 2 : lowestCovered.elevation - BELOW_LOWEST_M;
  return Math.round(m / 50) * 50;
}

/** Age and freshness flags for any measured reading ({observedAt, …}). */
function aged(st, nowMs) {
  if (!st) return null;
  const ageH = (nowMs - Date.parse(st.observedAt)) / 3.6e6;
  return { ...st, ageHours: Math.round(ageH), stale: ageH > STALE_HOURS, lastSeason: ageH > LAST_SEASON_HOURS };
}

/**
 * The number a resort leads with. A recent measurement is the best there is:
 * the patrol's reading or, where the resort has one (Val Thorens), the automatic
 * sensor — whichever is newer.
 * When it's older than STALE_HOURS (early season the patrols report every few
 * days, and Météo-France publishes once a day) the hourly model takes over, shown
 * the way resort snow reports do it: depth at the top, with the village under it.
 * The model at village height reads well below the patrol's board (it's a ~2 km
 * grid cell), so the village figure is never the headline on its own.
 */
export function headlineFor(measured, village, summit, auto = null) {
  const usable = measured && !measured.lastSeason && measured.depthCm != null;
  const fresh = [
    usable && !measured.stale ? { source: 'patrol', r: measured } : null,
    auto && !auto.stale && auto.depthCm != null ? { source: 'automatic', r: auto } : null,
  ].filter(Boolean).sort((a, b) => Date.parse(b.r.observedAt) - Date.parse(a.r.observedAt))[0];
  if (fresh) {
    return { kind: 'measured', source: fresh.source, depthCm: fresh.r.depthCm, elevation: fresh.r.altitude, observedAt: fresh.r.observedAt };
  }
  if (summit?.depthCm != null) {
    return {
      kind: 'model',
      depthCm: summit.depthCm,
      elevation: summit.elevation,
      label: summit.label,
      villageCm: village?.depthCm ?? null,
      villageElevation: village?.elevation ?? null,
    };
  }
  if (usable) return { kind: 'stale', depthCm: measured.depthCm, elevation: measured.altitude };
  return null;
}

/** Pure: build the report from already-fetched pieces. */
export function buildReport({ stations, forecast, auto = null, errors = [], nowMs = Date.now() }) {
  const resorts = RESORTS.map((r, i) => {
    const measured = aged(stations?.[r.station] ?? null, nowMs);
    const autoSt = aged(r.auto ? auto?.[r.auto] ?? null : null, nowMs);
    const valley = aged(r.valley ? auto?.[r.valley] ?? null : null, nowMs);
    const village = forecast ? { ...r.village, ...forecast[i * 2] } : null;
    const summit = forecast ? { ...r.summit, ...forecast[i * 2 + 1] } : null;

    // Fresh snow: trust the patrol's board when the reading is recent, else the model.
    let fresh = null;
    if (measured && !measured.stale && measured.new24Cm !== null) {
      fresh = { cm: measured.new24Cm, source: 'measured' };
    } else if (village) {
      fresh = { cm: village.past24Cm, source: 'model' };
    }

    return {
      id: r.id, name: r.name, stationName: r.stationName ?? null, measured, auto: autoSt, valley, village, summit, fresh,
      headline: headlineFor(measured, village, summit, autoSt),
    };
  });

  const depthPoints = resorts.flatMap((r) => [
    r.measured && !r.measured.stale ? { elevation: r.measured.altitude, depthCm: r.measured.depthCm } : null,
    r.auto && !r.auto.stale ? { elevation: r.auto.altitude, depthCm: r.auto.depthCm } : null,
    r.valley && !r.valley.stale ? { elevation: r.valley.altitude, depthCm: r.valley.depthCm } : null,
    r.village && { elevation: r.village.elevation, depthCm: r.village.depthCm },
    r.summit && { elevation: r.summit.elevation, depthCm: r.summit.depthCm },
  ]).filter(Boolean);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    // null with snowLineKnown=true means no snow anywhere; snowLineKnown=false means no recent data at all.
    snowLineM: estimateSnowLine(depthPoints),
    snowLineKnown: depthPoints.length > 0,
    resorts,
    errors,
  };
}

/**
 * Fetch every source; a failure in one still returns the others, with the error listed.
 * `getAuto` lets api/snow.js read the automatic sensors from the CDN-cached /api/auto
 * instead of downloading Météo-France's 20 MB file on every report.
 */
export async function getReport({ env = process.env, nowMs = Date.now(), fetchImpl = fetch, getAuto = null } = {}) {
  const [st, fc, au] = await Promise.allSettled([
    getStations(STATION_IDS, { now: new Date(nowMs), fetchImpl }),
    getForecast(FORECAST_POINTS, { apiKey: env.OPEN_METEO_API_KEY || '', nowMs, fetchImpl }),
    getAuto ? getAuto() : getAutoStations(AUTO_STATION_IDS, { since: seasonStart(new Date(nowMs)), fetchImpl }),
  ]);
  const errors = [];
  if (st.status === 'rejected') errors.push({ source: 'stations', message: st.reason?.message || String(st.reason) });
  if (fc.status === 'rejected') errors.push({ source: 'forecast', message: fc.reason?.message || String(fc.reason) });
  if (au.status === 'rejected') errors.push({ source: 'auto', message: au.reason?.message || String(au.reason) });
  return buildReport({
    stations: st.status === 'fulfilled' ? st.value : null,
    forecast: fc.status === 'fulfilled' ? fc.value : null,
    auto: au.status === 'fulfilled' ? au.value : null,
    errors,
    nowMs,
  });
}
