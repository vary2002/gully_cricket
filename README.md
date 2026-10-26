# 🏏 Gully Cricket Tournament App

A full-stack web app featuring a **Cinematic Spectator Mode** for viewing live gully cricket tournaments. Includes ball-by-ball live scoring, dynamic scorecards, NRR-based rankings, and comprehensive organizer tools.

## Quick Start (Local Development — no Docker)

### 1. Clone & set up the virtual environment

```powershell
# From the project root
python -m venv venv
venv\Scripts\Activate.ps1      # Windows PowerShell
# source venv/bin/activate     # macOS / Linux
pip install -r requirements.txt
```

### 2. Run the Django backend

```powershell
cd backend
$env:DJANGO_SETTINGS_MODULE = "config.settings.dev"   # PowerShell
# export DJANGO_SETTINGS_MODULE=config.settings.dev   # macOS / Linux
python manage.py migrate
python manage.py createsuperuser   # optional — creates admin account
python manage.py runserver
```

Backend available at: `http://localhost:8000`  
Swagger docs at: `http://localhost:8000/api/docs/`

> Dev uses **SQLite** — no database setup required.

### 3. Run the React frontend

Open a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Frontend available at: `http://localhost:5173` (it proxies `/api` and the live-score WebSockets at `/ws` to the backend).

`runserver` serves both HTTP and WebSockets (Daphne/Channels). In development live updates use an
in-memory channel layer, so no Redis is needed.

### Optional settings

Copy `.env.example` to `.env` (backend) and set what you need:

- **Google sign-in** — set `GOOGLE_CLIENT_ID` for the backend and `VITE_GOOGLE_CLIENT_ID` (same value) for the frontend.
  Without it the Google button is simply hidden.
