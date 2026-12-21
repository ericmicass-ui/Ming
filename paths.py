"""Where SpeakMate finds its files, in source checkouts and in a PyInstaller bundle.

Source checkout (dev, start_windows.bat, start.sh): everything stays in the project folder, exactly as before.
Frozen (PyInstaller EXE): read-only resources (built Vue UI) come from the bundle, while the user's
.env and learner database live in a per-user writable folder, because the install folder may be read-only.
"""
import os
import sys

APP_NAME = "SpeakMate"


def is_frozen():
    return bool(getattr(sys, "frozen", False))


def resource_dir():
    """Folder that holds static/ (the built Vue UI) and prompts."""
    if is_frozen():
        return getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


def user_home_dir():
    """Per-user writable folder for the frozen app: %APPDATA%\\SpeakMate, ~/Library/..., or ~/.local/share/..."""
    override = os.getenv("SPEAKMATE_HOME", "").strip()
    if override:
        return override
    if sys.platform == "win32":
        base = os.getenv("APPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Roaming")
    elif sys.platform == "darwin":
        base = os.path.join(os.path.expanduser("~"), "Library", "Application Support")
    else:
        base = os.getenv("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(base, APP_NAME)


def app_home():
    """Folder for .env and data/. The project folder when running from source, the user folder when frozen."""
    return user_home_dir() if is_frozen() else os.path.dirname(os.path.abspath(__file__))


def env_path():
    return os.path.join(app_home(), ".env")


def default_db_path():
    return os.path.join(app_home(), "data", "speakmate.db")
