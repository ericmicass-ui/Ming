"""F1 + security regression tests: trusted Host / Origin handling and "no secrets over HTTP"."""
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

import app as speakmate  # noqa: E402
import desktop  # noqa: E402
from app import app  # noqa: E402


class _TempDbCase(unittest.TestCase):
    def setUp(self):
        speakmate.limiter.enabled = False
        self.tmp = tempfile.TemporaryDirectory()
        self._old = os.environ.get("SPEAKMATE_DB")
        os.environ["SPEAKMATE_DB"] = os.path.join(self.tmp.name, "speakmate.db")
        speakmate._store = None
        self.client = app.test_client()

    def tearDown(self):
        speakmate._store = None
        if self._old is None:
            os.environ.pop("SPEAKMATE_DB", None)
        else:
            os.environ["SPEAKMATE_DB"] = self._old
        self.tmp.cleanup()

    def stored(self):
        return speakmate.get_store().all()


class TrustedHostTests(_TempDbCase):
    def get(self, host, path="/api/health"):
        response = self.client.get(path, headers={"Host": host})
        self.addCleanup(response.close)  # static files are streamed; close them so no file handle leaks
        return response

    def test_config_lists_exactly_the_local_hosts(self):
        self.assertEqual(app.config["TRUSTED_HOSTS"], ["127.0.0.1", "localhost"])

    def test_loopback_ip_is_served(self):
        self.assertEqual(self.get("127.0.0.1:5000").status_code, 200)

    def test_localhost_is_served(self):
        self.assertEqual(self.get("localhost:5000").status_code, 200)

    def test_any_port_is_fine_for_local_hosts(self):
        # PORT in .env and desktop.py's free-port fallback must keep working.
        for host in ("127.0.0.1", "localhost", "127.0.0.1:8123", "localhost:49321"):
            self.assertEqual(self.get(host).status_code, 200, host)

    def test_untrusted_host_is_rejected_with_400(self):
        response = self.get("evil.example:5000")
        self.assertEqual(response.status_code, 400)
        self.assertNotIn(b"configured", response.data, "no application data in the rejection")

    def test_look_alike_hosts_are_rejected(self):
        for host in ("127.0.0.1.evil.example", "localhost.evil.example:5000", "evil127.0.0.1", "0.0.0.0:5000",
                     "192.168.1.20:5000", "[::1]:5000", "example.com"):
            self.assertEqual(self.get(host).status_code, 400, host)

    def test_every_route_checks_the_host(self):
        for path in ("/", "/api/storage", "/api/health", "/static/js/storage.js", "/does-not-exist"):
            self.assertEqual(self.get("evil.example:5000", path).status_code, 400, path)
            self.assertNotEqual(self.get("127.0.0.1:5000", path).status_code, 400, path)

    def test_rejected_host_cannot_write_or_read_learner_data(self):
        self.client.post("/api/storage/batch", json={"set": {"speakmate_theme": "dark"}})
        write = self.client.post("/api/storage/batch", json={"set": {"speakmate_theme": "light"}},
                                 headers={"Host": "evil.example:5000"})
        self.assertEqual(write.status_code, 400)
        self.assertEqual(self.stored(), {"speakmate_theme": "dark"}, "nothing was written")
        read = self.get("evil.example:5000", "/api/storage")
        self.assertEqual(read.status_code, 400)
        self.assertNotIn(b"dark", read.data, "stored data is not leaked to an untrusted host")

    def test_rejected_host_cannot_reach_the_ai_endpoints(self):
        response = self.client.post("/api/chat", json={"topic": "x", "level": "beginner", "mode": "guided", "action": "start"},
                                    headers={"Host": "evil.example:5000"})
        self.assertEqual(response.status_code, 400)

    def test_real_server_checks_the_host_header(self):
        """Through a real socket and werkzeug server (how PyWebView and browsers connect), not the test client."""
        port = desktop.pick_port(5000 + os.getpid() % 2000)
        server = desktop.EmbeddedServer(app, port).start()
        try:
            def status(host):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.putrequest("GET", "/api/health", skip_host=True)
                conn.putheader("Host", host)
                conn.endheaders()
                try:
                    return conn.getresponse().status
                finally:
                    conn.close()

            self.assertEqual(status(f"127.0.0.1:{port}"), 200)
            self.assertEqual(status(f"localhost:{port}"), 200)
            self.assertEqual(status(f"evil.example:{port}"), 400)
            self.assertEqual(status("evil.example"), 400)
        finally:
            server.stop()


