.pragma library

// Pure parsing and decisions for the sec-scan bar widget (no QML
// dependencies, so it can be unit tested with `node --test`).
// Everything read here comes from files on disk and is treated as untrusted:
// values are type-checked, strings are cut to a fixed length and lists capped.

/**
 * @typedef {{ id: string, status: string, count: number, headline: string }} Check
 * @typedef {{ verdict: string, key: string, timestampMs: number | null,
 *   critical: number, high: number, medium: number, newCount: number,
 *   resolved: number, suppressed: number, checks: Check[] }} Summary
 */

var MAX_CHECKS = 30
var MAX_TEXT = 300
var MAX_REPORT = 200000
var STALE_MS = 36 * 3600 * 1000
var ROOT_SCAN_EVERY_MS = 7 * 86400 * 1000
var STATUSES = ["PASS", "WARN", "FAIL", "ERROR", "SKIP"]

/**
 * A short single-line string, or "" for anything that is not a string.
 * @param {unknown} v
 * @param {number} max
 * @returns {string}
 */
function cleanText(v, max) {
  if (typeof v !== "string") return ""
  var s = v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()
  return s.length > max ? s.slice(0, max - 1) + "…" : s
}

/**
 * A non-negative integer from a finite number or a string of digits, else 0.
 * @param {unknown} v
 * @returns {number}
 */
function count(v) {
  if (/^\d+$/.test(String(v))) return Number(v)
  return typeof v === "number" && isFinite(v) ? Math.max(0, Math.floor(v)) : 0
}

/**
 * Report timestamp "YYYYMMDD-HHMMSS" (local time) to epoch ms, or null.
 * @param {unknown} s
 * @returns {number | null}
 */
function parseTimestamp(s) {
  var m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(s))
  if (!m) return null
  var p = m.slice(1).map(Number)
  return new Date(p[0], p[1] - 1, p[2], p[3], p[4], p[5]).getTime()
}

/**
 * The share key if it has the exact shape sec-scan writes ("sec-YYYYMMDD-HHMMSS"),
 * else "". Only a key that passes this is ever put into a shell command.
 * @param {unknown} key
 * @returns {string}
 */
function safeKey(key) {
  var k = String(key)
  return /^sec-\d{8}-\d{6}$/.test(k) ? k : ""
}

/**
 * The report header and checks (as written by the plugin's jq filter) to a
 * Summary, or null when the text is not a usable report.
 * @param {unknown} text
 * @returns {Summary | null}
 */
function parseSummary(text) {
  if (typeof text !== "string" || text.length > MAX_REPORT) return null
  var d = null
  try { d = JSON.parse(text) } catch (e) {}
  if (!d || STATUSES.indexOf(d.verdict) < 0) return null
  var sev = d.severity_counts || {}
  /** @type {Check[]} */
  var checks = []
  if (Array.isArray(d.checks)) d.checks.slice(0, MAX_CHECKS).forEach(function(/** @type {any} */ item) {
    var c = Object(item)
    var id = cleanText(c.id, 40)
    if (id === "") return
    var status = STATUSES.indexOf(c.status) >= 0 ? c.status : "ERROR"
    checks.push({ id: id, status: status, count: count(c.count), headline: cleanText(c.headline, MAX_TEXT) })
  })
  return {
    verdict: d.verdict,
    key: safeKey(d.key),
    timestampMs: parseTimestamp(d.timestamp),
    critical: count(sev.critical),
    high: count(sev.high),
    medium: count(sev.medium),
    newCount: count(d.new_since_last),
    resolved: count(d.resolved_since_last),
    suppressed: count(d.suppressed),
    checks: checks
  }
}

/**
 * One "#name" section of the poll output: the lines after its header, up to
 * the next header.
 * @param {unknown} out
 * @param {string} name
 * @returns {string}
 */
function section(out, name) {
  var lines = String(out).split("\n")
  var start = lines.indexOf("#" + name)
  if (start < 0) return ""
  var body = []
  for (var i = start + 1; i < lines.length && lines[i].charAt(0) !== "#"; i++) body.push(lines[i])
  return body.join("\n").trim()
}

/**
 * Epoch seconds from ~/.local/state/sec-scan/last-root-scan to ms, or null.
 * @param {unknown} s
 * @returns {number | null}
 */
function parseEpochSeconds(s) {
  var t = String(s)
  return /^\s*\d{9,11}\s*$/.test(t) ? Number(t) * 1000 : null
}

/**
 * Elapsed time as the largest whole unit: { unit, value }, never negative.
 * @param {number | null} fromMs
 * @param {number} nowMs
 * @returns {{ unit: string, value: number } | null}
 */
function age(fromMs, nowMs) {
  if (fromMs === null) return null
  var min = Math.max(0, Math.floor((nowMs - fromMs) / 60000))
  if (min < 60) return { unit: "minutes", value: min }
  if (min < 48 * 60) return { unit: "hours", value: Math.floor(min / 60) }
  return { unit: "days", value: Math.floor(min / 1440) }
}

/**
 * True when the report is older than a day and a half (a missed run), or
 * has no readable time.
 * @param {Summary} s
 * @param {number} nowMs
 * @returns {boolean}
 */
function isStale(s, nowMs) {
  return nowMs - Number(s.timestampMs) > STALE_MS
}

/**
 * True when the weekly sudo scan is due (never run, or 7+ days ago).
 * @param {number | null} lastMs
 * @param {number} nowMs
 * @returns {boolean}
 */
function rootScanDue(lastMs, nowMs) {
  return nowMs - Number(lastMs) >= ROOT_SCAN_EVERY_MS
}

/**
 * Number of checks that could not run (status ERROR): their part of the
 * scan gave no answer at all, which the verdict alone does not show.
 * @param {Summary | null} s
 * @returns {number}
 */
function errorCount(s) {
  if (!s) return 0
  return s.checks.filter(function(c) { return c.status === "ERROR" }).length
}

/**
 * The widget's state: "running", "missing", "fail", "error", "stale", "warn" or "pass".
 * @param {Summary | null} s
 * @param {number} nowMs
 * @param {boolean} running
 * @returns {string}
 */
function level(s, nowMs, running) {
  if (running) return "running"
  if (!s) return "missing"
  if (s.verdict === "FAIL") return "fail"
  if (errorCount(s) > 0) return "error"
  if (isStale(s, nowMs)) return "stale"
  if (s.verdict === "PASS") return "pass"
  return "warn"
}

/**
 * Whether the bar should draw the widget in the urgent color.
 * @param {string} lvl
 * @returns {boolean}
 */
function needsAttention(lvl) {
  return lvl === "fail" || lvl === "error" || lvl === "stale" || lvl === "missing"
}

/** @type {Record<string, string>} */
var ICONS = {
  running: "\u{F11A2}", // md-shield_sync
  missing: "\u{F099E}", // md-shield_off (also used for "stale")
  fail: "\u{F0ADC}",    // md-shield_remove
  error: "\u{F0ECC}",   // md-shield_alert
  warn: "\u{F0780}",    // md-shield_half_full
  pass: "\u{F0565}"     // md-shield_check
}

/**
 * The Nerd Font glyph for a level.
 * @param {string} lvl
 * @returns {string}
 */
function icon(lvl) {
  return ICONS[lvl] || ICONS.missing
}

/**
 * How a check's status is colored: "bad", "warn", "ok" or "muted".
 * @param {string} status
 * @returns {string}
 */
function statusTone(status) {
  if (status === "FAIL" || status === "ERROR") return "bad"
  if (status === "WARN") return "warn"
  if (status === "PASS") return "ok"
  return "muted"
}
