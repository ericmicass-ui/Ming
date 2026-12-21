(function (root) {
  "use strict";
  function csvCell(value) { return '"' + String(value ?? "").replace(/"/g, '""') + '"'; }
  function phrasesToCsv(items) {
    const rows = [["English", "Chinese", "Topic", "Added At"], ...items.map(x => typeof x === "string" ? [x, "", "", ""] : [x.en, x.zh, x.topic, x.addedAt ? new Date(x.addedAt).toISOString() : ""])];
    return "\ufeff" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
  }
  const REVIEW_DAYS = [1, 3, 7, 14, 30];
  function nextReview(step, remembered, now) {
    const s = remembered ? Math.min((Number(step) || 0) + 1, REVIEW_DAYS.length - 1) : 0;
    return { step: s, due: now + REVIEW_DAYS[s] * 86400000 };
  }
  const api = { phrasesToCsv, nextReview };
  root.SpeakMateUtils = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
