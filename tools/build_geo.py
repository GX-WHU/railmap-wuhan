"""Extract route centerlines from an Overpass WGS84 ways snapshot, with reproducible provenance."""
from pathlib import Path
import argparse, math, json, heapq, collections, itertools, hashlib
ROOT = Path(__file__).resolve().parents[1]
def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def distance(a,b):
    return math.hypot(96000*(a[0]-b[0]),111000*(a[1]-b[1]))

def projection(p,a,b):
    dx,dy=(b[0]-a[0])*96000,(b[1]-a[1])*111000
    u=max(0,min(1,((p[0]-a[0])*96000*dx+(p[1]-a[1])*111000*dy)/(dx*dx+dy*dy or 1)))
    return [a[0]+u*(b[0]-a[0]),a[1]+u*(b[1]-a[1])]

def merge_station_ends(raw, a, b):
    """Blend a track into two display anchors within 350 m of either end.

    Original OSM vertices may be kilometres apart. Cut the approach on the
    source segment, then bound the length again on the displayed curve.
    The cubic has zero slope at both ends, preserving the track tangent.
    """
    def rounded(p):
        return [round(x, 7) for x in p]

    def approach(path, target):
        offset = distance(target, path[0])
        if offset < .001:
            return path
        if offset > 100:
            raise ValueError(('Station anchor too far from rail', target, offset))
        shift = [x - y for x, y in zip(target, path[0])]
        limit = 350.
        while limit > offset:
            # Resolve the sharper curves at terminals with wider station yards.
            step = min(70., limit * limit / (65 * offset))
            walked = 0.
            result = [rounded(target)]
            for i, (p, q) in enumerate(zip(path, path[1:])):
                d = distance(p, q)
                if d < .001:
                    continue
                part = min(d, limit - walked)
                count = math.ceil(part / step)
                for k in range(1, count + 1):
                    along = part * k / count
                    t = (walked + along) / limit
                    weight = (1 - t)**2 * (1 + 2*t)
                    point = rounded([x + (y - x) * along / d + w * weight
                                     for x, y, w in zip(p, q, shift)])
                    if point != result[-1]:
                        result.append(point)
                if part < d or walked + d >= limit:
                    length = sum(distance(x, y) for x, y in zip(result, result[1:]))
                    if length <= 350:
                        return result + path[i+1 if part < d else i+2:]
                    limit -= length - 350 + .25
                    break
                walked += d
            else:
                break
        raise ValueError(('Insufficient track for station approach', target))

    points = approach(approach(raw, a)[::-1], b)[::-1]
    return [p for p, _ in itertools.groupby(map(rounded, points))]

