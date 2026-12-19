"use strict"

// Needs map, the route panel. Loaded after app.js and built on its map, rows and helpers.
//
// From a start, a longest drive, a time in the field and a half of the day, it recommends up to
// three routes of hotspots that lie close together, draws the chosen route's stops as blue
// circles and lists each stop's birds with the hotspot they were reported at.
//
// For a trip of two to seven days it plans one route a day, each out from the start and back:
// no stop is visited on two days, each day's stops lie close together, and a bird counts once
// in the whole trip, so that each day goes for birds the days before it miss. Target species,
// when some are chosen, come before every other bird. The stops of a route, or of a day, are
// put in the order that drives least.
//
// Driving times come from a routing service while its switch is on: the page asks the local
// server, which asks a public Valhalla server (OpenStreetMap data) and keeps every answer on
// this computer. The service is sent positions only: the start, rounded here to two decimals
// (about a kilometre), and the stops. Routes never wait on it for long: the drives from the
// start are asked once for a start (one or two requests, and one or two more for stops over
// an hour away, which its matrix does not reach), the routes are drawn at once from what is
// known, and each route's legs are then confirmed with one request. A time the
// service has not given is estimated here from straight-line distance, scaled by what the
// service has answered nearby, and says "about". With the switch off nothing is sent: kept
// times are still used, and the rest are such estimates (water and mountains in the way are
// then not seen). No address service is ever asked. Personal locations and reports without a
// hotspot are left out: a recommended stop is always a public hotspot. The towns a start can be
// named by are in towns.js.

const PLAN_DEFAULTS = {
  startText: "",
  start: null,
  driveMinutes: 60,
  fieldHours: 3,
  halfDay: "morning",
  planOn: false,
  useRouter: true,
  preferFar: true,
  tripDays: 1,
  targets: [],
}
// How much one bird adds to a stop: its weight (its kind's, or see NOT_TARGET_FACTOR), times
// how well reported, how fresh and whether it has been seen in the chosen half of the day.
const KIND_WEIGHT = { lifer: 1, added: 0.7, rarity: 0.3 }
// A lifer or an added species that is a true rarity in its state (pastOf in app.js) weighs
// more, target or not: a mega TIER_WEIGHT.mega times, a rare bird TIER_WEIGHT.rare times. A
// bird regular there at some time of year weighs as usual, out of season or not. So a mega,
// even faintly reported, comes before a stop with three well reported plain lifers, and a well
// reported rare bird counts as much as those three.
const TIER_WEIGHT = { mega: 10, rare: 3, plain: 1 }
const RELIABILITY = { solid: 1, medium: 0.75, faint: 0.5 }
const FRESHNESS_LOST_A_DAY = 0.1
const LEAST_FRESHNESS = 0.4
const OTHER_HALF_FACTOR = 0.4
const NO_CLOCK_FACTOR = 0.7
// With target species chosen, a target weighs 1 whatever its kind, and any other bird this
// share of its usual weight: enough to choose between stops that add the same targets, and to
// fill the time and the days the targets leave free, but never enough to come before a stop
// that adds a target.
const NOT_TARGET_FACTOR = 1e-5
// With the switch for it on, a bird counts for more at a stop over NEAR_MINUTES from the
// start when it is not reported nearer: FAR_WEIGHT times with no report nearer, and less
// the better it is reported nearer. Stops within NEAR_MINUTES keep their plain values. Of
// two far routes worth about the same, the one that starts nearer wins: a route whose first
// stop is at the longest drive allowed counts FAR_START_COST less, one at NEAR_MINUTES in
// full. So with the switch off, or a longest drive of NEAR_MINUTES or less, nothing changes.
const NEAR_MINUTES = 45
const FAR_WEIGHT = 3
const FAR_START_COST = 0.15
// Hotspots within CLUSTER_KM of a better one make one stop with it.
const CLUSTER_KM = 3
const LEAST_CIRCLE_KM = 1.5
const CIRCLE_MARGIN_KM = 0.8
// A stop's circle covers its hotspots, and never looks smaller than this on the screen.
const LEAST_CIRCLE_PIXELS = 34
const EARTH_ROUND_METRES = 40075017
const MAX_HOP_MINUTES = 30
const STOP_MINUTES = 35
const MINUTES_A_BIRD = 8
const LONGEST_STOP_MINUTES = 75
const ROUTE_OPTIONS = 3
const ANCHORS_TRIED = 12
const BIRDS_LISTED = 8
const ROUTE_BLUE = "#1d6fe0"
// Every order of a route's stops is tried up to this many stops (see orderStops).
const MOST_ORDERED_STOPS = 8
// After a target is ticked or unticked, planning waits this long for the next tick.
const TARGETS_REPLAN_MS = 600
// Targets a plan leaves out are named up to this many, and the rest counted.
const NAMES_LISTED = 6
// The routing service. One matrix request holds at most 100 pairs of places, none over 150 km
// apart, and it gives no answer beyond about an hour's drive (BLANK_MEANS_OVER minutes is
// taken as the least such a drive can be).
const START_DECIMALS = 2
const FASTEST_KM_A_MINUTE = 110 / 60
const MATRIX_TARGETS = 90
const MATRIX_KM = 140
const MOST_STOPS_ASKED = 180
const BLANK_MEANS_OVER = 55
// Stops whose local estimate is over this many times the longest drive are not asked about.
const ASKED_UP_TO = 1.4
// A stop without an answer takes the service-to-estimate ratio of the nearest answered stop
// this close: what lies in the way of one stop mostly lies in the way of its neighbours.
const NEIGHBOUR_KM = 25
// Stops beyond the matrix's reach are asked about as round trips from the start, nine to a
// request: the most valuable ones, each standing for its neighbours.
const MOST_PROBES = 18
const PROBES_A_TRIP = 9
const LEAST_RATIOS = 5
const CHECK_ROUNDS = 5
const MOST_LEG_STOPS = 14
const SLOW_ANSWER_MS = 400
// While reports are still being read, the service is asked for new drives from the start at
// most this often. In between, and for the legs of routes, the kept times serve.
const LOADING_ASK_MS = 6000
const SERVICE_REST_MS = 2 * 60 * 1000
const DRIVE_NOTES = {
  service: "Driving times come from a public routing service (Valhalla, on OpenStreetMap " +
    "data, \u00a9 OpenStreetMap contributors) and are kept on this computer, so a start used " +
    "before plans at once. The service is sent the start, rounded to about a kilometre, and " +
    "the stops' positions, and nothing else. Its times assume free-flowing traffic. A time " +
    "that says \"about\" is a local estimate it has not confirmed.",
  local: "Nothing is sent to a routing service. Times it gave earlier, kept on this " +
    "computer, are still used. Any other time says \"about\": it is estimated from " +
    "straight-line distance, so water or mountains in the way are not seen.",
}

// The routes shown (on a trip, one a day), which is chosen, the rows they were drawn from, the
// birds at the stops within reach, and the names of the birds on show, by code.
const plan = {
  options: [],
  trip: false,
  chosen: 0,
  shown: [],
  rowsOfBird: new Map(),
  names: new Map(),
  reachable: new Set(),
  origin: null,
  byService: false,
  signature: "",
}
// Minutes from the routing service by pair of places (Infinity: no road), the pairs from the
// start that its matrix could not answer, the pairs the kept times did not hold, and how the
// service's times compare with the local estimate.
const driveKnown = new Map()
const matrixBlank = new Set()
const notKept = new Set()
const beingAsked = new Set()
let lastServiceAsk = 0
let calibration = 1
let planRun = 0
let serviceRestsUntil = 0
let serviceProblem = ""
let routeLayer = null
let startMarker = null
let pickingStart = false
let targetsSignature = ""
let replanTimer = 0

// ---------------------------------------------------------------- estimates

// Minutes by car between two points, from straight-line distance alone: roads run about 1.22
// times as long, and the average speed rises from town streets (38 km/h) towards highways
// (100 km/h) with the distance, plus five minutes to park. Against trips I know it is within
// about 15%.
function driveMinutes(first, second) {
  const straight = kilometresApart(first, second)
  const speed = 38 + 62 * (1 - Math.exp(-straight / 35))
  return 5 + 60 * 1.22 * straight / speed
}

