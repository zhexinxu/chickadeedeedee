"use strict"

// Needs map: rain, wind and tide for a place on a day. Loaded after app.js and before
// planner.js, which shows them under each stop of a route. The popup of a public hotspot has
// a button for the same check at that place.
//
// The page asks the local server, which reads the National Weather Service's hourly forecast
// and NOAA's tide predictions. It is given the places' positions and the day. The weather
// service then gets each position rounded to about a kilometre, and the tide service the
// number of the nearest tide station within 12 km. The start of a route is never among the
// places, and neither is a personal location.

const MORNING_FROM_HOUR = 6
const AFTERNOON_FROM_HOUR = 12
const HALF_DAY_HOURS = 6
const DAYS_OFFERED = 7
// The server reads rain, wind and tide for days up to this many days ahead (its DAYS_AHEAD).
// A trip's later days can lie beyond.
const CONDITIONS_DAYS_AHEAD = 8
const CONDITIONS_KEPT_MS = 30 * 60 * 1000
const FAILED_KEPT_MS = 60 * 1000
const MOST_PLACES_ASKED = 12
// From this chance of rain or snow a stop's forecast is set in bold.
const WET_FROM_PERCENT = 50
// The sky's words come from the wettest hour when rain is at least this likely.
const SKY_OF_WETTEST_FROM_PERCENT = 15
// High and low waters outside these hours of the day are not listed.
const TIDE_FROM_HOUR = 4
const TIDE_TO_HOUR = 21
const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short", month: "short", day: "numeric",
})

// What the server answered, by place and day, with the time until which it is kept.
const conditionsKnown = new Map()
const conditionsAsked = new Set()
let openPopup = null

function pointKey(place) {
  return `${place.lat.toFixed(4)},${place.lng.toFixed(4)}`
}

function asPoint(place) {
  return { lat: Number(place.lat.toFixed(4)), lng: Number(place.lng.toFixed(4)) }
}

async function postJson(route, body) {
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const answer = await response.json()
  if (!response.ok) {
    throw new Error(answer.error || `status ${response.status}`)
  }
  return answer
}

// ---------------------------------------------------------------- the day