GATES={
'信阳东向':[114.2669688,31.1058385],'咸宁北向':[114.3695352,30.0369466],
'咸宁向':[114.3519649,30.0593761],'孝感向':[114.1948583,30.9001667],
'麻城向':[114.4882245,30.9399348],'鄂州向':[114.7036746,30.5298364],
'云梦向':[113.9207045,30.750356],'红安西向':[114.4584887,30.936506],
'汉川向':[113.8935076,30.5810368],'汉川北向':[113.8764355,30.7055344],
'咸宁南向':[114.3575,30.058],'葛店南向':[114.6378645,30.492615],'孝感东向':[114.1619964,30.8258452]}
LINES=[
('信阳东向 横店东 武汉 咸宁北向','京广高速线'),
('红安西向 横店东 丹水池 汉口','沪蓉线'),
('丹水池 武汉','丹水池联络线 天兴洲普客联络线 天心洲普客联络线 京广高速线'),
('孝感向 丹水池 汉西 武昌 咸宁向','京广线'),
('麻城向 丹水池','麻武线 京广线 京广货线联络线 站线'),
('汉口 汉西','汉口汉西联络线 京广线'),
('汉西 新墩','汉西联络线 汉丹线'),
('汉口 新墩 高桥所 汉川向','沪蓉线'),
('新墩 云梦向','汉丹线'),
('高桥所 汉川北向','高桥联络线 武西高速线 新沟北联络线 沪渝蓉高速线'),
('汉口 后湖 金银潭 盘龙城 天河机场 天河街 孝感东向','武孝城际线'),
('武汉 肖马杨 武昌东','滠武线 武九线'),
('武昌东 武汉东','武九线 南环东二联络线 武昌南环线 滠武线'),
('肖马杨 花山所 花山南 左岭 葛店南向','武九客专线'),
('武汉东 花山所','余花联络线'),
('武昌 南湖东','武余联络线 京广线 余花联络线'),
('南湖东 武汉东','余花联络线'),
('武昌 武汉东','京广线 武余联络线 武昌南环线 京南联络线 京南下行联络线'),
('武汉东 何刘','武昌南环线 武九线'),
('何刘 鄂州向','武九线'),
('武汉东 汤逊湖','余花联络线 南湖北疏解线 武咸城际线'),
('南湖东 汤逊湖','余花联络线 武咸城际线'),
('汤逊湖 庙山 普安 纸坊东 乌龙泉南 土地堂东 山坡东 咸宁南向','武咸城际线')]
def route(p,q,allowed,ways,pins=None):
    # Project station anchors onto both ends of a continuous, name-restricted OSM path.
    # Forbid turnbacks at switches. No spatial shortcuts between intersecting tracks.
    graph=collections.defaultdict(list)
    pts={-1:p,-2:q}
    for way in ways:
        tag=way['tags']
        name=tag.get('name','站线')
        if name not in allowed: continue
        path=way['nodes']
        for key,data in zip(path,way['geometry']):
            pts[key]=[data['lon'],data['lat']]
        for n,m in zip(path,path[1:]):
            a,b=pts[n],pts[m]
            d=distance(a,b)
            if d<0.001: continue
            for i,j in [(n,m),(m,n)]:
                graph[i].append((j,d,way,None))
                for point,z,start in [(p,-1,True),(q,-2,False)]:
                    if pins and way["id"]!=pins[0 if start else 1]:continue
                    if distance(point,a)>d+1250:continue
                    x=projection(point,a,b)
                    v=distance(point,x)
                    if v>(0.001 if pins else 1250):continue
                    if start:graph[z].append((j,v*6+distance(x,pts[j]),way,x))
                    else:graph[i].append((z,v*6+distance(x,pts[i]),way,x))
    heap=[(0,0,None,-1,None,None)]
    final,saved={},{}
    serial=itertools.count(1)
    while heap:
        cost,_,prev,i,last,parent=heapq.heappop(heap)
        if (prev,i) in final:continue
        final[prev,i]=cost
        saved[prev,i]=(last,parent)
        if i==-2:
            out=[]
            key=(prev,i)
            while key:
                obj,key=saved[key]
                if obj:out.append(obj)
            return list(reversed(out))
        a=last[0] if last else None
        b=pts[i]
        for j,d,way,projection_xy in graph[i]:
            if (i,j) in final or j==prev:continue
            c=pts[j] if j!=-2 else projection_xy
            if a and distance(a,b)>0.1 and distance(b,c)>0.1 and distance(a,c)**2 < distance(a,b)**2+distance(b,c)**2:
                continue
            pushcost=cost+d
            heapq.heappush(heap,(pushcost,next(serial),i,j,(projection_xy if i==-1 else b,c,way),(prev,i)))
    raise ValueError("no continuous rail link")

# Each option changes a pair of parallel lines or covers a transfer between systems.
TRANSFERS=[
    ('红安西向 横店东 武汉','沪蓉线 沪蓉下行转京广下行联络线 京广高速线'),
    ('丹水池 横店东 信阳东向','沪蓉线 沪蓉上行转京广上行联络线 京广高速线')]
PARALLEL=[
    ('汉口 丹水池','京广汉口联络线 京广线 站线',['孝感向','麻城向']),
    ('汉口 新墩','汉丹线',['云梦向'])]

