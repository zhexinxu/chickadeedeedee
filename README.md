# chickadeedeedee

A map of the birds you still need in New England and Colorado. It runs on your own computer,
can be opened on your phone in the field, and shows recent eBird reports of:

- **Lifers**: species not on your life list.
- **Added species**: species you choose to follow even though you have seen them.
- **Rare non-lifers**: flagged rarities that are already on your list.

A route panel recommends up to three routes of public hotspots for a start, a driving limit and
a time in the field, or plans a trip of up to seven days, around target species if you pick
some. It shows rain, wind and tide at each stop.

## Run it

It needs Python 3 (tested with 3.10) and nothing beyond the standard library.

1. Get your own eBird API key at <https://ebird.org/api/keygen>.
2. Put the key on the first line of a file named `eBird_API.md` in this folder. Git ignores
   that file.
3. Start the program from this folder:

   ```bash
   python3 -I -B server.py
   ```

4. Open <http://localhost:8766> in a browser. Stop the program with Ctrl-C.

`python3 -I -B server.py --port 8767` uses another port. The browser keeps a separate life
list and separate settings for each port.

## On your phone

The page can be opened on your phone, in the field, while the program runs on this computer.
It goes through Tailscale, a private network of your own devices: nothing is opened to the
internet, and only devices signed in to your Tailscale account can reach the page.

