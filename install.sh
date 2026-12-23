#!/usr/bin/env bash
# Installs the scanner this widget reads: sec-scan and sec-scan-daily into
# ~/.local/bin and a daily systemd user timer. The /sec-report-triage Claude
# Code skill is installed only on request (--skill).
#
# Usage: ./install.sh [--link] [--force] [--no-timer] [--skill]
#   --link      symlink to the files in this plugin folder instead of copying,
#               so `omarchy plugin update joao.secscan` updates them too
#   --force     replace files that already exist (each one is first moved
#               aside to <file>.bak-<timestamp>)
#   --no-timer  leave out the systemd timer
#   --skill     also install the /sec-report-triage skill into ~/.claude/skills
#               (gives Claude Code new instructions; off by default)
#   --no-skill  accepted for compatibility; leaving the skill out is the default
# Without --force an existing file is kept. With --link a file that is
# byte-identical to this folder's copy is replaced by a link without --force.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
link=0 force=0 timer=1 skill=0
for a in "$@"; do
  case $a in
    --link) link=1 ;;
    --force) force=1 ;;
    --no-timer) timer=0 ;;
    --skill) skill=1 ;;
    --no-skill) skill=0 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done
stamp=$(date +%Y%m%d-%H%M%S)

put() { # put <src> <dest> <mode>
  local src=$1 dest=$2 mode=$3
  if [[ -L $dest && $(readlink -f "$dest") == "$(readlink -f "$src")" ]]; then
    echo "linked   $dest (already)"; return
  fi
  if [[ -e $dest || -L $dest ]]; then
    if (( link )) && [[ ! -L $dest ]] && cmp -s "$src" "$dest"; then
      rm -f "$dest"                        # identical copy: nothing to lose
    elif (( force )); then
      mv "$dest" "$dest.bak-$stamp"; echo "moved    $dest -> $dest.bak-$stamp"
    else
      echo "kept     $dest (differs; --force to replace)"; return
    fi
  fi
  mkdir -p "$(dirname "$dest")"
  if (( link )); then
    chmod "$mode" "$src"; ln -s "$src" "$dest"; echo "linked   $dest"
  else
    install -m "$mode" "$src" "$dest"; echo "installed $dest"
  fi
}

# ours <src> <dest>: dest is our link or a byte-identical copy of src
ours() { [[ -L $2 && $(readlink -f "$2") == "$(readlink -f "$1")" ]] || { [[ ! -L $2 && -f $2 ]] && cmp -s "$1" "$2"; }; }

put "$here/extras/bin/sec-scan" "$HOME/.local/bin/sec-scan" 755
put "$here/extras/bin/sec-scan-daily" "$HOME/.local/bin/sec-scan-daily" 755
if (( skill )); then
  put "$here/extras/claude-skill/sec-report-triage/SKILL.md" "$HOME/.claude/skills/sec-report-triage/SKILL.md" 644
fi
if (( timer )); then
  units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  put "$here/extras/systemd/sec-scan.service" "$units/sec-scan.service" 644
  put "$here/extras/systemd/sec-scan.timer" "$units/sec-scan.timer" 644
  systemctl --user daemon-reload
  # Only start a timer whose unit files are ours; a kept, different unit is the user's.
  if ours "$here/extras/systemd/sec-scan.service" "$units/sec-scan.service" &&
     ours "$here/extras/systemd/sec-scan.timer" "$units/sec-scan.timer"; then
    systemctl --user enable --now sec-scan.timer
  else
    echo "not enabling sec-scan.timer: the unit files in $units are not this plugin's"
  fi
fi

missing=()
for t in jq python3 arch-audit pacman trivy lynis rkhunter clamscan nmap ss systemd-analyze notify-send wl-copy; do
  command -v "$t" >/dev/null || missing+=("$t")
done
if (( ${#missing[@]} )); then
  echo
  echo "Missing tools (their checks are SKIPped until installed): ${missing[*]}"
  echo "Install them with your package manager, e.g. on Arch:"
  echo "  jq arch-audit trivy lynis rkhunter clamav nmap wl-clipboard libnotify"
fi
echo
echo "Run 'sec-scan' once from a terminal (it asks for sudo), then:"
echo "  omarchy bar put joao.secscan --section right"
(( skill )) || echo "The Claude Code skill was not installed; rerun with --skill to add /sec-report-triage."
(( link )) && echo "After 'omarchy plugin update joao.secscan', run: systemctl --user daemon-reload"
exit 0
