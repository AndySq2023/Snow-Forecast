import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summariseLocation, forecastUrl, snowQuality } from '../lib/openmeteo.js';
import { buildReport, estimateSnowLine, headlineFor } from '../lib/snow.js';
import { RESORTS, FORECAST_POINTS } from '../lib/resorts.js';

// A synthetic Open-Meteo location in its documented shape: local wall-clock
// times (timezone=Europe/Paris, UTC+1 in winter), snowfall in cm, depth in m.
function location({ start = '2026-11-21', hours = 9 * 24, snowAt = () => 0, depthM = 0.5 } = {}) {
  const t0 = Date.parse(start + 'T00:00:00Z');
  const time = [], snowfall = [], snow_depth = [], freezing_level_height = [];
  for (let i = 0; i < hours; i++) {
    time.push(new Date(t0 + i * 3.6e6).toISOString().slice(0, 16));
    snowfall.push(snowAt(i));
    snow_depth.push(depthM);
    freezing_level_height.push(1480);
  }
  const days = hours / 24;
  const dtime = Array.from({ length: days }, (_, d) => new Date(t0 + d * 864e5).toISOString().slice(0, 10));
  const snowfall_sum = dtime.map((_, d) => snowfall.slice(d * 24, d * 24 + 24).reduce((a, b) => a + b, 0));
  return {
    utc_offset_seconds: 3600,
    hourly: { time, snowfall, snow_depth, freezing_level_height },
    daily: { time: dtime, snowfall_sum, temperature_2m_max: dtime.map(() => -2), temperature_2m_min: dtime.map(() => -9) },
  };
}
// 2026-11-23 12:00 in Paris = 11:00 UTC → hourly index 2*24 + 12 = 60.
const NOW = Date.parse('2026-11-23T11:00:00Z');

test('sums snowfall over the 24h before now and the 24/72h after', () => {
  // 1cm every hour from index 40 to 99.
  const s = summariseLocation(location({ snowAt: (i) => (i >= 40 && i < 100 ? 1 : 0) }), NOW);
  assert.equal(s.past24Cm, 20); // 40..59
  assert.equal(s.next24Cm, 24); // 60..83
  assert.equal(s.next72Cm, 40); // 60..99
  assert.equal(s.depthCm, 50);
  assert.equal(s.freezingLevelM, 1500);
});

test('marks past days and keeps one entry per day', () => {
  const s = summariseLocation(location(), NOW);
  assert.equal(s.daily.length, 9);
  assert.deepEqual(s.daily.filter((d) => d.past).map((d) => d.date), ['2026-11-21', '2026-11-22']);
});

test('the request asks for every point, in resort order', () => {
  const u = new URL(forecastUrl(FORECAST_POINTS));
  assert.equal(u.hostname, 'api.open-meteo.com');
  assert.equal(u.searchParams.get('latitude').split(',').length, RESORTS.length * 2);
  assert.equal(new URL(forecastUrl(FORECAST_POINTS, 'k')).hostname, 'customer-api.open-meteo.com');
});

const station = (over = {}) => ({ altitude: 1800, observedAt: '2026-11-23T07:00:00Z', depthCm: 80, depthHigherCm: null, new24Cm: 4, history: [], ...over });
const forecastFor = (depthM = 0.5) => RESORTS.flatMap(() => [
  summariseLocation(location({ snowAt: (i) => (i === 50 ? 3 : 0), depthM }), NOW),
  summariseLocation(location({ depthM }), NOW),
]);

test('a recent patrol reading wins over the model for fresh snow', () => {
  const r = buildReport({ stations: { 7893: station({ new24Cm: 18 }) }, forecast: forecastFor(), nowMs: NOW });
  assert.deepEqual(r.resorts.find((x) => x.id === 'courchevel').fresh, { cm: 18, source: 'measured' });
});

test('an old reading is marked stale and the model is used instead', () => {
  const r = buildReport({ stations: { 7893: station({ observedAt: '2026-11-19T07:00:00Z', new24Cm: 40 }) }, forecast: forecastFor(), nowMs: NOW });
  const c = r.resorts.find((x) => x.id === 'courchevel');
  assert.equal(c.measured.stale, true);
  assert.deepEqual(c.fresh, { cm: 3, source: 'model' });
});

test('with neither source the report still has every resort', () => {
  const r = buildReport({ stations: null, forecast: null, errors: [{ source: 'forecast', message: 'x' }], nowMs: NOW });
  assert.equal(r.resorts.length, RESORTS.length);
  assert.equal(r.resorts[0].fresh, null);
  assert.equal(r.snowLineM, null);
});

test('6-hour blocks cover the whole range and mark the past', () => {
  const s = summariseLocation(location({ snowAt: (i) => (i < 6 ? 1 : 0) }), NOW);
  assert.equal(s.blocks.length, 36);
  assert.equal(s.blocks[0].snowfallCm, 6);
  assert.equal(s.blocks[0].start, '2026-11-21T00:00');
  // now = index 60: the block 54..59 is past, 60..65 is not.
  assert.equal(s.blocks[9].past, true);
  assert.equal(s.blocks[10].past, false);
});

test('snow line sits between the highest bare point and the lowest covered one', () => {
  assert.equal(estimateSnowLine([
    { elevation: 1700, depthCm: 0 }, { elevation: 1850, depthCm: 2 }, { elevation: 2300, depthCm: 40 }, { elevation: 2900, depthCm: 90 },
  ]), 2100);
});

