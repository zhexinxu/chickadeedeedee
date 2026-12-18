"use strict"

// Needs map, the page's side. The life list and the added species live here, in this browser's
// storage, and are matched to eBird's names here. So does the home base: it only decides which
// states are read, and is never sent. The program that serves the page is asked only for public
// reports by state and species code. Leaflet (the global L) draws the map.

const STORE_KEY = "needsMap.v1"
const FETCH_DAYS = 7
const REQUESTS_AT_ONCE = 3
const MAX_SPECIES_PER_STATE = 150
const RENDER_EVERY = 12
const HOUR_MS = 3600 * 1000
const ESCAPEE = "X"
const BIRDFINDER_PLACE = "Reported on birdfinder.net"
const NEARBY_KM = 2
const KM_PER_DEGREE = 111.2
// A marker is fainter the weaker the evidence that its bird can be found again. Three counts
// give points: the checklists at or within NEARBY_KM (they also grow with how popular a place
// is), the days those fall on (a bird that stays) and the birds on the latest checklist. A
// row is [from this count, points], the highest count first.
const FAINT_FILL = 0.3
const MEDIUM_FILL = 0.62
const CHECKLIST_POINTS = [[4, 2], [2, 1]]
const DAY_POINTS = [[3, 2], [2, 1]]
const BIRD_POINTS = [[6, 1]]
const MEDIUM_FROM_POINTS = 1
const SOLID_FROM_POINTS = 3
const FILL_OF_LEVEL = { faint: FAINT_FILL, medium: MEDIUM_FILL, solid: 1 }
const LEVEL_RANK = { faint: 0, medium: 1, solid: 2 }
const DARK_INK = "#1d2327"
// Each state with its corners, [[south, west], [north, east]]: the map is fitted to the states
// chosen, and the states that come near the home base are read for it.
const STATES = [
  { code: "US-CT", short: "CT", corners: [[40.95, -73.73], [42.05, -71.79]] },
  { code: "US-MA", short: "MA", corners: [[41.19, -73.51], [42.89, -69.86]] },
  { code: "US-ME", short: "ME", corners: [[42.97, -71.08], [47.46, -66.89]] },
  { code: "US-NH", short: "NH", corners: [[42.7, -72.56], [45.31, -70.6]] },
  { code: "US-RI", short: "RI", corners: [[41.15, -71.91], [42.02, -71.12]] },
  { code: "US-VT", short: "VT", corners: [[42.73, -73.44], [45.02, -71.46]] },
  { code: "US-CO", short: "CO", corners: [[36.99, -109.06], [41.0, -102.04]] },
]
const NEW_ENGLAND = ["US-CT", "US-MA", "US-ME", "US-NH", "US-RI", "US-VT"]
// With the switch for it on, a bird is left out wherever it is shown when it is reliably found
// near the home base, within the miles chosen, over the last FETCH_DAYS days: at
// HOME_SOLID_SPOTS solid markers or HOME_MEDIUM_SPOTS medium ones, or, for a widespread bird
// seen once here and once there (a Winter Wren in winter), at HOME_ANY_SPOTS of any shading.
const HOME_TOWN = "Boston, MA"
const HOME_SOLID_SPOTS = 1
const HOME_MEDIUM_SPOTS = 5
const HOME_ANY_SPOTS = 15
const KM_PER_MILE = 1.609344
const HOME_INK = "#5b656c"
const KINDS = {
  lifer: { title: "Lifers", color: "#d55e00", rank: 0, setting: "showLifer" },
  added: { title: "Added species", color: "#009e73", rank: 1, setting: "showAdded" },
  rarity: { title: "Rare non-lifers", color: "#0072b2", rank: 2, setting: "showRarity" },
}
const SHAPES = {
  lifer: '<circle cx="10" cy="10" r="7"/>',
  added: '<rect x="3.5" y="3.5" width="13" height="13" rx="2"/>',
  rarity: '<path d="M10 1.5 18.5 10 10 18.5 1.5 10Z"/>',
}
const DEFAULTS = {
  days: 7,
  states: NEW_ENGLAND,
  showLifer: true,
  showAdded: true,
  showRarity: true,
  hideUnconfirmed: false,
  hidePersonal: false,
  lifeText: "",
  addedText: "",
  homeText: HOME_TOWN,
  homeMiles: 0,
}
// Whether the page is laid out for a phone (app.css): the map fills the screen, and the panel
// on the left and the route panel open as sheets over its lower part, from the bar at the
// bottom.
const PHONE = window.matchMedia("(max-width: 760px)")
const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short", day: "numeric", month: "short",
})
const CLOCK_FORMAT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" })

const settings = readSettings()
const taxa = new Map()
const codeByName = new Map()
const rows = new Map()
const flaggedKeys = new Set()
const loadedStates = new Set()
let life = new Set()
let added = new Set()
let focusCode = null
let loadCount = 0
let loading = false
let problems = []
let truncatedStates = []
let userMovedMap = false
let map = null
let markerLayer = null
let pinRenderer = null
let homeLayer = null
// The home base read from its field ({lat, lng, label}, or null), what the last load read for
// it (from where, the most miles a bird's lists were left unread for, which states), and the
// birds found reliable near it, kept until the rows or a switch change.
let home = null
let homeRead = { place: "", miles: 0, states: new Set() }
let rowsVersion = 0
let listsVersion = 0
let nearHomeKept = { key: "", birds: new Map() }
// Called after each redraw with the rows on show and each bird's rows (the route panel listens).
const renderListeners = []
// Called with a popup's box and its place, to add to the popup (conditions.js adds its check).
const popupListeners = []
// Called with a species' line in the list and its entry, to add to the line (the route panel
// adds a tick that makes the species a target).
const listLineListeners = []

// ---------------------------------------------------------------- small helpers

function byId(id) {
  return document.getElementById(id)
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) {
    node.className = className
  }
  if (text !== undefined) {
    node.textContent = text
  }
  return node
}

function readSettings() {
  let saved = {}
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}")
  } catch (error) {
    saved = {}
  }
  return { ...DEFAULTS, ...saved }
}

function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings))
  } catch (error) {
    // Storage can be off (a private window): the page still works for this visit.
  }
}

async function api(route, parameters) {
  const query = new URLSearchParams(parameters || {}).toString()
  const response = await fetch(query ? `${route}?${query}` : route)
  const answer = await response.json()
  if (!response.ok) {
    throw new Error(answer.error || `status ${response.status}`)
  }
  return answer
}

