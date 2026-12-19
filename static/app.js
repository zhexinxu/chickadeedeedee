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
// chosen, and the states that come near the home base are read for it. A state whose corners
// hold much that is not the state has parts, each with its own corners, for the distance from
// the home base: New York's corners hold Vermont, western Massachusetts and Connecticut, and
// would put it 40 miles from Boston, where Long Island is 84 miles off and the rest 111.
const STATES = [
  { code: "US-CT", short: "CT", corners: [[40.95, -73.73], [42.05, -71.79]] },
  { code: "US-MA", short: "MA", corners: [[41.19, -73.51], [42.89, -69.86]] },
  { code: "US-ME", short: "ME", corners: [[42.97, -71.08], [47.46, -66.89]] },
  { code: "US-NH", short: "NH", corners: [[42.7, -72.56], [45.31, -70.6]] },
  { code: "US-RI", short: "RI", corners: [[41.15, -71.91], [42.02, -71.12]] },
  { code: "US-VT", short: "VT", corners: [[42.73, -73.44], [45.02, -71.46]] },
  {
    code: "US-NY", short: "NY", corners: [[40.49, -79.77], [45.02, -71.85]],
    parts: [[[40.49, -79.77], [45.02, -73.23]], [[40.54, -74.05], [41.3, -71.85]]],
  },
  { code: "US-NJ", short: "NJ", corners: [[38.92, -75.57], [41.36, -73.89]] },
  { code: "US-PA", short: "PA", corners: [[39.71, -80.52], [42.27, -74.68]] },
  { code: "US-DE", short: "DE", corners: [[38.45, -75.79], [39.84, -75.04]] },
  { code: "US-MD", short: "MD", corners: [[37.88, -79.49], [39.73, -75.04]] },
  { code: "US-DC", short: "DC", corners: [[38.79, -77.12], [39.0, -76.9]] },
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
// How seldom a flagged bird was reported in its state in past years, as server.py reads them:
// around this date (the Sundays within two weeks of it in each of the last PAST_YEARS years)
// and through the year (a Sunday a month in each of the last SEASON_YEARS years). A bird
// reported through the year in at least REGULAR_SEASON_YEARS of those years, and on at least
// REGULAR_SEASON_DAYS of their Sundays, is regular there at some time of year, and at most out
// of season now (a Great Egret in December); one reported around this date in more than
// RARE_MOST_YEARS years is regular now. Either is plain, however eBird flags it, and is not
// shown among the rare non-lifers. Any other is a true rarity: rare, as is a vagrant that
// comes for a day or two in most years (a Summer Tanager in Maine), or a mega when reported on
// none of the Sundays through the year and around this date in at most MEGA_MOST_YEARS years.
// A scarce migrant that a Sunday a month catches once in three years (a Long-billed Dowitcher
// in Rhode Island) is no mega. Megas are tagged and ringed, megas and then rare birds come
// first in their group, and the route planner weighs both more (TIER_WEIGHT in planner.js).
// The Sundays are those eBird answered for: it cannot work out the busiest days of the
// biggest states (New York and Pennsylvania in mid-May), and those are left out.
const PAST_YEARS = 10
const SEASON_YEARS = 3
const REGULAR_SEASON_YEARS = 2
const REGULAR_SEASON_DAYS = 4
const RARE_MOST_YEARS = 4
const MEGA_MOST_YEARS = 1
const TIER_RANK = { mega: 0, rare: 1, plain: 2 }
const MEGA_COLOR = "#a1306e"
// Pixels between a marker's edge and the outside of its mega ring.
const MEGA_RING = 3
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
  showHere: false,
}
// Where this device is, on the map: a dot, and a ring as wide as the browser's doubt.
const HERE_COLOR = "#1a73e8"
const HERE_ZOOM = 12
const NOTE_SECONDS = 7
// A popup's widest content: on a phone narrower, so that it fits beside the map's buttons.
const POPUP_WIDTH = 320
const PHONE_POPUP_WIDTH = 280
const LOCATE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" ' +
  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
  '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/>' +
  '<path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>'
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
// The species reported in each state in past years, for one day (pastYears.day): as they are
// read, by "around 2019" (around this date) and "year 2024" (through that year), each with the
// number of Sundays it was reported on, and once a state's years are all in, each species'
// number of years of either kind and of Sundays through the year.
const pastYears = { day: "", read: new Map(), counts: new Map() }
let pastReading = null
let statusArgs = null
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
  const { personal = false, size = 16, label = "", strength = 1, mega = false } = options || {}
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
  let ring = ""
  if (mega) {
    const circle = '<circle cx="10" cy="10" r="10.6" fill="none"'
    ring = `${circle} stroke="#ffffff" stroke-width="3.4"/>` +
      `${circle} stroke="${MEGA_COLOR}" stroke-width="2"/>`
  }
  const box = mega ? "-2.5 -2.5 25 25" : "0 0 20 20"
  return `<svg viewBox="${box}" width="${size}" height="${size}" aria-hidden="true">` +
    `${ring}${backing}<g ${paint}>${SHAPES[kind]}</g>${text}</svg>`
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

