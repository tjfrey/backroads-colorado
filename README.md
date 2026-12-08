# Backroads Colorado

A macOS desktop app for exploring Colorado's off-road trails and dispersed camping, in the spirit of onX Offroad, Gaia GPS and AllTrails. Built from scratch with Electron and Leaflet.

The trail and camping data ships inside the app, so search, filters, trail info cards and your saved places all work with no cell signal. Map tiles are cached as you browse, and you can download an area ahead of a trip.

## Features

**Map**
- Pan and zoom map with five base layers: USGS Topo, Satellite + Topo, Satellite, OpenTopoMap and Shaded relief.
- Two overlays: **public land ownership** (BLM, Forest Service, National Park Service, State, private) and the **USFS Motor Vehicle Use Map**.
- Trails are colored by difficulty. Camp sites are clustered when zoomed out and color-coded by type (dispersed, backcountry, campground).
- A **map key** in the bottom-right corner (⌘K) explains every trail color and line style, camp icon and cluster, waypoint symbol and map marker. When the public-lands or Forest Service overlays are on, it also shows their official colors and symbols.
- Right-click anywhere to drop a waypoint, measure distance or copy coordinates. There is also a ruler tool, a "my location" button, and a cursor-coordinates readout.
- **Offline maps**: download the visible area at a chosen detail level. Tiles are cached on disk, and the app falls back to cached tiles when offline.

**Searchable trail sidebar**
- 2,436 routes, including 48 hand-curated featured routes (Black Bear, Imogene, Engineer, Mosquito, Medano, Lake Como and more) with descriptions, seasons and highlights.
- Instant search across names, Forest Road/County Road numbers, regions and highlights. Accent-insensitive, ranked by name match.
- Filters: **difficulty** (Easy, Moderate, Difficult, Severe), **vehicle** (car, AWD, stock 4x4, built 4x4, side-by-side, ATV, dirt bike), **camping** (dispersed or any), length, maximum elevation, region, featured only, favorites only, and "in map view" only.
- Sort by featured, name, nearest, longest, most climbing, highest or hardest.

**Trail info cards**
- Distance, elevation gain, high point and maximum sustained grade.
- An interactive **elevation profile**. Hovering it moves a marker along the trail on the map; arrow keys step through it, and a table view is available.
- Suitable vehicles, safety notes (shelf roads, one-way sections, high-altitude warnings), estimated drive time, surface, and the camp sites along the route.
- Export any trail as GPX.

**Camping**
- **Yellow dotted lines** mark road stretches where you can pull off and camp roadside. Bright dots mean an explicit source says so. Fainter dots are a conservative estimate: Easy or Moderate roads on Forest Service or BLM land with mapped dispersed sites nearby, excluding campgrounds and "designated sites only" areas such as Rampart Range Road. Toggle them under Map layers → Roadside camping (shown from zoom 9).
- 2,611 camp sites: 1,011 dispersed, 1,145 backcountry and 455 developed, including the USDA Forest Service's designated dispersed camping areas with their official rules.
- Camp cards show elevation, fee, water, toilets, managing agency and nearby trails.

**Favorites and custom waypoints**
- Star any trail or camp site.
- Create waypoints by right-clicking the map, dropping one at the map center (⌘N), going to typed coordinates (⌘G, decimal or deg/min/sec), or saving from a trail or camp card.
- Waypoints have a name, notes, an icon and a color. Drag a pin to move it.
- Import GPX from Gaia, onX, Garmin and others (File → Import, or double-click a `.gpx` in Finder). Export everything you've saved as GPX.
- Saved data lives in `~/Library/Application Support/Backroads Colorado/user-data.json`. Writes are atomic, and a corrupt file is kept aside rather than lost.

**Mac-native touches**
- Full macOS menu bar with keyboard shortcuts (Help → Keyboard Shortcuts).
- Hidden-inset title bar, translucent sidebar, and a sun/moon toggle in the sidebar header for light or dark mode (⇧⌘T; View → Appearance or Settings can also follow macOS), remembered window size and position, and a resizable sidebar.
- Imperial or metric units, and decimal or DMS coordinates (⌘,).

