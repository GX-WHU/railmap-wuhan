"""Refresh one origin day's local vehicle assignments, preserving all timetables."""
import argparse
import sys
from datetime import datetime
from urllib.error import HTTPError

import build_stock as archive
import build_stock_refs as refs


def update(day):
    root=archive.ROOT
    valid={t["day"] for _,t,_,_ in archive.runs(root)}
    if day not in valid:
        raise ValueError("本地没有对应始发日期的动车组列车。")
    if day>=datetime.now(archive.BEIJING).date().isoformat():
        raise ValueError("始发日还没结束，请在次日再更新。")
    cache=root/".cache"/"stock"/(day+".csv")
    existed=cache.exists()
    if cache.resolve()!=cache:
        raise ValueError("缓存目录指向了其他位置，请检查目录。")
    files=[archive.TARGET,refs.SRC/"stock-matches.json",refs.WEB/"stock-refs.js"]
    previous={f:f.read_text("utf8") for f in files}
    print("正在获取始发于 "+day+" 的车组记录…",flush=True)
    archive.fetch_day([root],day)
    try:
        try:
            archive.build(root,archive.TARGET)
            refs.main(refresh_daily=True)
            archive.build(root,archive.TARGET,check_only=True)
        except Exception:
            for file,content in previous.items():
                if not file.exists() or file.read_text("utf8")!=content:
                    archive.atomic_write(file,content)
            raise
    finally:
        if not existed and cache.resolve()==cache:
            cache.unlink(missing_ok=True)
    print("核对完成。请刷新运行图，打开“车型”查看当日记录。未匹配的车次继续保留参考或待核标记。")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("day",nargs="?")
    args=parser.parse_args()
    if not args.day:
        print("按列车始发日期更新，不修改回放时刻与站台。")
        print("本地回放日期　"+"、".join(sorted(set(t["date"] for t in archive.schedules(archive.ROOT)))))
    day=args.day or input("请输入始发日期（YYYY-MM-DD），直接回车退出　").strip()
    if day:
        update(day)


if __name__=="__main__":
    try:
        main()
    except HTTPError as e:
        delay=e.headers.get("Retry-After")
        print("车组日表暂不可用，HTTP",e.code,"。",("请在 "+delay+" 秒后再试。" if delay else "请稍后再试。"))
        sys.exit(1)
    except (OSError,ValueError,KeyError,TypeError,EOFError) as exc:
        print("未能完成更新。",exc)
        sys.exit(1)
