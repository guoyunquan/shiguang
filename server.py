import json
import mimetypes
import os
import sqlite3
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from library import Library

HOST = "127.0.0.1"
PORT = 47321
AUTHORITY = f"{HOST}:{PORT}"
WEB = Path(__file__).resolve().parent / "web"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, content, kind="application/json", status=200):
        if isinstance(content, (list, dict)):
            content = json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.headers.get("Host") != AUTHORITY:
            return self.send({}, status=403)
        if self.path == "/health":
            return self.send({"app":"ChatShelf"})
        asset = WEB / ("index.html" if self.path == "/" else self.path[1:])
        if asset.parent != WEB or not asset.is_file():
            return self.send({}, status=404)
        self.send(asset.read_bytes(), mimetypes.guess_type(asset)[0] or "application/octet-stream")

    def do_POST(self):
        if (self.headers.get("Host") != AUTHORITY or self.headers.get("Origin") != "http://" + AUTHORITY
                or self.headers.get("X-ChatShelf") != "local" or self.headers.get_content_type() != "application/json"):
            return self.send({}, status=403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 32768:
                return self.send({"error":"请求过长"}, status=413)
            data = json.loads(self.rfile.read(length))
            if self.path == "/api/search":
                result = library.snapshot(data)
            elif self.path == "/api/detail":
                result = library.detail(data["id"], data.get("q", ""))
            elif self.path == "/api/change":
                result = library.update(data)
            else:
                return self.send({}, status=404)
        except sqlite3.IntegrityError:
            return self.send({"error":"标签已存在，或已在其他窗口移除"}, status=409)
        except (sqlite3.Error, OSError):
            return self.send({"error":"无法读取本地数据，请稍后刷新"}, status=503)
        except subprocess.SubprocessError:
            return self.send({"error":"无法启动 Codex，请检查桌面客户端"}, status=503)
        except (ValueError, KeyError, TypeError, RuntimeError) as exc:
            return self.send({"error":str(exc)}, status=400)
        self.send(result)


def supervise(parent):
    while os.getppid() == parent:
        time.sleep(2)
    server.shutdown()


if __name__ == "__main__":
    os.umask(0o077)
    library = Library()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    if len(sys.argv) > 1:
        threading.Thread(target=supervise, args=(int(sys.argv[1]),), daemon=True).start()
    server.serve_forever()
