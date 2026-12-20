# CLAUDE.md

Passive snow dashboard for Les 3 Vallées — no alerts or notifications, by the owner's choice.
Standalone project, unrelated to any other repo.

- **No build, no npm dependencies.** `index.html` + ES modules in `js/`; `api/*.js` are Vercel Node
  functions; `lib/*.js` is shared logic (`lib/resorts.js` is imported by both server and browser).
  The only third-party runtime code is MapLibre GL, pinned to an exact version on unpkg in
  `js/map3d.js`; terrain tiles are the keyless AWS Terrain Tiles. The Live section embeds Windy's
  official map iframe (`js/live.js`, no key).
- **Webcams** (`lib/webcams.js`, `api/webcams.js`) use the Windy Webcams API free tier with
  `WINDY_WEBCAMS_KEY`. Its terms are binding: image URLs expire ~10 min after the API call (keep
  `/api/webcams` cached ≤4 min, apart from `/api/snow`, and keep the page's 8-min refresh), link every
  image to `cam.link` on windy.com, never upscale/stretch images, and keep the "Webcams provided by
  windy.com — add a webcam" courtesy line next to them.
- **Runs and lifts** (`data/pistes.json`, `js/pistes.js`, layers in `js/map3d.js`): a static
  extract from OpenSkiMap made by `scripts/update-pistes.mjs` — never fetch OpenSkiMap at runtime.
  The extract is ODbL: keep its `license` field, the NOTICE entry and the OpenStreetMap/OpenSkiMap
  credit (map attribution + footer). Piste colours are the French signage convention
  (`DIFFICULTY` in `js/pistes.js`), separate from the resort series colours. Show km by
  difficulty, not run counts (OSM splits runs into segments).
- **Normals** (`lib/normals.js`, `data/normals.json`, `scripts/update-normals.mjs`): percentiles of
  past winters per station and day of season. Built offline once a year — never at runtime — and
  never including the current season. Readings are irregular, so seasons are interpolated only
  across gaps ≤10 days; unknown days stay unknown, never zero. Old nivo files use commas and
  zero-padded ids. Always show how many winters a normal is from.
- **Rain / snow quality** come from Open-Meteo hourly `rain` and `temperature_2m` in the 6-hour
  blocks (`snowQuality` in `lib/openmeteo.js`); the heatmap shows rain as a hatch (texture, not
  colour) and wet snow as a dot.
- **Dark theme only.** Colours are CSS tokens in `index.html`; resort series colours `--s1..--s4`
  are fixed to resort order (never re-assign by rank). Heatmap steps live in `js/charts.js`.
- **Data:** measured depth from the Météo-France nivo CSV (`lib/nivo.js`, ported from
  faizpuru/meteofrance-montagne, MIT — keep NOTICE up to date), forecast from Open-Meteo
  (`lib/openmeteo.js`). One source failing must still return the other (`errors[]` in the report),
  and the page must render with either missing.
- **Automatic sensors** (`lib/hourly.js`): Météo-France's hourly Savoie file, ~20 MB gz / ~240 MB
  CSV, changes once a day. Always stream it (never buffer), filter by station id before splitting,
  and keep it behind `/api/auto` (CDN 3h) — `/api/snow` reads that, not the file. Stations are mapped
  in `lib/resorts.js` (`auto` = in-resort sensor that may lead, `valley` = profile/snow line only).
- **Headline** (`headlineFor` in `lib/snow.js`) is the one rule for the big number on cards and map
  pins: freshest non-stale measurement (patrol or automatic), else model at the top with the village
  under it. Never make the model's village depth the headline — it reads far below the patrol board.
- **Snow line** (`estimateSnowLine` in `lib/snow.js`) only uses trusted depths: recent patrol
  readings and the model. `snowLineKnown=false` means no data, not "no snow".
- The Open-Meteo request order is `[village, summit]` per resort and `buildReport()` relies on it.
- **Tests:** `npm test` (node:test). Pure functions take `nowMs`/`fetchImpl` so they run without
  network. Add a test for any new parsing or estimation rule.
- **Local:** `npm run dev` (sets `NODE_USE_ENV_PROXY=1`, needed for fetch behind a proxy).