class OriginTests(_TempDbCase):
    """Origin check: defence in depth against other web pages calling the local API from the person's browser."""

    def test_foreign_origin_is_refused_on_api_routes(self):
        for method, path in (("get", "/api/health"), ("get", "/api/storage"), ("post", "/api/storage/batch"), ("post", "/api/chat")):
            response = getattr(self.client, method)(path, headers={"Origin": "https://evil.example"})
            self.assertEqual(response.status_code, 403, f"{method} {path}")
            self.assertIn("error", response.get_json())

    def test_foreign_origin_cannot_write(self):
        response = self.client.post("/api/storage/batch", json={"set": {"speakmate_theme": "dark"}},
                                    headers={"Origin": "https://evil.example"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.stored(), {})

    def test_look_alike_and_opaque_origins_are_refused(self):
        for origin in ("http://127.0.0.1.evil.example", "http://localhost.evil.example:5000", "null", "file://", "ftp://127.0.0.1",
                       "https://evil.example@127.0.0.1.evil.example", "garbage"):
            response = self.client.get("/api/health", headers={"Origin": origin})
            self.assertEqual(response.status_code, 403, origin)

    def test_local_origins_are_not_affected(self):
        # Same-origin page of the server, PyWebView, the Vite dev server (5173 -> 5000) and the fallback desktop ports.
        for origin in ("http://127.0.0.1:5000", "http://localhost:5000", "http://127.0.0.1:5173", "http://localhost:49321",
                       "http://127.0.0.1", "HTTP://LOCALHOST:5000"):
            self.assertEqual(self.client.get("/api/health", headers={"Origin": origin}).status_code, 200, origin)
            ok = self.client.post("/api/storage/batch", json={"set": {"speakmate_theme": "dark"}}, headers={"Origin": origin})
            self.assertEqual(ok.status_code, 200, origin)

    def test_requests_without_origin_are_not_affected(self):
        # urllib in desktop.is_speakmate, curl, PyWebView navigation and same-origin GETs send no Origin header.
        self.assertEqual(self.client.get("/api/health").status_code, 200)
        self.assertEqual(self.client.post("/api/storage/batch", json={"set": {"speakmate_theme": "dark"}}).status_code, 200)

    def test_pages_and_assets_are_not_origin_checked(self):
        response = self.client.get("/", headers={"Origin": "https://other.example"})
        self.addCleanup(response.close)
        self.assertEqual(response.status_code, 200)

    def test_desktop_health_probe_still_recognises_the_server(self):
        port = desktop.pick_port(6000 + os.getpid() % 2000)
        server = desktop.EmbeddedServer(app, port).start()
        try:
            self.assertTrue(desktop.is_speakmate(port))
        finally:
            server.stop()


_LEAK_PROBE = r'''
import http.client, json, sys, threading
sys.path.insert(0, ".")
import app as speakmate
from werkzeug.serving import make_server

server = make_server("127.0.0.1", 0, speakmate.app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
port = server.server_port
paths = json.loads(sys.argv[1])
out = {}
for path in paths:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.putrequest("GET", path, skip_host=True, skip_accept_encoding=True)
    conn.putheader("Host", f"127.0.0.1:{port}")
    conn.endheaders()
    resp = conn.getresponse()
    out[path] = [resp.status, resp.read().decode("utf-8", "replace")]
    conn.close()
# the API itself must not echo the key either
for path in ("/api/health", "/api/storage"):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request("GET", path)
    resp = conn.getresponse()
    out[path] = [resp.status, resp.read().decode("utf-8", "replace")]
    conn.close()
server.shutdown()
print(json.dumps(out))
'''


class NoSecretsOverHttpTests(unittest.TestCase):
    """A throw-away copy of the project holds a canary .env and canary database; no URL may return them."""

    CANARY_KEY = "sk-CANARY-DO-NOT-LEAK-123456"
    CANARY_DB = "CANARY-LEARNER-DATABASE-CONTENT"

    PATHS = [
        "/.env", "/static/.env", "/static/../.env", "/static/%2e%2e/.env", "/static/..%2f.env", "/static/js/../../.env",
        "/%2e%2e/.env", "/data/speakmate.db", "/static/../data/speakmate.db", "/static/%2e%2e/data/speakmate.db",
        "/static/..%2fdata%2fspeakmate.db", "/speakmate.db", "/data/speakmate.db-wal", "/app.py", "/db.py", "/static/../app.py",
        "/.env.example", "/static//etc/passwd", "/static/%00.env",
    ]

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.proj = os.path.join(self.tmp.name, "proj")
        os.makedirs(os.path.join(self.proj, "static", "js"))
        os.makedirs(os.path.join(self.proj, "data"))
        for name in ("app.py", "db.py", "paths.py", "prompts.py"):
            shutil.copy(os.path.join(ROOT, name), self.proj)
        with open(os.path.join(self.proj, "static", "js", "ok.js"), "w", encoding="utf-8") as f:
            f.write("// public asset")
        with open(os.path.join(self.proj, ".env"), "w", encoding="utf-8") as f:
            f.write(f"DEEPSEEK_API_KEY={self.CANARY_KEY}\n")
        with open(os.path.join(self.proj, "data", "speakmate.db"), "w", encoding="utf-8") as f:
            f.write(self.CANARY_DB)

    def tearDown(self):
        self.tmp.cleanup()

    def probe(self):
        env = {k: v for k, v in os.environ.items() if k not in ("SPEAKMATE_DB", "SPEAKMATE_HOME", "DEEPSEEK_API_KEY")}
        env["SPEAKMATE_DB"] = os.path.join(self.proj, "data", "real-test.db")
        result = subprocess.run([sys.executable, "-c", _LEAK_PROBE, json.dumps(self.PATHS + ["/static/js/ok.js"])],
                                cwd=self.proj, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout.strip().splitlines()[-1])

    def test_env_and_database_are_never_served(self):
        out = self.probe()
        self.assertEqual(out["/static/js/ok.js"][0], 200, "sanity: real static assets are still served")
        for path in self.PATHS:
            status, body = out[path]
            self.assertNotEqual(status, 200, path)
            self.assertNotIn(self.CANARY_KEY, body, path)
            self.assertNotIn(self.CANARY_DB, body, path)

    def test_api_responses_do_not_contain_the_api_key(self):
        out = self.probe()
        for path in ("/api/health", "/api/storage"):
            self.assertEqual(out[path][0], 200)
            self.assertNotIn(self.CANARY_KEY, out[path][1], path)
        self.assertEqual(json.loads(out["/api/health"][1])["configured"], True, "the .env canary really was loaded")


if __name__ == "__main__":
    unittest.main()
