#!/usr/bin/env python3
"""Pictures for the gallery of worlds: python3 tools/thumbs.py [--all] [file ...]

Opens Pipedream in headless Chrome and saves thumbs/<world>.jpg (240 x 150). Makes only the missing ones; --all redoes them.
Needs: pip install playwright pillow, and Google Chrome (set CHROME to its path). Run it after adding a world.
"""
import base64, functools, http.server, io, os, sys, threading, time
from playwright.sync_api import sync_playwright
from PIL import Image
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out = os.path.join(root, 'thumbs'); os.makedirs(out, exist_ok=True)
only = [a for a in sys.argv[1:] if a != '--all']
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=root)); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_port}/'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'])
    g = b.new_page(viewport={'width': 400, 'height': 296}); g.set_default_timeout(300000)   # a small view keeps the live drawing quick
    g.route('**/*', lambda r: r.continue_() if r.request.url.startswith((url, 'blob:', 'data:')) else r.abort())
    g.goto(url); g.wait_for_function('window.pipedream && !pipedream.busy')
    for id, file in g.evaluate('pipedream.worlds.flatMap(w => w[1]).map(n => [n, pipedream.worldFile(n)])'):
        to = f'{out}/{file}.jpg'
        if (only and file not in only) or (os.path.exists(to) and not only and '--all' not in sys.argv): continue
        t = time.time(); g.evaluate('n => pipedream.pic.world(n)', id); g.wait_for_timeout(500); g.wait_for_function('!pipedream.busy'); g.wait_for_timeout(200)
        if id.startswith('Rube'): g.evaluate('pipedream.pull()'); g.wait_for_timeout(9000)
        im = Image.open(io.BytesIO(base64.b64decode(g.evaluate("pipedream.still(480, 300).toDataURL('image/png').split(',')[1]")))).convert('RGB').resize((240, 150), Image.LANCZOS)
        im.save(to, quality=82, optimize=True, progressive=True); print(file, f'{time.time() - t:.1f}s', flush=True)
    b.close()