- **Emails (account confirmation, password reset)** — until the `EMAIL_*` values are set they are only printed to
  the backend console, and nobody receives anything. To send real mail (locally too), follow [Email](#2-email-brevo).
  New organizers must confirm their email before creating tournaments (`REQUIRE_EMAIL_VERIFICATION=false` turns this off).
- **HTTPS** — the login cookie is marked `Secure` in production. If you serve the Docker stack over plain http, set `AUTH_COOKIE_SECURE=false` or logins won't stick.

### Roles

| Role | Can do |
| --- | --- |
| **User** (everyone who signs up) | Watch, and score matches in tournaments they've been added to as a scorer |
| **Subscriber** | Also create and run their own tournaments |
| **Admin** | Everything, on every tournament, plus the **Users** page: change roles, see when people joined, blacklist accounts |

Accounts made with `python manage.py createsuperuser` are always Admins. A blacklisted account is logged out at once and
can't log in again (password or Google) until an Admin restores it; its tournaments stay public. Admins can't change
their own role or blacklist themselves, and superusers can only be changed from Django's `/admin`.

### Poor connections

The app is built for grounds with patchy signal:

- A dropped connection never logs anyone out. Requests keep retrying for a minute, live scores reconnect
  as soon as the internet is back, and the page re-syncs on its own.
- The production build installs a service worker, so pages still open offline and show the last data seen
  on that phone (with the time it was saved). Logging out clears that saved data.
- If the app is closed while offline, reopening it goes back to the page the user was on.
- The scoring console saves balls on the phone while offline and uploads them in order when the signal returns.

### Rain (DLS)

The scorer's **Rain** button shortens an innings after a stoppage; revised targets use the DLS Standard Edition
resource table (`backend/apps/matches/dls_table.py`, generated from the ECB/ICC regulations). "Stop the match"
decides a chase by the par score once the minimum overs have been bowled. Sides with fewer than eleven players have
their wickets scaled onto the ten-wicket table — there is no official rule for that. `DLS_G50` sets the average
50-over score used when the chasing side ends up with more resources (default 200).

The service worker only runs in the production build. To try it locally: `npm run build && npm run preview`
(port 4173, same `/api` proxy). `API_PROXY_TARGET` points the dev/preview proxy at another backend, and
`SQLITE_PATH` points the dev backend at another database file.

### Tests

```powershell
cd backend
python -m pytest tests        # scoring engine, standings/NRR, tournament flow, permissions, auth, WebSockets
cd ../frontend
npm test                     # offline-scoring rules, resume-after-disconnect
npm run lint
npm run build                # type-checks, then builds
```

---

## Deploying to production (Docker)

The whole stack — PostgreSQL, Redis, Django and Nginx — runs from `docker-compose.yml`.

### What you need

- A Linux server (e.g. Ubuntu 24.04) with **1 GB RAM or more**, with [Docker Engine and the Compose plugin](https://docs.docker.com/engine/install/).
- A **domain name** with an `A` record pointing at the server's IP (e.g. `cricket.example.com`).
- Ports **80 and 443** open in the server's firewall.
- A free [Brevo](https://www.brevo.com) account to send emails.

### 1. Get the code and fill in `.env`

```bash
git clone <your-repo-url> gully_cricket && cd gully_cricket
cp .env.example .env
python3 -c "import secrets; print(secrets.token_urlsafe(50))"   # paste the output into DJANGO_SECRET_KEY
```

Change at least these in `.env` (production refuses to start with the default secret key or database password):

| Setting | Production value |
| --- | --- |
| `DJANGO_SECRET_KEY` | The long random value generated above |
| `POSTGRES_PASSWORD` | A strong password (Docker builds the database URL from it; `DATABASE_URL` is ignored) |
| `DJANGO_ALLOWED_HOSTS` | `cricket.example.com` |
| `CORS_ALLOWED_ORIGINS` | `https://cricket.example.com` |
| `FRONTEND_URL` | `https://cricket.example.com` — used for the links inside emails |
| `EMAIL_*`, `DEFAULT_FROM_EMAIL` | See [Email](#2-email-brevo) |
| `HTTP_BIND`, `NUM_PROXIES` | See [HTTPS](#3-https) |
| `GOOGLE_CLIENT_ID` | Optional — see [Google sign-in](#5-google-sign-in-optional) |

Docker passes only the variables listed in `docker-compose.yml` to the containers. `VITE_*` values in `.env` are
for running the frontend outside Docker; in Docker, `GOOGLE_CLIENT_ID` is baked into the frontend build.

### 2. Email (Brevo)

Confirmation and password-reset emails contain a unique link per user, so they need a real mail service.
[Brevo](https://www.brevo.com) is free for up to 300 emails a day and plugs straight into the existing SMTP settings.

1. Sign up at brevo.com.
2. In Brevo's settings, under **Senders & Domains**, add the address emails should come from and confirm it from
   the email Brevo sends you. For good delivery, also **authenticate your domain** there (Brevo gives you DNS records to add).
   Mail sent "from" a free address such as Gmail is likely to land in spam or be rejected.
3. Under **SMTP & API → SMTP**, copy your **SMTP login** and generate an **SMTP key** (not an API key).
4. Put them in `.env`:

   ```ini
   EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
   EMAIL_HOST=smtp-relay.brevo.com
   EMAIL_PORT=587
   EMAIL_USE_TLS=true
   EMAIL_HOST_USER=8a1b2c001@smtp-brevo.com       # your SMTP login
   EMAIL_HOST_PASSWORD=xsmtpsib-...               # your SMTP key
   DEFAULT_FROM_EMAIL=Gully Cricket <no-reply@cricket.example.com>   # a verified sender
   ```

5. Send yourself a test once the stack is running:

   ```bash
   docker compose exec backend python manage.py sendtestemail you@example.com
   # locally, without Docker: cd backend && python manage.py sendtestemail you@example.com
   ```

If an email can't be sent, sign-up still works. The reason is logged (`docker compose logs backend`, look for
`Could not send`), and "Resend link" on the dashboard tells the user to try again later.

### 3. HTTPS

Logins need HTTPS: the login cookie is only sent over a secure connection. The simplest setup is
[Caddy](https://caddyserver.com/docs/install) on the server, which gets and renews the certificate on its own.

1. Install Caddy, then make `/etc/caddy/Caddyfile`:

   ```
   cricket.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

2. Run `sudo systemctl reload caddy`.
3. In `.env`, keep the app off the public port and count Caddy as a proxy:

   ```ini
   HTTP_BIND=127.0.0.1:8080
   NUM_PROXIES=2
   ```

Caddy also redirects http to https and passes the live-score WebSockets through. Once the site works over HTTPS you
can set `SECURE_HSTS_SECONDS=31536000`, which tells browsers to always use HTTPS. Leave it at 0 until you're sure:
browsers remember it for a year.

- **Cloud load balancer or Cloudflare in front instead:** leave `HTTP_BIND=80` and set `NUM_PROXIES=2`.
- **Quick trial on plain http (no domain yet):** leave `HTTP_BIND=80` and set `AUTH_COOKIE_SECURE=false`.
  Don't run real tournaments like this.

### 4. Start it

```bash
docker compose up -d --build
docker compose exec backend python manage.py createsuperuser   # the first Admin (also opens /admin)
```

Database migrations run automatically every time the backend starts. Open `https://cricket.example.com` and log in
with the superuser's email and password. You're an Admin: create tournaments, and use **Users** in the top bar to
upgrade organizers to Subscriber.

### 5. Google sign-in (optional)

In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), create an **OAuth client ID** of type
*Web application* and add `https://cricket.example.com` under **Authorized JavaScript origins**. Put the client ID in
`GOOGLE_CLIENT_ID` and rebuild with `docker compose up -d --build`. The ID is part of the frontend build, so a restart alone isn't enough.

### Updating

```bash
git pull
docker compose up -d --build
```

### Backups

All data lives in the `postgres_data` Docker volume. `docker compose down -v` **deletes it** — use plain `docker compose down`.

```bash
# back up (add to a daily cron job and copy the file off the server)
docker compose exec -T db pg_dump -U postgres -Fc gullycricket > gully-$(date +%F).dump
# restore
docker compose exec -T db pg_restore -U postgres -d gullycricket --clean --if-exists < gully-2026-10-26.dump
```

### Server size

Memory caps are sized so the whole stack fits a 1 GB server. On a bigger one, raise `DB_MEM_LIMIT` (256m),
`BACKEND_MEM_LIMIT` (320m), `REDIS_MEM_LIMIT` (48m) and `FRONTEND_MEM_LIMIT` (32m) in `.env`.

### Troubleshooting

`docker compose logs -f backend` shows the backend's log.

| Symptom | Cause / fix |
| --- | --- |
| No emails arrive | `EMAIL_BACKEND` is still the console backend (the email text shows up in the log instead). If the log says `Could not send`, the SMTP login/key is wrong or the sender isn't verified in Brevo. Also check spam. |
| Links in emails point to `localhost` | Set `FRONTEND_URL` to the public https address. |
| Logged out on every refresh, or login doesn't stick | The site is on plain http while `AUTH_COOKIE_SECURE=true`. Set up [HTTPS](#3-https). |
| `Bad Request (400)` | The domain is missing from `DJANGO_ALLOWED_HOSTS`. |
| Google button missing / "origin not allowed" | Rebuild after setting `GOOGLE_CLIENT_ID`; add the https origin in the Google console. |
| Live scores don't update without a refresh | Whatever sits in front of the app must pass WebSockets on `/ws/` (Caddy does). |
| Many people get "too many requests" at once | `NUM_PROXIES` doesn't match the number of proxies, so everyone looks like the same IP. |
| Containers keep restarting | Out of memory — raise the limits above or use a bigger server. |

## Architecture

```
Browser → (optional HTTPS proxy: Caddy / load balancer) → Nginx (:80)
            ├── /           → React SPA (static files)
            ├── /api/*      → Django on Daphne (:8000)
            ├── /ws/*       → live score WebSockets (Channels, Redis between processes)
            └── /admin/*    → Django Admin
                                  └── PostgreSQL (internal only)
```

## Project Structure

```
├── backend/                # Django REST API
│   ├── config/             # Settings (base/dev/prod), URLs, ASGI
│   └── apps/
│       ├── users/          # Auth (JWT, Google sign-in, password reset)
│       ├── tournament/     # Tournament + Pool models & APIs
│       ├── teams/          # Team + Player models & APIs
│       ├── matches/        # Match + Innings + scheduling + toss
│       ├── scoring/        # Ball-by-ball engine, live state, stats & awards
│       └── export/         # Excel export (openpyxl)
├── backend/tests/          # pytest suite
├── frontend/               # React + TypeScript + Vite
│   └── src/
│       ├── pages/          # Public: Home, PublicTournament, PublicMatch, PlayerProfile, PublicRegistration
│       │                   # Organizer: Dashboard, TournamentDetail, MatchDetail, LiveScoring (scoring console)
│       ├── components/     # UI kit, scorecard, standings, bracket, leaderboards
│       ├── lib/            # Cricket helpers, scorecard maths, live-update hook
│       ├── store/          # Zustand auth store
│       ├── services/       # Axios API client
│       └── types/          # TypeScript interfaces
├── nginx/                  # Nginx config for Docker
├── Dockerfile.backend      # Python 3.12 + Daphne
├── Dockerfile.frontend     # Node build + Nginx serve
├── docker-compose.yml      # Full stack orchestration
└── docs/
    └── PROGRESS.md         # Development progress tracker
```

## API Documentation

Run the backend and visit: `http://localhost:8000/api/docs/` (Swagger UI)

## Progress

See [docs/PROGRESS.md](docs/PROGRESS.md) for the detailed development tracker.
