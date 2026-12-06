"""
database.py — SQLite schema, connection helpers and Song-ID generation
for the Annotator v4 app.

Architecture (see implementation plan): DISTRIBUTED.
  * One registry database  -> admin.db  (holds the `users` table = all accounts,
                                          plus the admin's own annotation data).
  * One data database per annotator -> {username}.db (holds songs + annotations +
                                          motif_tags + emotion_tags).

Every database gets the FULL schema so each file is self-contained and easy for
merge_tool.py to consume. `admin.db` doubles as the account registry.
"""

import os
import re
import sqlite3

# The registry file that always holds the master `users` table.
REGISTRY_DB_NAME = "admin.db"

# ---------------------------------------------------------------------------
# SCHEMA
# ---------------------------------------------------------------------------

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Users table -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT,                          -- NULL until password set
    full_name     TEXT,
    role          TEXT DEFAULT 'annotator',      -- 'admin' or 'annotator'
    created_at    TEXT DEFAULT (datetime('now'))
);

-- Songs table (rows created when a folder is scanned) ---------------------
CREATE TABLE IF NOT EXISTS songs (
    song_id       TEXT PRIMARY KEY,              -- e.g. SEL_PANN_MS001
    filename      TEXT NOT NULL,                 -- stored file name on disk
    original_name TEXT,                          -- original file name from pendrive
    original_path TEXT,                          -- full path at time of scan
    folder_name   TEXT,
    artist_name   TEXT,
    artist_code   TEXT,
    tag           TEXT,                           -- PANN or CARN
    file_hash     TEXT,                           -- MD5 of file for re-identification
    duration_sec  REAL,
    seq_no        INTEGER,
    status        TEXT DEFAULT 'pending',         -- pending / annotated / skipped
    verified      INTEGER DEFAULT 0,              -- admin review flag
    scanned_by    INTEGER REFERENCES users(id),
    scanned_at    TEXT DEFAULT (datetime('now'))
);

-- Main annotations table --------------------------------------------------
CREATE TABLE IF NOT EXISTS annotations (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id               TEXT REFERENCES songs(song_id),
    annotator_id          INTEGER REFERENCES users(id),
    session_id            TEXT,

    -- Basic Info
    song_name             TEXT,
    composer              TEXT,
    singer                TEXT,
    record_date           TEXT,
    record_year           TEXT,

    -- Musical Classification
    ragam                 TEXT,
    thalam                TEXT,
    pann                  TEXT,
    mozhi                 TEXT,
    song_type             TEXT,
    instruments           TEXT,
    melam_number          INTEGER,
    kalam                 TEXT,

    -- Musical Elements (toggle flags)
    alapana_present       INTEGER DEFAULT 0,
    alapana_type          TEXT,
    alapana_start         TEXT,
    alapana_end           TEXT,

    niraval_present       INTEGER DEFAULT 0,
    niraval_start         TEXT,
    niraval_end           TEXT,

    kalpanaswaram_present INTEGER DEFAULT 0,
    kalpanaswaram_start   TEXT,
    kalpanaswaram_end     TEXT,

    sangathi_present      INTEGER DEFAULT 0,
    sangathi_start        TEXT,
    sangathi_end          TEXT,

    -- Notes
    notes                 TEXT,

    -- Tracking
    time_spent_sec        INTEGER,
    saved_at              TEXT DEFAULT (datetime('now')),

    UNIQUE(song_id, annotator_id)
);

-- Musical-element tags (multiple ranges per element per song) -------------
CREATE TABLE IF NOT EXISTS element_tags (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id      TEXT REFERENCES songs(song_id),
    annotator_id INTEGER REFERENCES users(id),
    element_type TEXT,                            -- alapana/niraval/kalpanaswaram/sangathi
    subtype      TEXT,                            -- alapana: Full/Short/Brief
    start_time   TEXT,
    end_time     TEXT,
    saved_at     TEXT DEFAULT (datetime('now'))
);

-- Motif tags table --------------------------------------------------------
CREATE TABLE IF NOT EXISTS motif_tags (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id      TEXT REFERENCES songs(song_id),
    annotator_id INTEGER REFERENCES users(id),
    start_time   TEXT,
    end_time     TEXT,
    motif_layers TEXT,
    saved_at     TEXT DEFAULT (datetime('now'))
);

-- Emotion tags table ------------------------------------------------------
CREATE TABLE IF NOT EXISTS emotion_tags (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id         TEXT REFERENCES songs(song_id),
    annotator_id    INTEGER REFERENCES users(id),
    start_time      TEXT,
    end_time        TEXT,
    emotion_primary TEXT,
    emotion_2nd     TEXT,
    emotion_3rd     TEXT,
    saved_at        TEXT DEFAULT (datetime('now'))
);
"""


# ---------------------------------------------------------------------------
# CONNECTIONS
# ---------------------------------------------------------------------------

def _resolve_data_dir(data_dir=None):
    if data_dir:
        return data_dir
    return os.environ.get(
        "ANNOTATOR_DATA_DIR",
        os.path.dirname(os.path.abspath(__file__)),
    )


# On-disk names that must never be produced by a normal annotator account,
# because they belong to the registry / merge output / empty-username fallback.
RESERVED_DB_KEYS = {"admin", "master", "annotator"}


def sanitized_username(username):
    """The [a-z0-9_] stem used to build a user's on-disk db filename.

    Distinct usernames that normalise to the same stem would share one database
    file, so account creation must reject such collisions (see auth.create_account).
    """
    return re.sub(r"[^a-z0-9_]", "", (username or "").lower())


def db_path_for(username, data_dir=None):
    """Absolute path of the database file that backs a given user."""
    data_dir = _resolve_data_dir(data_dir)
    safe = sanitized_username(username) or "annotator"
    return os.path.join(data_dir, f"{safe}.db")


def registry_path(data_dir=None):
    """Absolute path of the account-registry database (admin.db)."""
    data_dir = _resolve_data_dir(data_dir)
    return os.path.join(data_dir, REGISTRY_DB_NAME)


def data_dir(data_dir=None):
    """The directory that holds all databases + the profile file."""
    return _resolve_data_dir(data_dir)


def get_connection(path):
    """Open a SQLite connection with row access by column name."""
    conn = sqlite3.connect(path, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(path):
    """Create the full schema in the database at `path` (idempotent)."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = get_connection(path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()
    return path