## Running it

Requires Node.js 22.12 or newer.

```bash
npm install
npm start          # launch the app
npm test           # unit tests + a full UI smoke test in jsdom
```

### Building a Mac app

On a Mac:

```bash
npm run dist       # → dist/Backroads Colorado-1.0.0-arm64.dmg (and x64)
npm run dist:dir   # unpacked .app only, faster
```

The build targets both Apple Silicon and Intel. To distribute outside your own machine, sign and notarize with your Apple Developer ID; electron-builder picks up `CSC_LINK`, `APPLE_ID` and the related environment variables. The hardened-runtime entitlements are in `build/entitlements.mac.plist`.

## Data

The bundled datasets in `data/` are produced by `npm run build-data` (`tools/build-data.mjs`):

| Source | Used for |
|---|---|
| OpenStreetMap (Overpass API) | Route lines, names, road numbers, surface/roughness tags; camp sites |
| USDA Forest Service Recreation Opportunities | Official dispersed camping areas and their rules |
| AWS Terrain Tiles (USGS 3DEP) | Elevation profiles, gain/loss, max grade, camp elevations |
| `tools/curated-trails.mjs` | Hand-written difficulty, vehicle, season and description for featured routes |
| BLM Surface Management Agency | Land ownership for the roadside-camping estimate (`npm run build-corridors`) |

How the build works:
- **Route lines.** Matching OSM ways are joined into connected networks. The longest path through each network is the main line; the rest are spurs.
- **Direction.** Each route is oriented to start from its low end, or from a fixed start point for one-way routes like Black Bear Pass, so elevation gain reads correctly.
- **Difficulty** of non-curated routes is estimated from the OSM `smoothness`, `tracktype` and `4wd_only` tags.
- **Camp types** are classified from their tags and names.
- **Caching.** Every network response is cached under `.cache/`, so rebuilding only hits the public servers once. Pass `--refresh` to refetch.

> Difficulty ratings and vehicle suggestions are guidance, not guarantees. Always check the official Motor Vehicle Use Map, seasonal closures and fire restrictions before heading out.

## Project layout

```
main/            Electron main process
  main.js          window, macOS menu, IPC, tiles:// protocol, GPX dialogs
  preload.cjs      the narrow API exposed to the sandboxed renderer
  store.js         favorites / waypoints / tracks / settings persistence
  tile-cache.js    on-disk tile cache + offline area downloads
renderer/        UI (plain ES modules, no framework)
  index.html, styles.css
  js/app.js        boot + wiring + menu commands
  js/map.js        Leaflet map, layers, trails, camps, waypoints, measure
  js/sidebar.js    tabs, search, filters, lists, Saved tab
  js/detail.js     trail / camp / waypoint / track info cards
  js/profile-chart.js  elevation profile chart
  js/dialogs.js    waypoint editor, go-to, offline download, settings
  js/legend.js     the map key panel
  js/theme.js      light/dark toggle
shared/          pure logic used by main, renderer, build and tests
  geo.js           distances, simplification, elevation stats, tile math, coordinate parsing
  trail-logic.js   difficulty/vehicle/region rules, filtering, sorting, search ranking
  gpx.js           GPX import/export
  format.js        unit-aware formatting
  tile-sources.js  map layer definitions (incl. official public-land colors)
  mvum-legend.js   USFS motor-vehicle-use symbols (generated by tools/build-legend.mjs)
data/            bundled trails.json, camps.json, meta.json
tools/           data build script and curated trail list
  dev/             headless screenshot tooling (development only)
test/            node:test suites
```

## Security

- The renderer is sandboxed with context isolation, no Node integration and a strict Content Security Policy.
- It talks to the main process only through the small API in `preload.cjs`.
- All user-facing text from OSM, GPX files and notes is inserted as text, never as HTML.
- Waypoints, tracks and settings arriving over IPC or from disk are validated and sanitized in `main/store.js`.
- External links open in the default browser.
