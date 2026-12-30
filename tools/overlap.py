"""Include the part of a train's route inside the replay day when all its local calls lie outside."""
from datetime import datetime, timedelta
import json
from pathlib import Path

from build_paths import Network, pairs, path_for

SOURCE = Path(__file__).resolve().parents[1] / "sources"


def sleeper(train, rows, net, midnight):
    # D981 and D985 run the reverse of D986. Use that day's observed scheduled
    # interval ratio on the two sides of 武昌. No local passenger time is available.
    reference, = (t for t in rows if t["codes"][0] == "D986" and t["service_date"] == train["service_date"])

    def interval(t, a, b):
        stops = {s["station"]: s for s in t["stops"]}
        start = datetime.fromisoformat(stops[a]["depart"])
        end = datetime.fromisoformat(stops[b]["arrive"])
        return int((start-midnight).total_seconds()), int((end-start).total_seconds())

    west = interval(reference, "武昌", "万州北")[1]
    east = interval(reference, "南京南", "武昌")[1]
    start, span = interval(train, "万州北", "南京南")
    anchor = start + round(span * west / (west + east))
    nodes = "孝感东向 天河街 天河机场 盘龙城 金银潭 后湖 汉口 汉西 武昌 南湖东 武汉东 花山所 花山南 左岭 葛店南向".split()
    times = [0]
    for a, b in pairs(nodes):
        times.append(times[-1] + net.weights[a, b])
    base = anchor - times[nodes.index("武昌")]
    if not start < base < base + times[-1] < start + span:
        raise ValueError(("Sleeper timing", train["id"]))
    return [[[n, base+t, base+t] for n, t in zip(nodes, times)]]


def overlaps(base, midnight):
    records = json.loads((SOURCE/"overlap.json").read_text("utf8")).get(base["date"], [])
    if not records:
        return
    net = Network(json.loads((SOURCE/"corridors.json").read_text("utf8")))
    for row in records:
        origin = datetime.fromisoformat(row["service_date"] + "T00:00:00+08:00")
        def stamp(m):
            return (origin + timedelta(minutes=m)).isoformat(timespec="minutes")

        ss = row["times"]
        stops = [dict(station=n, arrive=stamp(a) if i else None,
                      depart=stamp(b) if i+1<len(ss) else None, in_scope=False)
                 for i,(n,a,b) in enumerate(ss)]
        corridor = row.get("corridor")
        tr = dict(id=row["service_date"]+"_"+row["tid"], codes=row["codes"],
                  service_date=row["service_date"], source="railgo" if corridor else "panorama",
                  pass_code=row["pass_code"], stops=stops)
        if corridor:
            tr["corridor"] = corridor
            routes = sleeper(tr, base["trains"], net, midnight)
        else:
            tr["adjacent"] = True
            routes = []
            for path in path_for(tr, net, midnight, base["station_counts"], adjacent_day=True):
                # Keep the nearest dated call as an anchor, dropping the unrelated
                # journey on the far side of that call (including other bypasses).
                lo = max((i for i, (_, a, b) in enumerate(path) if a < b < 0), default=0)
                hi = next((i for i, (_, a, b) in enumerate(path) if 86400 <= a < b), len(path)-1)
                if path[lo][1] < 86400 and path[hi][2] > 0:
                    routes.append(path[lo:hi+1])
        if tr["pass_code"] not in tr["codes"] or not any(p[0][1]<86400 and p[-1][2]>0 for p in routes):
            raise ValueError(("No running segment inside date", tr["id"]))
        yield tr, routes
