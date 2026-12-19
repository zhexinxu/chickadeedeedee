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
  ["New York, NY", 40.71, -74.01], ["Montauk, NY", 41.04, -71.95],
  ["Riverhead, NY", 40.92, -72.66], ["Kingston, NY", 41.93, -74.0],
  ["Albany, NY", 42.65, -73.76], ["Plattsburgh, NY", 44.7, -73.45],
  ["Lake Placid, NY", 44.28, -73.98], ["Watertown, NY", 43.97, -75.91],
  ["Utica, NY", 43.1, -75.23], ["Syracuse, NY", 43.05, -76.15],
  ["Oswego, NY", 43.46, -76.51], ["Ithaca, NY", 42.44, -76.5],
  ["Binghamton, NY", 42.1, -75.91], ["Rochester, NY", 43.16, -77.61],
  ["Buffalo, NY", 42.89, -78.88], ["Niagara Falls, NY", 43.09, -79.06],
  ["Newark, NJ", 40.74, -74.17], ["Morristown, NJ", 40.8, -74.48],
  ["Highlands, NJ", 40.4, -73.99], ["New Brunswick, NJ", 40.49, -74.45],
  ["Trenton, NJ", 40.22, -74.76], ["Toms River, NJ", 39.95, -74.2],
  ["Barnegat Light, NJ", 39.75, -74.11], ["Atlantic City, NJ", 39.36, -74.42],
  ["Millville, NJ", 39.4, -75.04], ["Cape May, NJ", 38.94, -74.91],
  ["Philadelphia, PA", 39.95, -75.17], ["Allentown, PA", 40.6, -75.47],
  ["Reading, PA", 40.34, -75.93], ["Lancaster, PA", 40.04, -76.31],
  ["Harrisburg, PA", 40.27, -76.88], ["Scranton, PA", 41.41, -75.66],
  ["Williamsport, PA", 41.24, -77.0], ["State College, PA", 40.79, -77.86],
  ["Pittsburgh, PA", 40.44, -80.0], ["Erie, PA", 42.13, -80.09],
  ["Wilmington, DE", 39.75, -75.55], ["Dover, DE", 39.16, -75.52],
  ["Lewes, DE", 38.77, -75.14], ["Rehoboth Beach, DE", 38.72, -75.08],
  ["Baltimore, MD", 39.29, -76.61], ["Annapolis, MD", 38.98, -76.49],
  ["Frederick, MD", 39.41, -77.41], ["Hagerstown, MD", 39.64, -77.72],
  ["Cumberland, MD", 39.65, -78.76], ["Oakland, MD", 39.41, -79.41],
  ["Cambridge, MD", 38.56, -76.08], ["Solomons, MD", 38.32, -76.45],
  ["Salisbury, MD", 38.37, -75.6], ["Ocean City, MD", 38.34, -75.08],
  ["Washington, DC", 38.9, -77.04],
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
