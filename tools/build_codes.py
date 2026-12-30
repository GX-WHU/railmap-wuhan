"""Join cached departure-number evidence to a Wuhan timetable, entirely offline."""

import argparse
from collections import defaultdict
from datetime import datetime, timedelta
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def collect(table, source, checks):
    """Return only uniquely supported, one-based departure numbers for multi-code runs."""
    if table["date"] != source["date"] or table["timezone"] != "Asia/Shanghai":
        raise ValueError("Timetable date/timezone and source date must match.")

    multi = {t["id"]: t for t in table["trains"] if len(t["codes"]) > 1}
    found = defaultdict(set)
    by_code = defaultdict(list)
    for trip in multi.values():
        for code in trip["codes"]:
            by_code[code].append(trip)

    # In contrast to arrival evidence, both of these fields record the boarding number.
    for uid, trip in multi.items():
        if trip["source"] == "railgo":
            for index, stop in enumerate(trip["stops"][:-1], 1):
                code = stop.get("checks", {}).get("depart", {}).get("code")
                if code in trip["codes"]:
                    found[uid, index].add(code)
        compass = source["compass_bc"].get(uid, [])
        railgo = source["railgo"].get(uid, {}).get("rows", [])
        for index, code, station, time in compass + railgo:
            if 1 <= index < len(trip["stops"]) and code in trip["codes"]:
                stop = trip["stops"][index-1]
                if (stop["station"], stop["depart"]) == (station, time):
                    found[uid, index].add(code)

    # A dated OD fare result supplies only the number at the query origin.
    zero = datetime.fromisoformat(table["date"] + "T00:00:00+08:00")

    def stamp(minutes):
        return (zero + timedelta(minutes=minutes)).isoformat(timespec="minutes")

    for page in checks["qunar"] + source["qunar"]:
        for code, origin, departure, destination, arrival in page["pairs"]:
            de, ar = stamp(departure), stamp(arrival)
            if not page["page"].rstrip("/").endswith("/" + de[:10]):
                continue
            candidates = [
                (trip["id"], n)
                for trip in by_code.get(code, ())
                for n, stop in enumerate(trip["stops"], 1)
                if stop["station"] == origin and stop["depart"] == de
                and any(s["station"] == destination and s["arrive"] == ar
                        for s in trip["stops"][n:])
            ]
            if len(candidates) == 1:
                found[candidates[0]].add(code)

    result = {}
    for (uid, n), labels in sorted(found.items()):
        if len(labels) == 1:
            result.setdefault(uid, {})[str(n)] = next(iter(labels))
        else:
            print("Conflicting boarding codes omitted", uid, n, sorted(labels))
    return result


def validate(table, result):
    arrivals, departures, changes = 0, 0, 0
    missing = []
    for t in table["trains"]:
        if len(t["codes"]) == 1 or t["source"] == "newcity":
            continue
        known = result.get(t["id"], {})
        for n, s in enumerate(t["stops"], 1):
            if not s["in_scope"]:
                continue
            before, after = known.get(str(n-1)), known.get(str(n))
            if s["arrive"] and before:
                arrivals += 1
            if s["depart"] and after:
                departures += 1
            if before and after and before != after:
                changes += 1
            if (s["arrive"] and not before) or (s["depart"] and not after):
                missing.append((t["id"], s["station"]))
    print("Numbered trips", len(result), "departures", sum(map(len, result.values())))
    print("Local inbound", arrivals, "outbound", departures, "number changes", changes)
    if missing:
        print("Incomplete local records", len(missing), missing[:8])
    return missing


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=ROOT / "data" / "2027-01-01")
    parser.add_argument("--evidence", type=Path, default=ROOT / "sources" / "codes-20261226.json")
    parser.add_argument("--checks", type=Path, default=ROOT / "sources" / "checks-20261226.json")
    parser.add_argument("--strict", action="store_true", help="Require full local coverage except for New City Express.")
    args = parser.parse_args()
    table = read(args.folder / "timetable.json")
    result = collect(table, read(args.evidence), read(args.checks))
    if validate(table, result) and args.strict:
        raise SystemExit("Missing departure evidence.")
    (args.folder / "codes.json").write_bytes(
        (json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))
