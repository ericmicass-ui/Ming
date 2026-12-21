// SpeakMate storage layer: the single place that reads and writes the learner's
// data (speakmate_v2 / speakmate_sessions / speakmate_theme).
// Loaded as a classic script after utils.js (global window.SpeakMateStorage).
//
// Two backends sit behind the same synchronous getItem/setItem/removeItem interface:
//  - server (normal): everything is loaded once from SQLite via GET /api/storage into
//    memory; reads are synchronous from that cache, writes update the cache at once and
//    are flushed to the server in the background (coalesced). Temporary failures (network
//    down, timeout, HTTP 5xx/408/425/429) are retried automatically; permanent ones
//    (HTTP 400/413/422 and other client errors) are NOT retried in a loop: the value stays in
//    memory, the key is marked "failed" and the user is told (see saveState/retryFailedWrites).
//  - local (fallback): window.localStorage, used when the server cannot be reached.
// On the first server start, existing localStorage data is copied into the database
// (localStorage itself is left untouched as a backup).
//
// The Vue app may also reach this module through its bundler (CJS interop),
// so the IIFE is a singleton: whichever realm registers first wins, and every
// other realm re-exports that same instance instead of creating a second one.
(function (root, module) {
  "use strict";
  if (root.SpeakMateStorage) {
    if (module && module.exports !== undefined) module.exports = root.SpeakMateStorage;
    return;
  }

  var STORAGE_KEY = "speakmate_v2";
  var SESSIONS_KEY = "speakmate_sessions";
  var THEME_KEY = "speakmate_theme";
  var UNREADABLE_KEY = "speakmate_sessions_unreadable";
  var MIGRATED_KEY = "speakmate_migrated";
  var SESSION_LIMIT = 100;
  var backend = null;

  function emptyStats() {
    return { sessions: 0, turns: 0, phrases: [], mistakes: [], today: { date: new Date().toLocaleDateString(), turns: 0 } };
  }

  function normalizePhrase(phrase, now) {
    now = now || Date.now();
    return typeof phrase === "string" ? { en: phrase, zh: "", topic: "", addedAt: now, due: now, step: 0 } : phrase;
  }

  function normalizeStats(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyStats();
    var now = Date.now();
    var out = Object.assign(emptyStats(), parsed);
    out.phrases = (Array.isArray(parsed.phrases) ? parsed.phrases : [])
      .map(function (x) { return normalizePhrase(x, now); })
      .filter(function (x) { return x && typeof x.en === "string" && x.en.trim(); });
    out.mistakes = Array.isArray(parsed.mistakes) ? parsed.mistakes : [];
    return out;
  }

  // Corrupt values must never crash a read: JSON.parse is guarded and yields null.
  function safeJson(text) {
    try { return JSON.parse(text || "null"); } catch (e) { return null; }
  }

  // ---- backend access (injected in tests, window.localStorage in browsers) ----
  function safeGet(key) { try { return backend.getItem(key); } catch (e) { return null; } }
  function safeSet(key, value) { try { backend.setItem(key, value); return true; } catch (e) { return false; } }

  var stats = null;
  var mode = "uninitialised";
  // One stored value may be at most 30 MiB of UTF-8 BYTES. This MUST equal MAX_VALUE_BYTES in db.py:
  // the server counts bytes (a Chinese character is 3 bytes), so counting characters here would let
  // values through that the database then refuses.
  var limits = { maxValueBytes: 30 * 1024 * 1024 };

  var textEncoder = null;
  try { if (typeof TextEncoder !== "undefined") textEncoder = new TextEncoder(); } catch (e) { textEncoder = null; }

  /** Exact UTF-8 size of a string. TextEncoder when available, otherwise an equivalent manual count
   *  (older desktop WebViews, jsdom). A lone surrogate counts 3 bytes, like TextEncoder's U+FFFD. */
  function utf8ByteLength(text) {
    text = String(text);
    if (textEncoder) {
      try { return textEncoder.encode(text).length; } catch (e) { /* fall back to the manual count */ }
    }
    var bytes = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xFC00) === 0xDC00) { bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }

  /** True when the value is over the per-value byte limit. Cheap bounds first: a UTF-16 unit is
   *  1..3 bytes in UTF-8, so only values in between need an exact count. */
  function exceedsValueLimit(text) {
    var max = limits.maxValueBytes;
    if (text.length > max) return true;
    if (text.length * 3 <= max) return false;
    return utf8ByteLength(text) > max;
  }

  /** HTTP statuses that retrying cannot fix: client errors (400 bad request, 413 too large, 422 ...).
   *  408 (timeout), 425 (too early) and 429 (rate limit) are temporary, as is everything 5xx. */
  function isPermanentStatus(status) {
    return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429;
  }

  // ---- server backend: memory cache + background flush ----
  function createRemoteBackend(items, options) {
    options = options || {};
    var fetchFn = options.fetch;
    var onError = options.onError || function () {};
    var retryMs = options.retryMs || 2000;
    var cache = Object.assign({}, items);
    var dirty = {};          // key -> true when cache[key] must be written (or deleted if absent); auto-retried
    var rejected = {};       // key -> HTTP status: the server permanently refused it; value stays in cache, NOT auto-retried
    var splitMode = false;   // after a refused multi-key batch, send one key per request to find the culprit
    var running = false, timer = null, notified = false, waiters = [];

    function count(obj) { return Object.keys(obj).length; }

    function schedule(delay) {
      if (timer !== null) return;
      timer = setTimeout(function () { timer = null; flush(); }, delay === undefined ? 0 : delay);
    }

    // Resolves whenSaved() callers once nothing is queued or in flight. The answer is true only if
    // nothing was permanently refused: a refused value is NOT saved, so reporting true would be a lie.
    function settle() {
      if (count(dirty) || running) return;
      var ok = count(rejected) === 0;
      var done = waiters; waiters = [];
      done.forEach(function (resolve) { resolve(ok); });
    }

    function notifyFailure(error) {
      // Temporary trouble is announced once per outage; a permanent refusal always is, because it is
      // caused by a fresh write or an explicit retry (rejected keys are never resent automatically).
      if (!error.permanent && notified) return;
      notified = true;
      onError(error);
    }

    async function flush() {
      if (running) return;
      var keys = Object.keys(dirty);
      if (!keys.length) { settle(); return; }
      if (splitMode) keys = keys.slice(0, 1);
      running = true;
      var body = { set: {}, remove: [] };
      keys.forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(cache, k)) body.set[k] = cache[k]; else body.remove.push(k);
        delete dirty[k];
      });
      var failed = null, status = 0;
      try {
        var res = await fetchFn("/api/storage/batch", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        });
        if (!res.ok) { status = res.status; failed = new Error("HTTP " + res.status); }
      } catch (e) { failed = e; }
      running = false;

      if (!failed) {
        if (count(dirty)) schedule(0);
        else {
          splitMode = false;
          if (notified && !count(rejected)) { notified = false; if (options.onRecovered) options.onRecovered(); }
          settle();
        }
        return;
      }

      failed.status = status || undefined;
      failed.permanent = isPermanentStatus(status);
      if (!failed.permanent) {
        // Temporary (network, timeout, 5xx...): keep the data in memory and try again; a newer write to the same key simply wins.
        keys.forEach(function (k) { dirty[k] = true; });
        notifyFailure(failed);
        schedule(retryMs);
        return;
      }
      if (keys.length > 1) {
        // The batch is atomic, so one bad key refuses all of them. Resend one by one: good keys still get
        // saved, and only the key the server really objects to ends up in `rejected`.
        keys.forEach(function (k) { dirty[k] = true; });
        splitMode = true;
        schedule(0);
        return;
      }
      // One key, permanent refusal: stop. Unless a newer write already superseded it, remember the failure
      // (data stays in memory, never silently dropped) and wait for the user instead of retrying every 2 s.
      var refused = keys.filter(function (k) { return !dirty[k]; });
      refused.forEach(function (k) { rejected[k] = status; });
      failed.keys = refused;
      if (refused.length) notifyFailure(failed);
      if (count(dirty)) schedule(0);
      else { splitMode = false; settle(); }
    }

    var backendApi = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null; },
      setItem: function (k, v) {
        v = String(v);
        // Synchronous refusal keeps the "write returned false -> roll back" contract of the old backend.
        if (exceedsValueLimit(v)) throw new Error("value too large");
        cache[k] = v; delete rejected[k]; dirty[k] = true; schedule(0);
      },
      removeItem: function (k) { delete cache[k]; delete rejected[k]; dirty[k] = true; schedule(0); },
      /** True while some write has not reached the database: in flight, queued, or permanently refused. */
      pending: function () { return running || count(dirty) > 0 || count(rejected) > 0; },
      /** True while the layer is still working on it by itself (in flight, queued or waiting for an automatic retry). */
      saving: function () { return running || count(dirty) > 0; },
      /** Keys the server permanently refused; their values are still held in memory. */
      failedKeys: function () { return Object.keys(rejected); },
      /** Resolves true once every write is saved, false if some value was permanently refused (see failedKeys). */
      whenSaved: function () {
        if (!backendApi.saving()) return Promise.resolve(count(rejected) === 0);
        return new Promise(function (resolve) { waiters.push(resolve); });
      },
      /** Queue every refused value again (after the cause was fixed); resolves like whenSaved(). */
      retryFailed: function () {
        Object.keys(rejected).forEach(function (k) { delete rejected[k]; dirty[k] = true; });
        if (count(dirty)) schedule(0);
        return backendApi.whenSaved();
      },
      flush: flush
    };
    return backendApi;
  }

  function init(backendStorage) {
    if (mode === "uninitialised") mode = "local";
    backend = backendStorage || (typeof window !== "undefined" ? window.localStorage : null);
    stats = normalizeStats(safeJson(safeGet(STORAGE_KEY)));
    return backend;
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    SESSIONS_KEY: SESSIONS_KEY,
    THEME_KEY: THEME_KEY,
    SESSION_LIMIT: SESSION_LIMIT,

    init: init,
    MIGRATED_KEY: MIGRATED_KEY,
    limits: limits,
    createRemoteBackend: createRemoteBackend,

    /** "server", "local" or "uninitialised". */
    mode: function () { return mode; },

    /** Resolves true once every queued background write has reached the database, false if a value was
     *  permanently refused (it is kept in memory but NOT saved). Never resolves while a temporary failure is being retried. */
    whenSaved: function () { return backend && backend.whenSaved ? backend.whenSaved() : Promise.resolve(true); },

    /** True while some write has not reached the database yet (in flight, queued, or permanently refused). */
    hasPendingWrites: function () { return !!(backend && backend.pending && backend.pending()); },

    /** { saving, failed }: saving = still being written/retried automatically; failed = keys the server refused for good. */
    saveState: function () {
      return {
        saving: !!(backend && backend.saving && backend.saving()),
        failed: backend && backend.failedKeys ? backend.failedKeys() : []
      };
    },

    /** Try the permanently refused values again (e.g. after the user fixed the cause). Resolves like whenSaved(). */
    retryFailedWrites: function () { return backend && backend.retryFailed ? backend.retryFailed() : Promise.resolve(true); },

    utf8ByteLength: utf8ByteLength,
    isPermanentStatus: isPermanentStatus,

    /** Why a synchronous write was refused, worded for the ACTIVE backend (never blame the browser when SQLite is in use). */
    saveFailureHint: function () {
      return mode === "server" ? "数据超过本地数据库允许的单项大小上限" : "浏览器存储空间不足";
    },

    /**
     * Choose the backend. Normally this loads the database into memory (and, once,
     * imports existing localStorage data); if the server cannot be reached it falls back
     * to localStorage so the app still works. Must finish before the controller starts.
     * Resolves to { mode, imported } where imported lists the keys copied from localStorage.
     */
    load: async function (options) {
      options = options || {};
      // Resolve the global fetch at call time (not once at startup) so later patching/instrumentation still applies.
      var fetchFn = options.fetch || function (url, init) { return globalThis.fetch(url, init); };
      var local = options.localStorage || (typeof window !== "undefined" ? window.localStorage : null);
      var localGet = function (k) { try { return local ? local.getItem(k) : null; } catch (e) { return null; } };
      var items;
      try {
        var res = await fetchFn("/api/storage", { cache: "no-store" });
        var data = res.ok ? await res.json() : null;
        if (!data || !data.items || typeof data.items !== "object" || Array.isArray(data.items)) throw new Error("bad response");
        items = data.items;
      } catch (e) {
        mode = "local"; init(local);
        return { mode: mode, imported: [] };
      }
      var imported = [];
      if (items[MIGRATED_KEY] === undefined) {
        var upload = {};
        [STORAGE_KEY, SESSIONS_KEY, THEME_KEY, UNREADABLE_KEY].forEach(function (k) {
          var v = localGet(k);
          // Never overwrite something the database already has.
          if (v !== null && items[k] === undefined) { upload[k] = v; imported.push(k); }
        });
        upload[MIGRATED_KEY] = new Date().toISOString();
        try {
          var up = await fetchFn("/api/storage/batch", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ set: upload })
          });
          if (!up.ok) throw new Error("HTTP " + up.status);
        } catch (e) {
          // The old data is still safe in localStorage; keep using it rather than risk a half import.
          mode = "local"; init(local);
          return { mode: mode, imported: [] };
        }
        Object.keys(upload).forEach(function (k) { items[k] = upload[k]; });
      }
      mode = "server";
      init(createRemoteBackend(items, { fetch: fetchFn, onError: options.onError, onRecovered: options.onRecovered, retryMs: options.retryMs }));
      return { mode: mode, imported: imported };
    },

    /** The live, normalized stats object (the legacy controller mutates it in place). */
    stats: function () { if (!backend) init(); return stats; },

    /** Re-read stats from the backend into the live object (used after backup import). */
    reloadStats: function () {
      stats = normalizeStats(safeJson(safeGet(STORAGE_KEY)));
      return stats;
    },

    /** Read and normalize stats from the backend (a fresh object, does not touch the live one). */
    readStats: function () {
      return normalizeStats(safeJson(safeGet(STORAGE_KEY)));
    },

    /** Persist stats; false means the browser storage is unavailable. */
    writeStats: function (value) {
      var source = value === undefined ? stats : value;
      return source ? safeSet(STORAGE_KEY, JSON.stringify(source)) : true;
    },

    /**
     * Read the stored history before it is rewritten. Unreadable data is copied
     * aside (once) so a corrupt value is never destroyed silently by the next save.
     */
    readSessionsForWrite: function () {
      var text = safeGet(SESSIONS_KEY);
      if (text === null || text === undefined) return [];
      try {
        var value = safeJson(text);
        if (Array.isArray(value)) return value;
      } catch (e) { /* fall through to backup */ }
      if (safeGet(UNREADABLE_KEY) === null) safeSet(UNREADABLE_KEY, text);
      return [];
    },

    /** Persist a session list; returns { saved, truncated, count }. */
    writeSessions: function (list) {
      var total = Array.isArray(list) ? list.length : 0;
      var capped = list.slice(0, SESSION_LIMIT);
      var saved = safeSet(SESSIONS_KEY, JSON.stringify(capped));
      return { saved: saved, truncated: saved && capped.length < total, count: capped.length };
    },

    /** Read all valid stored sessions (never throws on corrupt data). */
    readSavedSessions: function () {
      var value = safeJson(safeGet(SESSIONS_KEY));
      return Array.isArray(value) ? value : [];
    },

    /** Dedupe imported records against current ones (current wins on duplicate id), fresh first. */
    mergeImportedSessions: function (imported, current, limit) {
      limit = limit || SESSION_LIMIT;
      var ids = new Set(current.map(function (x) { return x && x.id; }));
      var fresh = (Array.isArray(imported) ? imported : []).filter(function (x) { return !ids.has(x && x.id); });
      return fresh.concat(current).sort(function (a, b) { return (b.updatedAt || b.id || 0) - (a.updatedAt || a.id || 0); }).slice(0, limit);
    },

    /** Keep only session records with usable history, capped to the newest 300 messages. */
    cleanImportedSessions: function (parsed, now) {
      now = now || Date.now();
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(function (x) { return x && typeof x === "object" && !Array.isArray(x) && Array.isArray(x.history); })
        .map(function (x, i) {
          var copy = Object.assign({}, x);
          copy.id = x.id || now + i;
          copy.history = x.history.filter(function (h) {
            return h && (h.role === "assistant" || h.role === "user") && typeof h.content === "string" && h.content.trim();
          }).slice(-300);
          return copy;
        })
        .filter(function (x) { return x.history.length; });
    },

    /** Keep only well-shaped phrases and mistakes from an imported stats object. */
    cleanImportedStats: function (raw) {
      var source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
      return Object.assign({}, source, {
        phrases: (Array.isArray(source.phrases) ? source.phrases : []).filter(function (x) {
          return typeof x === "string" || (x && typeof x === "object" && typeof x.en === "string");
        }),
        mistakes: (Array.isArray(source.mistakes) ? source.mistakes : []).filter(function (x) { return x && typeof x === "object"; })
      });
    },

    /** Raw (unparsed) storage access, needed for the backup-import rollback. */
    raw: safeGet,
    rawSet: safeSet,
    remove: function (key) { try { backend.removeItem(key); } catch (e) {} },

    getTheme: function () { var t = safeGet(THEME_KEY); return t === "dark" || t === "light" ? t : null; },
    setTheme: function (theme) { return safeSet(THEME_KEY, theme); }
  };

  api.__speakmateStorage = true;
  root.SpeakMateStorage = api;
  if (module && module.exports !== undefined) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, typeof module !== "undefined" ? module : undefined);
