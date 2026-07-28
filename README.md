# VietMap 2.0

A Vietnam-focused navigation app that combines what **VietMap S2** (offline car
head-unit navigation) and **VietMap Live** (online phone app with camera and
traffic alerts) each do separately, in one installable app that runs on any
phone and any car head unit.

Built as a PWA so a single build installs to a phone home screen, runs
fullscreen on Android car DVD units, and works in any browser — with a Capacitor
native wrapper planned for the things the web genuinely cannot do.

---

## Status

| Milestone | Scope | State |
|---|---|---|
| **M1** | Scaffold, provider layer, map, search, place cards, i18n, PWA install | ✅ Done |
| **M2** | Routing, turn-by-turn engine, voice guidance | ✅ Done |
| **M3** | Driver alerts (cameras, speed limits, hazards) | ✅ Done |
| **M4** | Car mode, HUD mirror, speedometer | ✅ Done |
| M5 | Offline maps (PMTiles) | ⏳ Next |
| **M6** | Community reports, saved places, trips | ✅ Done |
| **M7** | Capacitor native wrapper | ✅ Code done, unbuildable here |

---

## Quick start

```bash
npm install
npm run dev            # http://localhost:5173
```

```bash
npm run build          # typecheck + production build
npm run preview        # serve the build
npm test               # unit tests
```

---

## Data providers

Every external data call goes through one of four interfaces in
`src/providers/types.ts` — `TileProvider`, `SearchProvider`, `RoutingProvider`,
`TrafficProvider`. Nothing in the UI or navigation engine imports a concrete
provider. Switching data sources is therefore an environment variable, not a
refactor.

### Open stack (default, no key)

| Concern | Service | Notes |
|---|---|---|
| Tiles | OpenFreeMap vector (default), OpenStreetMap raster (fallback) | Vector enables 3D buildings, true night styling and tap-to-inspect |
| Search | Photon + Nominatim | Handles Vietnamese without diacritics: `Ben Thanh` → `Chợ Bến Thành` |
| Routing | Valhalla | **Native Vietnamese instructions** (`Rẽ phải vào Lê Thánh Tôn`), plus motorcycle and truck costing |
| Traffic | none | No free live-traffic feed exists for Vietnam; the control is hidden rather than shown empty |

Valhalla is the default rather than OSRM for three concrete reasons: it has a
real `motorcycle` costing model (the dominant vehicle in Vietnam, and it routes
differently from a car), it has `truck` costing for the S2 freight case, and it
emits Vietnamese turn instructions directly so no translation layer is needed.

> ⚠️ The public demo servers (OSM tiles, Valhalla, Photon, Nominatim) are for
> development only and have usage policies that forbid production traffic.
> Production needs self-hosting or a commercial key.

### VietMap stack (with a key)

```bash
cp .env.example .env
# VITE_MAP_PROVIDER=vietmap
# VITE_VIETMAP_API_KEY=...    # from https://maps.vietmap.vn/console/register
```

This swaps tiles, autocomplete/geocode/reverse/place, and routing to
`maps.vietmap.vn` v4 endpoints. It buys materially better Vietnamese addresses
and POIs, plus real toll pricing in VND, which the open stack cannot provide.
A missing key falls back to the open stack with a warning rather than showing a
blank screen.

Note that a key shipped in a browser build is public. For production, proxy
these calls through your own backend and restrict the key by referrer.

---

## Native build (Android)

The APK is the real distribution channel for Vietnamese car head units — many
have no Play Services, so sideloading is how software actually gets onto them,
exactly as VietMap S2 is installed.

```bash
npm run cap:add:android    # once, generates android/
npm run cap:sync           # build the web app and copy it into the shell
npm run android:apk        # assembleDebug
```

The `android/` directory is generated rather than committed, which is the
standard Capacitor layout.

What wrapping actually buys:

- **Background GPS.** Browsers suspend `watchPosition` once the page is hidden,
  which ends navigation the moment the screen turns off. This is the single
  biggest reason to ship natively.
- **A guaranteed Vietnamese voice**, using the system speech engine. Many cheap
  head units expose no `vi-VN` voice to the WebView at all, leaving a driver
  with silent guidance.
- **Plain-HTTP access**, which dashcam Wi-Fi APIs use and browsers block as
  mixed content.

