import os
import json
import threading
import webbrowser
import requests
from urllib.parse import urlsplit
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from prompts import make_system_prompt, INTERVIEW_SUMMARY_EXTRA
from db import KVStore, StoreError, ALLOWED_KEYS, STORAGE_BATCH_MAX_BODY_BYTES
import paths

BASE_DIR = paths.resource_dir()  # where static/ lives (the PyInstaller bundle when frozen)
load_dotenv(paths.env_path())

app = Flask(__name__)
# DNS-rebinding defence: the server only listens on 127.0.0.1, but a malicious web page could still point its own
# domain at 127.0.0.1 and talk to us from the victim's browser. Werkzeug answers 400 for any Host header that is not
# listed here (the port is ignored, so the PORT setting and desktop.py's free-port fallback keep working).
TRUSTED_LOCAL_HOSTS = ["127.0.0.1", "localhost"]
app.config["TRUSTED_HOSTS"] = list(TRUSTED_LOCAL_HOSTS)
# A summary request may carry 80 messages of up to 3000 characters each (CJK text is 3 bytes/char in UTF-8).
app.config["MAX_CONTENT_LENGTH"] = 320 * 1024
limiter = Limiter(get_remote_address, app=app, default_limits=[], storage_uri="memory://")

API_KEY = os.getenv("DEEPSEEK_API_KEY", "").strip()
BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat").strip()

# Learner data lives in SQLite (see db.py). SPEAKMATE_DB overrides the location (used by tests).
_store = None
_store_lock = threading.Lock()


def get_store():
    global _store
    path = os.getenv("SPEAKMATE_DB", "").strip() or paths.default_db_path()
    with _store_lock:
        if _store is None or _store.path != path:
            _store = KVStore(path)
        return _store


LEVELS = {
    "beginner": "A2 beginner: use very common words, short sentences, one idea at a time. Avoid idioms unless explaining them.",
    "intermediate": "B1 intermediate: use natural everyday English, moderately short sentences and useful collocations.",
    "advanced": "B2 upper-intermediate: use fluent natural English, varied sentence structures and occasional common idioms."
}
MODES = {
    "guided": "Chinese-assisted mode. Explain important points briefly in Chinese. The learner may answer in Chinese.",
    "immersion": "English immersion mode. Keep the roleplay in English and set ai_zh to an empty string. Chinese translations should stay hidden unless the learner explicitly asks for help.",
    "interview": "Interview practice mode. Act as a realistic Australian employer/recruiter. Ask one interview question at a time and react naturally to the answer."
}

def clean_text(value, limit=3000):
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]

def is_choice(value, options):
    """True only for a string that is a key of `options` (a list/dict value would make `in` raise TypeError)."""
    return isinstance(value, str) and value in options


class AIFormatError(ValueError):
    """The model replied, but not with usable JSON."""


