"""
app.py — Annotator v4 (Flask)

Distributed, fully-offline music-annotation tool.
  * Passwordless profile identity (type your name once) -> auth.py
  * One SQLite database per annotator laptop -> database.py
  * Folder-scan workflow generates Song IDs, builds a queue, and every save is
    attributed to (annotator_id, session_id) with time-spent tracking.

Run locally with:  python app.py
"""

import os
import io
import re
import sys
import csv
import json
import glob
import hashlib

from flask import (
    Flask, render_template, request, jsonify, redirect, url_for,
    send_from_directory, Response,
)
from werkzeug.utils import secure_filename

import database
import auth
from auth import login_required, current_user

# ---------------------------------------------------------------------------
# Paths / configuration
# ---------------------------------------------------------------------------

def _default_base_dir():
    """Where bundled templates/static live.

    When packaged with PyInstaller (--onefile), assets are unpacked into a
    read-only temp dir exposed as sys._MEIPASS; otherwise use the source dir.
    """
    if getattr(sys, "frozen", False):
        return getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(sys.executable)))
    return os.path.dirname(os.path.abspath(__file__))


def _default_data_dir():
    """Writable location for {username}.db, .secret_key and uploaded audio.

    Frozen: sit next to the .exe so each annotator's database is one clean file
    beside the app (matches the distributed workflow). Dev: the source dir.
    """
    if getattr(sys, "frozen", False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


BASE_DIR = os.environ.get("ANNOTATOR_BASE_DIR", _default_base_dir())
DATA_DIR = os.environ.get("ANNOTATOR_DATA_DIR", _default_data_dir())

AUDIO_FOLDER = os.path.join(DATA_DIR, "static", "audio")
BASE_AUDIO_FOLDER = os.path.join(BASE_DIR, "static", "audio")
os.makedirs(AUDIO_FOLDER, exist_ok=True)

ALLOWED_AUDIO_EXT = (".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".opus", ".webm")

app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, "templates"),
    static_folder=os.path.join(BASE_DIR, "static"),
)


def _load_secret_key():
    path = os.path.join(DATA_DIR, ".secret_key")
    try:
        if os.path.exists(path):
            with open(path, "rb") as f:
                data = f.read()
                if data:
                    return data
        key = os.urandom(32)
        with open(path, "wb") as f:
            f.write(key)
        return key
    except OSError:
        # Fall back to an ephemeral key (sessions reset on restart).
        return os.urandom(32)


app.secret_key = _load_secret_key()
app.config["MAX_CONTENT_LENGTH"] = 512 * 1024 * 1024  # 512 MB per upload

auth.init_auth(app)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def data_conn():
    """Open a connection to the logged-in user's data database."""
    return database.get_connection(auth.current_data_db())


def file_md5(path):
    h = hashlib.md5()
    try:
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
    except OSError:
        return None
    return h.hexdigest()


def _safe_int(val):
    try:
        if val in (None, ""):
            return None
        return int(val)
    except (ValueError, TypeError):
        return None


def _unique_stored_name(original):
    """Return a collision-free stored filename inside AUDIO_FOLDER."""
    base = secure_filename(original) or "audio"
    if "." not in base:
        base += ".mp3"
    candidate = base
    stem, ext = os.path.splitext(base)
    i = 1
    while os.path.exists(os.path.join(AUDIO_FOLDER, candidate)):
        candidate = f"{stem}_{i}{ext}"
        i += 1
    return candidate


# Column list used for annotation upsert / export.
ANNOTATION_FIELDS = [
    "song_name", "composer", "singer", "record_date", "record_year",
    "ragam", "thalam", "pann", "mozhi", "song_type", "instruments",
    "melam_number", "kalam",
    "alapana_present", "alapana_type", "alapana_start", "alapana_end",
    "niraval_present", "niraval_start", "niraval_end",
    "kalpanaswaram_present", "kalpanaswaram_start", "kalpanaswaram_end",
    "sangathi_present", "sangathi_start", "sangathi_end",
    "notes", "time_spent_sec",
]
_INT_FIELDS = {
    "melam_number", "time_spent_sec",
    "alapana_present", "niraval_present", "kalpanaswaram_present", "sangathi_present",
}

ELEMENT_TYPES = ["alapana", "niraval", "kalpanaswaram", "sangathi"]


