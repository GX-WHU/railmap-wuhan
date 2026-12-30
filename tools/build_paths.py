"""Compile planned Wuhan calls to contiguous, timed paths on a schematic graph.

This is a presentation model. Only explicit timetable calls have scheduled times.
The remaining node times, junctions, corridors and viewport edges are estimates.
"""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data" / "2027-01-01"
UTC8 = timezone(timedelta(hours=8))
ACCEL_ALLOWANCE = 60  # weight in seconds at a stop, never added to stop dwell


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def pairs(nodes):
    return zip(nodes, nodes[1:])


class Network:
    """Explicit chains keep trains out of physically implausible shortcuts."""

    def __init__(self, model):
        self.weights = {}
        self.local = {}
        self.outside = {}
        self.alternate = {}
        self.outer_alternate = {}
        self.profiles = {}
        self.external_weights = {}
        self.local_weights = {}
        for profile in model.get("distance_profiles", []):
            for gate in profile["gates"]:
                self.register(self.profiles, (profile["anchor"], gate), profile)
        for chain, times in model["edges"]:
            nodes = chain.split()
            if len(times) != len(nodes) - 1 or not all(t > 0 for t in times):
                raise ValueError(f"Invalid edge weights for {chain}")
            for (a, b), weight in zip(pairs(nodes), times):
                if (a, b) in self.weights:
                    raise ValueError(f"Duplicate edge {a} ↔ {b}")
                self.weights[a, b] = self.weights[b, a] = weight
        # Direction matters at Tianxingzhou. The two north-bank approaches differ by ~3 km.
        for prefix, a, b, weight in model.get("local_weights", []):
            if (a, b) not in self.weights or weight <= 0 or a.endswith("向") or b.endswith("向"):
                raise ValueError(f"Invalid local timing override: {prefix} {a} {b}")
            self.register(self.local_weights, (prefix,a,b), weight)
        for prefix, a, b, weight in model.get("external_weights", []):
            if (a, b) not in self.weights or weight <= 0 or not b.endswith("向"):
                raise ValueError(f"Invalid external timing override: {prefix} {a} {b}")
            self.external_weights[prefix, a, b] = self.external_weights[prefix, b, a] = weight
        for chain in model["local"]:
            nodes = self.validate_chain(chain)
            for i, a in enumerate(nodes):
                for j in range(i + 1, len(nodes)):
                    self.register(self.local, (a, nodes[j]), nodes[i:j+1])
                    self.register(self.local, (nodes[j], a), nodes[i:j+1][::-1])
        for codes, chain in model["overrides"]:
            nodes = self.validate_chain(chain)
            for code in codes.split():
                self.register(self.alternate, (code, nodes[0], nodes[-1]), nodes)
                self.register(self.alternate, (code, nodes[-1], nodes[0]), nodes[::-1])
        for chain, stops in model["outside"]:
            nodes = self.validate_chain(chain)
            for stop in stops.split():
                self.register(self.outside, (nodes[0], stop), nodes)
        for codes, chain, stops in model["outside_overrides"]:
            nodes = self.validate_chain(chain)
            for stop in stops.split():
                for code in codes.split():
                    self.register(self.outer_alternate, (code, nodes[0], stop), nodes)

    def validate_chain(self, chain):
        nodes = chain.split()
        if len(nodes) < 2 or len(set(nodes)) != len(nodes):
            raise ValueError(f"Malformed path {chain}")
        for edge in pairs(nodes):
            if edge not in self.weights:
                raise ValueError(f"Unmapped edge {edge}")
        return nodes

    @staticmethod
    def register(table, key, nodes):
        if table.setdefault(key, nodes) != nodes:
            raise ValueError(f"Conflicting routes for {key}")

    def chain(self, codes, start, end, external=False):
        choices = self.outer_alternate if external else self.alternate
        for code in codes:
            if (code, start, end) in choices:
                return choices[code, start, end]
        table = self.outside if external else self.local
        if (start, end) not in table:
            raise ValueError(f"Unknown corridor {start} → {end} for {codes}")
        return table[start, end]

    def external_path(self, chain, local, other, incoming, prefix=None):
        """Interpolate from the nearest scheduled stop on each side of the gate."""
        t0, t1 = (other[2], local[1]) if incoming else (local[2], other[1])
        profile = self.profiles.get((chain[0], chain[-1]))
        if not profile or other[0] not in profile["km"]:
            return self.interpolate(chain[::-1] if incoming else chain, t0, t1,
                                    incoming=incoming, outgoing=not incoming, prefix=prefix)
        km = profile["km"]
        origin = km[local[0]]
        distance = km[other[0]] - origin
        allowance = profile["endpoint_seconds"]
        cruise = t1 - t0 - 2 * allowance
        if cruise <= 0 or distance == 0:
            raise ValueError(f"Invalid distance profile on {chain}")
        result = []
        for name in chain[1:]:
            fraction = (km[name] - origin) / distance
            if not 0 < fraction < 1:
                raise ValueError(f"Gate not between scheduled stations on {chain}")
            offset = round(allowance + cruise * fraction)
            time = t1 - offset if incoming else t0 + offset
            result.append([name, time, time])
        return result[::-1] if incoming else result

    def interpolate(self, names, t0, t1, incoming=False, outgoing=False, prefix=None):
        # A known departure and arrival are fixed. Off-screen portions are trimmed.
        overrides = self.external_weights if incoming or outgoing else self.local_weights
        weights = [overrides.get((prefix,a,b), self.weights[a,b]) for a,b in pairs(names)]
        if not incoming:
            weights[0] += ACCEL_ALLOWANCE
        if not outgoing:
            weights[-1] += ACCEL_ALLOWANCE
        total = sum(weights)
        if incoming or outgoing:
            # Leave some time between the outside call and the edge of the map.
            limit = min(total, int((t1 - t0) * .95))
            if incoming:
                t0 = t1 - limit
            else:
                t1 = t0 + limit
        if t1 - t0 < len(weights):
            raise ValueError(f"No running time on {names}")
        elapsed = 0
        result = [[names[0], t0, t0]]
        for name, weight in zip(names[1:], weights):
            elapsed += weight
            time = t0 + round((t1 - t0) * elapsed / total)
            if time <= result[-1][2]:
                raise ValueError(f"Non-increasing position time on {names}")
            result.append([name, time, time])
        if incoming:
            return result[:-1]
        if outgoing:
            return result[1:]
        return result


