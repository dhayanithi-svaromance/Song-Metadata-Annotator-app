# Annotator v4 — Complete Documentation

Exhaustive reference for the pann/ragam annotation tool: architecture, data
model, every route, the frontend, every feature, packaging, configuration and
troubleshooting.

## Table of contents
1. [Overview & design principles](#1-overview--design-principles)
2. [Running it (development)](#2-running-it-development)
3. [File-by-file structure](#3-file-by-file-structure)
4. [Identity model (passwordless profiles)](#4-identity-model-passwordless-profiles)
5. [Data model (SQLite schema)](#5-data-model-sqlite-schema)
6. [Song ID format](#6-song-id-format)
7. [HTTP routes & JSON API](#7-http-routes--json-api)
8. [Frontend architecture](#8-frontend-architecture)
9. [Feature reference](#9-feature-reference)
10. [Keyboard shortcuts](#10-keyboard-shortcuts)
11. [Exports](#11-exports)
12. [Admin panel](#12-admin-panel)
13. [Merge tool (`merge_tool.py`)](#13-merge-tool-merge_toolpy)
14. [Packaging to a Windows `.exe`](#14-packaging-to-a-windows-exe)
15. [Configuration / environment variables](#15-configuration--environment-variables)
16. [Bundled vendor libraries](#16-bundled-vendor-libraries)
17. [Troubleshooting](#17-troubleshooting)
18. [What changed from v3 → v4](#18-what-changed-from-v3--v4)

---

## 1. Overview & design principles

- **Offline first.** All JS/CSS/fonts are bundled under `static/vendor/`. The
  app never needs the internet to run. (The single optional online feature is
  Tamil transliteration while typing — see §9.)
- **Distributed, file-per-user.** There is no central server or database. Each
  annotator's entire work is one SQLite file, `{name}.db`, sitting next to the
  app. The admin collects these files and merges them with `merge_tool.py`.
- **Passwordless.** The target users are music students/teachers with no
  technical background. There is no login, no account setup, no password. On
  first launch they type their name once; it is remembered forever.
- **Human-annotated only.** No AI assistance — the dataset stays fully human.
- Backend: **Flask** + **SQLite** + **Flask-Login** (used only to carry the
  passwordless profile session). Frontend: vanilla JS + jQuery + Select2 +
  **WaveSurfer.js v7**.

---

## 2. Running it (development)

```bash
pip install -r requirements.txt      # Flask, Werkzeug, Flask-Login
python app.py
```

- Prints `Annotator v4 — http://127.0.0.1:5000` and serves there.
- If port 5000 is taken, it automatically tries 5001…5020 and prints the one
  it used.
- Data (databases, `profile.json`, `.secret_key`, uploaded audio) is written to
  the project folder in dev mode.

---

## 3. File-by-file structure

| File | Purpose |
|------|---------|
| `app.py` | Flask application: path/frozen handling, secret key, all routes and JSON APIs, export helpers, and the `__main__` launcher (port fallback + browser auto-open when packaged). |
| `database.py` | `SCHEMA_SQL` (all tables), connection helpers, `init_db`, per-user db path resolution, `ensure_user_db`, Song-ID generation (`annotator_code`, `artist_code_from_name`, `next_seq_for_artist`, `make_song_id`), row→dict helpers. |
| `auth.py` | Passwordless identity: `profile.json` load/save/clear, Flask-Login `User`, `establish_profile_session`, session accessors, `admin_required`, `before_request` auto-login, `list_annotators`. |
| `merge_tool.py` | Standalone CLI (no Flask). Merges many `{name}.db` files into `master.db`, remaps ids, resolves song-id collisions, computes inter-annotator flags, writes `master_export.csv` + `.yaml`. |
| `Annotator_v4.spec` | PyInstaller one-file spec; bundles `templates/` + `static/`. |
| `requirements.txt` | `Flask`, `Werkzeug`, `Flask-Login`. |
| `templates/welcome.html` | First-run name entry. |
| `templates/index.html` | Main 3-panel UI + scan modal + preview popup. |
| `templates/admin.html` | Admin stats/export page (only the `admin` profile can reach it). |
| `static/css/style.css` | All styling. |
| `static/js/auth.js` | `window.API` (get/post/upload), `window.toast`, `escapeHtml/escapeAttr`, export dropdown. |
| `static/js/queue.js` | `window.Queue`: render/group/progress/navigation of the song list. |
| `static/js/main.js` | Everything else: WaveSurfer main player, form serialize/populate, element ranges + waveform tags + preview, motif/emotion region tools, folder scan, keyboard, transliteration, retag. |
| `static/vendor/` | Bundled libraries (see §16). |

---

## 4. Identity model (passwordless profiles)

- **`profile.json`** (next to the data) stores `{"username": "...", "full_name": "..."}`.
- On first request with no profile, the user is redirected to **`/welcome`**;
  they type a name; `save_profile()` writes `profile.json` and
  `establish_profile_session()` signs them in.
- On every later launch, a Flask **`before_request`** hook auto-signs-in from
  `profile.json` — the user goes straight to the app.
- **Admin:** if the name is exactly **`admin`** (case-insensitive), the user's
  role is `admin` and the **நிர்வாகம்** link + `/admin` page become available.
  Any other name is a regular `annotator` and never sees admin.
- **Change name:** the header link **பெயர் மாற்று** (`/switch`) clears the
  profile and returns to `/welcome`.
- Under the hood Flask-Login provides `current_user` and `@login_required`, but
  authentication is the profile — there is no password.

---

## 5. Data model (SQLite schema)

Every `{name}.db` gets the **full** schema (so each file is self-contained and
mergeable). Defined in `database.py:SCHEMA_SQL`.

### `users`
| column | type | notes |
|--------|------|------|
| id | INTEGER PK | local id within this db |
| username | TEXT UNIQUE | the person's name |
| password_hash | TEXT | unused (passwordless); kept for schema stability |
| full_name | TEXT | |
| role | TEXT | `admin` or `annotator` |
| created_at | TEXT | `datetime('now')` |

### `songs` (created when a folder/file is scanned)
| column | type | notes |
|--------|------|------|
| song_id | TEXT PK | e.g. `SEL_PANN_MS001` (see §6) |
| filename | TEXT | stored file name on disk |
| original_name | TEXT | original name from the pendrive/folder |
| original_path | TEXT | relative path at scan time |
| folder_name | TEXT | source folder |
| artist_name | TEXT | as entered at scan |
| artist_code | TEXT | 2–4 letter code (see §6) |
| tag | TEXT | `PANN` or `CARN` (per song; changeable) |
| file_hash | TEXT | MD5 of the file (dedupe + inter-annotator matching) |
| duration_sec | REAL | supplied by the browser |
| seq_no | INTEGER | per (tag, artist_code) sequence |
| status | TEXT | `pending` / `annotated` / `skipped` |
| verified | INTEGER | admin review flag |
| scanned_by | INTEGER | → users.id |
| scanned_at | TEXT | |

### `annotations` (one row per song per annotator — `UNIQUE(song_id, annotator_id)`)
Basic info: `song_name, composer, singer, record_date, record_year`
Classification: `ragam, thalam, pann, mozhi, song_type, instruments,
melam_number, kalam`
Element flags (derived from `element_tags`): `alapana_present, alapana_type,
alapana_start, alapana_end, niraval_present, niraval_start, niraval_end,
kalpanaswaram_present, kalpanaswaram_start, kalpanaswaram_end, sangathi_present,
sangathi_start, sangathi_end`
Other: `notes`, `time_spent_sec`, `session_id`, `saved_at`.

> `record_date`/`record_year` columns remain in the schema but are no longer
> collected by the UI. The single element `*_start`/`*_end`/`alapana_type`
> columns hold the **first** range of each element for convenience; the full
> set of ranges lives in `element_tags`.

### `element_tags` (multiple ranges per musical element)
| column | type | notes |
|--------|------|------|
| id | INTEGER PK | |
| song_id | TEXT | → songs |
| annotator_id | INTEGER | → users |
| element_type | TEXT | `alapana` / `niraval` / `kalpanaswaram` / `sangathi` |
| subtype | TEXT | alapana only: `Full` / `Short` / `Brief` |
| start_time | TEXT | `MM:SS.d` |
| end_time | TEXT | `MM:SS.d` |
| saved_at | TEXT | |

### `motif_tags`
`id, song_id, annotator_id, start_time, end_time, motif_layers, saved_at`

### `emotion_tags`
`id, song_id, annotator_id, start_time, end_time, emotion_primary,
emotion_2nd, emotion_3rd, saved_at`

---

## 6. Song ID format

```
{AnnotatorCode}_{TAG}_{ArtistCode}{SeqNo}
     SEL     _ PANN _   MS      001      →  SEL_PANN_MS001
```

- **AnnotatorCode** — first 3 uppercase letters of the annotator's name
  (`Selvam → SEL`, padded with `X` if shorter).
- **TAG** — `PANN` or `CARN`, chosen **per song** (default `PANN` at scan;
  changeable while annotating via the form's tag selector → `/api/retag`).
- **ArtistCode** — auto-derived from the artist name (initials for multi-word
  names: `M.S. Subbulakshmi → MSS`, `G.N. Balasubramaniam → GNB`; first 2
  letters for a single word; `Mixed → MIX`). The annotator can **override** it
  in the scan dialog.
- **SeqNo** — zero-padded 3-digit sequence per `(tag, artist_code)` group,
  continuing from the current max. Allocation re-checks for uniqueness so it
  never collides.

Song IDs are unique **within one annotator's db**. The same audio annotated by
two people appears under two ids (e.g. `SEL_PANN_MS001` and `RAM_PANN_MS001`) —
that is valid and is how inter-annotator agreement is captured. `merge_tool.py`
matches those by `file_hash`.

---

## 7. HTTP routes & JSON API

All API routes require a profile (auto-established); without one, browser
requests redirect to `/welcome` and API requests get `401`.

### Pages
| Method | Path | Description |
|--------|------|-------------|
| GET/POST | `/welcome` | First-run name entry (redirects to `/` if already onboarded). |
| GET | `/switch` | Forget the profile → back to `/welcome`. |
| GET | `/` | Main app (index.html). |
| GET | `/admin` | Admin page (admin profile only). |
| GET | `/audio/<filename>` | Serve an audio file. |

### Core API
| Method | Path | Body / params | Returns |
|--------|------|---------------|---------|
| GET | `/api/me` | – | current identity (username, role, is_admin, annotator_code, session_id) |
| POST | `/upload` | multipart `file` | `{filename}` (collision-safe stored name) |
| POST | `/api/scan_folder` | `{folder_name, artist_name, artist_code?, tag?, files:[{stored,original,duration,path}]}` | `{created, artist_code, queue}` |
| GET | `/api/queue` | – | `{queue:[songs…]}` |
| GET | `/api/annotation/<song_id>` | – | `{song, annotation}` (annotation includes `elements[]`) |
| POST | `/api/save_annotation` | full form incl. `elements[]` | `{queue}` (upserts, marks song annotated) |
| POST | `/api/retag/<song_id>` | `{tag}` | `{song_id (new), queue}` (re-mints id + cascades) |
| POST | `/api/skip/<song_id>` | – | `{queue}` |
| GET/POST | `/api/motif/<song_id>` · `/api/save_motif` | `{song_id,start_time,end_time,motif_layers}` | tags / `{id}` |
| POST | `/api/delete_motif/<id>` | – | `{status}` |
| GET/POST | `/api/emotion/<song_id>` · `/api/save_emotion` | `{song_id,start_time,end_time,emotion_primary,emotion_2nd,emotion_3rd}` | tags / `{id}` |
| POST | `/api/delete_emotion/<id>` | – | `{status}` |
| GET | `/export?format=csv\|json\|yaml` | – | the current user's data |

### Admin API (admin profile only)
| Method | Path | Returns |
|--------|------|---------|
| GET | `/api/admin/users` | every `{name}.db` present + progress stats |
| GET | `/api/admin/export?format=…` | aggregated export across **all** db files on the machine |
| POST | `/api/admin/verify/<song_id>` | sets the `verified` flag on that song in whichever db holds it |

---

## 8. Frontend architecture

Load order (in `index.html`): jQuery → Select2 → WaveSurfer (+regions +timeline)
→ `auth.js` → `queue.js` → `main.js`.

- **`auth.js`** — `window.API.get/post/upload` (send `Accept: application/json`,
  redirect to `/welcome` on 401), `window.toast(msg,type)`,
  `window.escapeHtml/escapeAttr`, and the header export dropdown.
- **`queue.js`** — `window.Queue`: holds the song list, renders it grouped by
  `artist · tag`, shows status icons (⬜ pending / ✅ annotated / ⏭ skipped /
  ▶ active), a progress bar, and `nextPending()` navigation.
- **`main.js`** — the orchestrator:
  - **Main player**: one WaveSurfer v7 instance with the timeline plugin.
    Duration/placeholder handled on the `decode` event.
  - **Form**: `serializeForm()` / `populateForm()` / `resetForm()`; Select2 on
    the five dropdowns with "Other" free-text; instrument checkboxes.
  - **Element ranges**: state `elementRanges{alapana,niraval,…}`, rendered as
    repeatable rows and as **stacked clickable tags** over the waveform.
  - **Region tools**: a `makeRegionTool("motif"|"emotion")` factory — its own
    lazily-initialised WaveSurfer + Regions plugin, DB-backed.
  - **Segment preview**: `previewSegment()` — a single, serialized preview
    across all wave instances (main/motif/emotion) with a bottom popup.
  - **Folder scan**, **keyboard**, **Tamil transliteration**, **retag**.

---

## 9. Feature reference

**Folder scan** — "📁 கோப்புறை தேர்வு" opens a folder; audio files are
collected client-side, durations read in the browser, uploaded, then registered
via `/api/scan_folder`. A dialog asks the **artist name** and a suggested,
editable **artist code**. "ஒரு கோப்பு சேர்" adds a single file; "மற்றொரு
கோப்புறை" adds another folder to the queue. Duplicate audio (same MD5) is reused,
not re-added.

**Per-song PANN / CARN** — a folder can mix both. Each song has a tag selector
in the form; changing it calls `/api/retag`, which re-mints the Song ID
(`…_PANN_… → …_CARN_…`) and cascades the rename to all child rows. Your typed
annotation is preserved (no reload).

**Annotation form (right panel)** — four sections:
1. *Basic*: பாடல் பெயர் (required), இயற்றியவர், பாடியவர்.
2. *Classification*: வகை (PANN/CARN), ராகம் (required), தாளம் (required), பண்,
   மொழி, பாடல் வகை, மேளம் எண், காலம், கருவிகள். The ragam/pann/thalam/mozhi/
   song-type lists are the full original option sets (searchable via Select2,
   each with an "Other" free-text fallback).
3. *Musical elements*: ஆலாபனை / நிரவல் / கல்பனாஸ்வரம் / சங்கதி, each a toggle
   (இல்லை/உள்ளது) with **"+ வரம்பு சேர்"** to add **multiple** time ranges.
   Alapana ranges also carry a type (முழு/சிறு/சுருக்கம்).
4. *Notes*: optional குறிப்புகள்.

**Waveform tags (element ranges)** — every complete element range is pinned on
the main waveform as a small colored **tag**, **stacked in lanes** so they never
overlap. The waveform stays fully visible. **Click a tag** → it paints a
full-height focus band over that span and **plays only that slice**, with a
bottom popup (label · time · stop). Colors: alapana=purple, niraval=blue,
kalpanaswaram=green, sangathi=orange.

**Motif annotation** — an expandable section with its own waveform. Add a region
(drag to resize) or set start/end and "பகுதியைக் குறி". Each region is
**numbered** (#1, #2 …), labeled on the waveform, and has a **விவரம்** (detail)
text box. Click a region (or its ▶) to preview it. Saved per song via
`motif_tags`.

**Emotion annotation** — same region model, plus a reference legend with
**emojis** (😄 நகை, 😢 அழுகை, 😳 இளிவரல், 😲 மருட்கை, 😨 அச்சம், 😌 பெருமிதம்,
😠 வெகுளி, 😊 உவகை). Each region takes up to three emotions (primary / 2nd / 3rd)
from emoji-labeled dropdowns. Emojis are **UI-only** — the stored value is the
plain text. Saved via `emotion_tags`.

**Time tracking** — a per-song timer runs from when the form opens; on save,
`time_spent_sec` is recorded along with a per-launch `session_id` and the
annotator id.

**Tamil transliteration** — with the "தமிழ் தட்டச்சு" toggle on (Ctrl+G to
toggle), typing an English word then Space/Enter in a text field converts it to
Tamil via Google Input Tools. This is the **only** optional online feature; if
offline, the word is left as typed. The toggle shows a confirmation toast.

---

## 10. Keyboard shortcuts

Active on the main player (ignored while typing in a field, except Ctrl+S):

| Key | Action |
|-----|--------|
| `Space` | Play / pause |
| `←` / `→` | Seek −5s / +5s |
| `[` / `]` | Seek −1s / +1s |
| `A` | Mark alapana time (adds/continues a range) |
| `N` | Mark niraval time |
| `K` | Mark kalpanaswaram time |
| `G` | Mark sangathi time |
| `Ctrl+S` / `⌘S` | Save the annotation |
| `Ctrl+G` | Toggle Tamil typing |

Each element key press: 1st = start a new range's start, 2nd = set its end, 3rd
= begin another range.

---

## 11. Exports

- **Annotator** (header ஏற்றுமதி): `/export?format=csv|json|yaml` — the current
  user's own data, one row per annotation, joining songs + annotations, with
  aggregated `alapana_ranges` / `niraval_ranges` / `kalpanaswaram_ranges` /
  `sangathi_ranges` columns (e.g. `02:00.0-02:30.0; 03:00.0-03:20.0`).
- **CSV** is written with a UTF-8 BOM so Excel renders Tamil correctly.
- **Admin** export aggregates across **every** `.db` file present on the machine
  (see §12), de-duplicated.

---

## 12. Admin panel

Reached only by the **`admin`** profile at `/admin`:
- **குறிப்பாளர்கள் & முன்னேற்றம்** — lists every `{name}.db` found in the data
  folder with progress (annotated / total), annotation count, and average time.
- **அனைத்தையும் ஏற்றுமதி** — export-all (CSV/JSON/YAML) across all present dbs.
- **Merge instructions** — the `merge_tool.py` command.

To see other annotators here, drop their collected `.db` files into the same
folder as the app (or project folder in dev).

---

## 13. Merge tool (`merge_tool.py`)

Combines many annotators' databases into one master.

```bash
python merge_tool.py --input ./collected_dbs/ --output master.db
```

What it does:
- Reads every `*.db` in the input folder (skipping the output and `-wal`/`-shm`).
- Builds a single global `users` table, remapping each source's local
  `annotator_id`/`scanned_by` onto it by **username**.
- Copies `songs`, `annotations`, `motif_tags`, `emotion_tags`, `element_tags`.
- **Song-id collision handling:** the same `song_id` from two annotators whose
  names share the first 3 letters can refer to *different* audio. Merge keeps
  them apart — same id + same `file_hash` is reused; same id + different hash is
  renamed (`…__{source}`) and all its child rows repointed. Nothing is silently
  dropped.
- **Inter-annotator detection:** groups by `file_hash`; sets
  `songs.annotator_count` and `songs.inter_annotator=1` when the same audio was
  annotated by more than one person.
- Writes `master.db` plus **`master_export.csv`** and **`master_export.yaml`**
  next to it.

---

## 14. Packaging to a Windows `.exe`

`app.py` is **frozen-aware**: when packaged, bundled `templates/static` are read
from PyInstaller's temp dir (`sys._MEIPASS`), while writable data (`{name}.db`,
`profile.json`, `.secret_key`, uploaded audio) goes **next to the `.exe`**. When
frozen it also disables the dev reloader, prints a friendly bilingual console
banner, and auto-opens the browser.

Build (on Windows, or Wine with a Windows Python):
```
pip install -r requirements.txt pyinstaller
pyinstaller Annotator_v4.spec        →  dist\Annotator_v4.exe
```
See **`BUILD_WINDOWS.md`** for the full guide, distribution steps, and the "keep
the exe in a writable folder" note.

---

## 15. Configuration / environment variables

| Variable | Default | Effect |
|----------|---------|--------|
| `ANNOTATOR_DATA_DIR` | dev: project dir · frozen: exe dir | where dbs/profile/audio are written |
| `ANNOTATOR_BASE_DIR` | dev: project dir · frozen: `sys._MEIPASS` | where templates/static are read |
| `PORT` | `5000` | preferred port (auto-falls-back if busy) |
| `ANNOTATOR_HOST` | `127.0.0.1` | bind host |

---

## 16. Bundled vendor libraries (`static/vendor/`)

| Library | Version | Files |
|---------|---------|-------|
| WaveSurfer.js | v7 | `wavesurfer/wavesurfer.min.js` + `wavesurfer-regions.min.js` + `wavesurfer-timeline.min.js` |
| Select2 | 4.1.0-rc.0 | `select2/select2.min.js` + `.css` |
| jQuery | 3.7.1 | `jquery/jquery.min.js` |
| FontAwesome Free | 6.4.0 | `fontawesome/css/all.min.css` + `fontawesome/webfonts/` |
| Inter + Outfit | fontsource | `fonts/*.woff2` + `fonts/fonts.css` (Latin; Tamil falls back to the system font) |

Everything is referenced with local `/static/vendor/...` paths — no CDN, no
internet.

---

## 17. Troubleshooting

- **"Port 5000 is busy — using 5002"** — normal; something else (often another
  copy of this app) holds 5000. Use the printed URL, or set `PORT`.
- **Tamil typing does nothing** — transliteration needs internet (Google Input
  Tools). Offline, type Tamil directly or paste it. The toggle toast confirms
  on/off.
- **Data not saving / permission error (packaged)** — the `.exe` is in a
  read-only folder (e.g. `C:\Program Files\`). Move it to Desktop/Documents/USB.
- **Waveform stuck / no duration** — very large or unusual audio; try a smaller
  clip or a common format (mp3/wav).
- **Annotator not showing in Admin** — copy their `{name}.db` into the app's
  folder; the admin list reads db files present locally.

---

## 18. What changed from v3 → v4

- SQLite + distributed one-db-per-annotator (was CSV files).
- Passwordless profile identity (v4 briefly had bcrypt login; removed for the
  non-technical audience).
- 3-panel UI; folder-scan queue workflow; Song IDs.
- **Multiple ranges** per musical element (was single start/end).
- Waveform **stacked clickable tags** + click-to-preview focus band.
- Motif/emotion numbering, labels, emoji.
- Per-song PANN/CARN tagging + retag.
- CSV/JSON/YAML export with element-range columns; admin export-all; merge tool.
- Fully offline (bundled vendor libraries); Windows `.exe` packaging.
