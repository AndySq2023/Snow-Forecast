// Automatic snow-depth sensors from Météo-France's hourly climatological data.
//
// Unlike the ski patrols (lib/nivo.js), these stations measure every hour, all
// season, whether the resort is open or not. Météo-France publishes them once a
// day (~07:45 French time, readings up to ~05:00 that morning) in one file per
// département: Savoie is 73. It's ~20 MB gzipped / ~240 MB of CSV, so it is
// streamed line by line, keeping only our stations' rows, and only re-read when
// Météo-France publishes a new version.

import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

const BUCKET = 'https://meteofrance.s3.sbg.io.cloud.ovh.net';
const PREFIX = 'data/synchro_ftp/BASE/HOR/H_73_latest-';

/** "2026113004" (UTC, as Météo-France publishes it) → ISO. */
export const hourToIso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:00:00Z`;

/**
 * Parse an iterable of CSV lines into the latest snow depth and a daily history
 * per station. `since` (YYYY-MM-DD) bounds the history.
 */
export async function parseHourly(lines, stationIds, since = null) {
  const want = new Set(stationIds);
  const out = {};
  let col = null;
  for await (const line of lines) {
    if (!col) {
      const h = line.split(';');
      col = Object.fromEntries(['NUM_POSTE', 'NOM_USUEL', 'ALTI', 'AAAAMMJJHH', 'NEIGETOT'].map((k) => [k, h.indexOf(k)]));
      if (Object.values(col).some((i) => i < 0)) throw new Error('Météo-France hourly file: unexpected columns');
      continue;
    }
    // Cheap filter before splitting 200 columns: the station id leads the line.
    const id = line.slice(0, line.indexOf(';'));
    if (!want.has(id)) continue;
    const c = line.split(';');
    const depth = c[col.NEIGETOT];
    if (depth === '' || depth === undefined) continue;
    const hour = c[col.AAAAMMJJHH];
    const s = (out[id] ??= { id, name: c[col.NOM_USUEL], altitude: Number(c[col.ALTI]), hour: '', depthCm: null, days: new Map() });
    const cm = Math.round(Number(depth));
    if (!Number.isFinite(cm)) continue;
    if (hour > s.hour) { s.hour = hour; s.depthCm = cm; }
    const day = `${hour.slice(0, 4)}-${hour.slice(4, 6)}-${hour.slice(6, 8)}`;
    // Daily history: the morning reading (latest up to 06 UTC), else the first of the day.
    if (!since || day >= since) {
      const prev = s.days.get(day);
      if (!prev || (hour.slice(8) <= '06' && hour > prev.hour) || (prev.hour.slice(8) > '06' && hour < prev.hour)) {
        s.days.set(day, { hour, depthCm: cm });
      }
    }
  }
  for (const s of Object.values(out)) {
    s.observedAt = hourToIso(s.hour);
    s.history = [...s.days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, depthCm: v.depthCm }));
    delete s.days;
    delete s.hour;
  }
  return out;
}

/** The current "latest" file for Savoie: its name changes each year, so list the bucket. */
export async function latestFile(fetchImpl = fetch) {
  const res = await fetchImpl(`${BUCKET}/?list-type=2&prefix=${encodeURIComponent(PREFIX)}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Météo-France hourly listing: HTTP ${res.status}`);
  const xml = await res.text();
  const files = [...xml.matchAll(/<Contents>.*?<Key>([^<]+)<\/Key>.*?<LastModified>([^<]+)<\/LastModified>.*?<ETag>([^<]+)<\/ETag>.*?<\/Contents>/gs)]
    .map(([, key, modified, etag]) => ({ key, modified, etag }))
    .sort((a, b) => b.key.localeCompare(a.key));
  if (!files.length) throw new Error('Météo-France hourly file not found');
  return files[0];
}

// Kept between requests while the serverless instance is warm: the file only
// changes once a day, so most requests cost one small listing call.
let memo = null;

export async function getAutoStations(stationIds, { since = null, fetchImpl = fetch } = {}) {
  const file = await latestFile(fetchImpl);
  if (memo && memo.etag === file.etag && memo.ids === stationIds.join()) return memo.data;
  const res = await fetchImpl(`${BUCKET}/${file.key}`, { signal: AbortSignal.timeout(40000) });
  if (!res.ok || !res.body) throw new Error(`Météo-France hourly file: HTTP ${res.status}`);
  const lines = createInterface({ input: Readable.fromWeb(res.body).pipe(createGunzip()), crlfDelay: Infinity });
  const data = await parseHourly(lines, stationIds, since);
  memo = { etag: file.etag, ids: stationIds.join(), data };
  return data;
}
