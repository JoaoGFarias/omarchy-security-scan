# Security Scan

![The Security Scan card open under its bar icon: verdict, counts, one row per check, and buttons to triage, open the report, copy the key or scan](preview.png)

A daily security scan for an [Omarchy](https://omarchy.org/) (Arch) laptop, with its result in the bar. It comes in three parts:

- **`sec-scan`**, a scanner that runs the usual Arch tools and writes one compact, diffable report:
  - package CVEs (`arch-audit`)
  - altered package files (`pacman -Qkk`)
  - `lynis`, `rkhunter` and ClamAV
  - `trivy` over your projects
  - sockets reachable from the network, a localhost port scan, and systemd sandboxing scores
- **A bar widget** that shows the latest verdict and opens a card with every check.
- **A Claude Code skill**, `/sec-report-triage`, that turns a report into a short list of real actions and suppresses noise narrowly, with a recorded reason.

## The widget

- A shield in the bar. It turns urgent on FAIL, when a check could not run (ERROR), when the last report is more than 36 hours old, or when there is no report.
- Left click opens the card: verdict, report age, share key, severity counts, new and resolved since the last run, one row per check, and whether the weekly sudo scan is due.
- Right click, or **Triage with Claude**, opens a terminal running `claude /sec-report-triage`.
- **Open report** opens `report.md`. **Copy key** copies the share key. **Scan now** starts the daily scan in the background. **Deep scan (sudo)** runs the full scan in a terminal.

The widget only reads reports. Scheduling stays with a systemd timer, and sudo only ever runs in a terminal you can see. The widget polls every 5 minutes (every 15 s while a scan runs) and reads only the report header and check list.

## Install

```bash
omarchy plugin add https://github.com/JoaoGFarias/omarchy-security-scan.git --enable
~/.config/omarchy/plugins/joao.secscan/install.sh
sec-scan            # first run from a terminal: asks for sudo and records the baseline
omarchy bar put joao.secscan --section right
```

`install.sh` copies `sec-scan` and `sec-scan-daily` to `~/.local/bin`, installs and starts `sec-scan.timer` (daily at 07:00, catching up after sleep once the network is back), and installs the skill into `~/.claude/skills` if Claude Code is present. It never overwrites an existing file unless you pass `--force`; `--no-timer` and `--no-skill` leave those parts out. It also lists any scanner tools that are missing:

```bash
sudo pacman -S --needed jq arch-audit trivy lynis rkhunter clamav nmap wl-clipboard libnotify
```

## Using the scanner

```bash
sec-scan                    # all checks; root-only ones need a terminal for sudo
sec-scan --path ~/code      # trivy scans this tree (default ~/Work)
sec-scan --full             # ClamAV over all of $HOME
sec-scan --skip nmap,trivy
```

Each run writes `~/security-reports/<timestamp>/` and points `~/security-reports/latest` at it:

- `report.md` and `report.json`: the full report
- `findings.tsv` and `summary.tsv`: the same data as tables
- `suppressed.tsv`: findings hidden by your ignore rules
- `raw/`: each tool's own output

The daily timer runs without sudo and sends a notification with the verdict. It sends a reminder once the sudo scan is 7 days old.

To suppress known noise, add one extended regex per line to `~/.config/sec-scan/ignore.txt`. Each line is matched against `<check><TAB><message>`; comment lines start with `#`. Keep rules narrow, and never hide `trivy_secret`.

## Settings and IPC

```bash
omarchy-shell joao.secscan toggle    # also: close, refresh
```

## Development

All parsing and decisions are in `SecscanModel.js`. `npm run check` runs three things:

- the JSDoc typecheck
- the unit tests, which must reach 100% line, branch and function coverage
- Stryker mutation testing, which must kill 100% of mutants; it installs a locked toolchain in a temp dir, never in this folder

The scanner, timer and skill are in `extras/`.

## License

WTFPL