def hankou_tracks(coords,ways):
    """Separate the two main tracks north of the station from the passenger approaches."""
    def pair(a,b,lines,candidates):
        initial=route(coords[a],coords[b],lines,candidates)
        used={w["id"] for _,_,w in initial}
        other=route(coords[a],coords[b],lines,(w for w in candidates if w['id'] not in used))
        def latitude_at_station(seq):
            point=coords['汉口']
            return min((distance(point,p),p[1]) for u,v,_ in seq
                       for p in [projection(point,u,v)])[1]
        return sorted((initial,other),key=latitude_at_station)

    # At the station's longitude the westbound main line lies south of the
    # eastbound track. Both lie north of all passenger platforms.
    down,up=pair('丹水池','汉西',['京广线'],ways)
    for seq in (down,up):
        d,p=min((distance(coords['汉口'],p),p) for a,b,_ in seq
                for p in [projection(coords['汉口'],a,b)])
        if not (150<d<250 and p[1]>coords['汉口'][1]):
            raise ValueError(('京广正线未绕过汉口客站',d,p))
    # Down trains use the direct southern approach. Up trains join the
    # passenger yard via the junction to the west, as do Wuhan–Xiaogan trains.
    west_down,west_up=pair('汉口','汉西',['汉口汉西联络线','京广线'],ways)
    intercity=route(coords['汉西'],coords['汉口'],['武孝京广外绕线','京广线'],ways)
    # Only use crossovers to the main line at 丹水池, not yard sidings.
    connector={n for w in ways if w['tags'].get('name')=='京广汉口联络线' for n in w['nodes']}
    candidates=[w for w in ways if w['tags'].get('name') or (
        w['tags'].get('service')=='crossover' and connector.intersection(w['nodes'])
        and min(p['lon'] for p in w['geometry'])>114.30)]
    east_down,east_up=pair('汉口','丹水池',['京广汉口联络线','京广线','站线'],candidates)
    return down,up,west_down,west_up,intercity,east_down,east_up

def tourist_alignment(coords,ways,junction):
    """Follow a continuous track between the two passenger stops, then split it."""
    # 丹水池 → 楠姆庙 uses the longer 滠口 approach. In the other direction
    # the crossover is at 谌家矶. Both lines cross on the 滠武 tracks, and
    # take the bypass east of Wuhan station. Keep off the parallel yard tracks.
    target=coords[junction]
    def candidate(way):
        tag=way['tags']
        if tag.get('name')=='滠武线':
            return max(p['lat'] for p in way['geometry'])>=coords['楠姆庙'][1]
        if tag.get('name'):return True
        return tag.get('service')=='crossover' and any(
            distance(target,[p['lon'],p['lat']])<500 for p in way['geometry'])
    allowed='京广汉口联络线 丹水池联络线 天兴洲普客联络线 滠武线 武汉站货车外绕线 武九线 南环东二联络线 武昌南环线 站线'
    seq=route(coords['汉口'],coords['武汉东'],allowed.split(),filter(candidate,ways))
    names={w['tags'].get('name') for _,_,w in seq}
    if not {'滠武线','武汉站货车外绕线','南环东二联络线'}<=names:
        raise ValueError((junction,'tourist route missing bypass or connector'))
    def nearest(pt):
        return min((distance(pt,p),i,p) for i,(a,b,_) in enumerate(seq)
                   for p in [projection(pt,a,b)])
    if nearest(target)[0]>80 or nearest(coords['武汉'])[0]<1500:
        raise ValueError((junction,'incorrect north bank approach or Wuhan station bypass'))
    # The projected split points belong to the same way on both sides.
    parts=[]
    for station in ('丹水池','楠姆庙','武昌东'):
        offset,i,p=nearest(coords[station])
        if offset>100:raise ValueError((station,offset))
        a,b,w=seq[i]
        parts.append(seq[:i]+([(a,p,w)] if p!=a else []))
        seq=([(p,b,w)] if p!=b else [])+seq[i+1:]
    return parts+[seq]


