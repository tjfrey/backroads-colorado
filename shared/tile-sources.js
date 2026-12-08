// Map layers. All are US-government (public domain) or openly licensed
// services that permit desktop use with attribution.

const esriTile = (base) => (z, x, y) => `${base}/tile/${z}/${y}/${x}`;
const esriExport = (base, layers) => (z, x, y) => {
  // Convert a tile to a Web Mercator bbox and request a rendered image.
  const size = 20037508.342789244;
  const span = (2 * size) / 2 ** z;
  const minX = -size + x * span;
  const maxY = size - y * span;
  const bboxStr = [minX, maxY - span, minX + span, maxY].join(',');
  const layerParam = layers ? `&layers=show:${layers}` : '';
  return `${base}/export?bbox=${bboxStr}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true${layerParam}&f=image`;
};

export const TILE_SOURCES = {
  topo: {
    label: 'USGS Topo',
    kind: 'base',
    url: esriTile('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer'),
    ext: 'jpg', contentType: 'image/jpeg', maxNativeZoom: 16, maxZoom: 18,
    attribution: 'USGS The National Map',
  },
  satellite: {
    label: 'Satellite + Topo',
    kind: 'base',
    url: esriTile('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer'),
    ext: 'jpg', contentType: 'image/jpeg', maxNativeZoom: 16, maxZoom: 18,
    attribution: 'USGS The National Map: Orthoimagery',
  },
  imagery: {
    label: 'Satellite',
    kind: 'base',
    url: esriTile('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer'),
    ext: 'jpg', contentType: 'image/jpeg', maxNativeZoom: 16, maxZoom: 18,
    attribution: 'USGS The National Map: Orthoimagery',
  },
  opentopo: {
    label: 'OpenTopoMap',
    kind: 'base',
    url: (z, x, y) => `https://tile.opentopomap.org/${z}/${x}/${y}.png`,
    ext: 'png', contentType: 'image/png', maxNativeZoom: 17, maxZoom: 18,
    attribution: '© OpenStreetMap contributors, SRTM | style © OpenTopoMap (CC-BY-SA)',
  },
  relief: {
    label: 'Shaded relief',
    kind: 'base',
    url: esriTile('https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer'),
    ext: 'jpg', contentType: 'image/jpeg', maxNativeZoom: 16, maxZoom: 18,
    attribution: 'USGS The National Map: 3DEP',
  },
  publicLands: {
    label: 'Public land ownership',
    kind: 'overlay',
    url: esriTile('https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer'),
    // The tile cache answers un-rendered tiles with a blank JPEG (even over
    // National Forest); re-draw those on demand from the same service.
    fallbackUrl: esriExport('https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer'),
    ext: 'png', contentType: 'image/png', maxNativeZoom: 14, maxZoom: 18, opacity: 0.45,
    attribution: 'BLM Surface Management Agency',
    // Fill colors from the service's own legend (MapServer/legend), drawn on the
    // map at the layer's opacity. Agencies with land in Colorado only.
    legend: [
      ['#ccebc5', 'Forest Service'], ['#fee679', 'BLM'], ['#cabddc', 'National Park Service'],
      ['#7fcca7', 'Fish & Wildlife'], ['#b3e3ee', 'State'], ['#8fb5be', 'Local government'],
      ['#ffffb3', 'Bureau of Reclamation'], ['#fbb4ce', 'Dept. of Defense'], ['#fdb46c', 'Tribal (BIA)'],
      [null, 'Private (unshaded)'],
    ],
  },
  mvum: {
    label: 'USFS Motor Vehicle Use',
    kind: 'overlay',
    url: esriExport('https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer', '1,2'),
    ext: 'png', contentType: 'image/png', minZoom: 10, maxNativeZoom: 16, maxZoom: 18, opacity: 0.9,
    attribution: 'USDA Forest Service MVUM',
  },
};

export const BASEMAPS = Object.entries(TILE_SOURCES).filter(([, s]) => s.kind === 'base').map(([k]) => k);
export const OVERLAYS = Object.entries(TILE_SOURCES).filter(([, s]) => s.kind === 'overlay').map(([k]) => k);