1. Install Tailscale on this computer (<https://tailscale.com/download>) and on the phone
   (from its app store), and sign in to the same account on both.
2. Turning on HTTPS for your Tailscale network, which the next step asks for the first time,
   publishes this computer's Tailscale name in public certificate logs. If the name says who
   you are (a computer named after you), rename the computer in Tailscale's admin console
   first.
3. On this computer, pass the page on to your other devices:

   ```bash
   tailscale serve --bg 8766
   ```

   It prints the page's address, such as `https://mac.example.ts.net`. If the shell does not
   know `tailscale`, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place.
   `tailscale serve reset` stops it.
4. Start the program with that name, and keep the computer awake while it runs:

   ```bash
   caffeinate -i python3 -I -B server.py --host-name mac.example.ts.net
   ```

   Closing a MacBook's lid puts it to sleep all the same, and the phone then gets nothing:
   leave the computer open, plugged in and online.
5. On the phone, with Tailscale on, open the address. Type or load your life list under
   Birds, as on this computer: it stays in the phone's browser.

On a phone the map fills the screen. The bar at the bottom opens Birds (the species, your
lists and the settings) or Route (the route panel) over the map's lower part, and Map closes
them. Reload reads eBird again and leaves the map where it is. The program keeps eBird's
answers for 15 to 30 minutes, so reading again sooner brings nothing newer.

## Your lists

Open "Your lists" in the page and type or paste your life list, one species a line, or load a
file: a plain list, or the life list CSV that eBird lets you download. The page matches the
names to eBird's and keeps the list in that browser's own storage. The list is never sent
anywhere, not even to `server.py`.

If you keep your life list as a file in this folder, name it `life_list` with any ending
(`life_list.md`, `life_list.csv`): git ignores those names.

## The map

- Choose the last 1, 3 or 7 days and any of the seven states: the six of New England, and
  Colorado.
- A bigger marker means more birds of one species, or more species (numbered).
- A fainter marker means less evidence, at or within 2 km, that the bird can be found again.
  The evidence is counted in points over the last 7 days, whichever days are shown: 2 or
  3 checklists give 1 point and 4 or more give 2,
  reports on 2 days give 1 point and on 3 or more give 2, and 6 or more birds on the latest
  checklist give 1. No point is faint, 1 or 2 medium, 3 or more solid. Checklists alone
  cannot make a marker solid, because their number also grows with how popular a place is.
  The route panel ranks stops by the same three steps.
- eBird gives every checklist for a flagged bird (birdfinder.net does too, for a week) but
  only the latest one at each place for any other. The program remembers the checklists it
  has seen for eight days, so for those birds the days are complete only as far back as it
  has been run.
- Rarities not yet confirmed by a reviewer, and personal locations, can be hidden.
- A marker's box can read the rain, wind and tide there.

## The home base

- **Home base**: a town from the list, or a latitude and longitude. It is Boston, MA until you
  change it. It stays in the browser and is never sent anywhere.
- **Leave out birds reliably found near home**: off, or within 50, 100 or 200 miles. A species
  is left out, from the map, the list and the route panel, when within that distance of the
  home base, over the last 7 days, it has at least 1 solid marker or 5 medium ones (it can be
  found again at a known place), or 15 markers of any shading (it is widespread, as a Winter
  Wren is in winter: seen once here and once there). The markers are shaded as on the map: the
  species' own marker at each place, as when it is picked in the list. Markers within 2 km of a
  better one count as one, so that a stakeout with many personal locations counts once.
  Personal locations and unconfirmed rarities count unless they are hidden; escapees never
  count. The species left out are listed under the others, with their markers near home.
- To know, the page also reads the states it covers that come within that distance of the home
  base, chosen or not: their rarities, their species lists, and the list of each species that
  could be left out. It reads those first, nearest state first, so that a bird is left out
  before it is shown. Once what it has read leaves a species out (without personal locations
  or unconfirmed rarities), it reads no more of that species' lists for the home base, so the
  markers listed for it are those found by then. States the map does not cover are not read:
  the part of New York within 200 miles of Boston does not count.

## The route panel

- **Start**: a town from the list, a latitude and longitude, a point picked on the map, or
  **My location**: where the device is, which the browser tells the page once you allow it,
  on a page opened as https (on the phone) or as localhost. It is kept in the browser like
  a start typed in. No address service is asked.
- **Drive up to**: one way, from the start to any stop. Each further stop of a route is
  within 30 minutes of the one before.
- **Time in the field**: the stays at the stops and the drives between them, on each day. The
  drive out from the start and back is not counted.
- **Days**: 1 day recommends up to three routes that share no stop. 2 to 7 days plan a trip,
  one route a day, each out from the start and back:
  - no stop is visited on two days;
  - each day grows from one stop by short hops, so its stops lie close together;
  - a bird counts once in the whole trip, so each day goes for the birds the days before it
    miss. A day lists the birds it adds first, then those an earlier day has.

  When every bird within reach fits in fewer days, the last days are left free.
- **Time of day**: the morning or the afternoon.
- **Starting**: today or one of the next six days. Each further day of a trip is the next
  date. Rain, wind and tide are read up to eight days ahead, so a later day shows none.
- **Target species**: the birds to plan around. Tick them here, among those reported at a
  public hotspot within reach of the start (**Select all** ticks them all and **Clear** none),
  or in the species list on the left, where every species on show has a tick before its name.
  Over that list, **Select all** ticks every species it lists (those a search has found, while
  one is typed), **Deselect all** unticks every target, and **Plan around them** plans from
  the start. A stop that adds a target always comes before one that does not, whatever the
  kinds; other birds then only choose between such stops and fill the time and the days left
  over. The plan says how many targets it covers, and names those no stop within reach has
  and those it found no room for. The targets stay in the browser.
- **Favor birds not reported within 45 minutes of the start**: with a long driving limit, a
  bird you cannot get near the start counts three times at stops farther away.
- The stops of a route, and of each day, are put in the order that drives least, among the
  orders that keep every hop within 30 minutes and the day within its time in the field.
- The map draws the chosen route or day in blue. On a trip it draws the other days' stops
  faintly, each marked with its day (D2 for day 2); pick a day in the list to draw it.
- A recommended stop is always a public hotspot, never a personal location.

## What is sent where

| Service | What it gets |
|---|---|
| eBird API (`api.ebird.org`) | Your key in a request header, and requests for public reports by state and species code. |
| birdfinder.net | A request for each state's rarities page. |
| Routing (Valhalla, run by FOSSGIS at `valhalla1.openstreetmap.de`) | The start, rounded to about a kilometre, and the stops' positions, in the request's body. Only while the page's switch for it is on. |
| National Weather Service (`api.weather.gov`) | Each stop's position, rounded to about a kilometre. Never the start. |
| NOAA tide predictions (`api.tidesandcurrents.noaa.gov`) | The number of the nearest tide station and the day. |
| OpenStreetMap tiles and cdnjs | Your browser loads the map tiles and the Leaflet library from them. |
| Tailscale (only for the phone) | Your devices' names and network addresses, to connect them. The page and its data go between the phone and this computer encrypted end to end, which Tailscale cannot read. |

The program listens on this computer only (127.0.0.1). It answers a page opened as localhost,
or under the name given with `--host-name`, which `tailscale serve` passes on from your
phone. It removes every observer's name from eBird's answers and replaces the names of
personal locations before anything reaches the page.

## What stays on this computer

Git ignores all of these:

- `eBird_API.md`: your key. The eBird API terms tie a key to its holder's account and forbid
  sharing it, so everyone who runs this needs their own.
- `life_list*`: a life list kept as a file.
- `cache/`: kept answers, so that starting again does not ask for everything again. It holds
  eBird's taxonomy, public reports without observers' names (which show the species asked
  for) and the last eight days' checklists among them, driving times with the rounded starts
  they were asked for, the weather service's grid
  for each position, and the list of tide stations.

## Limits

- New England and Colorado only: the seven states, a fixed list of towns, and United States
  forecasts and tides (Colorado has none).
- Times are read as the device's own, where the page is open. On a computer set to Eastern
  time, Colorado's reports look two hours older than they are, so the 1-day view can miss
  some, and the route panel's "today" is that computer's day. A phone in Colorado reads them
  right.
- eBird limits how often a key may ask. A full load asks for one list per needed species per
  state, so the program paces itself, slows down when eBird refuses, and keeps answers for 15
  to 30 minutes. Reloading many times within an hour can still leave some species unread for a
  while.
- eBird's per-species lists run hours behind the checklists themselves.
- eBird withholds its sensitive species (some owls among them), so they never appear.
- Driving times assume free-flowing traffic. The routing service is run by volunteers, asks
  for at most one request a second and promises no availability. Without it the page
  estimates times from straight-line distance and says "about".
- The forecast has rain chance, wind and temperature by the hour, and no gusts.
- A trip is planned a day at a time, the best day first: it never gives up birds on one day
  for more on a later one. Two targets whose stops are over 30 minutes' drive apart go on
  different days, even when both are near the start.
- How fresh a report is counts from today, whichever day a route or a day of a trip is for.

## Files

| File | What it is |
|---|---|
| `server.py` | The program: serves the page and asks the services above. |
| `ebird_api.py` | Reads the key file and calls the eBird API. |
| `public_pages.py` | Reads the public pages that need no key. |
| `static/` | The page: `index.html`, `towns.js` (the towns a start or home base can be named by), `app.js` (map, lists and home base), `conditions.js` (rain, wind and tide), `planner.js` (routes and trips), `app.css`. |

## Credits

Bird data: [eBird.org](https://ebird.org), with [birdfinder.net](https://birdfinder.net) as a
second source of rarities. Forecasts: the National Weather Service. Tides: NOAA's Center for
Operational Oceanographic Products and Services. Driving times:
[Valhalla](https://github.com/valhalla/valhalla) on the FOSSGIS server. Map:
[Leaflet](https://leafletjs.com) and © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors.

Use of eBird data here is personal and non-commercial, under the eBird API Terms of Use.