# OSM 正线断面。每一对 way 依次对应沿站序前进和反向行驶。
# 每段只在列出的客站中有一站通过时启用。线路所、边界本身不触发选线。
PASS_TRACKS=[
    ('信阳东向 横店东 武汉 咸宁北向', [
        (382455112,904136614),(130330307,470245622),
        (470026106,1003990679),(138460985,904129273)],
        ['武汉']*3),
    ('汉西 武昌 南湖东 武汉东 花山所', [
        (231705105,470700980),(1581345616,230467044),
        (170695480,630329142),(1042109632,1594531352),(470335934,470335935)],
        ['武昌 汉口','武昌 南湖东','南湖东 武汉东','武汉东 花山南']),
    ('武昌 武汉东 何刘 鄂州向', [
        (1581345616,230467044),(862900620,470549238),
        (1589440962,239957247),(1200990314,99902946)],
        ['武昌 武汉东','武汉东','武汉东']),
    ('汉口 后湖 金银潭 盘龙城 天河机场 天河街 孝感东向', [
        (1576452460,1576452461),(1433151952,1433151951),
        (364905369,863217130),(776089798,863217132),
        (401250385,876584665),(364905368,863455613),(987554967,863455605)],
        ['汉口 后湖','后湖 金银潭','金银潭 盘龙城','盘龙城 天河机场','天河机场 天河街','天河街']),
    ('肖马杨 花山所 花山南 左岭 葛店南向', [
        (427434951,692023226),(691796167,253668609),(691796171,641518514),
        (691807142,837986789),(691789905,331636430)],
        ['花山南','花山南','花山南 左岭','左岭']),
    ('武汉东 汤逊湖',[(1594531352,1042109632),(170695483,630329191)],
        ['汤逊湖']),
    ('南湖东 汤逊湖 庙山 普安 纸坊东 乌龙泉南 土地堂东 山坡东 咸宁南向', [
        (170695480,630329142),(170695483,630329191),(170695483,630329191),
        (1337262769,1337262768),(753453189,753453188),(1173382587,1173382589),
        (815774443,815774442),(174746656,630329149),(174746627,630329147)],
        ['南湖东 汤逊湖','汤逊湖 庙山','庙山 普安','普安 纸坊东','纸坊东 乌龙泉南',
         '乌龙泉南 土地堂东','土地堂东 山坡东','山坡东'])]

def pass_tracks(coords,ways):
    """Project both approaches to the same point on the selected track."""
    by_id={w['id']:w for w in ways}
    lines={(u,v):names.split() for chain,names in LINES
           for u,v in zip(chain.split(),chain.split()[1:])}
    # 武昌南环线在何刘站东端与武九线衔接。
    lines['何刘','鄂州向'].append('武昌南环线')

    def anchor(station,way_id):
        p=coords[station]
        path=[[v['lon'],v['lat']] for v in by_id[way_id]['geometry']]
        return min((projection(p,a,b) for a,b in zip(path,path[1:])),key=lambda q:distance(p,q))

    for chain,pairs,conditions in PASS_TRACKS:
        stops=chain.split()
        if len(stops)!=len(pairs) or len(stops)!=len(conditions)+1:
            raise ValueError(('通过线断面缺失',chain))
        for i,(u,v) in enumerate(zip(stops,stops[1:])):
            for k,origin in enumerate((u,v)):
                left,right=pairs[i][k],pairs[i+1][k]
                p,q=anchor(u,left),anchor(v,right)
                seq=route(p,q,lines[u,v],ways,pins=(left,right))
                yield u,v,seq,dict(passFrom=origin,passAt=conditions[i].split())

