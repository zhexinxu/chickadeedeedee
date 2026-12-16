"use strict"

// Needs map: the towns that a route's start or the home base can be named by. Loaded before
// app.js and planner.js, which both use it. No address service is ever asked: a place that is
// not on this list is typed as latitude, longitude (or, for a route's start, picked on the map).

const TOWNS = [
  ["Boston, MA", 42.36, -71.06], ["Cambridge, MA", 42.37, -71.11],
  ["Worcester, MA", 42.26, -71.8], ["Springfield, MA", 42.1, -72.59],
  ["Lowell, MA", 42.63, -71.32], ["Newburyport, MA", 42.81, -70.88],
  ["Gloucester, MA", 42.62, -70.66], ["Plymouth, MA", 41.96, -70.67],
  ["Hyannis, MA", 41.65, -70.28], ["New Bedford, MA", 41.64, -70.93],
  ["Amherst, MA", 42.37, -72.52], ["Pittsfield, MA", 42.45, -73.25],
  ["Providence, RI", 41.82, -71.41], ["Newport, RI", 41.49, -71.31],
  ["Westerly, RI", 41.38, -71.83], ["Hartford, CT", 41.76, -72.68],
  ["New Haven, CT", 41.31, -72.92], ["New London, CT", 41.36, -72.1],
  ["Bridgeport, CT", 41.18, -73.19], ["Stamford, CT", 41.05, -73.54],
  ["Portland, ME", 43.66, -70.26], ["Augusta, ME", 44.31, -69.78],
  ["Bangor, ME", 44.8, -68.77], ["Bar Harbor, ME", 44.39, -68.2],
  ["Portsmouth, NH", 43.07, -70.76], ["Manchester, NH", 42.99, -71.46],
  ["Nashua, NH", 42.77, -71.47], ["Concord, NH", 43.21, -71.54],
  ["Keene, NH", 42.93, -72.28], ["Burlington, VT", 44.48, -73.21],
  ["Montpelier, VT", 44.26, -72.58], ["Rutland, VT", 43.61, -72.97],
  ["Brattleboro, VT", 42.85, -72.56],
  ["Denver, CO", 39.74, -104.99], ["Boulder, CO", 40.01, -105.27],
  ["Fort Collins, CO", 40.59, -105.08], ["Greeley, CO", 40.42, -104.71],
  ["Estes Park, CO", 40.38, -105.52], ["Colorado Springs, CO", 38.83, -104.82],
  ["Pueblo, CO", 38.25, -104.61], ["La Junta, CO", 37.99, -103.54],
  ["Lamar, CO", 38.09, -102.62], ["Trinidad, CO", 37.17, -104.51],
  ["Sterling, CO", 40.63, -103.21], ["Wray, CO", 40.08, -102.22],
  ["Alamosa, CO", 37.47, -105.87], ["Salida, CO", 38.53, -105.99],
  ["Leadville, CO", 39.25, -106.29], ["Gunnison, CO", 38.55, -106.93],
  ["Kremmling, CO", 40.06, -106.39], ["Walden, CO", 40.73, -106.28],
  ["Steamboat Springs, CO", 40.48, -106.83], ["Craig, CO", 40.52, -107.55],
  ["Glenwood Springs, CO", 39.55, -107.32], ["Grand Junction, CO", 39.06, -108.55],
  ["Montrose, CO", 38.48, -107.88], ["Durango, CO", 37.28, -107.88],
  ["Cortez, CO", 37.35, -108.59],
]
const LAT_LNG_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/

// The place a text names: a town of the list, with or without its state, or a latitude and
// longitude, which gets positionLabel as its label. Null when the text is neither.
function placeFromText(text, positionLabel) {
  const wanted = text.trim().toLowerCase()
  if (!wanted) {
    return null
  }
  for (const [label, lat, lng] of TOWNS) {
    const town = label.toLowerCase()
    if (town === wanted || town.split(",")[0] === wanted) {
      return { lat, lng, label }
    }
  }
  const match = LAT_LNG_PATTERN.exec(text)
  if (match && Math.abs(Number(match[1])) <= 90 && Math.abs(Number(match[2])) <= 180) {
    return { lat: Number(match[1]), lng: Number(match[2]), label: positionLabel }
  }
  return null
}