function minutesText(minutes) {
  const rounded = Math.max(5, Math.round(minutes / 5) * 5)
  if (rounded < 60) {
    return `about ${rounded} min`
  }
  const hours = Math.floor(rounded / 60)
  const rest = rounded % 60
  return rest ? `about ${hours} h ${rest} min` : `about ${hours} h`
}

// ---------------------------------------------------------------- the routing service

// pointKey, asPoint and postJson are in conditions.js, which is loaded first.

function pairKey(first, second) {
  return `${pointKey(first)}|${pointKey(second)}`
}

// Where a stop is driven to: its best hotspot. The start is its own door.
function doorOf(place) {
  return place.door || place
}

// The start as the routing service sees it: rounded to about a kilometre.
function roundedStart(start) {
  const factor = 10 ** START_DECIMALS
  const lat = Math.round(start.lat * factor) / factor
  const lng = Math.round(start.lng * factor) / factor
  return { lat, lng }
}

// The service's minutes for a pair, asked in either direction, if it has given them.
function knownDrive(first, second) {
  const there = driveKnown.get(pairKey(doorOf(first), doorOf(second)))
  if (there !== undefined) {
    return there
  }
  return driveKnown.get(pairKey(doorOf(second), doorOf(first)))
}

// The local estimate for a pair the service has not answered. From the start it is scaled by
// what the service answered for the nearest stops, and is at least an hour for a stop its
// matrix could not reach. Between two stops it is at least the difference of their drives
// from the start, which no road can beat.
function estimateDrive(first, second) {
  const origin = plan.origin
  const straight = driveMinutes(doorOf(first), doorOf(second))
  if (first === origin || second === origin) {
    const stop = first === origin ? second : first
    const scaled = straight * (stop.startRatio || calibration)
    const blank = matrixBlank.has(pairKey(origin, doorOf(stop)))
    return blank ? Math.max(scaled, BLANK_MEANS_OVER) : scaled
  }
  const toFirst = knownDrive(origin, first)
  const toSecond = knownDrive(origin, second)
  if (toFirst === undefined || toSecond === undefined) {
    return straight * calibration
  }
  if (!Number.isFinite(toFirst) || !Number.isFinite(toSecond)) {
    return Infinity
  }
  return Math.max(straight * calibration, Math.abs(toFirst - toSecond))
}

// Minutes by car between two places, and whether the routing service gave them.
function driveTime(first, second) {
  const known = knownDrive(first, second)
  if (known !== undefined) {
    return { minutes: known, exact: true }
  }
  return { minutes: estimateDrive(first, second), exact: false }
}