# ---------------------------------------------------------------------------
# Onboarding (passwordless — type your name once, remembered afterwards)
# ---------------------------------------------------------------------------

@app.route("/welcome", methods=["GET", "POST"])
def welcome():
    # Already onboarded? go straight in.
    if auth.load_profile():
        return redirect(url_for("index"))

    if request.method == "POST":
        name = (request.form.get("name") or "").strip()
        if len(name) < 2:
            return render_template("welcome.html", error="உங்கள் பெயரை உள்ளிடவும் (குறைந்தது 2 எழுத்துகள்).")
        auth.save_profile(name)
        auth.establish_profile_session(name)
        return redirect(url_for("index"))

    return render_template("welcome.html", error=None)


@app.route("/switch")
def switch():
    """Forget the current name and go back to the welcome screen."""
    auth.end_session()
    auth.clear_profile()
    return redirect(url_for("welcome"))


# ---------------------------------------------------------------------------
# Main app page
# ---------------------------------------------------------------------------

@app.route("/")
@login_required
def index():
    return render_template(
        "index.html",
        username=current_user.username,
        full_name=current_user.full_name or current_user.username,
        role=current_user.role,
        annotator_code=auth.current_annotator_code(),
    )


@app.route("/api/me")
@login_required
def api_me():
    return jsonify({
        "status": "success",
        "username": current_user.username,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "is_admin": current_user.is_admin,
        "annotator_code": auth.current_annotator_code(),
        "session_id": auth.current_session_id(),
    })


# ---------------------------------------------------------------------------
# Audio upload / serving
# ---------------------------------------------------------------------------

@app.route("/upload", methods=["POST"])
@login_required
def upload_file():
    if "file" not in request.files:
        return jsonify({"status": "error", "message": "No file part"}), 400
    file = request.files["file"]
    if not file or file.filename == "":
        return jsonify({"status": "error", "message": "No selected file"}), 400

    original = file.filename
    ext = os.path.splitext(original)[1].lower()
    if ext not in ALLOWED_AUDIO_EXT:
        return jsonify({"status": "error", "message": f"Unsupported type: {ext}"}), 400

    stored = _unique_stored_name(original)
    file.save(os.path.join(AUDIO_FOLDER, stored))
    return jsonify({
        "status": "success",
        "filename": stored,
        "original": original,
    })


@app.route("/audio/<path:filename>")
@login_required
def serve_audio(filename):
    data_path = os.path.join(AUDIO_FOLDER, filename)
    if os.path.exists(data_path):
        return send_from_directory(AUDIO_FOLDER, filename)
    return send_from_directory(BASE_AUDIO_FOLDER, filename)


# ---------------------------------------------------------------------------
# Folder scan -> Song IDs -> queue
# ---------------------------------------------------------------------------

@app.route("/api/scan_folder", methods=["POST"])
@login_required
def scan_folder():
    data = request.get_json(silent=True) or {}
    folder_name = (data.get("folder_name") or "").strip()
    artist_name = (data.get("artist_name") or "").strip()
    # Tag is now chosen per-song while annotating; scan uses a default so a
    # single folder may hold a mix of PANN and CARN songs.
    tag = (data.get("tag") or "PANN").strip().upper()
    files = data.get("files") or []

    if tag not in ("PANN", "CARN"):
        tag = "PANN"
    if not artist_name:
        return jsonify({"status": "error", "message": "artist_name required"}), 400
    if not isinstance(files, list) or not files:
        return jsonify({"status": "error", "message": "no files provided"}), 400
    # Keep only well-formed entries so a malformed payload can't crash the sort.
    files = [f for f in files if isinstance(f, dict) and f.get("stored")]
    if not files:
        return jsonify({"status": "error", "message": "no valid file entries"}), 400

    acode = auth.current_annotator_code()
    # ArtistCode is auto-derived but the annotator can confirm/override it at scan time.
    override = (data.get("artist_code") or "").strip().upper()
    override = re.sub(r"[^A-Z0-9]", "", override)
    artcode = override[:4] if override else database.artist_code_from_name(artist_name)
    uid = auth.current_local_user_id()

    # Sort files alphabetically by their original name for stable numbering.
    def _orig(f):
        return (f.get("original") or f.get("stored") or "").lower()
    files = sorted(files, key=_orig)

    conn = data_conn()
    created = []
    try:
        seq = database.next_seq_for_artist(conn, acode, tag, artcode)
        for f in files:
            stored = f.get("stored")
            original = f.get("original") or stored
            if not stored:
                continue
            disk_path = os.path.join(AUDIO_FOLDER, stored)
            fhash = file_md5(disk_path)

            # Dedupe within this DB by file hash — reuse an existing song.
            existing = None
            if fhash:
                existing = conn.execute(
                    "SELECT song_id FROM songs WHERE file_hash = ?", (fhash,)
                ).fetchone()
            if existing:
                created.append(existing["song_id"])
                continue

            seq += 1
            song_id = database.make_song_id(acode, tag, artcode, seq)
            while conn.execute("SELECT 1 FROM songs WHERE song_id = ?", (song_id,)).fetchone():
                seq += 1
                song_id = database.make_song_id(acode, tag, artcode, seq)
            conn.execute(
                "INSERT INTO songs (song_id, filename, original_name, original_path, "
                "folder_name, artist_name, artist_code, tag, file_hash, duration_sec, "
                "seq_no, status, scanned_by) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
                (
                    song_id, stored, original, f.get("path") or original,
                    folder_name, artist_name, artcode, tag, fhash,
                    _to_float(f.get("duration")), seq, uid,
                ),
            )
            created.append(song_id)
        conn.commit()
        queue = _queue_rows(conn)
    finally:
        conn.close()

    return jsonify({
        "status": "success",
        "created": created,
        "artist_code": artcode,
        "queue": queue,
    })