All of it sits behind runtime checks and dynamic imports, so a plain web build
never downloads or evaluates the native code.

> ⚠️ **This milestone cannot be verified in this environment.** There is no
> Android SDK, no Gradle Android toolchain and no emulator here, so the wrapper
> code compiles and typechecks but has never been run on a device. Treat it as
> unproven until someone builds the APK.

Still out of scope rather than half-implemented: **Android Auto / CarPlay**
projection needs a separate native app against the Car App Library plus Google's
approval for the navigation category, and **OBD-II** needs Bluetooth
Classic/SPP, which Capacitor does not provide out of the box.

## Honest limitations

These are measured, not assumed.

**Speed-camera coverage is the headline gap.** VietMap Live advertises ~3,000
cameras. OpenStreetMap has **46 `highway=speed_camera` nodes in all of Vietnam**
(queried live via Overpass), plus 4 `enforcement` relations. No open dataset
closes that gap. The alert engine is therefore built data-source-agnostic and
fed from four channels — OSM seed, in-app community contribution, CSV/GeoJSON
import, and the VietMap provider — with per-alert provenance shown in the UI.
Community contribution is the primary path, which is how Live's own database was
built. Coverage is stated honestly in the app rather than implied.

Better news from the same measurements: OSM has 7,423 traffic signals, and
Valhalla exposes per-edge speed limits, so speed-limit, railway-crossing and
tunnel alerts are genuinely viable.

**Offline routing is not achievable in-browser** at Vietnam scale. Offline
*rendering* and *alerts* will work fully; a route already calculated keeps
guiding, and re-routing queues until connectivity returns — stated in the UI
rather than silently failing.

**Not possible from a PWA at all**, deferred to the Capacitor milestone and
never implied in the UI: OBD-II over Bluetooth Classic/SPP, dashcam vendor
integration, Android Auto / CarPlay projection, background GPS with the screen
off, and audio ducking under music.

---

## Architecture

```
src/
  providers/   # the abstraction boundary — open/ and vietmap/ implementations
  nav/         # pure navigation engine: matching, off-route, ETA, announcements
  alerts/      # alert model, R-tree index, proximity detection + cooldowns
  voice/       # TTS, priority queue, Vietnamese phrase generation
  lib/         # pure geometry: haversine, bearings, polyline, snapping
  platform/    # geolocation (browser + simulated), later native
  store/       # zustand; map subscribes transiently so GPS ticks don't re-render
  hooks/       # day/night, wake lock
  ui/          # map canvas, search, route + alert layers, guidance banner
  i18n/        # vi (source of truth) + en
scripts/
  seed-alerts.mjs  # builds the alert database from OpenStreetMap via Overpass
  screenshot.mjs   # drives the real app in Chromium and captures the UI
```

### Navigation engine

`src/nav/` is pure TypeScript — no React, no DOM, no network, no timers. One
call, `onFix()`, takes a position and returns everything the UI needs. That
makes it testable by replaying a GPS trace, which is the only practical way to
develop turn-by-turn without driving, and lets the same code run later inside a
native background task.

Notable decisions:

- **Windowed map matching.** A binary search over precomputed cumulative
  distances limits each tick to a few dozen segment tests rather than scanning a
  40,000-vertex polyline. When the window finds nothing plausible it re-scans the
  whole route, so guidance recovers after a tunnel or a lost signal.
- **Hysteresis off-route detection.** Entering off-route needs sustained
  evidence, leaving it needs much less, and a governor caps reroutes per window.
- **Speed-derived announcement distances.** A fixed 300 m warning is far too
  late at 100 km/h and absurd in traffic.
- **One voice queue** shared by maneuvers and alerts, so a camera warning can
  never talk over "turn right now".

### Driver alerts

Alerts carry a `source` and a `confidence`, and the UI shows both. Direction
filtering means a camera on the opposite carriageway of a divided highway does
not fire — a common failing of cheap warning apps. Per-alert and per-kind
cooldowns plus a global gap keep a dense stretch of road from becoming a
monologue.

Rebuild the database with:

```bash
npm run seed:alerts
```

The shipped database currently holds **13,950 alerts** for Vietnam, seeded live
from OpenStreetMap:

