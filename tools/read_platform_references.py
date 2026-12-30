"""Sample the public station boards. Old timetable rows may only inform estimates."""
import datetime as dt
from html import unescape
import json
from pathlib import Path
import re
from time import sleep
from urllib.parse import quote
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://www.china-emu.cn/RailRoads/Station/?Station='

def fetch(station):
    address = URL + quote(station)
    with urlopen(address, timeout=12) as response:
        data = response.read().decode('utf8')
    rows = []
    board = data.partition('车次与时刻')[2].partition('自动生成')[0]
    for table in re.findall(r'<table\b.*?</table>', board, re.I | re.S):
        names = re.findall(r'<th\b[^>]*>(.*?)</th>', table, re.I | re.S)
        if len(names)!=7 or names[-1].strip()!='站台':
            continue
        for tr in re.findall(r'<tr\b.*?</tr>', table, re.I | re.S):
            fields = [''.join(unescape(re.sub(r'<[^>]+>','',x)).split()) for x in
                      re.findall(r'<td\b[^>]*>(.*?)</td>',tr,re.I | re.S)]
            if len(fields)==7 and fields[-1].isdigit():
                codes, start, end, arrive, depart, _, face = fields
                rows.append([codes,start,end,arrive,depart,face])
    return {'url':address,'accessed':dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),'rows':rows}

if __name__=='__main__':
    schedule = json.loads((ROOT/'data/2027-01-01/timetable.json').read_text(encoding='utf8'))
    samples = {}
    for n,c in schedule['station_counts'].items():
        if not c:
            continue
        try:
            samples[n]=fetch(n)
            print(n,len(samples[n]['rows']))
        except (OSError,ValueError) as exc:
            print(n,str(exc))
        sleep(.65)
    if any(row['rows'] for row in samples.values()):
        path = ROOT/'sources/platform-reference-boards.json'
        path.write_text(json.dumps(samples,ensure_ascii=False,indent=1)+'\n',encoding='utf8')