async function runPool(tasks, worker) {
  let next = 0
  async function lane() {
    while (next < tasks.length) {
      const task = tasks[next]
      next += 1
      await worker(task)
    }
  }
  const lanes = []
  for (let count = 0; count < REQUESTS_AT_ONCE; count += 1) {
    lanes.push(lane())
  }
  await Promise.all(lanes)
}

function timeOf(stamp) {
  const [day, clock] = stamp.split(" ")
  const [year, month, date] = day.split("-").map(Number)
  if (!clock) {
    return new Date(year, month - 1, date, 23, 59).getTime()
  }
  const [hour, minute] = clock.split(":").map(Number)
  return new Date(year, month - 1, date, hour, minute).getTime()
}

function whenText(row) {
  const day = DAY_FORMAT.format(new Date(row.time))
  if (!row.hasClock) {
    return day
  }
  return `${day}, ${CLOCK_FORMAT.format(new Date(row.time))}`
}

function pointsFor(count, steps) {
  for (const [from, points] of steps) {
    if (count >= from) {
      return points
    }
  }
  return 0
}

// How strong the evidence for a bird at a place is: "faint", "medium" or "solid".
function evidenceLevel(entry) {
  const birds = Number(entry.latest.count) || 1
  const points = pointsFor(entry.checklists, CHECKLIST_POINTS) +
    pointsFor(entry.days, DAY_POINTS) + pointsFor(birds, BIRD_POINTS)
  if (points >= SOLID_FROM_POINTS) {
    return "solid"
  }
  return points >= MEDIUM_FROM_POINTS ? "medium" : "faint"
}

// "3 checklists on 2 days", for a bird with more than one checklist.
function evidenceText(entry) {
  const days = entry.days > 1 ? `${entry.days} days` : "1 day"
  return `${entry.checklists} checklists on ${days}`
}

// One marker: the kind's shape and colour, a dark outline for a personal location (white for
// any other), a number inside when it stands for several species, and a fill as strong as its
// checklists are many. Under a faint fill a white disc keeps the map from showing through.
function pinSvg(kind, options) {
  const { personal = false, size = 16, label = "", strength = 1 } = options || {}
  const color = KINDS[kind].color
  const stroke = personal ? DARK_INK : "#ffffff"
  let text = ""
  if (label) {
    const ink = strength < 1 ? DARK_INK : "#ffffff"
    text = `<text x="10" y="13.4" text-anchor="middle" font-size="9.5" font-weight="700" ` +
      `font-family="system-ui, sans-serif" fill="${ink}" stroke="none">${label}</text>`
  }
  const backing = `<g fill="#ffffff" stroke="none">${SHAPES[kind]}</g>`
  const paint = `fill="${color}" fill-opacity="${strength}" stroke="${stroke}" stroke-width="2"`
  return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true">` +
    `${backing}<g ${paint}>${SHAPES[kind]}</g>${text}</svg>`
}

// A marker's size: for one species, how many birds were counted; for several, how many species.
function pinSize(entries) {
  if (entries.length > 1) {
    return entries.length >= 5 ? 32 : entries.length >= 3 ? 28 : 24
  }
  const birds = Number(entries[0].latest.count) || 1
  if (birds >= 100) {
    return 30
  }
  if (birds >= 10) {
    return 26
  }
  return birds >= 2 ? 22 : 18
}

function tracePin(context, kind, x, y, unit) {
  context.beginPath()
  if (kind === "lifer") {
    context.arc(x, y, 7 * unit, 0, 2 * Math.PI)
  } else if (kind === "added" && context.roundRect) {
    context.roundRect(x - 6.5 * unit, y - 6.5 * unit, 13 * unit, 13 * unit, 2 * unit)
  } else if (kind === "added") {
    context.rect(x - 6.5 * unit, y - 6.5 * unit, 13 * unit, 13 * unit)
  } else {
    context.moveTo(x, y - 8.5 * unit)
    context.lineTo(x + 8.5 * unit, y)
    context.lineTo(x, y + 8.5 * unit)
    context.lineTo(x - 8.5 * unit, y)
    context.closePath()
  }
}

// The same marker as pinSvg draws, painted on the map's canvas: a white backing, a thin dark
// halo so that a faint marker still stands out, the fill, the outline and the number.
function drawPin(context, point, pin) {
  const unit = pin.size / 20
  context.setLineDash([])
  context.globalAlpha = 1
  tracePin(context, pin.kind, point.x, point.y, unit)
  context.fillStyle = "#ffffff"
  context.fill()
  context.lineWidth = 3.4 * unit
  context.strokeStyle = "rgba(0, 0, 0, 0.35)"
  context.stroke()
  context.globalAlpha = pin.strength
  context.fillStyle = KINDS[pin.kind].color
  context.fill()
  context.globalAlpha = 1
  context.lineWidth = 2 * unit
  context.strokeStyle = pin.personal ? DARK_INK : "#ffffff"
  context.stroke()
  if (pin.label) {
    context.fillStyle = pin.strength < 1 ? DARK_INK : "#ffffff"
    context.font = `700 ${9.5 * unit}px system-ui, sans-serif`
    context.textAlign = "center"
    context.textBaseline = "middle"
    context.fillText(pin.label, point.x, point.y + 0.4 * unit)
  }
}

// A marker on the map's one canvas, which pans and zooms as a single picture: a page element
// for each of a few thousand markers is what made the map slow. Leaflet's circle marker gives
// the position, the hit test, the popup and the tooltip, and only its drawing is replaced. The
// fields that start with an underscore are Leaflet 1.9's own (the page loads exactly 1.9.4).
const PinMarker = L.CircleMarker.extend({
  _updatePath() {
    const renderer = this._renderer
    if (renderer._drawing && !this._empty()) {
      drawPin(renderer._ctx, this._point, this.options.pin)
    }
  },
})

function kilometresApart(first, second) {
  const north = (first.lat - second.lat) * KM_PER_DEGREE
  const widthOfDegree = KM_PER_DEGREE * Math.cos(first.lat * Math.PI / 180)
  const east = (first.lng - second.lng) * widthOfDegree
  return Math.hypot(north, east)
}

// ---------------------------------------------------------------- names and lists

