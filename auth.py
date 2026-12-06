"""
auth.py — passwordless "profile" identity + sessions for Annotator v4.

The annotators are non-technical (music students & teachers) who just download
and double-click the .exe. There is NO login / password / account setup:

  * On first launch they type their name ONCE. It is saved to profile.json
    (next to the data) and reused automatically on every later launch.
  * That name becomes their AnnotatorCode and backs their own {name}.db.
  * Naming yourself "admin" unlocks the admin stats / export-all page; regular
    annotators (real names) never see it.

Flask-Login is still used under the hood so the existing @login_required routes
and current_user keep working — but the user is logged in from the stored
profile, never a password.
"""

import os
import json
import uuid
import glob
import functools

from flask import session, redirect, url_for, request, jsonify
from flask_login import (
    LoginManager,
    UserMixin,
    login_user,
    logout_user,
    login_required,          # re-exported for app.py
    current_user,            # re-exported for app.py
)

import database

login_manager = LoginManager()
PROFILE_FILE = "profile.json"


# ---------------------------------------------------------------------------
# User model
# ---------------------------------------------------------------------------

class User(UserMixin):
    def __init__(self, username, role="annotator", full_name=None):
        self.id = username
        self.username = username
        self.role = role or "annotator"
        self.full_name = full_name or username

    @property
    def is_admin(self):
        return self.role == "admin"


def role_for(name):
    return "admin" if (name or "").strip().lower() == "admin" else "annotator"


# ---------------------------------------------------------------------------
# Profile (persisted identity — the whole "login" system)
# ---------------------------------------------------------------------------

def _profile_path():
    return os.path.join(database.data_dir(), PROFILE_FILE)


def load_profile():
    try:
        with open(_profile_path(), "r", encoding="utf-8") as f:
            data = json.load(f)
        if data and data.get("username"):
            return data
    except (OSError, ValueError):
        pass
    return None


def save_profile(name, full_name=None):
    data = {"username": name.strip(), "full_name": (full_name or name).strip()}
    with open(_profile_path(), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    return data


def clear_profile():
    try:
        os.remove(_profile_path())
    except OSError:
        pass


@login_manager.user_loader
def load_user(username):
    p = load_profile()
    if p and p.get("username") == username:
        return User(username, role_for(username), p.get("full_name"))
    return None


def establish_profile_session(name, full_name=None):
    """Log the profile in (no password) and wire up their {name}.db + session."""
    name = (name or "").strip()
    role = role_for(name)
    user = User(name, role, full_name or name)
    login_user(user)
    row = {"username": name, "full_name": full_name or name, "role": role, "password_hash": None}
    _db_path, local_id = database.ensure_user_db(row)
    session["local_user_id"] = local_id
    session["annotator_code"] = database.annotator_code(name)
    session["session_id"] = uuid.uuid4().hex
    session.permanent = True
    return user


def end_session():
    logout_user()
    session.clear()


# ---------------------------------------------------------------------------
# Session accessors (used by app.py routes)
# ---------------------------------------------------------------------------

def current_data_db():
    return database.db_path_for(current_user.username)


def current_local_user_id():
    return session.get("local_user_id")


def current_session_id():
    return session.get("session_id")


def current_annotator_code():
    return session.get("annotator_code") or database.annotator_code(current_user.username)


# ---------------------------------------------------------------------------
# Admin helpers
# ---------------------------------------------------------------------------

def list_annotators():
    """Every {name}.db present in the data dir (the set of known annotators).

    On the admin's laptop this is populated by copying the collected .db files
    into the same folder as the app.
    """
    out = []
    for path in sorted(glob.glob(os.path.join(database.data_dir(), "*.db"))):
        name = os.path.basename(path)
        if name.endswith("-wal") or name.endswith("-shm"):
            continue
        out.append({"username": name[:-3], "db": name, "path": path})
    return out


# ---------------------------------------------------------------------------
# Decorators & Flask wiring
# ---------------------------------------------------------------------------

def admin_required(view):
    @functools.wraps(view)
    @login_required
    def wrapped(*args, **kwargs):
        if not getattr(current_user, "is_admin", False):
            if _wants_json():
                return jsonify({"status": "error", "message": "Admin only"}), 403
            return redirect(url_for("index"))
        return view(*args, **kwargs)
    return wrapped


def _wants_json():
    if request.path.startswith("/api/"):
        return True
    accept = request.headers.get("Accept", "")
    return "application/json" in accept and "text/html" not in accept


def init_auth(app):
    login_manager.init_app(app)
    login_manager.login_view = "welcome"

    @login_manager.unauthorized_handler
    def _unauthorized():
        if _wants_json():
            return jsonify({"status": "error", "message": "Not signed in"}), 401
        return redirect(url_for("welcome"))

    @app.before_request
    def _auto_login_from_profile():
        # Passwordless: if a profile exists, sign that user in automatically so
        # they land straight on the annotation screen (no login step, ever).
        if current_user.is_authenticated:
            return
        p = load_profile()
        if p:
            establish_profile_session(p["username"], p.get("full_name"))

    return login_manager
