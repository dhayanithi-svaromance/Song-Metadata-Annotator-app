# பண் / ராகம் சிறுகுறிப்பு — Annotator v4

A **fully-offline, desktop** music-annotation tool for Carnatic / Tamil-Pann
music. Annotators load audio, mark ragam / thalam / pann and other metadata,
tag musical elements (alapana, niraval, kalpanaswaram, sangathi — with
**multiple time-ranges each**), and annotate **motifs** and **emotions** on a
waveform. Built for **non-technical users** (music students & teachers): they
just double-click an `.exe`, type their name once, and start working.

> **New here?** Jump to the guide that fits you:
> - 🎵 **Annotator** (using the app) → [`USER_GUIDE.md`](USER_GUIDE.md)
> - 🧑‍💼 **Admin** (collecting/merging data) → [`ADMIN_GUIDE.md`](ADMIN_GUIDE.md)
> - 🏗️ **Building the Windows `.exe`** → [`BUILD_WINDOWS.md`](BUILD_WINDOWS.md)
> - 📚 **Everything, in detail** → [`DOCUMENTATION.md`](DOCUMENTATION.md)
> - 🗄️ **Corpus & SQLite Dataset Schema** → [`DATASET_SCHEMA.md`](DATASET_SCHEMA.md)

---

## Highlights

- **100% offline** — every library (WaveSurfer, jQuery, Select2, FontAwesome,
  fonts) is bundled in `static/vendor/`. No internet needed to run.
- **No login / no password** — first run asks your name once; remembered forever.
- **Distributed** — one clean `{name}.db` file per person; the admin merges them.
- **3-panel UI** — song queue · waveform player · annotation form.
- **Multiple ranges per musical element**, pinned as **clickable tags** on the
  waveform; click a tag to preview just that slice.
- **Motif & Emotion** region tagging with labels and emoji.
- **Per-song PANN / CARN** tag (a folder can hold a mix).
- **Tamil throughout**, with optional Tamil transliteration typing.
- **Exports** to CSV / JSON / YAML; admin can export everything.
- Packaged as a single Windows `.exe` with PyInstaller.

---

## Quick start (developers / to test locally)

Requires **Python 3.10+**.

```bash
pip install -r requirements.txt
python app.py
```

Open the URL it prints (default <http://127.0.0.1:5000>; it auto-falls-back to
5001, 5002, … if busy). First visit asks for your name, then you're in.

To build the distributable Windows `.exe`, see [`BUILD_WINDOWS.md`](BUILD_WINDOWS.md).

---

## Project layout

```
app.py               Flask app — all routes/APIs
database.py          SQLite schema, connection helpers, Song-ID generator
auth.py              Passwordless profile identity + sessions
merge_tool.py        Admin CLI: merge collected {name}.db files -> master.db
requirements.txt     Python dependencies (Flask, Werkzeug, Flask-Login)
Annotator_v4.spec    PyInstaller build spec (one-file Windows exe)

templates/
  welcome.html       First-run "enter your name" screen
  index.html         Main 3-panel app
  admin.html         Admin stats / export-all (only for the "admin" profile)

static/
  css/style.css      Styles (3-panel layout, waveform tags, etc.)
  js/
    auth.js          API client, toast, HTML-escape helpers
    queue.js         Left-panel song queue rendering + navigation
    main.js          Player, form, elements, motif/emotion, keyboard, scan
  vendor/            All bundled libraries (offline)
  audio/             Uploaded audio (created at runtime)

Docs: README.md · DOCUMENTATION.md · USER_GUIDE.md · ADMIN_GUIDE.md · BUILD_WINDOWS.md
```

Full details of every file, route, table and feature are in
[`DOCUMENTATION.md`](DOCUMENTATION.md).

---

## Data & privacy

- Everything runs and stays **on the user's own computer**. No servers, no cloud.
- Each person's work lives in a single `{name}.db` (SQLite) next to the app.
- The only optional online call is Tamil transliteration (Google Input Tools),
  used only while typing if the "தமிழ் தட்டச்சு" toggle is on.
