# WeRoute

**Share a code. See your whole group on one live map.**

WeRoute is a group live-location app for drivers and travellers. One person creates a group and
shares its 8-character join code (`ABCD-2345`). Everyone who joins sees the live position of every
member who is sharing — on Android and iOS — with distance, speed, battery and "last updated" times.

| Part | Folder | Tech |
|---|---|---|
| Mobile app (Android + iOS) | [`mobile/`](mobile) | React Native, Expo SDK 58, Expo Router, TypeScript; maps: MapLibre + free OpenFreeMap tiles (Android), Apple Maps (iOS) |
| API + realtime server | [`server/`](server) | Node.js 24, Express 5, Socket.IO 4, PostgreSQL, TypeScript |
| Website (GitHub Pages) | [`docs/`](docs) | Static HTML/CSS — landing, invite links, privacy policy, terms, account deletion |
| Deployment | [`docker-compose.yml`](docker-compose.yml), [`render.yaml`](render.yaml), [`server/Dockerfile`](server/Dockerfile), [`.github/workflows/`](.github/workflows) | Docker, Render, Caddy (HTTPS), EAS Build, GitHub Actions |

> **Nothing has been pushed anywhere.** This folder is not a git repository yet. See
> [Publishing step by step](#11-publishing-step-by-step) when you are ready.

---

## Contents

1. [Features](#1-features)
2. [How it works](#2-how-it-works)
3. [Install and run locally](#3-install-and-run-locally)
4. [Configuration reference](#4-configuration-reference)
5. [Setting up sign-in providers and maps](#5-setting-up-sign-in-providers-and-maps)
6. [Deploying the server](#6-deploying-the-server)
7. [Building and publishing the mobile apps](#7-building-and-publishing-the-mobile-apps)
8. [GitHub Pages website](#8-github-pages-website)
9. [Security, privacy and authorization](#9-security-privacy-and-authorization)
10. [Testing and CI](#10-testing-and-ci)
11. [Publishing step by step](#11-publishing-step-by-step)
12. [Free setup (testing and small groups)](#12-free-setup-testing-and-small-groups)
13. [Troubleshooting](#13-troubleshooting)
14. [API reference](#14-api-reference)

---

## 1. Features

**Groups and codes**
- Create a group, get a human-friendly join code (no `I`, `L`, `O`, `U`; typing `abcd 2o45` still works).
- Share via the system share sheet, invite link (`https://<you>.github.io/weroute/join/?code=…`) or deep link (`weroute://join/CODE`). Links opened before sign-in are remembered and used after sign-in.
- Optional end time (2 h … 1 week): sharing stops automatically and the group is removed a day later.
- Roles: **owner**, **admin**, **member**. Approve-to-join mode, lock group, replace the code, remove, ban/unban, promote/demote, transfer ownership, leave, delete.

**Live map**
- Live updates over Socket.IO (WebSocket); falls back to polling every 20 s while reconnecting.
- Member markers with initials and colours; fade when a position is stale; accuracy circle; "Simulated GPS" badge for mocked locations.
- Member list with distance from you, last update, speed and battery level; tap to focus, button to frame everyone.

**Location sharing**
- Explicit opt-in with a prominent disclosure screen (Google Play policy) before the first permission request.
- Keeps working in the background and with the screen off (see [Background location](#background-location)):
  Android foreground service with a notification (needs only *While using the app* permission, so no Google Play
  background-location review); iOS background location mode with the location indicator, plus a one-time request
  for *Always* so iOS can relaunch WeRoute if it ever closes it.
- Per-group visibility: hide yourself from one group without leaving it.
- High-accuracy or battery-saver mode. Uploads every few seconds while moving and once a minute while parked, so parked drivers never look offline.
- Stops automatically when nobody can see you (left or removed from every group, groups ended) or when the session ends.
- Offline / no signal: keeps the newest point and sends it as soon as the connection is back; starting the app offline never stops sharing.

**Accounts**
- Email + password (verification code by email, forgot/reset password).
- Phone number + SMS one-time code (Twilio Verify; console provider for development).
- Google Sign-In (ID token verified on the server).
- Signed-in device list with remote sign-out, "sign out everywhere", change/set password, in-app account deletion (required by Apple and Google).

---

## 2. How it works

```mermaid
flowchart LR
  subgraph Phone["Mobile app (Expo)"]
    UI[Screens / map]
    BG[Background location task]
  end
  subgraph Server["WeRoute server (Node.js)"]
    API[REST API /v1]
    RT[Socket.IO realtime]
    JOB[Retention job]
  end
  DB[(PostgreSQL)]
  UI -- HTTPS JSON --> API
  UI <-- WebSocket: live events --> RT
  BG -- "POST /v1/locations (every few s)" --> API
  API --> DB
  RT --> DB
  API -- "fan-out to group rooms" --> RT
  JOB --> DB
```

1. The phone's location (from an OS-managed background task, or a foreground watcher in Expo Go) is sent to `POST /v1/locations` at most every 4 s.
2. The server keeps **only the latest position per user** and broadcasts it to the Socket.IO rooms of every group where that user is an active member with sharing turned on.
3. Apps viewing a group map subscribe to that group's room; on reconnect they re-subscribe and receive a fresh snapshot.
4. A cleanup job deletes positions older than 24 h, used codes, dead sessions and ended groups.

Repository layout:

```
weroute/
├── mobile/                 Expo app (Android + iOS)
│   ├── app.config.ts       app name, ids, permissions, plugins (reads env vars)
│   ├── eas.json            EAS Build profiles: development / preview / production
│   ├── index.ts            entry: registers the background location task first
│   └── src/
│       ├── app/            screens (Expo Router): (auth)/…, (app)/…, join/[code]
│       ├── api/            REST client with token refresh, endpoint functions, types
│       ├── auth/           AuthProvider, secure token storage, Google sign-in
│       ├── location/       background task, uploader, permissions, tracking options
│       ├── realtime/       Socket.IO client + useGroupLive hook
│       ├── state/          groups list + location sharing providers
│       └── components/     UI kit, sharing card, map/ (MapLibre on Android, Apple Maps on iOS)
├── server/
│   ├── src/
│   │   ├── modules/        auth, users, groups (+ policy.ts), locations
│   │   ├── realtime/       Socket.IO server and event bus
│   │   ├── db/             PostgreSQL / PGlite adapters and migrations
│   │   ├── services/       email (console/SMTP), SMS (console/Twilio), Google token verifier
│   │   └── jobs/           data retention
│   ├── test/               end-to-end tests (HTTP + WebSocket against an embedded database)
│   └── Dockerfile
├── docs/                   GitHub Pages website
├── deploy/Caddyfile        automatic HTTPS for self-hosting
├── docker-compose.yml      PostgreSQL + server (+ Caddy)
├── render.yaml             one-click Render deployment
└── .github/workflows/      CI, GitHub Pages deploy, EAS builds
```

---

## 3. Install and run locally

### Prerequisites

- **Node.js 24** (Expo SDK 58 requires ≥ 22.13). With nvm: `nvm install 24 && nvm use` (the repo has an `.nvmrc`).
- A phone (Android or iPhone) or an emulator/simulator.
- To run the full app (background location, Google sign-in) you need a **development build**, made either in the cloud with a free [Expo account](https://expo.dev/signup) and `npm i -g eas-cli`, or locally with Android Studio / Xcode.
- No database install is needed for development: the server falls back to embedded PostgreSQL (PGlite).

### Step 1 — start the server

```bash
cd server
cp .env.example .env
# Put a long random value in JWT_SECRET, e.g.:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
npm install
npm run dev
```

The API listens on `http://localhost:4000` (`GET /health` → `{"status":"ok"}`).
Data is stored in `server/.data/pglite`. With the default **console** providers, verification
codes for email and SMS are **printed in this terminal** — look for `CODE: 123456`.

### Step 2 — start the app

```bash
cd mobile
cp .env.example .env        # optional for local dev – leave EXPO_PUBLIC_API_URL empty
npm install
```

In development the app automatically talks to `http://<your computer's LAN IP>:4000` (the same
machine that serves the JavaScript bundle), so phones on the same Wi-Fi work without configuration.
Allow incoming connections to Node in your firewall if the phone can't connect.

Pick one way to run it:

| Option | Command | Notes |
|---|---|---|
| **A. Expo Go** (fastest look) | `npm run start:go`, then scan the QR code with Expo Go | Email/phone sign-in, groups and the live map work (on Android, Expo Go shows its built-in Google map instead of OpenFreeMap). **Google sign-in is hidden and location is shared only while the app is open.** |
| **B. Development build — cloud** (recommended) | `eas login`, then `npm run build:dev:android` (or `eas build --profile development --platform ios`), install the result, then `npm start` | Full feature set on a real device. iOS needs an Apple Developer account. |
| **C. Development build — local** | `npm run android` / `npm run ios` | Needs Android Studio / Xcode on this machine. |

For the iOS simulator use `eas build --profile development-simulator --platform ios`.

### Step 3 — try it

1. Sign up on two devices (e.g. a phone and an emulator) — read the email codes from the server terminal.
2. Device 1: **Create group** → share the code. Device 2: **Join with code**.
3. On each device tap **Start sharing**, read the disclosure, allow location.
4. Move around (or simulate a location: Android emulator ⋮ → Location; iOS simulator Features → Location → Freeway Drive) and watch the other device.

### Background location

Background sharing needs a **development, preview or production build** (Expo Go only shares while the app is open).

How it is kept alive:

| | Android | iOS |
|---|---|---|
| What keeps it running | A foreground service started when you tap *Start sharing* ("WeRoute is sharing your location" notification) | iOS background location mode (location indicator in the status bar) |
| Permission | *While using the app* — the foreground service makes that sufficient | *While Using*, then a one-time request to upgrade to *Always* |
| Screen off / app in background | ✅ keeps sharing | ✅ keeps sharing |
| App swiped away | ✅ the service keeps running on most phones | ⚠️ iOS stops location for apps the user force-quits; reopen WeRoute (it resumes automatically) |
| App killed by the system | Resumes when WeRoute is opened again | ✅ with *Always*, iOS relaunches WeRoute when you move |
| Phone restarted | Open WeRoute once | With *Always*, resumes when you move; otherwise open WeRoute once |

Design notes: the phone reports a position every 5 s (battery saver: 20 s) **with no distance filter**, and the uploader
decides what to send: at most every 4 s, when you moved more than 10 m (or the GPS accuracy), and at least once a minute
while parked. Nothing depends on JavaScript timers — Android pauses them in the background — and network timeouts are
enforced natively, so a dead connection can't stall background uploads. The last upload is saved, so the policy holds
even when Android runs the task while the app itself is closed, and the background task re-reads the user's choice, so
*Stop sharing* is honoured even if the app is closed a moment later. If Location was off when sharing started, tracking
registers again as soon as Location is back on and WeRoute is on screen (Android also offers a *Turn on* button). On Android the app checks battery
optimisation and guides the user to *Unrestricted* (some phone makers stop background apps otherwise,
see [dontkillmyapp.com](https://dontkillmyapp.com)); Android 13+ also asks once to allow the sharing notification.

**Test it on real phones before publishing** (preview builds: `npm run build:preview`):
1. Phone A and phone B join the same group; start sharing on A and accept all prompts (on iPhone choose *Change to Always Allow*).
2. Lock phone A and walk or drive for 10 minutes — phone B's map keeps moving and shows *Updated … ago* within seconds.
3. Leave phone A still for 5 minutes — B still shows A as updated within the last minute.
4. Switch A to airplane mode for a minute, then back — A's marker catches up within seconds.
5. Android: swipe WeRoute away from recent apps — the notification stays and sharing continues.
6. Tap *Stop sharing* on A — A's marker disappears from B's map immediately and the notification/indicator goes away.

### Useful commands

| | Server (`server/`) | Mobile (`mobile/`) |
|---|---|---|
| Dev | `npm run dev` | `npm start` / `npm run start:go` |
| Tests | `npm test` | `npm test` |
| Type check | `npm run typecheck` | `npm run typecheck` |
| Lint | – | `npm run lint` |
| Build | `npm run build` → `npm start` | `npm run build:preview` / `npm run build:production` |
| Maintenance | `npm run migrate` (run migrations manually) | `npm run doctor` (Expo dependency check) |

---

## 4. Configuration reference

### Server (`server/.env`) — all values are validated at startup

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `production` enables strict checks (Postgres, real secrets, real email/SMS providers). |
| `PORT`, `HOST` | `4000`, `0.0.0.0` | Listen address. |
| `DATABASE_URL` | – | PostgreSQL URL. **Required in production.** Empty in dev = embedded PGlite. |
| `DATABASE_SSL` | `false` | `true` if your provider requires TLS. |
| `JWT_SECRET` | – | **Required**, ≥ 32 random characters. Signs access tokens and hashes codes. |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access-token lifetime (15 min). |
| `REFRESH_TOKEN_TTL_DAYS` | `60` | Inactivity before a session expires (sliding). |
| `TRUST_PROXY` | `false` | Number of proxies in front (use `1` on Render/Fly/behind Caddy). |
| `CORS_ORIGINS` | – | Browser origins allowed to call the API (not needed for the apps). |
| `RATE_LIMIT_ENABLED` | `true` | Rate limits for auth, codes, joins and location updates. |
| `EMAIL_PROVIDER` | `console` | `console` (prints codes) or `smtp`. |
| `SMTP_URL`, `EMAIL_FROM` | – | e.g. `smtps://user:pass@smtp.example.com:465`. |
| `SMS_PROVIDER` | `console` | `console`, `twilio` or `disabled` (hides phone sign-in). |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | – | Twilio Verify credentials. |
| `PHONE_DEFAULT_COUNTRY` | – | e.g. `IN`/`US`, used when a number has no `+country` prefix. The app also sends the phone's region. |
| `GOOGLE_CLIENT_IDS` | – | Comma-separated OAuth client IDs accepted as ID-token audience (Web + iOS). Empty = Google sign-in off. |
| `ALLOW_CONSOLE_PROVIDERS` | `false` | Allow console email/SMS in production (demo deployments only). |
| `LOCATION_RETENTION_HOURS` | `24` | Positions older than this are deleted. |
| `MAX_GROUPS_PER_USER`, `MAX_MEMBERS_PER_GROUP` | `20`, `50` | Abuse limits. |
| `REDIS_URL` | – | Enables the Socket.IO Redis adapter for multiple server instances. |
| `PUBLIC_WEB_URL` | – | Your GitHub Pages URL (returned by `/v1/config`). |

### Mobile (`mobile/.env` locally, **EAS environment variables** for cloud builds)

| Variable | Used | Description |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | runtime | Server URL. Empty in dev = auto LAN IP. **Must be `https://` in preview/production builds.** |
| `EXPO_PUBLIC_WEB_URL` | runtime | GitHub Pages URL for privacy/terms/invite links, e.g. `https://you.github.io/weroute`. |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | runtime | Google **Web** OAuth client ID (required for Google sign-in on both platforms). |
| `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` | runtime | Google **iOS** OAuth client ID (Google sign-in on iOS). |
| `GOOGLE_IOS_URL_SCHEME` | build | Reversed iOS client ID, e.g. `com.googleusercontent.apps.123-abc`. |
| `APP_BUNDLE_ID` | build | Optional override of the app ID. Prefer changing the app ID (`com.shanayshah.weroute`) in `app.config.ts` itself: `eas submit` and `eas credentials` read the committed config, not EAS variables. |
| `APP_VARIANT` | build | Set by `eas.json`: `development` / `preview` / `production` (separate app ids, side-by-side installs). |
| `EAS_PROJECT_ID`, `EXPO_OWNER` | build | Optional overrides. `eas init` saves both in `mobile/app.json` (commit it). |

`EXPO_PUBLIC_*` values are compiled into the app — never put secrets in them.

---

## 5. Setting up sign-in providers and maps

### Email (production)
Use any SMTP service (Amazon SES, SendGrid, Mailgun, Postmark, Resend, Brevo…):
`EMAIL_PROVIDER=smtp`, `SMTP_URL=smtps://USER:PASS@HOST:465`, `EMAIL_FROM=WeRoute <no-reply@yourdomain.com>`.
Set up SPF/DKIM for your domain so codes don't land in spam.

### Phone numbers (Twilio Verify)
1. Create a [Twilio](https://www.twilio.com/) account → **Verify** → create a service.
2. Set `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`.
3. Twilio generates, sends and checks the codes; WeRoute still enforces its own cooldown (60 s), hourly limit (5) and 5 attempts per code.
   SMS costs money per message — use Twilio's fraud guard / geo permissions to block countries you don't serve.

### Google Sign-In
In [Google Cloud Console](https://console.cloud.google.com/):
1. **APIs & Services → OAuth consent screen**: configure it (app name, support email, privacy policy URL from GitHub Pages).
2. **Credentials → Create OAuth client ID**, three times:
   - **Web application** → this is `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`.
   - **Android** → package `com.shanayshah.weroute` (plus `.dev` / `.preview` variants if you use them) and the **SHA-1** from `eas credentials -p android` (and, after the first Play upload, the *App signing key* SHA-1 from Play Console → App integrity).
   - **iOS** → bundle ID → `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`; its reversed form (`com.googleusercontent.apps.…`) → `GOOGLE_IOS_URL_SCHEME`.
3. Server: `GOOGLE_CLIENT_IDS=<web client id>,<ios client id>`.
4. Rebuild the app (native config changed). Google sign-in does not work in Expo Go.

> **App Store note (guideline 4.8):** if you offer Google sign-in on iOS, Apple may require *Sign in with Apple* as well.
> The app hides the Google button on iOS until `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` is set, so you can ship iOS with email + phone
> sign-in first, or add Sign in with Apple (`expo-apple-authentication`) before enabling Google on iOS.

### Maps — nothing to set up
- **Android** draws the map with [MapLibre](https://maplibre.org/) and free [OpenFreeMap](https://openfreemap.org/) tiles
  built from OpenStreetMap: no API key, no account, no card. The credit line at the bottom left is required by the
  OpenStreetMap licence; tapping it shows the full credits. To use another MapLibre style (self-hosted, MapTiler, …),
  change `MAP_STYLE_URL` and `ATTRIBUTION` in [`MapLibreGroupMap.tsx`](mobile/src/components/map/MapLibreGroupMap.tsx).
- **iOS** uses Apple Maps (no key).
- [`mobile/react-native.config.js`](mobile/react-native.config.js) links each map library only on the platform that
  uses it, so Android builds contain no Google Maps code and iOS builds no MapLibre code.

---

## 6. Deploying the server

Requirements for any host: Node 24 or Docker, PostgreSQL 14+, **WebSocket support**, HTTPS.
Migrations run automatically at startup (guarded by an advisory lock, safe with several instances).
Health check: `GET /health` (process up), `GET /ready` (database reachable).

### Option A — Render (managed, quickest)
1. Push the repository to GitHub (see [section 11](#11-publishing-step-by-step)).
2. Render dashboard → **New + → Blueprint** → select the repository. [`render.yaml`](render.yaml) creates the Docker web service and a PostgreSQL database, generates `JWT_SECRET` and sets `TRUST_PROXY=1`.
3. Fill in the prompted values: `SMTP_URL`, `EMAIL_FROM`, `GOOGLE_CLIENT_IDS`, `PUBLIC_WEB_URL`. Phone sign-in starts **disabled**; to enable it set `SMS_PROVIDER=twilio` and the `TWILIO_*` values.
4. Your API URL is `https://weroute-api.onrender.com` (or similar) — use it as `EXPO_PUBLIC_API_URL`.
   Free instances sleep when idle, which drops live connections — use a paid instance for real use.

### Option B — your own server with Docker Compose (VPS: Hetzner, DigitalOcean, Lightsail, …)
```bash
# on the server, in the repository folder
cp server/.env.example server/.env    # set JWT_SECRET, SMTP/Twilio/Google values, TRUST_PROXY=1
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env   # read by docker compose
# Point a DNS A record (e.g. api.example.com) at the server, open ports 80 and 443, then:
DOMAIN=api.example.com docker compose --profile tls up -d --build
```
Caddy obtains and renews a Let's Encrypt certificate automatically and proxies WebSockets.
Without `--profile tls` the API is plain HTTP on port 4000 (put your own TLS proxy in front).
Back up the `db-data` volume (e.g. nightly `docker compose exec db pg_dump -U weroute weroute > backup.sql`).

### Option C — any Node or container platform (Fly.io, Railway, Cloud Run, Azure, ECS…)
Build `server/Dockerfile` (or run `npm ci && npm run build && npm start` in `server/`), provide a
PostgreSQL `DATABASE_URL` (set `DATABASE_SSL=true` if required), `JWT_SECRET`, providers and `TRUST_PROXY=1`.
Make sure the platform keeps WebSocket connections open (idle timeout ≥ 60 s).

### Scaling out
The app connects with the WebSocket transport only, so **no sticky sessions** are needed. For more than
one instance set `REDIS_URL` (Socket.IO Redis adapter). The per-email/per-user limits are per instance;
IP limits and the code limits stored in PostgreSQL still apply globally.

---

## 7. Building and publishing the mobile apps

Builds run on Expo's cloud (EAS): **no Mac is needed for iOS builds**, but you need an
[Apple Developer Program](https://developer.apple.com/programs/) membership for iOS and a
[Google Play Console](https://play.google.com/console) account for Android.

### One-time setup
1. **App ID** — `com.shanayshah.weroute`, set in [`mobile/app.config.ts`](mobile/app.config.ts) and as `androidPackage` in
   [`docs/assets/config.js`](docs/assets/config.js) (both must match). It can't be changed after the first store upload.
2. **Link the Expo project:**
   ```bash
   npm install -g eas-cli
   cd mobile
   eas login
   eas init            # creates the project on expo.dev and saves its ID and owner in mobile/app.json
   ```
   Commit `mobile/app.json` — the project ID isn't a secret, and builds started from GitHub need it.
3. **Build-time variables.** A value can go to several EAS environments at once. Values read by `app.config.ts` must use
   `plaintext` or `sensitive` visibility (not `secret`):
   ```bash
   eas env:set --environment preview --environment production --name EXPO_PUBLIC_API_URL --value https://api.example.com --visibility plaintext
   eas env:set --environment preview --environment production --name EXPO_PUBLIC_WEB_URL --value https://you.github.io/weroute --visibility plaintext
   # plus the Google sign-in variables if you use them (section 5); maps need no key
   ```
   Development builds use your computer's server automatically when `EXPO_PUBLIC_API_URL` isn't set.
   `eas env:pull --environment development` writes the variables to a local `.env.local`.

### Build profiles ([`mobile/eas.json`](mobile/eas.json))
| Profile | Command | Result |
|---|---|---|
| `development` | `npm run build:dev:android` / `npm run build:dev:ios` | Dev client for daily development (`npm start`). |
| `preview` | `npm run build:preview` | Installable test builds: Android **APK**, iOS ad-hoc (register test iPhones with `eas device:create`). |
| `production` | `npm run build:production` | Store builds (Android **AAB**, iOS **IPA**), build numbers auto-increment. |

### Publishing to Google Play
1. Play Console → **Create app**. Complete *App content*: privacy policy URL (`…/privacy.html`), **Data safety** (location: precise, collected, required for functionality; personal info: name, email, phone; data encrypted in transit; deletion available), ads (none), content rating, target audience.
2. **Data deletion**: add the account deletion URL (`…/delete-account.html`).
3. **Foreground service permissions** (Android 14+): declare *Location* — "shares the user's live location with their group while they choose to share; started by the user" and link a short screen recording.
   The app does **not** request background location (`ACCESS_BACKGROUND_LOCATION` is explicitly removed), so no background-location review is needed.
4. **First upload by hand** (the Google Play API can't create an app's first release): download the `.aab` from the build page on expo.dev → Play Console → *Test and release → Testing → Internal testing → Create new release* → upload. Later releases: `npm run submit:android` (asks once for a Google service-account JSON key, see the `eas submit` docs); it uploads to the *internal* track — promote it in Play Console.
5. New **personal** developer accounts must run a *closed test* with at least 12 testers for 14 days before they can apply for production access.

### Publishing to the App Store
1. App Store Connect → **New app** with your bundle id.
2. **App Privacy**: Precise Location, Name, Email, Phone, User ID — linked to the user, used for app functionality, **not** for tracking.
3. Review notes: explain that background location (including the optional *Always* permission) is used only while the user has turned sharing on, to keep showing their live position to their group even if iOS closes the app (location indicator visible the whole time), and **provide a demo account** (an email account that is already verified, plus a group join code).
4. `npm run submit:ios` (EAS can create the App Store Connect app/API key for you), then submit for review.

### Automating builds from GitHub
[`.github/workflows/eas-build.yml`](.github/workflows/eas-build.yml) runs builds on demand (Actions → *EAS build* → Run workflow).
Add an Expo access token as the repository secret `EXPO_TOKEN`.

---

## 8. GitHub Pages website

The [`docs/`](docs) folder is a complete static site:

| Page | Purpose |
|---|---|
| `index.html` | Landing page (features, FAQ, store buttons). |
| `join/index.html` | Invite links: `https://<you>.github.io/<repo>/join/?code=ABCD2345` shows the code, opens the app (Android intent URL with Play Store fallback, `weroute://` on iOS) and links to the stores. |
| `privacy.html` | Privacy policy matching what the code does (required by both stores). |
| `terms.html` | Terms of use. |
| `delete-account.html` | Account deletion instructions (required by Google Play). |
| `support.html` | Support / troubleshooting page (App Store "Support URL"). |

**Customise:** edit [`docs/assets/config.js`](docs/assets/config.js) (publisher name, contact email, store links, app scheme and
Android package). Have the privacy policy and terms reviewed for your jurisdiction and update their "Last updated" dates.

**Publish** (after pushing the repository to GitHub):
1. Repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push to `main` (or run the *Deploy website* workflow). [`pages.yml`](.github/workflows/pages.yml) uploads `docs/` and deploys it.
3. The site is at `https://<your-user>.github.io/<repo-name>/`. Use that URL for `EXPO_PUBLIC_WEB_URL` (app) and `PUBLIC_WEB_URL` (server).

Alternative without Actions: *Source: Deploy from a branch → `main` → `/docs`*.
Optional: add a custom domain (Settings → Pages) — that also lets you add Android App Links / iOS Universal Links later.

---

## 9. Security, privacy and authorization

**Authentication**
- Passwords hashed with **Argon2id** (OWASP parameters); common passwords rejected; generic "incorrect email or password" errors with timing equalisation (no account enumeration). Password reset always answers "sent".
- **Access tokens**: HS256 JWT, 15 min. **Refresh tokens**: opaque, stored as SHA-256 hashes, **rotated on every use**, sliding 60-day expiry. Replaying the previous token within 60 s returns the *same* replacement (idempotent — safe for lost responses and for the app and its background task refreshing at once); replaying it later revokes the whole session (theft detection).
- Every request checks that the session is still active, so sign-out, "sign out everywhere", password changes and account deletion take effect immediately — including closing open WebSocket connections.
- One-time codes: 6 digits, stored as HMACs, 10 min expiry, 5 attempts (counted atomically), 60 s resend cooldown, 5 per hour.
- Google ID tokens verified against Google's keys (issuer, audience, expiry). **Account pre-hijacking protection**: if someone registered an email without verifying it and the real owner later signs in with Google, the unverified password and its sessions are removed.
- Tokens are kept in the iOS Keychain / Android Keystore (`expo-secure-store`, *after first unlock, this device only*), readable by the background task while the phone is locked.
- Rate limits per IP and per user/email on auth, codes, joins (also brute-force protection for join codes: 32⁸ ≈ 1.1 trillion codes) and location updates. Helmet headers, 32 KB body limit, strict input validation (zod).

**Authorization** — enforced on the server ([`server/src/modules/groups/policy.ts`](server/src/modules/groups/policy.ts)); the app only hides buttons:

| Action | Owner | Admin | Member |
|---|:-:|:-:|:-:|
| See the map, share location, leave | ✅ | ✅ | ✅ |
| Edit settings (name, approval, lock, end time), replace code | ✅ | ✅ | – |
| Approve / reject join requests, view & lift bans | ✅ | ✅ | – |
| Remove / ban members | ✅ | members only | – |
| Promote / demote admins, transfer ownership, delete group | ✅ | – | – |

Non-members get `404` (group existence isn't revealed); pending members see nothing until approved;
banned users can't rejoin; locked/full/expired groups reject joins. When the owner leaves or deletes
their account, ownership passes to the longest-serving admin, otherwise member; an empty group is deleted.

**Location privacy**
- Only the latest position is stored (no history), deleted after 24 h, immediately on "stop sharing", and never stored when nobody can see it.
- Visible only to active members of groups where your sharing is on; out-of-order points are ignored and future timestamps clamped.
- Users must verify an email, phone or Google account before using groups.

---

## 10. Testing and CI

```bash
cd server && npm test     # 46 end-to-end tests: auth flows, token rotation/reuse, OTP limits, Google linking,
                          # authorization matrix, approvals/bans/locks/expiry, location privacy, realtime events
cd mobile && npm test     # 30 tests: token refresh & session expiry edge cases, native timeouts, location upload policy
                          # (also across app restarts), stop-sharing guarantees, Location on/off recovery, invite codes,
                          # map accuracy circles
```
The server tests start the real HTTP + Socket.IO server against an in-memory PostgreSQL (PGlite), so they need nothing installed.

[`ci.yml`](.github/workflows/ci.yml) runs on every push/PR: server type check, tests, build and Docker image;
mobile type check, lint, tests and a full JavaScript bundle for Android and iOS.

Note: `mobile/package.json` excludes `react-native` from `expo install --check`, because Expo's SDK 58 metadata
disagrees with itself (0.88.1 vs 0.88.2, which the official template ships); `expo-doctor` passes all checks.

---

## 11. Publishing step by step

Nothing has been committed or pushed anywhere. Follow these steps in order; each one links to the detailed section.
Want to try everything without paying first? See [section 12, free setup](#12-free-setup-testing-and-small-groups).

### Step 1 — put the code on GitHub
1. On GitHub: **New repository** → name it `weroute` → leave *Add a README*, *.gitignore* and *license* **unticked**
   (an empty repository avoids a conflict on the first push). Public or private both work, but GitHub Pages on a
   private repository needs a paid GitHub plan.
2. In a terminal, inside the extracted `weroute` folder:
   ```bash
   git init -b main
   git add .
   git ls-files | grep -E '(^|/)(\.env|node_modules|\.data)(/|$)' || echo "OK - no secrets staged"
   git commit -m "Initial commit: WeRoute"
   git remote add origin https://github.com/<you>/weroute.git
   git push -u origin main
   ```
   Over HTTPS GitHub asks for your username and a **personal access token** instead of your password
   (or run `gh auth login` once with the GitHub CLI). SSH works too: `git@github.com:<you>/weroute.git`.
3. Open the **Actions** tab: *CI* runs the server and app checks and should turn green.

`.gitignore` keeps `node_modules`, `.env` files, the local database and generated native folders out of git,
so secrets in `server/.env` are never uploaded.

### Step 2 — publish the website (GitHub Pages)
1. Edit [`docs/assets/config.js`](docs/assets/config.js) (your contact email), commit and push.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**. The *Deploy website* run from your
   first push fails because Pages wasn't enabled yet — that's expected: **Actions → Deploy website → Run workflow**.
3. The site is at `https://<you>.github.io/weroute/`. The stores need `…/privacy.html`, `…/support.html` and `…/delete-account.html`.

Details: [section 8](#8-github-pages-website).

### Step 3 — deploy the server
Render: **New + → Blueprint** → pick the repository ([section 6, option A](#option-a--render-managed-quickest)).
Set `PUBLIC_WEB_URL` to the website URL from step 2. When it's live, `https://<your-api>/health` returns `{"status":"ok"}`.

### Step 4 — build test apps and check background sharing
The app ID is already set (`com.shanayshah.weroute`, see [section 7](#one-time-setup)), so:
```bash
npm install -g eas-cli
cd mobile
npm install
eas login
eas init                       # saves the project ID and owner in mobile/app.json
git add app.json app.config.ts && git commit -m "Link EAS project" && git push
# set EXPO_PUBLIC_API_URL (your https server URL) and EXPO_PUBLIC_WEB_URL with eas env:set — see section 7
npm run build:preview
```
Install the builds on two phones (Android APK link / iOS ad-hoc, after `eas device:create`) and run the
[background test checklist](#background-location). Expo Go can't test background sharing.

### Step 5 — release to the stores
```bash
npm run build:production
npm run submit:android
npm run submit:ios
```
The very first Android release must be uploaded by hand in Play Console. Then complete the store forms (Data safety,
foreground-service declaration, App Privacy, review notes with a demo account) — see [section 7](#7-building-and-publishing-the-mobile-apps). After approval, add the store links to
`docs/assets/config.js` and push.

### Publishing changes later
Commit and push as usual (`git add .`, `git commit -m "…"`, `git push`). Then:

| You changed | What happens / what to do |
|---|---|
| Anything | *CI* re-runs the type checks, tests and builds. |
| `docs/` | *Deploy website* republishes the site automatically (about a minute). |
| `server/` | Render rebuilds and redeploys automatically; database migrations run at startup. Keep API changes backwards compatible, because people update their apps at different times. |
| `mobile/` | Raise `version` in [`mobile/app.config.ts`](mobile/app.config.ts) (e.g. `1.0.1`), then `npm run build:production` and `npm run submit:android` / `npm run submit:ios`. Build numbers increase automatically. |

---

## 12. Free setup (testing and small groups)

Everything except the iPhone app can run without paying, which is enough to test with friends before you spend
anything. The iPhone side is on hold here: installing on other people's iPhones or publishing to the App Store needs
the Apple Developer Program.

| Part | Free option | Limits |
|---|---|---|
| Code and website | GitHub + GitHub Pages ([section 11](#11-publishing-step-by-step), steps 1–2) | The repository must be public for free Pages |
| Email codes | Gmail with an [app password](https://myaccount.google.com/apppasswords) | Gmail's daily sending limit |
| Server | **A.** Render *Free* + Neon *Free* PostgreSQL, or **B.** your computer + a Cloudflare quick tunnel | A: sleeps after 15 min without traffic and takes about a minute to wake up. B: the computer must stay on, and the address changes on every start |
| Map | MapLibre + OpenFreeMap (built in) | None: no key, no account |
| Android builds | Expo's free plan | 15 Android builds a month, low-priority queue |
| Android distribution | Share the APK (link from expo.dev or a GitHub Release) | People must allow "Install unknown apps" and install updates themselves |

Google is rolling out *Android developer verification*: since 30 September 2026 in Brazil, Indonesia, Singapore and
Thailand, and globally from 2027, certified Android devices only install apps from registered developers. A free
[limited distribution account](https://developer.android.com/developer-verification/guides/limited-distribution)
covers sharing with up to 50 devices; wider distribution needs a Play Console or full Android Developer Console account.

### Option A — Render Free + Neon (fixed address, no computer needed)
1. [neon.com](https://neon.com) → sign up (no card) → create a project → copy the **connection string**.
2. Render → **New → Web Service** → your repository → *Language* **Docker**, *Root Directory* `server`,
   *Instance Type* **Free**, *Advanced → Health Check Path* `/health`. (Not the Blueprint: `render.yaml` uses a paid
   instance and Render's own database, whose free tier expires after 30 days.)
3. Environment variables:
   ```
   NODE_ENV=production
   DATABASE_URL=<Neon connection string>
   DATABASE_SSL=true
   JWT_SECRET=<output of: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))">
   TRUST_PROXY=1
   EMAIL_PROVIDER=smtp
   SMTP_URL=smtps://yourname%40gmail.com:<app-password>@smtp.gmail.com:465
   EMAIL_FROM=WeRoute <yourname@gmail.com>
   SMS_PROVIDER=disabled
   PUBLIC_WEB_URL=https://<you>.github.io/weroute
   ```
   Only testing by yourself? `EMAIL_PROVIDER=console` with `ALLOW_CONSOLE_PROVIDERS=true` prints the codes in
   Render's **Logs** instead of emailing them.
4. Use the service address (`https://….onrender.com`) as `EXPO_PUBLIC_API_URL`; `…/health` should return `{"status":"ok"}`.
   After 15 quiet minutes the server sleeps and the next request wakes it in about a minute (the first screen may say it
   can't reach the server — try again). While someone is sharing, their regular updates keep it awake.

Neon's free plan keeps the database permanently: 1 GB per project; it pauses after 5 idle minutes and wakes on the next query.

### Option B — your computer + Cloudflare quick tunnel (no accounts)
```bash
brew install cloudflared
cd server && npm run dev                                       # terminal 1: sign-up codes appear here
caffeinate -i cloudflared tunnel --url http://localhost:4000   # terminal 2: also keeps the Mac awake
```
Use the printed `https://….trycloudflare.com` address as `EXPO_PUBLIC_API_URL`. Quick tunnels are for testing: the
address changes every time the tunnel starts (each new address needs a new app build) and the computer must stay on.

### Build and share the Android app
After `eas login` and `eas init` ([section 7](#one-time-setup)):
```bash
cd mobile
eas env:set --environment preview --name EXPO_PUBLIC_API_URL --value https://<your server> --visibility plaintext
eas env:set --environment preview --name EXPO_PUBLIC_WEB_URL --value https://<you>.github.io/weroute --visibility plaintext
eas build --profile preview --platform android
```
Send people the install link from the build page, or attach the `.apk` to a GitHub Release (**Releases → Draft a new
release**) for a permanent download link you can also put on your website. Android asks to allow installs from the
browser; a newer APK installs over the old one. Then run the [background test checklist](#background-location).

---

## 13. Troubleshooting

| Problem | Fix |
|---|---|
| App says "Can't reach the WeRoute server" in development | Phone and computer on the same Wi-Fi; server running; allow Node through the firewall; or set `EXPO_PUBLIC_API_URL=http://<LAN-IP>:4000` in `mobile/.env` and restart with `npx expo start -c`. Android emulator → `http://10.0.2.2:4000`. |
| Works in dev, fails in a preview/production build | Release builds block plain HTTP — `EXPO_PUBLIC_API_URL` must be `https://`. Check the EAS environment variables. |
| I don't receive codes | With `console` providers the code is in the server log. In production check `SMTP_URL` / Twilio settings and spam folders. |
| Android map shows no streets, or "Map unavailable" | The map comes from OpenFreeMap over the internet: check the connection (and [openfreemap.org](https://openfreemap.org/)), then reopen the map. Members are still shown on a plain background meanwhile, and areas you've already viewed are cached. |
| `npm ci` fails on GitHub Actions, Render or EAS with a registry/host error | `package-lock.json` points at a private npm registry configured on your computer. Point the `"resolved"` URLs back to `https://registry.npmjs.org/` before pushing. |
| Google sign-in `DEVELOPER_ERROR` (Android) | The Android OAuth client's package/SHA-1 don't match the build (dev, preview, Play-signed). |
| Google button missing | Not shown in Expo Go, when `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (and on iOS `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`) is empty, or when the server has no `GOOGLE_CLIENT_IDS`. |
| Sharing stops with the screen off (Android) | Phone-maker battery savers: Settings → Apps → WeRoute → Battery → *Unrestricted* (the app shows this tip once, and *Profile → Background sharing* links to it). See [dontkillmyapp.com](https://dontkillmyapp.com). |
| Sharing stopped (iPhone) | iOS ends location updates when an app is force-quit; reopening WeRoute resumes sharing. Set Settings → WeRoute → Location → *Always* so iOS can also relaunch it after closing it itself. |
| "Background sharing isn't available in this build" | You're in Expo Go — use a development build. |
| Server refuses to start in production | Read the message: it lists every invalid variable (missing `DATABASE_URL`, placeholder `JWT_SECRET`, console providers…). |

---

## 14. API reference

All endpoints are under `/v1`, JSON in/out. Errors look like `{ "error": { "code": "group_full", "message": "This group is full." } }`.
Authenticated endpoints need `Authorization: Bearer <accessToken>`.

| Method & path | Auth | Description |
|---|---|---|
| `GET /v1/config` | – | Enabled sign-in methods and limits. |
| `POST /auth/email/sign-up` · `/auth/email/sign-in` | – | `{email, password, displayName?, device?}` → `{user, tokens, isNewUser}` |
| `POST /auth/email/verify` · `/auth/email/resend` | ✅ | Verify email with `{code}` / resend the code. |
| `POST /auth/password/forgot` · `/auth/password/reset` | – | Request a code / `{email, code, newPassword}` → signs in, signs out other devices. |
| `POST /auth/phone/start` · `/auth/phone/verify` | – | `{phone, country?}` / `{phone, code}` → `{user, tokens, isNewUser}` |
| `POST /auth/google` | – | `{idToken}` → `{user, tokens, isNewUser}` |
| `POST /auth/refresh` | – | `{refreshToken}` → `{tokens}` (rotation). |
| `POST /auth/sign-out` · `/auth/sign-out-all` | – / ✅ | End this session (by refresh token) / all sessions. |
| `GET·PATCH·DELETE /me` | ✅ | Profile; delete requires `{confirm: "DELETE"}`. |
| `POST /me/password` · `GET /me/sessions` · `DELETE /me/sessions/:id` | ✅ | Password, signed-in devices. |
| `GET·POST /groups` · `POST /groups/join` | ✅ | List / create / join with `{code}`. |
| `GET·PATCH·DELETE /groups/:id` | ✅ | Detail with members and locations / settings / delete. |
| `POST /groups/:id/code` · `/leave` · `/transfer` | ✅ | Replace code / leave / `{userId}` new owner. |
| `PATCH /groups/:id/me` | ✅ | `{sharingEnabled}` for this group. |
| `POST /groups/:id/members/:userId/approve` · `PATCH …/members/:userId` · `DELETE …/members/:userId?ban=true` | ✅ | Approve / `{role}` / remove (or ban). |
| `GET /groups/:id/bans` · `DELETE /groups/:id/bans/:userId` | ✅ | Bans. |
| `POST /locations` · `DELETE /locations` | ✅ | `{points:[{lat,lng,accuracy,heading,speed,recordedAt}], battery}` → `{accepted, sharingGroups}` / stop sharing. |

**Socket.IO** (connect with `auth: { token: accessToken }`, WebSocket transport):
client → server with acknowledgements: `group:subscribe {groupId}` → `{ok, group, members}`, `group:unsubscribe`, `location:update`.
Server → client: `location`, `location:removed`, `member:joined|updated|left|removed|pending`, `group:updated|deleted|removed|approved`.
