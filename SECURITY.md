# Security

openMoney is a single-user app for your own machine.

- **No authentication.** The server has no login, sessions or users. Anyone who can reach its port can read and
  change all of your data.
- **Local by default.** `app/server.py` listens on `localhost` unless you set `HOST`, and the Compose file publishes
  its port on the loopback interface only.
- **Do not expose it to the internet.** Don't forward its port, put it behind a public reverse proxy, or bind it to
  a public address. If you want to reach it from other devices, put it behind something that authenticates first,
  such as a VPN or a reverse proxy with a login, and keep it on a private network.
- **DNS rebinding.** The server answers only requests whose `Host` header is a local name (`localhost`, `127.0.0.1`,
  `::1`) and rejects everything else with 400. A malicious site that points its own domain at your machine is
  therefore still refused. If you reach the app under another name, list every name in `ALLOWED_HOSTS`
  (comma-separated; the list replaces the default), e.g. `ALLOWED_HOSTS=localhost,money.home.arpa`.
- **Cross-site requests.** The API accepts writes only as `application/json` and never answers CORS preflights, so
  another web page open in your browser cannot post to it.
- **Your data** is one SQLite file (`data/finance.db`) plus daily backups in `data/backups/`. Both are ignored by git.
  Back them up like any other personal financial record.
- **No outside calls.** The server makes no network requests, and the page loads only files served by this app
  (Chart.js is vendored).

## Reporting a problem

Please open an issue that describes the problem, without personal data. For anything sensitive, ask for a private
contact in the issue first.