def _to_float(val):
    try:
        return float(val) if val not in (None, "") else None
    except (ValueError, TypeError):
        return None


def _queue_rows(conn):
    rows = conn.execute(
        "SELECT s.song_id, s.filename, s.original_name, s.folder_name, s.artist_name, "
        "       s.artist_code, s.tag, s.duration_sec, s.status, s.verified, s.seq_no, "
        "       (SELECT COUNT(*) FROM annotations a WHERE a.song_id = s.song_id) AS ann_count "
        "FROM songs s "
        "ORDER BY s.artist_name COLLATE NOCASE, s.seq_no, s.original_name COLLATE NOCASE"
    ).fetchall()
    return database.rows_to_dicts(rows)


@app.route("/api/queue")
@login_required
def api_queue():
    conn = data_conn()
    try:
        return jsonify({"status": "success", "queue": _queue_rows(conn)})
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Annotation save / load / skip
# ---------------------------------------------------------------------------

@app.route("/api/annotation/<path:song_id>")
@login_required
def api_get_annotation(song_id):
    conn = data_conn()
    try:
        song = conn.execute(
            "SELECT * FROM songs WHERE song_id = ?", (song_id,)
        ).fetchone()
        if song is None:
            return jsonify({"status": "error", "message": "Unknown song"}), 404
        uid = auth.current_local_user_id()
        ann = conn.execute(
            "SELECT * FROM annotations WHERE song_id = ? AND annotator_id = ?",
            (song_id, uid),
        ).fetchone()
        elements = conn.execute(
            "SELECT element_type, subtype, start_time, end_time FROM element_tags "
            "WHERE song_id = ? AND annotator_id = ? ORDER BY id",
            (song_id, uid),
        ).fetchall()
        ann_dict = database.row_to_dict(ann)
        if ann_dict is not None:
            ann_dict["elements"] = database.rows_to_dicts(elements)
        return jsonify({
            "status": "success",
            "song": database.row_to_dict(song),
            "annotation": ann_dict,
        })
    finally:
        conn.close()


