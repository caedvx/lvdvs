import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        clean = path.split('?')[0].split('#')[0]
        if clean == '/review':
            path = '/index.html'
        if clean == '/private/seed.json':
            return os.path.join(ROOT, 'private', 'seed.json')
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *args):
        pass


ThreadingHTTPServer(('127.0.0.1', 8471), partial(Handler, directory=os.path.join(ROOT, 'site'))).serve_forever()