function driveText(time) {
  if (!time.exact) {
    return minutesText(time.minutes)
  }
  const rounded = Math.max(1, Math.round(time.minutes))
  if (rounded < 60) {
    return `${rounded} min`
  }
  const hours = Math.floor(rounded / 60)
  const rest = rounded % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

// Ask for the drive from the start to the stops that could lie within reach, the most
// valuable first, in one or two requests sent together. With keptOnly the local server
// answers from its kept times and sends nothing. Returns whether anything was asked.
async function askFromStart(clusters, keptOnly) {
  const origin = plan.origin
  const longestEstimate = ASKED_UP_TO * settings.driveMinutes
  const wanted = clusters.filter((cluster) => {
    const door = doorOf(cluster)
    const key = pairKey(origin, door)
    if (driveKnown.has(key) || matrixBlank.has(key) || beingAsked.has(key)) {
      return false
    }
    if (keptOnly && notKept.has(key)) {
      return false
    }
    const near = kilometresApart(origin, door) <= MATRIX_KM
    return near && driveMinutes(origin, door) <= longestEstimate
  }).slice(0, MOST_STOPS_ASKED)
  const batches = []
  for (let first = 0; first < wanted.length; first += MATRIX_TARGETS) {
    batches.push(wanted.slice(first, first + MATRIX_TARGETS))
  }
  await Promise.all(batches.map(async (batch) => {
    const keys = batch.map((cluster) => pairKey(origin, doorOf(cluster)))
    const targets = batch.map((cluster) => asPoint(doorOf(cluster)))
    const body = { sources: [asPoint(origin)], targets, kept_only: keptOnly }
    keys.forEach((key) => beingAsked.add(key))
    try {
      const answer = await postJson("/api/drive-matrix", body)
      keys.forEach((key, index) => {
        const minutes = answer.minutes[0][index]
        if (minutes !== null) {
          driveKnown.set(key, minutes)
        } else if (keptOnly) {
          notKept.add(key)
        } else {
          matrixBlank.add(key)
        }
      })
    } finally {
      keys.forEach((key) => beingAsked.delete(key))
    }
  }))
  return wanted.length > 0
}

// Compare the service's times from the start with the local estimate: the middle ratio over
// all answered stops, and for each stop without an answer the ratio of the nearest answered
// stop within NEIGHBOUR_KM.
function learnFromStart(clusters) {
  const origin = plan.origin
  const answered = []
  for (const cluster of clusters) {
    const known = knownDrive(origin, cluster)
    if (known !== undefined && Number.isFinite(known) && known >= 10) {
      const ratio = known / driveMinutes(origin, doorOf(cluster))
      answered.push({ door: doorOf(cluster), ratio })
    }
  }
  calibration = 1
  if (answered.length >= LEAST_RATIOS) {
    const ratios = answered.map((item) => item.ratio).sort((first, second) => first - second)
    const middle = ratios[Math.floor(ratios.length / 2)]
    calibration = Math.min(2, Math.max(1 / ASKED_UP_TO, middle))
  }
  for (const cluster of clusters) {
    cluster.startRatio = calibration
    cluster.hasNeighbour = false
    if (knownDrive(origin, cluster) !== undefined) {
      continue
    }
    let nearestKm = NEIGHBOUR_KM
    for (const item of answered) {
      const km = kilometresApart(doorOf(cluster), item.door)
      if (km <= nearestKm) {
        nearestKm = km
        cluster.startRatio = Math.max(1 / ASKED_UP_TO, item.ratio)
        cluster.hasNeighbour = true
      }
    }
  }
}

// The stops the matrix could not reach (over about an hour away) that the estimate still
// puts within the longest drive, with no answered stop near them to learn from: ask for the
// drive to the most valuable of them, as round trips from the start (start, stop, start,
// stop, ...). A stop within NEIGHBOUR_KM of one already chosen is left to learn from it.
// Returns whether anything was asked.
async function askFarStops(clusters) {
  const origin = plan.origin
  const probes = []
  for (const cluster of clusters) {
    if (probes.length >= MOST_PROBES) {
      break
    }
    const door = doorOf(cluster)
    const unanswered = matrixBlank.has(pairKey(origin, door)) && !cluster.hasNeighbour &&
      knownDrive(origin, cluster) === undefined
    if (!unanswered || driveTime(origin, cluster).minutes > settings.driveMinutes) {
      continue
    }
    if (!probes.some((probe) => kilometresApart(doorOf(probe), door) <= NEIGHBOUR_KM)) {
      probes.push(cluster)
    }
  }
  const trips = []
  for (let first = 0; first < probes.length; first += PROBES_A_TRIP) {
    trips.push(probes.slice(first, first + PROBES_A_TRIP))
  }
  await Promise.all(trips.map(async (trip) => {
    const points = [asPoint(origin)]
    for (const cluster of trip) {
      points.push(asPoint(doorOf(cluster)), asPoint(origin))
    }
    const answer = await postJson("/api/drive-legs", { points })
    trip.forEach((cluster, index) => {
      const out = answer.minutes[2 * index]
      const back = answer.minutes[2 * index + 1]
      const door = doorOf(cluster)
      driveKnown.set(pairKey(origin, door), out === null ? Infinity : out)
      driveKnown.set(pairKey(door, origin), back === null ? Infinity : back)
    })
  }))
  return probes.length > 0
}

function legPlaces(route) {
  return [plan.origin].concat(route.stops, [plan.origin])
}

// Whether the service has given every leg of a route: out, each hop, and back.
function legsExact(route) {
  const places = legPlaces(route)
  return places.slice(1).every((place, index) => knownDrive(places[index], place) !== undefined)
}

// Ask for all the legs of one route in one request, and note them.
async function askLegs(route) {
  const places = legPlaces(route)
  const points = places.map((place) => asPoint(doorOf(place)))
  const answer = await postJson("/api/drive-legs", { points })
  answer.minutes.forEach((minutes, index) => {
    const key = pairKey(doorOf(places[index]), doorOf(places[index + 1]))
    driveKnown.set(key, minutes === null ? Infinity : minutes)
  })
}

function parseStart(text) {
  return placeFromText(text, "the start")
}

// Whether a bird's reports at a spot fall in the chosen half of the day.
function halfDayMatch(birdRows, half) {
  const timed = birdRows.filter((row) => row.hasClock)
  if (!timed.length) {
    return { factor: NO_CLOCK_FACTOR, note: "" }
  }
  const inMorning = timed.filter((row) => new Date(row.time).getHours() < 12).length
  const inHalf = half === "morning" ? inMorning : timed.length - inMorning
  if (inHalf > 0) {
    return { factor: 1, note: "" }
  }
  const seenIn = half === "morning" ? "afternoons" : "mornings"
  return { factor: OTHER_HALF_FACTOR, note: `${seenIn} only so far` }
}

// How well a bird's reports promise it at a spot: how well reported, how fresh and whether it
// has been seen in the chosen half of the day.
function birdStrength(entry) {
  const reliability = RELIABILITY[evidenceLevel(entry)]
  const daysOld = (Date.now() - entry.latest.time) / (24 * HOUR_MS)
  const freshness = Math.max(LEAST_FRESHNESS, 1 - FRESHNESS_LOST_A_DAY * daysOld)
  return reliability * freshness * entry.halfDay.factor
}

// A bird's weight: its kind's, or with targets chosen 1 for a target and next to nothing for
// any other bird (see NOT_TARGET_FACTOR), times its tier's (see TIER_WEIGHT).
function birdWeight(entry, targets) {
  const wanted = entry.kind === "lifer" || entry.kind === "added"
  const tier = wanted && entry.past ? TIER_WEIGHT[entry.past.tier] : 1
  if (!targets.size) {
    return KIND_WEIGHT[entry.kind] * tier
  }
  return (targets.has(entry.bird.code) ? 1 : KIND_WEIGHT[entry.kind] * NOT_TARGET_FACTOR) * tier
}

// ---------------------------------------------------------------- stops and routes

// The public hotspots within a straight distance of the start, each with its birds and a
// value. The distance is as far as the longest drive could reach on an open highway.
function spotsWithin(origin, longestKm, half) {
  const targets = new Set(settings.targets)
  const spots = new Map()
  const withinReach = new Map()
  for (const item of plan.shown) {
    const row = item.row
    if (row.personal || !row.locId) {
      continue
    }
    if (!withinReach.has(row.locId)) {
      withinReach.set(row.locId, kilometresApart(origin, row) <= longestKm)
    }
    if (!withinReach.get(row.locId)) {
      continue
    }
    if (!spots.has(row.locId)) {
      const place = { locId: row.locId, name: row.locName, lat: row.lat, lng: row.lng }
      spots.set(row.locId, { ...place, birds: new Map(), value: 0 })
    }
    const birds = spots.get(row.locId).birds
    if (!birds.has(item.bird.code)) {
      const entry = { bird: item.bird, kind: item.kind, latest: row, rows: [], past: null }
      birds.set(item.bird.code, entry)
    }
    const entry = birds.get(item.bird.code)
    entry.rows.push(row)
    entry.past = rarer(entry.past, pastOf(row))
    if (row.time > entry.latest.time) {
      entry.latest = row
    }
  }
  for (const spot of spots.values()) {
    for (const entry of spot.birds.values()) {
      entry.spot = spot
      Object.assign(entry, evidenceNear(spot, plan.rowsOfBird.get(entry.bird.code)))
      entry.halfDay = halfDayMatch(entry.rows, half)
      entry.target = targets.has(entry.bird.code)
      entry.strength = birdStrength(entry)
      entry.plainValue = birdWeight(entry, targets) * entry.strength
      entry.notNear = 0
      entry.value = entry.plainValue
      spot.value += entry.value
    }
  }
  return Array.from(spots.values())
}

// Group the spots into stops: the best spot not yet taken, with every free spot near it. A
// stop counts each bird once, at the spot where it is worth most.
function clusterSpots(spots) {
  const ordered = spots.slice().sort((first, second) => second.value - first.value)
  const taken = new Set()
  const clusters = []
  for (const seed of ordered) {
    if (taken.has(seed.locId)) {
      continue
    }
    const members = []
    for (const spot of ordered) {
      if (!taken.has(spot.locId) && kilometresApart(seed, spot) <= CLUSTER_KM) {
        members.push(spot)
        taken.add(spot.locId)
      }
    }
    const lat = members.reduce((sum, spot) => sum + spot.lat, 0) / members.length
    const lng = members.reduce((sum, spot) => sum + spot.lng, 0) / members.length
    const centre = { lat, lng }
    const reach = Math.max(...members.map((spot) => kilometresApart(centre, spot)))
    const birds = new Map()
    for (const spot of members) {
      for (const entry of spot.birds.values()) {
        const best = birds.get(entry.bird.code)
        if (!best || entry.value > best.value) {
          birds.set(entry.bird.code, entry)
        }
      }
    }
    let value = 0
    for (const entry of birds.values()) {
      value += entry.value
    }
    const radiusKm = Math.max(LEAST_CIRCLE_KM, reach + CIRCLE_MARGIN_KM)
    const door = { lat: seed.lat, lng: seed.lng }
    clusters.push({ name: seed.name, lat, lng, door, radiusKm, spots: members, birds, value })
  }
  return clusters
}

// Set each bird's value at each stop for the start in use (see NEAR_MINUTES), and each
// stop's value with it. notNear is 1 for a bird at a far stop with no report near the start,
// 0 for one as well reported near the start as can be, and 0 at every near stop.
function weighByDistance(clusters) {
  const nearStrength = new Map()
  for (const cluster of clusters) {
    cluster.startMinutes = driveTime(plan.origin, cluster).minutes
    if (cluster.startMinutes <= NEAR_MINUTES) {
      for (const [code, entry] of cluster.birds) {
        nearStrength.set(code, Math.max(entry.strength, nearStrength.get(code) || 0))
      }
    }
  }
  for (const cluster of clusters) {
    const far = settings.preferFar && cluster.startMinutes > NEAR_MINUTES
    cluster.value = 0
    for (const [code, entry] of cluster.birds) {
      entry.notNear = far ? 1 - (nearStrength.get(code) || 0) : 0
      entry.value = entry.plainValue * (1 + (FAR_WEIGHT - 1) * entry.notNear)
      cluster.value += entry.value
    }
  }
}

function byValue(first, second) {
  return second.value - first.value
}

function stopMinutes(cluster) {
  const extraBirds = Math.max(0, cluster.birds.size - 1)
  return Math.min(LONGEST_STOP_MINUTES, STOP_MINUTES + MINUTES_A_BIRD * extraBirds)
}

// What a stop adds to a route that already covers some birds: a bird counts once a route.
function gainOf(cluster, covered) {
  let gain = 0
  for (const [code, entry] of cluster.birds) {
    gain += Math.max(0, entry.value - (covered.get(code) || 0))
  }
  return gain
}

function cover(cluster, covered) {
  for (const [code, entry] of cluster.birds) {
    covered.set(code, Math.max(entry.value, covered.get(code) || 0))
  }
}

// From a first stop, keep adding the stop that adds most for the minutes it costs (the hop
// and the stay), while the hop is short and the time in the field allows. On a trip, a bird
// the days before have covered counts only for what a stop adds to it.
function buildRoute(anchor, clusters, fieldMinutes, tripCovered) {
  const stops = [anchor]
  const hops = [{ minutes: 0, exact: true }]
  const covered = new Map(tripCovered)
  let value = gainOf(anchor, covered)
  cover(anchor, covered)
  let minutes = stopMinutes(anchor)
  // No drive of MAX_HOP_MINUTES goes farther than this, even on an open highway.
  const hopKm = MAX_HOP_MINUTES * FASTEST_KM_A_MINUTE
  let adding = true
  while (adding) {
    const current = stops[stops.length - 1]
    let best = null
    for (const cluster of clusters) {
      if (stops.includes(cluster) || kilometresApart(doorOf(current), doorOf(cluster)) > hopKm) {
        continue
      }
      const hop = driveTime(current, cluster)
      const cost = hop.minutes + stopMinutes(cluster)
      if (hop.minutes > MAX_HOP_MINUTES || minutes + cost > fieldMinutes) {
        continue
      }
      const gain = gainOf(cluster, covered)
      if (gain > 0 && (!best || gain / cost > best.gain / best.cost)) {
        best = { cluster, hop, cost, gain }
      }
    }
    if (best) {
      stops.push(best.cluster)
      hops.push(best.hop)
      cover(best.cluster, covered)
      minutes += best.cost
      value += best.gain
    }
    adding = best !== null
  }
  return { stops, hops, minutes, value, covered }
}

// The stops within the longest drive of the start, on the best times known.
function reachable(clusters) {
  const longest = settings.driveMinutes
  return clusters.filter((cluster) => driveTime(plan.origin, cluster).minutes <= longest)
}

// How much less a route counts for starting far out (see FAR_START_COST).
function startCost(anchor) {
  if (!settings.preferFar || anchor.startMinutes <= NEAR_MINUTES) {
    return 0
  }
  const beyondNear = anchor.startMinutes - NEAR_MINUTES
  const farthestBeyond = Math.max(1, settings.driveMinutes - NEAR_MINUTES)
  return FAR_START_COST * Math.min(1, beyondNear / farthestBeyond)
}

// The best route among those that start at one of the stops that add most to the birds
// covered so far. Null when no stop adds anything.
function bestRoute(clusters, fieldMinutes, tripCovered) {
  const anchors = clusters.map((cluster) => ({ cluster, gain: gainOf(cluster, tripCovered) }))
    .filter((item) => item.gain > 0)
    .sort((first, second) => second.gain - first.gain)
    .slice(0, ANCHORS_TRIED)
  let best = null
  for (const { cluster: anchor } of anchors) {
    const route = buildRoute(anchor, clusters, fieldMinutes, tripCovered)
    route.score = route.value * (1 - startCost(anchor))
    if (!best || route.score > best.score) {
      best = route
    }
  }
  return best
}

// Put a route's stops in the order that drives least, out from the start and back, among the
// orders whose every hop stays within MAX_HOP_MINUTES and whose time in the field stays within
// the limit. The order the stops were added in always does, and stays unless another drives
// less. Every order is tried for up to MOST_ORDERED_STOPS stops; for more, a stretch of the
// route is turned round wherever that drives less.
function orderStops(route, fieldMinutes) {
  const count = route.stops.length
  if (count < 2) {
    return
  }
  // Minutes between every two places: 0 is the start, 1 to count the stops as added.
  const places = [plan.origin].concat(route.stops)
  const minutes = places.map((first) => places.map((second) => {
    return first === second ? 0 : driveTime(first, second).minutes
  }))
  const stays = route.stops.reduce((sum, stop) => sum + stopMinutes(stop), 0)
  const fits = (order) => {
    let hops = 0
    for (let index = 1; index < order.length; index += 1) {
      const hop = minutes[order[index - 1]][order[index]]
      if (hop > MAX_HOP_MINUTES) {
        return false
      }
      hops += hop
    }
    return stays + hops <= fieldMinutes
  }
  const driving = (order) => {
    let total = minutes[0][order[0]] + minutes[order[order.length - 1]][0]
    for (let index = 1; index < order.length; index += 1) {
      total += minutes[order[index - 1]][order[index]]
    }
    return total
  }
  let best = route.stops.map((stop, index) => index + 1)
  let bestDriving = driving(best)
  // Shorter by less than a minute does not count, so that equal orders keep the first.
  const shorter = (total) => total < bestDriving - 1
  if (count <= MOST_ORDERED_STOPS) {
    const order = []
    const used = new Set()
    const visit = (last, hops, drive) => {
      if (order.length === count) {
        if (shorter(drive + minutes[last][0])) {
          best = order.slice()
          bestDriving = drive + minutes[last][0]
        }
        return
      }
      for (let next = 1; next <= count; next += 1) {
        const leg = minutes[last][next]
        const hop = last === 0 ? 0 : leg
        if (used.has(next) || hop > MAX_HOP_MINUTES || stays + hops + hop > fieldMinutes ||
          !shorter(drive + leg)) {
          continue
        }
        used.add(next)
        order.push(next)
        visit(next, hops + hop, drive + leg)
        order.pop()
        used.delete(next)
      }
    }
    visit(0, 0, 0)
  } else {
    let turned = true
    while (turned) {
      turned = false
      for (let first = 0; first < count - 1; first += 1) {
        for (let last = first + 1; last < count; last += 1) {
          const middle = best.slice(first, last + 1).reverse()
          const candidate = best.slice(0, first).concat(middle, best.slice(last + 1))
          if (fits(candidate) && shorter(driving(candidate))) {
            best = candidate
            bestDriving = driving(candidate)
            turned = true
          }
        }
      }
    }
  }
  route.stops = best.map((index) => places[index])
  route.hops = route.stops.map((stop, index) => {
    return index === 0 ? { minutes: 0, exact: true } : driveTime(route.stops[index - 1], stop)
  })
  route.minutes = stays + route.hops.reduce((sum, hop) => sum + hop.minutes, 0)
}

// Up to three routes that share no stop, on the best times known.
function draftOptions(clusters) {
  const fieldMinutes = settings.fieldHours * 60
  const options = []
  weighByDistance(clusters)
  let remaining = reachable(clusters)
  while (options.length < ROUTE_OPTIONS && remaining.length) {
    const route = bestRoute(remaining, fieldMinutes, new Map())
    if (!route) {
      break
    }
    orderStops(route, fieldMinutes)
    options.push(route)
    const used = route.stops
    remaining = remaining.filter((cluster) => !used.includes(cluster))
  }
  return options
}

// A trip: day after day, the best route for the birds no day before it covers, among the
// stops no day before it visits. Each day grows from one stop by short hops, so its stops lie
// close together. Fewer days when no stop left adds a bird.
function draftTrip(clusters, days) {
  const fieldMinutes = settings.fieldHours * 60
  const trip = []
  weighByDistance(clusters)
  let remaining = reachable(clusters)
  let covered = new Map()
  while (trip.length < days && remaining.length) {
    const route = bestRoute(remaining, fieldMinutes, covered)
    if (!route) {
      break
    }
    orderStops(route, fieldMinutes)
    trip.push(route)
    covered = route.covered
    const used = route.stops
    remaining = remaining.filter((cluster) => !used.includes(cluster))
  }
  return trip
}

function draftPlan(clusters, trip) {
  return trip ? draftTrip(clusters, settings.tripDays) : draftOptions(clusters)
}

// The birds at the stops within the longest drive, by code.
function birdsWithinReach(clusters) {
  const birds = new Set()
  for (const cluster of reachable(clusters)) {
    for (const code of cluster.birds.keys()) {
      birds.add(code)
    }
  }
  return birds
}

function say(text) {
  byId("routeStatus").textContent = text
}

// A few words that change when the routes, their birds or any time shown for them change.
function signatureOf(options) {
  const parts = options.map((route) => {
    const places = legPlaces(route)
    const legs = places.slice(1).map((place, index) => {
      return driveText(driveTime(places[index], place))
    })
    const stops = route.stops.map((stop) => {
      return `${pointKey(doorOf(stop))}:${stop.birds.size}:${stop.value.toFixed(2)}`
    })
    return `${stops.join(">")}/${legs.join(",")}`
  })
  return `${pointKey(plan.origin || { lat: 0, lng: 0 })}#${parts.join(";")}`
}

// Put routes on the page (on a trip, one a day), unless the same routes with the same times
// and targets are there already.
function showOptions(options, fitMap, message, trip) {
  say(message)
  const kind = trip ? "trip" : "routes"
  const signature = `${kind}|${settings.targets.join(",")}|${signatureOf(options)}`
  if (signature === plan.signature) {
    return
  }
  plan.signature = signature
  plan.options = options
  plan.trip = trip
  if (plan.chosen >= options.length) {
    plan.chosen = 0
  }
  drawPlan(fitMap ? "plan" : null)
}

function closingMessage(options, trip) {
  if (loading && options.length) {
    return "Reports are still being read: these routes may change."
  }
  if (loading) {
    return "Reports are still being read: routes follow as they come in."
  }
  let message = ""
  if (settings.useRouter && !plan.byService) {
    message = `The routing service did not answer (${serviceProblem}): times that say ` +
      "\"about\" are estimates. It is asked again in two minutes. "
  }
  if (!options.length) {
    message += `No hotspot with a wanted bird within ${minutesText(settings.driveMinutes)} ` +
      "of the start. Try a longer drive, more days of reports or more kinds of birds."
  } else if (trip && options.length < settings.tripDays) {
    const free = settings.tripDays - options.length
    const days = options.length === 1 ? "1 day" : `${options.length} days`
    message += `Every bird within reach fits in ${days}, so ` +
      `${free === 1 ? "the last day is" : `the last ${free} days are`} free.`
  }
  return message.trim()
}

// Recommend routes. They are drafted at once from the times known, and shown. The routing
// service, when it is in use, is asked first for the drives from the start (once for a start
// and a stop) and, when the reports are all in, for the legs of each route shown, after which
// the routes are drafted again in case a leg turned out longer than its estimate.
async function recommend(fitMap) {
  planRun += 1
  const run = planRun
  const start = settings.start
  const trip = settings.tripDays > 1
  if (!start) {
    plan.origin = null
    plan.reachable = new Set()
    showOptions([], false, "Set a start first: a town from the list, latitude and " +
      "longitude, or a point picked on the map.", trip)
    return
  }
  plan.origin = roundedStart(start)
  plan.byService = settings.useRouter && Date.now() >= serviceRestsUntil
  const longestKm = settings.driveMinutes * FASTEST_KM_A_MINUTE
  const spots = spotsWithin(plan.origin, longestKm, settings.halfDay)
  const clusters = clusterSpots(spots)
  // The stops worth most come first: they are the ones the routing service is asked about.
  weighByDistance(clusters)
  clusters.sort(byValue)
  const longSinceAsked = Date.now() - lastServiceAsk > LOADING_ASK_MS
  const askService = plan.byService && (!loading || longSinceAsked)
  if (askService) {
    lastServiceAsk = Date.now()
  }
  let problem = ""
  const slowAnswer = setTimeout(() => {
    if (run === planRun && askService) {
      say("Asking the routing service for driving times from the start…")
    }
  }, SLOW_ANSWER_MS)
  try {
    await askFromStart(clusters, !askService)
    if (askService && run === planRun) {
      learnFromStart(clusters)
      await askFarStops(clusters)
    }
  } catch (error) {
    problem = error.message
  }
  clearTimeout(slowAnswer)
  if (run !== planRun) {
    return
  }
  learnFromStart(clusters)
  let options = draftPlan(clusters, trip)
  plan.reachable = birdsWithinReach(clusters)
  const checkLegs = askService && !loading && !problem
  for (let round = 0; checkLegs && !problem && round < CHECK_ROUNDS; round += 1) {
    const unsure = options.filter((route) => {
      return route.stops.length <= MOST_LEG_STOPS && !legsExact(route)
    })
    if (!unsure.length) {
      break
    }
    showOptions(options, fitMap, "Checking the drives between stops…", trip)
    try {
      await Promise.all(unsure.map(askLegs))
    } catch (error) {
      problem = error.message
    }
    if (run !== planRun) {
      return
    }
    learnFromStart(clusters)
    options = draftPlan(clusters, trip)
    plan.reachable = birdsWithinReach(clusters)
  }
  if (problem && askService) {
    serviceProblem = problem
    serviceRestsUntil = Date.now() + SERVICE_REST_MS
    plan.byService = false
  }
  showOptions(options, fitMap, closingMessage(options, trip), trip)
}

// ---------------------------------------------------------------- drawing

function drawStart() {
  if (startMarker) {
    startMarker.remove()
    startMarker = null
  }
  if (!settings.start) {
    return
  }
  const icon = L.divIcon({ className: "start-pin", html: "S", iconSize: [24, 24] })
  const options = { icon, draggable: true, title: "Start: drag to move", zIndexOffset: 1000 }
  startMarker = L.marker([settings.start.lat, settings.start.lng], options).addTo(map)
  startMarker.on("dragend", () => {
    const position = startMarker.getLatLng()
    setStart({ lat: position.lat, lng: position.lng, label: "the start" }, true)
  })
}

// Draw the plan and list it. fit "plan" fits the map to the whole plan (on a trip, every day),
// "chosen" to the chosen route or day alone.
function drawPlan(fit) {
  const route = plan.options[plan.chosen]
  if (route && fit) {
    fitToRoutes(fit === "plan" && plan.trip ? plan.options : [route])
  }
  drawRoute()
  byId("clearRoute").hidden = !settings.planOn
  checkStops()
  listPlan()
}

// The day a route is for: on a trip, the first day and then one day more for each day before
// it; otherwise the day chosen.
function dayOfRoute(index) {
  if (!plan.trip) {
    return planDay()
  }
  const date = dateOfStamp(planDay())
  date.setDate(date.getDate() + index)
  return dayStamp(date)
}

// Read rain, wind and tide at the chosen route's stops, for its day, and list the route again
// when they have come.
async function checkStops() {
  const route = plan.options[plan.chosen]
  const day = dayOfRoute(plan.chosen)
  if (!route || !conditionsReach(day)) {
    return
  }
  const asked = await askConditions(route.stops.map(doorOf), day)
  if (asked) {
    listPlan()
  }
}

// The chosen route on the map: a dashed line from the start through the stops and a numbered
// blue circle on each stop. On a trip, the other days' stops are fainter circles marked with
// their day. Drawn again after each zoom, to keep the circles' least size.
function drawRoute() {
  routeLayer.clearLayers()
  const route = plan.options[plan.chosen]
  if (!route) {
    return
  }
  const zoomScale = 2 ** (map.getZoom() + 8)
  const radiusOf = (stop) => {
    const metresAPixel = EARTH_ROUND_METRES * Math.cos(stop.lat * Math.PI / 180) / zoomScale
    return Math.max(stop.radiusKm * 1000, LEAST_CIRCLE_PIXELS * metresAPixel)
  }
  const start = settings.start
  const path = [[start.lat, start.lng]].concat(route.stops.map((stop) => [stop.lat, stop.lng]))
  const line = L.polyline(path, {
    renderer: pinRenderer,
    color: ROUTE_BLUE,
    weight: 2.5,
    opacity: 0.85,
    dashArray: "7 7",
    interactive: false,
  }).addTo(routeLayer)
  line.bringToBack()
  route.stops.forEach((stop, index) => {
    const circle = L.circle([stop.lat, stop.lng], {
      renderer: pinRenderer,
      radius: radiusOf(stop),
      color: ROUTE_BLUE,
      weight: 2.5,
      fillColor: ROUTE_BLUE,
      fillOpacity: 0.22,
      interactive: false,
    }).addTo(routeLayer)
    circle.bringToBack()
    const label = { permanent: true, direction: "center", className: "stop-number" }
    circle.bindTooltip(String(index + 1), label)
  })
  if (!plan.trip) {
    return
  }
  // Drawn last and sent to the back, so that they stay under the chosen day.
  plan.options.forEach((day, dayIndex) => {
    if (dayIndex === plan.chosen) {
      return
    }
    for (const stop of day.stops) {
      const circle = L.circle([stop.lat, stop.lng], {
        renderer: pinRenderer,
        radius: radiusOf(stop),
        color: ROUTE_BLUE,
        weight: 1.5,
        opacity: 0.6,
        fillColor: ROUTE_BLUE,
        fillOpacity: 0.07,
        interactive: false,
      }).addTo(routeLayer)
      circle.bringToBack()
      const label = { permanent: true, direction: "center", className: "day-number" }
      circle.bindTooltip(`D${dayIndex + 1}`, label)
    }
  })
}

function stopBounds(stop) {
  return L.latLng(stop.lat, stop.lng).toBounds(2000 * stop.radiusKm)
}

function fitToRoutes(routes) {
  const bounds = L.latLngBounds([[settings.start.lat, settings.start.lng]])
  for (const route of routes) {
    for (const stop of route.stops) {
      bounds.extend(stopBounds(stop))
    }
  }
  map.fitBounds(bounds.pad(0.1), fitPadding())
}

// The birds at the stops of the days before a day of the trip, by code, each with the first
// day that has it.
function earlierBirds(dayIndex) {
  const earlier = new Map()
  plan.options.slice(0, dayIndex).forEach((route, index) => {
    for (const stop of route.stops) {
      for (const code of stop.birds.keys()) {
        if (!earlier.has(code)) {
          earlier.set(code, index + 1)
        }
      }
    }
  })
  return earlier
}

// The birds of some routes, each counted once, leaving out those in earlier: targets, then
// each kind.
function countsText(routes, earlier) {
  const counts = { lifer: 0, added: 0, rarity: 0 }
  let targets = 0
  let megas = 0
  let notNear = 0
  const seen = new Set(earlier ? earlier.keys() : [])
  for (const route of routes) {
    for (const stop of route.stops) {
      for (const [code, entry] of stop.birds) {
        if (!seen.has(code)) {
          seen.add(code)
          counts[entry.kind] += 1
          targets += entry.target ? 1 : 0
          megas += isMega(entry) ? 1 : 0
          notNear += entry.notNear === 1 ? 1 : 0
        }
      }
    }
  }
  const parts = []
  if (megas) {
    parts.push(megas === 1 ? "1 mega" : `${megas} megas`)
  }
  if (targets) {
    parts.push(targets === 1 ? "1 target" : `${targets} targets`)
  }
  if (counts.lifer) {
    parts.push(counts.lifer === 1 ? "1 lifer" : `${counts.lifer} lifers`)
  }
  if (counts.added) {
    parts.push(`${counts.added} added`)
  }
  if (counts.rarity) {
    parts.push(`${counts.rarity} rare`)
  }
  if (notNear) {
    parts.push(`${notNear} not reported near the start`)
  }
  return parts.join(", ")
}

// Minutes at the wheel on a route: out from the start, between the stops, and back.
function drivingOf(route) {
  const places = legPlaces(route)
  let minutes = 0
  for (let index = 1; index < places.length; index += 1) {
    minutes += driveTime(places[index - 1], places[index]).minutes
  }
  return minutes
}

// How the targets fare on some routes: how many they cover and, of the others, which no stop
// within reach has and which found no room.
function targetsText(routes) {
  const covered = new Set()
  for (const route of routes) {
    for (const stop of route.stops) {
      for (const code of stop.birds.keys()) {
        covered.add(code)
      }
    }
  }
  const missed = settings.targets.filter((code) => !covered.has(code))
  const planned = settings.targets.length - missed.length
  const where = plan.trip ? "planned" : "on this route"
  const parts = [`Targets: ${planned} of ${settings.targets.length} ${where}.`]
  const away = missed.filter((code) => !plan.reachable.has(code))
  const unfit = missed.filter((code) => plan.reachable.has(code))
  if (away.length) {
    parts.push(`Not within reach: ${namesText(away)}.`)
  }
  if (unfit.length) {
    parts.push(`${plan.trip ? "No room for" : "Not on it"}: ${namesText(unfit)}.`)
  }
  return parts.join(" ")
}

// A trip in a few lines: its days, stops and birds, its driving, and its targets.
function tripSummary() {
  const routes = plan.options
  const box = element("div", "trip-summary")
  const stops = routes.reduce((sum, route) => sum + route.stops.length, 0)
  const species = new Set()
  for (const route of routes) {
    for (const stop of route.stops) {
      for (const code of stop.birds.keys()) {
        species.add(code)
      }
    }
  }
  const days = routes.length === 1 ? "1 day" : `${routes.length} days`
  const stopWords = stops === 1 ? "1 stop" : `${stops} stops`
  box.append(element("strong", "", `${days}, ${stopWords}, ${species.size} species`))
  box.append(element("span", "", `${countsText(routes)}.`))
  const driving = routes.reduce((sum, route) => sum + drivingOf(route), 0)
  box.append(element("span", "", `Driving: ${minutesText(driving)} in all.`))
  if (settings.targets.length) {
    box.append(element("span", "", targetsText(routes)))
  }
  return box
}

// What the chosen route says about rain, wind and tide on its day.
function conditionsNote(day) {
  if (conditionsReach(day)) {
    return `${conditionsHeading(day, settings.halfDay)}:`
  }
  const date = WEEKDAY_FORMAT.format(dateOfStamp(day))
  return `No rain, wind or tide yet for ${date}: they are read up to ` +
    `${CONDITIONS_DAYS_AHEAD} days ahead.`
}

function listPlan() {
  const list = byId("routeList")
  list.replaceChildren()
  if (plan.trip && plan.options.length) {
    list.append(tripSummary())
  }
  plan.options.forEach((route, optionIndex) => {
    const chosen = optionIndex === plan.chosen
    const day = dayOfRoute(optionIndex)
    const box = element("div", chosen ? "option chosen" : "option")
    const head = element("button", "option-head")
    head.type = "button"
    head.setAttribute("aria-expanded", String(chosen))
    const stops = route.stops.length === 1 ? "1 stop" : `${route.stops.length} stops`
    const title = plan.trip ? `Day ${optionIndex + 1}` : `Route ${optionIndex + 1}`
    const when = plan.trip ? `${WEEKDAY_FORMAT.format(dateOfStamp(day))} · ` : ""
    // A later day of a trip counts the birds it adds; those an earlier day has, apart.
    const earlier = plan.trip ? earlierBirds(optionIndex) : new Map()
    let birds = countsText([route])
    if (earlier.size) {
      const fresh = countsText([route], earlier)
      const again = new Set()
      for (const stop of route.stops) {
        for (const code of stop.birds.keys()) {
          if (earlier.has(code)) {
            again.add(code)
          }
        }
      }
      birds = fresh ? `new: ${fresh}` : "no new species"
      if (again.size) {
        birds += ` · ${again.size} also on earlier days`
      }
    }
    head.append(element("strong", "", title))
    head.append(element("span", "hint", `${when}${stops} · ${birds}`))
    head.addEventListener("click", () => {
      plan.chosen = optionIndex
      drawPlan("chosen")
    })
    box.append(head)
    if (chosen) {
      if (!plan.trip && settings.targets.length) {
        box.append(element("p", "note", targetsText([route])))
      }
      box.append(element("p", "note", conditionsNote(day)))
      box.append(stopsList(route, day, earlier))
      const back = driveTime(route.stops[route.stops.length - 1], plan.origin)
      const foot = `In the field ${minutesText(route.minutes)}, stops and hops together. ` +
        `Back to the start: ${driveText(back)}.`
      box.append(element("p", "note", foot))
    }
    list.append(box)
  })
}

// A route's stops, each with its drive, its stay, its rain, wind and tide, and its birds: on a
// trip, those new to it first, and those an earlier day has marked with that day.
function stopsList(route, day, earlier) {
  const list = element("ol", "stops")
  route.stops.forEach((stop, index) => {
    const item = element("li", "stop")
    const head = element("button", "stop-head")
    head.type = "button"
    head.append(element("span", "stop-badge", String(index + 1)))
    const nearby = stop.spots.length > 1 ? ` and ${stop.spots.length - 1} nearby` : ""
    head.append(element("span", "stop-name", stop.name + nearby))
    let drive = `${driveText(driveTime(plan.origin, stop))} from the start`
    if (index > 0) {
      drive = `then ${driveText(route.hops[index])}`
    }
    head.append(element("span", "hint", `${drive} · stay ${minutesText(stopMinutes(stop))}`))
    head.addEventListener("click", () => {
      map.fitBounds(stopBounds(stop).pad(0.15), fitPadding())
    })
    item.append(head)
    const conditions = conditionsReach(day) ?
      conditionsBlock(doorOf(stop), day, settings.halfDay) : null
    if (conditions) {
      item.append(conditions)
    }
    const entries = Array.from(stop.birds.values())
    entries.sort((first, second) => {
      const again = earlier.has(first.bird.code) - earlier.has(second.bird.code)
      return again || second.value - first.value
    })
    const birds = element("ul", "stop-birds")
    for (const entry of entries.slice(0, BIRDS_LISTED)) {
      birds.append(birdLine(entry, earlier.get(entry.bird.code)))
    }
    if (entries.length > BIRDS_LISTED) {
      birds.append(element("li", "hint", `and ${entries.length - BIRDS_LISTED} more species`))
    }
    item.append(birds)
    list.append(item)
  })
  return list
}

function birdLine(entry, earlierDay) {
  const line = element("li")
  const glyph = element("span", "glyph")
  glyph.innerHTML = pinSvg(entry.kind, { size: 14 })
  const words = element("span")
  words.append(element("strong", "", entry.bird.name))
  const rarity = rarityTag(entry)
  if (rarity) {
    words.append(rarity)
  }
  if (entry.target) {
    words.append(element("span", "tag", "target"))
  }
  words.append(` at ${entry.spot.name}`)
  const details = []
  if (entry.latest.count) {
    details.push(`× ${entry.latest.count}`)
  }
  details.push(whenText(entry.latest))
  if (entry.checklists > 1) {
    details.push(evidenceText(entry))
  }
  if (entry.halfDay.note) {
    details.push(entry.halfDay.note)
  }
  if (entry.notNear === 1) {
    details.push(`none within ${NEAR_MINUTES} min of the start`)
  }
  if (earlierDay) {
    details.push(`also day ${earlierDay}`)
  }
  words.append(element("span", "hint", ` ${details.join(" · ")}`))
  line.append(glyph, words)
  return line
}

// ---------------------------------------------------------------- target species

// The species a route could go for, by code, each with its kind and its hotspots: those
// reported at a public hotspot within reach of the start (as far as the longest drive could go
// on an open highway), or anywhere on the map while no start is set.
function targetCandidates() {
  const origin = settings.start ? roundedStart(settings.start) : null
  const longestKm = settings.driveMinutes * FASTEST_KM_A_MINUTE
  const birds = new Map()
  for (const item of plan.shown) {
    const row = item.row
    if (row.personal || !row.locId || (origin && kilometresApart(origin, row) > longestKm)) {
      continue
    }
    if (!birds.has(item.bird.code)) {
      const entry = { bird: item.bird, kind: item.kind, places: new Set(), past: null }
      birds.set(item.bird.code, entry)
    }
    const entry = birds.get(item.bird.code)
    entry.places.add(row.locId)
    entry.past = rarer(entry.past, pastOf(row))
  }
  return birds
}

function birdName(code) {
  const taxon = taxa.get(code)
  return plan.names.get(code) || (taxon ? taxon.name : code)
}

function namesText(codes) {
  const names = codes.slice(0, NAMES_LISTED).map(birdName)
  if (codes.length > NAMES_LISTED) {
    names.push(`and ${codes.length - NAMES_LISTED} more`)
  }
  return names.join(", ")
}

// The species to tick, by kind and name, and under them the targets chosen that are not within
// reach. The list is built again only when its species or their hotspots change, so that a
// tick keeps its place.
function drawTargets() {
  const candidates = targetCandidates()
  showTargetsSummary(candidates)
  const away = settings.targets.filter((code) => !candidates.has(code))
  const parts = Array.from(candidates.values(), (entry) => {
    return `${entry.bird.code}:${entry.places.size}:${tierRank(entry)}`
  })
  const signature = `${parts.sort().join(",")}|${away.join(",")}|${Boolean(settings.start)}`
  if (signature === targetsSignature) {
    return
  }
  targetsSignature = signature
  const list = byId("targetList")
  const scrolled = list.scrollTop
  list.replaceChildren()
  for (const kind of Object.keys(KINDS)) {
    const entries = Array.from(candidates.values()).filter((entry) => entry.kind === kind)
    if (!entries.length) {
      continue
    }
    entries.sort((first, second) => {
      return tierRank(first) - tierRank(second) || first.bird.name.localeCompare(second.bird.name)
    })
    const heading = element("div", "group")
    const glyph = element("span", "glyph")
    glyph.innerHTML = pinSvg(kind, { size: 12 })
    heading.append(glyph, `${KINDS[kind].title} (${entries.length})`)
    list.append(heading)
    for (const entry of entries) {
      const hotspots = entry.places.size === 1 ? "1 hotspot" : `${entry.places.size} hotspots`
      list.append(targetLine(entry.bird.code, entry.bird.name, hotspots, rarityTag(entry)))
    }
  }
  if (away.length) {
    list.append(element("div", "group", `Chosen, not within reach (${away.length})`))
    for (const code of away) {
      list.append(targetLine(code, birdName(code), ""))
    }
  }
  if (!list.childElementCount) {
    const empty = settings.start ? "No species reported at a hotspot within reach of the start." :
      "No species reported at a hotspot yet."
    list.append(element("div", "empty", empty))
  }
  list.scrollTop = scrolled
}

// A target's line: its tick, its name with its tag (rarityTag in app.js), if any, and a hint.
function targetLine(code, name, hint, tag) {
  const line = element("label", "target")
  const box = element("input")
  box.type = "checkbox"
  box.value = code
  box.checked = settings.targets.includes(code)
  box.addEventListener("change", () => tickTarget(code, box.checked))
  const words = element("span", "name", name)
  if (tag) {
    words.append(tag)
  }
  line.append(box, words, element("span", "hint", hint))
  return line
}

// The tick before a species in the list on the left, which makes it a target as the tick in
// the route panel does: any species on show, within reach of the start or not.
function addListTick(line, entry) {
  const code = entry.bird.code
  const box = element("input", "pick")
  box.type = "checkbox"
  box.value = code
  box.checked = settings.targets.includes(code)
  box.title = "A target for the route panel"
  box.setAttribute("aria-label", `${entry.bird.name}: a target for the route panel`)
  box.addEventListener("change", () => tickTarget(code, box.checked))
  line.prepend(box)
}

function tickTarget(code, ticked) {
  const targets = settings.targets.filter((other) => other !== code)
  if (ticked) {
    targets.push(code)
  }
  setTargets(targets)
}

// Over the list on the left: the targets by name, or how to choose some, and buttons to tick
// every species listed, to untick every target and to plan around them. A button with
// nothing to do is greyed out.
function showListTargets() {
  const count = settings.targets.length
  const text = count ? `${count === 1 ? "1 target" : `${count} targets`}: ` +
    `${namesText(settings.targets)}.` : "Tick species to plan a route or a trip around them."
  byId("listTargetsText").textContent = text
  const boxes = Array.from(byId("speciesList").querySelectorAll("input.pick"))
  byId("selectListTargets").disabled = boxes.every((box) => box.checked)
  byId("clearListTargets").disabled = !count
  byId("planTargets").hidden = !count
}

function showTargetsSummary(candidates) {
  const chosen = settings.targets.length
  const away = settings.targets.filter((code) => !candidates.has(code)).length
  let text = "none: every bird counts"
  if (chosen && chosen === candidates.size && !away) {
    text = `all ${chosen}`
  } else if (chosen) {
    text = away ? `${chosen} chosen, ${away} not within reach` : `${chosen} chosen`
  }
  byId("targetsSummary").textContent = text
}

// Keep the targets chosen, tick their boxes in both lists, and plan again once the ticking
// pauses.
function setTargets(codes) {
  settings.targets = codes
  saveSettings()
  const chosen = new Set(codes)
  for (const box of document.querySelectorAll("#targetList input, #speciesList input.pick")) {
    box.checked = chosen.has(box.value)
  }
  drawTargets()
  showListTargets()
  clearTimeout(replanTimer)
  replanTimer = setTimeout(() => {
    if (settings.planOn) {
      recommend(false)
    }
  }, TARGETS_REPLAN_MS)
}

// ---------------------------------------------------------------- controls

function setStart(start, replan) {
  settings.start = start
  if (start && start.label === "the start") {
    settings.startText = `${start.lat.toFixed(4)}, ${start.lng.toFixed(4)}`
    byId("startText").value = settings.startText
  }
  saveSettings()
  drawStart()
  drawTargets()
  if (replan && settings.planOn) {
    recommend(false)
  }
}

function showPlanButton() {
  const days = settings.tripDays
  byId("planRoute").textContent = days > 1 ? `Plan ${days} days` : "Recommend routes"
}

function readStartText() {
  const text = byId("startText").value
  settings.startText = text
  const start = parseStart(text)
  if (start || !text.trim()) {
    setStart(start, true)
    return true
  }
  saveSettings()
  byId("routeStatus").textContent = "Start not recognised: choose a town from the list, " +
    "type latitude, longitude, or pick a point on the map."
  return false
}

// Plan from the start in its field, and plan again from then on as things change.
function planNow() {
  if (readStartText()) {
    clearTimeout(replanTimer)
    settings.planOn = true
    saveSettings()
    recommend(true)
  }
}

function showDriveNote() {
  byId("driveNote").textContent = settings.useRouter ? DRIVE_NOTES.service : DRIVE_NOTES.local
}

function stopPicking() {
  pickingStart = false
  byId("map").classList.remove("picking")
  byId("pickStart").textContent = "Pick on map"
}

// The start where this device is. The browser asks once whether the page may know it, and
// tells it only on a page opened as https or on this computer. The position stays in this
// browser, as a start typed in does, and the routing service gets it rounded to about a
// kilometre, as any start.
function startFromLocation() {
  const button = byId("hereStart")
  const status = byId("routeStatus")
  if (!navigator.geolocation || !window.isSecureContext) {
    status.textContent = "The browser gives the page your location only when it is opened " +
      "as https (through Tailscale on a phone) or as localhost on this computer."
    return
  }
  const done = () => {
    button.disabled = false
    button.textContent = "My location"
  }
  button.disabled = true
  button.textContent = "Finding you…"
  navigator.geolocation.getCurrentPosition((found) => {
    done()
    stopPicking()
    status.textContent = ""
    const start = { lat: found.coords.latitude, lng: found.coords.longitude, label: "the start" }
    setStart(start, true)
    if (!settings.planOn) {
      map.fitBounds(L.latLng(start.lat, start.lng).toBounds(30000), fitPadding())
    }
  }, (problem) => {
    done()
    status.textContent = problem.code === problem.PERMISSION_DENIED ?
      "Your location is not allowed for this page: allow it in the browser's settings, or " +
      "type or pick the start." :
      "Your location could not be found: try again, or type or pick the start."
  }, { timeout: 20000, maximumAge: 120000 })
}

function wirePlanner() {
  for (const [name, value] of Object.entries(PLAN_DEFAULTS)) {
    if (settings[name] === undefined) {
      settings[name] = value
    }
  }
  routeLayer = L.layerGroup().addTo(map)
  map.on("zoomend", drawRoute)
  // The list of towns under the start's field is filled by app.js, which shares it.
  byId("startText").value = settings.startText
  byId("startText").addEventListener("change", readStartText)
  // On a phone the sheet gives the whole map to the pick, and comes back once it is made.
  byId("pickStart").addEventListener("click", () => {
    if (pickingStart) {
      stopPicking()
      return
    }
    pickingStart = true
    byId("map").classList.add("picking")
    byId("pickStart").textContent = PHONE.matches ? "Tap the map…" : "Click the map…"
    if (PHONE.matches) {
      showSheet("")
    }
  })
  map.on("click", (event) => {
    if (pickingStart) {
      stopPicking()
      setStart({ lat: event.latlng.lat, lng: event.latlng.lng, label: "the start" }, true)
      if (PHONE.matches) {
        showSheet("planner")
      }
    }
  })
  byId("hereStart").addEventListener("click", startFromLocation)
  for (const name of ["driveMinutes", "fieldHours"]) {
    const select = byId(name)
    select.value = String(settings[name])
    select.addEventListener("change", () => {
      settings[name] = Number(select.value)
      saveSettings()
      drawTargets()
      if (settings.planOn) {
        recommend(false)
      }
    })
  }
  const tripDays = byId("tripDays")
  tripDays.value = String(settings.tripDays)
  showPlanButton()
  tripDays.addEventListener("change", () => {
    settings.tripDays = Number(tripDays.value)
    saveSettings()
    showPlanButton()
    if (settings.planOn) {
      recommend(true)
    }
  })
  byId("selectAllTargets").addEventListener("click", () => {
    const codes = new Set(settings.targets)
    for (const code of targetCandidates().keys()) {
      codes.add(code)
    }
    setTargets(Array.from(codes))
  })
  byId("clearTargets").addEventListener("click", () => {
    setTargets([])
  })
  listLineListeners.push(addListTick)
  // From the list on the left: open the route panel (on a phone, its sheet in place of the
  // list's) and plan.
  byId("planTargets").addEventListener("click", () => {
    byId("plannerBox").open = true
    showSheet("planner")
    planNow()
    if (!settings.start) {
      byId("startText").focus()
    }
  })
  // Every species the list shows: all those on show, or those a search has found.
  byId("selectListTargets").addEventListener("click", () => {
    const codes = new Set(settings.targets)
    for (const box of byId("speciesList").querySelectorAll("input.pick")) {
      codes.add(box.value)
    }
    setTargets(Array.from(codes))
  })
  byId("clearListTargets").addEventListener("click", () => {
    setTargets([])
  })
  for (const button of byId("halfDay").querySelectorAll("button")) {
    button.setAttribute("aria-checked", String(button.dataset.half === settings.halfDay))
    button.addEventListener("click", () => {
      settings.halfDay = button.dataset.half
      for (const other of byId("halfDay").querySelectorAll("button")) {
        other.setAttribute("aria-checked", String(other === button))
      }
      saveSettings()
      if (settings.planOn) {
        recommend(false)
      }
    })
  }
  const preferFar = byId("preferFar")
  preferFar.checked = settings.preferFar
  preferFar.addEventListener("change", () => {
    settings.preferFar = preferFar.checked
    saveSettings()
    if (settings.planOn) {
      recommend(false)
    }
  })
  const useRouter = byId("useRouter")
  useRouter.checked = settings.useRouter
  showDriveNote()
  useRouter.addEventListener("change", () => {
    settings.useRouter = useRouter.checked
    serviceRestsUntil = 0
    saveSettings()
    showDriveNote()
    if (settings.planOn) {
      recommend(false)
    }
  })
  byId("planRoute").addEventListener("click", planNow)
  byId("clearRoute").addEventListener("click", () => {
    settings.planOn = false
    saveSettings()
    planRun += 1
    plan.options = []
    plan.signature = ""
    byId("routeStatus").textContent = ""
    drawPlan(false)
  })
  renderListeners.push((shown, rowsOfBird) => {
    plan.shown = shown
    plan.rowsOfBird = rowsOfBird
    for (const item of shown) {
      plan.names.set(item.bird.code, item.bird.name)
    }
    drawTargets()
    showListTargets()
    if (settings.planOn) {
      recommend(false)
    }
  })
  drawStart()
  drawTargets()
  showListTargets()
  byId("clearRoute").hidden = !settings.planOn
}

wirePlanner()