function normalise(text) {
  const plain = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  const unquoted = plain.toLowerCase().replace(/[\u2019'`.]/g, "")
  return unquoted.replace(/[^a-z0-9]+/g, " ").trim()
}

function speciesCodeOf(code) {
  const taxon = taxa.get(code)
  if (!taxon) {
    return null
  }
  if (taxon.category === "species") {
    return code
  }
  const parent = taxa.get(taxon.reportAs)
  if (parent && parent.category === "species") {
    return parent.code
  }
  return null
}

function parseCsvLine(line) {
  const cells = []
  let cell = ""
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (quoted && character === '"' && line[index + 1] === '"') {
      cell += '"'
      index += 1
    } else if (character === '"') {
      quoted = !quoted
    } else if (character === "," && !quoted) {
      cells.push(cell)
      cell = ""
    } else {
      cell += character
    }
  }
  cells.push(cell)
  return cells
}

// One entry for each bird a text names: what the line said and the names to try, in order.
function entriesFromText(text) {
  const lines = text.split(/\r?\n/)
  const header = parseCsvLine(lines[0] || "").map((cell) => cell.trim().toLowerCase())
  const scientificColumn = header.indexOf("scientific name")
  const englishColumn = header.indexOf("common name")
  const entries = []
  if (scientificColumn >= 0 || englishColumn >= 0) {
    for (const line of lines.slice(1)) {
      const cells = parseCsvLine(line)
      const candidates = [cells[scientificColumn], cells[englishColumn]].filter(Boolean)
      if (candidates.length) {
        entries.push({ shown: candidates[candidates.length - 1], candidates })
      }
    }
    return entries
  }
  for (const line of lines) {
    const marked = line.trim().replace(/^(?:[-*+\u2022]|\d+[.)])\s+/, "")
    const bare = marked.replace(/^[*_]+|[*_]+$/g, "").trim()
    if (!bare || bare.startsWith("#")) {
      continue
    }
    const candidates = [bare]
    for (const divider of [" (", "\t", " - ", " \u2013 ", ","]) {
      const cut = bare.indexOf(divider)
      if (cut > 0) {
        candidates.push(bare.slice(0, cut))
      }
    }
    entries.push({ shown: bare, candidates })
  }
  return entries
}

function matchEntries(entries) {
  const codes = new Set()
  const unmatched = []
  for (const entry of entries) {
    let found = null
    for (const candidate of entry.candidates) {
      found = found || codeByName.get(normalise(candidate))
    }
    if (found) {
      codes.add(speciesCodeOf(found) || found)
    } else {
      unmatched.push(entry.shown)
    }
  }
  return { codes, unmatched }
}

function applyLists() {
  settings.lifeText = byId("lifeText").value
  settings.addedText = byId("addedText").value
  saveSettings()
  const lifeMatch = matchEntries(entriesFromText(settings.lifeText))
  const addedMatch = matchEntries(entriesFromText(settings.addedText))
  life = lifeMatch.codes
  added = addedMatch.codes
  listsVersion += 1
  byId("lifeCount").textContent = life.size ? `${life.size} species matched` : ""
  const summary = life.size ? `${life.size} on the life list` : "no life list yet"
  byId("listSummary").textContent = added.size ? `${summary}, ${added.size} added` : summary
  const unmatched = lifeMatch.unmatched.concat(addedMatch.unmatched)
  const box = byId("unmatched")
  box.hidden = unmatched.length === 0
  if (unmatched.length) {
    const shown = unmatched.slice(0, 12).join("; ")
    const more = unmatched.length > 12 ? ` and ${unmatched.length - 12} more` : ""
    box.textContent = `Not matched to an eBird name: ${shown}${more}.`
  }
}

// ---------------------------------------------------------------- reports

function addReports(reports, region, source) {
  rowsVersion += 1
  for (const report of reports) {
    const species = speciesCodeOf(report.speciesCode)
    const flaggedKey = `${report.subId}|${species || report.speciesCode}`
    if (source === "birdfinder" && flaggedKeys.has(flaggedKey)) {
      continue
    }
    const key = `${report.subId}|${report.speciesCode}`
    let row = rows.get(key)
    if (!row) {
      row = newRow(report, region, species, source)
      rows.set(key, row)
    }
    if (source !== "species") {
      row.flagged = true
      flaggedKeys.add(flaggedKey)
    }
    if (source === "notable") {
      row.confirmed = Boolean(report.obsReviewed && report.obsValid)
    }
  }
}

function newRow(report, region, species, source) {
  const taxon = taxa.get(report.speciesCode)
  return {
    code: report.speciesCode,
    species,
    name: report.comName || (taxon ? taxon.name : report.speciesCode),
    locId: report.locId || "",
    locName: report.locName || BIRDFINDER_PLACE,
    personal: Boolean(report.locationPrivate),
    lat: report.lat,
    lng: report.lng,
    time: timeOf(report.obsDt),
    hasClock: report.obsDt.length > 10,
    count: report.howMany,
    subId: report.subId,
    flagged: false,
    confirmed: false,
    escapee: report.exoticCategory === ESCAPEE,
    region,
    source,
  }
}

function kindOf(row) {
  if (row.species && life.size > 0 && !life.has(row.species) && !row.escapee) {
    return "lifer"
  }
  if (row.species && added.has(row.species)) {
    return "added"
  }
  if (row.flagged) {
    return "rarity"
  }
  return null
}

function birdOf(row, kind) {
  const code = kind === "rarity" ? row.code : row.species
  const taxon = taxa.get(code)
  return { code, name: taxon ? taxon.name : row.name }
}

// A row with its kind and bird, as the map would show it, or null when a switch hides it: its
// kind is not shown, it is older than the cutoff or outside the states chosen, or it is a
// personal location or an unconfirmed rarity while those are hidden.
function itemOf(row, cutoff) {
  const kind = kindOf(row)
  if (!kind || !settings[KINDS[kind].setting]) {
    return null
  }
  if (row.time < cutoff || !settings.states.includes(row.region)) {
    return null
  }
  if (settings.hidePersonal && row.personal) {
    return null
  }
  if (settings.hideUnconfirmed && row.flagged && !row.confirmed) {
    return null
  }
  return { row, kind, bird: birdOf(row, kind) }
}

// The rows of the last days that pass every switch except the single-species focus, each
// with its kind and bird. A bird reliably found near the home base is left out, and noted in
// leftOut (when one is given) with its spots near home.
function shownRows(days, leftOut) {
  const cutoff = Date.now() - days * 24 * HOUR_MS
  const nearHome = birdsNearHome()
  const shown = []
  for (const row of rows.values()) {
    const item = itemOf(row, cutoff)
    if (!item) {
      continue
    }
    const spots = nearHome.get(item.bird.code)
    if (spots) {
      if (leftOut) {
        leftOut.set(item.bird.code, { bird: item.bird, kind: item.kind, ...spots })
      }
      continue
    }
    shown.push(item)
  }
  return shown
}