def path_for(train, network, midnight, local_stations, *, adjacent_day=False):
    def seconds(value):
        stamp = datetime.fromisoformat(value)
        return int((stamp - midnight).total_seconds())

    stops, codes = train["stops"], train["codes"]
    prefix = codes[0][0]
    if midnight.date().isoformat() < "2026-11-25":
        prefix = {"K":"V", "T":"N"}.get(prefix, prefix)
    calls = []
    for stop in stops:
        station = stop["station"]
        arrival = seconds(stop["arrive"] or stop["depart"])
        departure = seconds(stop["depart"] or stop["arrive"])
        if arrival > departure or (calls and arrival <= calls[-1][2]):
            raise ValueError(f"Bad chronology at {station}")
        expected = station in local_stations and arrival < 86400 and departure >= 0
        if expected != stop["in_scope"]:
            raise ValueError(f"Incorrect in_scope for {station}")
        calls.append([station, arrival, departure])

    # Construct one run per contiguous group of local stations. A train which
    # exits and returns must disappear between the two viewport crossings.
    runs = []
    i = 0
    while i < len(calls):
        if calls[i][0] not in local_stations:
            i += 1
            continue
        first = i
        while i + 1 < len(calls) and calls[i+1][0] in local_stations:
            i += 1
        last = i
        i += 1
        if not adjacent_day and not any(s["in_scope"] for s in stops[first:last+1]):
            continue
        route = []
        if first > 0:
            before, start = calls[first-1], calls[first]
            chain = network.chain(codes, start[0], before[0], external=True)
            route.extend(network.external_path(chain, start, before, incoming=True, prefix=prefix))
        route.append(calls[first])
        for a, b in pairs(calls[first:last+1]):
            chain = network.chain(codes, a[0], b[0])
            route.extend(network.interpolate(chain, a[2], b[1], prefix=prefix)[1:-1])
            route.append(b)
        if last + 1 < len(calls):
            end, after = calls[last], calls[last+1]
            chain = network.chain(codes, end[0], after[0], external=True)
            route.extend(network.external_path(chain, end, after, incoming=False, prefix=prefix))
        if len(route) < 2:
            raise ValueError("Cannot infer a path from a single isolated point")
        if runs and runs[-1][-1][2] >= route[0][1]:
            raise ValueError("Overlapping runs")
        runs.append(route)
    if not runs:
        raise ValueError("No in-scope run")
    return runs