@app.route("/api/save_annotation", methods=["POST"])
@login_required
def api_save_annotation():
    data = request.get_json(silent=True) or {}
    song_id = data.get("song_id")
    if not song_id:
        return jsonify({"status": "error", "message": "song_id required"}), 400

    uid = auth.current_local_user_id()
    sid = auth.current_session_id()

    # Musical-element ranges (multiple per element). Derive the legacy single
    # columns + present flags from them so exports stay populated.
    elements = data.get("elements") or []
    if not isinstance(elements, list):
        elements = []
    by_type = {}
    for e in elements:
        if not isinstance(e, dict):
            continue
        et = (e.get("element_type") or "").strip()
        if et not in ELEMENT_TYPES:
            continue
        st = (e.get("start_time") or "").strip()
        en = (e.get("end_time") or "").strip()
        if not st and not en:
            continue
        by_type.setdefault(et, []).append(
            {"subtype": (e.get("subtype") or "").strip(), "start": st, "end": en}
        )

    values = {}
    for field in ANNOTATION_FIELDS:
        v = data.get(field)
        if field in _INT_FIELDS:
            v = _safe_int(v)
        values[field] = v
    # Derive present flags + first-range single columns from the element ranges.
    for et in ELEMENT_TYPES:
        rows = by_type.get(et, [])
        values[et + "_present"] = 1 if rows else _safe_int(data.get(et + "_present")) or 0
        if rows:
            values[et + "_start"] = rows[0]["start"]
            values[et + "_end"] = rows[0]["end"]
            if et == "alapana":
                values["alapana_type"] = rows[0]["subtype"]

    conn = data_conn()
    try:
        exists = conn.execute(
            "SELECT song_id FROM songs WHERE song_id = ?", (song_id,)
        ).fetchone()
        if exists is None:
            return jsonify({"status": "error", "message": "Unknown song"}), 404

        # Replace this annotator's element ranges for the song.
        conn.execute(
            "DELETE FROM element_tags WHERE song_id = ? AND annotator_id = ?",
            (song_id, uid),
        )
        for et in ELEMENT_TYPES:
            for r in by_type.get(et, []):
                conn.execute(
                    "INSERT INTO element_tags (song_id, annotator_id, element_type, "
                    "subtype, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)",
                    (song_id, uid, et, r["subtype"], r["start"], r["end"]),
                )

        cols = ["song_id", "annotator_id", "session_id"] + ANNOTATION_FIELDS
        placeholders = ", ".join(["?"] * len(cols))
        updates = ", ".join(
            f"{c} = excluded.{c}" for c in ANNOTATION_FIELDS + ["session_id"]
        )
        sql = (
            f"INSERT INTO annotations ({', '.join(cols)}) VALUES ({placeholders}) "
            f"ON CONFLICT(song_id, annotator_id) DO UPDATE SET {updates}, "
            f"saved_at = datetime('now')"
        )
        params = [song_id, uid, sid] + [values[f] for f in ANNOTATION_FIELDS]
        conn.execute(sql, params)
        conn.execute(
            "UPDATE songs SET status = 'annotated' WHERE song_id = ?", (song_id,)
        )
        conn.commit()
        queue = _queue_rows(conn)
    finally:
        conn.close()

    return jsonify({"status": "success", "message": "Saved", "queue": queue})


@app.route("/api/retag/<path:song_id>", methods=["POST"])
@login_required
def api_retag(song_id):
    """Change a song's PANN/CARN tag while annotating; re-mints its song_id and
    cascades the rename to all child rows so a folder can hold mixed tags."""
    data = request.get_json(silent=True) or {}
    tag = (data.get("tag") or "").strip().upper()
    if tag not in ("PANN", "CARN"):
        return jsonify({"status": "error", "message": "tag must be PANN or CARN"}), 400
    conn = data_conn()
    try:
        song = conn.execute("SELECT * FROM songs WHERE song_id = ?", (song_id,)).fetchone()
        if song is None:
            return jsonify({"status": "error", "message": "Unknown song"}), 404
        if song["tag"] == tag:
            return jsonify({"status": "success", "song_id": song_id, "queue": _queue_rows(conn)})

        acode = auth.current_annotator_code()
        artcode = song["artist_code"]
        newseq = database.next_seq_for_artist(conn, acode, tag, artcode) + 1
        new_id = database.make_song_id(acode, tag, artcode, newseq)
        while conn.execute("SELECT 1 FROM songs WHERE song_id = ?", (new_id,)).fetchone():
            newseq += 1
            new_id = database.make_song_id(acode, tag, artcode, newseq)

        # Insert the renamed song first (so child FKs stay valid), repoint the
        # children, then drop the old row — FK-safe at every step.
        conn.execute(
            "INSERT INTO songs (song_id, filename, original_name, original_path, "
            "folder_name, artist_name, artist_code, tag, file_hash, duration_sec, "
            "seq_no, status, verified, scanned_by, scanned_at) "
            "SELECT ?, filename, original_name, original_path, folder_name, "
            "artist_name, artist_code, ?, file_hash, duration_sec, ?, status, "
            "verified, scanned_by, scanned_at FROM songs WHERE song_id = ?",
            (new_id, tag, newseq, song_id),
        )
        for tbl in ("annotations", "motif_tags", "emotion_tags", "element_tags"):
            conn.execute(f"UPDATE {tbl} SET song_id = ? WHERE song_id = ?", (new_id, song_id))
        conn.execute("DELETE FROM songs WHERE song_id = ?", (song_id,))
        conn.commit()
        return jsonify({"status": "success", "song_id": new_id, "queue": _queue_rows(conn)})
    finally:
        conn.close()