function placeKey(row) {
  return row.locId || `${row.lat.toFixed(4)},${row.lng.toFixed(4)}`
}

// ---------------------------------------------------------------- the home base

// The states the map covers whose corners come within the miles chosen of the home base. None
// while the switch is off.
function homeStates() {
  if (!settings.homeMiles || !home) {
    return []
  }
  const reachKm = settings.homeMiles * KM_PER_MILE
  return STATES.filter((state) => kilometresToCorners(home, state.corners) <= reachKm)
}

// How far a place is from the nearest point within a state's corners (0 inside them).
function kilometresToCorners(place, corners) {
  const [[south, west], [north, east]] = corners
  const nearest = {
    lat: Math.min(Math.max(place.lat, south), north),
    lng: Math.min(Math.max(place.lng, west), east),
  }
  return kilometresApart(place, nearest)
}

// The birds reliably found near the home base, by code, each with its numbers of solid, medium
// and faint spots within the miles chosen. Only the birds that the map would otherwise show are
// looked at, and the answer is kept until the rows, the lists or a switch change.
function birdsNearHome() {
  if (!settings.homeMiles || !home) {
    return new Map()
  }
  const key = [rowsVersion, listsVersion, home.lat, home.lng, settings.homeMiles,
    settings.states.join(","), settings.showLifer, settings.showAdded, settings.showRarity,
    settings.hidePersonal, settings.hideUnconfirmed].join("|")
  if (nearHomeKept.key === key) {
    return nearHomeKept.birds
  }
  const cutoff = Date.now() - FETCH_DAYS * 24 * HOUR_MS
  const wanted = new Set()
  for (const row of rows.values()) {
    const item = itemOf(row, cutoff)
    if (item) {
      wanted.add(item.bird.code)
    }
  }
  const birds = new Map()
  for (const [code, birdRows] of rowsNearHome(wanted, false)) {
    const spots = spotsNearHome(birdRows)
    if (reliable(spots)) {
      birds.set(code, spots)
    }
  }
  nearHomeKept = { key, birds }
  return birds
}

// Whether what is loaded so far already shows each of these birds reliable near home,
// counting neither personal locations nor unconfirmed rarities. More reports can only add to
// that, whatever the switches, so their lists in the states not yet read are not needed.
function reliableSoFar(codes) {
  const rowsOfBird = rowsNearHome(codes, true)
  return Array.from(codes).every((code) => {
    return rowsOfBird.has(code) && reliable(spotsNearHome(rowsOfBird.get(code)))
  })
}

function reliable(spots) {
  return spots.solid >= HOME_SOLID_SPOTS || spots.medium >= HOME_MEDIUM_SPOTS ||
    spots.solid + spots.medium + spots.faint >= HOME_ANY_SPOTS
}

// The reports of the birds wanted near the home base, by code: within the miles chosen, and up
// to NEARBY_KM beyond, where they still count for the spots at the edge; over the last
// FETCH_DAYS days, whichever days are shown; from every state read, chosen or not; without
// escapees, and without personal locations or unconfirmed rarities while those are hidden (or
// always, when strict). A report counts for its species and, when it names a form, for that
// form as well.
function rowsNearHome(wanted, strict) {
  const cutoff = Date.now() - FETCH_DAYS * 24 * HOUR_MS
  const reachKm = settings.homeMiles * KM_PER_MILE + NEARBY_KM
  const hidePersonal = strict || settings.hidePersonal
  const hideUnconfirmed = strict || settings.hideUnconfirmed
  const rowsOfBird = new Map()
  for (const row of rows.values()) {
    if (row.escapee || row.time < cutoff) {
      continue
    }
    if ((hidePersonal && row.personal) || (hideUnconfirmed && row.flagged && !row.confirmed)) {
      continue
    }
    if (kilometresApart(home, row) > reachKm) {
      continue
    }
    for (const code of new Set([row.species, row.code])) {
      if (code && wanted.has(code)) {
        if (!rowsOfBird.has(code)) {
          rowsOfBird.set(code, [])
        }
        rowsOfBird.get(code).push(row)
      }
    }
  }
  return rowsOfBird
}

// A bird's solid, medium and faint spots within the miles chosen of the home base. Each place is
// shaded as the bird's own marker there would be. Places within NEARBY_KM of a better one are
// the same spot, so that a stakeout with many personal locations counts once.
function spotsNearHome(birdRows) {
  const reachKm = settings.homeMiles * KM_PER_MILE
  const latestAt = new Map()
  for (const row of birdRows) {
    const place = placeKey(row)
    const latest = latestAt.get(place)
    if (kilometresApart(home, row) <= reachKm && (!latest || row.time > latest.time)) {
      latestAt.set(place, row)
    }
  }
  const places = Array.from(latestAt.values(), (latest) => {
    return { latest, level: evidenceLevel({ latest, ...evidenceNear(latest, birdRows) }) }
  })
  places.sort((first, second) => LEVEL_RANK[second.level] - LEVEL_RANK[first.level])
  const spots = []
  for (const place of places) {
    if (!spots.some((spot) => kilometresApart(spot.latest, place.latest) <= NEARBY_KM)) {
      spots.push(place)
    }
  }
  return {
    solid: spots.filter((spot) => spot.level === "solid").length,
    medium: spots.filter((spot) => spot.level === "medium").length,
    faint: spots.filter((spot) => spot.level === "faint").length,
  }
}

// "1 solid, 4 medium, 12 faint spots": a bird's spots near home.
function spotsText(spots) {
  const parts = ["solid", "medium", "faint"].filter((level) => spots[level])
    .map((level) => `${spots[level]} ${level}`)
  const one = spots.solid + spots.medium + spots.faint === 1
  return `${parts.join(", ")} ${one ? "spot" : "spots"}`
}

// The home base from its field, the note under the switch, and the home base on the map.
function readHome() {
  home = placeFromText(settings.homeText, "the home base")
  showHomeNote()
  drawHome()
}

