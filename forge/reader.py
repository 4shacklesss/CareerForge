"""Bundle the pinned offline PDF reader. Never open a personal document here."""
import base64
import gzip
import hashlib
import json
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "vendor" / "pdfjs"
VERSION = "6.5.438"
DIGESTS = {
    "pdf.min.mjs": "3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440",
    "pdf.worker.min.mjs": "1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa",
    "LICENSE": "0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594",
}


def verified(name, root=ROOT):
    data = (root / name).read_bytes()
    if hashlib.sha256(data).hexdigest() != DIGESTS[name]:
        raise ValueError("Unverified PDF.js asset: " + name)
    return data


@lru_cache(maxsize=1)
def bundle():
    """A missing or modified reader must not block a daily job update."""
    try:
        files = {k: verified(k) for k in DIGESTS}
    except (OSError, ValueError):
        return "null"

    def packed(name):
        raw = gzip.compress(files[name], compresslevel=6, mtime=0)
        return base64.b64encode(raw).decode("ascii")

    return json.dumps(dict(version=VERSION, display=packed("pdf.min.mjs"),
                           worker=packed("pdf.worker.min.mjs"),
                           license=files["LICENSE"].decode("utf-8")),
                      separators=(",", ":")).replace("<", r"\u003c")
