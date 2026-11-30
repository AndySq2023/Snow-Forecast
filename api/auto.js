// GET /api/auto — Météo-France automatic snow-depth sensors (lib/hourly.js).
// The source file is ~20 MB and changes once a day, so this is CDN-cached for 3h
// and /api/snow reads it from here rather than downloading the file itself.

import { getAutoStations } from '../lib/hourly.js';
import { seasonStart } from '../lib/nivo.js';
import { AUTO_STATION_IDS } from '../lib/resorts.js';

export default async function handler(req, res) {
  try {
    const stations = await getAutoStations(AUTO_STATION_IDS, { since: seasonStart(new Date()) });
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=10800, stale-while-revalidate=86400');
    res.status(200).json({ generatedAt: new Date().toISOString(), stations });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: e.message || 'Automatic stations unavailable' });
  }
}
