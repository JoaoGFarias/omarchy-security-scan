#!/usr/bin/env bash
# Installs the scanner this widget reads: sec-scan and sec-scan-daily into
# ~/.local/bin, a daily systemd user timer, and (if Claude Code is installed)
# the /sec-report-triage skill. Existing files are kept unless --force.
#
# Usage: ./install.sh [--force] [--no-timer] [--no-skill]
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
force=0 timer=1 skill=1
for a in "$@"; do
  case $a in
    --force) force=1 ;;
    --no-timer) timer=0 ;;
    --no-skill) skill=0 ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

put() { # put <src> <dest> <mode>
  if [[ -e $2 && $force -eq 0 ]]; then echo "kept     $2 (exists; --force to replace)"; return; fi
  install -D -m "$3" "$1" "$2"; echo "installed $2"
}

put "$here/extras/bin/sec-scan" "$HOME/.local/bin/sec-scan" 755
put "$here/extras/bin/sec-scan-daily" "$HOME/.local/bin/sec-scan-daily" 755
if (( skill )) && [[ -d $HOME/.claude ]]; then
  put "$here/extras/claude-skill/sec-report-triage/SKILL.md" "$HOME/.claude/skills/sec-report-triage/SKILL.md" 644
fi
if (( timer )); then
  units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  put "$here/extras/systemd/sec-scan.service" "$units/sec-scan.service" 644
  put "$here/extras/systemd/sec-scan.timer" "$units/sec-scan.timer" 644
  systemctl --user daemon-reload
  systemctl --user enable --now sec-scan.timer
fi

missing=()
for t in jq python3 arch-audit pacman trivy lynis rkhunter clamscan nmap ss systemd-analyze notify-send wl-copy; do
  command -v "$t" >/dev/null || missing+=("$t")
done
if (( ${#missing[@]} )); then
  echo
  echo "Missing tools (their checks are SKIPped until installed): ${missing[*]}"
  echo "  sudo pacman -S --needed jq arch-audit trivy lynis rkhunter clamav nmap wl-clipboard libnotify"
fi
echo
echo "Run 'sec-scan' once from a terminal (it asks for sudo), then:"
echo "  omarchy bar put joao.secscan --section right"
