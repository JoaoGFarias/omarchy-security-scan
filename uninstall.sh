#!/usr/bin/env bash
# Removes what install.sh put in place: the timer, sec-scan and
# sec-scan-daily, and the /sec-report-triage skill. Copies you have edited are
# kept unless --force. Reports (~/security-reports), ignore rules
# (~/.config/sec-scan) and state (~/.local/state/sec-scan) are never touched.
#
# Usage: ./uninstall.sh [--force]
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
force=0
for a in "$@"; do
  case $a in
    --force) force=1 ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

drop() { # drop <src> <dest>: remove dest if it is our link or an unedited copy
  local src=$1 dest=$2
  [[ -e $dest || -L $dest ]] || return 0
  if [[ -L $dest && $(readlink -f "$dest") == "$(readlink -f "$src")" ]] || cmp -s "$src" "$dest" || (( force )); then
    rm -f "$dest"; echo "removed  $dest"
  else
    echo "kept     $dest (edited; --force to remove)"
  fi
}

units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
if systemctl --user is-enabled sec-scan.timer >/dev/null 2>&1; then
  systemctl --user disable --now sec-scan.timer
fi
drop "$here/extras/systemd/sec-scan.timer" "$units/sec-scan.timer"
drop "$here/extras/systemd/sec-scan.service" "$units/sec-scan.service"
systemctl --user daemon-reload
drop "$here/extras/bin/sec-scan" "$HOME/.local/bin/sec-scan"
drop "$here/extras/bin/sec-scan-daily" "$HOME/.local/bin/sec-scan-daily"
drop "$here/extras/claude-skill/sec-report-triage/SKILL.md" "$HOME/.claude/skills/sec-report-triage/SKILL.md"
rmdir "$HOME/.claude/skills/sec-report-triage" 2>/dev/null || true
echo
echo "To remove the widget too: omarchy plugin remove joao.secscan"
