"use strict"

// Needs map, the page's side. The life list and the added species live here, in this browser's
// storage, and are matched to eBird's names here. The program that serves the page is asked
// only for public reports by state and species code. Leaflet (the global L) draws the map.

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
const DARK_INK = "#1d2327"
const NEW_ENGLAND = [[40.95, -73.75], [47.5, -66.9]]
const STATES = [
  { code: "US-CT", short: "CT" },
  { code: "US-MA", short: "MA" },
  { code: "US-ME", short: "ME" },
  { code: "US-NH", short: "NH" },
  { code: "US-RI", short: "RI" },
  { code: "US-VT", short: "VT" },
]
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
  states: STATES.map((state) => state.code),
  showLifer: true,
  showAdded: true,
  showRarity: true,
  hideUnconfirmed: false,
  hidePersonal: false,
  lifeText: "",
  addedText: "",
}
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
// Called after each redraw with the rows on show and each bird's rows (the route panel listens).
const renderListeners = []
// Called with a popup's box and its place, to add to the popup (conditions.js adds its check).
const popupListeners = []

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

// The rows of the last days that pass every switch except the single-species focus, each
// with its kind and bird.
function shownRows(days) {
  const cutoff = Date.now() - days * 24 * HOUR_MS
  const shown = []
  for (const row of rows.values()) {
    const kind = kindOf(row)
    if (!kind || !settings[KINDS[kind].setting]) {
      continue
    }
    if (row.time < cutoff || !settings.states.includes(row.region)) {
      continue
    }
    if (settings.hidePersonal && row.personal) {
      continue
    }
    if (settings.hideUnconfirmed && row.flagged && !row.confirmed) {
      continue
    }
    shown.push({ row, kind, bird: birdOf(row, kind) })
  }
  return shown
}

function placeKey(row) {
  return row.locId || `${row.lat.toFixed(4)},${row.lng.toFixed(4)}`
}

// ---------------------------------------------------------------- loading

async function loadEverything() {
  loadCount += 1
  const loadId = loadCount
  const states = STATES.filter((state) => settings.states.includes(state.code))
  rows.clear()
  flaggedKeys.clear()
  loadedStates.clear()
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
  fitToMarkers()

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

  const tasks = []
  for (const state of states) {
    await guarded(`the species list of ${state.short}`, async () => {
      const recent = await api("/api/recent", { region: state.code, back: FETCH_DAYS })
      for (const code of wantedCodes(recent, state)) {
        tasks.push({ state, code })
      }
    })
  }
  let done = 0
  await runPool(tasks, async (task) => {
    if (loadId !== loadCount) {
      return
    }
    await guarded(`${task.code} in ${task.state.short}`, async () => {
      const parameters = { region: task.state.code, code: task.code, back: FETCH_DAYS }
      const reports = await api("/api/species", parameters)
      if (loadId === loadCount) {
        addReports(reports, task.state.code, "species")
      }
    })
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
  for (const state of states) {
    loadedStates.add(state.code)
  }
  loading = false
  render()
  if (!userMovedMap) {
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
  const shown = shownRows(settings.days)
  drawList(shown)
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
  drawStatus(focused, places)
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

function drawList(shown) {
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
      list.append(birdButton(entry))
    }
  }
  if (!birds.size && !loading) {
    list.append(element("div", "empty", "No reports match these settings."))
  }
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

function drawStatus(shown, places) {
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
}

function fitToMarkers() {
  const positions = []
  markerLayer.eachLayer((marker) => positions.push(marker.getLatLng()))
  if (positions.length) {
    map.fitBounds(L.latLngBounds(positions).pad(0.08), { maxZoom: 13, ...fitPadding() })
  }
}

// Room to leave when the map is fitted to something: the route panel covers the map's right
// side while it floats over it (on a wide screen, when open).
function fitPadding() {
  const panel = byId("planner")
  const floating = getComputedStyle(panel).position === "absolute" && byId("plannerBox").open
  const right = floating ? panel.offsetWidth + 28 : 16
  return { paddingTopLeft: [16, 16], paddingBottomRight: [right, 16] }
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

function startMap() {
  map = L.map("map", { zoomSnap: 0.5 })
  map.fitBounds(NEW_ENGLAND)
  const credit = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ' +
    'contributors &middot; Bird data: <a href="https://ebird.org">eBird.org</a>'
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: credit,
  }).addTo(map)
  pinRenderer = L.canvas({ padding: 0.5 })
  markerLayer = L.layerGroup().addTo(map)
  map.on("dragstart", () => {
    userMovedMap = true
  })
  map.getContainer().addEventListener("wheel", () => {
    userMovedMap = true
  })
}

async function start() {
  startMap()
  wireControls()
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
  loadEverything()
}

start()
