"""Rebuild historical offline replays from the date-specific call tables and source archives."""
from argparse import ArgumentParser
from collections import Counter
from datetime import date, datetime
from hashlib import sha256
from urllib.parse import parse_qs, urlsplit

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from work_files import atomic_write
from build_paths import compile_paths
from extend_platforms import (SRC, HISTORY, board_index, board_evidence, compare,
                              fingerprint, normalize, old_index, read, stamp)
from fetch_platforms import TELECODE, make_url
from history_schedule import archive as load_timetable_archive
from package_app import ROOT, bundle, compile_data, load
from rebuild import packed, check_geometry

DAYS = ("2026-11-22", "2026-12-25")


def write(path, payload, check):
    if path.is_file() and path.read_bytes() == payload:
        return
    if check:
        raise ValueError(f"Stale {path}")
    atomic_write(path, payload)


def origin_numbers(table):
    """Confirm only the first leg. December GTFS lists codes in sorted order."""
    day = table["date"]
    spec = read("history-snapshots.json")[day]
    archive = load_timetable_archive(day, spec, None, False)

    def initial_rows(source):
        return {(offset, tid): (codes[0], stops[0][0], stops[0][2], stops[1][0], stops[-1][0])
                for offset, tid, codes, stops in archive[source]}

    first, gtfs, compass = map(initial_rows, ("panorama", "gtfs", "compass"))
    numbers = {}
    for tr in table["trains"]:
        stops = tr["stops"]
        if len(tr["codes"]) < 2 or not any(s["in_scope"] for s in stops[:2]):
            continue
        if tr["source"] == "newcity":
            continue
        tid = tr["id"].split("_", 1)[1]
        key = (date.fromisoformat(day) - date.fromisoformat(tr["service_date"])).days, tid
        t = datetime.fromisoformat(stops[0]["depart"])
        code = tr["codes"][0]
        expected = (code, stops[0]["station"], t.hour * 60 + t.minute,
                    stops[1]["station"], stops[-1]["station"])
        if (first.get(key) == expected and expected in (gtfs.get(key), compass.get(key))
                and tid[2:-2].lstrip("0") == code):
            numbers[tr["id"]] = {"1": code}
    return numbers


def boarding(table):
    """Keep the full combination unless the dated station and minute agree."""
    evidence = read("historical-codes.json")
    rings = read("history-extras.json")
    numbers, terminal = origin_numbers(table), []
    for tr in table["trains"]:
        if len(tr["codes"]) < 2:
            continue
        uid, stops = tr["id"], tr["stops"]
        if tr["codes"][0] in ("Y713", "Y718", "Y720"):
            query = tr["codes"][-1]
            url = ("https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum=" + query +
                   "&date=" + tr["service_date"].replace("-", ""))
            entry = dict(url=url, rows=rings[url])
        elif uid in evidence:
            entry = evidence[uid]
        else:
            continue
        params = parse_qs(urlsplit(entry["url"]).query)
        rows = entry["rows"]
        if (params["trainNum"][0] not in tr["codes"] or
                params["date"][0] != tr["service_date"].replace("-", "") or
                ["".join(r[0].split()) for r in rows] != [s["station"] for s in stops]):
            raise ValueError(("Stale code evidence", uid))
        for k, (s, (_, a, b, code)) in enumerate(zip(stops, rows), 1):
            if code not in tr["codes"]:
                continue
            if s["depart"] and b == s["depart"][11:16]:
                if numbers.setdefault(uid, {}).setdefault(str(k), code) != code:
                    raise ValueError(("Disputed boarding number", uid, k))
            if not s["depart"] and a == s["arrive"][11:16] and code != rows[-2][-1]:
                terminal.append(dict(id=uid, code=code, arrival=s["arrive"], station=s["station"],
                                     source=entry["url"]))
    through = read("through-" + table["date"] + ".json")
    return numbers, dict(date=table["date"], terminal_numbers=terminal, trains=through)


def archive():
    values = read("platform-railgo.json")["responses"]
    values.update({k: v["platform"] for k, v in read("platform-extra-queries.json").items()})
    for row in read("platform-recheck.json"):
        if row["platform"]:
            values[row["source"]] = row["platform"]
    values.update({k: v for k, v in read("history-extras.json").items() if "getExit?" in k})
    return values


def equivalent(tr, k, history, index):
    """Match an archived December visit. A different train with the same number is insufficient."""
    uid = tr["id"].split("_", 1)[1]
    now = normalize(tr["stops"], 60)
    name, a, b = now[k]
    choices = []
    for oid, i, old in index[name, a is None, b is None]:
        ref = history[oid]
        if uid != oid and not ref["days"]:
            continue
        same = bool(set(tr["codes"]) & set(ref["codes"]+ref["aliases"]))
        fit = compare(now, k, old, i, same)
        if not fit or fit["ends"] != 2 or not fit["near"]:
            continue
        if not same and not (fit["shared"] >= fit["size"] * .85 and fit["close"] >= fit["size"] * .7):
            continue
        if fit["gap"] > 10 or (not same and fit["gap"] > 5):
            continue
        rank = (uid != oid, not same, fit["tier"], fit["gap"], -fit["close"], -fit["shared"])
        choices.append((rank, oid, i, fit))
    choices.sort()
    if not choices or len(choices)>1 and choices[0][0]==choices[1][0]:
        return
    return choices[0][1:]