| Kind | Count |
|---|---|
| Speed limits | 8,378 |
| Railway crossings | 5,426 |
| Tunnels | 115 |
| Speed cameras | 31 |

It is stored in a compact columnar encoding — interned `kind`/`source` strings
and tuple rows rather than an object per alert — which takes it from 3.1 MB to
1.2 MB, or 213 KB gzipped. The service worker caches it, so warnings keep
working with no connectivity.

The seed is non-destructive: if an Overpass layer times out, the previous run's
data for that layer is kept and the failure is reported, rather than silently
shipping a database missing its cameras. The script exits non-zero if the camera
count collapses.

### 3D buildings

Vector tiles carry real geometry, so the map tilts into a true 3D city rather
than a flat picture. Zoom goes to 21 — vector tiles overzoom cleanly past their
cut zoom, so you can get right down onto an individual house without the
basemap turning to mush.

The base style ships a serviceable extrusion layer: one flat grey at 80%
opacity, popping in abruptly. This replaces it with:

- **height-graded colour**, so a dense district reads as a skyline instead of a
  slab
- **vertical wall shading**, which is what gives the extrusions apparent depth
- **smooth emergence** — height and opacity interpolate across a zoom range
  rather than snapping on
- **a much darker night ramp**, because a wall of brightly lit buildings
  reflects off the windscreen and wrecks a driver's dark adaptation
- **tap a building** to get its height and estimated storey count, which the
  vector data carries and a raster map simply cannot answer

The `3D` control cycles flat → 45° → 65°.

### Community reports

Eight incident kinds (camera, police, jam, accident, flood, hazard, roadworks,
closure), each decaying on its own schedule. A police sighting is stale within
the hour; roadworks are not; a camera is infrastructure and never expires, it
only gains or loses credibility. Confirmations extend a report's life, denials
kill it, and two reports of the same kind close together in space and time merge
into one incident rather than stacking up duplicate pins — an independent
sighting counts as a confirmation without anyone pressing a button.

A lone unconfirmed report starts at 30% confidence, below the threshold at which
anything is spoken aloud. Abuse control without accounts: a random per-install
id, twelve reports an hour, and no voting on your own report.

Everything is stored in IndexedDB and works with no backend at all. A
`SocialBackend` adapter (`src/social/backend.ts`) defines the optional sync
surface, with a reference Postgres schema and RLS policies — notably no UPDATE
policy on reports at all, so vote tallies can only change through a
security-definer RPC rather than a client writing itself a thousand upvotes.
Provisioning a hosted database is a billing decision, so nothing is created
automatically.

Saved places and trip history never leave the device.

### Car Mode

A separate component tree rather than a CSS variant, because the browsing and
driving UIs share almost nothing:

- 64px minimum touch targets — Vietnamese head units are often resistive and
  low-DPI, where the 44px phone guideline is not enough at speed
- exactly four controls reachable while driving: mute, recentre, HUD, end
- the map stays fully visible; only the banner and control bar are opaque
- built and screenshot-tested at 1024×600 and 1280×720, the two common head-unit
  resolutions, plus phone portrait
- **HUD mirror mode** renders speed and the next maneuver on pure black,
  mirrored, so it reads correctly reflected in a windscreen. Both flip axes are
  offered since dashboard mounting varies.
- Screen Wake Lock with re-acquisition on `visibilitychange` (the browser drops
  the lock when the page hides), falling back to a muted looping video on old
  WebViews that lack the API

State is Zustand rather than Context specifically because position updates tick
about once a second while the map renders at 60fps — Context would re-render the
whole tree on every fix.

---

## Verification

```bash
npm test                                   # 23 unit tests
npm run build && npm run preview
node scripts/screenshot.mjs http://127.0.0.1:4173/ screenshots
```

`scripts/screenshot.mjs` drives the built app in Chromium and captures the map,
search, place card, night theme, a 1024×600 car head-unit viewport and a
390×844 phone viewport — against live OpenStreetMap and Photon, not stubs.

In containers whose egress is a CONNECT-only proxy that Chromium cannot use, the
script replays page requests through Node's fetch so the screenshots still show
real data. Set `SCREENSHOT_NO_BRIDGE=1` on a normal network.

---

## Licence and attribution

Map data © OpenStreetMap contributors, ODbL. Attribution is rendered in-app and
must not be removed.
