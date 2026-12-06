/* main.js — Annotator v4 orchestrator
   Player (center) + annotation form (right) + folder-scan + motif/emotion. */
(function () {
    "use strict";

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------
    let ws = null;                 // main WaveSurfer player
    let currentSongId = null;
    let currentSong = null;
    let currentUrl = null;
    let playbackRate = 1;
    let formOpenAt = null;
    let timerInterval = null;
    let transliterationEnabled = true;
    let activePreview = null;   // single in-flight segment preview across ALL wave instances

    const SELECTS = ["ragam", "thalam", "pann", "mozhi", "song_type"];
    const ELEMENTS = ["alapana", "niraval", "kalpanaswaram", "sangathi"];
    const ALAPANA_TYPES = ["Full", "Short", "Brief"];
    const ALAPANA_TYPE_TA = { Full: "முழு", Short: "சிறு", Brief: "சுருக்கம்" };
    const ELEMENT_LABEL = { alapana: "ஆலாபனை", niraval: "நிரவல்", kalpanaswaram: "கல்பனாஸ்வரம்", sangathi: "சங்கதி" };
    const ELEMENT_COLOR = {
        alapana: "rgba(139,92,246,0.28)", niraval: "rgba(59,130,246,0.28)",
        kalpanaswaram: "rgba(16,185,129,0.28)", sangathi: "rgba(245,158,11,0.28)",
    };
    const ELEMENT_SOLID = {
        alapana: "#8b5cf6", niraval: "#3b82f6", kalpanaswaram: "#10b981", sangathi: "#f59e0b",
    };
    // Multiple time-ranges per musical element (a song can have several
    // niravals / sangathis / etc.).  { alapana: [{start,end,subtype}], ... }
    let elementRanges = { alapana: [], niraval: [], kalpanaswaram: [], sangathi: [] };

    // ------------------------------------------------------------------
    // Time formatting
    // ------------------------------------------------------------------
    function fmt(sec) {
        if (isNaN(sec) || sec === null) return "00:00";
        const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
        return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    }
    function fmtMark(sec) {
        if (isNaN(sec) || sec === null) return "00:00.0";
        const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
        const d = Math.floor((sec % 1) * 10);
        return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + d;
    }
    function fmtWave(sec) {
        if (isNaN(sec) || sec === null) return "00:00.00";
        const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
        const cs = Math.floor((sec % 1) * 100);
        return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + String(cs).padStart(2, "0");
    }
    function parseTime(str) {
        if (!str || !str.trim()) return NaN;
        const m = str.trim().match(/^(\d+):(\d{1,2})(?:\.(\d+))?$/);
        if (!m) return NaN;
        return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + parseFloat("0." + (m[3] || "0"));
    }

    function isEditable(el) {
        if (!el) return false;
        const t = el.tagName;
        return t === "INPUT" || t === "TEXTAREA" || t === "SELECT" ||
            el.isContentEditable || el.classList.contains("select2-search__field");
    }

    // ------------------------------------------------------------------
    // Main WaveSurfer player
    // ------------------------------------------------------------------
    function setPlayIcon(playing) {
        const btn = document.getElementById("play-btn");
        if (btn) btn.innerHTML = playing ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
    }
    function showPlaceholder(show) {
        const p = document.getElementById("wave-placeholder");
        if (p) p.style.display = show ? "flex" : "none";
    }

    function initMainWave() {
        ws = WaveSurfer.create({
            container: "#waveform",
            waveColor: "#a5b4fc",
            progressColor: "#6366f1",
            cursorColor: "#4f46e5",
            height: 150,
            barWidth: 2,
            barGap: 1,
            barRadius: 2,
            normalize: true,
        });
        ws.registerPlugin(WaveSurfer.Timeline.create());
        // 'decode' fires as soon as the audio buffer is decoded and carries the
        // reliable duration (the media element's own duration can lag / be 0 for
        // some .wav files), so update the total time and hide the placeholder here.
        function setTotal(duration) {
            const d = (duration && isFinite(duration)) ? duration : ws.getDuration();
            document.getElementById("tot-time").textContent = fmt(d);
            showPlaceholder(false);
        }
        ws.on("load", function () { showPlaceholder(true); });
        ws.on("decode", function (duration) { setTotal(duration); syncMainRegions(); });
        ws.on("ready", function (duration) {
            setTotal(duration);
            ws.setPlaybackRate(playbackRate);
        });
        ws.on("redraw", function () { showPlaceholder(false); });
        ws.on("timeupdate", function (t) {
            document.getElementById("cur-time").textContent = fmt(t);
        });
        ws.on("play", function () { setPlayIcon(true); });
        ws.on("pause", function () { setPlayIcon(false); });
        ws.on("finish", function () { setPlayIcon(false); });
        ws.on("error", function (e) { console.error("wavesurfer:", e); showPlaceholder(false); });
    }

    function wirePlayer() {
        document.getElementById("play-btn").addEventListener("click", function () {
            if (ws && currentUrl) ws.playPause();
        });
        document.getElementById("back-btn").addEventListener("click", function () { seekBy(-5); });
        document.getElementById("fwd-btn").addEventListener("click", function () { seekBy(5); });
        document.querySelectorAll(".speed-btn").forEach(function (b) {
            b.addEventListener("click", function () {
                playbackRate = parseFloat(b.dataset.speed);
                document.querySelectorAll(".speed-btn").forEach(function (x) { x.classList.remove("active"); });
                b.classList.add("active");
                if (ws) ws.setPlaybackRate(playbackRate);
            });
        });
    }

    function seekBy(delta) {
        if (!ws || !currentUrl) return;
        const dur = ws.getDuration();
        if (!dur) return;
        let t = ws.getCurrentTime() + delta;
        t = Math.max(0, Math.min(dur, t));
        ws.setTime(t);
    }

    // ------------------------------------------------------------------
    // Song loading
    // ------------------------------------------------------------------
    async function loadSong(songId) {
        const song = Queue.getById(songId);
        if (!song) return;
        // Cancel any in-flight segment preview + clear the previous song's tags
        // synchronously so nothing stale renders against the new song's timeline.
        stopActivePreview();
        hidePreviewPopup();
        const fb = document.getElementById("wave-focus"); if (fb) fb.style.display = "none";
        elementRanges = { alapana: [], niraval: [], kalpanaswaram: [], sangathi: [] };
        syncMainRegions();

        currentSongId = songId;
        currentSong = song;
        Queue.setActive(songId);

        document.getElementById("song-badge").textContent = song.song_id;
        document.getElementById("song-filename").textContent = song.original_name || song.filename || "";
        document.getElementById("song-artist").textContent = song.artist_name ? ("· " + song.artist_name) : "";
        document.getElementById("form-song-id").textContent = song.song_id;

        currentUrl = "/audio/" + encodeURIComponent(song.filename);
        showPlaceholder(true);
        document.getElementById("cur-time").textContent = "00:00";
        document.getElementById("tot-time").textContent = "00:00";
        setPlayIcon(false);
        try { ws.load(currentUrl); } catch (e) { console.error(e); }

        // Load existing annotation (edit mode) or clear
        let annotation = null;
        try {
            const res = await API.get("/api/annotation/" + encodeURIComponent(songId));
            if (res.status === "success") annotation = res.annotation;
        } catch (e) { /* ignore */ }
        populateForm(annotation, song);
        startTimer();

        // Motif / emotion for this song
        RegionTool.motif.onSong(currentUrl, songId);
        RegionTool.emotion.onSong(currentUrl, songId);
    }

    // ------------------------------------------------------------------
    // Timer (time-spent tracking)
    // ------------------------------------------------------------------
    function startTimer() {
        formOpenAt = Date.now();
        if (timerInterval) clearInterval(timerInterval);
        updateTimer();
        timerInterval = setInterval(updateTimer, 1000);
    }
    function updateTimer() {
        const el = document.getElementById("timer");
        if (!el || !formOpenAt) return;
        el.textContent = fmt((Date.now() - formOpenAt) / 1000);
    }
    function elapsedSeconds() {
        return formOpenAt ? Math.round((Date.now() - formOpenAt) / 1000) : 0;
    }

    // ------------------------------------------------------------------
    // Form: select helpers
    // ------------------------------------------------------------------
    function setSelectByText(id, text) {
        const el = document.getElementById(id);
        const other = document.getElementById(id + "-other");
        if (!el) return;
        text = (text || "").trim();
        let matched = false;
        for (let i = 0; i < el.options.length; i++) {
            if (el.options[i].text.trim() === text && el.options[i].value !== "Other") {
                el.selectedIndex = i; matched = true; break;
            }
        }
        if (!matched && text) {
            // use "Other" with free text
            for (let i = 0; i < el.options.length; i++) {
                if (el.options[i].value === "Other") { el.selectedIndex = i; break; }
            }
            if (other) { other.style.display = "block"; other.value = text; }
        } else {
            if (other) { other.style.display = "none"; other.value = ""; }
        }
        if (window.jQuery) window.jQuery(el).trigger("change.select2");
    }
    function selText(id) {
        const el = document.getElementById(id);
        if (!el) return "";
        if (el.value === "Other") {
            const o = document.getElementById(id + "-other");
            return (o && o.value.trim()) ? o.value.trim() : "மற்றவை";
        }
        if (!el.value) return "";
        return el.options[el.selectedIndex].text.trim();
    }
    function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ""; }
    function setVal(id, v) { const el = document.getElementById(id); if (el) el.value = (v === null || v === undefined) ? "" : v; }

    // ------------------------------------------------------------------
    // Form: musical element toggles + marks
    // ------------------------------------------------------------------
    function elementBlock(name) { return document.querySelector('.element-block[data-element="' + name + '"]'); }
    function setElementPresent(name, on) {
        const block = elementBlock(name);
        if (!block) return;
        block.classList.toggle("on", !!on);
        const cb = block.querySelector(".element-toggle");
        if (cb) cb.checked = !!on;
    }
    function isElementPresent(name) {
        const block = elementBlock(name);
        const cb = block && block.querySelector(".element-toggle");
        return cb ? cb.checked : false;
    }
    function setRadio(name, value) {
        document.querySelectorAll('input[name="' + name + '"]').forEach(function (r) {
            r.checked = (r.value === value);
        });
    }

    // ---- Multiple ranges per element --------------------------------------
    function rangeList(name) { return document.querySelector('.range-list[data-element="' + name + '"]'); }

    function addRange(name, opts) {
        elementRanges[name].push({ start: "", end: "", subtype: "", ...(opts || {}) });
        renderElement(name);
    }
    function deleteRange(name, idx) {
        elementRanges[name].splice(idx, 1);
        renderElement(name);
    }

    function renderElement(name) {
        const host = rangeList(name);
        if (!host) return;
        const ranges = elementRanges[name];
        const isAlapana = (name === "alapana");
        if (!ranges.length) {
            host.innerHTML = '<div class="range-empty">வரம்பு எதுவும் இல்லை — "வரம்பு சேர்" ஐ அழுத்தவும்.</div>';
            syncMainRegions();
            return;
        }
        let html = "";
        ranges.forEach(function (r, i) {
            let typeSel = "";
            if (isAlapana) {
                let opts = '<option value="">வகை</option>';
                ALAPANA_TYPES.forEach(function (t) {
                    opts += '<option value="' + t + '"' + (r.subtype === t ? " selected" : "") + ">" + ALAPANA_TYPE_TA[t] + "</option>";
                });
                typeSel = '<select class="input range-type" data-element="' + name + '" data-idx="' + i + '" style="width:auto;min-width:92px;">' + opts + "</select>";
            }
            html += '<div class="range-row" data-element="' + name + '" data-idx="' + i + '">'
                + '<span class="range-idx">#' + (i + 1) + "</span>"
                + typeSel
                + '<button type="button" class="mark-btn start" data-element="' + name + '" data-idx="' + i + '" data-field="start"><i class="fa-solid fa-play"></i></button>'
                + '<span class="mark-time" data-element="' + name + '" data-idx="' + i + '" data-field="start">' + (r.start || "—") + "</span>"
                + '<button type="button" class="mark-btn end" data-element="' + name + '" data-idx="' + i + '" data-field="end"><i class="fa-solid fa-stop"></i></button>'
                + '<span class="mark-time" data-element="' + name + '" data-idx="' + i + '" data-field="end">' + (r.end || "—") + "</span>"
                + '<button type="button" class="del-range" data-element="' + name + '" data-idx="' + i + '" title="நீக்கு"><i class="fa-solid fa-xmark"></i></button>'
                + "</div>";
        });
        host.innerHTML = html;
        syncMainRegions();
    }
    function renderElements() { ELEMENTS.forEach(renderElement); }

    // ---- Pin element ranges as STACKED (non-overlapping) tags on the wave ----
    // Default view keeps the full waveform clean (compact pills in lanes at the
    // top); clicking a tag paints a full-height focus band + previews the slice.
    function assignLanes(items) {
        const laneEnds = [];
        items.forEach(function (it) {
            let lane = -1;
            for (let i = 0; i < laneEnds.length; i++) {
                if (it.s >= laneEnds[i] - 1e-6) { lane = i; break; }
            }
            if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
            laneEnds[lane] = it.en;
            it.lane = lane;
        });
        return laneEnds.length;
    }

    function syncMainRegions() {
        const overlay = document.getElementById("wave-tags");
        const focus = document.getElementById("wave-focus");
        if (!overlay) return;
        overlay.innerHTML = "";
        if (focus) focus.style.display = "none";
        const dur = ws ? ws.getDuration() : 0;
        if (!dur || !isFinite(dur)) return;

        const items = [];
        ELEMENTS.forEach(function (name) {
            if (!isElementPresent(name)) return;
            elementRanges[name].forEach(function (r, i) {
                const s = parseTime(r.start), en = parseTime(r.end);
                if (isNaN(s) || isNaN(en) || s >= en) return;
                items.push({
                    name: name, s: s, en: en,
                    label: ELEMENT_LABEL[name] + " #" + (i + 1) +
                        (r.subtype ? " (" + (ALAPANA_TYPE_TA[r.subtype] || r.subtype) + ")" : ""),
                });
            });
        });
        if (!items.length) return;
        items.sort(function (a, b) { return a.s - b.s || a.en - b.en; });
        const laneCount = assignLanes(items);
        const laneH = 17;
        overlay.style.height = Math.min(laneCount * laneH + 3, 150) + "px";

        items.forEach(function (it) {
            const bar = document.createElement("div");
            bar.className = "wt-bar";
            bar.style.left = (it.s / dur * 100) + "%";
            bar.style.width = "max(" + ((it.en - it.s) / dur * 100) + "%, 14px)";
            bar.style.top = (2 + it.lane * laneH) + "px";
            bar.style.background = ELEMENT_COLOR[it.name];
            bar.style.borderColor = ELEMENT_SOLID[it.name];
            bar.textContent = it.label;
            bar.title = it.label + "  " + fmtMark(it.s) + "–" + fmtMark(it.en);
            bar.addEventListener("click", function (e) {
                e.stopPropagation();
                focusTag(it, dur);
            });
            overlay.appendChild(bar);
        });
    }

    function focusTag(it, dur) {
        const focus = document.getElementById("wave-focus");
        // Start the preview FIRST (it cancels any prior preview, whose cleanup
        // hides the band), THEN paint this tag's band so it isn't cleared.
        previewSegment(ws, it.s, it.en, it.label, function () {
            if (focus) focus.style.display = "none";
        });
        if (focus) {
            focus.style.left = (it.s / dur * 100) + "%";
            focus.style.width = ((it.en - it.s) / dur * 100) + "%";
            focus.style.background = ELEMENT_COLOR[it.name];
            focus.style.borderColor = ELEMENT_SOLID[it.name];
            focus.style.display = "block";
        }
    }

    // ---- Segment preview (click a tag -> play only that slice + popup) --------
    // Cancel whatever preview is currently playing (on any wave instance).
    function stopActivePreview() {
        if (activePreview && activePreview.cleanup) {
            const c = activePreview.cleanup;
            activePreview = null;
            try { c(); } catch (e) {}
        }
    }

    function previewSegment(wsInstance, start, end, label, onCleanup) {
        if (!wsInstance) return;
        stopActivePreview();                 // only one preview at a time, any instance
        const stop = function (t) { if (t >= end) doCleanup(); };
        const onFin = function () { doCleanup(); };
        let done = false;
        function doCleanup() {
            if (done) return;
            done = true;
            try { wsInstance.pause(); } catch (e) {}
            wsInstance.un("timeupdate", stop);
            wsInstance.un("finish", onFin);
            if (activePreview && activePreview.cleanup === doCleanup) activePreview = null;
            hidePreviewPopup();
            if (onCleanup) { try { onCleanup(); } catch (e) {} }
        }
        activePreview = { cleanup: doCleanup };
        try { wsInstance.setTime(start); wsInstance.play(); } catch (e) {}
        wsInstance.on("timeupdate", stop);
        wsInstance.once("finish", onFin);
        showPreviewPopup(label, start, end, doCleanup);
    }

    function showPreviewPopup(label, start, end, onStop) {
        const pop = document.getElementById("preview-popup");
        if (!pop) return;
        pop.querySelector(".pp-label").textContent = label;
        pop.querySelector(".pp-time").textContent = fmtMark(start) + " – " + fmtMark(end);
        pop.classList.add("open");
        const stopBtn = pop.querySelector(".pp-stop");
        stopBtn.onclick = function () { if (onStop) onStop(); };
    }
    function hidePreviewPopup() {
        const pop = document.getElementById("preview-popup");
        if (pop) pop.classList.remove("open");
    }

    function markElementNow(name) {
        // Keyboard capture: continue the last open range, else start a new one.
        if (!ws || !currentUrl) return;
        const t = ws.getCurrentTime();
        if (isNaN(t)) return;
        setElementPresent(name, true);
        const ranges = elementRanges[name];
        const last = ranges[ranges.length - 1];
        if (!last || (last.start && last.end)) {
            addRange(name, { start: fmtMark(t) });
        } else if (last.start && !last.end) {
            last.end = fmtMark(t); renderElement(name);
        } else {
            last.start = fmtMark(t); renderElement(name);
        }
    }

    // ------------------------------------------------------------------
    // Form: populate + serialize + reset
    // ------------------------------------------------------------------
    function resetForm() {
        ["song_name", "composer", "singer", "melam_number", "notes", "instruments-other"].forEach(function (id) { setVal(id, ""); });
        SELECTS.forEach(function (id) { setSelectByText(id, ""); });
        setVal("kalam", "");
        document.querySelectorAll('input[name="instrument"]').forEach(function (cb) { cb.checked = false; });
        const io = document.getElementById("instruments-other"); if (io) io.style.display = "none";
        elementRanges = { alapana: [], niraval: [], kalpanaswaram: [], sangathi: [] };
        ELEMENTS.forEach(function (name) { setElementPresent(name, false); });
        renderElements();
    }

    function populateForm(ann, song) {
        resetForm();
        setRadio("song_tag", (song && song.tag) || "PANN");
        if (!ann) {
            renderElements();     // start with empty range lists
            return;
        }
        setVal("song_name", ann.song_name);
        setVal("composer", ann.composer);
        setVal("singer", ann.singer);
        setSelectByText("ragam", ann.ragam);
        setSelectByText("thalam", ann.thalam);
        setSelectByText("pann", ann.pann);
        setSelectByText("mozhi", ann.mozhi);
        setSelectByText("song_type", ann.song_type);
        setVal("melam_number", ann.melam_number);
        setVal("kalam", ann.kalam || "");
        setVal("notes", ann.notes);

        // instruments
        const known = {};
        document.querySelectorAll('input[name="instrument"]').forEach(function (cb) { known[cb.value] = cb; });
        const others = [];
        (ann.instruments || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (piece) {
            if (known[piece]) known[piece].checked = true;
            else others.push(piece);
        });
        if (others.length) {
            const cb = document.getElementById("instrument-other-cb");
            const oi = document.getElementById("instruments-other");
            if (cb) cb.checked = true;
            if (oi) { oi.style.display = "block"; oi.value = others.join(", "); }
        }

        // elements — rebuild multiple ranges from ann.elements[]
        elementRanges = { alapana: [], niraval: [], kalpanaswaram: [], sangathi: [] };
        (ann.elements || []).forEach(function (e) {
            if (!elementRanges[e.element_type]) return;
            elementRanges[e.element_type].push({ start: e.start_time || "", end: e.end_time || "", subtype: e.subtype || "" });
        });
        // Legacy fallback: seed a single range from old single columns if no element rows.
        if (!(ann.elements && ann.elements.length)) {
            ELEMENTS.forEach(function (name) {
                const s = ann[name + "_start"], en = ann[name + "_end"];
                if (s || en) elementRanges[name].push({ start: s || "", end: en || "", subtype: name === "alapana" ? (ann.alapana_type || "") : "" });
            });
        }
        ELEMENTS.forEach(function (name) {
            setElementPresent(name, elementRanges[name].length > 0 || !!ann[name + "_present"]);
        });
        renderElements();
    }

    function collectElements() {
        const out = [];
        ELEMENTS.forEach(function (name) {
            if (!isElementPresent(name)) return;
            elementRanges[name].forEach(function (r) {
                if (!r.start && !r.end) return;
                out.push({ element_type: name, subtype: r.subtype || "", start_time: r.start || "", end_time: r.end || "" });
            });
        });
        return out;
    }

    function serializeForm() {
        const insts = [];
        document.querySelectorAll('input[name="instrument"]:checked').forEach(function (cb) {
            if (cb.value === "Other") {
                const o = document.getElementById("instruments-other");
                insts.push((o && o.value.trim()) ? o.value.trim() : "மற்றவை");
            } else insts.push(cb.value);
        });
        return {
            song_id: currentSongId,
            song_name: val("song_name"),
            composer: val("composer"),
            singer: val("singer"),
            ragam: selText("ragam"),
            thalam: selText("thalam"),
            pann: selText("pann"),
            mozhi: selText("mozhi"),
            song_type: selText("song_type"),
            instruments: insts.join(", "),
            melam_number: val("melam_number"),
            kalam: val("kalam"),
            alapana_present: isElementPresent("alapana") ? 1 : 0,
            niraval_present: isElementPresent("niraval") ? 1 : 0,
            kalpanaswaram_present: isElementPresent("kalpanaswaram") ? 1 : 0,
            sangathi_present: isElementPresent("sangathi") ? 1 : 0,
            elements: collectElements(),
            notes: val("notes"),
            time_spent_sec: elapsedSeconds(),
        };
    }

    async function saveAnnotation() {
        if (!currentSongId) { toast("முதலில் ஒரு பாடலைத் தேர்வு செய்யவும்", "error"); return; }
        const p = serializeForm();
        if (!p.song_name) { toast("பாடல் பெயரை உள்ளிடவும்", "error"); focusId("song_name"); return; }
        if (!p.ragam) { toast("ராகம் தேர்வு செய்யவும்", "error"); return; }
        if (!p.thalam) { toast("தாளம் தேர்வு செய்யவும்", "error"); return; }
        try {
            const res = await API.post("/api/save_annotation", p);
            if (res.status === "success") {
                toast("சேமிக்கப்பட்டது ✓", "success");
                Queue.set(res.queue);
                const nxt = Queue.nextPending(currentSongId);
                if (nxt) { loadSong(nxt); }
                else { Queue.setActive(currentSongId); toast("அனைத்து பாடல்களும் முடிந்தன! 🎉", "success", 3500); }
            } else {
                toast(res.message || "சேமிப்பு தோல்வி", "error");
            }
        } catch (e) { console.error(e); toast("சேமிப்பு பிழை", "error"); }
    }

    async function skipSong() {
        if (!currentSongId) return;
        try {
            const res = await API.post("/api/skip/" + encodeURIComponent(currentSongId));
            if (res.status === "success") {
                Queue.set(res.queue);
                const nxt = Queue.nextPending(currentSongId);
                if (nxt) loadSong(nxt);
            }
        } catch (e) { console.error(e); }
    }

    function focusId(id) { const el = document.getElementById(id); if (el) el.focus(); }

    // ------------------------------------------------------------------
    // Selects: init select2 + "Other" toggles
    // ------------------------------------------------------------------
    function initSelects() {
        // Init select2 FIRST, then bind the "Other" toggle. select2 notifies
        // changes via jQuery .trigger("change"), which does NOT reach a native
        // addEventListener("change") on a <select>, so we must bind via jQuery.
        const hasJQ = !!window.jQuery;
        if (hasJQ) {
            window.jQuery(SELECTS.map(function (i) { return "#" + i; }).join(", ")).select2({ width: "100%" });
        }
        SELECTS.forEach(function (id) {
            const sel = document.getElementById(id);
            const other = document.getElementById(id + "-other");
            if (!sel || !other) return;
            const toggle = function () {
                if (sel.value === "Other") { other.style.display = "block"; }
                else { other.style.display = "none"; other.value = ""; }
            };
            if (hasJQ) window.jQuery(sel).on("change", toggle);
            else sel.addEventListener("change", toggle);
        });
        const cb = document.getElementById("instrument-other-cb");
        const oi = document.getElementById("instruments-other");
        if (cb && oi) {
            cb.addEventListener("change", function () {
                if (cb.checked) oi.style.display = "block";
                else { oi.style.display = "none"; oi.value = ""; }
            });
        }
    }

    // ------------------------------------------------------------------
    // Toggle + mark button wiring
    // ------------------------------------------------------------------
    function wireForm() {
        document.querySelectorAll(".element-toggle").forEach(function (cb) {
            cb.addEventListener("change", function () {
                const name = cb.dataset.element;
                setElementPresent(name, cb.checked);
                if (cb.checked && !elementRanges[name].length) addRange(name);
                else renderElement(name);
            });
        });
        document.querySelectorAll(".add-range-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const name = btn.dataset.element;
                setElementPresent(name, true);
                addRange(name);
            });
        });
        // Rows are dynamic — delegate mark/delete/type events per element list.
        ELEMENTS.forEach(function (name) {
            const host = rangeList(name);
            if (!host) return;
            host.addEventListener("click", function (e) {
                const mb = e.target.closest(".mark-btn");
                if (mb) {
                    if (!ws || !currentUrl) return;
                    const t = ws.getCurrentTime(); if (isNaN(t)) return;
                    elementRanges[name][+mb.dataset.idx][mb.dataset.field] = fmtMark(t);
                    renderElement(name);
                    return;
                }
                const del = e.target.closest(".del-range");
                if (del) { deleteRange(name, +del.dataset.idx); }
            });
            host.addEventListener("change", function (e) {
                const sel = e.target.closest(".range-type");
                if (sel) { elementRanges[name][+sel.dataset.idx].subtype = sel.value; syncMainRegions(); }
            });
        });
        // Per-song PANN/CARN retag.
        document.querySelectorAll('input[name="song_tag"]').forEach(function (r) {
            r.addEventListener("change", function () { if (r.checked) retag(r.value); });
        });
        document.getElementById("save-btn").addEventListener("click", saveAnnotation);
        document.getElementById("skip-btn").addEventListener("click", skipSong);
    }

    async function retag(tag) {
        if (!currentSongId || !currentSong) return;
        if (currentSong.tag === tag) return;
        try {
            const res = await API.post("/api/retag/" + encodeURIComponent(currentSongId), { tag: tag });
            if (res.status === "success") {
                currentSongId = res.song_id;
                currentSong.song_id = res.song_id;
                currentSong.tag = tag;
                document.getElementById("song-badge").textContent = res.song_id;
                document.getElementById("form-song-id").textContent = res.song_id;
                Queue.set(res.queue);
                Queue.setActive(res.song_id);
                RegionTool.motif.updateSongId(res.song_id);
                RegionTool.emotion.updateSongId(res.song_id);
                toast("வகை: " + tag, "success");
            } else { toast(res.message || "தோல்வி", "error"); }
        } catch (e) { console.error(e); toast("பிழை", "error"); }
    }

    // ------------------------------------------------------------------
    // Expanders (motif / emotion)
    // ------------------------------------------------------------------
    function wireExpanders() {
        document.querySelectorAll(".expander-head").forEach(function (head) {
            head.addEventListener("click", function () {
                const exp = document.getElementById(head.dataset.expander);
                const opening = !exp.classList.contains("open");
                exp.classList.toggle("open");
                if (opening) {
                    if (head.dataset.expander === "motif-expander") RegionTool.motif.ensure();
                    else RegionTool.emotion.ensure();
                }
            });
        });
    }

    // ------------------------------------------------------------------
    // Folder scan
    // ------------------------------------------------------------------
    let pendingFiles = [];
    let pendingFolder = "";
    let codeEdited = false;

    const AUDIO_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i;

    function suggestArtistCode(name) {
        name = (name || "").trim();
        if (!name) return "";
        if (/^(mixed|mix|various)$/i.test(name)) return "MIX";
        const words = name.split(/[\s.\-_]+/).filter(function (w) { return /[A-Za-z]/.test(w); });
        if (words.length >= 2) return words.slice(0, 3).map(function (w) { return w[0]; }).join("").toUpperCase();
        if (words.length === 1) {
            const letters = words[0].replace(/[^A-Za-z]/g, "").toUpperCase();
            return letters.slice(0, 2);
        }
        return "";
    }

    function openScanModal(files, folderName) {
        pendingFiles = files;
        pendingFolder = folderName || "";
        codeEdited = false;
        const artist = document.getElementById("scan-artist");
        const code = document.getElementById("scan-artist-code");
        const sub = document.getElementById("scan-modal-sub");
        artist.value = folderName && !/^single$/i.test(folderName) ? folderName : "";
        code.value = suggestArtistCode(artist.value);
        document.getElementById("scan-status").textContent = "";
        sub.textContent = files.length + " ஒலிக் கோப்புகள் — பாடகர் விவரங்களை உள்ளிடவும்.";
        document.getElementById("scan-modal").classList.add("open");
        artist.focus();
    }
    function closeScanModal() {
        document.getElementById("scan-modal").classList.remove("open");
        pendingFiles = [];
    }

    function getDuration(file) {
        return new Promise(function (resolve) {
            try {
                const a = document.createElement("audio");
                a.preload = "metadata";
                const url = URL.createObjectURL(file);
                let done = false;
                const finish = function (v) { if (done) return; done = true; URL.revokeObjectURL(url); resolve(v); };
                a.onloadedmetadata = function () { finish(isFinite(a.duration) ? a.duration : null); };
                a.onerror = function () { finish(null); };
                a.src = url;
                setTimeout(function () { finish(null); }, 8000);
            } catch (e) { resolve(null); }
        });
    }

    async function runScan() {
        const artist = document.getElementById("scan-artist").value.trim();
        const code = document.getElementById("scan-artist-code").value.trim().toUpperCase();
        const tagEl = document.querySelector('input[name="scan-tag"]:checked');
        const tag = tagEl ? tagEl.value : "PANN";
        const statusEl = document.getElementById("scan-status");
        if (!artist) { statusEl.textContent = "பாடகர் பெயரை உள்ளிடவும்."; return; }
        if (!pendingFiles.length) { statusEl.textContent = "கோப்புகள் இல்லை."; return; }

        const confirmBtn = document.getElementById("scan-confirm");
        confirmBtn.disabled = true;
        const uploaded = [];
        for (let i = 0; i < pendingFiles.length; i++) {
            const f = pendingFiles[i];
            statusEl.textContent = "பதிவேற்றம் " + (i + 1) + "/" + pendingFiles.length + ": " + f.name;
            try {
                const dur = await getDuration(f);
                const up = await API.upload("/upload", f);
                if (up.status === "success") {
                    uploaded.push({ stored: up.filename, original: f.name, duration: dur, path: f.webkitRelativePath || f.name });
                }
            } catch (e) { console.error("upload failed", f.name, e); }
        }
        statusEl.textContent = "வரிசைப்படுத்துகிறது...";
        try {
            const res = await API.post("/api/scan_folder", {
                folder_name: pendingFolder, artist_name: artist, artist_code: code, tag: tag, files: uploaded,
            });
            confirmBtn.disabled = false;
            if (res.status === "success") {
                Queue.set(res.queue);
                closeScanModal();
                toast(uploaded.length + " பாடல்கள் சேர்க்கப்பட்டன", "success");
                if (!currentSongId) {
                    const first = Queue.firstPending() || (res.queue[0] && res.queue[0].song_id);
                    if (first) loadSong(first);
                }
            } else {
                statusEl.textContent = res.message || "தோல்வி";
            }
        } catch (e) { confirmBtn.disabled = false; statusEl.textContent = "பிழை ஏற்பட்டது."; console.error(e); }
    }

    function wireScan() {
        const folderInput = document.getElementById("folder-input");
        const singleInput = document.getElementById("single-input");
        document.getElementById("load-folder-btn").addEventListener("click", function () { folderInput.click(); });
        document.getElementById("add-folder-btn").addEventListener("click", function () { folderInput.click(); });
        document.getElementById("add-file-btn").addEventListener("click", function () { singleInput.click(); });

        folderInput.addEventListener("change", function (e) {
            const all = Array.from(e.target.files || []);
            const audio = all.filter(function (f) { return AUDIO_RE.test(f.name); });
            if (!audio.length) { toast("ஒலிக் கோப்புகள் எதுவும் இல்லை", "error"); folderInput.value = ""; return; }
            let folderName = "";
            if (audio[0].webkitRelativePath) folderName = audio[0].webkitRelativePath.split("/")[0];
            openScanModal(audio, folderName);
            folderInput.value = "";
        });
        singleInput.addEventListener("change", function (e) {
            const f = (e.target.files || [])[0];
            if (!f) return;
            if (!AUDIO_RE.test(f.name)) { toast("ஒலிக் கோப்பு அல்ல", "error"); singleInput.value = ""; return; }
            openScanModal([f], "single");
            singleInput.value = "";
        });

        const artist = document.getElementById("scan-artist");
        const code = document.getElementById("scan-artist-code");
        artist.addEventListener("input", function () {
            if (!codeEdited) code.value = suggestArtistCode(artist.value);
        });
        code.addEventListener("input", function () { codeEdited = true; });
        document.getElementById("scan-confirm").addEventListener("click", runScan);
        document.getElementById("scan-cancel").addEventListener("click", closeScanModal);
        document.getElementById("scan-modal").addEventListener("click", function (e) {
            if (e.target.id === "scan-modal") closeScanModal();
        });
    }

    // ------------------------------------------------------------------
    // Tamil transliteration (Google Input Tools — optional online feature)
    // ------------------------------------------------------------------
    function wireTransliteration() {
        const toggle = document.getElementById("tamil-toggle");
        function announce() {
            toast(transliterationEnabled ? "தமிழ் தட்டச்சு: இயக்கப்பட்டது ✓" : "தமிழ் தட்டச்சு: நிறுத்தப்பட்டது", "info", 1600);
        }
        if (toggle) {
            transliterationEnabled = toggle.checked;
            toggle.addEventListener("change", function (e) { transliterationEnabled = e.target.checked; announce(); });
        }
        document.addEventListener("keydown", function (e) {
            if (e.ctrlKey && e.key.toLowerCase() === "g") {
                e.preventDefault();
                if (toggle) { toggle.checked = !toggle.checked; transliterationEnabled = toggle.checked; announce(); }
            }
        });
        document.addEventListener("keydown", async function (e) {
            if (!transliterationEnabled) return;
            if (e.key !== " " && e.key !== "Enter") return;
            const el = e.target;
            const isText = (el.tagName === "INPUT" && (el.type === "text" || el.type === "search")) ||
                el.tagName === "TEXTAREA" || el.classList.contains("select2-search__field");
            if (!isText) return;
            if (el.classList.contains("mark-time") || el.classList.contains("time-input")) return;
            const start = el.selectionStart, end = el.selectionEnd;
            if (start === null || start !== end) return;
            const before = el.value.substring(0, start);
            const m = before.match(/([a-zA-Z]+)$/);
            if (!m) return;
            e.preventDefault();
            const wordStart = m.index, word = m[1];
            const isSelect2 = el.classList.contains("select2-search__field");
            const appendChar = isSelect2 ? "" : (e.key === " " ? " " : "\n");
            const tamil = await transliterateWord(word);
            const cur = el.value;
            const emit = function () {
                if (isSelect2 && window.jQuery) window.jQuery(el).trigger("input");
                else el.dispatchEvent(new Event("input", { bubbles: true }));
            };
            // Only rewrite if the captured word is still intact at the same spot
            // and the caret hasn't moved during the await (guards against the
            // user typing more while the network request was in flight).
            if (el.selectionStart === start && el.selectionEnd === start &&
                cur.slice(wordStart, start) === word) {
                const newBefore = cur.slice(0, wordStart) + tamil + appendChar;
                el.value = newBefore + cur.slice(start);
                el.selectionStart = el.selectionEnd = newBefore.length;
                emit();
            } else if (appendChar) {
                // Value changed under us — at least don't swallow the separator.
                const p = el.selectionStart;
                el.value = cur.slice(0, p) + appendChar + cur.slice(el.selectionEnd);
                el.selectionStart = el.selectionEnd = p + appendChar.length;
                emit();
            }
        });
    }
    async function transliterateWord(word) {
        if (!word.trim()) return word;
        try {
            const url = "https://inputtools.google.com/request?text=" + encodeURIComponent(word) + "&itc=ta-t-i0-und&num=1";
            const resp = await fetch(url);
            const data = await resp.json();
            if (data[0] === "SUCCESS" && data[1] && data[1][0] && data[1][0][1] && data[1][0][1].length) {
                return data[1][0][1][0];
            }
        } catch (e) { console.error("transliteration:", e); }
        return word;
    }

    // ------------------------------------------------------------------
    // Keyboard shortcuts
    // ------------------------------------------------------------------
    function wireKeyboard() {
        document.addEventListener("keydown", function (e) {
            // Ctrl+S — always save
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault(); saveAnnotation(); return;
            }
            if (isEditable(document.activeElement)) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            switch (e.key) {
                case " ": e.preventDefault(); if (ws && currentUrl) ws.playPause(); break;
                case "ArrowLeft": e.preventDefault(); seekBy(-5); break;
                case "ArrowRight": e.preventDefault(); seekBy(5); break;
                case "[": e.preventDefault(); seekBy(-1); break;
                case "]": e.preventDefault(); seekBy(1); break;
                case "a": case "A": e.preventDefault(); markElementNow("alapana"); break;
                case "n": case "N": e.preventDefault(); markElementNow("niraval"); break;
                case "k": case "K": e.preventDefault(); markElementNow("kalpanaswaram"); break;
                case "g": case "G": e.preventDefault(); markElementNow("sangathi"); break;
            }
        });
    }

    // ==================================================================
    // Region tool (motif / emotion) — WaveSurfer + Regions, DB-backed
    // ==================================================================
    // value = stored text (no emoji, "UI only"); e = emoji shown in the UI.
    const EMOTIONS = [
        { v: "நகை – Laughter / Joy", e: "😄" },
        { v: "அழுகை – Crying / Sorrow", e: "😢" },
        { v: "இளிவரல் – Shame / Humiliation", e: "😳" },
        { v: "மருட்கை – Astonishment / Wonder", e: "😲" },
        { v: "அச்சம் – Fear", e: "😨" },
        { v: "பெருமிதம் – Pride / Delight", e: "😌" },
        { v: "வெகுளி – Anger", e: "😠" },
        { v: "உவகை – Pleasure / Happiness", e: "😊" },
    ];
    function emotionEmoji(v) { const f = EMOTIONS.find(function (x) { return x.v === v; }); return f ? f.e : "🎭"; }

    function makeRegionTool(kind) {
        // kind: "motif" | "emotion"
        let wsi = null, regions = null, initialized = false;
        let pendingUrl = null, songId = null;
        let loadToken = 0;          // bumped each doLoad to invalidate stale async work
        let pendingReady = null;    // the one 'ready' handler waiting to add existing tags
        let activeStop = null;      // the one region-preview timeupdate stop handler
        const meta = {};   // regionId -> { dbId, content?, e1?,e2?,e3? }

        function ensure() {
            if (initialized) return;
            initialized = true;
            wsi = WaveSurfer.create({
                container: "#" + kind + "-waveform",
                waveColor: kind === "motif" ? "#c4b5fd" : "#fca5a5",
                progressColor: kind === "motif" ? "#7c3aed" : "#dc2626",
                cursorColor: "#333",
                height: 110, barWidth: 2, barGap: 1, normalize: true,
            });
            wsi.registerPlugin(WaveSurfer.Timeline.create());
            regions = wsi.registerPlugin(WaveSurfer.Regions.create());
            function setMiniTotal(duration) {
                const d = (duration && isFinite(duration)) ? duration : wsi.getDuration();
                document.getElementById(kind + "-total-time").textContent = fmtWave(d);
            }
            wsi.on("decode", function (duration) { setMiniTotal(duration); });
            wsi.on("ready", function (duration) { setMiniTotal(duration); });
            wsi.on("timeupdate", function (t) {
                document.getElementById(kind + "-current-time").textContent = fmtWave(t);
            });
            const playBtn = document.getElementById(kind + "-play-pause-btn");
            playBtn.addEventListener("click", function () { wsi.playPause(); });
            wsi.on("play", function () { playBtn.innerHTML = '<i class="fa-solid fa-pause"></i>'; });
            wsi.on("pause", function () { playBtn.innerHTML = '<i class="fa-solid fa-play"></i>'; });

            let zoom = 40;
            document.getElementById(kind + "-zoom-in").addEventListener("click", function () { zoom *= 1.5; try { wsi.zoom(zoom); } catch (e) {} });
            document.getElementById(kind + "-zoom-out").addEventListener("click", function () { zoom = Math.max(10, zoom / 1.5); try { wsi.zoom(zoom); } catch (e) {} });

            document.getElementById(kind + "-add-region-btn").addEventListener("click", function () {
                const dur = wsi.getDuration() || 10;
                const cur = wsi.getCurrentTime() || 0;
                regions.addRegion({
                    start: cur, end: Math.min(cur + 5, dur),
                    color: "rgba(99,102,241,0.22)", drag: true, resize: true,
                    id: "r_" + Math.random().toString(36).slice(2, 9),
                });
            });

            // Set start / end / tag region
            const tagStart = document.getElementById(kind + "-tag-start");
            const tagEnd = document.getElementById(kind + "-tag-end");
            document.getElementById(kind + "-set-start-btn").addEventListener("click", function () {
                if (!isNaN(wsi.getCurrentTime())) tagStart.value = fmtWave(wsi.getCurrentTime());
            });
            document.getElementById(kind + "-set-end-btn").addEventListener("click", function () {
                if (!isNaN(wsi.getCurrentTime())) tagEnd.value = fmtWave(wsi.getCurrentTime());
            });
            document.getElementById(kind + "-tag-region-btn").addEventListener("click", function () {
                const s = parseTime(tagStart.value), en = parseTime(tagEnd.value);
                const dur = wsi.getDuration() || 0;
                if (isNaN(s) || isNaN(en)) { toast("சரியான தொடக்கம்/முடிவு நேரம் தேவை", "error"); return; }
                if (s >= en) { toast("தொடக்கம் முடிவை விட முன்னதாக இருக்க வேண்டும்", "error"); return; }
                if (dur && en > dur) { toast("முடிவு நேரம் கால அளவை மீறுகிறது", "error"); return; }
                regions.addRegion({ start: s, end: en, color: "rgba(16,185,129,0.22)", drag: true, resize: true, id: "r_" + Math.random().toString(36).slice(2, 9) });
                tagStart.value = ""; tagEnd.value = "";
            });

            regions.on("region-created", function (r) {
                r.on("update-end", function () { applyContent(r); renderTable(); });
                r.on("click", function (e) {
                    if (e && e.stopPropagation) e.stopPropagation();
                    previewSegment(wsi, r.start, r.end, contentFor(r.id));
                });
                applyContent(r);
                renderTable();
            });
            regions.on("region-updated", renderTable);
            regions.on("region-removed", renderTable);

            if (pendingUrl) doLoad(pendingUrl);
        }

        // Region label shown pinned on the mini-waveform (numbered by order).
        function contentFor(rid) {
            const m = meta[rid] || {};
            const num = m.num ? ("#" + m.num + " ") : "";
            if (kind === "motif") return num + (m.content ? m.content : "மோட்டிஃப்");
            return num + (m.e1 ? (emotionEmoji(m.e1) + " " + m.e1.split(" – ")[0]) : "🎭");
        }
        function applyContent(r) { try { r.setContent(contentFor(r.id)); } catch (e) {} }

        function onSong(url, sid) {
            songId = sid;
            pendingUrl = url;
            if (initialized) doLoad(url);
        }

        function doLoad(url) {
            const token = ++loadToken;
            stopActivePreview();            // don't leak a preview/popup across a reload
            hidePreviewPopup();
            // Drop any pending "ready" handler from a previous, superseded load
            // so it can't add the previous song's regions onto this one.
            if (pendingReady) { try { wsi.un("ready", pendingReady); } catch (e) {} pendingReady = null; }
            for (const k in meta) delete meta[k];
            if (regions) regions.clearRegions();
            try { wsi.load(url); } catch (e) { console.error(e); }
            fetchExisting(token);
        }

        async function fetchExisting(token) {
            if (!songId) return;
            try {
                const res = await API.get("/api/" + kind + "/" + encodeURIComponent(songId));
                if (token !== loadToken) return;           // a newer load superseded us
                if (res.status !== "success") return;
                const addTags = function () {
                    if (token !== loadToken) return;       // stale by the time 'ready' fired
                    (res.tags || []).forEach(function (t) {
                        const s = parseTime(t.start_time), en = parseTime(t.end_time);
                        if (isNaN(s) || isNaN(en)) return;
                        const r = regions.addRegion({ start: s, end: en, color: "rgba(59,130,246,0.18)", drag: true, resize: true, id: "r_" + Math.random().toString(36).slice(2, 9) });
                        meta[r.id] = kind === "motif"
                            ? { dbId: t.id, content: t.motif_layers || "" }
                            : { dbId: t.id, e1: t.emotion_primary || "", e2: t.emotion_2nd || "", e3: t.emotion_3rd || "" };
                        applyContent(r);
                    });
                    renderTable();
                };
                if (wsi.getDuration()) {
                    addTags();
                } else {
                    pendingReady = function () {
                        wsi.un("ready", pendingReady);
                        pendingReady = null;
                        addTags();
                    };
                    wsi.on("ready", pendingReady);
                }
            } catch (e) { console.error(e); }
        }

        function emotionSelect(sel, current, cls, rid, placeholder) {
            let opts = '<option value="">' + placeholder + "</option>";
            EMOTIONS.forEach(function (o) {
                opts += '<option value="' + escapeAttr(o.v) + '"' + (current === o.v ? " selected" : "") + ">" + escapeHtml(o.e + " " + o.v) + "</option>";
            });
            return '<select class="input ' + cls + '" data-id="' + escapeAttr(rid) + '" style="min-width:130px;padding:0.35rem 0.5rem;">' + opts + "</select>";
        }

        function renderTable() {
            const body = document.getElementById(kind + "-regions-table-body");
            if (!body) return;
            const rs = regions.getRegions().slice().sort(function (a, b) { return a.start - b.start; });
            if (!rs.length) {
                body.innerHTML = '<tr class="empty-row"><td colspan="' + (kind === "motif" ? 6 : 8) + '">பகுதிகள் இல்லை.</td></tr>';
                return;
            }
            let html = "";
            rs.forEach(function (r, idx) {
                const m = meta[r.id] || {};
                m.num = idx + 1;                       // stable display numbering
                meta[r.id] = m;
                applyContent(r);                        // keep waveform label number in sync
                const numCell = '<td><span class="reg-num">#' + (idx + 1) + "</span></td>";
                const play = '<td><button class="link-btn play-region" data-id="' + escapeAttr(r.id) + '" style="color:var(--success);"><i class="fa-solid fa-play"></i></button></td>';
                const times = "<td>" + fmtWave(r.start) + "</td><td>" + fmtWave(r.end) + "</td>";
                let mid = "";
                if (kind === "motif") {
                    mid = '<td><input type="text" class="input motif-input" data-id="' + escapeAttr(r.id) + '" value="' + escapeAttr(m.content || "") + '" placeholder="மோட்டிஃப் விவரம்..." style="padding:0.35rem 0.5rem;"></td>';
                } else {
                    mid = "<td>" + emotionSelect(null, m.e1 || "", "emo1", r.id, "முதன்மை") + "</td>"
                        + "<td>" + emotionSelect(null, m.e2 || "", "emo2", r.id, "2-ஆம்") + "</td>"
                        + "<td>" + emotionSelect(null, m.e3 || "", "emo3", r.id, "3-ஆம்") + "</td>";
                }
                const saved = m.dbId ? "color:var(--text-muted);" : "color:var(--success);";
                const actions = "<td>"
                    + '<button class="link-btn save-region" data-id="' + escapeAttr(r.id) + '" style="' + saved + '" title="சேமி"><i class="fa-solid fa-floppy-disk"></i></button>'
                    + '<button class="link-btn del-region" data-id="' + escapeAttr(r.id) + '" style="color:var(--danger);" title="நீக்கு"><i class="fa-solid fa-xmark"></i></button>'
                    + "</td>";
                html += "<tr" + (m.dbId ? ' style="background:rgba(16,185,129,0.08);"' : "") + ">" + numCell + play + times + mid + actions + "</tr>";
            });
            body.innerHTML = html;
            wireTableEvents(body);
        }

        function wireTableEvents(body) {
            body.querySelectorAll(".play-region").forEach(function (b) {
                b.addEventListener("click", function () {
                    const r = regions.getRegions().find(function (x) { return x.id === b.dataset.id; });
                    if (!r) return;
                    previewSegment(wsi, r.start, r.end, contentFor(r.id));
                });
            });
            body.querySelectorAll(".del-region").forEach(function (b) {
                b.addEventListener("click", async function () {
                    const id = b.dataset.id;
                    const m = meta[id];
                    if (m && m.dbId) {
                        try { await API.post("/api/delete_" + kind + "/" + m.dbId); } catch (e) { console.error(e); }
                    }
                    delete meta[id];
                    const r = regions.getRegions().find(function (x) { return x.id === id; });
                    if (r) r.remove();
                });
            });
            body.querySelectorAll(".motif-input").forEach(function (inp) {
                inp.addEventListener("input", function () {
                    const id = inp.dataset.id;
                    meta[id] = meta[id] || {};
                    meta[id].content = inp.value;
                    const r = regions.getRegions().find(function (x) { return x.id === id; });
                    if (r) applyContent(r);
                });
            });
            ["emo1", "emo2", "emo3"].forEach(function (cls, i) {
                body.querySelectorAll("." + cls).forEach(function (sel) {
                    sel.addEventListener("change", function () {
                        const id = sel.dataset.id;
                        meta[id] = meta[id] || {};
                        meta[id]["e" + (i + 1)] = sel.value;
                        const r = regions.getRegions().find(function (x) { return x.id === id; });
                        if (r) applyContent(r);
                    });
                });
            });
            body.querySelectorAll(".save-region").forEach(function (b) {
                b.addEventListener("click", function () { saveRegion(b.dataset.id, b); });
            });
        }

        async function saveRegion(rid, btn) {
            const r = regions.getRegions().find(function (x) { return x.id === rid; });
            if (!r) return;
            const m = meta[rid] || {};
            let payload = { song_id: songId, start_time: fmtWave(r.start), end_time: fmtWave(r.end) };
            let url;
            if (kind === "motif") {
                url = "/api/save_motif";
                payload.motif_layers = m.content || "";
            } else {
                url = "/api/save_emotion";
                payload.emotion_primary = m.e1 || "";
                payload.emotion_2nd = m.e2 || "";
                payload.emotion_3rd = m.e3 || "";
            }
            try {
                const res = await API.post(url, payload);
                if (res.status === "success") {
                    meta[rid] = meta[rid] || {};
                    meta[rid].dbId = res.id;
                    toast((kind === "motif" ? "மோட்டிஃப்" : "மெய்ப்பாடு") + " சேமிக்கப்பட்டது", "success");
                    renderTable();
                } else { toast(res.message || "தோல்வி", "error"); }
            } catch (e) { console.error(e); toast("சேமிப்பு பிழை", "error"); }
        }

        return {
            ensure: ensure,
            onSong: onSong,
            updateSongId: function (id) { songId = id; },
        };
    }

    const RegionTool = { motif: null, emotion: null };

    // ------------------------------------------------------------------
    // Boot
    // ------------------------------------------------------------------
    document.addEventListener("DOMContentLoaded", async function () {
        initMainWave();
        wirePlayer();
        initSelects();
        wireForm();
        wireExpanders();
        wireScan();
        wireTransliteration();
        wireKeyboard();

        RegionTool.motif = makeRegionTool("motif");
        RegionTool.emotion = makeRegionTool("emotion");

        Queue.onSelect(function (id) { loadSong(id); });

        try {
            const res = await API.get("/api/queue");
            if (res.status === "success") {
                Queue.set(res.queue);
                const first = Queue.firstPending() || (res.queue[0] && res.queue[0].song_id);
                if (first) loadSong(first);
            }
        } catch (e) { console.error(e); }
    });
})();