// A date as YYYY-MM-DD on this computer's clock.
function dayStamp(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

function dateOfStamp(stamp) {
  const [year, month, day] = stamp.split("-").map(Number)
  return new Date(year, month - 1, day)
}

// Today and the days after it that the hourly forecast reaches.
function daysOffered() {
  const days = []
  for (let ahead = 0; ahead < DAYS_OFFERED; ahead += 1) {
    const date = new Date()
    date.setDate(date.getDate() + ahead)
    let label = WEEKDAY_FORMAT.format(date)
    if (ahead === 0) {
      label = `Today, ${label}`
    } else if (ahead === 1) {
      label = `Tomorrow, ${label}`
    }
    days.push({ stamp: dayStamp(date), label })
  }
  return days
}

// The day chosen in the route panel, or today when the stored choice has passed.
function planDay() {
  const stamps = daysOffered().map((day) => day.stamp)
  return stamps.includes(settings.planDay) ? settings.planDay : stamps[0]
}

// Whether rain, wind and tide can be read for a day (see CONDITIONS_DAYS_AHEAD).
function conditionsReach(day) {
  const today = dateOfStamp(dayStamp(new Date()))
  const ahead = Math.round((dateOfStamp(day) - today) / (24 * HOUR_MS))
  return ahead <= CONDITIONS_DAYS_AHEAD
}

function halfDayFrom(half) {
  return half === "afternoon" ? AFTERNOON_FROM_HOUR : MORNING_FROM_HOUR
}

function hourText(hour) {
  if (hour === 12) {
    return "noon"
  }
  return hour < 12 ? `${hour || 12} AM` : `${hour - 12} PM`
}

function clockText(clock) {
  const [hour, minute] = clock.split(":").map(Number)
  const suffix = hour < 12 ? "AM" : "PM"
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${suffix}`
}

function conditionsHeading(day, half) {
  const from = halfDayFrom(half)
  const hours = `${hourText(from)} to ${hourText(from + HALF_DAY_HOURS)}`
  return `Rain, wind and tide for ${WEEKDAY_FORMAT.format(dateOfStamp(day))}, ${hours}`
}

// ---------------------------------------------------------------- asking

function conditionsKey(place, day) {
  return `${pointKey(place)}|${day}`
}

// What is known of a place on a day, or null when nothing is or it has grown old.
function conditionsOf(place, day) {
  const kept = conditionsKnown.get(conditionsKey(place, day))
  return kept && Date.now() < kept.until ? kept.place : null
}

// Ask the local server about the places not read in the last half hour. Returns whether
// anything was asked. A failure is kept for a minute, as a place with a problem to show.
async function askConditions(places, day) {
  const wanted = new Map()
  for (const place of places) {
    const key = conditionsKey(place, day)
    const kept = conditionsKnown.get(key)
    const fresh = kept && Date.now() < kept.until
    if (!fresh && !conditionsAsked.has(key) && wanted.size < MOST_PLACES_ASKED) {
      wanted.set(key, place)
    }
  }
  if (!wanted.size) {
    return false
  }
  const keys = Array.from(wanted.keys())
  keys.forEach((key) => conditionsAsked.add(key))
  try {
    const points = Array.from(wanted.values()).map(asPoint)
    const answer = await postJson("/api/conditions", { day, points })
    const until = Date.now() + CONDITIONS_KEPT_MS
    keys.forEach((key, index) => {
      conditionsKnown.set(key, { until, place: answer.places[index] })
    })
  } catch (error) {
    const problems = [`no forecast or tide table (${error.message})`]
    const failed = { hours: [], updated: "", tide: null, problems }
    const until = Date.now() + FAILED_KEPT_MS
    keys.forEach((key) => {
      conditionsKnown.set(key, { until, place: failed })
    })
  } finally {
    keys.forEach((key) => conditionsAsked.delete(key))
  }
  return true
}

// ---------------------------------------------------------------- words

function mostCommon(values) {
  const counts = new Map()
  let best = ""
  for (const value of values) {
    counts.set(value, (counts.get(value) || 0) + 1)
    if (!best || counts.get(value) > counts.get(best)) {
      best = value
    }
  }
  return best
}

function rangeText(numbers, unit) {
  const lowest = Math.min(...numbers)
  const highest = Math.max(...numbers)
  return lowest === highest ? `${lowest}${unit}` : `${lowest} to ${highest}${unit}`
}

// The forecast for one half of the day in a few words: the highest chance of rain or snow
// and its hour, the sky, the wind's usual direction and range, and the temperature range.
// Hours of today that have passed are left out.
function forecastWords(hours, day, half) {
  const now = new Date()
  const halfFrom = halfDayFrom(half)
  const from = day === dayStamp(now) ? Math.max(halfFrom, now.getHours()) : halfFrom
  const inHalf = hours.filter((hour) => {
    return hour.hour >= from && hour.hour < halfFrom + HALF_DAY_HOURS
  })
  if (!inHalf.length) {
    return null
  }
  let wettest = inHalf[0]
  for (const hour of inHalf) {
    if (hour.rain > wettest.rain) {
      wettest = hour
    }
  }
  const middle = inHalf[Math.floor(inHalf.length / 2)]
  const sky = wettest.rain >= SKY_OF_WETTEST_FROM_PERCENT ? wettest.sky : middle.sky
  let rain = "No rain or snow expected"
  if (wettest.rain > 0) {
    rain = `Rain or snow: up to ${wettest.rain}% at ${hourText(wettest.hour)}`
  }
  const parts = []
  if (sky) {
    parts.push(sky.toLowerCase())
  }
  const speeds = inHalf.map((hour) => hour.wind).filter((speed) => speed !== null)
  if (speeds.length) {
    const direction = mostCommon(inHalf.map((hour) => hour.direction).filter(Boolean))
    parts.push(["wind", direction, rangeText(speeds, " mph")].filter(Boolean).join(" "))
  }
  const degrees = inHalf.map((hour) => hour.temperature).filter((value) => value !== null)
  if (degrees.length) {
    parts.push(rangeText(degrees, "°F"))
  }
  return { rain, rest: parts.join(" · "), wet: wettest.rain >= WET_FROM_PERCENT }
}

function forecastLine(place, day, half) {
  const line = element("div")
  const words = forecastWords(place.hours, day, half)
  if (!words) {
    const today = day === dayStamp(new Date())
    line.textContent = today ? "The forecast has no hours left in this half of today." :
      "No hourly forecast yet for this half of the day."
    return line
  }
  line.append(element(words.wet ? "strong" : "span", "", words.rain))
  if (words.rest) {
    line.append(` · ${words.rest}`)
  }
  return line
}

// A station's name as NOAA writes it, except that a name all in capitals gets lower case.
function stationName(name) {
  if (name !== name.toUpperCase()) {
    return name
  }
  return name.toLowerCase().replace(/(^|[\s-])[a-z]/g, (letter) => letter.toUpperCase())
}

// The day's high and low waters at the nearest station, those in the chosen half in bold.
function tideLine(tide, half) {
  const line = element("div")
  const from = halfDayFrom(half)
  const distance = tide.km >= 1 ? `, ${Math.round(tide.km)} km away` : ""
  line.append(`Tide at ${stationName(tide.station)}${distance}: `)
  const shown = tide.events.filter((event) => {
    const hour = Number(event.time.slice(0, 2))
    return hour >= TIDE_FROM_HOUR && hour < TIDE_TO_HOUR
  })
  shown.forEach((event, index) => {
    const hour = Number(event.time.slice(0, 2))
    const inHalf = hour >= from && hour < from + HALF_DAY_HOURS
    const text = `${event.high ? "high" : "low"} ${clockText(event.time)} (${event.feet} ft)`
    line.append(element(inHalf ? "strong" : "span", "", text))
    if (index < shown.length - 1) {
      line.append(" · ")
    }
  })
  if (!shown.length) {
    line.append("no high or low water in the daytime")
  }
  return line
}

// The lines for one place: the forecast, the tide where a station is near, and what could
// not be read. Null when the place has not been asked about.
function conditionsBlock(place, day, half) {
  const known = conditionsOf(place, day)
  const box = element("div", "conditions")
  if (!known) {
    if (!conditionsAsked.has(conditionsKey(place, day))) {
      return null
    }
    box.append(element("div", "", "Reading rain, wind and tide…"))
    return box
  }
  const forecastRead = !known.problems.some((problem) => problem.startsWith("no forecast"))
  if (forecastRead) {
    box.append(forecastLine(known, day, half))
  }
  if (known.tide) {
    box.append(tideLine(known.tide, half))
  }
  for (const problem of known.problems) {
    box.append(element("div", "problem", `Not read: ${problem}.`))
  }
  return box
}

// ---------------------------------------------------------------- controls

// The popup of a public hotspot gets a button that reads rain, wind and tide there, for the
// day and half of the day chosen in the route panel. Once read, they are shown in its place.
function addPopupCheck(box, placeRow) {
  if (placeRow.personal) {
    return
  }
  const place = { lat: placeRow.lat, lng: placeRow.lng }
  const day = planDay()
  const holder = element("div", "popup-conditions")
  box.append(holder)
  const block = conditionsBlock(place, day, settings.halfDay)
  if (block) {
    holder.append(element("div", "hint", conditionsHeading(day, settings.halfDay)), block)
    return
  }
  const button = element("button", "popup-check", "Rain, wind and tide here")
  button.type = "button"
  holder.append(button)
  button.addEventListener("click", async () => {
    button.disabled = true
    button.textContent = "Reading…"
    await askConditions([place], day)
    if (openPopup) {
      // Builds the popup again, now with what was read.
      openPopup.update()
    }
  })
}

function wireConditions() {
  const select = byId("planDay")
  for (const day of daysOffered()) {
    const option = element("option", "", day.label)
    option.value = day.stamp
    select.append(option)
  }
  select.value = planDay()
  select.addEventListener("change", () => {
    settings.planDay = select.value
    saveSettings()
    drawPlan(false)
  })
  popupListeners.push(addPopupCheck)
  map.on("popupopen", (event) => {
    openPopup = event.popup
  })
  map.on("popupclose", () => {
    openPopup = null
  })
}

wireConditions()
