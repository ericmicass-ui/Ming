import importlib
import json
import os
import socket
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)

import paths  # noqa: E402
import desktop  # noqa: E402


class PathsTests(unittest.TestCase):
    def test_source_checkout_keeps_everything_in_project_folder(self):
        with patch.object(sys, "frozen", False, create=True):
            self.assertEqual(paths.app_home(), os.path.abspath(ROOT))
            self.assertEqual(paths.default_db_path(), os.path.join(os.path.abspath(ROOT), "data", "speakmate.db"))
            self.assertEqual(paths.env_path(), os.path.join(os.path.abspath(ROOT), ".env"))

    def test_frozen_uses_bundle_for_resources_and_user_folder_for_data(self):
        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(sys, "frozen", True, create=True), \
             patch.object(sys, "_MEIPASS", "/bundle", create=True), \
             patch.dict(os.environ, {"SPEAKMATE_HOME": tmp}):
            self.assertEqual(paths.resource_dir(), "/bundle")
            self.assertEqual(paths.default_db_path(), os.path.join(tmp, "data", "speakmate.db"))
            self.assertEqual(paths.env_path(), os.path.join(tmp, ".env"))

    def test_user_home_follows_platform_conventions(self):
        env = {k: v for k, v in os.environ.items() if k != "SPEAKMATE_HOME"}
        with patch.dict(os.environ, {**env, "APPDATA": r"C:\Users\x\AppData\Roaming"}), patch.object(sys, "platform", "win32"):
            self.assertTrue(paths.user_home_dir().endswith("SpeakMate"))
            self.assertIn("AppData", paths.user_home_dir())

    def test_db_env_override_still_wins(self):
        import app as speakmate
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"SPEAKMATE_DB": os.path.join(tmp, "x.db")}):
            self.assertEqual(speakmate.get_store().path, os.path.join(tmp, "x.db"))


class PortTests(unittest.TestCase):
    def test_pick_port_prefers_requested_when_free(self):
        with socket.socket() as s:
            s.bind((desktop.HOST, 0))
            free = s.getsockname()[1]
        self.assertEqual(desktop.pick_port(free), free)

    def test_pick_port_falls_back_when_taken(self):
        with socket.socket() as s:
            s.bind((desktop.HOST, 0))
            s.listen(1)
            taken = s.getsockname()[1]
            other = desktop.pick_port(taken)
            self.assertNotEqual(other, taken)
            self.assertTrue(1 <= other <= 65535)

    def test_read_port_validation(self):
        with patch.dict(os.environ, {"PORT": "abc"}), self.assertRaises(SystemExit):
            desktop.read_port()
        with patch.dict(os.environ, {"PORT": "70000"}), self.assertRaises(SystemExit):
            desktop.read_port()
        with patch.dict(os.environ, {"PORT": "5055"}):
            self.assertEqual(desktop.read_port(), 5055)

    def test_non_speakmate_listener_is_not_mistaken_for_speakmate(self):
        with socket.socket() as s:
            s.bind((desktop.HOST, 0))
            s.listen(1)
            self.assertFalse(desktop.is_speakmate(s.getsockname()[1], timeout=0.3))


class EmbeddedServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        patcher = patch.dict(os.environ, {"SPEAKMATE_DB": os.path.join(self.tmp.name, "t.db")})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_serves_health_then_stops_and_frees_the_port(self):
        import app as speakmate
        port = desktop.pick_port(0 or 5000)
        server = desktop.EmbeddedServer(speakmate.app, port).start()
        try:
            self.assertTrue(desktop.wait_ready(port, timeout=5))
            self.assertTrue(desktop.is_speakmate(port))
        finally:
            server.stop()
        self.assertFalse(desktop.is_speakmate(port, timeout=0.3))
        self.assertTrue(desktop.port_is_free(port))

    def test_main_reuses_running_server_and_does_not_stop_it(self):
        import app as speakmate
        port = desktop.pick_port(5000)
        owner = desktop.EmbeddedServer(speakmate.app, port).start()
        try:
            self.assertTrue(desktop.wait_ready(port, timeout=5))
            opened = []
            with patch.dict(os.environ, {"PORT": str(port)}), \
                 patch.object(desktop, "run_browser", lambda url: opened.append(url)), \
                 patch.object(desktop, "EmbeddedServer", side_effect=AssertionError("must not start a second server")):
                desktop.main(["--browser"])
            self.assertEqual(opened, [f"http://127.0.0.1:{port}/"])
            self.assertTrue(desktop.is_speakmate(port), "window closing must not stop a server it does not own")
        finally:
            owner.stop()

    def test_main_starts_and_stops_its_own_server(self):
        port = desktop.pick_port(5000)
        seen = {}

        def fake_browser(url):
            seen["up"] = desktop.is_speakmate(port)

        with patch.dict(os.environ, {"PORT": str(port)}), patch.object(desktop, "run_browser", fake_browser):
            desktop.main(["--browser"])
        self.assertTrue(seen["up"])
        self.assertFalse(desktop.is_speakmate(port, timeout=0.3))


class SaveBeforeCloseTests(unittest.TestCase):
    def test_returns_immediately_when_nothing_pending(self):
        self.assertTrue(desktop.wait_for_saved(lambda: False, sleep=lambda s: self.fail("should not sleep")))

    def test_waits_until_saved(self):
        answers = iter([True, True, False])
        sleeps = []
        self.assertTrue(desktop.wait_for_saved(lambda: next(answers), sleep=sleeps.append))
        self.assertEqual(len(sleeps), 2)

    def test_gives_up_after_timeout(self):
        now = [0.0]
        def clock(): return now[0]
        def sleep(s): now[0] += s
        self.assertFalse(desktop.wait_for_saved(lambda: True, timeout=1.0, interval=0.25, sleep=sleep, clock=clock))

    def test_probe_failure_does_not_block_closing(self):
        def boom(): raise RuntimeError("window already gone")
        self.assertTrue(desktop.wait_for_saved(boom))


class FakeEvent:
    def __init__(self): self.handlers = []
    def __iadd__(self, fn): self.handlers.append(fn); return self


