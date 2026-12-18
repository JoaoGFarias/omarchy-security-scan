const test = require("node:test")
const assert = require("node:assert")
const M = require("../testlib/load-model")

const NOW = new Date(2026, 11, 18, 14, 0, 0).getTime()
const HOUR = 3600000
const plain = (v) => JSON.parse(JSON.stringify(v))
const report = (over) => JSON.stringify(Object.assign({
  key: "sec-20261218-081356", timestamp: "20261218-081356", verdict: "WARN",
  severity_counts: { critical: 3, high: 2, medium: 5 },
  new_since_last: 49, resolved_since_last: 1, suppressed: 269,
  checks: [
    { id: "pkg_cve", status: "ERROR", count: "0", seconds: "0", headline: "arch-audit failed" },
    { id: "clamav", status: "PASS", count: "131", headline: "no malware found" }
  ]
}, over))
const checksOf = (checks) => M.parseSummary(report({ checks })).checks
const oneCheck = (c) => plain(checksOf([Object.assign({ id: "x", status: "PASS" }, c)])[0])

test("parseSummary reads the header and checks", () => {
  const s = M.parseSummary(report())
  assert.strictEqual(s.verdict, "WARN")
  assert.strictEqual(s.key, "sec-20261218-081356")
  assert.strictEqual(s.timestampMs, new Date(2026, 11, 18, 8, 13, 56).getTime())
  assert.deepStrictEqual([s.critical, s.high, s.medium, s.newCount, s.resolved, s.suppressed], [3, 2, 5, 49, 1, 269])
  assert.deepStrictEqual(plain(s.checks), [
    { id: "pkg_cve", status: "ERROR", count: 0, headline: "arch-audit failed" },
    { id: "clamav", status: "PASS", count: 131, headline: "no malware found" }
  ])
})

test("parseSummary accepts every verdict sec-scan writes", () => {
  for (const v of ["PASS", "WARN", "FAIL", "ERROR", "SKIP"]) assert.strictEqual(M.parseSummary(report({ verdict: v })).verdict, v)
})

test("parseSummary rejects text that is not a report", () => {
  for (const t of [undefined, 42, "", "{", "[]", "null", "42", "\"WARN\"", report({ verdict: "OK" }), report({ verdict: 1 })])
    assert.strictEqual(M.parseSummary(t), null, String(t))
})

test("parseSummary has a size limit of exactly 200000 characters", () => {
  const base = report()
  const at = base.slice(0, -1) + " ".repeat(200000 - base.length) + "}"
  assert.strictEqual(at.length, 200000)
  assert.notStrictEqual(M.parseSummary(at), null)
  assert.strictEqual(M.parseSummary(at + " "), null)
})

test("parseSummary turns bad header values into safe defaults", () => {
  const s = M.parseSummary(report({
    key: "sec-1; rm -rf ~", timestamp: "2026-12-18", severity_counts: null,
    new_since_last: -3, resolved_since_last: "7", suppressed: "x"
  }))
  assert.strictEqual(s.key, "")
  assert.strictEqual(s.timestampMs, null)
  assert.deepStrictEqual([s.critical, s.high, s.medium, s.newCount, s.resolved, s.suppressed], [0, 0, 0, 0, 7, 0])
})

test("checks: entries without a string id are skipped", () => {
  assert.deepStrictEqual(plain(checksOf([null, 7, "pkg", { id: "" }, { id: 5 }, { id: " \n" }, { id: "ok" }])).map((c) => c.id), ["ok"])
  assert.deepStrictEqual(plain(checksOf("no")), [])
  assert.deepStrictEqual(plain(checksOf({ id: "x" })), [])
})

test("checks: an unknown status counts as ERROR, known ones are kept", () => {
  for (const st of ["PASS", "WARN", "FAIL", "ERROR", "SKIP"]) assert.strictEqual(oneCheck({ status: st }).status, st)
  assert.strictEqual(oneCheck({ status: "BOGUS" }).status, "ERROR")
  assert.strictEqual(oneCheck({ status: 1 }).status, "ERROR")
})

test("checks: list capped at 30", () => {
  const many = Array.from({ length: 31 }, (_, i) => ({ id: "c" + i, status: "PASS" }))
  const got = checksOf(many)
  assert.strictEqual(got.length, 30)
  assert.strictEqual(got[29].id, "c29")
})

test("text is single-line, trimmed and cut to length", () => {
  assert.strictEqual(oneCheck({ id: " a\n\n\tb\u007f " }).id, "a b")
  assert.strictEqual(oneCheck({ headline: 3 }).headline, "")
  const exact = "y".repeat(300)
  assert.strictEqual(oneCheck({ headline: exact }).headline, exact)
  const long = oneCheck({ headline: "<img src=x>" + "y".repeat(300) }).headline
  assert.strictEqual(long.length, 300)
  assert.strictEqual(long, "<img src=x>" + "y".repeat(288) + "…")
  assert.strictEqual(oneCheck({ id: "i".repeat(41) }).id, "i".repeat(39) + "…")
})