test('snow line goes below the lowest point when everything is covered, null when nothing is', () => {
  assert.equal(estimateSnowLine([{ elevation: 1750, depthCm: 30 }, { elevation: 2900, depthCm: 80 }]), 1500);
  assert.equal(estimateSnowLine([{ elevation: 1750, depthCm: 0 }, { elevation: 2900, depthCm: 3 }]), null);
});

test('the report carries a snow line from trusted depths only', () => {
  // Stale station says 80cm at 1800m; the model has no snow anywhere → no snow line.
  const r = buildReport({ stations: { 7893: station({ observedAt: '2026-11-01T07:00:00Z' }) }, forecast: forecastFor(0), nowMs: NOW });
  assert.equal(r.snowLineM, null);
});

test('headline: a recent patrol reading leads', () => {
  const h = headlineFor({ depthCm: 70, altitude: 1780, stale: false, lastSeason: false }, { depthCm: 17, elevation: 1850 }, { depthCm: 104, elevation: 2738, label: 'La Saulire' });
  assert.deepEqual(h, { kind: 'measured', source: 'patrol', depthCm: 70, elevation: 1780, observedAt: undefined });
});

test('headline: an old reading gives way to the model at the top, village alongside', () => {
  const h = headlineFor({ depthCm: 70, altitude: 1780, stale: true, lastSeason: false }, { depthCm: 17, elevation: 1850 }, { depthCm: 104, elevation: 2738, label: 'La Saulire' });
  assert.deepEqual(h, { kind: 'model', depthCm: 104, elevation: 2738, label: 'La Saulire', villageCm: 17, villageElevation: 1850 });
});

test('headline: no forecast keeps the old reading (marked stale); nothing at all is null', () => {
  assert.equal(headlineFor({ depthCm: 70, altitude: 1780, stale: true, lastSeason: false }, null, null).kind, 'stale');
  assert.equal(headlineFor({ depthCm: 105, altitude: 2283, stale: true, lastSeason: true }, null, null), null);
  assert.equal(headlineFor(null, null, null), null);
});

test('the report carries a headline per resort', () => {
  const r = buildReport({ stations: { 7893: station({ observedAt: '2026-11-19T07:00:00Z' }) }, forecast: forecastFor(0.9), nowMs: NOW });
  const c = r.resorts.find((x) => x.id === 'courchevel');
  assert.equal(c.headline.kind, 'model');
  assert.equal(c.headline.depthCm, 90);
});

const autoVT = (over = {}) => ({ id: '73257005', name: 'VAL THORENS_SAPC', altitude: 2277, observedAt: '2026-11-23T04:00:00Z', depthCm: 69, history: [], ...over });

test('headline: an automatic sensor leads when the patrol has nothing recent', () => {
  const h = headlineFor(null, { depthCm: 60, elevation: 2300 }, { depthCm: 98, elevation: 3200 }, { ...autoVT(), stale: false });
  assert.equal(h.kind, 'measured');
  assert.equal(h.source, 'automatic');
  assert.equal(h.depthCm, 69);
});

test('headline: patrol and sensor both fresh → the newer one leads', () => {
  const patrol = { depthCm: 80, altitude: 2283, stale: false, lastSeason: false, observedAt: '2026-11-23T07:00:00Z' };
  assert.equal(headlineFor(patrol, null, null, { ...autoVT({ observedAt: '2026-11-23T04:00:00Z' }), stale: false }).source, 'patrol');
  assert.equal(headlineFor(patrol, null, null, { ...autoVT({ observedAt: '2026-11-23T09:00:00Z' }), stale: false }).source, 'automatic');
});

test('the report attaches the Val Thorens sensor and the valley sensor, and uses both for the snow line', () => {
  const auto = { 73257005: autoVT(), 73257001: autoVT({ id: '73257001', name: 'ST-MARTIN DE BELLEVILLE', altitude: 1443, depthCm: 0 }) };
  const r = buildReport({ stations: {}, forecast: null, auto, nowMs: NOW });
  const vt = r.resorts.find((x) => x.id === 'valthorens');
  assert.equal(vt.auto.depthCm, 69);
  assert.equal(vt.headline.source, 'automatic');
  assert.equal(r.resorts.find((x) => x.id === 'menuires').valley.altitude, 1443);
  // bare at 1443m, 69cm at 2277m → halfway
  assert.equal(r.snowLineM, 1850);
});

test('snow quality: cold snow is dry powder, snow near 0 °C is wet, too little says nothing', () => {
  assert.equal(snowQuality([1, 1, 0], [-9, -8, 2]), 'dry');   // only hours with snow count
  assert.equal(snowQuality([2, 1], [0, -0.5]), 'wet');
  assert.equal(snowQuality([2, 1], [-3, -4]), null);          // in between
  assert.equal(snowQuality([0.2, 0.1], [-10, -10]), null);    // under 0.5 cm
});

test('6-hour blocks carry rain and snow quality when the forecast has them', () => {
  const loc = location({ snowAt: (i) => (i >= 60 && i < 66 ? 1 : 0) });
  loc.hourly.rain = loc.hourly.time.map((_, i) => (i >= 66 && i < 72 ? 0.5 : 0));
  loc.hourly.temperature_2m = loc.hourly.time.map((_, i) => (i < 66 ? -8 : 1));
  const s = summariseLocation(loc, NOW);
  assert.equal(s.blocks[10].snowfallCm, 6);
  assert.equal(s.blocks[10].quality, 'dry');
  assert.equal(s.blocks[11].rainMm, 3);
  assert.equal(s.blocks[11].quality, null);
});
