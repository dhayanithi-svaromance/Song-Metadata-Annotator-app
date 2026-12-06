# Building Annotator v4 as a Windows `.exe`

The app is **packaging-ready**: `app.py` detects PyInstaller's frozen mode
(`sys.frozen`) and `Annotator_v4.spec` bundles `templates/` + `static/`
(including the offline `static/vendor/` libraries) into a single `.exe`.

A genuine Windows `.exe` **must be built with a Windows Python** — PyInstaller
does not cross-compile. Build on a Windows machine (recommended) or inside a
Wine prefix that has a real Windows Python installed.

---

## Build on Windows (recommended, reliable)

1. Install **Python 3.10 or 3.11 (64-bit)** from python.org.
2. Open *Command Prompt* in this project folder and run:
   ```bat
   pip install -r requirements.txt pyinstaller
   pyinstaller Annotator_v4.spec
   ```
3. The executable appears at **`dist\Annotator_v4.exe`** (one file, ~15–20 MB).

---

## Build under Wine on Linux (✅ tested — this repo was built this way)

You do **not** need Windows. Use the included script, which installs a minimal
Windows Python + PyInstaller inside Wine and builds the exe:

```bash
sudo apt install wine64 unzip      # once, if missing
./build_exe_wine.sh setup          # one-time: Windows Python + PyInstaller in Wine
./build_exe_wine.sh                # build/rebuild -> dist/Annotator_v4.exe
```

This produces a genuine ~10 MB `PE32+` Windows exe (verified running under Wine:
serves `/welcome`, onboarding, the app, and the bundled offline libraries).

### Notes / gotchas (already handled by the script)
- Uses the **embeddable** Python zip (the full python.org installer often fails
  silently on older Wine); pip is added via `get-pip.py`, with `import site`
  enabled in `pythonXY._pth`.
- Sets **`PYTHONLEGACYWINDOWSSTDIO=1`** — without it, a Windows Python run under
  Wine dies with `init_sys_streams: can't initialize sys standard streams`.
- To *run* the exe under Wine for testing, give it a console (a pty), e.g.
  `script -qfc "wine dist/Annotator_v4.exe" /dev/null`. On **real Windows** it
  just runs on double-click — no such workaround needed.

---

## Running the exe (what annotators see)

- Double-click `Annotator_v4.exe`. A small console window appears and the
  **browser opens automatically** to the app. (If port 5000 is busy it falls
  back to 5001, 5002, … automatically.) Keep that console window open while
  working — closing it quits the app.
- **First launch** → a friendly *"Enter your name"* screen. They type their
  name **once**; it's remembered for every later launch (no password, no login).
- **Admin view:** if *you* type your name as **`admin`**, you get the
  stats / export-all page. Regular annotators (real names) never see it.

## Where data is stored

When frozen, the app writes **next to the `.exe`**:
- `{name}.db` — the annotator's working database (one clean file to email back)
- `profile.json` — remembers their name so they're never asked again
- `.secret_key` — session signing key
- `static/audio/…` — uploaded audio

➜ **Keep the exe in a writable folder** (Desktop / Documents / a USB drive),
**not** inside `C:\Program Files\` (which is read-only for normal users).

## Distributing (dead simple for non-technical annotators)

1. Build once → `dist\Annotator_v4.exe`.
2. **Email just the `.exe`** to each annotator. Nothing else to install or set up.
3. They double-click it, type their name once, and start annotating.
4. They email their `{name}.db` back to you.
5. Put all the collected `.db` files in one folder and run
   `python merge_tool.py --input ./collected/ --output master.db`
   (or drop them beside your own exe, run it, type name **`admin`**, and use Export-all).