def extract(folder):
    from track_joins import BASE, ALTERNATES
    ways=read(folder/'rail.json')['elements']
    coords=read(folder/'coords.json')
    coords.update(GATES)
    coords['高桥所']=coords['高桥线路所']
    coords['花山所']=coords['花山线路所']
    down,up,west_down,west_up,intercity,east_down,east_up=hankou_tracks(coords,ways)
    nodes,edges,traces={},[],{}
    by_id={way["id"]:way for way in ways}
    def pinned(u,v,first,last,allowed):
        def nearest(n,wid):
            path=[[p["lon"],p["lat"]] for p in by_id[wid]["geometry"]]
            p=coords[n]
            return min((projection(p,s,t) for s,t in zip(path,path[1:])),key=lambda q:distance(p,q))
        return route(nearest(u,first),nearest(v,last),allowed.split(),ways,pins=(first,last))
    def add(u,v,seq,via=None,side=0,reverse_only=False,passing=None):
        raw=[seq[0][0]]+[x[1] for x in seq]
        if not passing and u not in nodes and u.endswith('向'):coords[u]=[round(n,7) for n in raw[0]]
        if not passing and v not in nodes and v.endswith('向'):coords[v]=[round(n,7) for n in raw[-1]]
        a,b=coords[u],coords[v]
        if side==1:b=raw[-1]
        if side==2:a=raw[0]
        offsets=[round(distance(a,raw[0]),1),round(distance(b,raw[-1]),1)]
        if max(offsets)>100: raise ValueError((u,v,offsets))
        points=merge_station_ends(raw,a,b)
        if points[0]!=a or points[-1]!=b:
            raise ValueError((u,v,"endpoint",points[0],a,points[-1],b))
        ids=list(dict.fromkeys(item['id'] for a,b,item in seq))
        names=list(dict.fromkeys(item['tags'].get('name','站线') for a,b,item in seq))
        names=[('天兴洲普客联络线' if n=='天心洲普客联络线' else n) for n in names if n!='站线']
        length=round(sum(distance(p,q) for p,q in zip(points,points[1:])))
        edges.append(dict(a=u,b=v,line=names,m=length,pts=points,via=via))
        traces[str(len(edges)-1)]=dict(nodes=[u,v],lines=names,station_offsets_m=offsets,osm_ways=ids)
        if passing:
            edges[-1].update(passing)
            traces[str(len(edges)-1)].update(passing)
        if reverse_only:
            edges[-1]['reverseOnly']=True
            traces[str(len(edges)-1)]['reverseOnly']=True
        for nm in [u,v]:nodes[nm]=coords[nm]
    for chain,allowed in LINES:
        stop=chain.split()
        for u,v in zip(stop,stop[1:]):
            if (u,v) in BASE:seq=pinned(u,v,*BASE[u,v])
            elif (u,v)==('丹水池','汉西'):seq=down
            else:seq=route(coords[u],coords[v],allowed.split(),ways)
            add(u,v,seq)
    for chain,allowed in TRANSFERS:
        u,v,t=chain.split()
        seq=route(coords[u],coords[t],allowed.split(),ways)
        # The two directions share a corridor symbol, not a specific turnout.
        k=min(range(1,len(seq)),key=lambda i:distance(seq[i][0],coords[v]))
        add(u,v,seq[:k],t,1)
        add(v,t,seq[k:],u,2)
    for chain,allowed,neighbors in PARALLEL:
        u,v=chain.split()
        seq=east_up if (u,v)==('汉口','丹水池') else route(coords[u],coords[v],allowed.split(),ways)
        add(u,v,seq,neighbors)
    # The old OSM snapshot spells 楠姆庙 with 栂. Use the junction, not
    # the nearby freight station of the same name, which the line overpasses.
    coords['楠姆庙']=coords.get('楠姆庙线路所') or coords['楠栂庙线路所']
    loop='汉口 丹水池 楠姆庙 武昌东 武汉东'.split()
    junctions=('滠口线路所','谌家矶线路所')
    paths=[tourist_alignment(coords,ways,junction) for junction in junctions]
    for i in (1,2,0,3):
        via=['楠姆庙','武汉'] if i==0 else ['楠姆庙'] if i==3 else None
        for direction,parts in enumerate(paths):
            add(loop[i],loop[i+1],parts[i],via,reverse_only=bool(direction))
            if i==1:traces[str(len(edges)-1)]['junction']=junctions[direction]
    add('丹水池','汉西',up,reverse_only=True)
    add('汉口','汉西',west_up,reverse_only=True)
    add('汉西','汉口',intercity,['后湖'],reverse_only=True)
    edges[-1]['afterStop']=True
    traces[str(len(edges)-1)]['arrivalFrom']='后湖'
    add('汉口','丹水池',east_down,['孝感向','麻城向'],reverse_only=True)
    # North and south leads diverge inside Wuhan. Only use joined ways from
    # the pinned snapshot, and keep the existing centreline for unknown faces.
    def lead(neighbor,faces,direction,ids):
        selected=[by_id[n] for n in ids]
        seq=route(coords["武汉"],coords[neighbor],
                  {w["tags"].get("name","站线") for w in selected},selected)
        if not set(ids)=={w["id"] for _,_,w in seq}:
            raise ValueError(("Disconnected Wuhan approach",neighbor,ids))
        add("武汉",neighbor,seq)
        edge,report=edges[-1],traces[str(len(edges)-1)]
        edge["line"]=list(dict.fromkeys(s for s in edge["line"] if s!="京广高铁"))
        report["lines"]=edge["line"]
        for part in (edge,report):
            part["wuhanFaces"]=list(map(str,faces))
            part["direction"]=direction
    lead("丹水池",range(1,16),"in",[
        375098086,375098081,875919699,93255566,771215899,942963542,771215900,
        322816228,470016113,859807023,77765434,470026115,470026106])
    lead("丹水池",range(16,21),"out",[
        175724596,470029611,470024608,533532551,912693292,93255572,912693299,
        912693294,470016114,691693464,1581339786,182659518,771193183])
    lead("丹水池",range(16,21),"in",[
        375098086,375098081,875919699,93255566,771215899,771195139,912693293,
        912693298,93535693,912693291,533532552,175833394,470016115,470024607,470024605])
    lead("肖马杨",range(1,5),"both",[
        470029608,470029577,470029573,470029583,470029607,470029570,470078284,863314653,
        863314652,470078261,470078258,470029604,863314651,470024597,470078227,470078228,863306725])
    lead("肖马杨",range(13,16),"both",[
        175724605,175724618,470078279,470078276,175724602,175724624,863314654,
        863314655,175736956,175736951,863314656,175736944,330777993])
    # Append alternatives after all existing stop and transfer routes.
    for u,v,seq,passing in pass_tracks(coords,ways):
        add(u,v,seq,passing=passing)
    for u,v,first,last,allowed,via,reverse in ALTERNATES:
        add(u,v,pinned(u,v,first,last,allowed),via,reverse_only=reverse)
    return dict(nodes=nodes,edges=edges),traces

