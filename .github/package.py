"""Build the offline ZIP from committed files, independently of the working tree."""
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "railmap-wuhan"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def package(tag):
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError("Expected a version like v1.0.0")
    name = f"{PROJECT}-{tag}"
    dest = ROOT / "dist"
    dest.mkdir(exist_ok=True)
    if dest.resolve() != dest:
        raise ValueError("Use a local dist directory")
    target = dest / f"{name}.zip"
    stamp = time.gmtime(int(git("log", "-1", "--format=%ct")))[:6]
    snapshot = git("archive", "--format=zip", "-0", "HEAD")
    with tempfile.TemporaryDirectory(dir=dest) as work:
        stage = Path(work) / target.name
        with ZipFile(io.BytesIO(snapshot)) as src, ZipFile(stage, "w") as out:
            pins = json.loads(src.read("tests/pinned-files.json"))
            required = set(pins) | {"index.html", "启动运行图.cmd", "LICENSE", "README.md",
                                    "THIRD_PARTY.md", "web/lucide-LICENSE.txt",
                                    "sources/train-compass-LICENSE.txt", "sources/osm-rail-20261226.zip"}
            for path in sorted(src.namelist()):
                if path.endswith("/") or path.startswith((".github/", ".gitignore", ".gitattributes")):
                    continue
                parts = path.split("/")
                if any(p.startswith(".") or p in {"__pycache__", "node_modules", "dist", "导出"} for p in parts):
                    raise ValueError(f"Unexpected local file: {path}")
                if len(parts) == 1 and path.lower().endswith(".zip"):
                    raise ValueError(f"Nested release: {path}")
                data = src.read(path)
                if path.endswith((".cmd", ".ps1")):
                    data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
                if path in pins and hashlib.sha256(data).hexdigest() != pins[path]:
                    raise ValueError(f"Changed snapshot: {path}")
                info = ZipInfo(f"{name}/{path}", stamp)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                out.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=8)
                required.discard(path)
            if required:
                raise ValueError(f"Missing files: {sorted(required)}")
        with ZipFile(stage) as archive:
            if archive.testzip() is not None:
                raise ValueError("ZIP integrity check failed")
        digest = hashlib.sha256(stage.read_bytes()).hexdigest()
        stage.replace(target)
        checksum = Path(work) / (target.name + ".sha256")
        checksum.write_bytes(f"{digest}  {target.name}\n".encode("ascii"))
        checksum.replace(dest / checksum.name)
    print(f"{target.name}  {digest}")


if __name__ == "__main__":
    package(sys.argv[1])
