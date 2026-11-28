# JVM jstat GC Viewer

Inspect `jstat -gcutil`, `jstat -gccause`, `jstat -gc`, `jstat -gccapacity`, and `jstat -class` telemetry dumps (`*.jstat`, `jstat*.txt`, `jstat*.log`, `gcutil*.txt`, `gccause*.txt`) locally with zero network calls. Works 100% offline in Cursor, Windsurf, VSCodium, Trae, and VS Code.

Production JVM diagnostics produce wide whitespace-aligned `jstat` tables spanning hundreds or thousands of polling intervals. Spotting exact Full GC spikes, Old Gen saturation crossings above 85%, Metaspace pressure above 90%, explicit `System.gc()` calls, and multi-second pause deltas by eye is slow and error-prone. This extension parses those dumps statically in plain JavaScript without attaching to a JVM or sending production telemetry to any cloud service.

![JVM jstat GC Viewer showing Full GC spikes, Old Gen saturation, Metaspace pressure and pause deltas](images/screenshot.png)

## What it opens

- Saved `jstat -gcutil` and `jstat -gccause` outputs with or without `-t` timestamps (`*.jstat`, `gcutil*.txt`, `gccause*.txt`).
- Saved `jstat -gc`, `jstat -gccapacity`, and `jstat -class` outputs (`jstat*.txt`, `jstat*.log`).
- Any saved jstat telemetry file via right-click Open in JVM jstat GC Viewer.

## The free part

- Summary bar displays detected `jstat` mode, sample count, peak Old Gen and Metaspace percentages, total Young and Full GCs, total GC time, max pause delta, and finding totals.
- Main table lists every sample with line number, badge (`FULL_GC`, `OLD_HIGH`, `META_HIGH`, `PAUSE`, `NORMAL`), timestamp or index, GC mode and cause, key utilization metrics, and audit status.
- Hotspots view isolates Full GC spikes, Old Gen saturation (`O >= 85%`), Metaspace pressure (`M >= 90%`), explicit `System.gc()` triggers, and long GC pause deltas (`dGCT >= 0.5s`).
- Metrics & Causes view rolls up peak Old Gen, peak Metaspace, window Full GC spikes, and distinct `LGCC` and `GCC` causes across the run.
- Findings view flags Full GC events, heap saturation, Metaspace pressure, long pause windows, explicit `System.gc()` triggers, and class unloading churn.

## The Pro tools, with 1 free try

Pro adds the audit, diff, and export steps. Generate a Markdown GC pressure and pause audit for one dump or a folder, compare two `jstat` dumps in Markdown to verify before and after heap tuning deltas, or export Markdown and CSV sample inventories locally. Your first try of each Pro tool is free. One Zovo Pro key unlocks all 360+ offline extensions, $19 Personal or $59 Team of 5 (11.80 per seat) with PDF receipt for company expense budgets (`https://license.zovo.one/buy`).

Open VSX / PayPal & Cards (29 USD one-time via GitHub Sponsors): https://github.com/sponsors/theluckystrike?frequency=one-time&amount=29

## Why not plain text

Raw `jstat` logs pack 12 to 17 numeric columns into unaligned terminal dumps where cumulative counters hide per-interval Full GC spikes and pause jumps. Opening the dump in a local table viewer computes per-window deltas and isolates heap saturation immediately inside your editor.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-jstat-gc-viewer/](https://vscode.zovo.one/extensions/zovo-jstat-gc-viewer/), browse Open VSX builds at [vscode.zovo.one/open-vsx/](https://vscode.zovo.one/open-vsx/), check team licensing at [vscode.zovo.one/enterprise/](https://vscode.zovo.one/enterprise/), or view [Zovo Pro](https://vscode.zovo.one/pro/).

## Related Offline Zovo Tools

- [JVM Flags Viewer](https://open-vsx.org/extension/zovo/zovo-jvm-flags-viewer)
- [JVM Heap Histogram Viewer](https://open-vsx.org/extension/zovo/zovo-jvm-heap-histogram-viewer)
- [Java Thread Dump & GC Viewer](https://open-vsx.org/extension/zovo/zovo-java-threaddump-gc-viewer)
