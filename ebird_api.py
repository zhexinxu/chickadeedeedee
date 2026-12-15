"""Call the live eBird API (api.ebird.org, version 2) with the key file of this folder.

The key is the first line of eBird_API.md in this folder (git-ignored). This module reads
it at each call and sends it to api.ebird.org only, in the request header "x-ebirdapitoken". The
key is never put in an address, printed, logged or written to a file. Redirects are not followed,
because a redirect could carry the header to another host. No other personal detail is sent.

eBird's API terms of use (birds.cornell.edu/home/ebird-api-terms-of-use, read 12 Dec 2026): the
key is tied to its holder's eBird account and is not to be shared with anyone, the use is
non-commercial (scientific publications included), eBird.org is credited wherever the data are
used, and requests must not strain the servers. Calls made here are spaced at least
SECONDS_BETWEEN_CALLS apart. The data themselves fall under the eBird Data Access Terms of Use.

As a module:
    from ebird_api import get
    records = get("data/obs/US-NY/recent", maxResults=5)

From the shell (prints the answer, or saves it with --out):
    python3 ebird_api.py data/obs/US-NY/recent maxResults=5
    python3 ebird_api.py product/stats/US-NY/2026/7/1 --out stats.json
"""
import base64
import http.client
import json
import os
import re
import sys
import time
import urllib.parse
from pathlib import Path

PROJECT = Path(__file__).resolve().parent
KEY_FILE = PROJECT / "eBird_API.md"
API_HOST = "api.ebird.org"
API_ROOT = "/v2/"
KEY_HEADER = "x-ebirdapitoken"
SECONDS_BETWEEN_CALLS = 1.0
TIMEOUT_SECONDS = 60
ATTEMPTS = 3

last_call_time = 0.0


def read_key():
    """Return the key: the first non-empty line of the key file."""
    lines = KEY_FILE.read_text(encoding="utf-8").splitlines()
    filled_lines = [line.strip() for line in lines if line.strip()]
    if not filled_lines or not re.fullmatch(r"[A-Za-z0-9]{8,20}", filled_lines[0]):
        raise ValueError(f"the first line of {KEY_FILE.name} does not look like an eBird API key")
    return filled_lines[0]


def open_connection(host=API_HOST):
    """Open a connection to a host (the API unless another is named), through the shell's HTTPS
    proxy when one is set. The key is not involved here: request_once adds it, for the API only.
    """
    proxy_address = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not proxy_address:
        return http.client.HTTPSConnection(host, 443, timeout=TIMEOUT_SECONDS)
    proxy = urllib.parse.urlsplit(proxy_address)
    connection = http.client.HTTPSConnection(proxy.hostname, proxy.port, timeout=TIMEOUT_SECONDS)
    tunnel_headers = {}
    if proxy.username:
        user = urllib.parse.unquote(proxy.username)
        password = urllib.parse.unquote(proxy.password or "")
        login = base64.b64encode(f"{user}:{password}".encode()).decode()
        tunnel_headers["Proxy-Authorization"] = f"Basic {login}"
    connection.set_tunnel(host, 443, headers=tunnel_headers)
    return connection


def request_once(path_and_query, key):
    """Send one request and return its status, content type and whole body.

    The connection stays open until the whole answer is read. urllib always asks the server to
    close the connection after the answer, and behind Claude Code's sandbox proxy the end of a
    large answer was then lost (12 Dec 2026: 1 of 8 answers of 210 KB arrived whole with urllib,
    8 of 8 this way).
    """
    connection = open_connection()
    try:
        headers = {KEY_HEADER: key, "Connection": "keep-alive"}
        connection.request("GET", path_and_query, headers=headers)
        response = connection.getresponse()
        body = response.read().decode("utf-8", errors="replace")
        return response.status, response.headers.get("Content-Type", ""), body
    finally:
        connection.close()


def get(path, **parameters):
    """Return the API's answer for a path below /v2/, for example "data/obs/US-NY/recent".

    JSON answers come back as Python lists and dictionaries, other formats (fmt="csv") as text.
    """
    global last_call_time
    if "://" in path or ".." in path or path.startswith("/"):
        raise ValueError("give the path below /v2/, such as data/obs/US-NY/recent")
    if any(name.lower() == "key" for name in parameters):
        raise ValueError("the key travels in the request header, never in the address")
    path_and_query = API_ROOT + urllib.parse.quote(path, safe="/,-_.~")
    if parameters:
        path_and_query += "?" + urllib.parse.urlencode(parameters)
    key = read_key()
    for attempt in range(1, ATTEMPTS + 1):
        seconds_to_wait = SECONDS_BETWEEN_CALLS - (time.monotonic() - last_call_time)
        if seconds_to_wait > 0:
            time.sleep(seconds_to_wait)
        try:
            status, content_type, body = request_once(path_and_query, key)
            break
        except (http.client.HTTPException, OSError) as error:
            if attempt == ATTEMPTS:
                problem = type(error).__name__
                message = f"no complete answer for {path} in {ATTEMPTS} attempts ({problem})"
                raise RuntimeError(message) from None
        finally:
            last_call_time = time.monotonic()
    if status != 200:
        detail = body[:300].replace(key, "<key>")
        raise RuntimeError(f"the eBird API answered {status} for {path}: {detail}")
    if "json" in content_type:
        return json.loads(body)
    return body


def main(arguments):
    """Run one request from the shell: PATH [name=value ...] [--out FILE]."""
    if not arguments or arguments[0] in ("-h", "--help"):
        print(__doc__)
        return
    out_file = None
    if "--out" in arguments:
        position = arguments.index("--out")
        out_file = Path(arguments[position + 1])
        arguments = arguments[:position] + arguments[position + 2:]
    path = arguments[0]
    parameters = dict(argument.split("=", 1) for argument in arguments[1:])
    answer = get(path, **parameters)
    if isinstance(answer, str):
        text = answer
    else:
        text = json.dumps(answer, indent=1, ensure_ascii=False)
    if out_file is None:
        print(text)
        return
    out_file.write_text(text + "\n", encoding="utf-8")
    record_count = len(answer) if isinstance(answer, list) else 1
    print(f"saved {out_file} ({record_count} records)")


if __name__ == "__main__":
    main(sys.argv[1:])
