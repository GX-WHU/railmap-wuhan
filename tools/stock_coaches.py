"""Read public reference car diagrams only for timetable entries still missing a model."""
from pathlib import Path
from urllib.request import urlopen,Request
from urllib.error import HTTPError
import time,json,html,re,sys
def fetch(code):
    url='https://train.qunar.com/train/timetable/'+code+'?date=2027-01-01'
    try:
        with urlopen(Request(url,headers={'User-Agent':'Railmap/1.0 (public schedule references)'}),timeout=8) as res:
            ss=res.read(1600000).decode('utf8')
    except HTTPError as e:
        if e.code==404:return {}
        raise
    raw=re.sub(r'<(?:script|style)\b.*?</(?:script|style)>','',ss,flags=re.S)
    a=' '.join(html.unescape(re.sub('<.*?>',' ',raw)).split())
    pair=re.search(r'始 (\S+) (\d\d:\d\d) '+code+r' .*? 终 (\S+) (\d\d:\d\d)',a)
    date=re.search(r'(\d{4}-\d\d-\d\d) - 去哪儿',a)
    model=re.search(r'标准车型 (\S+) 车厢分布示意图 (\d+)节编组',a)
    length=re.search(r'(?:列车长度|车长|全长) ([\d.]+)\s*m',a)
    if not (pair and date and model):return {}
    seats=re.findall(r' \d\d (\S+) \d+人',a[model.end():].split("列车设施服务")[0])
    return dict(date=date[1],route=list(pair.groups()),model=model[1].rstrip("型"),cars=int(model[2]),
                m=float(length[1]) if length else None,seats=seats[:32])
def run(files):
    errors=0
    for i,(code,target) in enumerate(files.items()):
        if not re.fullmatch('[GDTKCYS][0-9]{1,5}',code):continue
        path=target/(code+'.json')
        if path.exists():continue
        time.sleep(.62)
        try:
            data=fetch(code)
            path.write_text(json.dumps(data,ensure_ascii=False),'utf8')
            if i%40==0:print(i,code,data.get('model'),flush=True)
            errors=0
        except HTTPError as e:
            print(code,e,flush=True)
            if e.code in [403,429,503]:break
            errors+=1
        except Exception as e:
            print(code,e,flush=True)
            errors+=1
        if errors>=4:break
if __name__=='__main__':
    folder=Path(__file__).resolve().parents[1]/'.cache'/'stockref'/'cars'
    folder.mkdir(parents=True,exist_ok=True)
    run(dict.fromkeys(sys.argv[1:],folder))