function showHomeNote() {
  const note = byId("homeNote")
  if (!home) {
    note.textContent = settings.homeText.trim() ?
      "Home base not recognised: choose a town from the list, or type latitude, longitude." :
      "Set a home base to leave out the birds reliably found near it."
    return
  }
  const where = settings.homeMiles ? `within ${settings.homeMiles} mi of ${home.label}` :
    "within the distance chosen"
  const rule = `A species is left out when it has at least ${HOME_SOLID_SPOTS} solid ` +
    `marker, ${HOME_MEDIUM_SPOTS} medium ones or ${HOME_ANY_SPOTS} of any shading, ${where} ` +
    `over the last ${FETCH_DAYS} days.`
  if (!settings.homeMiles) {
    note.textContent = rule
    return
  }
  const states = homeStates().map((state) => state.short)
  note.textContent = states.length ?
    `${rule} Read for this: ${states.join(", ")}. States the map does not cover are not read.` :
    `No state the map covers is that close to ${home.label}, so nothing is left out.`
}

// The home base, with a dashed ring at the miles chosen, while the switch is on.
function drawHome() {
  homeLayer.clearLayers()
  if (!home || !settings.homeMiles) {
    return
  }
  const ring = L.circle([home.lat, home.lng], {
    renderer: pinRenderer,
    radius: settings.homeMiles * KM_PER_MILE * 1000,
    color: HOME_INK,
    weight: 1.5,
    dashArray: "5 7",
    fill: false,
    interactive: false,
  }).addTo(homeLayer)
  ring.bringToBack()
  const icon = L.divIcon({ className: "home-pin", html: "H", iconSize: [22, 22] })
  L.marker([home.lat, home.lng], { icon, interactive: false, keyboard: false }).addTo(homeLayer)
}

function homePlace() {
  return home ? `${home.lat},${home.lng}` : ""
}

// After the home base or the miles changed: load again unless the last load read all that is
// needed now. That is so when the switch is off, or when the last load read, from the same home
// base, every state now within reach, and stopped reading no bird for being reliable within
// more miles than now: such a bird may be reliable only through places now out of reach,
// while its lists nearer home were not read.
function homeChanged() {
  readHome()
  const covered = !settings.homeMiles || !home || (homeRead.place === homePlace() &&
    homeRead.miles <= settings.homeMiles &&
    homeStates().every((state) => homeRead.states.has(state.code)))
  if (!covered && taxa.size) {
    loadEverything()
  } else {
    render()
  }
}

// ---------------------------------------------------------------- loading

// keepView: leave the map where it is, as when reading again in the field (Reload on a phone),
// instead of fitting it to the markers.
async function loadEverything(keepView = false) {
  loadCount += 1
  const loadId = loadCount
  // The states chosen, then those read only for the home base, which are not shown.
  const chosen = STATES.filter((state) => settings.states.includes(state.code))
  const nearHome = homeStates()
  const states = chosen.concat(nearHome.filter((state) => !chosen.includes(state)))
  rows.clear()
  rowsVersion += 1
  flaggedKeys.clear()
  loadedStates.clear()
  homeRead = { place: homePlace(), miles: 0, states: new Set(nearHome.map((state) => state.code)) }
  problems = []
  truncatedStates = []
  loading = true
  setProgress(0, 1)
  render()

  await runPool(states, async (state) => {
    await guarded(`rarities in ${state.short}`, async () => {
      const reports = await api("/api/notable", { region: state.code, back: FETCH_DAYS })
      if (loadId === loadCount) {
        addReports(reports, state.code, "notable")
      }
    })
  })
  if (loadId !== loadCount) {
    return
  }
  render()
  if (!keepView) {
    fitToMarkers()
  }

  await runPool(states, async (state) => {
    await guarded(`birdfinder.net for ${state.short}`, async () => {
      const reports = await api("/api/birdfinder", { region: state.code })
      if (loadId === loadCount) {
        addReports(reports, state.code, "birdfinder")
      }
    })
  })
  if (loadId !== loadCount) {
    return
  }
  render()

  const recentOf = new Map()
  await runPool(states, async (state) => {
    await guarded(`the species list of ${state.short}`, async () => {
      const recent = await api("/api/recent", { region: state.code, back: FETCH_DAYS })
      recentOf.set(state.code, recent)
    })
  })
  if (loadId !== loadCount) {
    return
  }
  const tasks = speciesTasks(chosen, nearHome, recentOf)
  let done = 0
  await runPool(tasks, async (task) => {
    if (loadId !== loadCount) {
      return
    }
    const skip = task.forHome && home && settings.homeMiles && reliableSoFar(task.birds)
    if (skip) {
      homeRead.miles = Math.max(homeRead.miles, settings.homeMiles)
    } else {
      await guarded(`${task.code} in ${task.state.short}`, async () => {
        const parameters = { region: task.state.code, code: task.code, back: FETCH_DAYS }
        const reports = await api("/api/species", parameters)
        if (loadId === loadCount) {
          addReports(reports, task.state.code, "species")
        }
      })
    }
    done += 1
    if (loadId === loadCount) {
      setProgress(done, tasks.length)
      if (done % RENDER_EVERY === 0) {
        render()
      }
    }
  })
  if (loadId !== loadCount) {
    return
  }
  for (const state of chosen) {
    loadedStates.add(state.code)
  }
  loading = false
  render()
  if (!userMovedMap && !keepView) {
    fitToMarkers()
  }
}

async function guarded(what, work) {
  try {
    await work()
  } catch (error) {
    problems.push(`${what}: ${error.message}`)
  }
}

// The species lists to read. Near the home base, nearest state first: every species reported
// there that could be left out, being wanted or flagged in a state chosen. These come first,
// so that a bird is left out before it would be shown, and a list read only for the home base
// (forHome) is skipped once the states read before show reliable every bird it decides on:
// the species, and its forms flagged in a state chosen. Then in each state chosen: every
// species wanted there. A list is read once, whatever asks for it.
function speciesTasks(chosen, nearHome, recentOf) {
  const wantedIn = new Map()
  for (const state of chosen) {
    wantedIn.set(state.code, new Set(wantedCodes(recentOf.get(state.code) || [], state)))
  }
  const birdsOfSpecies = new Map()
  function couldGo(species, code) {
    if (!birdsOfSpecies.has(species)) {
      birdsOfSpecies.set(species, new Set([species]))
    }
    birdsOfSpecies.get(species).add(code)
  }
  const tasks = []
  const asked = new Set()
  function ask(state, code) {
    const key = `${state.code}/${code}`
    if (!asked.has(key)) {
      asked.add(key)
      const forHome = !wantedIn.has(state.code) || !wantedIn.get(state.code).has(code)
      tasks.push({ state, code, forHome, birds: birdsOfSpecies.get(code) })
    }
  }
  if (nearHome.length) {
    const chosenCodes = new Set(chosen.map((state) => state.code))
    for (const codes of wantedIn.values()) {
      codes.forEach((code) => couldGo(code, code))
    }
    for (const row of rows.values()) {
      if (row.flagged && row.species && chosenCodes.has(row.region)) {
        couldGo(row.species, row.code)
      }
    }
    const nearestFirst = nearHome.slice().sort((first, second) => {
      return kilometresToCorners(home, first.corners) - kilometresToCorners(home, second.corners)
    })
    for (const state of nearestFirst) {
      for (const report of recentOf.get(state.code) || []) {
        const species = speciesCodeOf(report.speciesCode)
        if (species && birdsOfSpecies.has(species)) {
          ask(state, species)
        }
      }
    }
  }
  for (const state of chosen) {
    wantedIn.get(state.code).forEach((code) => ask(state, code))
  }
  return tasks
}

