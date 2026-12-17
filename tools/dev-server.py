#!/usr/bin/env python3
"""Static server for checking Rec Room and Air Hockey in a browser: every answer says "do not
store", so a page reload always shows the files as they are on disk (python's own http.server
lets the browser keep old modules). Threaded, so two tabs and iframes load at once.

Run: python3 tools/dev-server.py [port] [directory]   (default 8090, public)
"""
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, fmt, *args):  # quiet: only errors
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            super().log_message(fmt, *args)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    root = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "public")
    os.chdir(root)
    # A page of the game asks for a hundred modules at once; the default queue of 5 drops some.
    ThreadingHTTPServer.request_queue_size = 256
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
