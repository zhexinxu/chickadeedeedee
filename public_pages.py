"""Read public pages that need no key: birdfinder.net, the weather service, the tide tables.

The connection is opened as for the eBird API (kept open until the whole answer is read, and
through the shell's proxy when one is set). Nothing from the key file is sent here: a request
carries a generic client name and nothing else.
"""
import http.client
import sys
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ebird_api

CLIENT_NAME = "needs-map"
TRIES = 6
SECONDS_BETWEEN_TRIES = 2
REDIRECTS = (301, 302, 303, 307, 308)


def request_once(host, path, accept):
    """Send one request and return its status, redirect target and whole body."""
    connection = ebird_api.open_connection(host)
    try:
        headers = {"User-Agent": CLIENT_NAME, "Accept": accept, "Connection": "keep-alive"}
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        body = response.read().decode("utf-8", errors="replace")
        return response.status, response.headers.get("Location", ""), body
    finally:
        connection.close()


def get_text(address, accept="*/*"):
    """Return the text at an https address, following redirects within the same host only."""
    parts = urllib.parse.urlsplit(address)
    host = parts.netloc
    path = parts.path or "/"
    if parts.query:
        path += "?" + parts.query
    last_outcome = "no attempt"
    for attempt in range(TRIES):
        try:
            status, location, body = request_once(host, path, accept)
        except (http.client.HTTPException, OSError) as error:
            last_outcome = type(error).__name__
            time.sleep(SECONDS_BETWEEN_TRIES)
            continue
        if status == 200:
            return body
        last_outcome = f"status {status}"
        if status in REDIRECTS and location:
            target = urllib.parse.urlsplit(urllib.parse.urljoin(address, location))
            if target.netloc != host:
                raise RuntimeError(f"{host} redirects to another host ({target.netloc})")
            path = target.path
            if target.query:
                path += "?" + target.query
            continue
        time.sleep(SECONDS_BETWEEN_TRIES)
    raise RuntimeError(f"no usable answer from {address} ({last_outcome})")
