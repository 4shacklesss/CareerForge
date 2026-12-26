"""Packaging checks. The production generator must never read private resumes."""
import base64
import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from forge import reader


class ReaderTests(unittest.TestCase):
    def tearDown(self):
        reader.bundle.cache_clear()

    def test_offline_assets_are_pinned_and_lossless(self):
        payload = reader.bundle()
        self.assertNotIn("<", payload)
        info = json.loads(payload)
        self.assertEqual(info["version"], reader.VERSION)
        self.assertIn("Apache License", info["license"])
        self.assertEqual(info["license"].encode(), reader.verified("LICENSE"))
        for key, name in [("display", "pdf.min.mjs"), ("worker", "pdf.worker.min.mjs")]:
            raw = gzip.decompress(base64.b64decode(info[key], validate=True))
            self.assertEqual(raw, reader.verified(name))

    def test_modified_and_missing_readers_fail_closed_without_stopping_the_feed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "pdf.min.mjs").write_bytes(b"untrusted")
            with self.assertRaises(ValueError):
                reader.verified("pdf.min.mjs", root)
        for error in (OSError, ValueError):
            with patch.object(reader, "verified", side_effect=error):
                reader.bundle.cache_clear()
                self.assertEqual(reader.bundle(), "null")
