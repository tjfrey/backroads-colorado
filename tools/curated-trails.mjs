// Hand-curated Colorado routes. Geometry, distance and elevation are pulled
// from OpenStreetMap + DEM tiles by build-data.mjs; the fields here carry the
// human judgement that raw map data doesn't (difficulty, vehicle fit, season).
//
//   match   regex tested against OSM way names (case-insensitive)
//   center  [lat, lon] the matching ways must lie near
//   refMatch  optional regex tested against OSM `ref` (forest/county road numbers)
//             for routes OSM leaves unnamed
//   radius  degrees around center to search (default 0.12)
//   start   'low' (default), 'high', or [lat, lon] — which end the route is
//           described from; gain/loss are measured in that direction
//   difficulty  1 easy · 2 moderate · 3 difficult · 4 severe
//   vehicles    car | awd | suv | modified | sxs | atv | moto
//   dispersed   true when dispersed camping is allowed along/near the route

export const CURATED_TRAILS = [
  // ---------- San Juan Mountains ----------
  {
    id: 'black-bear-pass', name: 'Black Bear Pass', match: 'Black Bear Pass|Black Bear Road', center: [37.9, -107.73], start: [37.897, -107.713],
    difficulty: 4, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Mid-Jul – Sep', dispersed: false,
    description: 'The most famous shelf road in Colorado: tight, exposed switchbacks above Bridal Veil Falls drop into Telluride. The Telluride side is one-way downhill only. Short-wheelbase 4x4s and side-by-sides have the easiest time on the switchbacks.',
    highlights: ['Bridal Veil Falls overlook', 'The Steps', 'One-way descent into Telluride'],
  },
  {
    id: 'imogene-pass', name: 'Imogene Pass', match: 'Imogene Pass|Tomboy', center: [37.94, -107.73],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Mid-Jul – Sep', dispersed: true,
    description: 'Second-highest pass road in Colorado, linking Ouray and Telluride past the Tomboy and Camp Bird mine ruins. Rocky and narrow near the summit, with lingering snowfields well into July.',
    highlights: ['Tomboy ghost town', 'Camp Bird Mine', 'Summit above 13,000 ft'],
  },
  {
    id: 'engineer-pass', name: 'Engineer Pass', match: 'Engineer Pass', center: [37.99, -107.57], radius: 0.18,
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Half of the classic Alpine Loop between Ouray and Lake City. A shelf section above Mineral Point leads to wide-open tundra, mine ruins and sweeping views of the San Juans.',
    highlights: ['Alpine Loop', 'Animas Forks ghost town nearby', 'Engineer Mountain views'],
  },
  {
    id: 'cinnamon-pass', name: 'Cinnamon Pass', match: 'Cinnamon Pass', center: [37.93, -107.53], radius: 0.15,
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'The southern half of the Alpine Loop, climbing from the Lake Fork valley near Lake City over to Animas Forks. Mostly smooth with a few rocky switchbacks near the top.',
    highlights: ['Animas Forks ghost town', 'American Basin wildflowers', 'Alpine Loop'],
  },
  {
    id: 'ophir-pass', name: 'Ophir Pass', match: 'Ophir Pass', center: [37.85, -107.79],
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Oct', dispersed: true,
    description: 'Connects Highway 550 near Silverton with the town of Ophir. The west side is a narrow talus shelf road with limited passing spots; the east side is a gentle climb through meadows.',
    highlights: ['Talus shelf road', 'Views of the Telluride range'],
  },
  {
    id: 'poughkeepsie-gulch', name: 'Poughkeepsie Gulch', match: 'Poughkeepsie', center: [37.93, -107.64],
    difficulty: 4, vehicles: ['modified', 'sxs', 'moto'], season: 'Mid-Jul – Sep', dispersed: false,
    description: 'Short but punishing rock trail between Lake Como and the Alpine Loop. Expect ledges, off-camber climbs and a waterfall obstacle — lockers and armor recommended.',
    highlights: ['Lake Como', 'Waterfall obstacle', 'Alpine Loop connector'],
  },
  {
    id: 'corkscrew-gulch', name: 'Corkscrew Gulch', match: 'Corkscrew', center: [37.93, -107.65],
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Tight switchbacks wind up from Red Mountain Pass to a saddle with views of the red-stained Red Mountains, then drop toward Gladstone and Silverton.',
    highlights: ['Red Mountains', 'Switchbacks', 'Fall color'],
  },
  {
    id: 'california-gulch', name: 'California Pass', match: 'California Gulch|California Pass', center: [37.92, -107.6],
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: false,
    description: 'Climbs from Animas Forks past the Lake Como basin, linking into Poughkeepsie Gulch and Hurricane Pass. Rocky in places with very steep pitches near the top.',
    highlights: ['Lake Como', 'Hurricane Pass', 'Animas Forks'],
  },
  {
    id: 'yankee-boy-basin', name: 'Yankee Boy Basin', match: 'Yankee Boy', center: [37.99, -107.76], start: 'low',
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Famous July wildflower basin above Ouray beneath Mount Sneffels. The lower road is fine for high-clearance vehicles; the final stretch to Wright\'s Lake turns rocky.',
    highlights: ['Wildflowers', 'Mount Sneffels trailhead', 'Twin Falls'],
  },
  {
    id: 'governor-basin', name: 'Governor Basin', match: 'Governor Basin', center: [37.97, -107.77],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Mid-Jul – Sep', dispersed: false,
    description: 'Narrow, exposed shelf road branching off Yankee Boy Basin to the Virginius Mine ruins. Tight turnarounds and loose rock near the top.',
    highlights: ['Virginius Mine', 'Shelf road', 'Basin views'],
  },
  {
    id: 'last-dollar-road', name: 'Last Dollar Road', match: 'Last Dollar', center: [38.0, -107.92],
    difficulty: 1, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: false,
    description: 'Scenic dirt road between Telluride and Ridgway through aspen groves and ranchland, with views of the Sneffels Range. Gets slick when wet.',
    highlights: ['Aspen groves', 'Sneffels Range views', 'Fall color'],
  },
  {
    id: 'stony-pass', name: 'Stony Pass', match: 'Ston(e)?y Pass', center: [37.79, -107.55], radius: 0.15,
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'A historic wagon route from Silverton over the Continental Divide into the remote upper Rio Grande valley. Steep and rocky on the west side, with long, quiet miles to the east.',
    highlights: ['Continental Divide', 'Rio Grande headwaters', 'Remote valley camping'],
  },
  {
    id: 'bolam-pass', name: 'Bolam Pass', match: 'Bolam Pass|Hermosa Park', center: [37.71, -107.9],
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Connects Purgatory with the Rico area past Hermosa Park and Celebration Lake. Mostly easy with a few rocky, rutted sections near the top.',
    highlights: ['Celebration Lake', 'Hermosa Park', 'Graysill Mine'],
  },
  {
    id: 'owl-creek-pass', name: 'Owl Creek Pass', match: 'Owl Creek-Cimarron|Owl Creek Pass', center: [38.17, -107.57],
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'A gentle graded road past Chimney Rock and Courthouse Mountain. Popular for fall color and easy dispersed camping in the Cimarron valley.',
    highlights: ['Chimney Rock', 'Courthouse Mountain', 'Silver Jack Reservoir'],
  },
  {
    id: 'wager-gulch', name: 'Wager Gulch (Carson)', match: 'Wager Gulch|Carson', center: [37.87, -107.36],
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Steep, rutted climb from the Lake City side to the Carson ghost town near the Continental Divide. Muddy early in the season.',
    highlights: ['Carson ghost town', 'Continental Divide'],
  },
  {
    id: 'lake-como-road', name: 'Lake Como Road', match: 'Lake Como Road|Mount Blanca Road', refMatch: '\\b(FR 975|BLM 5410)\\b', center: [37.57, -105.55], radius: 0.07,
    difficulty: 4, vehicles: ['modified', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Widely considered one of the hardest roads in Colorado, climbing toward Blanca Peak through the infamous Jaws obstacles. The lower miles are a long sandy, rocky grind.',
    highlights: ['Jaws 1–3 obstacles', 'Blanca Peak access', 'Lake Como'],
  },
  {
    id: 'medano-pass', name: 'Medano Pass', match: 'Medano Pass', center: [37.85, -105.44], radius: 0.18,
    difficulty: 2, vehicles: ['suv', 'modified'], season: 'May – Nov', dispersed: true,
    description: 'Primitive road over the Sangre de Cristos into Great Sand Dunes National Preserve, with soft sand and multiple creek crossings. Air down for the sand. Numbered primitive campsites line the preserve side.',
    highlights: ['Great Sand Dunes', 'Creek crossings', 'Designated primitive campsites'],
  },

  // ---------- Sawatch & Collegiate Peaks ----------
  {
    id: 'tincup-pass', name: 'Tincup Pass', match: 'Tincup Pass', center: [38.73, -106.42], radius: 0.15,
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Historic route between St. Elmo and Tincup across the Continental Divide past Mirror Lake. Rocky and rough on the east side, smoother toward Tincup.',
    highlights: ['St. Elmo ghost town', 'Mirror Lake', 'Continental Divide'],
  },
  {
    id: 'hancock-pass', name: 'Hancock Pass', match: 'Hancock', center: [38.64, -106.36], radius: 0.07,
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Follows the old Alpine Tunnel railroad grade from St. Elmo before a steep, rocky climb to the pass. Often combined with Tomichi Pass into a loop.',
    highlights: ['Hancock townsite', 'Alpine Tunnel', 'Railroad grade'],
  },
  {
    id: 'tomichi-pass', name: 'Tomichi Pass', match: 'Tomichi (Pass|Creek)', center: [38.59, -106.38], radius: 0.06,
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'An extremely narrow, off-camber shelf on the west side with steep drop-offs. Not for nervous passengers or full-size trucks.',
    highlights: ['Narrow shelf road', 'Whitepine ghost town'],
  },
  {
    id: 'mount-antero', name: 'Mount Antero Road', match: 'Mount Antero Road|Antero 4Wd|Baldwin Gulch', refMatch: '\\bFR 278(\\.A)?(;|$)', center: [38.67, -106.25], radius: 0.07,
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Long switchbacking climb up Baldwin Gulch onto the flanks of a 14er famous for aquamarine gem hunting. Very high and exposed — watch for afternoon lightning.',
    highlights: ['Gem fields', 'Over 13,000 ft', 'Baldwin Lake'],
  },
  {
    id: 'hagerman-pass', name: 'Hagerman Pass', match: 'Hagerman Pass', center: [39.27, -106.45], radius: 0.16,
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Follows the old Colorado Midland railroad grade west of Leadville past Turquoise Lake. Easy on the east side, rockier descending toward Ivanhoe Lake.',
    highlights: ['Colorado Midland grade', 'Hagerman Tunnel hike', 'Ivanhoe Lake'],
  },
  {
    id: 'clear-creek-winfield', name: 'Clear Creek Road (Winfield)', match: 'Clear Creek Road|Winfield', center: [39.01, -106.38],
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Follows Clear Creek past Vicksburg to the Winfield ghost town at the base of several 14ers. Dozens of creekside dispersed sites along the way.',
    highlights: ['Vicksburg & Winfield ghost towns', 'Creekside camping', '14er trailheads'],
  },
  {
    id: 'marshall-pass', name: 'Marshall Pass', match: 'Marshall Pass', center: [38.39, -106.25], radius: 0.16,
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Graded former narrow-gauge railroad grade across the Continental Divide from Poncha Springs to Sargents. Good choice for passenger cars in dry weather.',
    highlights: ['D&RG railroad grade', 'Continental Divide Trail crossing'],
  },
  {
    id: 'old-monarch-pass', name: 'Old Monarch Pass', match: 'Old Monarch', center: [38.49, -106.33],
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'The original gravel route over Monarch Pass, now a quiet one-way-friendly alternative to Highway 50.',
    highlights: ['Historic pass road', 'Continental Divide'],
  },

  // ---------- Elk Mountains ----------
  {
    id: 'pearl-pass', name: 'Pearl Pass', match: 'Pearl Pass', center: [38.97, -106.84], radius: 0.15,
    difficulty: 4, vehicles: ['modified', 'sxs', 'moto'], season: 'Late Jul – Sep', dispersed: true,
    description: 'Remote, very rough route between Crested Butte and Aspen with boulder fields, snowfields and talus. Birthplace of the mountain bike tour of the same name.',
    highlights: ['Remote alpine route', 'Boulder fields', 'Historic bike tour route'],
  },
  {
    id: 'taylor-pass', name: 'Taylor Pass', match: 'Taylor Pass|Express Creek', center: [39.02, -106.76],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Connects Aspen\'s Castle Creek valley with Taylor Park. The Aspen side follows a rocky creekbed that can be wet and slick.',
    highlights: ['Taylor Lake', 'Creekbed climb', 'Taylor Park'],
  },
  {
    id: 'schofield-pass', name: 'Schofield Pass', match: 'Schofield Pass|Crystal River|Gothic Road', center: [39.03, -107.07],
    difficulty: 4, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Late Jul – Sep', dispersed: true,
    description: 'Passes the Crystal Mill and the Devil\'s Punchbowl — a narrow, wet ledge above a gorge that has been the site of fatal accidents. Scout before committing.',
    highlights: ['Crystal Mill', "Devil's Punchbowl", 'Marble'],
  },
  {
    id: 'lead-king-basin', name: 'Lead King Basin', match: 'Lead King', center: [39.07, -107.12],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Loop above Marble with tight, rocky sections through dense forest and wildflower meadows. Pairs with a visit to the Crystal Mill.',
    highlights: ['Wildflowers', 'Crystal Mill', 'Waterfalls'],
  },
  {
    id: 'kebler-pass', name: 'Kebler Pass', match: 'Kebler Pass', center: [38.86, -107.18], radius: 0.18,
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Wide gravel road from Crested Butte to Paonia through one of the largest aspen stands in North America — a fall-color classic.',
    highlights: ['Aspen groves', 'Lost Lake', 'Fall color'],
  },

  // ---------- Mosquito & Tenmile Ranges ----------
  {
    id: 'mosquito-pass', name: 'Mosquito Pass', match: 'Mosquito Pass', center: [39.28, -106.16], radius: 0.15,
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Mid-Jul – Sep', dispersed: true,
    description: 'The highest drivable pass road in North America, between Alma and Leadville. Snowdrifts can block the summit into July, and the west side is loose and rocky.',
    highlights: ['Highest pass road in North America', 'Mine ruins', 'Leadville views'],
  },
  {
    id: 'wheeler-lake', name: 'Wheeler Lake', match: 'Wheeler Lake', center: [39.39, -106.07],
    difficulty: 4, vehicles: ['modified'], season: 'Jul – Sep', dispersed: false,
    description: 'Extreme rock crawl from Montgomery Reservoir to a high alpine lake. Large boulders and ledges make lockers, armor and big tires essential.',
    highlights: ['Wheeler Lake', 'Montgomery Reservoir', 'Extreme obstacles'],
  },
  {
    id: 'weston-pass', name: 'Weston Pass', match: 'Weston Pass Road', refMatch: '\\b(FR 425|CR 22)\\b', center: [39.11, -106.12], radius: 0.1,
    difficulty: 1, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Historic toll road between South Park and the Arkansas Valley. Graded on the east, rockier on the west; good dispersed camping in the trees on both sides.',
    highlights: ['Historic toll road', 'South Park views', 'Dispersed camping'],
  },
  {
    id: 'boreas-pass', name: 'Boreas Pass', match: 'Boreas Pass', center: [39.41, -105.97], radius: 0.15,
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Gentle former narrow-gauge railroad grade from Como to Breckenridge. Restored section house at the summit and gorgeous fall color.',
    highlights: ['Railroad grade', 'Boreas section house', 'Fall color'],
  },
  {
    id: 'georgia-pass', name: 'Georgia Pass', match: 'Georgia Pass', refMatch: '\\bFR 355(\\.1)?\\b', center: [39.45, -105.91], radius: 0.08,
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Crosses the Continental Divide between Jefferson and Breckenridge. The south side is easy; the north side via Swan River is rougher with mine ruins.',
    highlights: ['Continental Divide', 'Colorado Trail crossing', 'Swan River mines'],
  },

  // ---------- Front Range ----------
  {
    id: 'webster-pass', name: 'Webster Pass', match: 'Webster Pass', center: [39.53, -105.83],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Steep, narrow switchbacks climb out of Handcart Gulch to the Continental Divide. Often combined with Red Cone (one-way downhill).',
    highlights: ['Continental Divide', 'Handcart Gulch', 'Red Cone connection'],
  },
  {
    id: 'red-cone', name: 'Red Cone', match: 'Red Cone', center: [39.55, -105.82], start: 'high',
    difficulty: 4, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: false,
    description: 'Famous one-way descent down an extremely steep, loose fall line. There is no turning back once committed — check brakes and go slow.',
    highlights: ['One-way descent', 'Steep fall line', 'Webster Pass loop'],
  },
  {
    id: 'saxon-mountain', name: 'Saxon Mountain', match: 'Saxon Mountain', center: [39.71, -105.7],
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: false,
    description: 'Dozens of tight switchbacks climb from Georgetown to a summit with sweeping views of the Front Range and Guanella Pass area.',
    highlights: ['Switchbacks above Georgetown', 'Summit panorama'],
  },
  {
    id: 'kingston-peak', name: 'Kingston Peak', match: 'Kingston Peak', center: [39.85, -105.64],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Sep', dispersed: true,
    description: 'Above-treeline route near Central City with rocky climbs and stream crossings, connecting to Apex and Bill Moore Lake.',
    highlights: ['Above treeline', 'Apex area', 'Bill Moore Lake'],
  },
  {
    id: 'bill-moore-lake', name: 'Bill Moore Lake', match: 'Bill Moore Lake', center: [39.81, -105.69],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Rocky, steep trail from Empire to a high lake below the Continental Divide. A popular Front Range day trip.',
    highlights: ['Alpine lake', 'Empire views'],
  },
  {
    id: 'rollins-pass', name: 'Rollins Pass', match: 'Rollins Pass|Corona', center: [39.93, -105.7], radius: 0.18,
    difficulty: 2, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jul – Oct', dispersed: true,
    description: 'The old Moffat Road railroad grade. Through-travel is blocked at the Needle\'s Eye Tunnel, so visit the summit from the Winter Park side.',
    highlights: ['Moffat Road railroad grade', 'Trestle ruins', 'Needle\'s Eye Tunnel'],
  },
  {
    id: 'switzerland-trail', name: 'Switzerland Trail', match: 'Switzerland Trail', center: [40.03, -105.42],
    difficulty: 1, vehicles: ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'May – Nov', dispersed: false,
    description: 'Former narrow-gauge railroad grade in the foothills west of Boulder, with gentle grades and big views of the Indian Peaks.',
    highlights: ['Railroad grade', 'Indian Peaks views', 'Sugarloaf Mountain'],
  },
  {
    id: 'middle-st-vrain', name: 'Middle St. Vrain (Coney Flats)', match: 'Coney (Creek|Flats) Road', refMatch: '\\bFS 507\\b', center: [40.13, -105.55], radius: 0.06,
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Jun – Oct', dispersed: true,
    description: 'Rocky creekside trail toward the Indian Peaks Wilderness boundary at Coney Flats, with several water crossings and rock gardens.',
    highlights: ['Creek crossings', 'Coney Flats', 'Indian Peaks'],
  },
  {
    id: 'hackett-gulch', name: 'Hackett Gulch', match: 'Hackett', center: [39.12, -105.34],
    difficulty: 3, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Year-round (snow permitting)', dispersed: true,
    description: 'Steep, loose descent to the South Platte River in the Badger Flats / Tarryall area, followed by a river crossing. Climbing back out is the hard part.',
    highlights: ['South Platte crossing', 'Steep granite climbs'],
  },
  {
    id: 'rampart-range-road', name: 'Rampart Range Road', match: 'Rampart Range Road', center: [39.15, -105.0], radius: 0.3,
    // Camping here is designated numbered sites only (reservable on Recreation.gov,
    // "Rampart Range Recreation Area Designated Dispersed Camping"), not pull-off camping.
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'], season: 'May – Nov', dispersed: false,
    description: 'Long graded forest road between Sedalia and Woodland Park, the backbone of the Rampart Range motorized recreation area with hundreds of side trails. Camping along the road is limited to numbered designated sites, reservable on Recreation.gov — pulling off to camp elsewhere is not allowed.',
    highlights: ['OHV trail network', 'Devil\'s Head lookout', 'Front Range views'],
  },
  {
    id: 'phantom-canyon', name: 'Phantom Canyon Road', match: 'Phantom Canyon', center: [38.58, -105.11], radius: 0.18,
    difficulty: 1, vehicles: ['car', 'awd', 'suv', 'modified', 'sxs'], season: 'Year-round', dispersed: true,
    description: 'Gold Belt Tour Scenic Byway following an old railroad grade through a narrow canyon with tunnels and bridges between Cañon City and Victor.',
    highlights: ['Railroad tunnels', 'Gold Belt Byway', 'Victor & Cripple Creek'],
  },
  {
    id: 'shelf-road', name: 'Shelf Road', match: 'Shelf Road', center: [38.62, -105.22], radius: 0.18,
    difficulty: 1, vehicles: ['awd', 'suv', 'modified', 'sxs'], season: 'Year-round', dispersed: false,
    description: 'Historic stagecoach road on a narrow ledge above Fourmile Creek, passing the Shelf Road climbing area. Narrow but graded.',
    highlights: ['Shelf Road climbing area', 'Gold Belt Byway', 'Historic stage route'],
  },

  // ---------- Western Slope ----------
  {
    id: 'rattlesnake-canyon', name: 'Rattlesnake Canyon', match: 'Rattlesnake', center: [39.07, -108.82],
    difficulty: 2, vehicles: ['suv', 'modified', 'sxs', 'atv', 'moto'], season: 'Apr – Nov', dispersed: true,
    description: 'Desert route in the Black Ridge Canyons area leading to the second-largest concentration of natural arches in the country. Impassable when wet.',
    highlights: ['Natural arches', 'Desert canyons', 'Colorado National Monument views'],
  },
];
