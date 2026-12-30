"""Short-lived project downloads and atomic writes for the data tools."""
from contextlib import contextmanager
from pathlib import Path
import stat
from tempfile import NamedTemporaryFile, TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]


def project_cache():
    folder = ROOT / ".cache"
    folder.mkdir(exist_ok=True)
    info = folder.lstat()
    if (not stat.S_ISDIR(info.st_mode)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or folder.resolve(strict=True) != folder):
        raise ValueError(f"Expected a local project cache directory: {folder}")
    return folder


@contextmanager
def input_folder(supplied, purpose):
    """Only directories we created for this run are ever removed."""
    if supplied is not None:
        yield supplied
    else:
        prefix = f".railmap-{purpose}-"
        if Path(prefix).name != prefix:
            raise ValueError(f"Invalid cache name: {purpose}")
        with TemporaryDirectory(dir=project_cache(), prefix=prefix) as directory:
            yield Path(directory)


def atomic_write(target, payload):
    # The rename must stay on the target volume, including custom --out paths.
    mode = {"mode": "w", "encoding": "utf-8"} if isinstance(payload, str) else {"mode": "wb"}
    stream = NamedTemporaryFile(dir=target.parent, prefix=".railmap-write-", delete=False, **mode)
    staged = Path(stream.name)
    try:
        with stream:
            stream.write(payload)
        staged.replace(target)
    finally:
        staged.unlink(missing_ok=True)
