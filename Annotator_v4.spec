# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for Annotator v4 (one-file). Portable: paths are resolved
# relative to this spec's location (SPECPATH), so it builds the same on Windows,
# Linux or under Wine.  Build with:  pyinstaller Annotator_v4.spec
import os

proj = SPECPATH  # directory that contains this .spec file

a = Analysis(
    [os.path.join(proj, 'app.py')],
    pathex=[proj],
    binaries=[],
    # Bundle templates + the code/vendor parts of static, but NOT static/audio
    # (uploaded audio is written next to the exe at runtime — bundling it would
    # bloat the exe with every test file).
    datas=[
        (os.path.join(proj, 'templates'), 'templates'),
        (os.path.join(proj, 'static', 'css'), 'static/css'),
        (os.path.join(proj, 'static', 'js'), 'static/js'),
        (os.path.join(proj, 'static', 'vendor'), 'static/vendor'),
    ],
    hiddenimports=['flask_login'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='Annotator_v4',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