def call_deepseek(messages, action="reply"):
    if not API_KEY:
        raise ValueError("还没有配置 DeepSeek API Key。请检查项目根目录的 .env 文件。")
    payload = {
        "model": MODEL,
        "messages": messages,
        "stream": False,
        "temperature": 0.65,
        "max_tokens": {"start": 450, "hint": 500, "reply": 1100, "summary": 1400, "tutor": 1600}.get(action, 1100),
        "response_format": {"type": "json_object"}
    }
    try:
        response = requests.post(
            f"{BASE_URL}/chat/completions",
            headers={"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"},
            json=payload,
            timeout=(10, 60)
        )
    except requests.Timeout:
        raise ValueError("连接 DeepSeek 超时。请检查网络后重试。")
    except requests.RequestException:
        raise ValueError("无法连接 DeepSeek API。请检查网络连接和 API 地址。")

    if response.status_code == 401:
        raise ValueError("API Key 无效或已失效，请检查 .env 配置。")
    if response.status_code == 402:
        raise ValueError("API 账户余额或可用额度不足。")
    if response.status_code == 429:
        raise ValueError("请求过于频繁，请稍后再试。")
    if response.status_code >= 500:
        raise ValueError("DeepSeek 服务暂时异常，请稍后重试。")
    if not response.ok:
        # Avoid exposing provider response bodies, which may contain sensitive diagnostics.
        raise ValueError(f"DeepSeek API 请求失败（HTTP {response.status_code}）。请检查模型名称和 API 配置。")

    try:
        choice = response.json()["choices"][0]
        content = choice["message"]["content"]
        if isinstance(content, list):
            content = "".join(
                part.get("text", "") for part in content
                if isinstance(part, dict) and isinstance(part.get("text"), str)
            )
        if not isinstance(content, str) or not content.strip():
            raise AIFormatError("AI 没有返回有效内容，请重试。")

        raw = content.strip()
        # Some compatible gateways return JSON wrapped in Markdown fences or extra prose.
        candidates = [raw]
        unfenced = raw.replace("```json", "```").strip()
        if unfenced.startswith("```") and unfenced.endswith("```"):
            candidates.append(unfenced[3:-3].strip())
        left, right = raw.find("{"), raw.rfind("}")
        if left >= 0 and right > left:
            candidates.append(raw[left:right + 1])

        data = None
        for candidate in candidates:
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict):
                    data = parsed
                    break
            except (ValueError, TypeError):
                continue

        # The tutor is conversational: if an upstream-compatible model ignores JSON mode,
        # preserve its useful plain-text answer instead of showing a format error.
        if data is None and action == "tutor":
            data = {"answer": raw}
        if data is None:
            if choice.get("finish_reason") == "length":
                raise AIFormatError("AI 回复内容过长而被截断，请缩短问题后重试。")
            raise AIFormatError("AI 返回格式暂时无法识别，请重新发送。")
        if choice.get("finish_reason") == "length" and action != "tutor":
            raise AIFormatError("AI 回复内容过长而被截断，请重试。")
    except AIFormatError:
        raise
    except (ValueError, KeyError, IndexError, TypeError):
        raise AIFormatError("AI 返回格式暂时无法识别，请重新发送。")
    if not isinstance(data, dict):
        raise AIFormatError("AI 返回的数据格式不正确，请重试。")
    return data


def normalize_phrases(items):
    out, seen = [], set()
    for x in items if isinstance(items, list) else []:
        if isinstance(x, str):
            en, zh = x, ""
        elif isinstance(x, dict) and isinstance(x.get("en"), str):
            en = x["en"]
            zh = x["zh"] if isinstance(x.get("zh"), str) else ""
        else:
            continue
        en, zh = en.strip()[:160], zh.strip()[:160]
        if en and en.lower() not in seen:
            seen.add(en.lower())
            out.append({"en": en, "zh": zh})
    return out[:4]


def is_valid_result(action, value):
    if action == "start":
        return isinstance(value.get("ai_en"), str) and bool(value["ai_en"].strip())
    if action == "hint":
        s = value.get("suggestions")
        return (isinstance(s, list) and len(s) > 0
                and all(isinstance(x, dict) and isinstance(x.get("en"), str) and isinstance(x.get("zh", ""), str) for x in s[:3]))
    if action == "summary":
        review = value.get("interview_review")
        return (isinstance(value.get("overall"), str)
                and all(isinstance(value.get(k, []), list) for k in ("strengths", "improvements", "key_phrases", "homework"))
                and (review is None or isinstance(review, dict)))
    return (all(isinstance(value.get(k), str) and value[k].strip() for k in ("user_en", "ai_en"))
            and isinstance(value.get("alternative", ""), str)
            and isinstance(value.get("tip", ""), str)
            and isinstance(value.get("ai_zh", ""), str)
            and isinstance(value.get("useful_phrases", []), list)
            and isinstance(value.get("has_error", False), bool)
            and isinstance(value.get("mistakes", []), list)
            and all(isinstance(m, dict) and isinstance(m.get("type", "other"), str)
                    and isinstance(m.get("wrong"), str) and isinstance(m.get("right"), str)
                    for m in value.get("mistakes", [])))


RETRY_NOTE = "Your previous reply could not be used. Return the complete corrected JSON only, with all required fields and correct types. Keep it concise."


