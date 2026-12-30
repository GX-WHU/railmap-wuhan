"""Run offline tests of a daily export and a failed rebuild under the local cache."""
from datetime import date
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools'))
import update_stock as app
archive=app.archive
refs=app.refs
day="2026-11-22"
tid=day+"_test"
rows="trainCode,emuCode,startStation,endStation,startTime,endTime\nG123,CRH2A-2001,汉口,武昌,07:00,08:00\nG123,CRH2A-2002,汉口,武昌,07:00,08:00\n"
payload={"ok":True,"data":{"content":rows,"total":2,"serviceDay":(date.fromisoformat(day)-date(1970,1,1)).days}}

class Response(BytesIO):
    url=archive.DAILY+day.replace('-','')
    status=200

def get(request,timeout):
    assert request.full_url==Response.url
    return Response(json.dumps(payload).encode())

archive.urlopen=get

def reject(fn):
    try:
        fn()
        raise AssertionError("Unexpected success")
    except ValueError:
        pass


(ROOT/'.cache').mkdir(exist_ok=True)
with TemporaryDirectory(dir=ROOT/'.cache') as folder:
    base=Path(folder)
    refs.ROOT=archive.ROOT=base
    refs.WEB=base/'web'
    refs.SRC=base/'sources'
    refs.SRC.mkdir()
    refs.WEB.mkdir()
    archive.TARGET=refs.WEB/"stock-data.js"
    train=dict(day=day,id=tid,codes=["G123"],stops=[["汉口",None,7*3600],["武昌",8*3600,None]])
    schedule="window.RAIL="+json.dumps(dict(date=day,trains=[train]))+";"
    (refs.WEB/"data.js").write_text(schedule,"utf8")
    existing=dict(schema=1,region=archive.REGION,source="https://rail.re/",dates={day:{}})
    archive.TARGET.write_text(archive.PREFIX+json.dumps(existing)+";","utf8")
    (refs.WEB/"stock-refs.js").write_text("window.STOCK_REFS={};","utf8")
    (refs.WEB/"stock-classic.js").write_text("window.STOCK_CLASSIC={};","utf8")
    for name in ("stock-matches","stock-dimensions","stock-observations","stock-railgo","stock-stops","stock-boards"):
        (refs.SRC/(name+".json")).write_text("[]" if name in ("stock-stops","stock-boards") else "{}","utf8")
    reject(lambda:app.update("2000-01-01"))
    payload['data']['total']=3
    reject(lambda:app.update(day))
    assert archive.read_stock(archive.TARGET)==existing
    payload['data']['total']=2
    (refs.SRC/'stock-stops.json').write_text("not JSON","utf8")
    reject(lambda:app.update(day))
    assert archive.read_stock(archive.TARGET)==existing
    (refs.SRC/'stock-stops.json').write_text("[]","utf8")
    board=dict(station="汉口",face=7,direction=-1,counts=[8,16],platformM=500,insetM=25,source="https://example.org/board")
    file=refs.SRC/'stock-boards.json'
    for rows in ([board,board],[dict(board,direction=0)],[dict(board,insetM=501)],[dict(board,cabM={"CRH2A":70})]):
        file.write_text(json.dumps(rows),"utf8")
        reject(refs.stop_boards)
    file.write_text(json.dumps([board]),"utf8")
    app.update(day)
    catalog=refs.read_js(refs.WEB/"stock-refs.js")["boards"]
    assert set(catalog)=={"汉口|7|-1|8","汉口|7|-1|16"}
    proof=archive.read_stock(archive.TARGET)['dates'][day][tid]
    assert proof['units']==["CRH2A2001","CRH2A2002"]
    assert not list((base/'.cache/stock').iterdir())
    assert (refs.WEB/"data.js").read_text("utf8")==schedule
    archive.build(base,archive.TARGET,check_only=True)
    print("PASS daily export, rejection, rollback, paired train, cleanup and timetable preservation")
