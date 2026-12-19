"""Needs map: a page on this computer that maps recent reports, in New England, New York to
Maryland, and Colorado, of the birds you still need (not on your life list), of species you add
by hand and of flagged rarities.

Start it from this folder, then open http://localhost:8766 in a browser:
    python3 -I -B server.py

What goes where:
- The eBird key stays in this program. ebird_api.py reads it from the git-ignored key file and
  sends it to api.ebird.org only, in a request header. It never reaches the page, an address,
  a log or the cache.
- The life list and the target list are typed or loaded in the page, kept in that browser's own
  storage and matched to eBird's names there. They are never sent to this program or anyone.
- This program asks eBird for public reports only (by state and species code), removes every
  observer's name from the answers, and replaces the names of personal locations.
- To tell a true rarity from a regular bird out of season that eBird has flagged, the page asks
  how often a species was reported in its state in past years. For that this program asks
  eBird for the species reported in a state on a few past days: the Sundays within two weeks
  of the same date in each of the last ten years, and a Sunday a month in each of the last
  three. Of each answer only the species codes are kept, in cache/history.json, for twelve
  years: a past day does not change. At most two such days are asked for at once. A day eBird
  cannot answer (the busiest days of the biggest states) is left out.
- birdfinder.net (a mirror of eBird's rare-bird feed) is read as a second source of rarities,
  with a generic client name. Its place names, which include home addresses, are not kept.
- Driving times for the route panel come from a public routing service (Valhalla on
  OpenStreetMap data, run by FOSSGIS at valhalla1.openstreetmap.de), when the page's switch for
  it is on. It is sent positions only: the start as the page gives it (the page rounds it to
  about a kilometre first) and the stops. They travel in the request's body, never in an
  address, and are not logged here. The service allows one call a second (a few may go at
  once) and matrices of up to 100 pairs of places no more than 150 km apart; its times assume
  free-flowing traffic. Its answers are kept in cache/drives.json for 90 days, so a start
  used before needs no new request; that file holds positions and minutes only.
- Rain, wind and tide for a place and a day come from two public services of the United
  States government, which need no key: the National Weather Service's hourly forecast
  (api.weather.gov) and NOAA's tide predictions (api.tidesandcurrents.noaa.gov). The weather
  service is sent the place's position rounded to two decimals (about a kilometre; its
  forecast grid is 2.5 km), the tide service the number of the nearest tide station within
  12 km and the day. Both get a generic client name and nothing else. The places are stops
  and markers of the map (public hotspots, or the rounded position of a report), never the
  start of a route.
- It listens on this computer only (127.0.0.1) and answers nothing but the routes below. It
  answers only a page opened as http://localhost or http://127.0.0.1 at its own port, or under
  a name given with --host-name: this computer's Tailscale name, for a phone that opens the
  page through `tailscale serve`, which passes it on from the Tailscale network to 127.0.0.1.

Routes (JSON). GET: /api/taxonomy, /api/notable?region=&back=, /api/recent?region=&back=,
/api/species?region=&code=&back=, /api/birdfinder?region=, /api/history?region=&date= (on how
many of the Sundays within two weeks of a past date each species was reported) and
/api/history-year?region=&year= (of the Sundays nearest the 15th of each month of a past year).
The regions are the six New England states, New York, New Jersey, Pennsylvania, Delaware,
Maryland, the District of Columbia and Colorado. POST: /api/drive-matrix {sources,
targets, kept_only} and /api/drive-legs {points}, and /api/conditions {points, day}, with
points as {lat, lng}; kept_only answers from the kept times alone and sends nothing. Forecasts
are kept in memory for 30 minutes and tide tables for 12 hours; the weather service's grid for
a position and the list of tide stations are kept in cache/.
eBird's answers are kept for 15 minutes (flagged reports) or 30 minutes (a state's and a
species' lists, which eBird itself updates hours behind), in memory and in
cache/ebird_reports.json, so that starting again does not ask for them again. That file holds
public reports without observers' names, and so shows which species were asked for. Up to
three requests to eBird are under way at once, about three starting a second, and slower
when eBird says it is asked too much (a refused request is asked again for up to two
minutes). Driving times stay in cache/ for 90 days and eBird's taxonomy for 30 days.
eBird lists only the latest checklist at each place for a species it has not flagged. The
checklists seen here are remembered in cache/earlier_checklists.json for eight days, and one
that a later checklist has replaced at its place is returned with the species' list, so that
the page can count on how many days a bird was reported there. That file, too, holds public
reports without observers' names.
Credit: eBird.org (the API's terms ask for it wherever the data show), birdfinder.net, and for
driving times Valhalla and OpenStreetMap contributors.
"""
import argparse
import datetime
import errno
import http.client
import json
import math
import os
import re
import sys
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.dont_write_bytecode = True
APP = Path(__file__).resolve().parent
sys.path.insert(0, str(APP))
import ebird_api
import public_pages

STATIC = APP / "static"
CACHE = APP / "cache"
TAXONOMY_FILE = CACHE / "taxonomy.json"
DEFAULT_PORT = 8766
# Requests to eBird start at least EBIRD_SECONDS_BETWEEN_STARTS apart, up to EBIRD_AT_ONCE of
# them under way at once. eBird answers 429 (too many requests) at about twelve a second, and
# after several hundred requests within an hour it let through about one in five seconds
# (both seen on 15 Dec 2026). So the pace follows eBird: a 429 doubles the step between
# starts (to at least EBIRD_AFTER_REFUSAL_SECONDS and at most EBIRD_SLOWEST_SECONDS), each
# answer shortens it by a tenth, and a refused request is asked again until it has waited
# EBIRD_PATIENCE_SECONDS.
EBIRD_SECONDS_BETWEEN_STARTS = 0.3
EBIRD_AFTER_REFUSAL_SECONDS = 2.0
EBIRD_SLOWEST_SECONDS = 6.0
EBIRD_QUICKER_AFTER_ANSWER = 0.9
EBIRD_PATIENCE_SECONDS = 120
EBIRD_AT_ONCE = 3
# A request that stalls is given up and tried again after seconds, not after a minute: an
# address that does not take the connection within CONNECT_TIMEOUT_SECONDS is passed over
# for the host's next one, and an answer may then take EBIRD_TIMEOUT_SECONDS between its
# parts. (15 Dec 2026: two requests each hung for the full 60 seconds of the old waiting
# time, then went through at once, while every other request waited behind them.)
CONNECT_TIMEOUT_SECONDS = 4
EBIRD_TIMEOUT_SECONDS = 10
OBSERVATIONS_KEPT_SECONDS = 15 * 60
# eBird's lists of a state's and of a species' recent reports run hours behind the checklists
# themselves, so they are kept longer than the flagged reports. Every answer is also kept in
# cache/, so that starting this program again does not ask eBird for all of it again.
LISTS_KEPT_SECONDS = 30 * 60
REPORTS_FILE = CACHE / "ebird_reports.json"
REPORTS_SAVED_EVERY_SECONDS = 5
# eBird lists only the latest checklist at each place for a species it has not flagged. The
# checklists seen here are remembered for EARLIER_KEPT_DAYS, so that one replaced by a later
# checklist at the same place still counts as a day on which the bird was reported there.
EARLIER_FILE = CACHE / "earlier_checklists.json"
EARLIER_KEPT_DAYS = 8
# The page asks how often a flagged bird was reported in its state in past years around this
# date, and whether it is seen there at other times of year. For a past date this program
# reads the species reported in the state on each Sunday within HISTORY_WINDOW_DAYS of it:
# the same few days for every date near them, so that one day read serves a month of dates.
# For a past year it reads the Sunday nearest the 15th of each month. A past day does not
# change, so its species are kept in cache/history.json, for HISTORY_KEPT_YEARS. A date asked
# about is between HISTORY_OLDEST_YEARS back and far enough back that its Sundays are all
# past; a year, a whole one before this one.
HISTORY_FILE = CACHE / "history.json"
# At most this many past days are asked for at once, of the EBIRD_AT_ONCE requests to eBird,
# so that the page's other requests always find a free one.
HISTORY_AT_ONCE = 2
# eBird works out a whole state's past day when it is first asked for it, and on a busy day (a
# Christmas Bird Count Sunday) that took it more than EBIRD_TIMEOUT_SECONDS (18 Dec 2026: three
# tries in a row for Connecticut on 14 Dec 2025, then 0.3 seconds once it was done). So a past
# day's answer may take this long, a little more than the 60 seconds after which eBird's own
# gateway gives up and answers 504. It did that every time for the busiest days of the biggest
# states (New York and Pennsylvania on 18 May and 15 June 2025), and for the whole state only:
# a lighter question did not help. Such a day is left out of the answers (taxa_or_none) and
# not asked for again for HISTORY_RETRY_SECONDS. An answer counts the days that were read,
# and is given only if at least half of them were.
HISTORY_TIMEOUT_SECONDS = 70
HISTORY_RETRY_SECONDS = 7 * 24 * 3600
HISTORY_WINDOW_DAYS = 14
HISTORY_KEPT_YEARS = 12
HISTORY_OLDEST_YEARS = 30
SUNDAY = 6
# The taxa that count as a species: the species itself and its subspecies, forms and
# intergrades. Spuhs, slashes, hybrids and domestic types count as none.
SPECIES_FORMS = ("issf", "form", "intergrade")
TAXONOMY_KEPT_SECONDS = 30 * 24 * 3600
MAX_DAYS_BACK = 30
REGIONS = ("US-CT", "US-MA", "US-ME", "US-NH", "US-RI", "US-VT",
           "US-NY", "US-NJ", "US-PA", "US-DE", "US-MD", "US-DC", "US-CO")