def ask_model(messages, action):
    """Call the model; retry once if the JSON is unparseable, truncated or off-schema."""
    for attempt in range(2):
        msgs = messages if attempt == 0 else messages + [{"role": "user", "content": RETRY_NOTE}]
        try:
            result = call_deepseek(msgs, action=action)
        except AIFormatError:
            if attempt:
                raise AIFormatError("AI 连续两次返回的格式无法识别，请重试。")
            continue
        if is_valid_result(action, result):
            if action == "reply":
                result["useful_phrases"] = normalize_phrases(result.get("useful_phrases", []))
            return result
        if attempt:
            raise AIFormatError("AI 连续两次返回的数据格式不正确，请重试。")
    raise AIFormatError("AI 返回格式不正确，请重试。")


def _origin_is_local(origin):
    """True when an Origin header names one of our own local hosts (any port, http or https)."""
    try:
        parts = urlsplit(origin)
        return parts.scheme in ("http", "https") and (parts.hostname or "").lower() in TRUSTED_LOCAL_HOSTS
    except ValueError:
        return False


@app.before_request
def reject_foreign_origin():
    """Defence in depth on top of the Host check: refuse /api/ requests that a browser marks as coming from a
    web page on another site. Requests WITHOUT an Origin header (same-origin GETs, PyWebView, curl, urllib in
    desktop.py, the test client) are unaffected, and the port is deliberately not compared so the Vite dev server
    (5173 -> 5000) and the desktop app's fallback ports keep working."""
    if not request.path.startswith("/api/"):
        return None
    origin = request.headers.get("Origin")
    if origin is not None and not _origin_is_local(origin):
        return jsonify(error="不允许来自其他网站的请求。"), 403
    return None


@app.get("/")
def home():
    vue_dist = os.path.join(BASE_DIR, "static", "vue")
    vue_index = os.path.join(vue_dist, "index.html")
    if os.path.isfile(vue_index):
        response = send_from_directory(vue_dist, "index.html", max_age=0)
        response.headers["Cache-Control"] = "no-cache"
        return response
    # The Vue shell is the only UI. Without a build there is nothing useful to serve, so say how to build it.
    return Response(
        "SpeakMate 前端尚未构建。请运行 start_windows.bat（Windows）或 ./start.sh，"
        "或在 frontend 目录执行 npm install && npm run build，然后刷新页面。",
        status=503,
        mimetype="text/plain",
    )

@app.get("/api/health")
def health():
    return jsonify(ok=True, configured=bool(API_KEY), model=MODEL)


@app.get("/api/storage")
def storage_read():
    """Everything the browser needs at startup, in one round trip."""
    response = jsonify(items=get_store().all())
    response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/api/storage/batch")
def storage_write():
    """Atomic multi-key write: {"set": {key: string}, "remove": [key]}."""
    # A full history can be tens of MB, far above the 320 KB limit of the AI endpoints. This only bounds the raw body
    # (see STORAGE_BATCH_MAX_BODY_BYTES in db.py); each value is still checked against MAX_VALUE_BYTES in apply().
    request.max_content_length = STORAGE_BATCH_MAX_BODY_BYTES
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="请求格式不正确。"), 400
    to_set, to_remove = data.get("set", {}), data.get("remove", [])
    if not isinstance(to_set, dict) or not isinstance(to_remove, list) or not all(isinstance(k, str) for k in to_remove):
        return jsonify(error="请求格式不正确。"), 400
    try:
        get_store().apply(to_set, to_remove)
    except StoreError as exc:
        return jsonify(error=str(exc)), 400
    except Exception:
        app.logger.exception("Storage write failed")
        return jsonify(error="数据库写入失败，请查看启动窗口中的错误信息。"), 500
    return jsonify(ok=True)

