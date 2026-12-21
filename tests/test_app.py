import unittest
from unittest.mock import patch
import app as speakmate
from app import app, AIFormatError, LEVELS, MODES
from prompts import make_system_prompt

class SpeakMateRouteTests(unittest.TestCase):
    def setUp(self):
        speakmate.limiter.enabled = False
        self.client = app.test_client()
        self.base = {"topic": "Australian café job interview", "level": "intermediate", "mode": "guided"}

    def test_home_page(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"SpeakMate", response.data)

    def test_health_endpoint(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertIn("ok", response.get_json())

    def test_chat_rejects_non_json(self):
        response = self.client.post("/api/chat", data="not-json", content_type="text/plain")
        self.assertEqual(response.status_code, 400)

    def test_chat_rejects_missing_topic(self):
        response = self.client.post("/api/chat", json={**self.base, "topic": "", "action": "start"})
        self.assertEqual(response.status_code, 400)

    @patch("app.call_deepseek", return_value={"suggestions": [{"en": "I can start next week.", "zh": "我下周可以开始。"}], "encouragement": "试着说出来。"})
    def test_hint_action(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "hint", "history": []})
        self.assertEqual(response.status_code, 200)
        self.assertIn("suggestions", response.get_json())
        mocked.assert_called_once()

    @patch("app.call_deepseek", return_value={"overall": "完成得不错。", "strengths": [], "improvements": [], "key_phrases": [], "homework": []})
    def test_summary_action(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "summary", "history": [{"role": "assistant", "content": "How are you?"}]})
        self.assertEqual(response.status_code, 200)
        self.assertIn("overall", response.get_json())
        mocked.assert_called_once()

    def test_history_limit_is_enforced(self):
        history = [{"role": "assistant", "content": "hello"}] * 25
        response = self.client.post("/api/chat", json={**self.base, "action": "hint", "history": history})
        self.assertEqual(response.status_code, 400)

    GOOD_REPLY = {"user_en": "I am ready.", "ai_en": "Great. What can you do?", "useful_phrases": [], "mistakes": [], "has_error": False}

    def test_prompt_builds_for_every_level_and_mode(self):
        # Regression: unescaped braces in the f-string made every chat request return 500.
        for level in LEVELS:
            for mode in MODES:
                prompt = make_system_prompt("Cafe", level, mode, LEVELS, MODES)
                self.assertIn('"mistakes"', prompt)
                self.assertIn('"useful_phrases"', prompt)

    @patch("app.call_deepseek", return_value={"ai_en": "Hi! Are you looking for work?", "ai_zh": "你好"})
    def test_start_action_reaches_model(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "start"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("ai_en", response.get_json())

    @patch("app.call_deepseek", side_effect=[{"user_en": "ok"}, GOOD_REPLY])
    def test_invalid_reply_schema_retries_once(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "reply", "answer": "我准备好了", "history": []})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(mocked.call_count, 2)

    @patch("app.call_deepseek", side_effect=[AIFormatError("bad json"), GOOD_REPLY])
    def test_unparseable_json_retries_once(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "reply", "answer": "hello", "history": []})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(mocked.call_count, 2)

    @patch("app.call_deepseek", side_effect=AIFormatError("bad json"))
    def test_unparseable_json_twice_returns_502(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "reply", "answer": "hello", "history": []})
        self.assertEqual(response.status_code, 502)
        self.assertEqual(mocked.call_count, 2)

    @patch("app.call_deepseek", return_value={**GOOD_REPLY, "useful_phrases": ["Could I get a flat white?", {"en": "No worries.", "zh": "没问题。"}, 42, {"zh": "缺英文"}]})
    def test_useful_phrases_are_normalised_to_en_zh(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "reply", "answer": "hello", "history": []})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["useful_phrases"], [
            {"en": "Could I get a flat white?", "zh": ""}, {"en": "No worries.", "zh": "没问题。"}])

    @patch("app.call_deepseek", return_value={"overall": "不错", "strengths": [], "improvements": [], "key_phrases": [], "homework": [], "interview_review": {"structure": "清楚"}})
    def test_interview_summary_asks_for_interview_review(self, mocked):
        body = {**self.base, "mode": "interview", "action": "summary", "history": [{"role": "assistant", "content": "Tell me about yourself."}]}
        response = self.client.post("/api/chat", json=body)
        self.assertEqual(response.status_code, 200)
        self.assertIn("interview_review", mocked.call_args.args[0][-1]["content"])

    @patch("app.call_deepseek", return_value={"overall": "不错", "strengths": [], "improvements": [], "key_phrases": [], "homework": []})
    def test_guided_summary_does_not_ask_for_interview_review(self, mocked):
        body = {**self.base, "action": "summary", "history": [{"role": "assistant", "content": "Hi"}]}
        self.client.post("/api/chat", json=body)
        self.assertNotIn("interview_review", mocked.call_args.args[0][-1]["content"])

    @patch("app.call_deepseek", return_value={"suggestions": []})
    def test_empty_hint_is_rejected(self, mocked):
        response = self.client.post("/api/chat", json={**self.base, "action": "hint", "history": []})
        self.assertEqual(response.status_code, 502)


