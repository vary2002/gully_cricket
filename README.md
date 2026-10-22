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
- **Emails (account confirmation, password reset)** — in development they are printed to the backend console; set the `EMAIL_*` values to send real mail.
  New organizers must confirm their email before creating tournaments (`REQUIRE_EMAIL_VERIFICATION=false` turns this off).
- **HTTPS** — the login cookie is marked `Secure` in production. If you serve the Docker stack over plain http, set `AUTH_COOKIE_SECURE=false` or logins won't stick.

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

### Docker (Production only)

```bash
cp .env.example .env
# Edit .env with your secrets
docker-compose up --build
```

App will be available at `http://localhost` (Nginx serves frontend, proxies API and WebSockets to backend).
`DJANGO_SECRET_KEY` and `POSTGRES_PASSWORD` must be set in `.env` — production refuses to start with the defaults.

## Architecture

```
Browser → Nginx (:80)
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