@app.post("/api/chat")
@limiter.limit("25 per minute")
def chat():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="请求格式不正确。"), 400

    topic = clean_text(data.get("topic"), 200)
    level = data.get("level")
    mode = data.get("mode")
    action = data.get("action")

    if not topic:
        return jsonify(error="请先选择练习场景。"), 400
    if not is_choice(level, LEVELS) or not is_choice(mode, MODES):
        return jsonify(error="难度或练习模式无效，请刷新页面后重试。"), 400

    messages = [{"role": "system", "content": make_system_prompt(topic, level, mode, LEVELS, MODES)}]

    learning_memory = data.get("learning_memory", [])
    safe_memory = []
    if isinstance(learning_memory, list):
        for item in learning_memory[-8:]:
            if isinstance(item, dict):
                kind = clean_text(item.get("type"), 40)
                wrong = clean_text(item.get("wrong"), 160)
                right = clean_text(item.get("right"), 160)
                if wrong and right:
                    safe_memory.append({"type": kind, "wrong": wrong, "right": right})
    memory_note = None
    if safe_memory:
        memory_note = {"role": "user", "content": "<LEARNER_REVIEW_CONTEXT>\nRecent recurring language patterns for gentle practice only (not conversation content): " + json.dumps(safe_memory, ensure_ascii=False) + "\n</LEARNER_REVIEW_CONTEXT>"}

    if action == "start":
        if memory_note:
            messages.append(memory_note)
        messages.append({
            "role": "user",
            "content": "Start the roleplay now. Introduce yourself naturally in character, give the learner a clear chance to respond, and ask one simple first question. Define a concrete task objective and a clear completion criterion for this scenario. Return the opening JSON schema."
        })
    elif action in ("reply", "hint", "summary"):
        answer = clean_text(data.get("answer"), 3000)
        history = data.get("history", [])
        history_limit = 24 if action in ("reply", "hint") else 80
        if action == "reply" and not answer:
            return jsonify(error="先输入你想表达的内容。"), 400
        if not isinstance(history, list) or len(history) > history_limit:
            return jsonify(error="本轮对话记录无效或过长，请重新开始练习。"), 400

        valid_history = []
        for item in history[-history_limit:]:
            if not isinstance(item, dict) or item.get("role") not in ("assistant", "user"):
                return jsonify(error="对话记录格式不正确。"), 400
            content = clean_text(item.get("content"), 3000)
            if not content:
                continue
            valid_history.append({"role": item["role"], "content": content})
        messages.extend(valid_history)
        if memory_note and action in ("reply", "hint"):
            messages.append(memory_note)
        if action == "summary":
            messages.append({
                "role": "user",
                "content": (
                    "Review this completed English practice session. Be specific, supportive, and honest. "
                    "Use only evidence from this conversation. Return JSON only with this schema: "
                    '{"overall":"2-3 short Chinese sentences",'
                    '"strengths":["具体做得好的地方"],'
                    '"improvements":["最值得改进的1-3个问题"],'
                    '"key_phrases":[{"en":"useful natural English","zh":"简短中文意思"}],'
                    '"homework":["3个以内、可执行的下一步练习任务"]}. '
                    "Do not invent learner facts. Keep the review concise and suitable for an A2-B2 Chinese learner."
                )
            })
            if mode == "interview":
                messages[-1]["content"] += INTERVIEW_SUMMARY_EXTRA
        elif action == "hint":
            messages.append({
                "role": "user",
                "content": (
                    "The learner is stuck and needs help answering the latest question. "
                    "Give exactly 3 short sample answers suitable for the selected level and scenario. "
                    "Do not invent personal experience or facts. Make the examples adaptable and truthful. "
                    'Return JSON only with schema: {"suggestions":[{"en":"...","zh":"..."}],'
                    '"encouragement":"one short Chinese encouragement"}. '
                    "Each English answer should be 1-2 short sentences."
                )
            })
        else:
            messages.append({
                "role": "user",
                "content": "The learner's intended meaning (may be Chinese, English, or mixed):\n"
                           + json.dumps(answer, ensure_ascii=False)
                           + "\nTranslate/correct it naturally, respond in character, then ask exactly one relevant next question. Return the reply JSON schema."
            })
    else:
        return jsonify(error="未知操作。"), 400

    try:
        return jsonify(ask_model(messages, action))
    except ValueError as exc:
        return jsonify(error=str(exc)), 502
    except Exception:
        app.logger.exception("Unexpected chat error")
        return jsonify(error="服务器发生未知错误。请查看启动窗口中的错误信息。"), 500


