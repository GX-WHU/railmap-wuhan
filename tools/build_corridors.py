"""Export the validated offline routing tables for browser timetable imports."""
from argparse import ArgumentParser
import json

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from build_paths import ACCEL_ALLOWANCE, Network, ROOT, read

# New sleeper services. Only use these estimates for the listed consecutive
# calls. The return workings K871 and K857 both call at 宜昌北 and 万州北.
# Timetables: https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum=K872&date=20261228
#             https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum=K858&date=20270105
SLEEPERS = [
    (["K872", "K873"], ["安庆", "武昌", "重庆北"]),
    (["K858", "K855"], ["杭州东", "武昌", "重庆北"]),
]


def bundle(model):
    network = Network(model)
    chains = {}

    def index(*tables, routes=False):
        result = {}
        for table in tables:
            for parts, value in table.items():
                key = " ".join(parts)
                if key in result or any(" " in part for part in parts):
                    raise ValueError(f"Ambiguous key {key}")
                if routes:
                    value = chains.setdefault(tuple(value), len(chains))
                result[key] = value
        return result

    # Use the existing 安庆 approach. The western connection via 高桥所
    # differs from the pre-change D982 routing toward 孝感东.
    east = network.chain(["D982"], "武昌", "安庆", external=True)
    west = network.validate_chain("武昌 汉西 新墩 高桥所 汉川北向")
    data = {
        "allowance": ACCEL_ALLOWANCE,
        "weights": index(network.weights),
        "localWeights": index(network.local_weights),
        "externalWeights": index(network.external_weights),
        "profiles": index(network.profiles),
        "local": index(network.local, network.alternate, routes=True),
        "outside": index(network.outside, network.outer_alternate, routes=True),
        "sleepers": {
            "since": "2026-12-28", "services": SLEEPERS,
            "incoming": east, "outgoing": west,
        },
        "chains": list(chains),
    }
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return ("// Generated from sources/corridors.json by tools/build_corridors.py\n"
            "const replayCorridors=" + payload + ";\n"
            'if(typeof module!=="undefined") module.exports=replayCorridors;\n'
            'else window.REPLAY_CORRIDORS=replayCorridors;\n').encode("utf8")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    output = ROOT / "web" / "corridors.js"
    data = bundle(read(ROOT / "sources" / "corridors.json"))
    if not output.exists() or output.read_bytes() != data:
        if args.check:
            raise SystemExit(f"Stale file: {output}")
        output.write_bytes(data)
    print(f"{output.name}: {len(data):,} bytes")
