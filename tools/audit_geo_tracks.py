"""Independently compare web/rail.js against the bundled OSM way geometry.

Run with Python 3.10+ from any directory. The default invocation reads only.
Use --csv docs/实轨分段核查.csv for a per-edge report. The four published
route inventories supply the edge order at junctions, not the track geometry.
"""
import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
from itertools import pairwise
import json
from math import atan2, ceil, degrees, dist, floor, hypot
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CELL = 200
SAMPLE = 20
MERGE = 350
TOLERANCE = 0.10  # OSM coordinates are rounded to 1e-7 degrees


def metres(p):
    # Same scale as the map renderer. No routing or vertex processing imports.
    return ((p[0] - 114.3) * 96000, (p[1] - 30.6) * 111000)


def turn(a, b, c):
    u = atan2(b[1] - a[1], b[0] - a[0])
    v = atan2(c[1] - b[1], c[0] - b[0])
    return abs((degrees(v - u) + 180) % 360 - 180)


def project(p, a, b):
    x, y = b[0] - a[0], b[1] - a[1]
    f = ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x*x + y*y or 1)
    f = min(1, max(0, f))
    return (a[0] + f*x, a[1] + f*y)


def nearest(p, segments):
    return min((dist(p, q), q) for a, b in segments for q in [project(p, a, b)])


def read_inputs():
    source = json.loads((ROOT / 'sources' / '轨道来源.json').read_bytes())
    with ZipFile(ROOT / 'sources' / 'osm-rail-20261226.zip') as z:
        raw = z.read('rail.json')
    if sha256(raw).hexdigest() != source['sha256']:
        raise ValueError('OSM archive hash does not match 轨道来源.json')
    ways = {w['id']: w for w in json.loads(raw)['elements']}
    points = {wid: [metres((p['lon'], p['lat'])) for p in w['geometry']]
              for wid, w in ways.items()}
    js = (ROOT / 'web' / 'rail.js').read_text(encoding='utf-8-sig')
    db = json.loads(js.split('=', 1)[1].strip().rstrip(';'))
    if len(source['edges']) != len(db['edges']):
        raise ValueError('Mismatched edge count')
    for i, e in enumerate(db['edges']):
        trace = source['edges'][str(i)]
        if trace['nodes'] != [e['a'], e['b']]:
            raise ValueError((i, trace['nodes'], e['a'], e['b']))
        e['ways'] = trace['osm_ways']
        e['xy'] = [metres(p) for p in e['pts']]
    return db['edges'], ways, points


def samples(xy, length):
    offset = 0
    for a, b in pairwise(xy):
        d = dist(a, b)
        if d == 0:
            raise ValueError(('repeated vertex', a))
        steps = ceil(d / SAMPLE)
        at = [i / steps for i in range(steps)]
        # Include the two exact limits of the display's station merge zone.
        at.extend((t - offset) / d for t in (MERGE, length - MERGE) if offset < t < offset + d)
        for f in at:
            u = offset + f*d
            yield min(u, length-u), (a[0]+f*(b[0]-a[0]), a[1]+f*(b[1]-a[1]))
        offset += d
    yield 0, xy[-1]


def check_edge(i, e, ways, points):
    xy, ids = e['xy'], e['ways']
    disconnected = [(u, v) for u, v in pairwise(ids)
                    if set(ways[u]['nodes']).isdisjoint(ways[v]['nodes'])]
    if disconnected:
        raise ValueError((i, 'disconnected source ways', disconnected))
    steps = [dist(a, b) for a, b in pairwise(xy)]
    length = sum(steps)
    if abs(length - e['m']) > 0.51:
        raise ValueError((i, 'stale edge length', length, e['m']))
    angle = max((turn(a, b, c) for a, b, c in zip(xy, xy[1:], xy[2:])), default=0)
    if angle > 90:
        raise ValueError((i, 'mid-edge turnback', angle))
    grid = defaultdict(list)
    raw_max = 0
    for wid in ids:
        for a, b in pairwise(points[wid]):
            raw_max = max(raw_max, dist(a, b))
            # A one-cell buffer makes the nearest segment exact up to 200 m.
            x, y = (sorted((floor(a[k]/CELL), floor(b[k]/CELL))) for k in (0, 1))
            for u in range(x[0]-1, x[1]+2):
                for v in range(y[0]-1, y[1]+2):
                    grid[u, v].append((a, b))
    total = beyond = outer = count = 0
    for d, p in samples(xy, length):
        candidates = grid[floor(p[0]/CELL), floor(p[1]/CELL)]
        if not candidates:
            raise ValueError((i, 'no nearby source geometry', p))
        err = nearest(p, candidates)[0]
        count += 1
        total = max(total, err)
        if d >= MERGE - 1e-6:
            outer = max(outer, err)
        if err > TOLERANCE:
            beyond = max(beyond, d)
    return [i, e['a'], e['b'], e.get('passFrom', ''), len(ids), len(xy), count,
            *[round(v, 2) for v in (length, max(steps), raw_max, angle, total, outer, beyond)]]


