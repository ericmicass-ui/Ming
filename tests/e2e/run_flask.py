import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
import app
app.app.run(host="127.0.0.1", port=int(sys.argv[1]), debug=False)
