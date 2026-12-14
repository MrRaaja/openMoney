"""API tests on a throwaway database. Run: python -m unittest discover -s app -p "*_test.py" """
import json
import os
import pathlib
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

os.environ['QUIET'] = '1'
import server  # noqa: E402


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        server.DATA = pathlib.Path(cls.tmp.name)
        server.DB = server.DATA / 'finance.db'
        server.init_db()
        cls.httpd = ThreadingHTTPServer(('localhost', 0), server.Handler)
        host, port = cls.httpd.server_address[:2]  # the address it really bound, so the client never tries IPv6 first
        cls.base = f'http://{host}:{port}/'
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.tmp.cleanup()

    def call(self, method, path, body=None, content_type='application/json'):
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={'Content-Type': content_type})
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, json.loads(res.read() or b'null')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'null')

    def test_defaults(self):
        code, db = self.call('GET', 'api/all')
        self.assertEqual(code, 200)
        self.assertEqual(db['settings']['currency'], 'USD')
        self.assertEqual(db['settings']['workweek'], 'mon-fri')
        self.assertEqual(db['holdings'], [])  # nothing is seeded

    def test_insert_update_delete_and_history(self):
        _, row = self.call('POST', 'api/holdings', {'name': 'Index fund', 'type': 'etf', 'amount': 1000, 'split_pct': 100})
        self.call('POST', 'api/holdings', {'id': row['id'], 'amount': 1250})
        _, db = self.call('GET', 'api/all')
        self.assertEqual([h['amount'] for h in db['holdings']], [1250])
        self.assertEqual([h['amount'] for h in db['holding_history'] if h['holding_id'] == row['id']], [1000, 1250])
        self.assertEqual(self.call('DELETE', f"api/holdings/{row['id']}")[0], 200)
        _, db = self.call('GET', 'api/all')
        self.assertFalse(any(h['holding_id'] == row['id'] for h in db['holding_history']))  # cascade

    def test_settings(self):
        self.call('POST', 'api/settings', {'currency': 'EUR', 'birth_date': None})
        _, db = self.call('GET', 'api/all')
        self.assertEqual(db['settings']['currency'], 'EUR')
        self.assertEqual(db['settings']['birth_date'], '')
        self.call('POST', 'api/settings', {'currency': 'USD'})

    def test_rejects(self):
        self.assertEqual(self.call('POST', 'api/nope', {'a': 1})[0], 404)
        self.assertEqual(self.call('POST', 'api/jobs', {'name': 'x'}, content_type='text/plain')[0], 415)
        self.assertEqual(self.call('POST', 'api/jobs', {'name': 'x', 'pay_type': 'weekly'})[0], 400)  # CHECK constraint
        self.assertEqual(self.call('POST', 'api/expense_months', {'month': '2026-13x', 'total_amount': 1})[0], 400)
        self.assertEqual(self.call('DELETE', 'api/settings/1')[0], 404)

    def raw(self, method, path, headers, body=b''):
        """A request with exactly these headers (urllib would fix up Host and Content-Length)."""
        import http.client
        host, port = self.httpd.server_address[:2]
        con = http.client.HTTPConnection(host, port, timeout=10)
        try:
            con.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            for k, v in headers.items():
                con.putheader(k, v)
            con.endheaders(body or None)
            res = con.getresponse()
            return res.status, res.read()
        finally:
            con.close()

    def test_host_check(self):
        for host in ('localhost', 'localhost:8000', '127.0.0.1:8000', '[::1]:8000', 'LOCALHOST'):
            self.assertEqual(self.raw('GET', '/api/all', {'Host': host})[0], 200, host)
        for host in ('evil.example', 'evil.example:8000', 'localhost.evil.example', ''):
            self.assertEqual(self.raw('GET', '/api/all', {'Host': host})[0], 400, host)
            self.assertEqual(self.raw('GET', '/', {'Host': host})[0], 400, host)
        body = b'{"currency": "XXX"}'
        self.assertEqual(self.raw('POST', '/api/settings', {'Host': 'evil.example', 'Content-Type': 'application/json',
                                                             'Content-Length': str(len(body))}, body)[0], 400)
        self.assertEqual(self.raw('DELETE', '/api/jobs/1', {'Host': 'evil.example'})[0], 400)
        self.assertEqual(self.call('GET', 'api/all')[1]['settings']['currency'], 'USD')
        os.environ['ALLOWED_HOSTS'] = 'money.home.arpa, localhost'
        try:
            self.assertEqual(self.raw('GET', '/api/all', {'Host': 'money.home.arpa:8090'})[0], 200)
            self.assertEqual(self.raw('GET', '/api/all', {'Host': '[::1]:8000'})[0], 400)  # the list replaces the default
        finally:
            del os.environ['ALLOWED_HOSTS']

    def test_bad_content_length(self):
        for length in ('-5', 'abc'):
            self.assertEqual(self.raw('POST', '/api/settings', {'Host': 'localhost', 'Content-Type': 'application/json',
                                                                 'Content-Length': length})[0], 400, length)
        self.assertEqual(self.raw('POST', '/api/settings', {'Host': 'localhost', 'Content-Type': 'application/json',
                                                             'Content-Length': '2000000'})[0], 413)

    def test_demo_data(self):
        import random
        import sqlite3
        import sys
        from contextlib import closing
        sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'tools'))
        import make_demo_data
        with tempfile.TemporaryDirectory() as tmp, closing(sqlite3.connect(pathlib.Path(tmp) / 'demo.db')) as con:
            con.row_factory = sqlite3.Row
            with con:
                make_demo_data.build(con, '2026-12', random.Random(1))
            db = server.snapshot(con)
        self.assertEqual(len(db['holdings']), 4)
        self.assertEqual(len(db['expense_months']), 19)
        self.assertEqual(db['settings']['currency'], 'USD')
        self.assertEqual(sum(h['split_pct'] for h in db['holdings']), 100)
        self.assertTrue(all(h['recorded_at'] <= '2026-12-31' for h in db['holding_history']))

    def test_static_page(self):
        with urllib.request.urlopen(self.base) as res:
            page = res.read().decode()
        self.assertIn('openMoney', page)


if __name__ == '__main__':
    unittest.main()