def scan(tr, k, day, history, index, values, boards, confirmed):
    name, a, b = tr["stops"][k][:3]
    departure = b is not None and 0 <= b < 86400
    side = "departure" if departure else "arrival"
    old_code = tr["stops"][k if departure else k-1][4]
    entry = equivalent(tr, k, history, index)
    # A matching station/date query is also useful if two old service
    # versions tie, e.g. the two Z230 entries with identical city stops.
    direct = not entry and any(
        values.get(make_url((c,TELECODE[name],side),day)) for c in tr["codes"])
    if not direct and not entry:
        return [], "缺少可对应的历史行程"
    if direct:
        oid = tr["id"].split("_", 1)[1]
        i, seq, codes, gap = k, normalize(tr["stops"], 60), tr["codes"], 0
        dates = [day]
    else:
        oid, i, fit = entry
        ref = history[oid]
        seq, codes = normalize(ref["stops"], 1), ref["codes"]+ref["aliases"]
        gap = fit["gap"]
        if set(codes) & set(tr["codes"]) and tr["id"].endswith(oid):
            codes = list(dict.fromkeys(codes + tr["codes"]))
        dates = list(dict.fromkeys([day,"2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"]))
    by_face = {}
    for date in dates:
        for c in sorted(codes, key=lambda n:n!=old_code):
            if date == day and c not in tr["codes"]:
                continue
            url = make_url((c, TELECODE[name], side), date)
            v = values.get(url)
            if not v or not str(v).isdigit():
                continue
            # Jan 1 lookups may use a reassigned number. Accept only if that
            # number also corresponds to this December trip in the pinned comparison.
            if date=="2027-01-01" and (oid, name, c, str(v)) not in confirmed:
                continue
            by_face.setdefault(str(v), (url,c,date))
        if by_face:
            break
    corroboration = board_evidence(boards, seq, i, codes)
    for face,url in corroboration.items():
        by_face.setdefault(face, (url,codes[0],None))
    if not by_face:
        return [], "该行程未查到站台号"
    out = []
    for face,(url,c,date) in by_face.items():
        similar = bool(gap or not set(tr["codes"]).intersection(codes))
        times = " / ".join(stamp(x) for x in seq[i][1:] if x is not None)
        reason = (f"按 {day} 与本站车次 {c} 查询，接口未注明执行日期" if direct else
                  f"对照 {c}，本站 {times}，首末站及相邻停站相符")
        if gap:
            reason += f"，本站时间最多相差 {gap} 分钟"
        if not set(tr["codes"]).intersection(codes):
            reason += "，车次号有变化"
        if date and date != day:
            reason += f"。查询日期参数为 {date}"
        out.append(dict(**fingerprint(tr,k,day),platform=face,source=url,previousId=oid,
                        previousCode=c,similar=similar,queryDate=date,reason=reason))
    return out, ""


def platforms(app):
    supplement = read("platform-supplement.json")
    base = read("platform-records.json") + supplement["additions"] + supplement["updates"]
    confirmed = {(r["previousId"],r["station"],r["previousCode"],r["platform"]) for r in base}
    history = read(HISTORY)["trains"]
    index, values, boards = old_index(history), archive(), board_index()
    rows, skipped = [], []
    for tr in app["trains"]:
        for k, stop in enumerate(tr["stops"]):
            if not stop[3]:
                continue
            matches, why = scan(tr,k,app["date"],history,index,values,boards,confirmed)
            rows.extend(matches)
            if why:
                skipped.append([tr["id"], k, why])
    return dict(date=app["date"], additions=rows, skipped=skipped, updates=[], resolved=[], holds=[], boards=[])


def build(day, check):
    folder = ROOT / "data" / day
    table = load(folder / "timetable.json")
    numbers, supplement = boarding(table)
    paths = compile_paths(table, load(SRC / "corridors.json"))
    for name, obj in [("codes",numbers), ("supplement",supplement), ("paths",paths)]:
        write(folder / (name+".json"), packed(obj), check)
    app = compile_data(folder, folder / "supplement.json", paths, numbers)
    check_geometry(app)
    js = f"web/data-{day}.js"
    write(ROOT / js, bundle(app), check)
    result = platforms(app)
    result["inputs"] = {js:sha256(bundle(app)).hexdigest()}
    write(SRC / f"platform-supplement-{day}.json", packed(result), check)
    print(day,len(app["trains"]),"journeys",len(numbers),"numbered",len(result["additions"]),"references",
          Counter(r[2] for r in result["skipped"]))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for day in DAYS:
        build(day,args.check)