def check_joins(edges, ways, points):
    pairs = Counter()
    files = [ROOT / 'docs' / '逐车线路复核.csv', *sorted((ROOT / 'data').glob('*/逐车线路复核.csv')),
             ROOT / 'docs' / '更新线路复核-2026-12-27.csv']
    for file in files:
        with file.open(encoding='utf-8-sig', newline='') as f:
            for row in csv.DictReader(f):
                names = (row.get('复核后节点') or row['图内节点']).split(' → ')
                stops = row.get('市内计划停站', row.get('市内停站')).split(' → ')
                ids = list(map(int, row['地理线段索引'].split()))
                if len(ids) + 1 != len(names):
                    raise ValueError((file, row['行程ID'], 'incomplete edge selection'))
                for k, i in enumerate(ids):
                    e = edges[i]
                    if {names[k], names[k+1]} != {e['a'], e['b']}:
                        raise ValueError((file, row['行程ID'], i, 'stale edge selection'))
                    if k:
                        pairs[ids[k-1], i, names[k], names[k] in stops] += 1
    gaps, turns, reversals = [], [], 0
    for (i, j, node, stop), count in pairs.items():
        a, b = edges[i], edges[j]
        x, y = (0 if e['a'] == node else -1 for e in (a, b))
        left, right = a['xy'][x], b['xy'][y]
        delta = dist(left, right)
        if delta > TOLERANCE:
            raise ValueError((i, j, node, 'map gap', delta))
        angle = turn(a['xy'][1 if x == 0 else -2], left, b['xy'][1 if y == 0 else -2])
        if stop:
            reversals += count if angle > 90 else 0
            continue
        if angle > 90:
            raise ValueError((i, j, node, 'turnback without a stop', angle))
        turns.append((angle, node, i, j))
        u, v = a['ways'][x], b['ways'][y]
        if set(ways[u]['nodes']).isdisjoint(ways[v]['nodes']):
            # This is a lower-bound diagnostic of distinct nearby tracks, not
            # evidence about a train's actual dispatch route or a switch.
            p = nearest(left, pairwise(points[u]))[1]
            q = nearest(right, pairwise(points[v]))[1]
            gaps.append((dist(p, q), node, i, j, u, v, count))
    angle, node, i, j = max(turns)
    print(f'{sum(pairs.values())} 处拼接，停车换向 {reversals} 次，通过最大折角 {angle:.2f}° {node} {i}→{j}')
    print(f'非停靠端 way 未共节点 {len(gaps)} 组，合计 {sum(g[-1] for g in gaps)} 次')
    for d, node, i, j, u, v, count in sorted(gaps, reverse=True):
        print(f'  {node} {i}→{j}，{u}→{v}，端点投影相距 {d:.1f} m，{count} 次')
    return gaps


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--csv', type=Path)
    parser.add_argument('--strict', action='store_true', help='Fail on unconnected joins or offsets beyond 350 m')
    args = parser.parse_args()
    edges, ways, points = read_inputs()
    report = [check_edge(i, e, ways, points) for i, e in enumerate(edges)]
    if args.csv:
        with args.csv.open('w', encoding='utf-8-sig', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['段号','起点','终点','通过方向起点','OSM路径数','图上点数','采样数','长度米',
                             '图上最长步米','来源整条way最长步米','最大折角度','距来源最大米',
                             '两端各350米外最大偏离米','偏移超0.1米的最深采样位置米'])
            writer.writerows(report)
    outside = sorted((r[-2], r[0]) for r in report if r[-2] > TOLERANCE)
    print(f'{len(edges)} 条边，{sum(r[5] for r in report)} 个顶点，{sum(r[6] for r in report)} 个样点')
    print(f'边内最大折角 {max(r[10] for r in report)}°，最长相邻点距离 {max(r[8] for r in report)} m')
    print(f'端点各 {MERGE} 米以外偏移超过 {TOLERANCE} 米的边 {len(outside)} 条')
    for d, i in outside[-8:][::-1]:
        print(f"  {i} {edges[i]['a']}→{edges[i]['b']}，最大 {d} m")
    gaps = check_joins(edges, ways, points)
    if args.strict and (gaps or outside):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
