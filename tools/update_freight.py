"""Update local China-Europe freight schedule events. Requires Python 3.10+."""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen


REGION = "wuhan"
ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "web" / "freight-calendar.js"
SOURCE = "https://www.euairc.com/open-data/"
URL = "https://www.euairc.com/data/euairc-rail-schedule.json"
PREFIX = "window.FREIGHT_CALENDAR="
LIMIT = 8 * 1024 * 1024
FIELDS = {"route", "depart_date", "depart_time", "arrive_date", "arrive_time", "days", "stops"}
BEIJING = timezone(timedelta(hours=8))
# Use the city pair for matching, but require an identified terminal in this region.
TERMINALS = {
    "wuhan": {"武汉": {"吴家山", "武汉港", "香炉山"}},
    "fujian": {
        "福州": {"福州东", "杜坞", "江阴港"}, "厦门": {"杏林", "海沧", "前场", "东孚", "厦门高崎"},
        "泉州": {"黄塘", "泉州东", "晋江"}, "漳州": {"漳州北", "角美"},
        "莆田": {"莆田东", "湄洲湾"}, "宁德": {"宁德", "福鼎"},
        "南平": {"南平南", "武夷山", "来舟"}, "三明": {"三元区", "永安", "沙县"},
        "龙岩": {"龙岩", "龙岩东", "漳平"},
    },
}
CITIES = TERMINALS[REGION]
NAMES = set().union(*CITIES.values())
EVENT_KEYS = {"date", "time", "kind", "origin", "destination", "station", "action", "source", "note", "path", "type"}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def moment(day, time):
    stamp = f"{day} {time}"
    require(re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d", stamp), "日期或时刻格式有误")
    return datetime.strptime(stamp, "%Y-%m-%d %H:%M").replace(tzinfo=BEIJING)


def checked_stamp(stamp):
    instant = moment(*stamp.split(" "))
    require(instant <= datetime.now(BEIJING) + timedelta(hours=1), "来源时间晚于北京时间，请检查系统时钟")
    return instant


def name(value):
    require(isinstance(value, str) and re.fullmatch(r"[\u3400-\u9fff·A-Za-z0-9（）() -]{1,48}", value)
            and value.strip() == value, "站名或线路名有误")
    return value


def terminal(value, city):
    label = name(value).removesuffix("站")
    for station in CITIES[city]:
        if label in (station, city + station, city + station + "货场", station + "货场"):
            return "香炉山" if station == "武汉港" else station
    raise ValueError(f"{city}班列出现待核实的场站 {value}")


def event(row, origin, destination):
    out = origin in CITIES
    require(out != (destination in CITIES), "班列方向有误")
    day = row["depart_date"] if out else row["arrive_date"]
    time = row["depart_time"] if out else row["arrive_time"]
    stops = row["stops"]
    require(isinstance(stops, list) and 3 <= len(stops) <= 24, "班列节点缺失")
    prev = None
    ports = []
    for i, stop in enumerate(stops):
        require(isinstance(stop, list) and len(stop) == 4, "节点字段有误")
        role, site, d, t = stop
        name(site)
        stamp = moment(d, t)
        require(prev is None or prev < stamp, "节点顺序或时刻有误")
        prev = stamp
        if i == 0:
            require(role == "始发站" and [d, t] == [row["depart_date"], row["depart_time"]], "始发信息不符")
        elif i == len(stops) - 1:
            require(role == "终到站" and [d, t] == [row["arrive_date"], row["arrive_time"]], "终到信息不符")
        else:
            require(name(role).endswith("口岸") and site not in ports and site not in NAMES, "口岸节点有误")
            ports.append(site)

    local, remote = (stops[0], stops[-1]) if out else (stops[-1], stops[0])
    station = terminal(local[1], origin if out else destination)
    require(remote[1].removesuffix("站") not in NAMES, "境外终端与本地站混淆")
    # The December publication has several OCR variants of 杜伊斯堡堆场.
    # Take the city from route, never infer it from those spellings.
    note = f"EUAIRC · 图定班期，{row['depart_date']} 始发，所列口岸：{'、'.join(ports)}。"
    if not any(p in {"阿拉山口", "霍尔果斯", "满洲里", "二连浩特", "绥芬河", "同江"} for p in ports):
        note += "原表未列国内口岸。"
    return dict(date=day, time=time, kind="中欧班列", origin=origin, destination=destination,
                station=station, action="发" if out else "到", source=SOURCE, note=note,
                path="wh_west" if station == "吴家山" else "", type="计划")


def key(e):
    return e["date"], e["time"], e["origin"], e["destination"], e["station"], e["action"]


def collect(feed):
    require(feed["dataset"] == "euairc-rail-schedule" and "北京时间" in feed["note"], "数据来源或时区有误")
    require("CC BY 4.0" in feed["license"] and "EUAIRC" in feed["license"], "来源许可已变更，请复核")
    require({f["name"] for f in feed["fields"]} == FIELDS, "上游字段定义已变更")
    updated = checked_stamp(feed["generated_at"])
    rows = feed["records"]
    require(isinstance(rows, list) and type(feed["count"]) is int and len(rows) == feed["count"] and rows, "班期总数异常")
    events = []
    seen = set()
    for row in rows:
        require(set(row) == FIELDS, "班期字段有误")
        origin, destination = row["route"].split("-")
        require(name(origin) != name(destination), "班列起讫城市相同")
        departure = moment(row["depart_date"], row["depart_time"])
        arrival = moment(row["arrive_date"], row["arrive_time"])
        require(type(row["days"]) is int and 0 < (arrival.date() - departure.date()).days == row["days"] <= 60, "班期天数与到发时间不符")
        trip = row["route"], departure
        require(trip not in seen, "存在重复班期")
        seen.add(trip)
        # Out-of-region rows are not imported. The source can have incomplete
        # intermediate stops for other routes, so validate local stops separately.
        if origin in CITIES or destination in CITIES:
            events.append(event(row, origin, destination))
        else:
            require(not any(s[1].removesuffix("站") in NAMES for s in row["stops"]), "场站与所在城市不符")
    require(max(d for _, d in seen) >= updated - timedelta(days=45), "来源班期已过期")
    return {"region": REGION, "updated": feed["generated_at"], "events": sorted(events, key=key)}


def validate(calendar):
    require(calendar["region"] == REGION, "班期不属于本地区")
    checked_stamp(calendar["updated"])
    events = calendar["events"]
    require(isinstance(events, list), "班期文件格式有误")
    for e in events:
        require(set(e) == EVENT_KEYS and all(isinstance(v, str) for v in e.values()), "班期字段有误")
        moment(e["date"], e["time"])
        require(e["action"] in ("到", "发") and e["kind"] == "中欧班列" and e["type"] == "计划"
                and e["source"] == SOURCE, "班期类型或来源有误")
        city, remote = (e["origin"], e["destination"]) if e["action"] == "发" else (e["destination"], e["origin"])
        require(name(remote) not in CITIES and e["station"] in CITIES.get(city, set()), "班期站点或方向有误")
        require(e["path"] == ("wh_west" if e["station"] == "吴家山" else ""), "本地走线有误")
    require(list(map(key, events)) == sorted(set(map(key, events))), "班期重复或乱序")


def merge(old, new):
    validate(new)
    if old is None:
        return new
    validate(old)
    require(new["updated"] >= old["updated"], "来源快照比本地旧")
    if not new["events"]:
        require(not old["events"], "来源未返回本地区班期")
        return old

    rows = new["events"]
    months = {e["date"][:7] for e in rows}
    if old["events"]:
        require(rows[-1]["date"][:7] >= old["events"][-1]["date"][:7], "班期覆盖月份倒退")

    # Times and publication stamps use the same fixed-width Beijing format.
    def future(e):
        return f"{e['date']} {e['time']}" > new["updated"]

    def service(e):
        return e["date"], e["origin"], e["destination"], e["station"], e["action"]

    published = {key(e) for e in rows}
    remaining = Counter(service(e) for e in rows if future(e))
    saved = []
    for e in old["events"]:
        # A rolling publication may start halfway through a previously saved month.
        if e["date"][:7] not in months or (not future(e) and e["date"] < rows[0]["date"]):
            saved.append(e)
        elif not future(e):
            require(key(e) in published, f"{e['date']} {e['time']} 的历史班期缺失或变更，请先复核")
        else:
            # A new time can replace one future run on the same day and route.
            slot = service(e)
            require(remaining[slot] > 0, f"{e['date']} 的 {e['origin']}—{e['destination']} 班次减少，请先复核")
            remaining[slot] -= 1
    merged = dict(new, events=sorted(saved + new["events"], key=key))
    require(new["updated"] != old["updated"] or merged == old, "相同发布时间的数据不一致")
    return merged


def download():
    req = Request(URL, headers={"User-Agent": f"Railmap/1.0 (freight calendar; {SOURCE})",
                                "Accept": "application/json", "Cache-Control": "no-store"})
    with urlopen(req, timeout=30) as resp:
        require(resp.status == 200 and resp.url == URL, "来源地址或状态有误")
        raw = resp.read(LIMIT + 1)
    require(0 < len(raw) <= LIMIT, "响应大小异常")
    return json.loads(raw.decode("utf-8-sig"))


def encode(calendar):
    return (PREFIX + json.dumps(calendar, ensure_ascii=False, separators=(",", ":")) + ";\n").encode("utf8")


def load(raw):
    text = raw.decode("utf8").strip()
    require(text.startswith(PREFIX) and text.endswith(";"), "本地文件格式异常")
    calendar = json.loads(text[len(PREFIX):-1])
    validate(calendar)
    return calendar


def update(path, feed):
    original = path.read_bytes() if path.exists() else None
    old = load(original) if original is not None else None
    new = collect(feed)
    result = merge(old, new)
    payload = encode(result)
    require(load(payload) == result, "输出校验未通过")
    if new["events"] and result != old:
        fp = NamedTemporaryFile(dir=path.parent, prefix=".freight-", delete=False)
        staged = Path(fp.name)
        try:
            with fp:
                fp.write(payload)
            require(staged.read_bytes() == payload, "写入内容不完整")
            require((path.read_bytes() if path.exists() else None) == original, "文件已被其他窗口修改")
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)
    print(f"来源 {new['updated']}，全国 {feed['count']} 个班次，本地区 {len(new['events'])} 个到发节点。")
    if not new["events"]:
        print("当前中欧班列时刻表暂未覆盖本地区。其他货运记录不受影响。")
    else:
        print(f"保留历月班期后共 {len(result['events'])} 条。请刷新运行图查看。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check the local calendar without downloading")
    args = parser.parse_args()
    try:
        if args.check:
            saved = load(TARGET.read_bytes())
            print(REGION, saved["updated"], len(saved["events"]), "OK")
        else:
            update(TARGET, download())
    except (HTTPException, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        print(f"未完成，原文件保留。{exc}", file=sys.stderr)
        sys.exit(1)
