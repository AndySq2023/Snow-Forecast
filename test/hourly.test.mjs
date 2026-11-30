import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHourly, hourToIso } from '../lib/hourly.js';

// A cut-down Météo-France hourly file: same header names, few columns. The parser
// finds columns by name, so the real file's 200 columns don't matter.
const lines = [
  'NUM_POSTE;NOM_USUEL;LAT;LON;ALTI;AAAAMMJJHH;HNEIGEF;NEIGETOT',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026112823;;75',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026112905;;73',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026112906;;72',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026112912;;71',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026113004;;69',
  '73257005;VAL THORENS_SAPC;45.294;6.581;2277;2026113005;;',
  '73257001;ST-MARTIN DE BELLEVILLE;45.38;6.50;1443;2026113004;;6',
  '73999999;ELSEWHERE;45;6;500;2026113004;;99',
];

test('latest depth per station, in cm, time in UTC; blank readings skipped', async () => {
  const out = await parseHourly(lines, ['73257005', '73257001']);
  assert.deepEqual(Object.keys(out).sort(), ['73257001', '73257005']);
  assert.equal(out['73257005'].depthCm, 69);
  assert.equal(out['73257005'].observedAt, '2026-11-30T04:00:00Z');
  assert.equal(out['73257005'].altitude, 2277);
  assert.equal(out['73257001'].depthCm, 6);
});

test('daily history keeps the morning reading (latest up to 06 UTC)', async () => {
  const out = await parseHourly(lines, ['73257005']);
  assert.deepEqual(out['73257005'].history, [
    { date: '2026-11-28', depthCm: 75 },
    { date: '2026-11-29', depthCm: 72 },
    { date: '2026-11-30', depthCm: 69 },
  ]);
  const since = await parseHourly(lines, ['73257005'], '2026-11-29');
  assert.equal(since['73257005'].history[0].date, '2026-11-29');
});

test('a file without the expected columns is an error, not silence', async () => {
  await assert.rejects(parseHourly(['A;B;C', '1;2;3'], ['1']), /unexpected columns/);
});

test('hour stamps convert to ISO', () => {
  assert.equal(hourToIso('2026113004'), '2026-11-30T04:00:00Z');
});
