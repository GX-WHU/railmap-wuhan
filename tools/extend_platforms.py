"""Reconcile the January calls with a pinned, local copy of the previous week's schedule."""
import argparse
from collections import Counter, defaultdict
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import re

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

import fetch_platforms as base

SRC = base.ROOT / "sources"
HISTORY = SRC / "platform-previous.json"
OUTPUT = SRC / "platform-supplement.json"
FRIDAY = "2026-12-25"


def read(name):
    return json.loads((SRC / name).read_bytes())


def snapshot(folder):
    pins = read("snapshots-20261226.json")

    def pinned(file, key):
        raw = (folder / file).read_bytes()
        if sha256(raw).hexdigest() != pins[key]["sha256"]:
            raise ValueError("Unexpected file version: " + key)
        return json.loads(raw)

    old = pinned("wh-stop-comparison.json", "app.json")["previous"]
    panorama = pinned("wh-platform-linkboyxtrains.json", "linkboyxtrains.json")
    aliases = {uid: codes.split("/") for uid, _, codes, _, days, _ in panorama["rows"]
               if codes and set(days).intersection([0, 1])}
    sources = {k: pins[k] for k in ("app.json", "linkboyxtrains.json")}
    daily = {}
    for d in range(21, 28):
        day = "2026-12-" + str(d)
        raw = (folder / ("wh-snapshot-" + day + ".json")).read_bytes()
        daily[day] = set(json.loads(raw))
        sources[day] = dict(url=base.SPEC["url"].replace("app.json", "history/daily/" + day + ".json"),
                            sha256=sha256(raw).hexdigest())
    trains = {}
    for tr in old["trains"]:
        if not any(s[0] in base.TELECODE.values() for s in tr["s"]):
            continue
        uid = tr["n"]
        stops = [["".join(old["stations"][st][0].split()), a if i else None,
                  b if i < len(tr["s"]) - 1 else None] for i, (st, a, b) in enumerate(tr["s"])]
        codes = [tr["c"]] + tr.get("a", [])
        trains[uid] = dict(codes=codes, aliases=[c for c in aliases.get(uid, []) if c not in codes],
                           stops=stops, days=[day for day, ids in daily.items() if uid in ids])
    return dict(sources=sources, trains=trains)


