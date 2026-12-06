/* auth.js — shared API client, session handling, toast and small utilities.
   Exposes: window.API, window.toast, window.escapeHtml, window.escapeAttr */
(function () {
    "use strict";

    function handleUnauthorized(resp) {
        // API routes return JSON 401; other routes may redirect to /login.
        if (resp.status === 401) {
            window.location.href = "/login";
            throw new Error("unauthorized");
        }
        if (resp.redirected && resp.url && resp.url.indexOf("/login") !== -1) {
            window.location.href = "/login";
            throw new Error("unauthorized");
        }
        return resp;
    }

    async function get(url) {
        const r = await fetch(url, { headers: { "Accept": "application/json" } });
        handleUnauthorized(r);
        return r.json();
    }

    async function post(url, body) {
        const r = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify(body || {}),
        });
        handleUnauthorized(r);
        return r.json();
    }

    async function upload(url, file) {
        const fd = new FormData();
        fd.append("file", file);
        const r = await fetch(url, {
            method: "POST",
            headers: { "Accept": "application/json" },
            body: fd,
        });
        handleUnauthorized(r);
        return r.json();
    }

    window.API = { get, post, upload };

    // ---- Toast -----------------------------------------------------------
    window.toast = function (msg, type, ms) {
        type = type || "info";
        ms = ms || 2600;
        const wrap = document.getElementById("toast-wrap");
        if (!wrap) { console.log("[toast]", msg); return; }
        const el = document.createElement("div");
        el.className = "toast " + type;
        const icon = type === "success" ? "fa-circle-check"
            : type === "error" ? "fa-circle-exclamation" : "fa-circle-info";
        el.innerHTML = '<i class="fa-solid ' + icon + '"></i>' + escapeHtml(msg);
        wrap.appendChild(el);
        setTimeout(function () {
            el.style.transition = "opacity .3s";
            el.style.opacity = "0";
            setTimeout(function () { el.remove(); }, 320);
        }, ms);
    };

    // ---- HTML escaping ---------------------------------------------------
    function escapeHtml(s) {
        if (s === null || s === undefined) return "";
        return String(s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    function escapeAttr(s) { return escapeHtml(s); }
    window.escapeHtml = escapeHtml;
    window.escapeAttr = escapeAttr;

    // ---- Export dropdown -------------------------------------------------
    document.addEventListener("DOMContentLoaded", function () {
        const toggle = document.getElementById("export-toggle");
        const menu = document.getElementById("export-menu");
        if (toggle && menu) {
            toggle.addEventListener("click", function (e) {
                e.stopPropagation();
                menu.classList.toggle("open");
            });
            document.addEventListener("click", function () { menu.classList.remove("open"); });
        }
    });
})();
