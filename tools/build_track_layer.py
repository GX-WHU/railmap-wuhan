"""Build the WGS84 railway underlay from the archived OpenStreetMap ways."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "sources" / "osm-rail-20261226.zip"
OUT = ROOT / "web" / "track-layer.js"
DIGEST = "94525cad751d340c97a7d007383bee7b9efd64d33894c7c2b2c835195515cea2"
UNIT = 10_000_000
INACTIVE = ("abandoned", "disused", "construction", "proposed", "razed", "removed", "demolished")
CONNECTOR = re.compile("联络|疏解|附属|到达线|环发线|发车线|出发线|入库线|专用线|货线")


def classify(tags):
    """Separate lines by drawing weight only. Keep freight and passenger tracks."""
    if tags.get("railway") != "rail":
        return None
    if any(tags.get(key+suffix, "no") not in ("no", "false", "0")
           for key in INACTIVE for suffix in ("", ":railway")):
        return None
    if tags.get("service") or tags.get("usage") not in ("main", "branch"):
        return "side"
    return "side" if CONNECTOR.search(tags.get("name", "")) else "main"


def extract():
    with ZipFile(SNAPSHOT) as z:
        payload = z.read("rail.json")
    if sha256(payload).hexdigest() != DIGEST:
        raise ValueError("Unexpected rail.json. Check the updated snapshot and its coverage first.")
    records = json.loads(payload)
    groups = {"main": [], "side": []}
    excluded = []
    for way in records["elements"]:
        if way["type"] != "way":
            continue
        group = classify(way["tags"])
        if group:
            groups[group].append(way)
        else:
            excluded.append(way["id"])

    # One array per source way. A shared node is referenced by its OSM ID, never
    # inferred from coordinate equality, proximity or crossing line segments.
    points, numbers, counts = [], {}, Counter()
    previous_x = previous_y = 0
    packed = {}
    for key, ways in groups.items():
        rows = []
        for way in ways:
            row = [way["id"]]
            if len(way["nodes"]) < 2:
                raise ValueError(("Short way", way["id"]))
            for node, loc in zip(way["nodes"], way["geometry"], strict=True):
                x, y = round(loc["lon"]*UNIT), round(loc["lat"]*UNIT)
                if [x/UNIT, y/UNIT] != [loc["lon"], loc["lat"]]:
                    raise ValueError(("Loss of precision", node))
                if node in numbers:
                    i = numbers[node]
                    if points[i] != (x, y):
                        raise ValueError(("Inconsistent OSM node", node))
                    row.append(-i-1)
                else:
                    numbers[node] = len(points)
                    points.append((x, y))
                    # Negative first values are reserved for node references.
                    dx = x-previous_x
                    row.extend((2*dx if dx >= 0 else -2*dx-1, y-previous_y))
                    previous_x, previous_y = x, y
                counts[key] += 1
            rows.append(row)
        packed[key] = rows
    xs, ys = zip(*points)
    meta = dict(crs="WGS84", source="https://www.openstreetmap.org/copyright",
                credit="© OpenStreetMap contributors · ODbL 1.0",
                timestamp=records["osm3s"]["timestamp_osm_base"],
                snapshot="sources/osm-rail-20261226.zip/rail.json", sha256=DIGEST,
                bbox=[min(xs)/UNIT, min(ys)/UNIT, max(xs)/UNIT, max(ys)/UNIT],
                ways={k: len(v) for k, v in packed.items()}, nodes=len(points),
                vertices=counts, excluded=excluded)
    return packed, meta


# The stored coordinate deltas are exact integer multiples of 0.0000001°.
LOADER = """// © OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright
// 由 tools/build_track_layer.py 生成。仅作铁路背景，未按几何交叉点建立连接。
(function(){
  const layer=__META__,points=[];
  let x=0,y=0;
  function decode(key,ways){
    const ids=layer[key+"Ids"]=[];
    layer[key]=ways.map(row=>{
      ids.push(row[0]);
      const line=[];
      for(let i=1;i<row.length;){
        const a=row[i++];
        if(a<0){line.push(points[-a-1]);continue;}
        x+=a%2?-(a+1)/2:a/2;
        y+=row[i++];
        const p=[x/1e7,y/1e7];
        points.push(p);
        line.push(p);
      }
      return line;
    });
  }
  decode("main",__MAIN__);
  decode("side",__SIDE__);
  window.TRACK_LAYER=layer;
})();
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing")
    args = parser.parse_args()
    data, meta = extract()
    text = LOADER
    for name, obj in {"meta": meta, **data}.items():
        text = text.replace("__"+name.upper()+"__", json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    content = text.encode("utf-8")
    if args.check:
        if not OUT.is_file() or OUT.read_bytes() != content:
            raise SystemExit("Out of date: web/track-layer.js")
    else:
        OUT.write_bytes(content)
    print(json.dumps(meta, ensure_ascii=False), len(content), "bytes")


if __name__ == "__main__":
    main()