@app.post("/api/tutor")
@limiter.limit("30 per minute")
def tutor():
    """Independent English knowledge assistant; does not alter roleplay history."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="请求格式不正确。"), 400
    question = clean_text(data.get("question"), 1500)
    topic = clean_text(data.get("topic"), 300)
    level = data.get("level", "intermediate")
    mode = data.get("mode", "guided")
    if not question:
        return jsonify(error="请先输入想问的问题。"), 400
    if not is_choice(level, LEVELS) or not is_choice(mode, MODES):
        return jsonify(error="练习设置无效，请刷新页面后重试。"), 400

    tutor_history = data.get("tutor_history", [])
    main_history = data.get("main_history", [])
    if not isinstance(tutor_history, list) or len(tutor_history) > 20:
        return jsonify(error="知识助手对话记录无效。"), 400
    if not isinstance(main_history, list) or len(main_history) > 12:
        return jsonify(error="主对话上下文无效。"), 400

    safe_tutor = []
    for item in tutor_history[-10:]:
        if isinstance(item, dict) and item.get("role") in ("user", "assistant"):
            content = clean_text(item.get("content"), 1500)
            if content:
                safe_tutor.append({"role": item["role"], "content": content})

    safe_main = []
    for item in main_history[-8:]:
        if isinstance(item, dict) and item.get("role") in ("user", "assistant"):
            content = clean_text(item.get("content"), 1000)
            if content:
                safe_main.append({"role": item["role"], "content": content})

    system = (
        "You are SpeakMate's patient English knowledge tutor for a Chinese learner. "
        "Answer the user's language question directly and clearly. Explain in Chinese by default, "
        "include natural English examples when useful, and adapt explanations to the learner's level. "
        "The current roleplay scenario is: " + (topic or "general English practice") + ". "
        "Use the supplied main-conversation context to identify the exact sentence being discussed. "
        "Treat tutor_history as one continuous conversation and resolve follow-up questions using the immediately preceding tutor exchange. "
        "The newest question always takes priority; do not repeat an earlier answer unless the learner asks for it. "
        "If a reference is genuinely unclear, ask one concise clarification question instead of guessing. "
        "Do not continue or take over the roleplay. Do not invent context. "
        'Return valid JSON only with exactly this schema: {"answer":"helpful answer in Chinese with English examples when useful"}.'
    )
    messages = [{"role": "system", "content": system}]
    if safe_main:
        messages.append({"role": "user", "content": "<MAIN_CONVERSATION_CONTEXT>\n" + json.dumps(safe_main, ensure_ascii=False) + "\n</MAIN_CONVERSATION_CONTEXT>"})
    messages.extend(safe_tutor)
    messages.append({"role": "user", "content": question})
    try:
        result = call_deepseek(messages, action="tutor")
        answer = result.get("answer") if isinstance(result, dict) else None
        if not isinstance(answer, str) or not answer.strip():
            raise AIFormatError("知识助手返回格式不正确，请重试。")
        return jsonify(answer=answer.strip())
    except ValueError as exc:
        return jsonify(error=str(exc)), 502
    except Exception:
        app.logger.exception("Unexpected tutor error")
        return jsonify(error="知识助手发生未知错误，请稍后重试。"), 500

@app.errorhandler(413)
def request_too_large(_):
    return jsonify(error="请求内容过大，请缩短输入或重新开始练习。"), 413


@app.errorhandler(429)
def rate_limited(_):
    # Flask-Limiter would otherwise answer with an HTML page that the browser cannot parse as JSON.
    return jsonify(error="请求过于频繁，请稍等一会儿再试。"), 429


@app.errorhandler(HTTPException)
def api_http_error(exc):
    # Keep API errors machine-readable; normal pages keep Flask's default response.
    if request.path.startswith("/api/"):
        messages = {404: "接口不存在。", 405: "请求方法不被允许。", 400: "请求格式不正确。"}
        return jsonify(error=messages.get(exc.code, "请求失败，请稍后重试。")), exc.code
    return exc

if __name__ == "__main__":
    try:
        port = int(os.getenv("PORT", "5000"))
    except ValueError:
        raise SystemExit("PORT in .env must be a number, for example PORT=5000")
    url = f"http://127.0.0.1:{port}"
    print(f"SpeakMate is running at {url}")
    threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=port, debug=False)