BIRDFINDER = "https://birdfinder.net/region.php?region="
BIRDFINDER_ROW = re.compile(r'<tr role="row">(.*?)</tr>', re.S)
BIRDFINDER_CELL = re.compile(r'<td role="cell">(.*?)</td>', re.S)
BIRDFINDER_SPECIES = re.compile(r'ebird\.org/species/([a-z0-9]+)"')
BIRDFINDER_CHECKLIST = re.compile(r"ebird\.org/view/checklist/(S\d+)")
BIRDFINDER_POSITION = re.compile(r"query=(-?[\d.]+),(-?[\d.]+)")
BIRDFINDER_STAMP = re.compile(r"\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?")
SPECIES_PATTERN = re.compile(r"[a-z0-9]{2,10}")
ROUTER_HOST = "valhalla1.openstreetmap.de"
ROUTER_CLIENT = "needs-map"
# The service asks for one call a second and allows short bursts: up to ROUTER_BURST calls
# may go in quick succession, two of them at once, and then one a second.
ROUTER_SECONDS_A_CALL = 1.0
ROUTER_BURST = 4
ROUTER_AT_ONCE = 2
ROUTER_TRIES = 2
ROUTER_TIMEOUT_SECONDS = 20
# The service refuses a matrix that holds a pair over 150 km apart in a straight line, or
# more than 100 pairs (sources times targets).
ROUTER_MATRIX_KM = 145
ROUTER_MATRIX_PAIRS = 100
ROUTER_ROUTE_KM = 600
DRIVES_FILE = CACHE / "drives.json"
DRIVES_KEPT_SECONDS = 90 * 24 * 3600
MAX_SOURCES = 12
MAX_TARGETS = 100
# The service takes up to 20 places in one trip.
MAX_LEG_POINTS = 19
MAX_BODY_BYTES = 64 * 1024
CLIENT_NAME = "needs-map"
WEATHER = "https://api.weather.gov"
WEATHER_GRID_START = WEATHER + "/gridpoints/"
WEATHER_DECIMALS = 2
WEATHER_GRIDS_FILE = CACHE / "weather_grids.json"
FORECAST_KEPT_SECONDS = 30 * 60
TIDES = "https://api.tidesandcurrents.noaa.gov"
TIDE_STATIONS_FILE = CACHE / "tide_stations.json"
TIDE_STATIONS_KEPT_SECONDS = 30 * 24 * 3600
TIDES_KEPT_SECONDS = 12 * 3600
# A stop gets the tide table of the nearest station this close, and none if there is none.
TIDE_STATION_KM = 12
# The corners of the area whose tide stations are kept: the coasts from the Chesapeake to
# Maine with a margin (Colorado has none).
TIDE_BOX = (37.8, 47.6, -77.3, -66.7)
MAX_CONDITION_POINTS = 12
CONDITIONS_AT_ONCE = 4
DAYS_AHEAD = 8
DAY_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")
NUMBER_PATTERN = re.compile(r"\d+")
KM_PER_DEGREE = 111.2
PERSONAL_LOCATION = "Personal location"
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/towns.js": ("towns.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/conditions.js": ("conditions.js", "text/javascript; charset=utf-8"),
    "/planner.js": ("planner.js", "text/javascript; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
}
# The only fields of a report that reach the page. Observers' names are not among them.
KEPT_FIELDS = ("speciesCode", "comName", "locId", "obsDt", "howMany", "lat", "lng", "obsValid",
               "obsReviewed", "locationPrivate", "subId", "exoticCategory")
PAGE_RULES = ("default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; "
              "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; "
              "img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self'; "
              "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")

# The pace is kept here (wait_for_ebird_turn), across threads, not by ebird_api's own pause.
ebird_api.SECONDS_BETWEEN_CALLS = 0
ebird_api.TIMEOUT_SECONDS = EBIRD_TIMEOUT_SECONDS
open_plain_connection = ebird_api.open_connection
public_pages.CLIENT_NAME = CLIENT_NAME
public_pages.TRIES = 3
weather_grids_lock = threading.Lock()
weather_grids = {}
tide_stations_lock = threading.Lock()
ebird_slots = threading.BoundedSemaphore(EBIRD_AT_ONCE)
history_slots = threading.BoundedSemaphore(HISTORY_AT_ONCE)
# answer_wait.seconds, while set in a thread, is how long its requests' answers may take.
answer_wait = threading.local()
ebird_pace_lock = threading.Lock()
next_ebird_start = 0.0
ebird_spacing = EBIRD_SECONDS_BETWEEN_STARTS
ebird_held_until = 0.0
ebird_slowed_at = 0.0
# kept_reports holds eBird's answers by request, cut down to the public fields, each with the
# time it came (the wall clock's, because they are also kept on disk between runs).
reports_lock = threading.Lock()
kept_reports = {}
reports_unsaved = False
# earlier_checklists holds the reports seen in the species' lists, by "region/species code"
# and then by "checklist|place".
earlier_lock = threading.Lock()
earlier_checklists = {}
earlier_unsaved = False
# history_days holds the taxa reported in a state on a past day, by "region/2019-12-15".
history_lock = threading.Lock()
history_days = {}
history_unsaved = False
# history_unanswered holds when eBird last gave up on a past day (504), by the same names.
history_unanswered = {}
answers_lock = threading.Lock()
taxonomy_lock = threading.Lock()
birdfinder_lock = threading.Lock()
router_slots = threading.BoundedSemaphore(ROUTER_AT_ONCE)
router_pace_lock = threading.Lock()
router_turns = float(ROUTER_BURST)
router_turns_time = time.monotonic()
kept_answers = {}
# kept_drives holds the service's answers by (origin, destination), each with the time it
# came (None for the minutes: the service finds no road between the two). kept_blanks holds
# the pairs its matrix could not answer, which one trip can still be asked for.
drives_lock = threading.Lock()
kept_drives = {}
kept_blanks = {}


