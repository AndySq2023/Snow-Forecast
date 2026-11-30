// GET /api/snow — the full report the page renders.
// CDN-cached for 30 minutes, so however often the page is opened the upstream
// APIs see at most ~2 calls an hour. ?fresh=1 skips the cache (the ↻ button).

import { getReport } from '../lib/snow.js';
import { getAutoStations } from '../lib/hourly.js';
import { seasonStart } from '../lib/nivo.js';
import { AUTO_STATION_IDS } from '../lib/resorts.js';

/** The automatic sensors via our own CDN-cached /api/auto, falling back to the file itself. */
function autoFromCdn(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!host) return null;
  const proto = req.headers['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https');
  return async () => {
    try {
      const r = await fetch(`${proto}://${host}/api/auto`, { signal: AbortSignal.timeout(50000) });
      const j = await r.json();
      if (!r.ok || !j.stations) throw new Error(j.error || `HTTP ${r.status}`);
      return j.stations;
    } catch {
      // e.g. a preview deployment behind Vercel Authentication refuses our own request
      return getAutoStations(AUTO_STATION_IDS, { since: seasonStart(new Date()) });
    }
  };
}

export default async function handler(req, res) {
  try {
    const report = await getReport({ getAuto: autoFromCdn(req) });
    const fresh = new URL(req.url, 'http://x').searchParams.has('fresh');
    // Don't let the CDN hold on to a half-failed report for long.
    const maxAge = report.errors.length ? 120 : 1800;
    res.setHeader(
      'Cache-Control',
      fresh ? 'no-store' : `public, max-age=0, s-maxage=${maxAge}, stale-while-revalidate=3600`,
    );
    res.status(200).json(report);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: e.message || 'Failed to build the snow report' });
  }
}
