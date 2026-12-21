"""F5 code-hygiene guards."""
import ast
import glob
import os
import unittest

import app as speakmate
from app import app

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


class HygieneTests(unittest.TestCase):
    def test_built_page_declares_a_favicon_so_no_favicon_ico_404(self):
        response = app.test_client().get("/")
        self.addCleanup(response.close)
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'rel="icon"', response.data)

    def test_source_index_declares_a_favicon(self):
        with open(os.path.join(ROOT, "frontend", "index.html"), encoding="utf-8") as f:
            self.assertIn('rel="icon"', f.read())

    def test_tests_never_leave_file_handles_open(self):
        offenders = []
        for path in glob.glob(os.path.join(ROOT, "tests", "*.py")):
            with open(path, encoding="utf-8") as f:
                tree = ast.parse(f.read())
            managed = {id(item.context_expr) for node in ast.walk(tree) if isinstance(node, ast.With) for item in node.items}
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "open" and id(node) not in managed:
                    offenders.append(f"{os.path.basename(path)}:{node.lineno}")
        self.assertEqual(offenders, [])


if __name__ == "__main__":
    unittest.main()