class BadRequest(Exception):
    """The page asked for something this program does not answer."""


class RouterRefusal(Exception):
    """The routing service understood a request and declined it (no road, too far, too many)."""


def open_connection_quickly(host=ebird_api.API_HOST):
    """Open a connection as ebird_api does, but connect at once and give each of the host's
    addresses only a few seconds to take the connection. The longer waiting time then
    applies to the answer. A stall is noted in the terminal, without the request's address.
    """
    connection = open_plain_connection(host)
    waiting_for_answer = getattr(answer_wait, "seconds", None) or connection.timeout
    connection.timeout = CONNECT_TIMEOUT_SECONDS
    try:
        connection.connect()
    except OSError as problem:
        print(f"no connection to {host} ({type(problem).__name__}): trying again", flush=True)
        raise
    connection.sock.settimeout(waiting_for_answer)
    return connection


ebird_api.open_connection = open_connection_quickly


def wait_for_ebird_turn():
    """Give this request to eBird its own starting time, one step after the one before. If
    eBird has refused a request meanwhile, wait for a new turn at the slower pace.
    """
    global next_ebird_start
    while True:
        with ebird_pace_lock:
            now = time.monotonic()
            start = max(now, next_ebird_start)
            next_ebird_start = start + ebird_spacing
        if start > now:
            time.sleep(start - now)
        with ebird_pace_lock:
            if time.monotonic() >= ebird_held_until:
                return


def slow_ebird_pace(asked_at):
    """After eBird says it is asked too much: double the step between requests and let none
    start for one such step. A request that was sent before the last slowing does not slow
    the pace again.
    """
    global ebird_spacing, ebird_held_until, ebird_slowed_at, next_ebird_start
    with ebird_pace_lock:
        if asked_at < ebird_slowed_at:
            return
        slower = max(2 * ebird_spacing, EBIRD_AFTER_REFUSAL_SECONDS)
        ebird_spacing = min(slower, EBIRD_SLOWEST_SECONDS)
        ebird_slowed_at = time.monotonic()
        ebird_held_until = ebird_slowed_at + ebird_spacing
        next_ebird_start = max(next_ebird_start, ebird_held_until)


def quicken_ebird_pace():
    """After an answer from eBird: shorten the step between requests a little."""
    global ebird_spacing
    with ebird_pace_lock:
        quicker = ebird_spacing * EBIRD_QUICKER_AFTER_ANSWER
        ebird_spacing = max(quicker, EBIRD_SECONDS_BETWEEN_STARTS)


def paced_ebird_get(path, **parameters):
    """Return eBird's answer for a path. Up to EBIRD_AT_ONCE requests are under way at once,
    so one that stalls does not hold up the rest, and they start at a pace that eBird accepts
    (see slow_ebird_pace). A request that eBird keeps refusing is given up after
    EBIRD_PATIENCE_SECONDS.
    """
    give_up_at = time.monotonic() + EBIRD_PATIENCE_SECONDS
    while True:
        wait_for_ebird_turn()
        asked_at = time.monotonic()
        try:
            with ebird_slots:
                answer = ebird_api.get(path, **parameters)
            break
        except RuntimeError as problem:
            if "answered 429" not in str(problem) or time.monotonic() > give_up_at:
                raise
            slow_ebird_pace(asked_at)
    quicken_ebird_pace()
    return answer


def ask_ebird(kept_seconds, path, **parameters):
    """Return the public fields of eBird's reports for a path, from the kept answers when it
    was asked recently, or else asked at the shared pace (paced_ebird_get).
    """
    global reports_unsaved
    name = path + "?" + urllib.parse.urlencode(sorted(parameters.items()))
    with reports_lock:
        kept = kept_reports.get(name)
    if kept and 0 <= time.time() - kept[0] < kept_seconds:
        return kept[1]
    answer = paced_ebird_get(path, **parameters)
    reports = [slim_report(report) for report in answer]
    with reports_lock:
        kept_reports[name] = (time.time(), reports)
        reports_unsaved = True
    return reports


def reports_on_disk():
    """Return the answers in cache/ebird_reports.json that are young enough to be used."""
    try:
        saved = json.loads(REPORTS_FILE.read_text(encoding="utf-8"))
        now = time.time()
        return {name: (when, reports) for name, (when, reports) in saved.items()
                if 0 <= now - when < LISTS_KEPT_SECONDS}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def read_reports():
    """Take up eBird's answers kept by an earlier run."""
    saved = reports_on_disk()
    with reports_lock:
        kept_reports.update(saved)


def save_reports():
    """If an answer came since the last time, write the kept answers to
    cache/ebird_reports.json, together with newer ones that another copy of this program
    may have written there. Answers too old to be used are dropped. The file replaces the old
    one in one step.
    """
    global reports_unsaved
    with reports_lock:
        if not reports_unsaved:
            return
        now = time.time()
        for name, (when, reports) in reports_on_disk().items():
            if name not in kept_reports or kept_reports[name][0] < when:
                kept_reports[name] = (when, reports)
        for name in [name for name, (when, reports) in kept_reports.items()
                     if not 0 <= now - when < LISTS_KEPT_SECONDS]:
            del kept_reports[name]
        saved = {name: [round(when), reports] for name, (when, reports) in kept_reports.items()}
        reports_unsaved = False
        CACHE.mkdir(exist_ok=True)
        new_file = REPORTS_FILE.with_suffix(f".{os.getpid()}.new")
        new_text = json.dumps(saved, separators=(",", ":"), ensure_ascii=False)
        new_file.write_text(new_text, encoding="utf-8")
        os.replace(new_file, REPORTS_FILE)


def keep_saving_reports():
    """Save eBird's answers, the remembered checklists and the past days every few seconds
    for as long as the program runs.
    """
    while True:
        time.sleep(REPORTS_SAVED_EVERY_SECONDS)
        try:
            save_reports()
            save_earlier_checklists()
            save_history()
        except OSError as problem:
            print(f"eBird's answers were not saved ({type(problem).__name__})", flush=True)


def oldest_day_within(days):
    """Return the earliest day within the last days, written as eBird does (2026-12-15)."""
    earliest = datetime.datetime.now() - datetime.timedelta(days=days)
    return earliest.strftime("%Y-%m-%d")


def young_checklists(checklists, oldest_day):
    """Return the remembered checklists of one species and state from oldest_day on."""
    return {key: report for key, report in checklists.items()
            if report.get("obsDt", "")[:10] >= oldest_day}