// The same marker as pinSvg draws, painted on the map's canvas: around a mega a ring, then a
// white backing, a thin dark halo so that a faint marker still stands out, the fill, the
// outline and the number.
function drawPin(context, point, pin) {
  const unit = pin.size / 20
  context.setLineDash([])
  context.globalAlpha = 1
  if (pin.mega) {
    context.beginPath()
    context.arc(point.x, point.y, pin.size / 2 + 1, 0, 2 * Math.PI)
    context.lineWidth = 4.4
    context.strokeStyle = "#ffffff"
    context.stroke()
    context.lineWidth = 2.6
    context.strokeStyle = MEGA_COLOR
    context.stroke()
  }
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

// A row with its kind and bird, as the map would show it, or null when it is not shown: its
// kind is not shown, it is a rare non-lifer regular in its state at some time of year, it is
// older than the cutoff or outside the states chosen, or it is a personal location or an
// unconfirmed rarity while those are hidden.
function itemOf(row, cutoff) {
  const kind = kindOf(row)
  if (!kind || !settings[KINDS[kind].setting]) {
    return null
  }
  if (kind === "rarity" && !isTrueRarity(row)) {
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
  return STATES.filter((state) => kilometresToState(home, state) <= reachKm)
}

// How far a place is from a state: from the nearest of its parts, or of its corners.
function kilometresToState(place, state) {
  const parts = state.parts || [state.corners]
  return Math.min(...parts.map((corners) => kilometresToCorners(place, corners)))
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

// Whether no switch can show a species: it is on the life list and not added, and wherever it
// is flagged in a state chosen it is a regular bird of that state (a Great Egret in December),
// which is left off the rare non-lifers. Whether it is reliable near home then changes nothing.
// Until a state's past years are read, a bird flagged there may still be a true rarity.
function neverShown(species) {
  if ((life.size > 0 && !life.has(species)) || added.has(species)) {
    return false
  }
  for (const row of rows.values()) {
    if (row.flagged && row.species === species && settings.states.includes(row.region)) {
      const past = pastOf(row)
      if (!past || past.tier !== "plain") {
        return false
      }
    }
  }
  return true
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
  pastReading = null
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
  if (!keepView && !viewOnHere) {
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
  // With every flagged report in, the past years are read while the species lists are: at
  // once from the days the program keeps, or from eBird beside the lists.
  const pastRead = readPastYears(loadId)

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
    const unneeded = task.forHome && neverShown(task.code)
    const reliableNow = task.forHome && home && settings.homeMiles && reliableSoFar(task.birds)
    if (!unneeded && reliableNow) {
      homeRead.miles = Math.max(homeRead.miles, settings.homeMiles)
    } else if (!unneeded) {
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
  if (!userMovedMap && !keepView && !viewOnHere) {
    fitToMarkers()
  }
  await pastRead
}

async function guarded(what, work) {
  try {
    await work()
  } catch (error) {
    problems.push(`${what}: ${error.message}`)
  }
}

// ---------------------------------------------------------------- past years

// The day on this device, as eBird writes it (2026-12-18).
function localDay() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${month}-${day}`
}

// The same date in an earlier year, where 29 February is the 28th in a year without it.
function sameDateIn(day, year) {
  const [, month, date] = day.split("-")
  const leap = new Date(year, 1, 29).getDate() === 29
  return `${year}-${month}-${month === "02" && date === "29" && !leap ? "28" : date}`
}

// In each state chosen where eBird has flagged a species, read the species reported around
// this date in each of the last PAST_YEARS years and through each of the last SEASON_YEARS, a
// year a request. Once a state's years are all in, its tiers count and the
// map and the lists are drawn again. The years read are kept for the day; one that failed is
// asked for again at the next load.
async function readPastYears(loadId) {
  const day = localDay()
  if (pastYears.day !== day) {
    pastYears.day = day
    pastYears.read.clear()
    pastYears.counts.clear()
  }
  const wanted = new Set()
  for (const row of rows.values()) {
    if (row.flagged && row.species && settings.states.includes(row.region)) {
      wanted.add(row.region)
    }
  }
  const thisYear = Number(day.slice(0, 4))
  const tasks = []
  for (const state of STATES) {
    if (!wanted.has(state.code) || pastYears.counts.has(state.code)) {
      continue
    }
    if (!pastYears.read.has(state.code)) {
      pastYears.read.set(state.code, new Map())
    }
    const read = pastYears.read.get(state.code)
    for (let back = 1; back <= PAST_YEARS; back += 1) {
      const key = `around ${thisYear - back}`
      if (!read.has(key)) {
        tasks.push({ state, key, route: "/api/history", date: sameDateIn(day, thisYear - back) })
      }
    }
    for (let back = 1; back <= SEASON_YEARS; back += 1) {
      const key = `year ${thisYear - back}`
      if (!read.has(key)) {
        tasks.push({ state, key, route: "/api/history-year", year: thisYear - back })
      }
    }
  }
  if (!tasks.length) {
    return
  }
  pastReading = { done: 0, total: tasks.length }
  drawStatusAgain()
  await runPool(tasks, async (task) => {
    if (loadId !== loadCount) {
      return
    }
    await guarded(`past years in ${task.state.short}`, async () => {
      const when = task.date ? { date: task.date } : { year: task.year }
      const answer = await api(task.route, { region: task.state.code, ...when })
      const read = pastYears.read.get(task.state.code)
      if (pastYears.day !== day || !read) {
        return
      }
      read.set(task.key, { counts: new Map(Object.entries(answer.counts)), days: answer.days })
      if (read.size === PAST_YEARS + SEASON_YEARS) {
        pastYears.counts.set(task.state.code, yearsOfSpecies(read))
        render()
      }
    })
    if (loadId === loadCount) {
      pastReading.done += 1
      drawStatusAgain()
    }
  })
  if (loadId === loadCount) {
    pastReading = null
    drawStatusAgain()
  }
}

// In how many of the years read each species was reported, around this date and through the
// year, and on how many Sundays through the year.
function yearsOfSpecies(read) {
  const around = new Map()
  const through = new Map()
  const throughDays = new Map()
  let sundays = 0
  for (const [key, answer] of read) {
    const years = key.startsWith("around") ? around : through
    if (years === through) {
      sundays += answer.days
    }
    for (const [code, days] of answer.counts) {
      years.set(code, (years.get(code) || 0) + 1)
      if (years === through) {
        throughDays.set(code, (throughDays.get(code) || 0) + days)
      }
    }
  }
  return { around, through, throughDays, sundays }
}

// How seldom a flagged report's species was reported in its state in the past years: its
// tier, its years around this date, its years and Sundays through the year, and the state.
// Null for a report eBird has not flagged, and until its state's years are all in.
function pastOf(row) {
  const counts = row.flagged && row.species ? pastYears.counts.get(row.region) : null
  if (!counts) {
    return null
  }
  const years = counts.around.get(row.species) || 0
  const yearRound = counts.through.get(row.species) || 0
  const yearDays = counts.throughDays.get(row.species) || 0
  const regular = yearRound >= REGULAR_SEASON_YEARS && yearDays >= REGULAR_SEASON_DAYS
  let tier = "plain"
  if (yearDays === 0 && years <= MEGA_MOST_YEARS) {
    tier = "mega"
  } else if (!regular && years <= RARE_MOST_YEARS) {
    tier = "rare"
  }
  return { tier, years, yearDays, sundays: counts.sundays, region: row.region }
}

// Whether a rare non-lifer's report is shown: unless its state's past years make its bird a
// regular one there (pastOf). Until they are read, every flagged report is.
function isTrueRarity(row) {
  const past = pastOf(row)
  return !past || past.tier !== "plain"
}

// Of two such answers, the rarer: the higher tier, then the fewer years around this date.
function rarer(first, second) {
  if (!first || !second) {
    return first || second
  }
  const gap = TIER_RANK[second.tier] - TIER_RANK[first.tier] || second.years - first.years
  return gap < 0 ? second : first
}

function isMega(entry) {
  return Boolean(entry.past) && entry.past.tier === "mega"
}

// Where a bird comes in its group: megas, then rare birds, then the rest.
function tierRank(entry) {
  return entry.past ? TIER_RANK[entry.past.tier] : TIER_RANK.plain
}

// The tag after a bird's name for how rare it is in its state: MEGA for a mega, and "rare" for
// a rare bird unless it is listed among the rare non-lifers already. A bird regular there at
// some time of year has none, however eBird flags it.
function rarityTag(entry) {
  if (isMega(entry)) {
    return element("span", "tag mega", "MEGA")
  }
  const rare = Boolean(entry.past) && entry.past.tier === "rare" && entry.kind !== "rarity"
  return rare ? element("span", "tag rare", "rare") : null
}

// What a marker's box says of a bird's past years in its state.
function pastText(past) {
  const state = STATES.find((each) => each.code === past.region)
  const around = `Reported in ${state ? state.short : past.region} within two weeks of this ` +
    `date in ${past.years} of the last ${PAST_YEARS} years`
  const through = `on ${past.yearDays} of ${past.sundays} Sundays, one a month, in the last ` +
    `${SEASON_YEARS} years`
  if (past.tier !== "plain") {
    return `${around}, and ${through}`
  }
  if (past.years <= RARE_MOST_YEARS) {
    return `${around}, but ${through}: regular there at some time of year`
  }
  return around
}

// The species lists to read. Near the home base, nearest state first: every species reported
// there that could be left out, being wanted or flagged in a state chosen. These come first,
// so that a bird is left out before it would be shown, and a list read only for the home base
// (forHome) is skipped once the states read before show reliable every bird it decides on:
// the species, and its forms flagged in a state chosen. It is skipped as well when no switch
// can show the species (neverShown), which is most flagged birds once the past years are
// read. Then in each state chosen: every species wanted there. A list is read once, whatever
// asks for it.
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
      return kilometresToState(home, first) - kilometresToState(home, second)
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
  statusArgs = [focused, places, leftOut]
  drawStatus(...statusArgs)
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
      const marks = { flagged: false, confirmed: false, past: null }
      birds.set(item.bird.code, { ...start, days: 0, ...marks })
    }
    const entry = birds.get(item.bird.code)
    entry.flagged = entry.flagged || item.row.flagged
    entry.confirmed = entry.confirmed || item.row.confirmed
    entry.past = rarer(entry.past, pastOf(item.row))
    if (item.row.time > entry.latest.time) {
      entry.latest = item.row
    }
  }
  markerLayer.clearLayers()
  const pins = []
  for (const place of places.values()) {
    const entries = Array.from(place.birds.values())
    entries.sort((first, second) => {
      return KINDS[first.kind].rank - KINDS[second.kind].rank || tierRank(first) - tierRank(second)
    })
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
      mega: entries.some(isMega),
    }
    const marker = new PinMarker([place.row.lat, place.row.lng], {
      renderer: pinRenderer,
      radius: size / 2 + (pin.mega ? MEGA_RING : 0),
      pin,
    })
    marker.bindPopup(() => popupFor(place.row, entries), { maxWidth: POPUP_WIDTH })
    const hover = { direction: "top", offset: [0, -size / 2] }
    marker.bindTooltip(() => element("span", "", hoverText(place.row, entries)), hover)
    pins.push(marker)
  }
  // Drawn in this order, so the last are on top: rare non-lifers first and lifers last, then
  // the markers with a mega, and within each the big markers first, where a small one would
  // otherwise hide under them.
  pins.sort((first, second) => {
    const megaGap = first.options.pin.mega - second.options.pin.mega
    const rankGap = KINDS[second.options.pin.kind].rank - KINDS[first.options.pin.kind].rank
    return megaGap || rankGap || second.options.pin.size - first.options.pin.size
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
    heading.append(ebirdLink(placeRow.locName, "hotspot", placeRow.locId))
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
    const bird = element("strong")
    bird.append(ebirdLink(entry.bird.name, "species", entry.bird.code))
    const name = element("span")
    name.append(bird, count, ...tagsFor(entry))
    const when = element("span", "when", `${whenText(entry.latest)} · `)
    when.append(ebirdLink("checklist", "checklist", entry.latest.subId))
    if (entry.checklists > 1) {
      when.append(` · ${evidenceText(entry)} within ${NEARBY_KM} km`)
    }
    line.append(glyph, name, when)
    if (entry.past) {
      line.append(element("span", "when", pastText(entry.past)))
    }
    list.append(line)
  }
  box.append(list)
  for (const listener of popupListeners) {
    listener(box, placeRow)
  }
  return box
}

// A link to eBird's page of a species (by the code of the taxon reported, so a hybrid or a
// subspecies group has its own), a hotspot or a checklist, opened in a new tab. eBird is not
// told the map's own address, with this computer's name on the tailnet.
function ebirdLink(text, kind, id) {
  const link = element("a", "", text)
  link.href = `https://ebird.org/${kind}/${encodeURIComponent(id)}`
  link.target = "_blank"
  link.rel = "noopener noreferrer"
  return link
}

function tagsFor(entry) {
  const tags = []
  const rarity = rarityTag(entry)
  if (rarity) {
    tags.push(rarity)
  }
  if (entry.flagged && !entry.confirmed) {
    tags.push(element("span", "tag", "unconfirmed"))
  }
  if (entry.latest.escapee) {
    tags.push(element("span", "tag", "escapee"))
  }
  return tags
}

function drawList(shown, leftOut) {
  const birds = new Map()
  for (const item of shown) {
    if (!birds.has(item.bird.code)) {
      const start = { bird: item.bird, kind: item.kind, places: new Set(), latest: item.row }
      birds.set(item.bird.code, { ...start, flagged: false, past: null })
    }
    const entry = birds.get(item.bird.code)
    entry.places.add(placeKey(item.row))
    entry.flagged = entry.flagged || item.row.flagged
    entry.past = rarer(entry.past, pastOf(item.row))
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
    entries.sort((first, second) => {
      return tierRank(first) - tierRank(second) || second.latest.time - first.latest.time
    })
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
  const rarity = rarityTag(entry)
  if (rarity) {
    name.append(rarity)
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
  if (pastReading) {
    const { done, total } = pastReading
    parts.push(`checking past years for rarities (${done} of ${total})`)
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

// The status again, as the last drawing left it, with what has been read since.
function drawStatusAgain() {
  if (statusArgs) {
    drawStatus(...statusArgs)
  }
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

// ---------------------------------------------------------------- where you are

// The button under the zoom buttons shows where this device is, and keeps the dot up to date
// while it is on. The browser asks once whether the page may know it, and tells it only on a
// page opened as https or as localhost. The position stays in this page: nothing is sent,
// though the map's tiles of where you are come from OpenStreetMap, as for any place shown.
let hereLayer = null
let lastHere = null
// Whether the map was brought to the dot: a load then leaves the map there instead of fitting
// it to the markers, until the dot is turned off or a state is added.
let viewOnHere = false

const LocateControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd() {
    const bar = L.DomUtil.create("div", "leaflet-bar locate")
    const button = L.DomUtil.create("a", "", bar)
    button.id = "locate"
    button.href = "#"
    button.setAttribute("role", "button")
    button.setAttribute("aria-pressed", "false")
    button.title = "Show where you are"
    button.setAttribute("aria-label", "Show where you are")
    button.innerHTML = LOCATE_ICON
    L.DomEvent.disableClickPropagation(bar)
    L.DomEvent.on(button, "click", (event) => {
      L.DomEvent.preventDefault(event)
      pressLocate()
    })
    return bar
  },
})

// On: find the device and bring it into view. On already: bring the dot back into view when
// the map has moved away from it, or else turn it off.
function pressLocate() {
  if (!settings.showHere) {
    turnLocateOn()
    return
  }
  if (lastHere && !map.getBounds().contains(lastHere.latlng)) {
    drawHere(lastHere, true)
    return
  }
  turnLocateOff()
}

function turnLocateOn() {
  if (!window.isSecureContext || !navigator.geolocation) {
    showMapNote("The browser gives the page your location only when it is opened as https " +
      "(through Tailscale on a phone) or as localhost.")
    return
  }
  settings.showHere = true
  saveSettings()
  lastHere = null
  byId("locate").setAttribute("aria-pressed", "true")
  map.locate({ watch: true, setView: false, enableHighAccuracy: true, maximumAge: 15000,
    timeout: 30000 })
}

function turnLocateOff() {
  settings.showHere = false
  saveSettings()
  map.stopLocate()
  hereLayer.clearLayers()
  lastHere = null
  viewOnHere = false
  byId("locate").setAttribute("aria-pressed", "false")
}

// Draw the dot, and on the first fix (or when asked) fit the map to it: close enough to see
// the birds around, and above an open sheet on a phone.
function drawHere(found, bringIntoView) {
  hereLayer.clearLayers()
  L.circle(found.latlng, { radius: found.accuracy, pane: "here", interactive: false,
    stroke: false, fillColor: HERE_COLOR, fillOpacity: 0.12 }).addTo(hereLayer)
  L.circleMarker(found.latlng, { radius: 7, pane: "here", interactive: false, color: "#ffffff",
    weight: 2.5, fillColor: HERE_COLOR, fillOpacity: 1 }).addTo(hereLayer)
  if (bringIntoView) {
    userMovedMap = true
    viewOnHere = true
    const fit = () => {
      map.fitBounds(found.bounds, { maxZoom: Math.max(map.getZoom(), HERE_ZOOM), ...fitPadding() })
    }
    // Leaflet (1.9) drops a new view while a zoom is under way, as when a load has just fitted
    // the map to the markers, and starts a zoom only at the next frame. So look one frame
    // later, and wait for that zoom to end.
    requestAnimationFrame(() => {
      if (map._animatingZoom) {
        map.once("zoomend", fit)
      } else {
        fit()
      }
    })
  }
}

function wireHere() {
  map.createPane("here")
  map.getPane("here").style.zIndex = 620
  map.getPane("here").style.pointerEvents = "none"
  hereLayer = L.layerGroup().addTo(map)
  new LocateControl().addTo(map)
  map.on("locationfound", (event) => {
    if (!settings.showHere) {
      return
    }
    const first = lastHere === null
    lastHere = { latlng: event.latlng, accuracy: event.accuracy, bounds: event.bounds }
    drawHere(lastHere, first)
  })
  map.on("locationerror", (event) => {
    if (!settings.showHere) {
      return
    }
    if (event.code === 1) {
      turnLocateOff()
      showMapNote("Your location is not allowed for this page: allow it in the browser's " +
        "settings.")
    } else if (!lastHere) {
      showMapNote("Your location could not be found yet. The dot comes when it is.")
    }
  })
  if (settings.showHere) {
    turnLocateOn()
  }
}

// A short note over the top of the map, for a few seconds.
let noteTimer = null

function showMapNote(text) {
  const note = byId("mapNote")
  note.textContent = text
  note.hidden = false
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => {
    note.hidden = true
  }, NOTE_SECONDS * 1000)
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
        viewOnHere = false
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
    const label = glyph.dataset.label
    const mega = glyph.dataset.mega === "true"
    glyph.innerHTML = pinSvg(glyph.dataset.kind, { strength, size, label, mega })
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
  map.on("popupopen", keepPopupClear)
}

// A popup that opens is laid out again and the map panned to show it clear of what covers the
// map: the buttons at its top left, and the open sheet on a phone or the route panel beside
// it. On a phone it is narrower, so that it fits beside the buttons.
function keepPopupClear(event) {
  const popup = event.popup
  const mapBox = map.getContainer().getBoundingClientRect()
  const buttons = map.getContainer().querySelector(".leaflet-top.leaflet-left")
  const left = buttons ? buttons.getBoundingClientRect().right - mapBox.left + 4 : 5
  const [right, bottom] = fitPadding().paddingBottomRight
  popup.options.maxWidth = PHONE.matches ? PHONE_POPUP_WIDTH : POPUP_WIDTH
  popup.options.autoPanPaddingTopLeft = L.point(left, 5)
  popup.options.autoPanPaddingBottomRight = L.point(right, bottom)
  popup.update()
}

async function start() {
  startMap()
  wireHere()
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
