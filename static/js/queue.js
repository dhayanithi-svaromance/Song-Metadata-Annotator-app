/* queue.js — left-panel song queue: rendering, grouping, progress, navigation.
   Exposes window.Queue */
(function () {
    "use strict";

    let items = [];
    let activeId = null;
    let selectCb = null;

    function fmtDur(sec) {
        if (sec === null || sec === undefined || isNaN(sec)) return "";
        sec = Math.round(sec);
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return m + ":" + String(s).padStart(2, "0");
    }

    function statusIcon(status) {
        if (status === "annotated") return '<i class="fa-solid fa-circle-check q-icon annotated"></i>';
        if (status === "skipped") return '<i class="fa-solid fa-forward-step q-icon skipped"></i>';
        return '<i class="fa-regular fa-square q-icon pending"></i>';
    }

    function render() {
        const list = document.getElementById("queue-list");
        if (!list) return;
        if (!items.length) {
            list.innerHTML = '<div class="queue-empty">கோப்புறையைத் தேர்ந்தெடுத்து தொடங்கவும்.</div>';
            updateProgress();
            return;
        }
        let html = "";
        let lastGroup = null;
        items.forEach(function (it) {
            const group = (it.artist_name || "—") + (it.tag ? " · " + it.tag : "");
            if (group !== lastGroup) {
                html += '<div class="queue-group-header"><i class="fa-solid fa-compact-disc"></i> '
                    + window.escapeHtml(group) + "</div>";
                lastGroup = group;
            }
            const active = it.song_id === activeId;
            const icon = active
                ? '<i class="fa-solid fa-circle-play q-icon active"></i>'
                : statusIcon(it.status);
            html += '<div class="queue-item' + (active ? " active" : "") + '" data-id="'
                + window.escapeAttr(it.song_id) + '">'
                + icon
                + '<div class="q-body">'
                + '<div class="q-id">' + window.escapeHtml(it.song_id) + "</div>"
                + '<div class="q-name">' + window.escapeHtml(it.original_name || it.filename || "") + "</div>"
                + "</div>"
                + '<div class="q-dur">' + fmtDur(it.duration_sec) + "</div>"
                + "</div>";
        });
        list.innerHTML = html;
        list.querySelectorAll(".queue-item").forEach(function (el) {
            el.addEventListener("click", function () {
                if (selectCb) selectCb(el.dataset.id);
            });
        });
        updateProgress();
    }

    function updateProgress() {
        const total = items.length;
        const done = items.filter(function (x) { return x.status === "annotated"; }).length;
        const countEl = document.getElementById("progress-count");
        const fillEl = document.getElementById("progress-fill");
        if (countEl) countEl.textContent = done + " / " + total;
        if (fillEl) fillEl.style.width = (total ? (done / total * 100) : 0) + "%";
    }

    function nextPending(fromId) {
        const idx = items.findIndex(function (x) { return x.song_id === fromId; });
        for (let i = idx + 1; i < items.length; i++) {
            if (items[i].status === "pending") return items[i].song_id;
        }
        for (let i = 0; i < items.length; i++) {
            if (items[i].status === "pending") return items[i].song_id;
        }
        return null;
    }

    window.Queue = {
        set: function (newItems) { items = newItems || []; render(); },
        get: function () { return items; },
        getById: function (id) { return items.find(function (x) { return x.song_id === id; }); },
        setActive: function (id) { activeId = id; render(); },
        getActive: function () { return activeId; },
        nextPending: nextPending,
        firstPending: function () { return nextPending(null); },
        onSelect: function (fn) { selectCb = fn; },
        count: function () { return items.length; },
    };
})();
