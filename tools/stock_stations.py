"""Collect station-level model suggestions. Never use a suggestion as a daily assignment."""
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.parse import quote, urlencode
from urllib.error import HTTPError
import json, time, sys

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT/".cache"/"stockref"
CACHE.mkdir(parents=True,exist_ok=True)
BASE = "https://crh.lihugang.top/api/v2/timetable/station/"
def get(station):
    cursor = ""
    for i in range(12):
        file = CACHE/(station+("-"+str(i) if i else "")+".json")
        if not file.is_file():
            params = dict(limit=200)
            if cursor:
                params["cursor"] = cursor
            req = Request(BASE+quote(station)+"?"+urlencode(params),
                          headers={"User-Agent":"Railmap/1.0 (offline public timetable research)","Accept":"application/json"})
            time.sleep(2.1)
            with urlopen(req,timeout=20) as res:
                answer=json.load(res)
                d=answer["data"]
                if not answer["ok"] or d["stationName"]!=station or d.get("cursor","")!=cursor:
                    raise ValueError("unexpected page")
                file.write_text(json.dumps(d,ensure_ascii=False),encoding="utf8")
                if int(res.headers.get("x-api-remain",300))<42:
                    time.sleep(50)
        d=json.loads(file.read_text("utf8"))
        cursor=d.get("nextCursor")
        if not cursor:
            break
    print(station,i+1,flush=True)

if __name__=="__main__":
    for station in sys.argv[1:]:
        try:
            get(station)
        except HTTPError as e:
            print(station,e,e.read()[:130],flush=True)
            if e.code==429:
                time.sleep(80)
        except Exception as e:
            print(station,e,flush=True)