def with_earlier_checklists(region, code, days, reports):
    """Return a species' reports in a state together with the remembered checklists that
    eBird's list no longer shows because a later one came at the same place. The reports given
    are remembered in turn. A remembered checklist at a place that the list has dropped
    altogether is left out: its report may have been withdrawn.
    """
    global earlier_unsaved
    oldest_day = oldest_day_within(days)
    with earlier_lock:
        remembered = earlier_checklists.setdefault(f"{region}/{code}", {})
        listed = set()
        places = set()
        for report in reports:
            key = f"{report.get('subId')}|{report.get('locId')}"
            listed.add(key)
            places.add(report.get("locId"))
            if remembered.get(key) != report:
                remembered[key] = report
                earlier_unsaved = True
        earlier = [report for key, report in young_checklists(remembered, oldest_day).items()
                   if key not in listed and report.get("locId") in places]
    return reports + earlier


def earlier_on_disk():
    """Return the checklists in cache/earlier_checklists.json that are young enough to keep."""
    oldest_day = oldest_day_within(EARLIER_KEPT_DAYS)
    try:
        saved = json.loads(EARLIER_FILE.read_text(encoding="utf-8"))
        young = {name: young_checklists(checklists, oldest_day)
                 for name, checklists in saved.items()}
        return {name: checklists for name, checklists in young.items() if checklists}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def read_earlier_checklists():
    """Take up the checklists remembered by an earlier run."""
    saved = earlier_on_disk()
    with earlier_lock:
        earlier_checklists.update(saved)


def save_earlier_checklists():
    """If a new checklist was seen since the last time, write the remembered checklists to
    cache/earlier_checklists.json, together with those that another copy of this program may
    have written there. Checklists older than EARLIER_KEPT_DAYS are dropped. The file replaces
    the old one in one step.
    """
    global earlier_unsaved
    with earlier_lock:
        if not earlier_unsaved:
            return
        for name, checklists in earlier_on_disk().items():
            remembered = earlier_checklists.setdefault(name, {})
            for key, report in checklists.items():
                remembered.setdefault(key, report)
        oldest_day = oldest_day_within(EARLIER_KEPT_DAYS)
        for name in list(earlier_checklists):
            young = young_checklists(earlier_checklists[name], oldest_day)
            if young:
                earlier_checklists[name] = young
            else:
                del earlier_checklists[name]
        earlier_unsaved = False
        CACHE.mkdir(exist_ok=True)
        new_file = EARLIER_FILE.with_suffix(f".{os.getpid()}.new")
        new_text = json.dumps(earlier_checklists, separators=(",", ":"), ensure_ascii=False)
        new_file.write_text(new_text, encoding="utf-8")
        os.replace(new_file, EARLIER_FILE)


def slim_report(report):
    """Keep a report's public fields only. A personal location keeps its position (eBird's own
    maps show it) but not its name, which can be a street address or a person's name.
    """
    slim = {field: report[field] for field in KEPT_FIELDS if field in report}
    if report.get("locationPrivate"):
        slim["locName"] = PERSONAL_LOCATION
    else:
        slim["locName"] = report.get("locName", "")
    return slim


def read_taxonomy():
    """Return eBird's taxonomy as short rows [code, English name, scientific name, category,
    code it is reported as], in taxonomic order. Saved in cache/ and asked again after 30 days.
    """
    if TAXONOMY_FILE.exists():
        age_seconds = time.time() - TAXONOMY_FILE.stat().st_mtime
        if age_seconds < TAXONOMY_KEPT_SECONDS:
            return json.loads(TAXONOMY_FILE.read_text(encoding="utf-8"))
    with taxonomy_lock:
        taxa = ebird_api.get("ref/taxonomy/ebird", fmt="json")
    rows = []
    for taxon in taxa:
        rows.append([taxon["speciesCode"], taxon["comName"], taxon["sciName"],
                     taxon["category"], taxon.get("reportAs") or ""])
    CACHE.mkdir(exist_ok=True)
    TAXONOMY_FILE.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return rows


def read_birdfinder(region):
    """Return birdfinder.net's rows for one state as reports: species code, day and time,
    position and checklist. The cells with places and names are not read.
    """
    name = "birdfinder " + region
    with birdfinder_lock:
        kept = kept_answers.get(name)
        if kept and time.monotonic() - kept[0] < OBSERVATIONS_KEPT_SECONDS:
            return kept[1]
        page_text = public_pages.get_text(BIRDFINDER + region)
        reports = []
        for row in BIRDFINDER_ROW.findall(page_text):
            cells = BIRDFINDER_CELL.findall(row)
            if len(cells) < 4:
                continue
            species = BIRDFINDER_SPECIES.search(cells[1])
            checklist = BIRDFINDER_CHECKLIST.search(cells[1])
            position = BIRDFINDER_POSITION.search(cells[3])
            stamp = BIRDFINDER_STAMP.search(cells[0])
            if not (species and checklist and position and stamp):
                continue
            reports.append({
                "speciesCode": species.group(1),
                "obsDt": stamp.group(0),
                "lat": float(position.group(1)),
                "lng": float(position.group(2)),
                "subId": checklist.group(1),
            })
        kept_answers[name] = (time.monotonic(), reports)
        return reports


# ---------------------------------------------------------------- past years

def sampled_days(around):
    """Return the Sundays within HISTORY_WINDOW_DAYS of a date: four or five."""
    window = range(-HISTORY_WINDOW_DAYS, HISTORY_WINDOW_DAYS + 1)
    days = [around + datetime.timedelta(days=offset) for offset in window]
    return [day for day in days if day.weekday() == SUNDAY]


def monthly_days(year):
    """Return the Sunday nearest the 15th of each month of a year: twelve days for the
    seasons, which are among the Sundays read around a date."""
    days = []
    for month in range(1, 13):
        middle = datetime.date(year, month, 15)
        ahead = (SUNDAY - middle.weekday()) % 7
        days.append(middle + datetime.timedelta(days=ahead if ahead <= 3 else ahead - 7))
    return days


def taxa_reported_on(region, day):
    """Return the codes of the taxa reported in a state on a past day, as eBird lists them:
    one report each, of which only the code is kept. Kept for good once read.
    """
    global history_unsaved
    name = f"{region}/{day.isoformat()}"
    with history_lock:
        kept = history_days.get(name)
    if kept is not None:
        return kept
    with history_slots:
        answer_wait.seconds = HISTORY_TIMEOUT_SECONDS
        try:
            answer = paced_ebird_get(f"data/obs/{region}/historic/{day.year}/{day.month}/{day.day}")
        finally:
            answer_wait.seconds = None
    if not isinstance(answer, list):
        raise RuntimeError(f"eBird's answer for {name} is not a list of reports")
    codes = sorted({report["speciesCode"] for report in answer
                    if isinstance(report, dict) and isinstance(report.get("speciesCode"), str)})
    with history_lock:
        history_days[name] = codes
        history_unsaved = True
    return codes


def species_of_taxa():
    """Return eBird's taxa by code, each as the species it counts as (see SPECIES_FORMS)."""
    def work():
        taxonomy = read_taxonomy()
        categories = {row[0]: row[3] for row in taxonomy}
        species_of = {}
        for code, name, scientific, category, report_as in taxonomy:
            if category == "species":
                species_of[code] = code
            elif category in SPECIES_FORMS and categories.get(report_as) == "species":
                species_of[code] = report_as
        return species_of
    return remembered("species of taxa", OBSERVATIONS_KEPT_SECONDS, work)


