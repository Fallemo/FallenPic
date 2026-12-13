# FallenPic

A fast, private, self-hosted photo & video gallery for your NAS or home server. It reads your existing photo folders **read-only** (it never moves, renames or edits a file), builds its own index and thumbnails, and gives you a modern web UI that also installs on your phone as an app.

Built for big libraries (tested on ~90,000 photos and 4,000 videos on a Synology DS923+).

## Features

- **Folders view** that mirrors your directory tree, with covers and a justified photo grid
- **Timeline** by month/year, **"On this day"** memories on the home page
- **Map** with photo clusters; photos without GPS can get a location from their folder rules or (optionally) a Google Timeline export
- **Places** page (optional, uses OpenStreetMap Nominatim to name places)
- **Albums & favorites**, multi-select, **slideshow**, zoom, swipe gestures on mobile
- **Share links** for a folder, a selection or a single file — optional password, expiry date, and download permission
- **Videos**: thumbnails, and automatic one-time H.264 conversion for formats browsers can't play (3gp, avi, wmv…)
- **Installable PWA** for iPhone/Android (Add to Home Screen) — no app store, no signing
- **Face recognition** (optional) — groups faces into people you can name, filter "together with…"
- **AI search by description** (optional, CLIP) — type "beach sunset" or "birthday cake"
- English and Romanian UI (more languages: see [Translating](#translating))
- No telemetry, no accounts, no cloud: everything stays on your server

## Screenshots

| | |
|---|---|
| ![Home](docs/screenshots/home.jpg) | ![Folder](docs/screenshots/folder.jpg) |
| ![Lightbox](docs/screenshots/lightbox.jpg) | ![Map](docs/screenshots/map.jpg) |
| ![Settings](docs/screenshots/settings.jpg) | |

<p>
<img src="docs/screenshots/mobile-home.jpg" width="240" alt="Mobile home">
<img src="docs/screenshots/mobile-lightbox.jpg" width="240" alt="Mobile viewer">
</p>

Sample photos are CC0 images from Wikimedia Commons — see [credits](docs/screenshots/CREDITS.md).

## Quick start (any Docker host)

```bash
git clone https://github.com/Fallemo/fallenpic.git
cd fallenpic
cp .env.example .env        # set PHOTOS_DIR to your photo folder
mkdir -p data               # FallenPic keeps its database and thumbnails here
docker compose up -d
docker logs fallenpic       # shows a one-time setup code
```

Open `http://<server-ip>:8098`, enter the setup code, choose a password and a language, pick which folders to include, decide which optional features to turn on — done. Indexing starts in the background and the gallery fills up as it goes.

### Synology (Container Manager)

1. Copy the project folder to the NAS, e.g. `/volume1/docker/fallenpic/`, create `.env` from `.env.example` (`PHOTOS_DIR=/volume1/photo`) and create an empty `data` folder next to `compose.yml` (Synology's Docker doesn't create bind-mount folders for you).
2. **Container Manager → Project → Create**, choose that folder; it picks up `compose.yml`. Start the project.
3. Open the log of the `fallenpic` container to read the setup code, then browse to `http://<nas-ip>:8098`.

If your photos were indexed by Synology Photos, FallenPic reuses its existing thumbnails (`@eaDir`) where available, which makes the first view much faster.

### Optional AI features

Face recognition and AI search live in two separate containers so that people who don't want them never run them:

```bash
docker compose --profile ai up -d
```

Both stay **idle until you enable them in Settings** (⚙). Each downloads its model on first use (faces ≈ 300 MB, search ≈ 100 MB) and then works in the background at the lowest CPU priority. On a NAS CPU, indexing a large library takes many hours to days — you can switch them off again at any time and progress is kept.

## Configuration

Most things are in the app: **Settings (⚙)** → included folders, optional features, language, scan interval, password.

Environment variables (all optional) for the `fallenpic` service:

| Variable | Purpose |
|---|---|
| `FP_PORT` (in `.env`) | host port for the web UI (default 8098) |
| `TZ` (in `.env`) | time zone |
| `FP_PASSWORD` | skip the first-run wizard and use this password (not recommended; the wizard stores a salted hash instead) |
| `FP_NOGEO=1` | never contact Nominatim, whatever the settings say |
| `FP_HA_KEY` | enable the Home Assistant photo-frame endpoints (see below) |
| `FP_FRAME_SKIP` | top-level folders to leave out of the photo frame, e.g. `Documents,Receipts` |

## Using it from outside your home

Put it behind a reverse proxy with HTTPS (Synology: *Control Panel → Login Portal → Advanced → Reverse Proxy*; or Caddy, Traefik, nginx…). The app sets secure cookies when it sees HTTPS, trusts one proxy hop, rate-limits login attempts and sends security headers. Use a strong password. Anything you share via a link is readable by whoever has the link (and the password, if you set one).

> Don't expose the port directly over plain HTTP.

## Privacy

- Your photos are mounted read-only and are never uploaded anywhere.
- The browser loads map tiles from OpenStreetMap when you open the Map page.
- **Place names** (off by default) send *rounded* coordinates (~1 km) to Nominatim. Turn it off in Settings or with `FP_NOGEO=1`.
- AI models are downloaded once from their public hosting (Hugging Face / insightface releases) and run locally.
- No analytics, no telemetry.

## Optional power-user features

### Google Timeline import
If you export your Google Maps Timeline (iOS/Android on-device export, `Timeline.json`), FallenPic can use it to place photos that have no GPS:

```bash
cp Timeline.json data/timeline/Timeline.json       # create the folder first
docker exec fallenpic node timeline.js
```
Photos with EXIF GPS keep their own location; the Timeline fills in the rest (interpolated between known points). The file contains your movements — keep it private and never commit it.

### Folder → place rules
For folders you know the location of (e.g. `Trips/Paris 2019`), create `data/places.tsv` (tab-separated: `folder-prefix<TAB>place query<TAB>optional SQL condition`) and run `docker exec fallenpic node geoplaces.js`. See the comments in `geo.js` for the format (`$` suffix = exact folder, `!` prefix = override GPS).

### Home Assistant photo frame
With `FP_HA_KEY` set, `/ha/potd.jpg?key=…` ("on this day" with caption) and `/ha/frame.jpg?key=…` (random photo, or from an album named "Nest") return 1280×750 images for Nest Hub / any display, served to private-network clients only.

## Backups & updates

- Everything FallenPic creates lives in `./data` (SQLite database with your albums, favorites, people names and share links, plus a thumbnail cache that can be rebuilt). Back up `data/fallenpic.db`.
- Update: `docker compose pull && docker compose up -d` (or `git pull && docker compose up -d --build`).

## Translating

The UI text lives in the code in Romanian (the original language). `public/i18n/en.json` maps it to English; copy it to `public/i18n/<code>.json`, translate the values, and add the code to the language selectors (`wizard()` in `public/app.js`) and `LOCALES` in `public/i18n.js`. Run with `?i18n-debug` in the URL and read `window.__i18nMiss` in the browser console to see strings that still lack a translation. Pull requests welcome.

## Development

```bash
npm install
npm test                                   # small unit checks
FP_DATA=./data FP_PHOTOS=/path/to/photos node server.js
```
Stack: Node 22, Express, better-sqlite3, sharp, exifr, ffmpeg; vanilla JS front end (no build step); Python + ONNX Runtime workers for the AI features.

## Roadmap ideas

Multiple users with permissions per folder, more languages, upload from phone, RAW support.

## License

MIT — see [LICENSE](LICENSE).