class SpeakMateRegressionTests(unittest.TestCase):
    def setUp(self):
        speakmate.limiter.enabled = False
        self.client = app.test_client()

    @patch("app.requests.post")
    def test_tutor_accepts_plain_text_from_json_mode_compatible_gateway(self, mocked_post):
        class FakeResponse:
            status_code = 200
            ok = True
            def json(self):
                return {"choices": [{"finish_reason": "stop", "message": {"content": "这句话的意思是：你想要什么饮料？"}}]}
        mocked_post.return_value = FakeResponse()
        with patch.object(speakmate, "API_KEY", "test-key"):
            result = speakmate.call_deepseek([{"role": "user", "content": "解释这句话"}], action="tutor")
        self.assertEqual(result["answer"], "这句话的意思是：你想要什么饮料？")

    @patch("app.requests.post")
    def test_tutor_parses_markdown_fenced_json(self, mocked_post):
        class FakeResponse:
            status_code = 200
            ok = True
            def json(self):
                return {"choices": [{"finish_reason": "stop", "message": {"content": "```json\n{\"answer\": \"Here is the explanation.\"}\n```"}}]}
        mocked_post.return_value = FakeResponse()
        with patch.object(speakmate, "API_KEY", "test-key"):
            result = speakmate.call_deepseek([{"role": "user", "content": "Explain"}], action="tutor")
        self.assertEqual(result["answer"], "Here is the explanation.")

    def test_tutor_context_uses_real_newlines(self):
        captured = {}

        def fake(messages, action="reply"):
            captured["messages"] = messages
            return {"answer": "好的"}

        with patch.object(speakmate, "call_deepseek", side_effect=fake):
            response = self.client.post("/api/tutor", json={
                "question": "这句话什么意思？",
                "main_history": [{"role": "assistant", "content": "What size?"}],
            })
        self.assertEqual(response.status_code, 200)
        context = next(m["content"] for m in captured["messages"] if "MAIN_CONVERSATION_CONTEXT" in m["content"])
        self.assertNotIn("\\n", context, "literal backslash-n must not be sent to the model")
        self.assertTrue(context.startswith("<MAIN_CONVERSATION_CONTEXT>\n"))

    def test_rate_limit_returns_json(self):
        speakmate.limiter.enabled = True
        try:
            speakmate.limiter.reset()
            statuses = [self.client.post("/api/chat", json={}).status_code for _ in range(26)]
            response = self.client.post("/api/chat", json={})
        finally:
            speakmate.limiter.enabled = False
            speakmate.limiter.reset()
        self.assertEqual(statuses[-1], 429)
        self.assertEqual(response.status_code, 429)
        self.assertIn("error", response.get_json())

    def test_unknown_api_route_returns_json(self):
        response = self.client.get("/api/nope")
        self.assertEqual(response.status_code, 404)
        self.assertIn("error", response.get_json())

    def test_wrong_method_on_api_returns_json(self):
        response = self.client.get("/api/chat")
        self.assertEqual(response.status_code, 405)
        self.assertIn("error", response.get_json())

    def test_vue_index_is_never_cached(self):
        import os, tempfile, shutil
        dist = os.path.join(speakmate.BASE_DIR, "static", "vue")
        created = not os.path.isdir(dist)
        os.makedirs(dist, exist_ok=True)
        index = os.path.join(dist, "index.html")
        existed = os.path.isfile(index)
        if not existed:
            with open(index, "w", encoding="utf-8") as f:
                f.write("<html>SpeakMate</html>")
        try:
            response = self.client.get("/")
            self.assertEqual(response.headers.get("Cache-Control"), "no-cache")
        finally:
            if not existed:
                os.remove(index)
            if created:
                shutil.rmtree(dist, ignore_errors=True)

    def test_missing_vue_build_is_a_clear_503_not_a_stale_page(self):
        import tempfile
        original = speakmate.BASE_DIR
        speakmate.BASE_DIR = tempfile.mkdtemp()  # a project folder with no static/vue/index.html
        try:
            response = self.client.get("/")
        finally:
            speakmate.BASE_DIR = original
        self.assertEqual(response.status_code, 503)
        self.assertIn("npm run build", response.get_data(as_text=True))

    def test_non_string_level_or_mode_is_a_400_not_a_crash(self):
        # `[] in LEVELS` raises TypeError (unhashable); malformed clients must get a clean 400 instead of a 500 traceback.
        speakmate.limiter.enabled = False
        self.base = {"topic": "Australian café job interview", "level": "intermediate", "mode": "guided"}
        if not hasattr(self, "client"):
            self.client = app.test_client()
        for bad in ([], {}, 7, None):
            with self.subTest(level=bad):
                r = self.client.post("/api/chat", json={**self.base, "level": bad, "action": "start"})
                self.assertEqual(r.status_code, 400)
            with self.subTest(mode=bad):
                r = self.client.post("/api/chat", json={**self.base, "mode": bad, "action": "start"})
                self.assertEqual(r.status_code, 400)
        r = self.client.post("/api/tutor", json={"question": "hi", "level": [], "mode": "guided"})
        self.assertEqual(r.status_code, 400)
        self.assertIn("error", r.get_json())