def normalize(stops, scale):
    return [(s[0], *(None if t is None else t // scale % 1440 for t in s[1:3])) for s in stops]


def difference(x, y):
    def minutes(a, b):
        if a is None or b is None:
            return 0 if a == b else 1440
        return abs((a - b + 720) % 1440 - 720)
    return max(minutes(x[1], y[1]), minutes(x[2], y[2]))


def aligned(a, b):
    """Best ordered station overlap and number of those stops within five minutes."""
    prev = [(0, 0)] * (len(b) + 1)
    for x in a:
        row = [(0, 0)]
        for j, y in enumerate(b):
            pair = prev[j]
            if x[0] == y[0]:
                pair = (pair[0] + 1, pair[1] + (difference(x, y) <= 5))
            row.append(max(row[-1], prev[j + 1], pair))
        prev = row
    return prev[-1]


def compare(now, k, old, i, same_code, same_digits=False):
    gap = difference(now[k], old[i])
    if gap > 20:
        return
    ends = (now[0][0] == old[0][0]) + (now[-1][0] == old[-1][0])
    if not ends:
        return
    near = (not k or now[k-1][0] == old[i-1][0]) and (
        k == len(now)-1 or now[k+1][0] == old[i+1][0])
    # Anchor the alignment at this visit, including trains returning to their origin.
    a, b = aligned(now[:k], old[:i]), aligned(now[k+1:], old[i+1:])
    shared, close = a[0] + 1 + b[0], a[1] + (gap <= 5) + b[1]
    size = max(len(now), len(old))
    whole = shared == size
    strict = ends == 2 and near and gap == 0
    if strict:
        tier = 0
    elif whole and gap <= 10 and close >= size * .5:
        tier = 1
    elif ends == 2 and shared >= size * .7 and gap <= 10 and (
            close >= size * .5 or (near and close >= 3)):
        tier = 2
    elif ends == 1 and gap <= 5 and shared >= size * .7 and close >= max(3, size * .5) and (near or same_code):
        tier = 3
    elif whole and (same_code or close >= size * .75):
        tier = 4
    elif whole and same_digits and size >= 4:
        shifts = [(t-u+720) % 1440 - 720 for x,y in zip(now, old)
                  for t,u in zip(x[1:], y[1:]) if t is not None and u is not None]
        if max(shifts) - min(shifts) > 7 or max(map(abs, shifts)) > 20:
            return
        tier = 5
    else:
        return
    return dict(tier=tier, shared=shared, size=size, close=close, gap=gap, near=near, ends=ends)


def station_dates(tr, i, kind):
    stop = tr["stops"][i]
    minute = stop[1 if kind == "arrival" else 2]
    if minute is None:
        return []
    return [str(date.fromisoformat(day) + timedelta(days=minute // 1440)) for day in tr["days"]]


def old_index(history):
    result = defaultdict(list)
    for oid, tr in history.items():
        old = normalize(tr["stops"], 1)
        for i, (name, a, b) in enumerate(old):
            if name in base.TELECODE:
                result[name, a is None, b is None].append((oid, i, old))
    return result


def match(pair, now, history, index):
    (code, _, kind), _, k, name, exact = pair
    options = []
    for oid, i, old in index[name, k == 0, k == len(now)-1]:
        if exact and oid != exact[1]:
            continue
        orig = history[oid]
        days = station_dates(orig, i, kind)
        same_code = code in orig["codes"] + orig["aliases"]
        same_digits = any(code[1:] == c[1:] for c in orig["codes"])
        fit = compare(now, k, old, i, same_code, same_digits)
        if not fit or (exact and fit["tier"]):
            continue
        if not days and not (same_code and fit["near"] and fit["ends"] == 2 and
                             fit["close"] >= fit["size"] * .75):
            continue
        rank = (not days, fit["tier"], fit["gap"], -fit["close"], -fit["shared"] / fit["size"],
                FRIDAY not in days, base.HISTORY_DAY not in days, not same_code)
        options.append((rank, oid, i, fit))
    options.sort()
    if not options:
        return None, "无相符的旧图行程"
    if len(options) > 1 and options[0][0] == options[1][0]:
        return None, "旧图行程不唯一"
    return options[0][1:], ""


def stamp(t):
    return "—" if t is None else f"{t // 60 % 24:02}:{t % 60:02}"


def board_index():
    boards = defaultdict(dict)
    for filename in ("platform-reference-boards.json", "alt-platforms.json"):
        for name, board in read(filename).items():
            for codes, first, last, arr, dep, platform in board["rows"]:
                if not re.fullmatch(r"[1-9]\d?", platform):
                    continue
                for code in codes.split("/"):
                    boards[name, code, first, last, arr, dep][platform] = board["url"]
    return boards


def board_evidence(boards, old, i, codes):
    name, a, b = old[i]
    hits = {}
    for c in codes:
        key = (name, c, old[0][0], old[-1][0], "始发" if a is None else stamp(a),
               "终到" if b is None else stamp(b))
        hits.update(boards.get(key, {}))
    return hits


def observations(pair, orig, i, codes, values, target):
    (code, tele, kind), *_ = pair
    ordered = sorted(codes, key=lambda c: c != code)
    kinds = [kind]
    if kind == "departure" and orig["stops"][i][1] is not None:
        kinds.append("arrival")
    for side in kinds:
        days = station_dates(orig, i, side)
        for day in (target, base.HISTORY_DAY, FRIDAY, "2026-12-27"):
            if day != target and day not in days:
                continue
            for old_code in ordered:
                if day == target and (old_code != code or kind != side):
                    continue
                url = base.make_url((old_code, tele, side), day)
                value = str(values.get(url, "")).strip()
                if re.fullmatch(r"[1-9]\d?", value):
                    yield dict(source=url, platform=value, queryDate=day, previousCode=old_code)


def describe(fit, old, i, code):
    if not fit["tier"]:
        return f"旧图 {code}，首末站、相邻停站和本站时刻相符"
    a, b = old[i][1:]
    times = " / ".join(stamp(t) for t in (a, b) if t is not None)
    parts = [f"旧图 {code}（{old[0][0]}至{old[-1][0]}）本站 {times}",
             f"按顺序匹配 {fit['shared']}/{fit['size']} 站"]
    if fit["ends"] != 2:
        parts.append("一端起讫站有变")
    if not fit["near"]:
        parts.append("相邻停站有变")
    if fit["gap"]:
        parts.append(f"本站时刻相差最多 {fit['gap']} 分钟")
    return "，".join(parts)


def fingerprint(tr, k, day):
    stops = tr["stops"]
    name, a, b = stops[k][:3]
    return dict(id=tr["id"], station=name, k=k, date=day, train="/".join(tr["codes"]),
                a=a, b=b, start=stops[0][0], end=stops[-1][0],
                before=stops[k-1][0] if k else None,
                after=stops[k+1][0] if k+1 < len(stops) else None)


def overlaps(a, b):
    def window(row):
        start = row["a"] if row["a"] is not None else row["b"]
        return start, max(start + 1, row["b"] or start)
    i, j = window(a)
    k, l = window(b)
    return a["station"] == b["station"] and a["platform"] == b["platform"] and i <= l and k <= j


def recheck_wuchang(records, values, latest, day):
    for row in records:
        code = row["previousCode"]
        if row["station"] != "武昌" or code not in ("D105", "V237"):
            continue
        urls = [base.make_url((code, "WCN", side), d)
                for d in ["2026-12-" + str(x) for x in range(25,32)] + [day]
                for side in ("arrival", "departure")]
        numbers = {values.get(u) for u in urls}
        if len(numbers) != 1 or not all(u in latest for u in urls[-2:]) or not all(numbers):
            continue
        number = numbers.pop()
        if number != row["platform"]:
            row["reason"] += f"。首次查询为 {row['platform']} 台，复查到达、出发均为 {number} 台"
            row["platform"] = number
        else:
            row["reason"] += f"。复查到达、出发均为 {number} 台"
        row["reason"] += "，与 12 月 25–31 日各日期参数的返回值一致"
        row["rechecked"] = latest[row["source"]]["queriedAt"]
    # These two dwell intervals overlap. Use the arrival/exit pair at the actual code change.
    for row in records:
        if row["station"] != "武昌" or row["previousCode"] not in ("D45", "V1655"):
            continue
        dep = row["previousCode"]
        arr = "V1658" if dep == "V1655" else dep
        urls = [base.make_url((code, "WCN", side), d) for d in (FRIDAY, base.HISTORY_DAY)
                for code, side in [(arr, "arrival"), (dep, "departure")]]
        numbers = {values.get(u) for u in urls}
        if len(numbers) != 1 or not all(numbers) or not all(u in latest for u in urls):
            continue
        number = numbers.pop()
        row["reason"] += (f"。首次为 {row['platform']} 台。复查 12 月 25、26 日的 {arr} 到达和"
                          f" {dep} 出发均为 {number} 台，仅作历史参考")
        row.update(platform=number, source=urls[-1], queryDate=base.HISTORY_DAY,
                   rechecked=latest[urls[-1]]["queriedAt"])


def filter_overlaps(fixed, proposed, rejected):
    kept = {}
    lanes = defaultdict(list)
    for row in fixed.values():
        lanes[row["station"], row["platform"]].append(row)
    for tier in sorted({r["match"]["tier"] for r in proposed.values()}):
        group = {key: r for key, r in proposed.items() if r["match"]["tier"] == tier}
        for key, row in group.items():
            lane = lanes[row["station"], row["platform"]]
            other = next((x for x in lane if overlaps(row, x)), None)
            if not other:
                other = next((x for x in group.values() if row is not x and overlaps(row, x)), None)
            if other:
                rejected[key] = f"旧图 {row['previousCode']} 的 {row['platform']} 台与 {other['train']} 无进出站间隔"
            else:
                kept[key] = row
        for key in group.keys() & kept.keys():
            row = kept[key]
            lanes[row["station"], row["platform"]].append(row)
    return kept

def reconcile(data, history):
    day = data["date"]
    if day != "2027-01-01":
        raise ValueError("The previous schedule is pinned to the January 1 edition.")
    trains = {tr["id"]: tr for tr in data["trains"]}
    archive = read("platform-railgo.json")
    latest = {row["source"]: row for row in read("platform-recheck.json")}
    extra = read("platform-extra-queries.json")
    values = dict(archive["responses"])
    values.update({url: row["platform"] for url, row in extra.items()})
    values.update({url: row["platform"] for url, row in latest.items()})
    evening = {r["source"]:r for r in read("platform-evening.json")}
    history_checks = read("history-extras.json")
    records = read("platform-records.json")
    recheck_wuchang(records, values, latest, day)
    fixed = {(r["id"], r["k"]): r for r in records}
    conflicts = defaultdict(list)
    for row in read("platform-conflicts.json"):
        conflicts[row["id"], row["k"]].append(row)
    boards = board_index()
    index = old_index(history)
    lookup = {tuple(k): v for k, v in archive["previous"]}
    pairs = base.pair_tasks(data, lookup)
    proposed, rejected, corroborated, holds = {}, {}, [], []
    owners = defaultdict(set)
    for r in records:
        owners[r["previousId"], r["station"], r["a"] is None, r["b"] is None].add(r["id"])
    for pair in pairs:
        (code, _, kind), uid, k, name, exact = pair
        key, tr = (uid, k), trains[uid]
        now = normalize(tr["stops"], 60)
        pick, why = match(pair, now, history, index)
        if not pick:
            if key not in fixed:
                rejected[key] = why
            continue
        oid, i, fit = pick
        orig = history[oid]
        old = normalize(orig["stops"], 1)
        codes = orig["codes"] + orig["aliases"]
        # Some previous rows contain just one half of the compound number.
        if code not in codes and uid.split("_")[-1][:-2] == oid[:-2] and not fit["tier"] and (
                set(codes) & set(tr["codes"])) and fit["shared"] == fit["size"]:
            codes = codes + [code]
        board = board_evidence(boards, old, i, codes)
        if key in fixed:
            row = fixed[key]
            if row["previousId"] == oid and row["platform"] in board:
                corroborated.append(dict(id=uid, k=k, source=board[row["platform"]], platform=row["platform"]))
            elif board:
                raise ValueError(("Check board disagreement", row["train"], name, board, row["platform"]))
            continue
        obs = list(observations(pair, orig, i, codes, values, day))
        if not obs and board:
            obs = [dict(platform=p, source=u, previousCode=codes[0]) for p, u in board.items()]
        if not obs:
            rejected[key] = "匹配的旧图行程未取得站台号"
            continue
        numbers = {x["platform"] for x in obs} | set(board)
        if len(numbers) > 1:
            reason = "多个历史站台号不一致（" + "、".join(sorted(numbers)) + "）"
            alternatives = {r["platform"]: r["source"] for r in obs}
            alternatives.update(board)
            for number, url in alternatives.items():
                holds.append(dict(**fingerprint(tr, k, day), source=url, platform=number, blocked=reason,
                                  previousId=oid, previousCode=obs[0]["previousCode"],
                                  reason=describe(fit, old, i, obs[0]["previousCode"])))
            continue
        source = obs[0]
        reason = describe(fit, old, i, source["previousCode"])
        if source["previousCode"] not in orig["codes"]:
            reason += "，已核对复合车次"
        if not orig["days"]:
            reason += "，未核到旧图逐日开行记录，仅取元旦参数的本站同号查询"
        if key in conflicts:
            # The old service with the reused number is a different, through train.
            clash = next((r for r in conflicts[key] if not r["previousCode"]), None)
            different = [r for r in records if r["station"] == name and r["previousCode"] == code
                         and r["previousId"] != oid and r["a"] is not None and r["b"] is not None]
            if (not clash or fit["tier"] or fit["shared"] != fit["size"] or fit["close"] != fit["size"]
                    or len(different) != 1 or different[0]["platform"] != clash["platform"]
                    or not any(r["source"] == source["source"] for r in conflicts[key])):
                rejected[key] = "新旧车号查询冲突"
                continue
            reason += f"。旧图同号车在本站经停，时刻对应新图 {different[0]['train']}，未采用同号查询的 {clash['platform']} 台"
        row = dict(**fingerprint(tr, k, day), **source, previousId=oid, quality="reference",
                   reason=reason, similar=bool(fit["tier"] or not orig["days"]), match=fit)
        if row["source"] in latest:
            row["rechecked"] = latest[row["source"]]["queriedAt"]
            before = archive["responses"].get(row["source"])
            if before and before != row["platform"]:
                row["reason"] += f"。初查为 {before} 台，复查为 {row['platform']} 台"
        # Cross-check the late departures against paired responses. Some
        # dates still disagree, so these stay in the lower confidence group.
        if name=="武昌" and code in ("Z230", "V770") and source["source"] in evening:
            check = evening[source["source"]]
            urls = [base.make_url((code,"WCN",side),FRIDAY) for side in ("arrival","departure")]
            if not check["platform"] or not all(history_checks.get(url)==check["platform"] for url in urls):
                raise ValueError(("Review evening departure",uid))
            arrival = evening[base.make_url((code,"WCN","arrival"),day)]["platform"]
            row["reason"] += (f"。初查 {row['platform']} 台，复查到达为 {arrival} 台、出发为"
                              f" {check['platform']} 台，取与 12 月 25 日到发一致的出发记录作参考")
            row.update(platform=check["platform"],rechecked=check["queriedAt"],similar=True)
        owner = (oid, name, row["a"] is None, row["b"] is None)
        # One overnight dwell can have a departure today and another train's arrival tonight.
        owners[owner].add(uid)
        proposed[key] = row
        if board and source["source"] not in board.values():
            corroborated.append(dict(id=uid, k=k, source=board[row["platform"]], platform=row["platform"]))
    for key, row in list(proposed.items()):
        used = owners[row["previousId"], row["station"], row["a"] is None, row["b"] is None]
        if len({uid.split("_")[-1] for uid in used}) > 1:
            rejected[key] = "同一旧图站次对应多趟新车"
            del proposed[key]
    kept = filter_overlaps(fixed, proposed, rejected)
    for key, row in proposed.items():
        if key not in kept:
            holds.append(dict(**row, blocked=rejected.pop(key)))
    blocked = {(r["id"], r["k"]) for r in holds}
    for tr in data["trains"]:
        if tr.get("pass"):
            continue
        for k, s in enumerate(tr["stops"]):
            key = tr["id"], k
            if s[3] and key not in blocked and key not in fixed and key not in kept and key not in rejected:
                rejected[key] = "本站复合车次号待核"
    evidence = [r for r in corroborated if (r["id"], r["k"]) in fixed or (r["id"], r["k"]) in kept]
    updates = [r for r in records if "rechecked" in r]
    resolved = [list(k) for k in conflicts if k in kept]
    return dict(date=day, additions=list(kept.values()), updates=updates, resolved=resolved,
                boards=evidence, holds=holds, skipped=[[uid, k, r] for (uid, k), r in rejected.items()])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot-dir", type=Path, help="extract previous train stops and daily train IDs")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.snapshot_dir:
        snap = snapshot(args.snapshot_dir)
        if args.check:
            if read(HISTORY) != snap:
                raise ValueError("Stale timetable extract")
        else:
            HISTORY.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")) + "\n", "utf8")
    raw = (base.ROOT / "web/data.js").read_text("utf8")
    data = json.loads(raw.strip().removeprefix("window.RAIL=").removesuffix(";"))
    result = reconcile(data, read(HISTORY)["trains"])
    inputs = ["web/data.js"] + ["sources/" + name + ".json" for name in (
        "platform-railgo", "platform-records", "platform-conflicts", "platform-previous",
        "platform-reference-boards", "alt-platforms", "platform-extra-queries", "platform-recheck",
        "platform-evening", "history-extras")]
    result["inputs"] = {p: sha256((base.ROOT / p).read_bytes()).hexdigest() for p in inputs}
    if args.check:
        if read(OUTPUT) != result:
            raise ValueError("Stale platform supplement")
    else:
        base.save(OUTPUT, result)
    print("Added", Counter((r["station"], r["similar"]) for r in result["additions"]))
    print("Rechecked", len(result["updates"]), "resolved", len(result["resolved"]),
          "corroborated", len(result["boards"]))
    print("Unmatched", Counter(r[-1] for r in result["skipped"]))


if __name__ == "__main__":
    main()
