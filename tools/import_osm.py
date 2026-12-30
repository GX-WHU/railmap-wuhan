"""Fetch or verify the public OpenStreetMap railway and station geometry.

© OpenStreetMap contributors, ODbL 1.0
https://www.openstreetmap.org/copyright/zh-CN
https://opendatacommons.org/licenses/odbl/1-0/

The 2026-12-26 snapshot used a live Overpass query. A later fetch may
return newer content. Use --out DIR to retain a live download. With no --out,
--check-snapshot verifies the built-in archive. Coordinates are [longitude, latitude]
in WGS84. OSM station centres do not identify a specific platform or track.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from zipfile import ZipFile

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

if __package__:
    from .work_files import ROOT, atomic_write, input_folder
else:
    from work_files import ROOT, atomic_write, input_folder


API = "https://overpass-api.de/api/interpreter"
QUERIES = {
    "rail.json": '[out:json][timeout:45];way["railway"="rail"](29.75,113.45,31.35,115.15);out geom;',
    "stations.json": '[out:json][timeout:45];nwr["railway"~"^(station|halt|junction)$"](29.75,113.45,31.35,115.15);out center;',
}
SNAPSHOT_TIME = "2026-12-26T11:18:36Z"
SNAPSHOT_HASHES = {
    "rail.json": "94525cad751d340c97a7d007383bee7b9efd64d33894c7c2b2c835195515cea2",
    "stations.json": "232bcd3165b975788068c31edbbbd3575a3b51f5c94dc15768258bf559de56cb",
}


def station_coords(stations):
    coords = {}
    for element in stations["elements"]:
        tags = element.get("tags", {})
        if tags.get("station") in {"tram", "subway", "light_rail"} or tags.get("subway") == "yes":
            continue
        centre = element.get("center", element)
        if tags.get("name"):
            coords.setdefault(tags["name"], [centre["lon"], centre["lat"]])
    coords["肖马杨"] = coords["肖马杨线路所"]
    return coords


def unpack_snapshot(folder):
    with ZipFile(ROOT / "sources" / "osm-rail-20261226.zip") as archive:
        for name in (*QUERIES, "coords.json"):
            (folder / name).write_bytes(archive.read(name))


def fetch(folder, refresh=False, check=False):
    raw = {}
    documents = {}
    for name, query in QUERIES.items():
        path = folder / name
        if check or (path.exists() and not refresh):
            body = path.read_bytes()
        else:
            req = Request(API + "?data=" + quote(query),
                          headers={"User-Agent": "WuhanRail/0.1 personal offline map research"})
            with urlopen(req, timeout=75) as response:
                body = response.read()
        doc = json.loads(body)
        if doc.get("remark") or not doc.get("elements"):
            raise ValueError(doc.get("remark") or f"Incomplete Overpass data for {name}")
        digest = sha256(body).hexdigest()
        stamp = doc["osm3s"]["timestamp_osm_base"]
        if check and (digest != SNAPSHOT_HASHES[name] or stamp != SNAPSHOT_TIME):
            raise ValueError(f"{name} differs from the archived 2026-12-26 source")
        print(name, stamp, len(doc["elements"]), digest)
        raw[name] = body
        documents[name] = doc
    for way in documents["rail.json"]["elements"]:
        if way["type"] != "way" or len(way["nodes"]) != len(way["geometry"]):
            raise ValueError(f"Invalid way {way.get('id')}")
    coords = station_coords(documents["stations.json"])
    if check:
        if json.loads((folder / "coords.json").read_bytes()) != coords:
            raise ValueError("Station index has changed")
        return
    folder.mkdir(parents=True, exist_ok=True)
    raw["coords.json"] = (json.dumps(coords, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    for name, body in raw.items():
        atomic_write(folder / name, body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="Keep the downloaded files or inspect this saved snapshot")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Re-fetch both live Overpass queries")
    mode.add_argument("--check-snapshot", action="store_true", help="Verify the original cached files offline")
    args = parser.parse_args()
    with input_folder(args.out, "osm") as folder:
        if args.out is None and args.check_snapshot:
            unpack_snapshot(folder)
        fetch(folder, args.refresh, args.check_snapshot)
        if args.out is None and not args.check_snapshot:
            print("Download verified. Use --out DIR to keep the files.")
