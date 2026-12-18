---
name: sec-report-triage
description: Use when asked to read, review, triage or act on the latest security report in ~/security-reports/latest (sec-scan / sec-scan-daily output), when a "Security scan: FAIL" or "WARN" notification arrives, or when the user pastes a share key like sec-YYYYMMDD-HHMMSS.
---

# Security report triage (sec-scan)

Turn the newest `sec-scan` report into a short list of real actions, and act on them with the user. Most findings are scanner noise. The job is to prove which ones are noise, suppress them narrowly with a reason, and bring forward the few that matter.

**Core principle:** `report.json` is the index, not the evidence. Verify every non-info finding against the filesystem, the raw tool output or an earlier run before calling it real or noise.

## Where things are

| Path | Use |
|---|---|
| `~/security-reports/latest` | symlink to the newest run; `readlink -f` it and state the timestamp |
| `report.json` | start here: verdict, `checks[]`, `findings[]` (non-suppressed), `new_since_last`, `suppressed` count |
| `findings.tsv` | the same findings as the JSON, no header: `check<TAB>severity<TAB>key<TAB>message`. Use it for key diffs and replays |
| `summary.tsv`, `report.md` | duplicates of the JSON; skip them |
| `suppressed.tsv` | the only list of WHAT was suppressed: `check<TAB>severity<TAB>message` |
| `raw/<check>.err` / `.log` | the cause of any ERROR/WARN check (the JSON only says "see raw/…") |
| `raw/trivy.json` | line numbers, CVE descriptions and fixed versions for trivy findings |
| `~/.config/sec-scan/ignore.txt` | suppression rules: one ERE per line, matched against `"<check>\t<message>"`, **never the key** |
| `~/.local/bin/sec-scan` | the scanner; `grep -n 'finding ' ~/.local/bin/sec-scan` shows each check's message format |
| `~/.local/state/sec-scan/last-root-scan` | epoch of the last sudo run (lynis/rkhunter/full integrity) |
| `~/.config/sec-scan/triage-notes.md` | optional, this machine's own context (known vendored trees, worktree layouts, past decisions); read it if present |

## Commands

All of these were tested against real reports. Run them as written. Set the placeholders as shell variables first: `OLD` and `CHECK` (C3), `DIR` (C4), `FILE` (C7). Everything else runs as is.

```bash
cd ~/security-reports/latest
RE=$(grep -vE '^\s*(#|$)' ~/.config/sec-scan/ignore.txt | paste -sd'|' -)   # every block below needs this

# C1  age of the root scan
echo $(( ($(date +%s) - $(cat ~/.local/state/sec-scan/last-root-scan)) / 86400 )) days

# C2  pkg_cve re-run: what is fixable, and what the rules would leave (same message format as the scanner)
arch-audit -u                       # empty = nothing upgradable yet
arch-audit --json | jq -r '.[] | "pkg_cve\t\(.name) \(.packages|join(",")): \(.type); \(.issues|length) CVEs e.g. \(.issues[0:3]|join(", ")) (\(if (.fixed//"")=="" then "no fix yet" else "fixed in \(.fixed)" end))"' \
  | grep -vE "$RE"

# C3  real delta for one check against an older run OLD where CHECK actually ran (e.g. CHECK=trivy)
comm -13 <(awk -F'\t' -v c="^$CHECK" '$1 ~ c {print $3}' ../$OLD/findings.tsv | sort -u) \
         <(awk -F'\t' -v c="^$CHECK" '$1 ~ c {print $3}' findings.tsv | sort -u)        # new; -23 for resolved

# C4  is a vulnerable manifest or Dockerfile ever installed or built? Run in the project root; DIR = the finding's
#     directory relative to the project (e.g. third_party/foo). Output lists code/build files that mention DIR, from
#     outside DIR. A hit only counts if it INSTALLS that manifest (pip/uv -r, poetry) or BUILDS that Dockerfile
#     (docker/podman build -f); read each hit. A cmake/compile of the source tree does not make its manifests live.
grep -rnF "$DIR" --include='*.py' --include='*.sh' --include='*.toml' --include='*.yml' --include='*.yaml' \
  --include='Makefile' --include='justfile' --include='*file' --exclude-dir=.git --exclude-dir=.venv . \
  | grep -v "^\./$DIR/" | head

# C5  replay the current rules against this run (adds " in <path>" to trivy_vuln messages from older scanner versions)
awk -F'\t' '$2!="info"{m=$4; if($1=="trivy_vuln" && m !~ / in /){split($3,k,":"); m=m" in "k[1]} print $1"\t"m}' findings.tsv \
  | grep -vE "$RE" || echo "(nothing left)"

# C6  would any rule hide a REAL secret? Plants a fake one in every directory with a trivy finding. Must print OK.
{ awk -F'\t' '$1 ~ /^trivy/{print $3}' findings.tsv; awk -F'\t' '$1 ~ /^trivy/{n=split($3,w," in "); print w[n]}' suppressed.tsv; } \
  | cut -d: -f1 | xargs -n1 dirname | sort -u | awk '{print "trivy_secret\tAWS Access Key ID at "$0"/x.py:1"}' \
  | grep -E "$RE" || echo "OK: no rule hides a secret"

# C7  check a suspected AWS key without printing it
#     FILE = the trivy scan root (sec-scan --path, default ~/Work) + the finding key's path before the first ":"
k=$(grep -oE 'AKIA[A-Z0-9]{16}' "$FILE" | head -1)
case "$k" in "") echo "no AKIA key in $FILE (check FILE, or it is another secret type)";;
  AKIAIOSFODNN7EXAMPLE|AKIAABCDEFGHIJKLMNOP) echo placeholder;; *) echo "REAL? ${k:0:4}...${k: -4}";; esac
```