@app.route("/api/skip/<path:song_id>", methods=["POST"])
@login_required
def api_skip(song_id):
    conn = data_conn()
    try:
        conn.execute(
            "UPDATE songs SET status = 'skipped' WHERE song_id = ? AND status != 'annotated'",
            (song_id,),
        )
        conn.commit()
        queue = _queue_rows(conn)
    finally:
        conn.close()
    return jsonify({"status": "success", "queue": queue})


# ---------------------------------------------------------------------------
# Motif / Emotion tags (per song)
# ---------------------------------------------------------------------------

@app.route("/api/motif/<path:song_id>")
@login_required
def api_get_motif(song_id):
    conn = data_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM motif_tags WHERE song_id = ? AND annotator_id = ? "
            "ORDER BY id",
            (song_id, auth.current_local_user_id()),
        ).fetchall()
        return jsonify({"status": "success", "tags": database.rows_to_dicts(rows)})
    finally:
        conn.close()


@app.route("/api/save_motif", methods=["POST"])
@login_required
def api_save_motif():
    data = request.get_json(silent=True) or {}
    song_id = data.get("song_id")
    if not song_id:
        return jsonify({"status": "error", "message": "song_id required"}), 400
    conn = data_conn()
    try:
        cur = conn.execute(
            "INSERT INTO motif_tags (song_id, annotator_id, start_time, end_time, motif_layers) "
            "VALUES (?, ?, ?, ?, ?)",
            (
                song_id, auth.current_local_user_id(),
                data.get("start_time", ""), data.get("end_time", ""),
                data.get("motif_layers", ""),
            ),
        )
        conn.commit()
        return jsonify({"status": "success", "id": cur.lastrowid})
    finally:
        conn.close()


@app.route("/api/delete_motif/<int:tag_id>", methods=["POST"])
@login_required
def api_delete_motif(tag_id):
    conn = data_conn()
    try:
        conn.execute(
            "DELETE FROM motif_tags WHERE id = ? AND annotator_id = ?",
            (tag_id, auth.current_local_user_id()),
        )
        conn.commit()
        return jsonify({"status": "success"})
    finally:
        conn.close()


@app.route("/api/emotion/<path:song_id>")
@login_required
def api_get_emotion(song_id):
    conn = data_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM emotion_tags WHERE song_id = ? AND annotator_id = ? "
            "ORDER BY id",
            (song_id, auth.current_local_user_id()),
        ).fetchall()
        return jsonify({"status": "success", "tags": database.rows_to_dicts(rows)})
    finally:
        conn.close()


@app.route("/api/save_emotion", methods=["POST"])
@login_required
def api_save_emotion():
    data = request.get_json(silent=True) or {}
    song_id = data.get("song_id")
    if not song_id:
        return jsonify({"status": "error", "message": "song_id required"}), 400
    conn = data_conn()
    try:
        cur = conn.execute(
            "INSERT INTO emotion_tags (song_id, annotator_id, start_time, end_time, "
            "emotion_primary, emotion_2nd, emotion_3rd) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                song_id, auth.current_local_user_id(),
                data.get("start_time", ""), data.get("end_time", ""),
                data.get("emotion_primary", ""), data.get("emotion_2nd", ""),
                data.get("emotion_3rd", ""),
            ),
        )
        conn.commit()
        return jsonify({"status": "success", "id": cur.lastrowid})
    finally:
        conn.close()


@app.route("/api/delete_emotion/<int:tag_id>", methods=["POST"])
@login_required
def api_delete_emotion(tag_id):
    conn = data_conn()
    try:
        conn.execute(
            "DELETE FROM emotion_tags WHERE id = ? AND annotator_id = ?",
            (tag_id, auth.current_local_user_id()),
        )
        conn.commit()
        return jsonify({"status": "success"})
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Export (annotator = own data)
# ---------------------------------------------------------------------------

