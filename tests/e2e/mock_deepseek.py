"""Tiny fake DeepSeek server for end-to-end tests (no real API key or network needed)."""
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def reply_for(messages):
    system = messages[0]["content"]
    last = messages[-1]["content"]
    if "knowledge tutor" in system:
        return {"answer": "这是一个关于英语的解释。例如：Could I get a flat white?"}
    if "Start the roleplay now" in last:
        return {"ai_en": "Hi, welcome in! What can I get you?", "ai_zh": "你好，欢迎！想点什么？",
                "scenario_goal": "点一杯咖啡", "success_criteria": "说出饮品和尺寸"}
    if "Review this completed" in last:
        return {"overall": "不错的一次练习。", "strengths": ["开口很主动"], "improvements": ["注意礼貌用语"],
                "key_phrases": [{"en": "Could I get a flat white?", "zh": "我可以要一杯 flat white 吗？"}],
                "homework": ["再练一次点餐"]}
    if "needs help answering" in last or "learner is stuck" in last:
        return {"suggestions": [{"en": "A flat white, please.", "zh": "一杯 flat white。"}] * 3, "encouragement": "加油"}
    return {"user_en": "I would like a flat white, please.", "alternative": "Could I get a flat white?",
            "tip": "礼貌请求用 would like", "ai_en": "Sure. What size?", "ai_zh": "好的，什么尺寸？",
            "useful_phrases": [{"en": "Could I get a flat white?", "zh": "我可以要一杯 flat white 吗？"}],
            "focus": "礼貌请求", "has_error": True,
            "mistakes": [{"type": "grammar", "wrong": "I want coffee", "right": "I would like a coffee"}]}


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        # Optional artificial latency (seconds) to reproduce slow-AI race conditions in tests.
        last = body["messages"][-1]["content"]
        if "Review this completed" in last:
            time.sleep(float(os.getenv("MOCK_DELAY_SUMMARY", "0")))
        elif "learner is stuck" in last:
            time.sleep(float(os.getenv("MOCK_DELAY_HINT", "0")))
        content = json.dumps(reply_for(body["messages"]), ensure_ascii=False)
        data = json.dumps({"choices": [{"finish_reason": "stop", "message": {"content": content}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
