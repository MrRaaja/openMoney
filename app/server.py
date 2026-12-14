"""openMoney: serves static/ and a small JSON API over one SQLite file.

GET    /api/all             every table in one response (the data is tiny)
POST   /api/<table>         insert, or update the given columns when the body carries an id
POST   /api/settings        {key: value, ...}
DELETE /api/<table>/<id>

Standard library only. Single user, no login: it listens on localhost by default. Read SECURITY.md before
putting it anywhere else.
"""
import datetime
import json
import os
import pathlib
import sqlite3
import threading
import time
from contextlib import closing
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from schema import SCHEMA

APP = pathlib.Path(__file__).resolve().parent
DATA = pathlib.Path(os.environ.get('DATA_DIR', APP.parent / 'data'))
DB = DATA / 'finance.db'
TABLES = ('holdings', 'jobs', 'job_months', 'income_overrides', 'expense_months', 'planned_expenses', 'days_off')
COLUMNS = {}  # table -> column names, read from the schema at startup; the only names ever put into SQL
DEFAULT_HOSTS = 'localhost,127.0.0.1,::1'


def allowed_hosts():
    """Host names the server answers to. ALLOWED_HOSTS (comma-separated) replaces the default local names."""
    return {h.strip().lower() for h in os.environ.get('ALLOWED_HOSTS', DEFAULT_HOSTS).split(',') if h.strip()}


def host_name(header):
    """'localhost:8000' -> 'localhost', '[::1]:8000' -> '::1'."""
    header = (header or '').strip().lower()
    if header.startswith('['):
        return header[1:].partition(']')[0]
    return header.rpartition(':')[0] if header.count(':') == 1 else header


def connect():
    con = sqlite3.connect(DB, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute('PRAGMA foreign_keys = ON')
    return con


def init_db():
    """Create or upgrade the database and learn the column names. Safe to run on every start."""
    DATA.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as con:
        con.executescript(SCHEMA)
        COLUMNS.update({t: {r['name'] for r in con.execute(f'PRAGMA table_info({t})')} for t in TABLES})


def snapshot(con):
    out = {t: [dict(r) for r in con.execute(f'SELECT * FROM {t} ORDER BY id')] for t in TABLES}
    out['holding_history'] = [dict(r) for r in con.execute('SELECT * FROM holding_history ORDER BY recorded_at, id')]
    out['settings'] = {k: v for k, v in con.execute('SELECT key, value FROM settings')}
    return out


def post(con, table, body):
    """-> (json, status). Runs inside one transaction, so a failure part-way leaves nothing behind."""
    data = json.loads(body or b'{}')
    if not isinstance(data, dict):
        return {'error': 'expected a JSON object'}, 400
    if table == 'settings':
        con.executemany('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
                        [(str(k), '' if v is None else str(v)) for k, v in data.items()])
        return {}, 200
    if table not in COLUMNS:
        return {'error': 'unknown table'}, 404
    cols = [c for c in data if c in COLUMNS[table] and c != 'id']
    if data.get('id'):
        if cols:
            con.execute(f'UPDATE {table} SET {", ".join(c + " = ?" for c in cols)} WHERE id = ?',
                        [data[c] for c in cols] + [data['id']])
        return {'id': data['id']}, 200
    row_id = con.execute(f'INSERT INTO {table} ({", ".join(cols)}) VALUES ({", ".join("?" * len(cols))})',
                         [data[c] for c in cols]).lastrowid
    return {'id': row_id}, 200


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP / 'static', **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')  # a cached app.js from the previous version is a broken page
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def log_message(self, fmt, *args):
        if os.environ.get('QUIET') != '1':
            super().log_message(fmt, *args)

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def host_ok(self):
        """DNS rebinding guard: a web page that points its own domain at this machine still sends its own Host."""
        if host_name(self.headers.get('Host')) in allowed_hosts():
            return True
        self.send_json({'error': 'unknown host; see ALLOWED_HOSTS in SECURITY.md'}, 400)
        return False

    def do_HEAD(self):
        if self.host_ok():
            super().do_HEAD()

    def do_GET(self):
        if not self.host_ok():
            return
        if self.path != '/api/all':
            return super().do_GET()
        with closing(connect()) as con:
            self.send_json(snapshot(con))

    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            if length < 0:
                raise ValueError
        except ValueError:
            return self.send_json({'error': 'bad Content-Length'}, 400)
        if length > 1_000_000:
            return self.send_json({'error': 'request too large'}, 413)
        body = self.rfile.read(length)  # read before any refusal: closing on unread data resets the connection
        if not self.host_ok():
            return
        # JSON only: another web page cannot send this content type here without a CORS preflight,
        # which this server never answers.
        if not self.headers.get('Content-Type', '').startswith('application/json'):
            return self.send_json({'error': 'JSON only'}, 415)
        try:
            with closing(connect()) as con, con:
                reply = post(con, self.path.removeprefix('/api/'), body)
        except (sqlite3.Error, ValueError, KeyError) as e:
            reply = {'error': str(e)}, 400
        self.send_json(*reply)

    def do_DELETE(self):
        if not self.host_ok():
            return
        table, _, row_id = self.path.removeprefix('/api/').partition('/')
        if table not in COLUMNS:
            return self.send_json({'error': 'unknown table'}, 404)
        with closing(connect()) as con, con:
            con.execute(f'DELETE FROM {table} WHERE id = ?', (row_id,))
        self.send_json({})


def backup_once():
    """One snapshot per day in data/backups, newest 30 kept. The backup API is safe on a live database; cp is not."""
    folder = DATA / 'backups'
    try:
        target = folder / f'finance-{datetime.date.today()}.db'
        if not target.exists():
            folder.mkdir(exist_ok=True)
            tmp = target.with_suffix('.tmp')
            with closing(connect()) as src, closing(sqlite3.connect(tmp)) as dst:
                src.backup(dst)
            tmp.replace(target)  # a half-written backup never gets the real name
            for old in sorted(folder.glob('finance-*.db'))[:-30]:
                old.unlink()
    except Exception as e:
        print('backup failed:', e, flush=True)


def daily_backups():
    while True:
        backup_once()
        time.sleep(3600)


if __name__ == '__main__':
    init_db()
    threading.Thread(target=daily_backups, daemon=True).start()
    host, port = os.environ.get('HOST', 'localhost'), int(os.environ.get('PORT', 8000))  # HOST='' = every interface
    print(f'openMoney on http://{host or "localhost"}:{port}', flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