test("counts accept digits and finite numbers only", () => {
  const c = (v) => oneCheck({ count: v }).count
  assert.deepStrictEqual(["12", 0, 2.9, 7].map(c), [12, 0, 2, 7])
  assert.deepStrictEqual([" 12", "12 ", "a12", "12a", "1.5", "", true, null, -2, -0.5, "-1"].map(c), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.strictEqual(M.parseSummary(report({ suppressed: 1e400 })).suppressed, 0)
})

test("safeKey only accepts the exact share-key shape", () => {
  assert.strictEqual(M.safeKey("sec-20261218-081356"), "sec-20261218-081356")
  for (const k of ["xsec-20261218-081356", "sec-20261218-081356x", "sec-2026121-081356", "sec-20261218-08135", "'sec-20261218-081356'", 5, null])
    assert.strictEqual(M.safeKey(k), "", String(k))
})

test("parseTimestamp needs the whole YYYYMMDD-HHMMSS shape", () => {
  assert.strictEqual(M.parseTimestamp("20260102-030405"), new Date(2026, 0, 2, 3, 4, 5).getTime())
  for (const t of [null, "x20261218-081356", "20261218-081356x", "20261218081356"])
    assert.strictEqual(M.parseTimestamp(t), null, String(t))
})

test("section returns one block of the poll output", () => {
  const out = "first\n#report\n{\"a\":1}\n#root\n 1796930104 \n#running\nyes\nmore\n"
  assert.strictEqual(M.section(out, "report"), "{\"a\":1}")
  assert.strictEqual(M.section(out, "root"), "1796930104")
  assert.strictEqual(M.section(out, "running"), "yes\nmore")
  assert.strictEqual(M.section(out, "missing"), "")
  assert.strictEqual(M.section(undefined, "root"), "")
  assert.strictEqual(M.section("#a\n1\n#b", "a"), "1")
})

test("parseEpochSeconds", () => {
  assert.strictEqual(M.parseEpochSeconds(" 1796930104\n"), 1796930104000)
  assert.strictEqual(M.parseEpochSeconds(1796930104), 1796930104000)
  for (const s of [null, "", "abc", "12", "x1796930104", "1796930104x", "-1796930104"])
    assert.strictEqual(M.parseEpochSeconds(s), null, String(s))
})

test("age picks the largest whole unit", () => {
  assert.strictEqual(M.age(null, NOW), null)
  const a = (ms) => plain(M.age(NOW - ms, NOW))
  assert.deepStrictEqual(a(-5000), { unit: "minutes", value: 0 })
  assert.deepStrictEqual(a(59.9 * 60000), { unit: "minutes", value: 59 })
  assert.deepStrictEqual(a(HOUR), { unit: "hours", value: 1 })
  assert.deepStrictEqual(a(47.99 * HOUR), { unit: "hours", value: 47 })
  assert.deepStrictEqual(a(48 * HOUR), { unit: "days", value: 2 })
  assert.deepStrictEqual(a(80 * HOUR), { unit: "days", value: 3 })
})

test("rootScanDue after seven days or when never run", () => {
  assert.strictEqual(M.rootScanDue(null, NOW), true)
  assert.strictEqual(M.rootScanDue(NOW - 7 * 24 * HOUR, NOW), true)
  assert.strictEqual(M.rootScanDue(NOW - 7 * 24 * HOUR + 1, NOW), false)
})

test("level orders running, missing, fail, error, stale, pass, warn", () => {
  const s = (over) => M.parseSummary(report(Object.assign({ timestamp: "20261218-120000", checks: [{ id: "a", status: "PASS" }] }, over)))
  const at = (h) => { const d = new Date(NOW - h * HOUR); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` }
  assert.strictEqual(M.level(s({}), NOW, true), "running")
  assert.strictEqual(M.level(null, NOW, false), "missing")
  assert.strictEqual(M.level(s({ verdict: "FAIL", checks: [{ id: "x", status: "ERROR" }] }), NOW, false), "fail")
  assert.strictEqual(M.level(s({ checks: [{ id: "x", status: "ERROR" }], timestamp: at(100) }), NOW, false), "error")
  assert.strictEqual(M.level(s({ verdict: "PASS", timestamp: at(36.01) }), NOW, false), "stale")
  assert.strictEqual(M.level(s({ verdict: "PASS", timestamp: at(36) }), NOW, false), "pass")
  assert.strictEqual(M.level(s({ verdict: "PASS", timestamp: "bad" }), NOW, false), "stale")
  assert.strictEqual(M.level(s({}), NOW, false), "warn")
  assert.strictEqual(M.level(s({ verdict: "SKIP" }), NOW, false), "warn")
})

test("errorCount counts only ERROR checks", () => {
  assert.strictEqual(M.errorCount(null), 0)
  assert.strictEqual(M.errorCount(M.parseSummary(report())), 1)
})

test("needsAttention", () => {
  assert.deepStrictEqual(["fail", "error", "stale", "missing", "warn", "pass", "running"].map(M.needsAttention),
    [true, true, true, true, false, false, false])
})

test("icon has a glyph per level and falls back to missing", () => {
  assert.deepStrictEqual(["running", "missing", "stale", "fail", "error", "warn", "pass", "nope"].map(M.icon),
    ["\u{F11A2}", "\u{F099E}", "\u{F099E}", "\u{F0ADC}", "\u{F0ECC}", "\u{F0780}", "\u{F0565}", "\u{F099E}"])
})

test("statusTone", () => {
  assert.deepStrictEqual(["FAIL", "ERROR", "WARN", "PASS", "SKIP"].map(M.statusTone), ["bad", "bad", "warn", "ok", "muted"])
})