def taxa_or_none(region, day):
    """Return taxa_reported_on, or None for a day that eBird does not answer: now, or with a
    504 within the last HISTORY_RETRY_SECONDS, when it is not asked for again."""
    name = f"{region}/{day.isoformat()}"
    with history_lock:
        gave_up_at = history_unanswered.get(name)
    if gave_up_at is not None and time.monotonic() - gave_up_at < HISTORY_RETRY_SECONDS:
        return None
    try:
        return taxa_reported_on(region, day)
    except RuntimeError as problem:
        if "answered 504" in str(problem):
            with history_lock:
                history_unanswered[name] = time.monotonic()
        print(f"no answer from eBird for {name}: left out", flush=True)
        return None


def species_on_days(region, days):
    """Return on how many of some past days each species was reported in a state, and on how
    many days that was told: those read, at least half of them. The days not read before are
    asked for at the shared pace, a few at once.
    """
    with ThreadPoolExecutor(max_workers=HISTORY_AT_ONCE) as pool:
        lists = [codes for codes in pool.map(lambda day: taxa_or_none(region, day), days)
                 if codes is not None]
    if 2 * len(lists) < len(days):
        raise RuntimeError(f"eBird answered for {len(lists)} of {len(days)} past days only")
    species_of = species_of_taxa()
    counts = {}
    for codes in lists:
        for species in {species_of[code] for code in codes if code in species_of}:
            counts[species] = counts.get(species, 0) + 1
    return {"counts": counts, "days": len(lists)}


def history_on_disk():
    """Return the past days in cache/history.json that are young enough to keep."""
    oldest_year = datetime.date.today().year - HISTORY_KEPT_YEARS
    try:
        saved = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        return {name: codes for name, codes in saved.items()
                if isinstance(codes, list) and int(name.split("/")[1][:4]) >= oldest_year}
    except (OSError, ValueError, TypeError, AttributeError, IndexError):
        return {}


def read_history():
    """Take up the past days read by an earlier run."""
    saved = history_on_disk()
    with history_lock:
        history_days.update(saved)


def save_history():
    """If a past day was read since the last time, write the past days to cache/history.json,
    together with those that another copy of this program may have written there. Days older
    than HISTORY_KEPT_YEARS are dropped. The file replaces the old one in one step.
    """
    global history_unsaved
    with history_lock:
        if not history_unsaved:
            return
        for name, codes in history_on_disk().items():
            history_days.setdefault(name, codes)
        oldest_year = datetime.date.today().year - HISTORY_KEPT_YEARS
        for name in [name for name in history_days if int(name.split("/")[1][:4]) < oldest_year]:
            del history_days[name]
        history_unsaved = False
        CACHE.mkdir(exist_ok=True)
        new_file = HISTORY_FILE.with_suffix(f".{os.getpid()}.new")
        new_text = json.dumps(history_days, separators=(",", ":"), sort_keys=True)
        new_file.write_text(new_text, encoding="utf-8")
        os.replace(new_file, HISTORY_FILE)


def checked_region(region):
    """Return a region code if it is one of the states the map covers."""
    if region not in REGIONS:
        raise BadRequest("the region must be one of " + ", ".join(REGIONS))
    return region


def checked_days(text):
    """Return the days to look back, between 1 and 30."""
    if not (text or "").isdigit() or not 1 <= int(text) <= MAX_DAYS_BACK:
        raise BadRequest(f"days back must be a whole number from 1 to {MAX_DAYS_BACK}")
    return int(text)


def checked_past_date(text):
    """Return a date such as 2019-12-18 whose Sundays (see sampled_days) are all past, no more
    than HISTORY_OLDEST_YEARS back."""
    try:
        if not DAY_PATTERN.fullmatch(text or ""):
            raise ValueError
        around = datetime.date.fromisoformat(text)
    except ValueError:
        raise BadRequest("the date must be a day such as 2019-12-18") from None
    today = datetime.date.today()
    latest = today - datetime.timedelta(days=HISTORY_WINDOW_DAYS + 1)
    if not (today.year - HISTORY_OLDEST_YEARS <= around.year and around <= latest):
        raise BadRequest(f"the date must be from {HISTORY_OLDEST_YEARS} years back to "
                         f"{HISTORY_WINDOW_DAYS + 1} days back")
    return around


def checked_past_year(text):
    """Return a year before this one, no more than HISTORY_OLDEST_YEARS back."""
    this_year = datetime.date.today().year
    if not (text or "").isdigit() or not this_year - HISTORY_OLDEST_YEARS <= int(text) < this_year:
        raise BadRequest(f"the year must be one of the {HISTORY_OLDEST_YEARS} before this one")
    return int(text)


def answer_for(route, query):
    """Return the JSON-ready answer for one API route."""
    if route == "/api/taxonomy":
        return read_taxonomy()
    if route not in ("/api/birdfinder", "/api/notable", "/api/recent", "/api/species",
                     "/api/history", "/api/history-year"):
        raise BadRequest("no such route")
    region = checked_region(query.get("region", ""))
    if route == "/api/birdfinder":
        return read_birdfinder(region)
    if route == "/api/history":
        return species_on_days(region, sampled_days(checked_past_date(query.get("date", ""))))
    if route == "/api/history-year":
        return species_on_days(region, monthly_days(checked_past_year(query.get("year", ""))))
    days = checked_days(query.get("back", ""))
    if route == "/api/notable":
        reports = ask_ebird(OBSERVATIONS_KEPT_SECONDS, f"data/obs/{region}/recent/notable",
                            back=days, detail="full")
    elif route == "/api/recent":
        reports = ask_ebird(LISTS_KEPT_SECONDS, f"data/obs/{region}/recent",
                            back=days, includeProvisional="true")
    else:
        code = query.get("code", "")
        if not SPECIES_PATTERN.fullmatch(code):
            raise BadRequest("the species code is not an eBird code such as snogoo")
        reports = ask_ebird(LISTS_KEPT_SECONDS, f"data/obs/{region}/recent/{code}",
                            back=days, includeProvisional="true")
        reports = with_earlier_checklists(region, code, days, reports)
    return reports


# ---------------------------------------------------------------- driving times

def wait_for_router_turn():
    """Keep to the service's pace: a few calls in quick succession, then one a second."""
    global router_turns, router_turns_time
    while True:
        with router_pace_lock:
            now = time.monotonic()
            gained = (now - router_turns_time) / ROUTER_SECONDS_A_CALL
            router_turns = min(float(ROUTER_BURST), router_turns + gained)
            router_turns_time = now
            if router_turns >= 1:
                router_turns -= 1
                return
            seconds_to_wait = (1 - router_turns) * ROUTER_SECONDS_A_CALL
        time.sleep(seconds_to_wait)