_ELEMENT_RANGE_COLS = [et + "_ranges" for et in ELEMENT_TYPES]
_EXPORT_HEADER = [
    "song_id", "annotator", "filename", "original_name", "artist_name",
    "artist_code", "tag", "duration_sec", "status",
] + ANNOTATION_FIELDS + _ELEMENT_RANGE_COLS + ["session_id", "saved_at"]


def collect_export_rows(db_path):
    """Return joined song+annotation rows (as dicts) from a single database,
    with every element's multiple ranges aggregated into *_ranges columns."""
    if not os.path.exists(db_path):
        return []
    conn = database.get_connection(db_path)
    try:
        try:
            rows = conn.execute(
                "SELECT s.song_id, a.annotator_id AS _aid, u.username AS annotator, "
                "       s.filename, s.original_name, s.artist_name, s.artist_code, "
                "       s.tag, s.duration_sec, s.status, a.session_id, a.saved_at, "
                + ", ".join("a." + f for f in ANNOTATION_FIELDS) + " "
                "FROM annotations a "
                "JOIN songs s ON s.song_id = a.song_id "
                "LEFT JOIN users u ON u.id = a.annotator_id "
                "ORDER BY s.artist_name COLLATE NOCASE, s.seq_no"
            ).fetchall()
            etags = conn.execute(
                "SELECT song_id, annotator_id, element_type, subtype, start_time, end_time "
                "FROM element_tags ORDER BY id"
            ).fetchall()
        except Exception:
            return []

        ranges = {}
        for e in etags:
            key = (e["song_id"], e["annotator_id"], e["element_type"])
            piece = f"{e['start_time'] or ''}-{e['end_time'] or ''}"
            if e["subtype"]:
                piece += f" ({e['subtype']})"
            ranges.setdefault(key, []).append(piece)

        out = []
        for r in rows:
            d = dict(r)
            for et in ELEMENT_TYPES:
                d[et + "_ranges"] = "; ".join(ranges.get((d["song_id"], d["_aid"], et), []))
            d.pop("_aid", None)
            out.append(d)
        return out
    finally:
        conn.close()


def _rows_to_csv(rows):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=_EXPORT_HEADER, extrasaction="ignore")
    writer.writeheader()
    for r in rows:
        writer.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in _EXPORT_HEADER})
    return out.getvalue()


def _yaml_quote(s):
    s = str(s).replace("\\", "\\\\").replace('"', '\\"')
    s = s.replace("\n", "\\n").replace("\r", "")
    return f'"{s}"'


def _rows_to_yaml(rows):
    lines = ["# Annotations exported as YAML", "---"]
    if not rows:
        lines.append("[]")
    for r in rows:
        first = True
        for k in _EXPORT_HEADER:
            prefix = "- " if first else "  "
            first = False
            v = r.get(k)
            v = "" if v is None else v
            lines.append(prefix + _yaml_quote(k) + ": " + _yaml_quote(v))
    return "\n".join(lines) + "\n"


def _export_response(rows, fmt, basename):
    fmt = (fmt or "csv").lower()
    if fmt == "json":
        clean = [{k: r.get(k) for k in _EXPORT_HEADER} for r in rows]
        return Response(
            json.dumps(clean, ensure_ascii=False, indent=2),
            mimetype="application/json",
            headers={"Content-Disposition": f'attachment; filename={basename}.json'},
        )
    if fmt == "yaml":
        return Response(
            _rows_to_yaml(rows),
            mimetype="text/yaml",
            headers={"Content-Disposition": f'attachment; filename={basename}.yaml'},
        )
    # CSV with UTF-8 BOM so Excel renders Tamil correctly.
    return Response(
        "﻿" + _rows_to_csv(rows),
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename={basename}.csv'},
    )


@app.route("/export")
@login_required
def export_own():
    fmt = request.args.get("format", "csv")
    rows = collect_export_rows(auth.current_data_db())
    return _export_response(rows, fmt, f"{current_user.username}_annotations")


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------

@app.route("/admin")
@auth.admin_required
def admin_page():
    return render_template(
        "admin.html",
        username=current_user.username,
        annotator_code=auth.current_annotator_code(),
    )


