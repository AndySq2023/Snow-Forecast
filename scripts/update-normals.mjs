// Regenerates data/normals.json: what snow depth is normal on each day of the
// season at each measuring station, from every past winter Météo-France has.
//
//   node scripts/update-normals.mjs      (needs network; ~200 MB download, ~1 min)
//
// - Patrol stations (Courchevel, Mottaret, Les Menuires): the yearly nivo files,
//   1996 onwards — ~30 winters.
// - Val Thorens: its automatic sensor (hourly files), only since late 2019.
// The current season is never included. Run once a year, after the season ends.

import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
import { RESORTS } from '../lib/resorts.js';
import { buildNormals, seasonOf } from '../lib/normals.js';

const BUCKET = 'https://meteofrance.s3.sbg.io.cloud.ovh.net';
const OUT = new URL('../data/normals.json', import.meta.url);
const NOW = new Date();
const CURRENT_SEASON = seasonOf(NOW.toISOString().slice(0, 10));

const PATROL = [...new Set(RESORTS.map((r) => r.station).filter(Boolean))];
const SENSORS = RESORTS.map((r) => r.auto).filter(Boolean);

async function* lines(url) {
  const res = await fetch(url);
  if (res.status === 404 || res.status === 403) return;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  yield* createInterface({ input: Readable.fromWeb(res.body).pipe(createGunzip()), crlfDelay: Infinity });
}

// readings[stationId] = Map(date → depthCm); the latest reading of the day wins
// for patrols, the morning one (≤ 06 UTC) for sensors.
const readings = {};
const meta = {};
const put = (id, date, cm, rank) => {
  const m = (readings[id] ??= new Map());
  const prev = m.get(date);
  if (!prev || rank >= prev.rank) m.set(date, { cm, rank });
};

// Patrol stations. Files before 2025 use commas and zero-padded ids ("07893").
for (let year = 1996; year <= NOW.getUTCFullYear(); year++) {
  let col = null;
  for await (const line of lines(`${BUCKET}/data/OBS/NIVOSE/nivo_${year}.csv.gz`)) {
    if (!col) {
      const sep = line.includes(';') ? ';' : ',';
      const h = line.split(sep);
      col = { sep, id: h.indexOf('geo_id_wmo'), name: h.indexOf('name'), alt: h.indexOf('Altitude'), t: h.indexOf('validity_time'), depth: h.indexOf('ht_neige') };
      continue;
    }
    const c = line.split(col.sep);
    const id = (c[col.id] ?? '').replace(/^0+/, '');
    if (!PATROL.includes(id) || c[col.depth] === '' || c[col.depth] === undefined) continue;
    const cm = Math.round(Number(c[col.depth]) * 100);
    if (!Number.isFinite(cm)) continue;
    meta[id] ??= { name: c[col.name], altitude: Number(c[col.alt]), kind: 'patrol' };
    put(id, c[col.t].slice(0, 10), cm, Date.parse(c[col.t]));
  }
  process.stdout.write(`nivo ${year} `);
}

// Automatic sensors: hourly Savoie files. The "latest" file's name changes yearly, so list them.
const list = await (await fetch(`${BUCKET}/?list-type=2&prefix=${encodeURIComponent('data/synchro_ftp/BASE/HOR/H_73_')}`)).text();
const hourlyFiles = [...list.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1])
  .filter((k) => /H_73_(20[12]\d-20\d\d|previous-|latest-)/.test(k));
for (const key of hourlyFiles) {
  let col = null;
  for await (const line of lines(`${BUCKET}/${key}`)) {
    if (!col) {
      const h = line.split(';');
      col = { name: h.indexOf('NOM_USUEL'), alt: h.indexOf('ALTI'), t: h.indexOf('AAAAMMJJHH'), depth: h.indexOf('NEIGETOT') };
      continue;
    }
    const id = line.slice(0, line.indexOf(';'));
    if (!SENSORS.includes(id)) continue;
    const c = line.split(';');
    if (c[col.depth] === '') continue;
    const hour = c[col.t];
    const date = `${hour.slice(0, 4)}-${hour.slice(4, 6)}-${hour.slice(6, 8)}`;
    const hh = Number(hour.slice(8, 10));
    meta[id] ??= { name: c[col.name], altitude: Number(c[col.alt]), kind: 'sensor' };
    // Prefer the 06 UTC reading: a later hour ranks below any hour up to 06.
    put(id, date, Math.round(Number(c[col.depth])), hh <= 6 ? 100 + hh : 6 - hh);
  }
  process.stdout.write(`${key.split('/').pop()} `);
}
console.log();

const stations = {};
for (const [id, m] of Object.entries(readings)) {
  const daily = [...m.entries()].map(([date, v]) => ({ date, depthCm: v.cm }));
  const n = buildNormals(daily, { excludeSeason: CURRENT_SEASON, minWinters: meta[id].kind === 'sensor' ? 5 : 10 });
  if (n) stations[id] = { ...meta[id], ...n };
}
const json = {
  generatedAt: NOW.toISOString(),
  source: 'Météo-France: nivo-meteorological network (patrol readings) and hourly climatological data (automatic sensors). Licence Ouverte / Etalab 2.0.',
  note: 'Per day of the season (index 0 = 1 September): 25th, 50th and 75th percentile of depth (cm) across past winters, smoothed over 7 days. The current season is excluded.',
  stations,
};
await writeFile(OUT, JSON.stringify(json));
for (const [id, s] of Object.entries(stations)) {
  const d = 111; // 21 December
  console.log(`${id} ${s.name.padEnd(22)} ${s.kind.padEnd(6)} ${s.winters} winters (${s.firstSeason}–${s.lastSeason + 1})  21 Dec normal ${s.p50[d - s.start] ?? '–'}cm (${s.p25[d - s.start] ?? '–'}–${s.p75[d - s.start] ?? '–'})`);
}
