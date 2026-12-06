#!/usr/bin/env bash
# =============================================================================
# build_exe_wine.sh — build the Windows Annotator_v4.exe ON LINUX using Wine.
#
# This reproduces the exact recipe that produced a working 9.6 MB
# dist/Annotator_v4.exe on Pop!_OS with Wine 6.0.3.
#
# ONE-TIME SETUP (installs a Windows Python + PyInstaller inside Wine):
#     ./build_exe_wine.sh setup
#
# BUILD / REBUILD the exe (after any code change):
#     ./build_exe_wine.sh            # or:  ./build_exe_wine.sh build
#
# Output: dist/Annotator_v4.exe   (email this single file to annotators)
# =============================================================================
set -e

PROJ="$(cd "$(dirname "$0")" && pwd)"
EMB="$HOME/.wine/drive_c/PyEmbed"
PYVER="3.10.11"
export WINEDEBUG=-all
export DISPLAY="${DISPLAY:-:1}"
# Critical for running a Windows Python under Wine with redirected output:
export PYTHONLEGACYWINDOWSSTDIO=1
export PYTHONUNBUFFERED=1

winpy() { wine "$EMB/python.exe" "$@" < /dev/null; }

setup() {
    echo "==> Setting up an embeddable Windows Python ($PYVER) inside Wine..."
    command -v wine >/dev/null || { echo "ERROR: wine is not installed. Try: sudo apt install wine64"; exit 1; }
    command -v unzip >/dev/null || { echo "ERROR: unzip is not installed. Try: sudo apt install unzip"; exit 1; }
    mkdir -p "$EMB"; rm -rf "${EMB:?}/"*
    local base="https://www.python.org/ftp/python/${PYVER}"
    echo "    downloading python embeddable + get-pip..."
    curl -fsSL -o /tmp/pyembed.zip "${base}/python-${PYVER}-embed-amd64.zip"
    curl -fsSL -o /tmp/get-pip.py  https://bootstrap.pypa.io/get-pip.py
    ( cd "$EMB" && unzip -oq /tmp/pyembed.zip )
    # enable site-packages + import site so pip/pyinstaller work
    local pth="$EMB/python$(echo $PYVER | cut -d. -f1,2 | tr -d .)._pth"
    printf 'python%s.zip\n.\nLib\\site-packages\nimport site\n' "$(echo $PYVER | cut -d. -f1,2 | tr -d .)" > "$pth"
    echo "    installing pip..."
    winpy /tmp/get-pip.py --no-warn-script-location 2>&1 | tee /tmp/getpip.log | tail -1
    echo "    installing Flask + Flask-Login + PyInstaller..."
    winpy -m pip install --no-warn-script-location "Flask>=3.0.0" "Werkzeug>=3.0.0" "Flask-Login>=0.6.3" pyinstaller 2>&1 | tail -2
    echo "==> Setup complete."
}

build() {
    [ -f "$EMB/python.exe" ] || { echo "Wine Python not found — run:  ./build_exe_wine.sh setup"; exit 1; }
    echo "==> Building dist/Annotator_v4.exe ..."
    cd "$PROJ"
    rm -rf "$PROJ/dist" "$PROJ/build_win"
    winpy -m PyInstaller --noconfirm --clean \
        --distpath "$PROJ/dist" --workpath "$PROJ/build_win" \
        "Annotator_v4.spec" 2>&1 | grep -iE "Build complete|ERROR|Fatal" | tail -3
    rm -rf "$PROJ/build_win"
    if [ -f "$PROJ/dist/Annotator_v4.exe" ]; then
        echo "==> Done:  dist/Annotator_v4.exe  ($(du -h "$PROJ/dist/Annotator_v4.exe" | cut -f1))"
        file "$PROJ/dist/Annotator_v4.exe" | sed 's/^/    /'
    else
        echo "ERROR: build failed — no exe produced."; exit 1
    fi
}

case "${1:-build}" in
    setup) setup ;;
    build) build ;;
    all)   setup; build ;;
    *) echo "usage: $0 [setup|build|all]"; exit 1 ;;
esac