def ensure_registry(data_dir=None):
    """Ensure the registry DB exists with a default (password-less) admin.

    Returns (path, needs_setup) where needs_setup is True when the admin
    account still has no password (first-launch behaviour).
    """
    path = registry_path(data_dir)
    init_db(path)
    conn = get_connection(path)
    try:
        row = conn.execute(
            "SELECT id, password_hash FROM users WHERE username = 'admin'"
        ).fetchone()
        if row is None:
            conn.execute(
                "INSERT INTO users (username, full_name, role, password_hash) "
                "VALUES ('admin', 'Administrator', 'admin', NULL)"
            )
            conn.commit()
            needs_setup = True
        else:
            needs_setup = not row["password_hash"]
    finally:
        conn.close()
    return path, needs_setup


def ensure_user_db(user_row, data_dir=None):
    """Ensure {username}.db exists and contains this user's own row.

    `user_row` is a mapping/Row from the registry with keys: username,
    full_name, role, password_hash. Returns (db_path, local_user_id) where
    local_user_id is the user's id *within their own database*.
    """
    username = user_row["username"]
    path = db_path_for(username, data_dir)
    init_db(path)
    conn = get_connection(path)
    try:
        existing = conn.execute(
            "SELECT id FROM users WHERE username = ?", (username,)
        ).fetchone()
        if existing:
            local_id = existing["id"]
        else:
            cur = conn.execute(
                "INSERT INTO users (username, password_hash, full_name, role) "
                "VALUES (?, ?, ?, ?)",
                (
                    username,
                    user_row["password_hash"] if "password_hash" in user_row.keys() else None,
                    user_row["full_name"] if "full_name" in user_row.keys() else None,
                    user_row["role"] if "role" in user_row.keys() else "annotator",
                ),
            )
            local_id = cur.lastrowid
            conn.commit()
    finally:
        conn.close()
    return path, local_id


# ---------------------------------------------------------------------------
# SONG-ID GENERATION
# ---------------------------------------------------------------------------

def annotator_code(username):
    """First 3 uppercase letters of the username (padded if shorter)."""
    letters = re.sub(r"[^A-Za-z]", "", username or "").upper()
    if not letters:
        return "ANO"
    return (letters[:3]).ljust(3, "X")


def artist_code_from_name(artist_name):
    """Derive a 2-3 letter uppercase ArtistCode from an artist name.

    Rules:
      * "Mixed"  -> "MIX"
      * multi-word names -> initials of the first up to 3 words (e.g.
        "M.S. Subbulakshmi" -> "MS", "G.N. Balasubramaniam" -> "GNB")
      * single word -> first 2 letters (e.g. "Sanjay" -> "SA")
    """
    name = (artist_name or "").strip()
    if not name:
        return "UNK"
    if name.lower() in ("mixed", "mix", "various"):
        return "MIX"

    # Split on whitespace, dots and hyphens into word tokens.
    words = [w for w in re.split(r"[\s\.\-_]+", name) if re.search(r"[A-Za-z]", w)]
    if len(words) >= 2:
        code = "".join(w[0] for w in words[:3]).upper()
    elif len(words) == 1:
        letters = re.sub(r"[^A-Za-z]", "", words[0]).upper()
        code = letters[:2] if len(letters) >= 2 else letters.ljust(2, "X")
    else:
        code = "UNK"
    return code or "UNK"


def next_seq_for_artist(conn, annotator_code_str, tag, artist_code):
    """Highest existing sequence number for this (annotator, tag, artist) group.

    Song IDs look like ``SEL_PANN_MS001``. We continue numbering from the
    maximum sequence already stored for the same (tag, artist_code) group so
    that re-scanning or adding another folder for the same artist keeps a
    continuous run. We match on the explicit ``tag`` / ``artist_code`` columns
    (not a LIKE on the composite id) so a shorter artist code such as ``MS``
    never accidentally prefix-matches ``MSX``.
    """
    rows = conn.execute(
        "SELECT seq_no, song_id FROM songs WHERE tag = ? AND artist_code = ?",
        (tag, artist_code),
    ).fetchall()
    max_seq = 0
    for r in rows:
        seq = r["seq_no"]
        if seq is None:
            # Fall back to parsing the trailing digits of the song_id.
            m = re.search(r"(\d+)$", r["song_id"] or "")
            seq = int(m.group(1)) if m else 0
        max_seq = max(max_seq, int(seq))
    return max_seq


def make_song_id(annotator_code_str, tag, artist_code, seq_no):
    """Assemble a full Song ID: e.g. make_song_id('SEL','PANN','MS',1) -> SEL_PANN_MS001."""
    return f"{annotator_code_str}_{tag}_{artist_code}{int(seq_no):03d}"


# ---------------------------------------------------------------------------
# ROW HELPERS
# ---------------------------------------------------------------------------

def row_to_dict(row):
    return dict(row) if row is not None else None


def rows_to_dicts(rows):
    return [dict(r) for r in rows]