// The species to ask for in one state: every reported species that is not on the life list or
// that was added by hand. Escapees do not count as lifers.
function wantedCodes(recent, state) {
  const wanted = new Set()
  for (const report of recent) {
    const species = speciesCodeOf(report.speciesCode)
    if (!species) {
      continue
    }
    const needed = life.size > 0 && !life.has(species) && report.exoticCategory !== ESCAPEE
    if (needed || added.has(species)) {
      wanted.add(species)
    }
  }
  const codes = Array.from(wanted)
  if (codes.length > MAX_SPECIES_PER_STATE) {
    truncatedStates.push(state.short)
    return codes.slice(0, MAX_SPECIES_PER_STATE)
  }
  return codes
}

function setProgress(done, total) {
  const bar = byId("bar")
  bar.hidden = !loading
  byId("barFill").style.width = `${Math.round(100 * done / Math.max(total, 1))}%`
  bar.dataset.text = total > 1 ? `${done} of ${total} species lists read` : ""
}

// ---------------------------------------------------------------- drawing

function render() {
  const leftOut = new Map()
  const shown = shownRows(settings.days, leftOut)
  drawList(shown, leftOut)
  const focused = focusCode ? shown.filter((item) => item.bird.code === focusCode) : shown
  // The evidence for a bird counts every day that was read, whichever days are shown.
  const rowsOfBird = new Map()
  for (const item of shownRows(FETCH_DAYS)) {
    if (!rowsOfBird.has(item.bird.code)) {
      rowsOfBird.set(item.bird.code, [])
    }
    rowsOfBird.get(item.bird.code).push(item.row)
  }
  const places = drawMarkers(focused, rowsOfBird)
  drawStatus(focused, places, leftOut)
  for (const listener of renderListeners) {
    listener(shown, rowsOfBird)
  }
}

