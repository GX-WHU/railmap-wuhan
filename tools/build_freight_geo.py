"""Verify or rebuild freight corridors on the archived Wuhan OSM rail network."""
import argparse
from hashlib import sha256
from itertools import pairwise
import json
from pathlib import Path
import sys
from zipfile import ZipFile

sys.dont_write_bytecode = True
from build_geo import distance, projection, route, merge_station_ends, GATES

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "web/freight-geo.js"
SOUTH = "站线 武北下行发车线 京广货线联络线 滠武线 武汉站货车外绕线 南环东二联络线 武昌南环线 京南联络线"

# A physical corridor is not evidence that a particular train ran on a given date.
# Each row restricts available ways and lists mandatory lines in running order.
CORRIDORS = [
    ("wh_west", "汉丹线", "吴家山 新沟 云梦向", "汉丹线", "汉丹线"),
    ("wh_north", "汉丹货线 · 汉口站外绕", "吴家山 舵落口 丹水池 滠口 武汉北",
     "汉丹线 汉丹货线 京广线 武北汉丹到达线 站线", "汉丹线 汉丹货线 京广线 武北汉丹到达线"),
    ("wh_south", "天兴洲 · 武汉站货车外绕线", "武汉北 滠口 武昌东 南湖 大花岭", SOUTH,
     "武北下行发车线 京广货线联络线 滠武线 武汉站货车外绕线 南环东二联络线 武昌南环线 京南联络线"),
    ("wh_port", "新港 · 武黄线", "武汉北 滠口 五通口 香炉山",
     "新港线 武汉新港江北铁路 武黄线 站线 京广货线联络线 武北下行发车线", "武北下行发车线 京广货线联络线 武黄线"),
    ("wh_beijing", "京广线北段", "武汉北 孝感向", "京广货线联络线 京广线 站线", "京广货线联络线 京广线"),
    ("wh_wuchang", "武昌南环线 · 武昌南编组场", "武汉北 滠口 武昌东 南湖 武昌南", SOUTH,
     "武北下行发车线 京广货线联络线 滠武线 武汉站货车外绕线 南环东二联络线 武昌南环线"),
    ("wh_xian", "京广线南段", "大花岭 咸宁向", "京广线 站线 大花岭货场疏解线", "京广线"),
]


def locate(path, point):
    length = 0
    match = None
    for i, (a, b) in enumerate(pairwise(path)):
        p = projection(point, a, b)
        candidate = distance(p, point), length + distance(p, a), i, p
        if match is None or candidate[0] < match[0]:
            match = candidate
        length += distance(a, b)
    return match


def build():
    with ZipFile(ROOT / "sources/osm-rail-20261226.zip") as archive:
        raw = archive.read("rail.json")
        assert sha256(raw).hexdigest() == "94525cad751d340c97a7d007383bee7b9efd64d33894c7c2b2c835195515cea2"
        stations = json.loads(archive.read("coords.json")) | GATES
        ways = [w for w in json.loads(raw)["elements"] if w["tags"].get("railway:traffic_mode") != "passenger"]
    anchors = {}
    paths = {}

    def record(key, label, sites, path, lines):
        # Only the terminal yard offsets are blended. Use the same 350 m limit
        # as the passenger renderer so adjacent corridors meet without gaps.
        path = merge_station_ends(path, stations[sites[0]], stations[sites[-1]])
        km = round(sum(distance(a, b) for a, b in pairwise(path)) / 1000, 3)
        stops = []
        for site in sites:
            offset, progress, i, p = locate(path, stations[site])
            if offset > 100:
                raise ValueError((key, site, offset))
            anchors[site] = stations[site]
            stops.append(dict(name=site, km=round(progress / 1000, 3)))
        if not (stops[0]["km"] == 0 and stops[-1]["km"] == km
                and all(a["km"] < b["km"] for a, b in pairwise(stops))):
            raise ValueError((key, stops))
        for a, b, c in zip(path, path[1:], path[2:]):
            if distance(a, c)**2 < distance(a, b)**2 + distance(b, c)**2:
                raise ValueError(("Turnback", key, b))
        paths[key] = {"name": label, "from": sites[0], "to": sites[-1], "via": sites[1:-1],
                      "stops": stops, "km": km, "lines": lines, "points": path}

    for key, label, route_sites, allowed, required in CORRIDORS:
        sites = route_sites.split()
        links = route(stations[sites[0]], stations[sites[-1]], set(allowed.split()), ways)
        if any(a[1] != b[0] for a, b in pairwise(links)):
            raise ValueError(("Track break", key))
        names = iter(w["tags"].get("name") for _, _, w in links)
        if not all(line in names for line in required.split()):
            raise ValueError(("Wrong route", key))
        path = [links[0][0]] + [b for _, b, _ in links]
        if key == "wh_north" and locate(path, stations["汉口"])[0] < 150:
            raise ValueError("Hankou passenger yard entered")
        if key in ("wh_south", "wh_wuchang") and locate(path, stations["武汉"])[0] < 1500:
            raise ValueError("Wuhan passenger yard entered")
        record(key, label, sites, path, required.split())
        if key == "wh_north":
            _, _, i, p = locate(path, stations["舵落口"])
            record("wh_duo", "舵落口 · 汉丹货线", sites[1:], [p] + path[i+1:], required.split())
    return dict(stations=anchors, paths=paths, credit="© OpenStreetMap contributors · ODbL 1.0",
                source="sources/osm-rail-20261226.zip", crs="WGS84")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    data = build()
    script = "window.FREIGHT_GEO=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    if parser.parse_args().check:
        if OUTPUT.read_text("utf-8") != script:
            raise ValueError("Freight geometry changed")
    else:
        OUTPUT.write_text(script, encoding="utf-8", newline="\n")
    print({k: v["km"] for k, v in data["paths"].items()})
