import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


PRIVATE = {'/private/seed.json': 'seed.json', '/private/openrouter.key': 'openrouter.key'} | {f'/private/unit-{n}.json': f'lessons/unit-{n}.json' for n in range(2, 13)}
HOSTS = {'127.0.0.1:8471', 'localhost:8471'}


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        clean = path.split('?')[0].split('#')[0]
        if clean in ('/review', '/learn'):
            path = '/index.html'
        if clean in PRIVATE and self.headers.get('Host') in HOSTS:
            return os.path.join(ROOT, 'private', PRIVATE[clean])
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *args):
        pass


ThreadingHTTPServer(('127.0.0.1', 8471), partial(Handler, directory=os.path.join(ROOT, 'site'))).serve_forever()