function dayKey(time) {
  const date = new Date(time)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

// How many checklists report a bird at a place or within NEARBY_KM of it, and on how many
// days. eBird lists every checklist for a flagged bird (birdfinder.net does too, for a week)
// but only the latest one at each place for any other. For those the counts rise with the
// neighbouring places and with the earlier checklists that server.py has seen and remembers,
// so the days are the fewest the bird can have been reported on.
function evidenceNear(placeRow, birdRows) {
  const checklists = new Set()
  const days = new Set()
  for (const row of birdRows) {
    if (kilometresApart(placeRow, row) <= NEARBY_KM) {
      checklists.add(row.subId)
      days.add(dayKey(row.time))
    }
  }
  return { checklists: checklists.size, days: days.size }
}

function drawMarkers(shown, rowsOfBird) {
  const places = new Map()
  for (const item of shown) {
    const key = placeKey(item.row)
    if (!places.has(key)) {
      places.set(key, { row: item.row, birds: new Map() })
    }
    const birds = places.get(key).birds
    if (!birds.has(item.bird.code)) {
      const start = { bird: item.bird, kind: item.kind, latest: item.row, checklists: 0 }
      birds.set(item.bird.code, { ...start, days: 0, flagged: false, confirmed: false })
    }
    const entry = birds.get(item.bird.code)
    entry.flagged = entry.flagged || item.row.flagged
    entry.confirmed = entry.confirmed || item.row.confirmed
    if (item.row.time > entry.latest.time) {
      entry.latest = item.row
    }
  }
  markerLayer.clearLayers()
  const pins = []
  for (const place of places.values()) {
    const entries = Array.from(place.birds.values())
    entries.sort((first, second) => KINDS[first.kind].rank - KINDS[second.kind].rank)
    for (const entry of entries) {
      Object.assign(entry, evidenceNear(place.row, rowsOfBird.get(entry.bird.code)))
    }
    const kind = entries[0].kind
    const size = pinSize(entries)
    const fills = entries.map((entry) => FILL_OF_LEVEL[evidenceLevel(entry)])
    const pin = {
      kind,
      personal: place.row.personal,
      size,
      label: entries.length > 1 ? String(entries.length) : "",
      strength: Math.max(...fills),
    }
    const marker = new PinMarker([place.row.lat, place.row.lng], {
      renderer: pinRenderer,
      radius: size / 2,
      pin,
    })
    marker.bindPopup(() => popupFor(place.row, entries), { maxWidth: 320 })
    const hover = { direction: "top", offset: [0, -size / 2] }
    marker.bindTooltip(() => element("span", "", hoverText(place.row, entries)), hover)
    pins.push(marker)
  }
  // Drawn in this order, so the last are on top: rare non-lifers first and lifers last, and
  // within a kind the big markers first, where a small one would otherwise hide under them.
  pins.sort((first, second) => {
    const rankGap = KINDS[second.options.pin.kind].rank - KINDS[first.options.pin.kind].rank
    return rankGap || second.options.pin.size - first.options.pin.size
  })
  for (const marker of pins) {
    marker.addTo(markerLayer)
  }
  return places.size
}

function hoverText(placeRow, entries) {
  const names = entries.slice(0, 3).map((entry) => entry.bird.name)
  const more = entries.length > 3 ? ` and ${entries.length - 3} more` : ""
  return `${placeRow.locName}: ${names.join(", ")}${more}`
}

function popupFor(placeRow, entries) {
  const box = element("div", "popup")
  const heading = element("h2")
  if (placeRow.locId && !placeRow.personal) {
    const link = element("a", "", placeRow.locName)
    link.href = `https://ebird.org/hotspot/${encodeURIComponent(placeRow.locId)}`
    link.target = "_blank"
    link.rel = "noopener"
    heading.append(link)
  } else {
    heading.textContent = placeRow.locName
  }
  box.append(heading)
  const list = element("ul")
  for (const entry of entries) {
    const line = element("li")
    const glyph = element("span", "glyph")
    glyph.innerHTML = pinSvg(entry.kind)
    const count = entry.latest.count ? ` × ${entry.latest.count}` : ""
    const name = element("span")
    name.append(element("strong", "", entry.bird.name), count)
    for (const tag of tagsFor(entry)) {
      name.append(element("span", "tag", tag))
    }
    const when = element("span", "when", `${whenText(entry.latest)} · `)
    const checklist = element("a", "", "checklist")
    checklist.href = `https://ebird.org/checklist/${encodeURIComponent(entry.latest.subId)}`
    checklist.target = "_blank"
    checklist.rel = "noopener"
    when.append(checklist)
    if (entry.checklists > 1) {
      when.append(` · ${evidenceText(entry)} within ${NEARBY_KM} km`)
    }
    line.append(glyph, name, when)
    list.append(line)
  }
  box.append(list)
  for (const listener of popupListeners) {
    listener(box, placeRow)
  }
  return box
}

function tagsFor(entry) {
  const tags = []
  if (entry.flagged && entry.kind !== "rarity") {
    tags.push("rare")
  }
  if (entry.flagged && !entry.confirmed) {
    tags.push("unconfirmed")
  }
  if (entry.latest.escapee) {
    tags.push("escapee")
  }
  return tags
}

function drawList(shown, leftOut) {
  const birds = new Map()
  for (const item of shown) {
    if (!birds.has(item.bird.code)) {
      const start = { bird: item.bird, kind: item.kind, places: new Set(), latest: item.row }
      birds.set(item.bird.code, { ...start, flagged: false })
    }
    const entry = birds.get(item.bird.code)
    entry.places.add(placeKey(item.row))
    entry.flagged = entry.flagged || item.row.flagged
    if (item.row.time > entry.latest.time) {
      entry.latest = item.row
    }
  }
  if (focusCode && !birds.has(focusCode)) {
    focusCode = null
  }
  byId("clearFocus").hidden = focusCode === null
  const wantedText = normalise(byId("search").value)
  const list = byId("speciesList")
  list.replaceChildren()
  for (const kind of Object.keys(KINDS)) {
    const entries = Array.from(birds.values()).filter((entry) => entry.kind === kind)
    if (!entries.length) {
      continue
    }
    entries.sort((first, second) => second.latest.time - first.latest.time)
    const heading = element("div", "group")
    const glyph = element("span", "glyph")
    glyph.innerHTML = pinSvg(kind)
    heading.append(glyph, `${KINDS[kind].title} (${entries.length})`)
    list.append(heading)
    for (const entry of entries) {
      if (wantedText && !normalise(entry.bird.name).includes(wantedText)) {
        continue
      }
      list.append(speciesLine(entry))
    }
  }
  if (!birds.size && !loading) {
    list.append(element("div", "empty", "No reports match these settings."))
  }
  if (leftOut.size) {
    list.append(element("div", "group", `Left out: reliable near home (${leftOut.size})`))
    const entries = Array.from(leftOut.values())
    entries.sort((first, second) => first.bird.name.localeCompare(second.bird.name))
    for (const entry of entries) {
      if (wantedText && !normalise(entry.bird.name).includes(wantedText)) {
        continue
      }
      const line = element("div", "left-out")
      line.append(element("span", "name", entry.bird.name))
      line.append(element("span", "hint", spotsText(entry)))
      list.append(line)
    }
  }
}

// A species' line in the list: its button, and what the listeners add to it.
function speciesLine(entry) {
  const line = element("div", "bird-line")
  line.append(birdButton(entry))
  for (const listener of listLineListeners) {
    listener(line, entry)
  }
  return line
}

function birdButton(entry) {
  const button = element("button", "bird")
  button.type = "button"
  button.setAttribute("aria-pressed", String(entry.bird.code === focusCode))
  const name = element("span", "name", entry.bird.name)
  if (entry.flagged && entry.kind !== "rarity") {
    name.append(element("span", "tag", "rare"))
  }
  const places = entry.places.size === 1 ? "1 place" : `${entry.places.size} places`
  const day = DAY_FORMAT.format(new Date(entry.latest.time))
  button.append(name, element("span", "hint", `${places} · ${day}`))
  button.addEventListener("click", () => {
    focusCode = entry.bird.code === focusCode ? null : entry.bird.code
    render()
    fitToMarkers()
  })
  return button
}

function drawStatus(shown, places, leftOut) {
  const status = byId("status")
  const birds = new Set(shown.map((item) => item.bird.code))
  const subject = focusCode && shown.length ? shown[0].bird.name : `${birds.size} species`
  const parts = [`${subject} at ${places} ${places === 1 ? "place" : "places"}`]
  if (loading) {
    parts.push(byId("bar").dataset.text || "reading the rarities")
  }
  if (!life.size) {
    parts.push("add your life list under Your lists to see lifers")
  }
  if (leftOut.size) {
    parts.push(`${leftOut.size} left out as reliable within ${settings.homeMiles} mi of home`)
  }
  if (truncatedStates.length) {
    const where = truncatedStates.join(", ")
    parts.push(`only the first ${MAX_SPECIES_PER_STATE} needed species were read in ${where}`)
  }
  if (problems.length) {
    parts.push(`${problems.length} requests failed (${problems[0]})`)
  }
  status.className = problems.length ? "problem" : ""
  status.textContent = parts.join(" · ")
  byId("bar").hidden = !loading
  // The phone's bar, where the status is out of sight while Birds is closed.
  byId("phoneCount").textContent = birds.size ? String(birds.size) : ""
  byId("phoneBar").classList.toggle("problem", problems.length > 0)
  byId("phoneReload").textContent = loading ? "Reading…" : "Reload"
}

function fitToMarkers() {
  const positions = []
  markerLayer.eachLayer((marker) => positions.push(marker.getLatLng()))
  if (positions.length) {
    map.fitBounds(L.latLngBounds(positions).pad(0.08), { maxZoom: 13, ...fitPadding() })
  }
}

// Room to leave when the map is fitted to something: the route panel covers the map's right
// side while it floats over it (on a wide screen, when open), and on a phone an open sheet
// covers the map's lower part.
function fitPadding() {
  if (PHONE.matches) {
    const sheet = openSheet()
    const bottom = (sheet ? sheet.offsetHeight : 0) + 16
    return { paddingTopLeft: [16, 16], paddingBottomRight: [16, bottom] }
  }
  const panel = byId("planner")
  const floating = getComputedStyle(panel).position === "absolute" && byId("plannerBox").open
  const right = floating ? panel.offsetWidth + 28 : 16
  return { paddingTopLeft: [16, 16], paddingBottomRight: [right, 16] }
}

// ---------------------------------------------------------------- phone

// The sheet open on a phone: the panel on the left ("panel"), the route panel ("planner") or
// none (""), which leaves the map alone. A wide screen shows both panels whatever is chosen.
function showSheet(name) {
  document.body.dataset.sheet = name
  for (const button of byId("phoneBar").querySelectorAll("button[data-sheet]")) {
    button.setAttribute("aria-pressed", String(button.dataset.sheet === name))
  }
  if (name === "planner") {
    byId("plannerBox").open = true
  }
}

function openSheet() {
  const name = document.body.dataset.sheet
  return name ? byId(name) : null
}

function wirePhoneBar() {
  for (const button of byId("phoneBar").querySelectorAll("button[data-sheet]")) {
    button.addEventListener("click", () => {
      const name = button.dataset.sheet
      showSheet(name && document.body.dataset.sheet === name ? "" : name)
    })
  }
  // Ask again for what eBird has: the program that serves the page keeps its answers for 15
  // to 30 minutes, so asking more often brings nothing newer.
  byId("phoneReload").addEventListener("click", () => {
    loadEverything(true)
  })
}

// ---------------------------------------------------------------- controls

function wireControls() {
  for (const button of byId("days").querySelectorAll("button")) {
    button.setAttribute("aria-checked", String(Number(button.dataset.days) === settings.days))
    button.addEventListener("click", () => {
      settings.days = Number(button.dataset.days)
      for (const other of byId("days").querySelectorAll("button")) {
        other.setAttribute("aria-checked", String(other === button))
      }
      saveSettings()
      render()
    })
  }
  for (const state of STATES) {
    const chip = element("label")
    const box = element("input")
    box.type = "checkbox"
    box.checked = settings.states.includes(state.code)
    box.addEventListener("change", () => {
      const chosen = STATES.filter((other) => byId(`state-${other.short}`).checked)
      settings.states = chosen.map((other) => other.code)
      saveSettings()
      if (box.checked && !loadedStates.has(state.code)) {
        loadEverything()
      } else {
        render()
      }
    })
    box.id = `state-${state.short}`
    chip.append(box, state.short)
    byId("states").append(chip)
  }
  // The towns, offered under both the home base and the route's start.
  for (const [label] of TOWNS) {
    const option = element("option")
    option.value = label
    byId("towns").append(option)
  }
  const homeText = byId("homeText")
  homeText.value = settings.homeText
  homeText.addEventListener("change", () => {
    settings.homeText = homeText.value
    saveSettings()
    homeChanged()
  })
  for (const button of byId("homeMiles").querySelectorAll("button")) {
    const miles = Number(button.dataset.miles)
    button.setAttribute("aria-checked", String(miles === settings.homeMiles))
    button.addEventListener("click", () => {
      settings.homeMiles = miles
      for (const other of byId("homeMiles").querySelectorAll("button")) {
        other.setAttribute("aria-checked", String(other === button))
      }
      saveSettings()
      homeChanged()
    })
  }
  readHome()
  for (const name of ["showLifer", "showAdded", "showRarity", "hideUnconfirmed", "hidePersonal"]) {
    const box = byId(name)
    box.checked = settings[name]
    box.addEventListener("change", () => {
      settings[name] = box.checked
      saveSettings()
      render()
    })
  }
  for (const glyph of document.querySelectorAll(".glyph[data-kind]")) {
    const strength = Number(glyph.dataset.strength || 1)
    const size = Number(glyph.dataset.size || 16)
    glyph.innerHTML = pinSvg(glyph.dataset.kind, { strength, size, label: glyph.dataset.label })
  }
  byId("lifeText").value = settings.lifeText
  byId("addedText").value = settings.addedText
  byId("lifeFile").addEventListener("change", (event) => {
    const file = event.target.files[0]
    if (!file) {
      return
    }
    const reader = new FileReader()
    reader.addEventListener("load", () => {
      byId("lifeText").value = String(reader.result)
      applyLists()
    })
    reader.readAsText(file)
  })
  byId("apply").addEventListener("click", () => {
    applyLists()
    byId("lists").open = life.size === 0
    loadEverything()
  })
  byId("search").addEventListener("input", render)
  byId("clearFocus").addEventListener("click", () => {
    focusCode = null
    render()
    fitToMarkers()
  })
}

// The corners of the states chosen, together, or of New England while none is chosen.
function chosenCorners() {
  const chosen = STATES.filter((state) => settings.states.includes(state.code))
  const states = chosen.length ? chosen :
    STATES.filter((state) => NEW_ENGLAND.includes(state.code))
  const bounds = L.latLngBounds(states[0].corners)
  for (const state of states.slice(1)) {
    bounds.extend(L.latLngBounds(state.corners))
  }
  return bounds
}

function startMap() {
  map = L.map("map", { zoomSnap: 0.5 })
  map.fitBounds(chosenCorners())
  const credit = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ' +
    'contributors &middot; Bird data: <a href="https://ebird.org">eBird.org</a>'
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: credit,
  }).addTo(map)
  pinRenderer = L.canvas({ padding: 0.5 })
  homeLayer = L.layerGroup().addTo(map)
  markerLayer = L.layerGroup().addTo(map)
  map.on("dragstart", () => {
    userMovedMap = true
  })
  map.getContainer().addEventListener("wheel", () => {
    userMovedMap = true
  })
  // Two fingers on a phone: a pinch, which zooms without a drag.
  map.getContainer().addEventListener("touchstart", (event) => {
    if (event.touches.length > 1) {
      userMovedMap = true
    }
  }, { passive: true })
}

async function start() {
  startMap()
  wireControls()
  wirePhoneBar()
  showSheet("")
  byId("status").textContent = "Reading eBird's names…"
  try {
    const taxonomy = await api("/api/taxonomy")
    for (const [code, name, scientific, category, reportAs] of taxonomy) {
      taxa.set(code, { code, name, category, reportAs })
      for (const text of [name, scientific]) {
        const key = normalise(text)
        if (!codeByName.has(key)) {
          codeByName.set(key, code)
        }
      }
    }
  } catch (error) {
    byId("status").className = "problem"
    byId("status").textContent = `eBird's names could not be read: ${error.message}`
    return
  }
  applyLists()
  byId("lists").open = life.size === 0
  // On a phone with no life list yet, open Birds, where the lists are typed in.
  if (!life.size) {
    showSheet("panel")
  }
  loadEverything()
}

start()
