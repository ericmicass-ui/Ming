"""SpeakMate desktop window: runs the Flask app in-process on localhost and shows it in a native PyWebView window.

    python desktop.py            # needs: pip install -r requirements-desktop.txt
    python desktop.py --browser  # no PyWebView: open the system browser instead (same server, same data)

Design notes
- The server only ever listens on 127.0.0.1. If a SpeakMate server is already running on the chosen port
  (e.g. start_windows.bat), the window reuses it and does NOT shut it down on close.
- Learner data is written in the background (see static/js/storage.js). Before the window really closes we
  wait (bounded) for pending writes, because a native window has no "leave this page?" prompt like a browser.
"""
import json
import os
import socket
import sys
import threading
import time
import urllib.request

import paths

HOST = "127.0.0.1"
WINDOW_TITLE = "SpeakMate · AI 英语口语陪练"
SAVE_WAIT_SECONDS = 5.0

ENV_TEMPLATE = (
    "DEEPSEEK_API_KEY=在这里填写你的DeepSeek_API_Key\n"
    "DEEPSEEK_BASE_URL=https://api.deepseek.com\n"
    "DEEPSEEK_MODEL=deepseek-chat\n"
    "PORT=5000\n"
)


def read_port(default=5000):
    raw = os.getenv("PORT", "").strip()
    if not raw:
        return default
    try:
        port = int(raw)
    except ValueError:
        raise SystemExit("PORT in .env must be a number, for example PORT=5000")
    if not 1 <= port <= 65535:
        raise SystemExit("PORT in .env must be between 1 and 65535")
    return port


def port_is_free(port, host=HOST):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind((host, port))
        except OSError:
            return False
    return True


def pick_port(preferred):
    """The preferred port if free, otherwise any free port chosen by the OS."""
    if port_is_free(preferred):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((HOST, 0))
        return s.getsockname()[1]


def is_speakmate(port, timeout=1.0):
    """True if a SpeakMate server answers /api/health on this port."""
    try:
        with urllib.request.urlopen(f"http://{HOST}:{port}/api/health", timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data.get("ok") is True and "configured" in data and "model" in data
    except Exception:
        return False


def wait_ready(port, timeout=15.0, interval=0.1):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if is_speakmate(port):
            return True
        time.sleep(interval)
    return False


class EmbeddedServer:
    """Flask served by werkzeug in a background thread, so it can be shut down when the window closes."""

    def __init__(self, flask_app, port, host=HOST):
        from werkzeug.serving import make_server
        self.port = port
        self._server = make_server(host, port, flask_app, threaded=True)
        self._thread = threading.Thread(target=self._server.serve_forever, name="speakmate-server", daemon=True)

    def start(self):
        self._thread.start()
        return self

    def stop(self):
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)


def ensure_env_template():
    """Frozen app only: create a .env template in the user folder so the person has something to fill in."""
    if not paths.is_frozen():
        return None
    path = paths.env_path()
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(ENV_TEMPLATE)
        return path
    return None


def wait_for_saved(has_pending, timeout=SAVE_WAIT_SECONDS, interval=0.1, sleep=time.sleep, clock=time.monotonic):
    """Poll has_pending() until it is False. Returns True if everything was saved, False if we gave up.
    A failing probe (page already gone) counts as 'nothing to wait for'."""
    deadline = clock() + timeout
    while True:
        try:
            if not has_pending():
                return True
        except Exception:
            return True
        if clock() >= deadline:
            return False
        sleep(interval)


def parse_save_state(raw):
    """Normalise the page's saveState() answer to {"saving": bool, "failed": list}."""
    if isinstance(raw, str):
        raw = json.loads(raw)
    if not isinstance(raw, dict):
        return {"saving": False, "failed": []}
    failed = raw.get("failed")
    return {"saving": bool(raw.get("saving")), "failed": failed if isinstance(failed, list) else []}


UNSAVED_TITLE = "数据尚未保存"
UNSAVED_MESSAGE = (
    "还有练习数据没有保存到本地数据库（数据库暂时写不进去，或服务器拒绝了这次写入）。\n\n"
    "现在关闭窗口会丢失这部分数据。是否仍要关闭？\n"
    "选“取消”可返回程序，先在设置里导出完整备份。"
)


def closing_is_safe(is_saving, probe, confirm, wait=None):
    """Decide whether the window may close without losing data.

    Waits (bounded) for background writes. Only if EVERYTHING reached the database do we close silently.
    If writes are still failing after the wait, or the server permanently refused some value, the data is NOT
    saved: ask the person instead of pretending it was. A probe/dialog failure (page already gone) never traps them.
    """
    saved = (wait or wait_for_saved)(is_saving)
    try:
        failed = probe()["failed"]
    except Exception:
        failed = []
    if saved and not failed:
        return True
    try:
        return bool(confirm(UNSAVED_TITLE, UNSAVED_MESSAGE))
    except Exception:
        return True


def run_window(url, webview_module=None):
    """Show the app in a native window and block until it is closed."""
    webview = webview_module
    if webview is None:
        import webview  # noqa: PLC0415  (optional dependency, only needed here)
    try:
        webview.settings["ALLOW_DOWNLOADS"] = True  # "export backup" / CSV use <a download>
    except Exception:
        pass
    window = webview.create_window(WINDOW_TITLE, url, width=1180, height=820, min_size=(900, 640), text_select=True)

    def probe():
        """{"saving": bool, "failed": [keys]} from the page; raises if the page is already gone."""
        raw = window.evaluate_js(
            "JSON.stringify(window.SpeakMateStorage ? window.SpeakMateStorage.saveState() : {saving:false,failed:[]})")
        return parse_save_state(raw)

    def is_saving():
        return probe()["saving"]

    def on_closing():
        # Runs on pywebview's thread before the window is destroyed; returning None lets it close,
        # returning False keeps the window open.
        if closing_is_safe(is_saving, probe, lambda title, text: window.create_confirmation_dialog(title, text)):
            return None
        return False

    window.events.closing += on_closing
    webview.start()


def run_browser(url):
    import webbrowser
    webbrowser.open(url)
    print(f"SpeakMate is running at {url}  (press Ctrl+C to quit)")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    use_browser = "--browser" in argv
    created = ensure_env_template()
    if created:
        print(f"Created {created} - open it and fill in DEEPSEEK_API_KEY.")

    import app as speakmate  # imported after paths/.env are settled; reads .env at import time

    preferred = read_port()
    server = None
    if is_speakmate(preferred):
        port = preferred  # reuse the running server; we do not own it
    else:
        port = pick_port(preferred)
        server = EmbeddedServer(speakmate.app, port).start()
        if not wait_ready(port):
            server.stop()
            raise SystemExit("SpeakMate server did not start in time.")
    url = f"http://{HOST}:{port}/"
    try:
        if use_browser:
            run_browser(url)
        else:
            try:
                import webview  # noqa: F401
            except ImportError:
                print("PyWebView is not installed (pip install -r requirements-desktop.txt); opening the browser instead.")
                run_browser(url)
            else:
                run_window(url)
    finally:
        if server is not None:
            server.stop()


if __name__ == "__main__":
    main()
