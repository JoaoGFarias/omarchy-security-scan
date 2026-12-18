import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "SecscanModel.js" as Model

// Shows the latest sec-scan report (~/security-reports/latest) in the bar.
// Read-only: the scans themselves stay in the systemd timer and the terminal.
BarWidget {
  id: root
  moduleName: "joao.secscan"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  property var summary: null
  property real rootScanMs: -1
  property bool scanRunning: false
  property real now: Date.now()
  property bool popupOpen: false

  readonly property string level: Model.level(root.summary, root.now, root.scanRunning)
  readonly property bool rootDue: Model.rootScanDue(root.rootScanMs < 0 ? null : root.rootScanMs, root.now)
  readonly property int errors: Model.errorCount(root.summary)

  function close() { popupOpen = false }
  function togglePopup() {
    popupOpen = !popupOpen
    if (popupOpen) refresh()
  }
  function refresh() {
    root.now = Date.now()
    if (!poll.running) poll.running = true
  }

  // omarchy-shell joao.secscan toggle | close | refresh
  ShellIpc {
    target: "joao.secscan"
    function toggle(): void { root.broadcast("togglePopup") }
    function close(): void { root.broadcast("close") }
    function refresh(): void { root.broadcast("refresh") }
  }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // Only the header and the check list leave jq, so a report with thousands of
  // findings stays cheap to read. A half-written report fails to parse and
  // the previous summary is kept.
  Process {
    id: poll
    command: ["sh", "-c",
      "echo '#report'; " +
      "jq -c '{key,timestamp,verdict,severity_counts,new_since_last,resolved_since_last,suppressed," +
      "checks:[.checks[]?|{id,status,count,headline}]}' \"$HOME/security-reports/latest/report.json\" 2>/dev/null; " +
      "echo '#root'; cat \"$HOME/.local/state/sec-scan/last-root-scan\" 2>/dev/null; " +
      "echo '#running'; pgrep -x 'sec-scan(-daily)?' >/dev/null && echo yes"]
    stdout: StdioCollector {
      onStreamFinished: {
        var s = Model.parseSummary(Model.section(text, "report"))
        if (s) root.summary = s
        var r = Model.parseEpochSeconds(Model.section(text, "root"))
        root.rootScanMs = r === null ? -1 : r
        root.scanRunning = Model.section(text, "running") === "yes"
      }
    }
  }

  // Every 5 minutes, or every 15 seconds while a scan is running.
  Timer {
    interval: root.scanRunning ? 15000 : 300000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: root.refresh()
  }

  function runInTerminal(script) {
    root.popupOpen = false
    Commons.Util.execArgv(["xdg-terminal-exec", "bash", "-c", script + "; echo; read -rp 'Press Enter to close.'"])
  }
  function triage() {
    root.popupOpen = false
    Commons.Util.execArgv(["xdg-terminal-exec", "--dir=" + Quickshell.env("HOME"), "claude", "/sec-report-triage"])
  }
  function openReport() {
    root.popupOpen = false
    Commons.Util.execDetached("xdg-open \"$HOME/security-reports/latest/report.md\"")
  }
  function copyKey() {
    var key = root.summary ? Model.safeKey(root.summary.key) : ""
    if (key === "") return
    root.popupOpen = false
    Commons.Util.execArgv(["wl-copy", key])
  }
  function quickScan() {
    root.popupOpen = false
    Commons.Util.execArgv(["systemctl", "--user", "start", "--no-block", "sec-scan.service"])
    root.scanRunning = true
    refreshSoon.restart()
  }
  Timer { id: refreshSoon; interval: 3000; onTriggered: root.refresh() }

  function ageText(ms) {
    var a = Model.age(ms, root.now)
    return a ? strings.tn("age." + a.unit, a.value).arg(Commons.I18n.formatNumber(a.value)) : strings.t("age.unknown")
  }
  function toneColor(tone) {
    if (tone === "bad") return Commons.Color.urgent
    if (tone === "warn") return Commons.Color.warning
    if (tone === "ok") return Commons.Color.popups.text
    return Qt.darker(Commons.Color.popups.text, 1.4)
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: Model.icon(root.level)
    active: Model.needsAttention(root.level)
    tooltipText: strings.t("level." + root.level) + (root.summary
      ? "\n" + strings.t("tooltip.age").arg(root.ageText(root.summary.timestampMs)) : "")
      + (root.rootDue ? "\n" + strings.t("root.due") : "")
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) root.triage()
      else root.togglePopup()
    }
  }

  component Label: Text {
    textFormat: Text.PlainText
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: Style.font.body
  }
  component Caption: Label {
    color: Qt.darker(Commons.Color.popups.text, 1.4)
    font.pixelSize: Style.font.caption
  }

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Style.space(380))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(8)

      Label {
        text: strings.t("popup.title")
        font.pixelSize: Style.font.subtitle
        font.bold: true
      }
      Label {
        width: parent.width
        wrapMode: Text.Wrap
        text: strings.t("level." + root.level)
        color: Model.needsAttention(root.level) ? Commons.Color.urgent : Commons.Color.popups.text
      }
      Caption {
        visible: root.summary !== null
        text: root.summary ? strings.t("popup.when")
          .arg(root.summary.verdict)
          .arg(root.ageText(root.summary.timestampMs))
          .arg(root.summary.key) : ""
      }
      Caption {
        visible: root.summary !== null
        width: parent.width
        wrapMode: Text.Wrap
        text: root.summary ? strings.t("popup.counts")
          .arg(Commons.I18n.formatNumber(root.summary.critical))
          .arg(Commons.I18n.formatNumber(root.summary.high))
          .arg(Commons.I18n.formatNumber(root.summary.medium))
          .arg(Commons.I18n.formatNumber(root.summary.newCount))
          .arg(Commons.I18n.formatNumber(root.summary.resolved))
          .arg(Commons.I18n.formatNumber(root.summary.suppressed)) : ""
      }

      Repeater {
        model: root.summary ? root.summary.checks : []
        Row {
          width: column.width
          spacing: Style.space(8)
          Label {
            id: statusLabel
            width: Style.space(48)
            text: modelData.status
            color: root.toneColor(Model.statusTone(modelData.status))
            font.pixelSize: Style.font.caption
            font.bold: true
          }
          Label {
            id: idLabel
            width: Style.space(72)
            elide: Text.ElideRight
            text: modelData.id
            font.pixelSize: Style.font.caption
          }
          Caption {
            width: parent.width - statusLabel.width - idLabel.width - parent.spacing * 2
            wrapMode: Text.Wrap
            maximumLineCount: 2
            elide: Text.ElideRight
            text: modelData.headline
          }
        }
      }

      Caption {
        width: parent.width
        wrapMode: Text.Wrap
        text: root.rootDue
          ? (root.rootScanMs < 0 ? strings.t("root.never") : strings.t("root.dueAge").arg(root.ageText(root.rootScanMs)))
          : strings.t("root.ok").arg(root.ageText(root.rootScanMs))
        color: root.rootDue ? Commons.Color.warning : Qt.darker(Commons.Color.popups.text, 1.4)
      }

      Flow {
        width: parent.width
        spacing: Style.space(6)
        Button { text: strings.t("action.triage"); bordered: true; enabled: root.summary !== null; onClicked: root.triage() }
        Button { text: strings.t("action.open"); bordered: true; enabled: root.summary !== null; onClicked: root.openReport() }
        Button {
          text: strings.t("action.copy"); bordered: true
          enabled: root.summary !== null && root.summary.key !== ""
          onClicked: root.copyKey()
        }
        Button { text: strings.t("action.quick"); bordered: true; enabled: !root.scanRunning; onClicked: root.quickScan() }
        Button {
          text: strings.t("action.deep"); bordered: true; enabled: !root.scanRunning
          onClicked: root.runInTerminal("sec-scan --init-baseline")
        }
      }
    }
  }
}
