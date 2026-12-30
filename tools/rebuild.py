"""Rebuild the offline app after changing the timestamped inputs. Does not fetch data."""
from argparse import ArgumentParser
import json
from pathlib import Path
if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from work_files import atomic_write
from build_paths import compile_paths, through_nodes
from build_codes import collect, validate
from package_app import ROOT, bundle, compile_data, load

BASE = ROOT / "data" / "2027-01-01"
SOURCES = ROOT / "sources"


def packed(obj):
    return (json.dumps(obj, ensure_ascii=False, separators=(",",":"))+"\n").encode("utf-8")


def check_geometry(app):
    """Check the map's station anchors and context-dependent track choices before installing a timetable."""
    text=(ROOT/"web"/"rail.js").read_text(encoding="utf-8").strip()
    geo=json.loads(text.removeprefix("window.GEO=").removesuffix(";"))
    index={}
    for e in geo["edges"]:
        if e.get("wuhanFaces"):
            continue  # assessed against the completed platform plan in audit_paths
        for k in ((e["a"],e["b"]),(e["b"],e["a"])):
            index.setdefault(k,[]).append(e)
    for train in app["trains"]:
        for path in train["paths"]:
            passed=through_nodes(train,path)
            prev=None
            for i,(a,b) in enumerate(zip(path,path[1:])):
                near=set()
                if i>0 and a[1]==a[2]:
                    near.add(path[i-1][0])
                if i+2<len(path) and b[1]==b[2]:
                    near.add(path[i+2][0])
                candidates=index.get((a[0],b[0]),[])
                direct=[e for e in candidates if e.get("passFrom")==a[0] and passed.intersection(e["passAt"])]
                options=[e for e in candidates if not e.get("passFrom")]
                choices=[]
                for e in options:
                    if e.get("reverseOnly") and a[0]!=e["b"]:
                        continue
                    via=e["via"]
                    if e.get("afterStop"):
                        if i and path[i-1][0] in via:
                            choices.append(e)
                    elif via and near.intersection(via if isinstance(via,list) else [via]):
                        choices.append(e)
                if not choices:
                    choices=[e for e in options if not e["via"] and (not e.get("reverseOnly") or a[0]==e["b"])]
                choices=direct or [e for e in choices if e.get("reverseOnly")] or choices
                if len(choices)!=1:
                    raise ValueError(("Missing or ambiguous geometry",train["id"],a[0],b[0]))
                e=choices[0]
                u,v=e["pts"][0],e["pts"][-1]
                if a[0]!=e["a"]:
                    u,v=v,u
                if prev and u!=prev:
                    raise ValueError(("Disconnected tracks",train["id"],a[0]))
                for name,pt in ((a[0],u),(b[0],v)):
                    if name in app["counts"] and geo["nodes"][name]!=pt:
                        raise ValueError(("Station mismatch",train["id"],name))
                prev=v


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--dir", type=Path, default=BASE, help="Directory containing timetable.json")
    parser.add_argument("--supplement", type=Path, help="Corrections and estimated non-stop trains")
    parser.add_argument("--check", action="store_true", help="Check the generated files without writing")
    args=parser.parse_args()
    folder=args.dir.resolve()
    original=folder==BASE.resolve()
    extra=args.supplement or (SOURCES/"supplement-20261226.json" if original else (folder/"supplement.json" if (folder/"supplement.json").exists() else None))
    data=load(folder/"timetable.json")
    model=load(SOURCES/"corridors.json")
    stations={n for chain,_ in model["edges"] for n in chain.split()}
    unknown=set(data["station_counts"])-stations
    if unknown:
        raise ValueError(f"Unknown names in station_counts: {unknown}")
    paths=compile_paths(data,model)
    if original:
        codes=collect(data,load(SOURCES/"codes-20261226.json"),load(SOURCES/"checks-20261226.json"))
        if validate(data,codes):
            raise ValueError("Missing local number evidence in the reference edition")
    else:
        codes=load(folder/"codes.json") if (folder/"codes.json").exists() else {}
    app=compile_data(folder,extra,paths,codes)
    check_geometry(app)
    targets={folder/"paths.json":packed(paths)}
    if original:
        targets[folder/"codes.json"]=packed(codes)
    filename="data.js" if original else "data-"+data["date"]+".js"
    targets[ROOT/"web"/filename]=bundle(app)
    for output,payload in targets.items():
        if output.is_file() and output.read_bytes()==payload:
            continue
        if args.check:
            raise ValueError(f"Output is stale: {output}")
        atomic_write(output, payload)
    print(f"OK {data['date']} | {len(paths)} journeys | {sum(v or 0 for v in data['station_counts'].values())} stops | {app['through']} optional")


if __name__=="__main__":
    main()
