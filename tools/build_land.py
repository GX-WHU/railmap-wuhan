"""Regenerate Wuhan's WGS84 offline map from a pinned OpenStreetMap .osm.pbf.
Dependencies: Python 3.12, osmium 4.4.0, shapely 2.2.0, numpy 2.3.5.
No tile service, web API or map provider key is used by the viewer.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

import osmium
import shapely as sh
from shapely.ops import polylabel

ROOT = Path(__file__).resolve().parents[1]
SHA = "a7e44472974e74e3964bc315c662a1ef5bb4a6ac5cb7982cbd37f1259211a3d2"
DOWNLOAD = "https://download.geofabrik.de/asia/china/hubei/hubei-261225.osm.pbf"
BOUNDS = (113.73, 29.95, 114.9, 31.08)
REGION = sh.box(*BOUNDS)
CITY = sh.box(114.045, 30.335, 114.605, 30.845)
sh.prepare(CITY)
sh.prepare(REGION)
DISTRICTS = set("青山区 江岸区 硚口区 黄陂区 武昌区 江汉区 洪山区 东西湖区 汉阳区 汉南区 蔡甸区 新洲区 江夏区".split())
PEAKS = set("珞珈山 磨山 喻家山 龟山 蛇山".split())
LAKES = set("东湖 汤逊湖 南湖 沙湖 斧头湖 梁子湖 黄家湖 严西湖 龙阳湖 后官湖 后湖 童家湖 墨水湖 金银湖 大冶湖 北湖 武湖 花山湖 金湖 月湖 鸭儿湖 牛山湖 鲁湖 鲂鱼湖 紫阳湖 涨渡湖 天鹅湖".split())
ROADS = {"motorway":"major", "trunk":"major", "primary":"road", "secondary":"minor", "tertiary":"minor"}
AREAS = [("natural","water"),("waterway","riverbank"),("landuse","reservoir"),
         ("landuse","forest"),("leisure","park"),("natural","wood"),("boundary","administrative")]


def pieces(geom, kind):
    if geom.is_empty:
        return
    if geom.geom_type == kind:
        yield geom
    elif hasattr(geom, "geoms"):
        for part in geom.geoms:
            yield from pieces(part, kind)


def coords(line):
    return [[round(x,5),round(y,5)] for x,y in line.coords]


def names(pbf):
    districts,peaks={},{}
    fp=osmium.FileProcessor(pbf,osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("place","natural"))
    for n in fp:
        name=n.tags.get("name:zh",n.tags.get("name",""))
        if name not in DISTRICTS and name not in PEAKS:
            continue
        lon,lat=n.location.lon,n.location.lat
        if not sh.contains_xy(REGION,lon,lat):
            continue
        if name in DISTRICTS and n.tags.get("place")=="city":
            districts[name]=[name,round(lon,5),round(lat,5)]
        elif name in PEAKS and n.tags.get("natural")=="peak":
            if name!="磨山" or lon>114.39:
                peaks[name]=[name,round(lon,5),round(lat,5)]
    return {"district":list(districts.values()),"peak":list(peaks.values())}


def read(pbf):
    factory=osmium.geom.WKBFactory()
    f=osmium.FileProcessor(pbf).with_locations().with_areas().with_filter(
        osmium.filter.TagFilter(*(AREAS+[("highway",r) for r in ROADS])))
    result=defaultdict(list)
    lakes=defaultdict(list)
    for e in f:
        tags=e.tags
        if e.is_way() and tags.get("highway") in ROADS and tags.get("area")!="yes":
            geom=sh.from_wkb(factory.create_linestring(e))
            if not REGION.intersects(geom):
                continue
            road=tags["highway"]
            if road=="tertiary" and not CITY.intersects(geom):
                continue
            clipped=geom if REGION.covers(geom) else REGION.intersection(geom)
            result[ROADS[road]].extend(pieces(clipped,"LineString"))
        elif e.is_area():
            name=tags.get("name:zh",tags.get("name",""))
            if tags.get("boundary")=="administrative":
                if tags.get("admin_level")!="6" or not name or e.from_way():
                    continue
                name={"武汉经济技术开发区（汉南区）":"汉南区"}.get(name,name)
                if name not in DISTRICTS:
                    continue
                kind="border"
            elif tags.get("natural")=="water" or tags.get("waterway")=="riverbank" or tags.get("landuse")=="reservoir":
                kind="water"
            elif tags.get("natural")=="wood" or tags.get("leisure")=="park" or tags.get("landuse")=="forest":
                kind="green"
            else:
                continue
            try:
                geom=sh.from_wkb(factory.create_multipolygon(e))
            except RuntimeError:
                # Some OSM multipolygon relationships have no valid outer ring.
                print("No polygon available",e.id,name,kind)
                continue
            if not REGION.intersects(geom):
                continue
            if not geom.is_valid:
                geom=sh.make_valid(geom)
            if kind=="border":
                if CITY.intersects(geom) or REGION.contains(geom.centroid):
                    result[kind].extend(pieces(REGION.intersection(geom.boundary),"LineString"))
                continue
            name={"魯湖":"鲁湖"}.get(name,name)
            if name in LAKES and kind=="water":
                lakes[name].extend(pieces(REGION.intersection(geom),"Polygon"))
            for p in pieces(geom,"Polygon"):
                if p.area<.00000045 or (p.area<.000007 and not CITY.intersects(p)):
                    continue
                clipped=p if REGION.covers(p) else REGION.intersection(p)
                result[kind].extend(pieces(clipped,"Polygon"))
    return result,lakes


def place_labels(labels,lakes,water):
    items=[]
    for name,features in lakes.items():
        geom=max(features,key=lambda f:f.area)
        if geom.area<.000018:
            continue
        point=polylabel(geom,tolerance=.00015)
        items.append((geom.area,[name,round(point.x,5),round(point.y,5)]))
    items.sort(key=lambda k:-k[0])
    # Pick wide parts of each river away from text and track crossings.
    river_labels=[]
    for name,x,y in (("长江",114.238,30.509),("汉江",114.179,30.579),("长江",114.367,30.657)):
        window=sh.box(x-.014,y-.011,x+.014,y+.011)
        g=water.intersection(window)
        if g.is_empty:
            raise ValueError(f"Missing water at {name} near {x}, {y}")
        p=polylabel(max(pieces(g,"Polygon"),key=lambda f:f.area),tolerance=.00008)
        river_labels.append([name,round(p.x,5),round(p.y,5)])
    labels["water"]=river_labels+[v for _,v in items]


def polygons(geom):
    shapes=[]
    for p in pieces(geom,"Polygon"):
        central=CITY.intersects(p)
        if p.area<(.000002 if central else .000025):
            continue
        smooth=p.simplify(.00019 if central else .00054, preserve_topology=True)
        holes=[h for h in smooth.interiors if sh.Polygon(h).area>(.0000018 if central else .000012)]
        shapes.append(sh.Polygon(smooth.exterior,holes))
    # Quantize topologically so sub-meter segments do not produce duplicate-only rings.
    clean=sh.union_all(sh.set_precision(shapes,.00001))
    rings=[]
    for p in pieces(clean,"Polygon"):
        rings.append(coords(p.exterior))
        rings.extend(coords(h) for h in p.interiors)
    return rings


def lines(geoms,kind):
    out=[]
    raw=sh.union_all(geoms) if kind=="border" else sh.MultiLineString(geoms)
    for line in pieces(sh.line_merge(raw),"LineString"):
        if line.length<(.00055 if kind=="minor" else .00025):
            continue
        tolerance=.00016 if CITY.intersects(line) else .00042
        vertices=coords(line.simplify(tolerance,preserve_topology=False))
        if len({tuple(v) for v in vertices})>1:
            out.append(vertices)
    return out


OUTER=(112.75,29.65,115.91,31.50)
FRAME=sh.box(*OUTER).difference(REGION)
sh.prepare(FRAME)


def extract_outer(pbf):
    """Read outlying features separately so ordering and detail of the center are stable."""
    factory=osmium.geom.WKBFactory()
    fp=osmium.FileProcessor(pbf).with_locations().with_areas().with_filter(
        osmium.filter.TagFilter(*([t for t in AREAS if t[0]!="boundary"]+
                                  [("highway",r) for r in ("motorway","trunk","primary")])))
    out=defaultdict(list)
    for e in fp:
        tags=e.tags
        if e.is_way() and tags.get("highway") in ROADS and tags.get("area")!="yes":
            if tags["highway"] not in ("motorway","trunk","primary"):
                continue
            geom=sh.from_wkb(factory.create_linestring(e))
            if not FRAME.intersects(geom):
                continue
            clipped=geom if FRAME.covers(geom) else FRAME.intersection(geom)
            out[ROADS[tags["highway"]]].extend(pieces(clipped,"LineString"))
        elif e.is_area():
            if tags.get("natural")=="water" or tags.get("waterway")=="riverbank" or tags.get("landuse")=="reservoir":
                kind="water"
            elif tags.get("natural")=="wood" or tags.get("leisure")=="park" or tags.get("landuse")=="forest":
                kind="green"
            else:
                continue
            try:
                geom=sh.from_wkb(factory.create_multipolygon(e))
            except RuntimeError:
                continue
            river=tags.get("water")=="river" or "waterway" in tags
            minimum=.000003 if river else .000035 if kind=="water" else .00009
            if geom.area<minimum or not FRAME.intersects(geom):
                continue
            if not geom.is_valid:
                geom=sh.make_valid(geom)
            clipped=geom if FRAME.covers(geom) else FRAME.intersection(geom)
            out[kind].extend(pieces(clipped,"Polygon"))
    return out


def add_frame(data,raw):
    for key in ("water","green"):
        shapes=[]
        for g in pieces(sh.union_all(raw[key],grid_size=.00001),"Polygon"):
            if g.area<(.000048 if key=="water" else .00030):
                continue
            p=g.simplify(.00165 if key=="water" else .0026,preserve_topology=True)
            if p.area<.000015:
                continue
            holes=[h for h in p.interiors if sh.Polygon(h).area>.000035]
            shapes.append(sh.Polygon(p.exterior,holes))
        merged=sh.union_all(sh.set_precision(shapes,.00001))
        for p in pieces(merged.intersection(FRAME),"Polygon"):
            if p.area<.0000001:
                continue
            data[key].append(coords(p.exterior))
            data[key].extend(coords(h) for h in p.interiors)
    for key in ("major","road"):
        for line in pieces(sh.line_merge(sh.MultiLineString(raw[key])),"LineString"):
            if line.length<.0008 and not REGION.intersects(line):
                continue
            for segment in pieces(line.simplify(.00125,preserve_topology=False).intersection(FRAME),"LineString"):
                vertices=coords(segment)
                if len({tuple(v) for v in vertices})>1:
                    data[key].append(vertices)



def build(pbf):
    data={"bbox":OUTER,"core":BOUNDS,"source":"© OpenStreetMap contributors · ODbL 1.0","date":"2026-12-25"}
    raw,lakes=read(pbf)
    labels=names(pbf)
    for kind in ("water","green"):
        dissolved=sh.union_all(raw[kind],grid_size=.000002)
        data[kind]=polygons(dissolved)
        if kind=="water":
            place_labels(labels,lakes,dissolved)
    for kind in ("major","road","minor","border"):
        data[kind]=lines(raw[kind],kind)
    add_frame(data,extract_outer(pbf))
    data["labels"]=labels
    for kind in ("water","green"):
        rings=[sh.Polygon(r) for r in data[kind]]
        if not all(r.is_valid and not r.is_empty for r in rings):
            raise ValueError("Invalid polygon ring")
        if kind=="water":
            index=sh.STRtree(rings)
            for label,x,y in labels["water"]:
                if len(index.query(sh.Point(x,y),predicate="within"))%2!=1:
                    raise ValueError(f"Water label outside polygon: {label}")
    return data


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("pbf",type=Path,help=DOWNLOAD)
    p.add_argument("--out",type=Path,default=ROOT/"web"/"land.js")
    args=p.parse_args()
    if sha256(args.pbf.read_bytes()).hexdigest()!=SHA:
        raise ValueError("Expected the 2026-12-25 Hubei extract: "+DOWNLOAD)
    data=build(args.pbf)
    for key in ("water","green","major","road","minor","border"):
        print(key,len(data[key]),sum(map(len,data[key])))
    print(data["labels"])
    contents="// © OpenStreetMap contributors · https://www.openstreetmap.org/copyright · ODbL 1.0\nwindow.LAND="+json.dumps(data,ensure_ascii=False,separators=(",",":"))+";\n"
    args.out.write_bytes(contents.encode("utf8"))
    print(args.out,args.out.stat().st_size)


if __name__=="__main__":
    main()