class WindowTests(unittest.TestCase):
    SAVING = json.dumps({"saving": True, "failed": []})
    SAVED = json.dumps({"saving": False, "failed": []})

    def make_webview(self, answers, confirm=None):
        """answers: what evaluate_js returns, in order (the last one repeats). confirm: create_confirmation_dialog."""
        calls = {"js": [], "dialogs": []}
        window = types.SimpleNamespace(events=types.SimpleNamespace(closing=FakeEvent()))
        queue = list(answers)
        def evaluate_js(code):
            calls["js"].append(code)
            value = queue.pop(0) if len(queue) > 1 else queue[0]
            if isinstance(value, Exception):
                raise value
            return value
        window.evaluate_js = evaluate_js
        def create_confirmation_dialog(title, text):
            calls["dialogs"].append((title, text))
            return confirm
        if confirm is not None:
            window.create_confirmation_dialog = create_confirmation_dialog
        module = types.SimpleNamespace(settings={}, started=False)
        def create_window(title, url, **kw):
            calls.update(title=title, url=url, kw=kw); return window
        module.create_window = create_window
        module.start = lambda: calls.__setitem__("started", True)
        return module, window, calls

    def close(self, module, window):
        desktop.run_window("http://127.0.0.1:5000/", webview_module=module)
        with patch("time.sleep"):
            return window.events.closing.handlers[0]()

    def test_window_enables_downloads_and_guards_closing(self):
        module, window, calls = self.make_webview([self.SAVING, self.SAVED])
        with patch.object(desktop, "wait_for_saved", wraps=desktop.wait_for_saved) as spy:
            desktop.run_window("http://127.0.0.1:5000/", webview_module=module)
            self.assertTrue(calls["started"])
            self.assertTrue(module.settings["ALLOW_DOWNLOADS"])
            self.assertEqual(calls["url"], "http://127.0.0.1:5000/")
            self.assertEqual(len(window.events.closing.handlers), 1)
            with patch("time.sleep"):
                result = window.events.closing.handlers[0]()
        self.assertIsNone(result, "everything saved: the window closes")
        self.assertTrue(spy.called)
        self.assertTrue(all("saveState" in js for js in calls["js"]))
        # two polls while the write was in flight, plus one final look for refused values
        self.assertEqual(len(calls["js"]), 3, "polled until the pending write finished")
        self.assertEqual(calls["dialogs"], [], "no warning when nothing is lost")

    def test_permanently_refused_data_is_not_reported_as_saved(self):
        refused = json.dumps({"saving": False, "failed": ["speakmate_sessions"]})
        module, window, calls = self.make_webview([refused], confirm=False)
        self.assertIs(self.close(module, window), False, "person cancelled: keep the window open")
        self.assertEqual(len(calls["dialogs"]), 1)
        self.assertEqual(calls["dialogs"][0][0], desktop.UNSAVED_TITLE)

    def test_person_may_close_anyway_after_the_warning(self):
        refused = json.dumps({"saving": False, "failed": ["speakmate_v2"]})
        module, window, calls = self.make_webview([refused], confirm=True)
        self.assertIsNone(self.close(module, window))
        self.assertEqual(len(calls["dialogs"]), 1)

    def test_writes_still_failing_after_the_wait_are_not_reported_as_saved(self):
        module, window, calls = self.make_webview([self.SAVING], confirm=False)
        now = [0.0]
        def clock(): return now[0]
        def sleep(s): now[0] += s
        desktop.run_window("http://127.0.0.1:5000/", webview_module=module)
        real = desktop.wait_for_saved
        with patch.object(desktop, "wait_for_saved", lambda fn: real(fn, timeout=1.0, interval=0.25, sleep=sleep, clock=clock)):
            result = window.events.closing.handlers[0]()
        self.assertIs(result, False)
        self.assertEqual(len(calls["dialogs"]), 1)

    def test_page_already_gone_never_traps_the_person(self):
        module, window, calls = self.make_webview([RuntimeError("window already gone")], confirm=False)
        self.assertIsNone(self.close(module, window))
        self.assertEqual(calls["dialogs"], [])

    def test_broken_dialog_does_not_trap_the_person(self):
        refused = json.dumps({"saving": False, "failed": ["speakmate_v2"]})
        module, window, calls = self.make_webview([refused])  # window has no create_confirmation_dialog at all
        self.assertIsNone(self.close(module, window))

    def test_parse_save_state_accepts_json_text_dicts_and_garbage(self):
        self.assertEqual(desktop.parse_save_state('{"saving": true, "failed": ["a"]}'), {"saving": True, "failed": ["a"]})
        self.assertEqual(desktop.parse_save_state({"saving": False, "failed": []}), {"saving": False, "failed": []})
        self.assertEqual(desktop.parse_save_state(None), {"saving": False, "failed": []})
        self.assertEqual(desktop.parse_save_state({"saving": 1, "failed": "x"}), {"saving": True, "failed": []})


class EnvTemplateTests(unittest.TestCase):
    def test_not_created_in_source_checkout(self):
        with patch.object(sys, "frozen", False, create=True):
            self.assertIsNone(desktop.ensure_env_template())

    def test_created_once_when_frozen_and_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(sys, "frozen", True, create=True), patch.dict(os.environ, {"SPEAKMATE_HOME": tmp}):
            path = desktop.ensure_env_template()
            self.assertEqual(path, os.path.join(tmp, ".env"))
            with open(path, encoding="utf-8") as f:
                self.assertIn("DEEPSEEK_API_KEY", f.read())
            with open(path, "w", encoding="utf-8") as f:
                f.write("DEEPSEEK_API_KEY=sk-mine\n")
            self.assertIsNone(desktop.ensure_env_template())
            with open(path, encoding="utf-8") as f:
                self.assertEqual(f.read(), "DEEPSEEK_API_KEY=sk-mine\n")


if __name__ == "__main__":
    unittest.main()