def ask_router(path, payload):
    """Send one request to the routing service and return its JSON answer."""
    body = json.dumps(payload)
    headers = {"Content-Type": "application/json", "User-Agent": ROUTER_CLIENT}
    status = 0
    detail = "no attempt"
    with router_slots:
        for attempt in range(ROUTER_TRIES):
            wait_for_router_turn()
            connection = None
            try:
                connection = ebird_api.open_connection(ROUTER_HOST)
                connection.sock.settimeout(ROUTER_TIMEOUT_SECONDS)
                connection.request("POST", path, body=body, headers=headers)
                response = connection.getresponse()
                status = response.status
                detail = response.read().decode("utf-8", errors="replace")
            except (http.client.HTTPException, OSError) as error:
                status = 0
                detail = type(error).__name__
            finally:
                if connection is not None:
                    connection.close()
            if status == 200:
                return json.loads(detail)
            if status == 400:
                raise RouterRefusal(detail[:160])
    raise RuntimeError(f"the routing service gave no answer (status {status}: {detail[:120]})")


def straight_km(first, second):
    """Kilometres between two (latitude, longitude) points, near enough at these distances."""
    north = (first[0] - second[0]) * KM_PER_DEGREE
    east = (first[1] - second[1]) * KM_PER_DEGREE * math.cos(math.radians(first[0]))
    return math.hypot(north, east)


def as_location(point):
    return {"lat": point[0], "lon": point[1]}


def keep_drive(origin, destination, minutes):
    with drives_lock:
        kept_drives[(origin, destination)] = (time.time(), minutes)


def keep_blank(origin, destination):
    with drives_lock:
        kept_blanks[(origin, destination)] = time.time()


def kept_drive(origin, destination):
    """Return (found, minutes) for a pair answered in the last 90 days. The minutes are None
    when the service finds no road between the two."""
    kept = kept_drives.get((origin, destination))
    if kept and time.time() - kept[0] < DRIVES_KEPT_SECONDS:
        return True, kept[1]
    return False, None


def kept_blank(origin, destination):
    """Whether the matrix was asked for this pair in the last 90 days and could not say."""
    asked = kept_blanks.get((origin, destination))
    return asked is not None and time.time() - asked < DRIVES_KEPT_SECONDS