def build(args):
    obj,traces=extract(args.input)
    obj.update(credit='© OpenStreetMap contributors · ODbL 1.0',source='https://www.openstreetmap.org/copyright',crs='WGS84')
    doc=dict(snapshot=read(args.input/'rail.json')['osm3s']['timestamp_osm_base'],source=obj['credit'],
             sha256=hashlib.sha256((args.input/'rail.json').read_bytes()).hexdigest(),edges=traces)
    for path,content in [(ROOT/'web'/'rail.js','window.GEO='+json.dumps(obj,ensure_ascii=False,separators=(',',':'))+';'),
                         (ROOT/'sources'/'轨道来源.json',json.dumps(doc,ensure_ascii=False,indent=2))]:
        binary=(content+'\n').encode('utf-8')
        if args.check:
            if binary!=path.read_bytes():raise ValueError(f"Stale output {path}")
        else:path.write_bytes(binary)
    print(len(obj['nodes']),'nodes',len(obj['edges']),'rail segments',sum(len(e['pts']) for e in obj['edges']),'vertices')

if __name__=='__main__':
    import sys
    sys.dont_write_bytecode = True
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',type=Path,help='Custom directory containing the three files produced by import_osm.py')
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    if args.input:
        build(args)
    else:
        from import_osm import fetch, unpack_snapshot
        from work_files import input_folder
        with input_folder(None, "geo") as folder:
            args.input=folder
            unpack_snapshot(folder)
            fetch(args.input,False,True)
            build(args)
