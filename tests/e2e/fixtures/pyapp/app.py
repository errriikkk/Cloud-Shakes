"""SHAKES Deploy e2e fixture: Python backend using PostgreSQL, Redis and the /data volume."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
import redis

DB = os.environ["DATABASE_URL"]
R = redis.Redis.from_url(os.environ["REDIS_URL"])
DATA = os.environ.get("DATA_DIR", "/tmp")


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True})
        if self.path == "/hit":
            with psycopg.connect(DB) as conn:
                conn.execute("INSERT INTO hits DEFAULT VALUES")
                n = conn.execute("SELECT count(*) FROM hits").fetchone()[0]
            r = R.incr("hits")
            path = os.path.join(DATA, "hits.txt")
            with open(path, "a") as f:
                f.write("x")
            return self.reply(200, {"db": n, "redis": r, "file": os.path.getsize(path), "python": sys.version.split()[0]})
        return self.reply(200, {"app": "shakes-e2e-python"})

    def log_message(self, fmt, *args):
        print("%s %s" % (self.command, self.path), flush=True)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"listening on {port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