def _db_stats(db_path):
    """Read progress stats from a single {username}.db file."""
    if not os.path.exists(db_path):
        return None
    conn = database.get_connection(db_path)
    try:
        total = conn.execute("SELECT COUNT(*) AS c FROM songs").fetchone()["c"]
        annotated = conn.execute(
            "SELECT COUNT(*) AS c FROM songs WHERE status = 'annotated'"
        ).fetchone()["c"]
        skipped = conn.execute(
            "SELECT COUNT(*) AS c FROM songs WHERE status = 'skipped'"
        ).fetchone()["c"]
        ann_total = conn.execute("SELECT COUNT(*) AS c FROM annotations").fetchone()["c"]
        avg_time = conn.execute(
            "SELECT AVG(time_spent_sec) AS a FROM annotations WHERE time_spent_sec IS NOT NULL"
        ).fetchone()["a"]
        return {
            "songs_total": total,
            "annotated": annotated,
            "skipped": skipped,
            "annotations": ann_total,
            "avg_time_sec": round(avg_time, 1) if avg_time is not None else None,
        }
    except Exception:
        return None
    finally:
        conn.close()


@app.route("/api/admin/users")
@auth.admin_required
def api_admin_users():
    # Annotators = the {name}.db files present in the data folder.
    users = auth.list_annotators()
    for u in users:
        u["stats"] = _db_stats(u["path"])
        u.pop("path", None)
    return jsonify({"status": "success", "users": users})


def _all_data_db_paths():
    """Every *.db in DATA_DIR except SQLite side files."""
    paths = []
    for p in glob.glob(os.path.join(DATA_DIR, "*.db")):
        name = os.path.basename(p)
        if name.endswith("-wal") or name.endswith("-shm"):
            continue
        paths.append(p)
    return sorted(paths)


@app.route("/api/admin/verify/<path:song_id>", methods=["POST"])
@auth.admin_required
def api_admin_verify(song_id):
    data = request.get_json(silent=True) or {}
    flag = 1 if data.get("verified", True) else 0
    # Songs live in whichever annotator's DB scanned them (distributed model),
    # so update every DB on this laptop that actually contains this song_id.
    updated = 0
    for path in _all_data_db_paths():
        conn = database.get_connection(path)
        try:
            cur = conn.execute(
                "UPDATE songs SET verified = ? WHERE song_id = ?", (flag, song_id)
            )
            if cur.rowcount:
                updated += cur.rowcount
                conn.commit()
        except Exception:
            pass
        finally:
            conn.close()
    if not updated:
        return jsonify({"status": "error", "message": "Song not found in any database"}), 404
    return jsonify({"status": "success", "updated": updated})


@app.route("/api/admin/export")
@auth.admin_required
def api_admin_export():
    """Aggregate annotations across every database present on this laptop."""
    fmt = request.args.get("format", "csv")
    rows = []
    seen = set()
    for path in _all_data_db_paths():
        for r in collect_export_rows(path):
            key = (r.get("annotator"), r.get("song_id"), r.get("saved_at"))
            if key in seen:
                continue
            seen.add(key)
            rows.append(r)
    return _export_response(rows, fmt, "master_export")


# ---------------------------------------------------------------------------

def _pick_port(preferred):
    """Return `preferred` if free, else the next open port (up to +20).

    Keeps `python app.py` working even if the legacy Annotator_v3 desktop app
    (or anything else) is already holding the default port.
    """
    import socket
    for port in range(preferred, preferred + 21):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return preferred


if __name__ == "__main__":
    host = os.environ.get("ANNOTATOR_HOST", "127.0.0.1")
    preferred = int(os.environ.get("PORT", "5000"))
    port = _pick_port(preferred)
    frozen = getattr(sys, "frozen", False)
    if port != preferred:
        print(f"Port {preferred} is busy — using {port} instead.")
    url = f"http://{host}:{port}"
    if frozen:
        # Packaged desktop app: friendly banner, quiet logs, auto-open browser.
        import logging
        import threading
        import webbrowser
        logging.getLogger("werkzeug").setLevel(logging.ERROR)
        print("=" * 52)
        print("  பண் / ராகம் சிறுகுறிப்பு  —  Annotator")
        print("  " + url)
        print("  உலாவி தானாகத் திறக்கும். வேலை முடியும் வரை")
        print("  இந்த சாளரத்தை மூடாதீர்கள். மூடினால் நிரல் நிற்கும்.")
        print("  (The browser opens automatically. Keep this window")
        print("   open while working — closing it quits the app.)")
        print("=" * 52)
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
        app.run(debug=False, host=host, port=port)
    else:
        print(f"Annotator v4 — {url}")
        app.run(debug=True, host=host, port=port)