class UpstreamFailureTests(unittest.TestCase):
    """What the user sees when DeepSeek itself misbehaves (no real network is used)."""

    def setUp(self):
        speakmate.limiter.enabled = False
        self.client = app.test_client()
        self.body = {"topic": "Cafe", "level": "intermediate", "mode": "guided", "action": "start"}

    @staticmethod
    def _response(status=200, payload=None, finish="stop"):
        class R:
            status_code = status
            ok = status < 400
            def json(self_inner):
                if payload is None:
                    raise ValueError("no json")
                return payload
        return R()

    def _post(self, **kw):
        with patch.object(speakmate, "API_KEY", kw.pop("key", "k")):
            return self.client.post("/api/chat", json=self.body)

    def test_missing_api_key_is_explained(self):
        r = self._post(key="")
        self.assertEqual(r.status_code, 502)
        self.assertIn("API Key", r.get_json()["error"])

    def test_http_errors_map_to_readable_messages(self):
        expected = {401: "API Key", 402: "余额", 429: "频繁", 500: "暂时异常", 503: "暂时异常", 404: "HTTP 404"}
        for status, word in expected.items():
            with self.subTest(status=status), patch.object(speakmate.requests, "post", return_value=self._response(status)):
                r = self._post()
                self.assertEqual(r.status_code, 502)
                self.assertIn(word, r.get_json()["error"])

    def test_timeout_and_connection_errors(self):
        import requests as rq
        for exc, word in ((rq.Timeout(), "超时"), (rq.ConnectionError(), "无法连接")):
            with self.subTest(exc=type(exc).__name__), patch.object(speakmate.requests, "post", side_effect=exc):
                r = self._post()
                self.assertEqual(r.status_code, 502)
                self.assertIn(word, r.get_json()["error"])

    def test_truncated_reply_is_retried_then_reported(self):
        truncated = {"choices": [{"finish_reason": "length", "message": {"content": "{\"ai_en\": \"Hi"}}]}
        with patch.object(speakmate.requests, "post", return_value=self._response(200, truncated)) as post:
            r = self._post()
        self.assertEqual(post.call_count, 2, "a truncated reply is retried exactly once")
        self.assertEqual(r.status_code, 502)

    def test_error_bodies_never_leak_to_the_client(self):
        r = self._response(400, {"error": {"message": "secret-diagnostic sk-12345"}})
        with patch.object(speakmate.requests, "post", return_value=r):
            out = self._post()
        self.assertNotIn("secret", out.get_data(as_text=True))
        self.assertNotIn("sk-", out.get_data(as_text=True))

    def test_health_never_reveals_the_key(self):
        with patch.object(speakmate, "API_KEY", "sk-very-secret"):
            text = self.client.get("/api/health").get_data(as_text=True)
        self.assertNotIn("sk-very-secret", text)

if __name__ == "__main__":
    unittest.main()
