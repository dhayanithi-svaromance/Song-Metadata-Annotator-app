#!/usr/bin/env python3
"""
merge_tool.py — Admin CLI to merge many distributed annotator databases
into a single master database, then export consolidated CSV/YAML.

Usage:
    python merge_tool.py --input ./collected_dbs/ --output master.db

What it does:
  * Reads every *.db file in the input folder (skipping the produced master.db
    and SQLite -wal/-shm side files).
  * Merges users / songs / annotations / motif_tags / emotion_tags into master.db,
    remapping the per-database annotator ids onto a single global users table
    keyed by username.
  * Detects inter-annotator pairs: songs whose underlying audio (matched by
    file_hash) was annotated by more than one annotator. Adds `annotator_count`
    and `inter_annotator` columns to the master `songs` table.
  * Writes  <output>  +  master_export.csv  +  master_export.yaml.
"""

import os
import re
import csv
import sys
import glob
import argparse
import sqlite3

import database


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


def _connect(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def _add_column_if_missing(conn, table, column, decl):
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")


def _table_columns(conn, table):
    return [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]


def build_master(input_dir, output_path):
    output_path = os.path.abspath(output_path)
    if os.path.exists(output_path):
        os.remove(output_path)
    for side in ("-wal", "-shm"):
        if os.path.exists(output_path + side):
            os.remove(output_path + side)

    database.init_db(output_path)
    master = _connect(output_path)
    _add_column_if_missing(master, "songs", "annotator_count", "INTEGER DEFAULT 0")
    _add_column_if_missing(master, "songs", "inter_annotator", "INTEGER DEFAULT 0")
    _add_column_if_missing(master, "songs", "source_db", "TEXT")
    master.commit()

    sources = []
    for p in sorted(glob.glob(os.path.join(input_dir, "*.db"))):
        ap = os.path.abspath(p)
        if ap == output_path:
            continue
        if ap.endswith("-wal") or ap.endswith("-shm"):
            continue
        sources.append(ap)

    if not sources:
        print(f"[merge] No .db files found in {input_dir!r}", file=sys.stderr)

    # Global username -> master user id.
    user_id_by_name = {}

    def ensure_master_user(username, full_name=None, role="annotator"):
        if not username:
            username = "unknown"
        if username in user_id_by_name:
            return user_id_by_name[username]
        row = master.execute(
            "SELECT id FROM users WHERE username = ?", (username,)
        ).fetchone()
        if row:
            uid = row["id"]
        else:
            cur = master.execute(
                "INSERT INTO users (username, full_name, role) VALUES (?, ?, ?)",
                (username, full_name, role),
            )
            uid = cur.lastrowid
        user_id_by_name[username] = uid
        return uid

    total = {"songs": 0, "annotations": 0, "motif": 0, "emotion": 0, "element": 0}

    for src_path in sources:
        src_name = os.path.basename(src_path)
        print(f"[merge] reading {src_name} ...")
        src = _connect(src_path)
        try:
            # Local user-id -> username within this source database.
            local_user = {}
            for u in src.execute("SELECT * FROM users").fetchall():
                local_user[u["id"]] = u["username"]
                ensure_master_user(u["username"], _get(u, "full_name"), _get(u, "role") or "annotator")

            # --- songs ---
            # song_id is only unique within one annotator's DB (its 3-letter
            # code prefix). Two annotators whose usernames share the first 3
            # letters can mint the same song_id for DIFFERENT audio, so we must
            # NOT blindly dedup on song_id. Build a per-source remap:
            #   same id + same file_hash -> reuse (genuinely the same audio)
            #   same id + different hash -> mint a new unique master id
            song_cols = _table_columns(src, "songs")
            song_id_map = {}
            for s in src.execute("SELECT * FROM songs").fetchall():
                src_sid = s["song_id"]
                src_hash = _get(s, "file_hash")
                existing = master.execute(
                    "SELECT song_id, file_hash FROM songs WHERE song_id = ?", (src_sid,)
                ).fetchone()
                if existing:
                    same_audio = (
                        (src_hash and existing["file_hash"] and src_hash == existing["file_hash"])
                        or (not src_hash and not existing["file_hash"])
                    )
                    if same_audio:
                        song_id_map[src_sid] = src_sid
                        continue
                    master_sid = _unique_song_id(master, src_sid, src_name)
                    print(f"[merge]   song_id collision {src_sid} ({src_name}) -> {master_sid}")
                else:
                    master_sid = src_sid
                song_id_map[src_sid] = master_sid

                vals = {c: _get(s, c) for c in song_cols}
                vals["song_id"] = master_sid
                vals["source_db"] = src_name
                sb_user = local_user.get(_get(s, "scanned_by"))
                vals["scanned_by"] = ensure_master_user(sb_user) if sb_user else None
                cols = list(vals.keys())
                master.execute(
                    f"INSERT INTO songs ({', '.join(cols)}) VALUES ({', '.join(['?'] * len(cols))})",
                    [vals[c] for c in cols],
                )
                total["songs"] += 1

            # --- annotations ---
            _copy_child(src, master, "annotations",
                        ["song_id", "session_id"] + ANNOTATION_FIELDS + ["saved_at"],
                        local_user, ensure_master_user, total, "annotations", song_id_map)

            # --- motif / emotion ---
            _copy_child(src, master, "motif_tags",
                        ["song_id", "start_time", "end_time", "motif_layers", "saved_at"],
                        local_user, ensure_master_user, total, "motif", song_id_map)
            _copy_child(src, master, "emotion_tags",
                        ["song_id", "start_time", "end_time",
                         "emotion_primary", "emotion_2nd", "emotion_3rd", "saved_at"],
                        local_user, ensure_master_user, total, "emotion", song_id_map)
            _copy_child(src, master, "element_tags",
                        ["song_id", "element_type", "subtype",
                         "start_time", "end_time", "saved_at"],
                        local_user, ensure_master_user, total, "element", song_id_map)
        finally:
            src.close()
        master.commit()

    _compute_inter_annotator(master)
    master.commit()

    print(f"[merge] master written -> {output_path}")
    print(f"[merge] songs={total['songs']} annotations={total['annotations']} "
          f"motif={total['motif']} emotion={total['emotion']} element={total['element']} "
          f"annotators={len(user_id_by_name)}")

    # Exports next to the master file.
    out_dir = os.path.dirname(output_path) or "."
    csv_path = os.path.join(out_dir, "master_export.csv")
    yaml_path = os.path.join(out_dir, "master_export.yaml")
    rows = _export_rows(master)
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        _write_csv(f, rows)
    with open(yaml_path, "w", encoding="utf-8") as f:
        f.write(_to_yaml(rows))
    master.close()
    print(f"[merge] exported -> {csv_path}")
    print(f"[merge] exported -> {yaml_path}")
    return output_path


def _get(row, key, default=None):
    try:
        keys = row.keys()
    except AttributeError:
        return default
    return row[key] if key in keys else default


def _unique_song_id(master, base, src_name):
    """Mint a master song_id that doesn't collide with an existing row."""
    stem = re.sub(r"[^A-Za-z0-9]", "", os.path.splitext(src_name)[0]) or "src"
    cand = f"{base}__{stem}"
    i = 1
    while master.execute("SELECT 1 FROM songs WHERE song_id = ?", (cand,)).fetchone():
        cand = f"{base}__{stem}{i}"
        i += 1
    return cand


def _copy_child(src, master, table, extra_cols, local_user, ensure_master_user,
                total, counter_key, song_id_map):
    """Copy a child table remapping annotator_id -> master user id and
    song_id -> the (possibly renamed) master song_id for this source."""
    src_cols = _table_columns(src, table)
    usable = [c for c in extra_cols if c in src_cols]
    insert_cols = ["song_id", "annotator_id"] + [c for c in usable if c != "song_id"]
    # Deduplicate insert_cols preserving order.
    seen = set()
    insert_cols = [c for c in insert_cols if not (c in seen or seen.add(c))]

    for r in src.execute(f"SELECT * FROM {table}").fetchall():
        username = local_user.get(_get(r, "annotator_id"))
        master_uid = ensure_master_user(username) if username else None
        vals = {}
        for c in insert_cols:
            if c == "annotator_id":
                vals[c] = master_uid
            elif c == "song_id":
                orig = _get(r, "song_id")
                vals[c] = song_id_map.get(orig, orig)
            else:
                vals[c] = _get(r, c)
        cols = list(vals.keys())
        try:
            master.execute(
                f"INSERT INTO {table} ({', '.join(cols)}) "
                f"VALUES ({', '.join(['?'] * len(cols))})",
                [vals[c] for c in cols],
            )
            total[counter_key] += 1
        except sqlite3.IntegrityError:
            # e.g. duplicate (song_id, annotator_id) for annotations — keep first.
            pass


def _compute_inter_annotator(master):
    """Set songs.annotator_count / inter_annotator.

    Songs are grouped by file_hash so that the same audio annotated by several
    annotators (under different song_ids) is recognised as an inter-annotator
    pair. Songs without a hash are counted by their own song_id.
    """
    # Distinct annotators per file_hash.
    hash_annotators = {}
    for row in master.execute(
        "SELECT s.song_id, s.file_hash, a.annotator_id "
        "FROM songs s LEFT JOIN annotations a ON a.song_id = s.song_id"
    ).fetchall():
        fh = row["file_hash"]
        aid = row["annotator_id"]
        key = fh if fh else ("__song__" + row["song_id"])
        hash_annotators.setdefault(key, set())
        if aid is not None:
            hash_annotators[key].add(aid)

    for song in master.execute("SELECT song_id, file_hash FROM songs").fetchall():
        fh = song["file_hash"]
        key = fh if fh else ("__song__" + song["song_id"])
        count = len(hash_annotators.get(key, set()))
        master.execute(
            "UPDATE songs SET annotator_count = ?, inter_annotator = ? WHERE song_id = ?",
            (count, 1 if count > 1 else 0, song["song_id"]),
        )


# ---------------------------------------------------------------------------
# Export helpers
# ---------------------------------------------------------------------------

_EXPORT_HEADER = [
    "song_id", "annotator", "filename", "original_name", "artist_name",
    "artist_code", "tag", "file_hash", "duration_sec", "status",
    "annotator_count", "inter_annotator", "source_db",
] + ANNOTATION_FIELDS + ["session_id", "saved_at"]


def _export_rows(master):
    sql = (
        "SELECT s.song_id, u.username AS annotator, s.filename, s.original_name, "
        "       s.artist_name, s.artist_code, s.tag, s.file_hash, s.duration_sec, "
        "       s.status, s.annotator_count, s.inter_annotator, s.source_db, "
        "       a.session_id, a.saved_at, "
        + ", ".join("a." + f for f in ANNOTATION_FIELDS) + " "
        "FROM annotations a "
        "JOIN songs s ON s.song_id = a.song_id "
        "LEFT JOIN users u ON u.id = a.annotator_id "
        "ORDER BY s.file_hash, s.artist_name COLLATE NOCASE, s.seq_no"
    )
    return [dict(r) for r in master.execute(sql).fetchall()]


def _write_csv(fileobj, rows):
    writer = csv.DictWriter(fileobj, fieldnames=_EXPORT_HEADER, extrasaction="ignore")
    writer.writeheader()
    for r in rows:
        writer.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in _EXPORT_HEADER})


def _yaml_quote(s):
    s = str(s).replace("\\", "\\\\").replace('"', '\\"')
    s = s.replace("\n", "\\n").replace("\r", "")
    return f'"{s}"'


def _to_yaml(rows):
    lines = ["# Master annotations exported as YAML", "---"]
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


def main():
    parser = argparse.ArgumentParser(description="Merge distributed annotator databases.")
    parser.add_argument("--input", "-i", required=True,
                        help="Folder containing collected {username}.db files")
    parser.add_argument("--output", "-o", default="master.db",
                        help="Output master database path (default: master.db)")
    args = parser.parse_args()

    if not os.path.isdir(args.input):
        print(f"error: input folder not found: {args.input}", file=sys.stderr)
        sys.exit(1)
    build_master(args.input, args.output)


if __name__ == "__main__":
    main()