## Process

1. **Resolve and load.** Run `readlink -f ~/security-reports/latest`, then read `report.json`, and `~/.config/sec-scan/triage-notes.md` if it exists. If `ignore.txt` or `sec-scan` is newer than the run (`stat -c %y`), the report predates those edits. Then `suppressed.tsv`, the verdict and the counts are all out of date. Say so in the status line and rely on C5.

2. **Fix the checks before reading the findings.** For each ERROR check, and each WARN/FAIL check with a vague headline, read `raw/<id>.err`/`.log`.
   - **Transient cause** (DNS, network, lock) → re-run just that tool now (C2 for pkg_cve). Don't re-run the whole `sec-scan` without asking: it takes minutes and wants sudo.
   - **SKIP "needs sudo"** → that's expected for the daily run. Only bring it up if C1 shows 7 or more days.

3. **Check `new_since_last`.** It counts this run's non-suppressed findings whose key wasn't in the previous run.
   - **Previous run ERROR/SKIP:** if a check was ERROR/SKIP in the previous run (see its `summary.tsv`), its findings are only *newly visible*.
   - **Real delta:** compare keys with C3 against the most recent run where the check ran.
   - **Changed rules:** `findings.tsv` lacks keys suppressed at scan time. If `ignore.txt` changed between the two runs, a "resolved" key may just be newly suppressed. Confirm it (e.g. does the file still exist?) before calling it fixed.

   Report the real numbers. A misleading new count makes people panic.

4. **Classify every non-info finding group** with evidence:

   | Finding | How to check it |
   |---|---|
   | trivy, any path | `git -C <dir> check-ignore -v <path>` and `git -C <dir> remote -v` (a vendored upstream clone?). If it isn't a repo, check `ls -la` and what the folder is for. Mutation-testing output, git worktrees and build caches often hold copies of the main tree, so a finding there is usually a duplicate of one in the source |
   | trivy_vuln | C4: is that manifest ever installed or built outside the vendored dir? |
   | trivy_secret | C7 for AWS keys. For any other kind, print only its length and the first and last 4 characters. Read the surrounding code with the value masked by `sed -E` |
   | trivy_misconf (root user, no HEALTHCHECK) | read the Dockerfile header: is running as root intentional and documented? Is the image ever built? |
   | integrity mismatch | `/usr/lib/tmpfiles.d/<pkg>.conf`, `sysusers.d` and the unit's `User=`. For the package's own expectation, use `zcat /var/lib/pacman/local/<pkg>-*/mtree` (it's gzipped; no uid means root is expected) |
   | pkg_cve | C2. Already analysed in comments in `ignore.txt`? |
   | listening | process, bind address, whether you expect it |

   Also run `checkupdates`: pending updates to ca-certificates, nss, openssl, xz, browsers or the kernel are usually the most valuable real action. If the kernel is among them, say a reboot is needed.

5. **Report to the user, in this shape:**
   - **Status line:** report out of date or not (step 1); whether `new_since_last` is accurate, with the real delta (step 3); any errored check and its cause; when the root scan is due
   - **Table:** category | count | verdict (noise / intentional / real / not fixable yet) | evidence in one phrase
   - **"What actually needs doing":** a numbered list (updates and reboot, secret rotation, a real code fix, the root scan if due)
   - **If asked whether the JSON covers it:** no. Error causes are only in `raw/`, suppressions only in `suppressed.tsv`, and earlier runs are needed for the real delta

6. **Act, with consent.**
   - **Before proposing a rule**, run C5. Propose only rules for what is left and classified as noise.
   - **Suppressions:** show the exact rules and ask (AskUserQuestion) before editing `ignore.txt`. Each rule gets a `# reason (verified YYYY-MM-DD)` comment and the narrowest regex that works:
     - a specific path and line for a secret
     - specific DS ids plus the project path for a misconfig
     - for directory-wide rules, a check name of `trivy_misconf` or `trivy_vuln` (or both, as an ERE group), never the catch-all `trivy_.*`

     Append them; never rewrite existing rules unless the user agrees.
   - **Never suppress a real secret.** If a secret looks real, tell the user to rotate it at the provider first; cleaning the file or git history comes second.
   - **sudo / system changes** (a system update such as `pacman -Syu` or `omarchy update`, the root scan): the user runs them; give the command.

7. **Verify.** After any rule change, run C5 and C6.
   - **C5:** only findings you classified as real should be left. A check that errored has no rows here; its real findings come from the step 2 re-run, so report them separately.
   - **C6:** it must print OK. If it prints lines instead, a rule hides secrets in those directories: narrow it.

## Common mistakes

- **Treating `new_since_last` as new problems.** Use C3 against the last run where the check ran.
- **Judging from the JSON only.** Error causes are only in `raw/`; suppressions are only in `suppressed.tsv`.
- **A path rule for trivy_vuln that never matches.** Rules see the message, not the key; check with C5.
- **Using `%a` with `arch-audit --format`.** It isn't a placeholder; use C2.
- **Catch-all `trivy_.*` directory rules.** They also hide real secrets; C6 catches this.
- **Proposing rules that already exist.** `ignore.txt` may be newer than the report; run C5 first.
- **Printing a secret into the transcript.** Use C7, or show only its length and the first and last 4 characters.
- **Running `sec-scan` or `pacman -Syu` yourself.** They need sudo, and an update changes the system: give the user the command.
