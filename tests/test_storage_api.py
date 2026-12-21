import json
import os
import tempfile
import threading
import unittest

import app as speakmate
from app import app


class StorageApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, "nested", "speakmate.db")
        self._old = os.environ.get("SPEAKMATE_DB")
        os.environ["SPEAKMATE_DB"] = self.db
        speakmate._store = None
        self.client = app.test_client()

    def tearDown(self):
        speakmate._store = None
        if self._old is None:
            os.environ.pop("SPEAKMATE_DB", None)
        else:
            os.environ["SPEAKMATE_DB"] = self._old
        self.tmp.cleanup()

    def put(self, to_set=None, to_remove=None):
        return self.client.post("/api/storage/batch", json={"set": to_set or {}, "remove": to_remove or []})

    def test_empty_database_reads_as_empty_and_creates_file(self):
        response = self.client.get("/api/storage")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"items": {}})
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.assertTrue(os.path.isfile(self.db))

    def test_roundtrip_overwrite_and_remove(self):
        self.assertEqual(self.put({"speakmate_v2": "{\"a\":1}", "speakmate_theme": "dark"}).status_code, 200)
        self.assertEqual(self.client.get("/api/storage").get_json()["items"],
                         {"speakmate_v2": "{\"a\":1}", "speakmate_theme": "dark"})
        self.put({"speakmate_v2": "{\"a\":2}"}, ["speakmate_theme"])
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {"speakmate_v2": "{\"a\":2}"})

    def test_unicode_survives(self):
        text = "{\"zh\":\"没关系 😀\"}"
        self.put({"speakmate_sessions": text})
        self.assertEqual(self.client.get("/api/storage").get_json()["items"]["speakmate_sessions"], text)

    def test_data_survives_a_server_restart(self):
        self.put({"speakmate_sessions": "[1,2,3]"})
        speakmate._store = None  # a fresh process opens the same file
        self.assertEqual(self.client.get("/api/storage").get_json()["items"]["speakmate_sessions"], "[1,2,3]")

    def test_unknown_key_is_rejected_and_nothing_is_written(self):
        response = self.put({"speakmate_v2": "ok", "../etc/passwd": "x"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {})

    def test_write_is_atomic_when_one_entry_is_invalid(self):
        self.put({"speakmate_v2": "old"})
        response = self.put({"speakmate_v2": "new", "speakmate_sessions": 123})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {"speakmate_v2": "old"})

    def test_bad_shapes_are_400_json(self):
        for body in ("nope", [], {"set": []}, {"set": {}, "remove": "speakmate_v2"}, {"set": {}, "remove": [1]}):
            r = self.client.post("/api/storage/batch", json=body) if not isinstance(body, str) \
                else self.client.post("/api/storage/batch", data=body, content_type="text/plain")
            self.assertEqual(r.status_code, 400, body)
            self.assertIn("error", r.get_json())

    def test_value_over_the_limit_is_rejected(self):
        import db
        old = db.MAX_VALUE_BYTES
        db.MAX_VALUE_BYTES = 1000
        try:
            self.assertEqual(self.put({"speakmate_sessions": "x" * 2000}).status_code, 400)
        finally:
            db.MAX_VALUE_BYTES = old

    def test_large_payload_is_accepted_above_the_ai_endpoint_limit(self):
        big = "x" * (2 * 1024 * 1024)  # well over the 320 KB cap used by /api/chat
        self.assertEqual(self.put({"speakmate_sessions": big}).status_code, 200)
        self.assertEqual(len(self.client.get("/api/storage").get_json()["items"]["speakmate_sessions"]), len(big))

    # ---- F3: the limit is counted in UTF-8 BYTES, exactly like the browser does (static/js/storage.js) ----

    def put_raw(self, to_set):
        """Send the body the way a browser does: JSON.stringify keeps non-ASCII characters as raw UTF-8."""
        body = json.dumps({"set": to_set, "remove": []}, ensure_ascii=False).encode("utf-8")
        return self.client.post("/api/storage/batch", data=body, content_type="application/json")

    def test_limit_is_30_mib_of_bytes(self):
        import db
        self.assertEqual(db.MAX_VALUE_BYTES, 30 * 1024 * 1024)

    def test_ascii_value_at_exactly_the_limit_is_saved_and_one_byte_more_is_refused(self):
        import db
        ok = self.put_raw({"speakmate_sessions": "x" * db.MAX_VALUE_BYTES})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(len(self.client.get("/api/storage").get_json()["items"]["speakmate_sessions"]), db.MAX_VALUE_BYTES)
        refused = self.put_raw({"speakmate_theme": "x" * (db.MAX_VALUE_BYTES + 1)})
        self.assertEqual(refused.status_code, 400)
        self.assertIn("error", refused.get_json())
        self.assertNotIn("speakmate_theme", self.client.get("/api/storage").get_json()["items"])

    def test_chinese_value_is_measured_in_bytes_not_characters(self):
        import db
        exact = "中" * (db.MAX_VALUE_BYTES // 3)          # 10 Mi characters = exactly 30 MiB
        self.assertEqual(len(exact.encode("utf-8")), db.MAX_VALUE_BYTES)
        self.assertEqual(self.put_raw({"speakmate_sessions": exact}).status_code, 200)
        over = "中" * (db.MAX_VALUE_BYTES // 3 + 1)       # far fewer characters than the old 20 Mi limit, but 3 bytes over
        self.assertLess(len(over), 20 * 1024 * 1024)
        refused = self.put_raw({"speakmate_theme": over})
        self.assertEqual(refused.status_code, 400)
        self.assertNotIn("speakmate_theme", self.client.get("/api/storage").get_json()["items"])

    def test_mixed_multibyte_text_survives_a_roundtrip(self):
        text = json.dumps({"zh": "你好，世界", "emoji": "😀", "é": "café"}, ensure_ascii=False)
        self.assertEqual(self.put_raw({"speakmate_v2": text}).status_code, 200)
        self.assertEqual(self.client.get("/api/storage").get_json()["items"]["speakmate_v2"], text)

    def test_an_oversize_value_is_refused_even_though_the_body_is_under_the_body_limit(self):
        # Raising the request-body cap must never let an over-long single value through.
        import db
        value = "x" * (db.MAX_VALUE_BYTES + 1)
        body_size = len(json.dumps({"set": {"speakmate_v2": value}}))
        self.assertLess(body_size, speakmate.STORAGE_BATCH_MAX_BODY_BYTES)
        self.assertEqual(self.put({"speakmate_v2": value}).status_code, 400)
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {})

    def test_two_full_size_values_fit_in_one_request(self):
        # The old cap (2 x 30 MiB) was smaller than two full values plus JSON overhead.
        import db
        a, b = "a" * db.MAX_VALUE_BYTES, "b" * db.MAX_VALUE_BYTES
        self.assertEqual(self.put_raw({"speakmate_v2": a, "speakmate_sessions": b}).status_code, 200)
        items = self.client.get("/api/storage").get_json()["items"]
        self.assertEqual((len(items["speakmate_v2"]), len(items["speakmate_sessions"])), (db.MAX_VALUE_BYTES, db.MAX_VALUE_BYTES))

    def test_a_full_size_value_made_of_json_escapes_still_fits(self):
        # Values are stringified JSON, so the outer JSON.stringify can double every quote / backslash.
        import db
        value = '"' * db.MAX_VALUE_BYTES
        body = json.dumps({"set": {"speakmate_sessions": value}}).encode("utf-8")
        self.assertGreater(len(body), 2 * db.MAX_VALUE_BYTES - 1024)
        response = self.client.post("/api/storage/batch", data=body, content_type="application/json")
        self.assertEqual(response.status_code, 200)

    def test_body_limit_covers_every_whitelisted_key_at_full_size(self):
        import db
        worst_case = len(db.ALLOWED_KEYS) * (2 * db.MAX_VALUE_BYTES)   # five keys, each doubled by JSON escaping
        self.assertGreaterEqual(speakmate.STORAGE_BATCH_MAX_BODY_BYTES, worst_case)
        self.assertGreater(speakmate.STORAGE_BATCH_MAX_BODY_BYTES, 2 * db.MAX_VALUE_BYTES, "larger than the old 60 MiB cap")
        # ...but it is still a real ceiling, not "unlimited"
        self.assertLess(speakmate.STORAGE_BATCH_MAX_BODY_BYTES, 400 * 1024 * 1024)

    def test_body_over_the_cap_is_413_json_and_writes_nothing(self):
        old = speakmate.STORAGE_BATCH_MAX_BODY_BYTES
        speakmate.STORAGE_BATCH_MAX_BODY_BYTES = 1000
        try:
            response = self.put({"speakmate_sessions": "x" * 2000})
        finally:
            speakmate.STORAGE_BATCH_MAX_BODY_BYTES = old
        self.assertEqual(response.status_code, 413)
        self.assertIn("error", response.get_json())
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {})

    def test_text_that_cannot_be_encoded_is_a_clean_400_not_a_500(self):
        # A lone surrogate is not valid UTF-8. A 500 would be retried by the browser forever; a 400 is final.
        response = self.client.post("/api/storage/batch", data='{"set": {"speakmate_theme": "\\ud800"}}', content_type="application/json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("error", response.get_json())
        self.assertEqual(self.client.get("/api/storage").get_json()["items"], {})

    def test_ai_endpoints_keep_their_small_body_limit(self):
        r = self.client.post("/api/chat", data="x" * (400 * 1024), content_type="application/json")
        self.assertEqual(r.status_code, 413)

    def test_wrong_method_is_json_405(self):
        r = self.client.put("/api/storage")
        self.assertEqual(r.status_code, 405)
        self.assertIn("error", r.get_json())

    def test_concurrent_writers_do_not_corrupt_or_lock(self):
        errors = []

        def worker(i):
            try:
                for n in range(15):
                    r = app.test_client().post("/api/storage/batch", json={"set": {"speakmate_v2": f"{i}-{n}"}})
                    if r.status_code != 200:
                        errors.append(r.status_code)
            except Exception as exc:  # pragma: no cover
                errors.append(repr(exc))

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(errors, [])
        self.assertRegex(self.client.get("/api/storage").get_json()["items"]["speakmate_v2"], r"^\d-14$")


if __name__ == "__main__":
    unittest.main()