def through_nodes(train, path):
    """Which stations in this run are crossed without calling, including outside the clock window?"""
    calls = {(s[0], t) for s in train["stops"] for t in s[1:3] if t is not None}
    return {n for n, a, b in path[1:-1] if a == b and (n, a) not in calls}


def compile_paths(schedule, model):
    if schedule.get("timezone") != "Asia/Shanghai":
        raise ValueError("Expected Asia/Shanghai timetable")
    midnight = datetime.fromisoformat(schedule["date"]).replace(tzinfo=UTC8)
    network = Network(model)
    output = {}
    for train in schedule["trains"]:
        uid = train["id"]
        if uid in output:
            raise ValueError(f"Duplicate schedule ID: {uid}")
        try:
            output[uid] = path_for(train, network, midnight, schedule["station_counts"])
        except (KeyError, ValueError) as exc:
            raise ValueError(f"{uid}: {exc}") from exc
    validate(schedule, output, network, midnight)
    return output


def validate(schedule, output, network, midnight):
    """Independently reconcile calls, edges and chronology after compilation."""
    counts = Counter()
    for train in schedule["trains"]:
        uid = train["id"]
        expected = []
        for stop in train["stops"]:
            if not stop["in_scope"]:
                continue
            name = stop["station"]
            counts[name] += 1
            times = [datetime.fromisoformat(stop[key]) - midnight
                     for key in ("arrive", "depart") if stop[key]]
            expected.append([name, int(times[0].total_seconds()), int(times[-1].total_seconds())])
        position = 0
        for run in output[uid]:
            for a, b in pairs(run):
                if (a[0], b[0]) not in network.weights or a[2] >= b[1]:
                    raise ValueError(f"Path break: {uid} {a} → {b}")
            for call in run:
                if position < len(expected) and expected[position] == call:
                    position += 1
                elif call[1] != call[2] and call[1] < 86400 and call[2] >= 0:
                    raise ValueError(f"Unexpected dwell: {uid} {call}")
        if len(expected) != position:
            raise ValueError(f"Missing scheduled call: {uid} {expected[position]}")
    if counts != Counter({k: v for k, v in schedule["station_counts"].items() if v}):
        raise ValueError("Timetable station counts do not match")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timetable", type=Path, default=BASE / "timetable.json")
    parser.add_argument("--corridors", type=Path, default=ROOT / "sources" / "corridors.json")
    parser.add_argument("--out", type=Path, help="Default: paths.json next to timetable")
    parser.add_argument("--check", action="store_true", help="Validate existing output without writing")
    args = parser.parse_args()
    out = args.out or args.timetable.with_name("paths.json")
    schedule = read(args.timetable)
    output = compile_paths(schedule, read(args.corridors))
    if args.check:
        if read(out) != output:
            raise ValueError(f"Stale output: {out}")
    else:
        out.parent.mkdir(parents=True, exist_ok=True)
        contents = json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n"
        out.write_bytes(contents.encode("utf-8"))
    print(f"{len(output)} trains, {sum(len(v) for v in output.values())} runs, "
          f"{sum(n or 0 for n in schedule['station_counts'].values())} scheduled calls verified.")


if __name__ == "__main__":
    main()