def drives_on_disk():
    """Return the kept times and blanks that cache/drives.json holds, without the old ones."""
    drives = {}
    blanks = {}
    try:
        saved = json.loads(DRIVES_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return drives, blanks
    oldest = time.time() - DRIVES_KEPT_SECONDS
    try:
        for from_lat, from_lng, to_lat, to_lng, minutes, when in saved.get("drives", []):
            if when >= oldest:
                drives[((from_lat, from_lng), (to_lat, to_lng))] = (when, minutes)
        for from_lat, from_lng, to_lat, to_lng, when in saved.get("blanks", []):
            if when >= oldest:
                blanks[((from_lat, from_lng), (to_lat, to_lng))] = when
    except (TypeError, ValueError):
        return {}, {}
    return drives, blanks


def read_drives():
    """Take up the driving times kept by earlier runs."""
    drives, blanks = drives_on_disk()
    with drives_lock:
        kept_drives.update(drives)
        kept_blanks.update(blanks)


def save_drives():
    """Write the kept times to cache/drives.json, together with what another copy of this
    program may have written there meanwhile. The file replaces the old one in one step."""
    with drives_lock:
        drives, blanks = drives_on_disk()
        drives.update(kept_drives)
        blanks.update(kept_blanks)
        saved = {
            "drives": [[*origin, *destination, minutes, round(when)]
                       for (origin, destination), (when, minutes) in drives.items()],
            "blanks": [[*origin, *destination, round(when)]
                       for (origin, destination), when in blanks.items()],
        }
        CACHE.mkdir(exist_ok=True)
        new_file = DRIVES_FILE.with_suffix(f".{os.getpid()}.new")
        new_file.write_text(json.dumps(saved, separators=(",", ":")), encoding="utf-8")
        os.replace(new_file, DRIVES_FILE)


def drive_matrix(sources, targets, kept_only=False):
    """Return minutes by car from each source to each target, None where the service cannot
    say: the pair is over its 150 km limit, its matrix search gave up (it does beyond about
    an hour's drive) or a place has no road near it. Pairs asked before come from the kept
    times, and with kept_only nothing else is answered and nothing is sent.
    """
    minutes = [[None] * len(targets) for source in sources]
    wanted = []
    for row, source in enumerate(sources):
        for column, target in enumerate(targets):
            found, kept_minutes = kept_drive(source, target)
            if source == target:
                minutes[row][column] = 0.0
            elif found:
                minutes[row][column] = kept_minutes
            elif kept_only or kept_blank(source, target):
                continue
            elif straight_km(source, target) <= ROUTER_MATRIX_KM:
                wanted.append((row, column))
    if not wanted:
        return minutes
    rows = sorted({row for row, column in wanted})
    columns = sorted({column for row, column in wanted})
    one_request = all(straight_km(sources[row], targets[column]) <= ROUTER_MATRIX_KM
                      for row in rows for column in columns)
    if one_request:
        whole_groups = [(rows, columns)]
    else:
        whole_groups = [([row], [column for other, column in wanted if other == row])
                        for row in rows]
    groups = []
    for group_rows, group_columns in whole_groups:
        rows_a_request = max(1, ROUTER_MATRIX_PAIRS // len(group_columns))
        for first in range(0, len(group_rows), rows_a_request):
            groups.append((group_rows[first:first + rows_a_request], group_columns))
    for group_rows, group_columns in groups:
        payload = {
            "sources": [as_location(sources[row]) for row in group_rows],
            "targets": [as_location(targets[column]) for column in group_columns],
            "costing": "auto",
            "units": "kilometers",
            "verbose": False,
        }
        try:
            answer = ask_router("/sources_to_targets", payload)
            durations = answer["sources_to_targets"]["durations"]
        except RouterRefusal as refusal:
            raise RuntimeError(f"the routing service declined the request: {refusal}") from None
        for row_index, row in enumerate(group_rows):
            for column_index, column in enumerate(group_columns):
                seconds = durations[row_index][column_index]
                if seconds is None:
                    keep_blank(sources[row], targets[column])
                else:
                    minutes[row][column] = round(seconds / 60, 1)
                    keep_drive(sources[row], targets[column], minutes[row][column])
    save_drives()
    return minutes


def drive_route(origin, destination):
    """Return minutes by car for one trip, for a pair the matrix could not answer. None when
    the service finds no road between the two or the trip is too long for it."""
    if origin == destination:
        return 0.0
    found, minutes = kept_drive(origin, destination)
    if found:
        return minutes
    if straight_km(origin, destination) > ROUTER_ROUTE_KM:
        return None
    payload = {
        "locations": [as_location(origin), as_location(destination)],
        "costing": "auto",
        "units": "kilometers",
        "directions_type": "none",
    }
    try:
        minutes = round(ask_router("/route", payload)["trip"]["summary"]["time"] / 60, 1)
    except RouterRefusal:
        minutes = None
    keep_drive(origin, destination, minutes)
    return minutes


def drive_legs(points):
    """Return minutes by car for each leg of a trip through the points in order: one request
    for the whole trip, unless every leg is kept already. A leg is None when the service
    finds no road for it. If it declines the whole trip (one place has no road near it, or
    two are too far apart), each half of the trip is asked on its own, and so on down to the
    one leg at fault.
    """
    legs = list(zip(points, points[1:]))
    kept = [kept_drive(origin, destination) for origin, destination in legs]
    same = [origin == destination for origin, destination in legs]
    if all(found or alike for (found, minutes), alike in zip(kept, same)):
        return [0.0 if alike else minutes for (found, minutes), alike in zip(kept, same)]
    payload = {
        "locations": [as_location(point) for point in points],
        "costing": "auto",
        "units": "kilometers",
        "directions_type": "none",
    }
    try:
        trip_legs = ask_router("/route", payload)["trip"]["legs"]
        if len(trip_legs) != len(legs):
            raise RouterRefusal("the trip came back with another number of legs")
        minutes = [round(leg["summary"]["time"] / 60, 1) for leg in trip_legs]
        for (origin, destination), leg_minutes in zip(legs, minutes):
            keep_drive(origin, destination, leg_minutes)
    except RouterRefusal:
        if len(legs) == 1:
            minutes = [drive_route(*legs[0])]
        else:
            middle = len(points) // 2
            minutes = drive_legs(points[:middle + 1]) + drive_legs(points[middle:])
    save_drives()
    return minutes


# ---------------------------------------------------------------- rain, wind and tide

def remembered(name, kept_seconds, work):
    """Return work()'s answer, from memory when it was worked out recently."""
    with answers_lock:
        kept = kept_answers.get(name)
    if kept and time.monotonic() - kept[0] < kept_seconds:
        return kept[1]
    answer = work()
    with answers_lock:
        kept_answers[name] = (time.monotonic(), answer)
    return answer


def forecast_address(point):
    """Return the address of the weather service's hourly forecast for a position rounded to
    two decimals. The service names it once for a position; it is kept in cache/ after that.
    """
    place = f"{point[0]:.{WEATHER_DECIMALS}f},{point[1]:.{WEATHER_DECIMALS}f}"
    with weather_grids_lock:
        if not weather_grids and WEATHER_GRIDS_FILE.exists():
            try:
                weather_grids.update(json.loads(WEATHER_GRIDS_FILE.read_text(encoding="utf-8")))
            except ValueError:
                pass
        address = weather_grids.get(place)
    if address:
        return address
    page = public_pages.get_text(f"{WEATHER}/points/{place}", accept="application/geo+json")
    address = json.loads(page)["properties"]["forecastHourly"]
    if not isinstance(address, str) or not address.startswith(WEATHER_GRID_START):
        raise RuntimeError("the weather service named no forecast for this place")
    with weather_grids_lock:
        weather_grids[place] = address
        CACHE.mkdir(exist_ok=True)
        WEATHER_GRIDS_FILE.write_text(json.dumps(weather_grids), encoding="utf-8")
    return address


def read_forecast(address):
    """Return the hours of one hourly forecast: day, hour, chance of rain or snow (percent),
    wind (miles an hour, the higher figure of a range), its direction, temperature
    (Fahrenheit) and the service's few words for the sky."""
    page = public_pages.get_text(address, accept="application/geo+json")
    properties = json.loads(page)["properties"]
    hours = []
    for period in properties["periods"]:
        start = period["startTime"]
        speeds = [int(number) for number in NUMBER_PATTERN.findall(period.get("windSpeed") or "")]
        hours.append({
            "day": start[:10],
            "hour": int(start[11:13]),
            "rain": (period.get("probabilityOfPrecipitation") or {}).get("value") or 0,
            "wind": max(speeds) if speeds else None,
            "direction": period.get("windDirection") or "",
            "temperature": period.get("temperature"),
            "sky": period.get("shortForecast") or "",
        })
    return {"updated": properties.get("updateTime", ""), "hours": hours}


def read_tide_stations():
    """Return NOAA's tide prediction stations within TIDE_BOX as [id, name, latitude,
    longitude], from cache/ when the list was read for that box in the last 30 days."""
    with tide_stations_lock:
        try:
            saved = json.loads(TIDE_STATIONS_FILE.read_text(encoding="utf-8"))
            fresh = time.time() - saved["read"] < TIDE_STATIONS_KEPT_SECONDS
            if fresh and saved.get("box") == list(TIDE_BOX):
                return saved["stations"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        listing = TIDES + "/mdapi/prod/webapi/stations.json?type=tidepredictions"
        page = public_pages.get_text(listing)
        south, north, west, east = TIDE_BOX
        stations = [[row["id"], row["name"], row["lat"], row["lng"]]
                    for row in json.loads(page)["stations"]
                    if south <= row["lat"] <= north and west <= row["lng"] <= east]
        CACHE.mkdir(exist_ok=True)
        saved = {"read": round(time.time()), "box": list(TIDE_BOX), "stations": stations}
        TIDE_STATIONS_FILE.write_text(json.dumps(saved), encoding="utf-8")
        return stations


def read_tides(station_id, day):
    """Return one station's high and low waters on one day, in the station's own time."""
    query = urllib.parse.urlencode({
        "product": "predictions", "application": CLIENT_NAME, "station": station_id,
        "begin_date": day.replace("-", ""), "end_date": day.replace("-", ""),
        "datum": "MLLW", "time_zone": "lst_ldt", "units": "english", "interval": "hilo",
        "format": "json",
    })
    answer = json.loads(public_pages.get_text(f"{TIDES}/api/prod/datagetter?{query}"))
    if "predictions" not in answer:
        raise RuntimeError("NOAA has no tide table for this station and day")
    return [{"time": row["t"][11:16], "high": row["type"] == "H", "feet": round(float(row["v"]), 1)}
            for row in answer["predictions"]]


def conditions_at(point, day):
    """Return the hourly forecast and the tide table for one place and day. Whatever cannot
    be read is left out and named in "problems": one service failing does not hide the other.
    """
    found = {"hours": [], "updated": "", "tide": None, "problems": []}
    try:
        address = forecast_address(point)
        forecast = remembered("forecast " + address, FORECAST_KEPT_SECONDS,
                              lambda: read_forecast(address))
        found["updated"] = forecast["updated"]
        found["hours"] = [hour for hour in forecast["hours"] if hour["day"] == day]
    except (RuntimeError, ValueError, KeyError, TypeError) as problem:
        found["problems"].append(f"no forecast ({str(problem)[:90]})")
    try:
        stations = read_tide_stations()
        nearest = min(stations, key=lambda row: straight_km(point, (row[2], row[3])))
        km = straight_km(point, (nearest[2], nearest[3]))
        if km <= TIDE_STATION_KM:
            events = remembered(f"tides {nearest[0]} {day}", TIDES_KEPT_SECONDS,
                                lambda: read_tides(nearest[0], day))
            found["tide"] = {"station": nearest[1], "km": round(km, 1), "events": events}
    except (RuntimeError, ValueError, KeyError, TypeError) as problem:
        found["problems"].append(f"no tide table ({str(problem)[:90]})")
    return found


def checked_day(value):
    """Return a day as YYYY-MM-DD if it lies between yesterday and DAYS_AHEAD days ahead."""
    if not isinstance(value, str) or not DAY_PATTERN.fullmatch(value):
        raise BadRequest("give the day as YYYY-MM-DD")
    try:
        day = datetime.date.fromisoformat(value)
    except ValueError:
        raise BadRequest("there is no such day") from None
    days_ahead = (day - datetime.date.today()).days
    if not -1 <= days_ahead <= DAYS_AHEAD:
        raise BadRequest("forecasts and tides are read for the coming week only")
    return value


def conditions_answer(body):
    """Return rain, wind and tide for up to MAX_CONDITION_POINTS places on one day."""
    day = checked_day(body.get("day"))
    points = checked_points(body.get("points"), MAX_CONDITION_POINTS)
    with ThreadPoolExecutor(max_workers=CONDITIONS_AT_ONCE) as readers:
        places = list(readers.map(lambda point: conditions_at(point, day), points))
    return {"day": day, "places": places}


def checked_point(value):
    """Return a (latitude, longitude) pair, to four decimals, from {"lat": .., "lng": ..}."""
    if not isinstance(value, dict):
        raise BadRequest("a point must be an object with lat and lng")
    numbers = (value.get("lat"), value.get("lng"))
    for number in numbers:
        if isinstance(number, bool) or not isinstance(number, (int, float)):
            raise BadRequest("a point's lat and lng must be numbers")
    if not (-90 <= numbers[0] <= 90 and -180 <= numbers[1] <= 180):
        raise BadRequest("a point's lat or lng is off the globe")
    return (round(float(numbers[0]), 4), round(float(numbers[1]), 4))


def checked_points(value, most):
    if not isinstance(value, list) or not 0 < len(value) <= most:
        raise BadRequest(f"give a list of 1 to {most} points")
    return [checked_point(point) for point in value]


def post_answer(route, body):
    """Return the JSON-ready answer for one of the POST routes."""
    if not isinstance(body, dict):
        raise BadRequest("send a JSON object")
    if route == "/api/conditions":
        return conditions_answer(body)
    if route == "/api/drive-matrix":
        sources = checked_points(body.get("sources"), MAX_SOURCES)
        targets = checked_points(body.get("targets"), MAX_TARGETS)
        kept_only = body.get("kept_only") is True
        return {"minutes": drive_matrix(sources, targets, kept_only)}
    if route == "/api/drive-legs":
        points = body.get("points")
        if not isinstance(points, list) or not 2 <= len(points) <= MAX_LEG_POINTS:
            raise BadRequest(f"give a list of 2 to {MAX_LEG_POINTS} points")
        return {"minutes": drive_legs([checked_point(point) for point in points])}
    raise BadRequest("no such route")


class QuietServer(ThreadingHTTPServer):
    """The local server. A page that closes while an answer is on its way to it is no error
    worth a traceback in the terminal."""
    daemon_threads = True
    # The names given with --host-name, besides localhost and 127.0.0.1.
    host_names = frozenset()

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], ConnectionError):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    """Serve the page's files and the API routes, to this computer only."""

    server_version = "NeedsMap"
    protocol_version = "HTTP/1.1"

    def host_allowed(self):
        """Answer only a page opened under this program's own address: on this computer, or
        under a name given with --host-name. Another web page that gets the browser to call
        this program under a name of its own is refused."""
        port = self.server.server_address[1]
        allowed_hosts = (f"localhost:{port}", f"127.0.0.1:{port}")
        host = self.headers.get("Host", "")
        if host in allowed_hosts or host_name(host) in self.server.host_names:
            return True
        self.send_json(403, {"error": "open the page as http://localhost:%d" % port})
        return False

    def do_POST(self):
        # The body is read before any refusal: left unread, it would be taken for the start
        # of the next request on the same connection. One too long is not read, and the
        # connection is closed instead.
        length_text = self.headers.get("Content-Length", "")
        length = int(length_text) if length_text.isdigit() else 0
        body = b""
        if 0 < length <= MAX_BODY_BYTES:
            body = self.rfile.read(length)
        else:
            self.close_connection = True
        if not self.host_allowed():
            return
        route = urllib.parse.urlsplit(self.path).path
        content_type = self.headers.get("Content-Type", "").split(";")[0].strip()
        if content_type != "application/json" or not body:
            self.send_json(400, {"error": "send a JSON body of at most 64 KB"})
            return
        try:
            answer = post_answer(route, json.loads(body))
        except BadRequest as problem:
            self.send_json(400, {"error": str(problem)})
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(400, {"error": "the body is not JSON"})
        except (RuntimeError, ValueError, KeyError) as problem:
            self.send_json(502, {"error": str(problem)})
        else:
            self.send_json(200, answer)

    def do_GET(self):
        if not self.host_allowed():
            return
        address = urllib.parse.urlsplit(self.path)
        if address.path in STATIC_FILES:
            file_name, content_type = STATIC_FILES[address.path]
            self.send_bytes(200, (STATIC / file_name).read_bytes(), content_type)
            return
        if not address.path.startswith("/api/"):
            self.send_bytes(404, b"", "text/plain; charset=utf-8")
            return
        query = dict(urllib.parse.parse_qsl(address.query))
        try:
            answer = answer_for(address.path, query)
        except BadRequest as problem:
            self.send_json(400, {"error": str(problem)})
        except FileNotFoundError:
            message = (f"no key file: put your eBird API key on the first line of "
                       f"{ebird_api.KEY_FILE.name} in this program's folder")
            self.send_json(500, {"error": message})
        except (RuntimeError, ValueError) as problem:
            self.send_json(502, {"error": str(problem)})
        else:
            self.send_json(200, answer)

    def do_HEAD(self):
        """Answer a probe that only asks whether the program is up."""
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_json(self, status, answer):
        body = json.dumps(answer, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_bytes(status, body, "application/json; charset=utf-8")

    def send_bytes(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin")
        self.send_header("Content-Security-Policy", PAGE_RULES)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format_text, *values):
        """Log the route and the status only: one short line a request, no query."""
        route = urllib.parse.urlsplit(self.path).path
        status = values[1] if len(values) > 1 else ""
        print(f"{self.log_date_time_string()} {route} {status}", flush=True)


def host_name(text):
    """Return the name in a Host header or a --host-name value, in lower case and without a
    port, a scheme or a path: "https://Mac.example.ts.net/" and "mac.example.ts.net:443" both
    give "mac.example.ts.net". Return "" for text that holds no name."""
    text = text.strip()
    try:
        name = urllib.parse.urlsplit(text if "//" in text else "//" + text).hostname
    except ValueError:
        return ""
    return (name or "").rstrip(".")


def main():
    parser = argparse.ArgumentParser(description="Needs map: a local page over the eBird API")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument(
        "--host-name", action="append", default=[], metavar="NAME",
        help="also answer a page opened under this name, such as this computer's Tailscale "
             "name (mac.example.ts.net) while `tailscale serve` passes the page on to the "
             "phone; may be given more than once")
    arguments = parser.parse_args()
    port = arguments.port
    host_names = {host_name(text) for text in arguments.host_name}
    if "" in host_names:
        parser.error("--host-name needs a name, such as mac.example.ts.net")
    try:
        server = QuietServer(("127.0.0.1", port), Handler)
    except OSError as problem:
        if problem.errno != errno.EADDRINUSE:
            raise
        print(f"Port {port} is in use: the Needs map is probably running already, so open "
              f"http://localhost:{port}. To start a second copy, add --port {port + 1}.")
        return
    server.host_names = frozenset(host_names)
    read_drives()
    read_reports()
    read_earlier_checklists()
    read_history()
    threading.Thread(target=keep_saving_reports, daemon=True).start()
    print(f"Needs map: open http://localhost:{port} (Ctrl-C stops it)", flush=True)
    for name in sorted(host_names):
        print(f"On the phone, with Tailscale on: https://{name}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        save_reports()
        save_earlier_checklists()
        save_history()
        print("stopped")


if __name__ == "__main__":
    main()
