# Admin Guide

For **you** (the person who distributes the app and collects the data). The
annotators never see any of this — they just run the exe and type their name.

---

## 1. Building the Windows `.exe` (on your Pop!_OS / Linux machine)

You do **not** need Windows. A working recipe using Wine is included as a script.

**One-time setup** (installs a Windows Python + PyInstaller inside Wine):
```bash
sudo apt install wine64 unzip     # if not already installed
./build_exe_wine.sh setup
```

**Build / rebuild** the exe (any time you change the code):
```bash
./build_exe_wine.sh
```
→ produces **`dist/Annotator_v4.exe`** (~10 MB). That single file is what you
email to annotators. See [`BUILD_WINDOWS.md`](BUILD_WINDOWS.md) for details and
the alternative "build on a real Windows PC" path.

> The exe is small (~10 MB) on purpose — it uses a minimal embedded Python and
> only lightweight libraries. It is complete; nothing is missing.

---

## 2. Distributing to annotators

1. **Email `Annotator_v4.exe`** to each annotator. Nothing else.
2. Tell them: put it in a normal folder (Desktop / Documents / USB), **not**
   `C:\Program Files\`, then double-click and type their name once.
3. They annotate, then **email back the `{name}.db` file** that appears next to
   the exe.

That's the whole workflow for them — see [`USER_GUIDE.md`](USER_GUIDE.md).

---

## 3. Seeing everyone's progress (in-app admin)

On **your** machine, run the app (`python app.py`, or your own copy of the exe)
and type your name as **`admin`**. You then get the **நிர்வாகம்** page (`/admin`):

- Lists every `{name}.db` file sitting in the app's folder, with progress
  (annotated / total), annotation counts and average time-spent.
- **அனைத்தையும் ஏற்றுமதி** — export everything (CSV / JSON / YAML) across all
  those db files at once.

➜ To populate it, drop the collected `{name}.db` files into the same folder as
the app (next to the exe, or the project folder in dev).

---

## 4. Merging everyone's data → one master

Collect all the `{name}.db` files into one folder, then:

```bash
python merge_tool.py --input ./collected_dbs/ --output master.db
```

This produces:
- **`master.db`** — all annotators combined into one database.
- **`master_export.csv`** and **`master_export.yaml`** — the consolidated data.

It also:
- Remaps each annotator correctly into a single global user list.
- Handles Song-ID collisions between annotators (keeps different audio separate,
  never silently drops a song).
- **Flags inter-annotator pairs** — when the same audio (matched by file hash)
  was annotated by more than one person (`annotator_count`, `inter_annotator`
  columns), which is what you want for agreement analysis.

`merge_tool.py` is a plain Python script (no Flask); run it with any Python 3.10+.

---

## 5. Export column reference

Each exported row = one annotation, and includes:
- Song: `song_id, annotator, filename, original_name, artist_name, artist_code,
  tag, duration_sec, status`
- Classification: `ragam, thalam, pann, mozhi, song_type, instruments,
  melam_number, kalam`
- Element presence + first range: `alapana_present/type/start/end`,
  `niraval_present/start/end`, etc.
- **All element ranges** aggregated: `alapana_ranges, niraval_ranges,
  kalpanaswaram_ranges, sangathi_ranges` (e.g. `02:00.0-02:30.0; 03:00.0-03:20.0`)
- `notes, session_id, saved_at`
- (master export also has `file_hash, annotator_count, inter_annotator, source_db`)

Motif and Emotion tags live in the `motif_tags` / `emotion_tags` tables of each
db (and the merged master) — query or read them directly from SQLite if you need
those in a custom export.

---

## 6. Data locations

- **Dev (`python app.py`):** everything in the project folder.
- **Packaged exe:** `{name}.db`, `profile.json`, `.secret_key` and uploaded
  audio are written **next to the exe**.
- Full technical detail (schema, routes, config) is in
  [`DOCUMENTATION.md`](DOCUMENTATION.md).
