'use strict';
// Offline parser and GC analyzer for jstat -gcutil, -gccause, -gc, -gccapacity and -class dumps.
const MATCH_RE = /(\.jstat$|^(jstat|gcutil|gccause).*\.(txt|log)$)/i;

function num(v) {
  if (v == null || v === '-' || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function detectHeader(tokens) {
  const set = new Set(tokens);
  if (set.has('S0') && set.has('E') && set.has('O') && set.has('LGCC')) return 'jstat -gccause';
  if (set.has('S0') && set.has('E') && set.has('O') && set.has('YGC')) return 'jstat -gcutil';
  if (set.has('S0C') && set.has('EC') && set.has('OC') && set.has('OU')) return 'jstat -gc';
  if (set.has('NGCMN') && set.has('OGCMN')) return 'jstat -gccapacity';
  if (set.has('Loaded') && set.has('Unloaded') && set.has('Bytes')) return 'jstat -class';
  return null;
}

function splitDataLine(line, headers) {
  const hasCause = headers.includes('LGCC') || headers.includes('GCC');
  const trimmed = line.trim();
  if (!hasCause) return trimmed.split(/\s+/);
  // Numeric columns precede LGCC and GCC; causes may contain spaces separated by 2+ spaces or fixed columns.
  const firstCauseIdx = headers.indexOf('LGCC') >= 0 ? headers.indexOf('LGCC') : headers.indexOf('GCC');
  const m = trimmed.match(new RegExp(`^((?:\\S+\\s+){${firstCauseIdx}})(.*)$`));
  if (!m) return trimmed.split(/\s+/);
  const nums = m[1].trim().split(/\s+/);
  const rest = m[2].trim();
  const causes = rest.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
  if (causes.length >= 2) return nums.concat(causes[0], causes.slice(1).join(' '));
  if (causes.length === 1) return nums.concat(causes[0], 'No GC');
  return nums.concat('No GC', 'No GC');
}

function parseJstat(input, fileName = 'jstat.txt') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const lines = text.split(/\r?\n/);

  let headers = null;
  let format = 'jstat';
  const rows = [];
  const findings = [];
  const causeCounts = new Map();

  let prev = null;
  let peakOldPct = 0;
  let peakMetaPct = 0;
  let totalYgc = 0;
  let totalFgc = 0;
  let totalGct = 0;
  let maxPauseDelta = 0;
  let fullGcEvents = 0;
  let sampleIdx = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const toks = trimmed.split(/\s+/);
    const detected = detectHeader(toks);
    if (detected) {
      headers = toks;
      format = detected;
      continue;
    }
    if (!headers) continue;

    const vals = splitDataLine(raw, headers);
    if (vals.length < Math.min(4, headers.length)) continue;
    const rec = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = vals[c] != null ? vals[c] : '';
    }

    sampleIdx += 1;
    const ts = rec.Timestamp != null && rec.Timestamp !== '' ? `${rec.Timestamp}s` : `#${sampleIdx}`;
    let oldPct = NaN;
    let metaPct = NaN;
    let edenPct = NaN;
    if (format === 'jstat -gcutil' || format === 'jstat -gccause') {
      oldPct = num(rec.O);
      metaPct = num(rec.M);
      edenPct = num(rec.E);
    } else if (format === 'jstat -gc') {
      const oc = num(rec.OC);
      const ou = num(rec.OU);
      const mc = num(rec.MC);
      const mu = num(rec.MU);
      const ec = num(rec.EC);
      const eu = num(rec.EU);
      if (oc > 0 && Number.isFinite(ou)) oldPct = Number(((ou / oc) * 100).toFixed(2));
      if (mc > 0 && Number.isFinite(mu)) metaPct = Number(((mu / mc) * 100).toFixed(2));
      if (ec > 0 && Number.isFinite(eu)) edenPct = Number(((eu / ec) * 100).toFixed(2));
    }

    const ygc = num(rec.YGC);
    const fgc = num(rec.FGC);
    const fgct = num(rec.FGCT);
    const gct = num(rec.GCT);
    const lgcc = rec.LGCC || '';
    const gcc = rec.GCC || '';

    const dYgc = prev && Number.isFinite(ygc) && Number.isFinite(prev.ygc) ? Math.max(0, ygc - prev.ygc) : 0;
    const dFgc = prev && Number.isFinite(fgc) && Number.isFinite(prev.fgc) ? Math.max(0, fgc - prev.fgc) : 0;
    const dFgct = prev && Number.isFinite(fgct) && Number.isFinite(prev.fgct) ? Math.max(0, fgct - prev.fgct) : 0;
    const dGct = prev && Number.isFinite(gct) && Number.isFinite(prev.gct) ? Math.max(0, gct - prev.gct) : 0;

    if (Number.isFinite(oldPct) && oldPct > peakOldPct) peakOldPct = oldPct;
    if (Number.isFinite(metaPct) && metaPct > peakMetaPct) peakMetaPct = metaPct;
    if (Number.isFinite(ygc)) totalYgc = Math.max(totalYgc, ygc);
    if (Number.isFinite(fgc)) totalFgc = Math.max(totalFgc, fgc);
    if (Number.isFinite(gct)) totalGct = Math.max(totalGct, gct);
    if (dGct > maxPauseDelta) maxPauseDelta = dGct;
    if (dFgc > 0) fullGcEvents += dFgc;

    if (lgcc && lgcc !== 'No GC') causeCounts.set(lgcc, (causeCounts.get(lgcc) || 0) + 1);
    if (gcc && gcc !== 'No GC') causeCounts.set(gcc, (causeCounts.get(gcc) || 0) + 1);

    const rowFindings = [];
    let badge = 'NORMAL';
    let kind = 'entry';
    let risk = 'ok';

    if (dFgc > 0) {
      badge = 'FULL_GC';
      kind = 'hotspot';
      risk = 'error';
      rowFindings.push({
        line: lineNo,
        severity: 'error',
        code: 'JSTAT_FULL_GC_SPIKE',
        scope: `Sample ${ts}`,
        message: `Full GC spike (+${dFgc} FGC, +${dFgct.toFixed(3)}s FGCT${lgcc ? `, cause: ${lgcc}` : ''}).`,
        snippet: trimmed.slice(0, 140),
      });
    }

    if (Number.isFinite(oldPct) && oldPct >= 85) {
      if (badge === 'NORMAL') badge = 'OLD_HIGH';
      kind = 'hotspot';
      risk = 'error';
      rowFindings.push({
        line: lineNo,
        severity: 'error',
        code: 'JSTAT_OLD_GEN_SATURATION',
        scope: `Sample ${ts}`,
        message: `Old Gen utilization reached ${oldPct.toFixed(2)}% (>= 85% saturation threshold).`,
        snippet: trimmed.slice(0, 140),
      });
    }

    if (Number.isFinite(metaPct) && metaPct >= 90) {
      if (badge === 'NORMAL') badge = 'META_HIGH';
      kind = 'hotspot';
      if (risk === 'ok') risk = 'warn';
      rowFindings.push({
        line: lineNo,
        severity: 'warning',
        code: 'JSTAT_METASPACE_PRESSURE',
        scope: `Sample ${ts}`,
        message: `Metaspace utilization reached ${metaPct.toFixed(2)}% (>= 90% threshold).`,
        snippet: trimmed.slice(0, 140),
      });
    }

    if (dGct >= 0.5) {
      if (badge === 'NORMAL') badge = 'PAUSE';
      kind = 'hotspot';
      if (risk === 'ok') risk = 'warn';
      rowFindings.push({
        line: lineNo,
        severity: dGct >= 1.5 ? 'error' : 'warning',
        code: 'JSTAT_LONG_GC_PAUSE',
        scope: `Sample ${ts}`,
        message: `GC time jumped +${dGct.toFixed(3)}s in one sample window.`,
        snippet: trimmed.slice(0, 140),
      });
    }

    if (/System\.gc\(\)/i.test(`${lgcc} ${gcc}`)) {
      kind = 'hotspot';
      if (risk === 'ok') risk = 'warn';
      rowFindings.push({
        line: lineNo,
        severity: 'warning',
        code: 'JSTAT_EXPLICIT_SYSTEM_GC',
        scope: `Sample ${ts}`,
        message: 'Explicit System.gc() call observed; consider -XX:+DisableExplicitGC or -XX:+ExplicitGCInvokesConcurrent.',
        snippet: trimmed.slice(0, 140),
      });
    }

    if (format === 'jstat -class' && prev) {
      const unloaded = num(rec.Unloaded);
      const prevUnloaded = num(prev.unloaded);
      if (Number.isFinite(unloaded) && Number.isFinite(prevUnloaded) && unloaded - prevUnloaded >= 50) {
        badge = 'META_HIGH';
        kind = 'hotspot';
        if (risk === 'ok') risk = 'warn';
        rowFindings.push({
          line: lineNo,
          severity: 'warning',
          code: 'JSTAT_CLASS_UNLOAD_CHURN',
          scope: `Sample ${ts}`,
          message: `High class unloading churn (+${unloaded - prevUnloaded} classes unloaded).`,
          snippet: trimmed.slice(0, 140),
        });
      }
    }

    const errorCount = rowFindings.filter((f) => f.severity === 'error').length;
    const warningCount = rowFindings.filter((f) => f.severity === 'warning').length;
    for (const f of rowFindings) findings.push(f);

    const summaryVal = format === 'jstat -class'
      ? `Loaded=${rec.Loaded} Unloaded=${rec.Unloaded} Time=${rec.Time}s`
      : `O=${Number.isFinite(oldPct) ? `${oldPct.toFixed(1)}%` : '-'} M=${Number.isFinite(metaPct) ? `${metaPct.toFixed(1)}%` : '-'} E=${Number.isFinite(edenPct) ? `${edenPct.toFixed(1)}%` : '-'} dGCT=+${dGct.toFixed(3)}s`;
    const scopeStr = lgcc ? `${format} · ${lgcc}` : `${format} · YGC=${rec.YGC || 0} FGC=${rec.FGC || 0}`;
    const securityNote = rowFindings.length ? rowFindings.map((f) => f.code).join(', ') : 'Healthy';

    const attrs = {
      Sample: ts,
      Format: format,
      Badge: badge,
      'Old Gen %': Number.isFinite(oldPct) ? `${oldPct.toFixed(2)}%` : 'n/a',
      'Metaspace %': Number.isFinite(metaPct) ? `${metaPct.toFixed(2)}%` : 'n/a',
      'Eden %': Number.isFinite(edenPct) ? `${edenPct.toFixed(2)}%` : 'n/a',
      'YGC (+delta)': Number.isFinite(ygc) ? `${ygc} (+${dYgc})` : 'n/a',
      'FGC (+delta)': Number.isFinite(fgc) ? `${fgc} (+${dFgc})` : 'n/a',
      'GCT (+delta)': Number.isFinite(gct) ? `${gct.toFixed(3)}s (+${dGct.toFixed(3)}s)` : 'n/a',
    };
    if (lgcc) attrs['Last GC Cause (LGCC)'] = lgcc;
    if (gcc) attrs['Current GC Cause (GCC)'] = gcc;

    rows.push({
      index: rows.length + 1,
      line: lineNo,
      name: `Sample ${ts}`,
      scope: scopeStr,
      kind,
      value: summaryVal,
      security: securityNote,
      badge,
      risk,
      oldPct,
      metaPct,
      edenPct,
      ygc,
      fgc,
      dFgc,
      dGct,
      gct,
      lgcc,
      errorCount,
      warningCount,
      findings: rowFindings,
      raw,
      attrs,
    });

    prev = { ygc, fgc, fgct, gct, unloaded: num(rec.Unloaded) };
  }

  const hotspots = rows.filter((r) => r.kind === 'hotspot' || r.errorCount > 0 || r.warningCount > 0);
  const categories = [
    {
      index: 100001,
      line: 1,
      name: 'Old Gen Utilization',
      scope: 'Heap Tenured Space',
      kind: 'metric',
      value: `Peak ${peakOldPct.toFixed(2)}%`,
      security: peakOldPct >= 85 ? 'Saturation risk (>= 85%)' : 'Healthy',
      badge: peakOldPct >= 85 ? 'OLD_HIGH' : 'NORMAL',
      risk: peakOldPct >= 85 ? 'error' : 'ok',
      errorCount: peakOldPct >= 85 ? 1 : 0,
      warningCount: 0,
      raw: `Peak Old Gen Utilization: ${peakOldPct.toFixed(2)}% across ${rows.length} samples`,
      findings: findings.filter((f) => f.code === 'JSTAT_OLD_GEN_SATURATION'),
      attrs: { Metric: 'Old Gen', 'Peak %': `${peakOldPct.toFixed(2)}%`, Samples: String(rows.length) },
    },
    {
      index: 100002,
      line: 1,
      name: 'Metaspace Utilization',
      scope: 'Class Metadata Space',
      kind: 'metric',
      value: `Peak ${peakMetaPct.toFixed(2)}%`,
      security: peakMetaPct >= 90 ? 'Pressure (>= 90%)' : 'Healthy',
      badge: peakMetaPct >= 90 ? 'META_HIGH' : 'NORMAL',
      risk: peakMetaPct >= 90 ? 'warn' : 'ok',
      errorCount: 0,
      warningCount: peakMetaPct >= 90 ? 1 : 0,
      raw: `Peak Metaspace Utilization: ${peakMetaPct.toFixed(2)}% across ${rows.length} samples`,
      findings: findings.filter((f) => f.code === 'JSTAT_METASPACE_PRESSURE'),
      attrs: { Metric: 'Metaspace', 'Peak %': `${peakMetaPct.toFixed(2)}%`, Samples: String(rows.length) },
    },
    {
      index: 100003,
      line: 1,
      name: 'Full GC Events',
      scope: 'Stop-the-world collections',
      kind: 'metric',
      value: `${totalFgc} total (+${fullGcEvents} in window)`,
      security: fullGcEvents > 0 ? `${fullGcEvents} Full GC spike(s)` : 'No Full GC spikes',
      badge: fullGcEvents > 0 ? 'FULL_GC' : 'NORMAL',
      risk: fullGcEvents > 0 ? 'error' : 'ok',
      errorCount: fullGcEvents > 0 ? 1 : 0,
      warningCount: 0,
      raw: `Total FGC: ${totalFgc}, Window Full GC spikes: ${fullGcEvents}, Max pause delta: ${maxPauseDelta.toFixed(3)}s`,
      findings: findings.filter((f) => f.code === 'JSTAT_FULL_GC_SPIKE'),
      attrs: { 'Total FGC': String(totalFgc), 'Window FGC Spikes': String(fullGcEvents), 'Max Pause Delta': `${maxPauseDelta.toFixed(3)}s` },
    },
  ];

  let cIdx = 100010;
  for (const [cause, cnt] of causeCounts.entries()) {
    cIdx += 1;
    categories.push({
      index: cIdx,
      line: 1,
      name: cause,
      scope: 'GC Cause',
      kind: 'cause',
      value: `${cnt} sample(s)`,
      security: /System\.gc|Metadata|Ergonomics/i.test(cause) ? 'Review GC trigger' : 'Observed cause',
      badge: /System\.gc/i.test(cause) ? 'FULL_GC' : 'NORMAL',
      risk: /System\.gc/i.test(cause) ? 'warn' : 'ok',
      errorCount: 0,
      warningCount: /System\.gc/i.test(cause) ? 1 : 0,
      raw: `GC Cause: ${cause} (${cnt} occurrences)`,
      findings: [],
      attrs: { Cause: cause, Occurrences: String(cnt) },
    });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    fileName,
    totalLines: lines.length,
    meta: {
      format,
      sampleCount: rows.length,
      peakOldPct: Number(peakOldPct.toFixed(2)),
      peakMetaPct: Number(peakMetaPct.toFixed(2)),
      totalYgc,
      totalFgc,
      fullGcEvents,
      totalGct: Number(totalGct.toFixed(3)),
      maxPauseDelta: Number(maxPauseDelta.toFixed(3)),
    },
    stats: {
      rowCount: rows.length,
      hotspotCount: hotspots.length,
      categoryCount: categories.length,
      findingErrors,
      findingWarnings,
    },
    rows,
    hotspots,
    categories,
    findings,
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# JVM jstat GC Pressure and Pause Audit', ''];
  out.push(`Audited ${entries.length} jstat dump(s) offline.`, '');
  for (const { fileName, parsed } of entries) {
    const m = parsed.meta;
    out.push(`## ${fileName}`, '');
    out.push(`- Format: ${m.format}`);
    out.push(`- Samples: ${m.sampleCount}`);
    out.push(`- Peak Old Gen: ${m.peakOldPct}%`);
    out.push(`- Peak Metaspace: ${m.peakMetaPct}%`);
    out.push(`- Young GCs: ${m.totalYgc} | Full GCs: ${m.totalFgc} (+${m.fullGcEvents} in window)`);
    out.push(`- Total GC Time: ${m.totalGct}s (max window delta +${m.maxPauseDelta}s)`);
    out.push(`- Findings: ${parsed.stats.findingErrors} errors, ${parsed.stats.findingWarnings} warnings`, '');
    if (parsed.findings.length) {
      out.push('| Line | Severity | Code | Sample | Message |');
      out.push('|---:|---|---|---|---|');
      for (const f of parsed.findings.slice(0, 100)) {
        out.push(`| ${f.line} | ${f.severity} | ${f.code} | ${f.scope} | ${f.message.replace(/\|/g, '/')} |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const lm = left.meta;
  const rm = right.meta;
  const delta = (a, b, unit = '') => {
    const d = Number((b - a).toFixed(3));
    return `${d >= 0 ? '+' : ''}${d}${unit}`;
  };
  const out = [
    '# JVM jstat GC Dump Comparison',
    '',
    `- Baseline: ${leftName} (${lm.format}, ${lm.sampleCount} samples)`,
    `- Target: ${rightName} (${rm.format}, ${rm.sampleCount} samples)`,
    '',
    '| Metric | Baseline | Target | Delta |',
    '|---|---:|---:|---:|',
    `| Peak Old Gen % | ${lm.peakOldPct}% | ${rm.peakOldPct}% | ${delta(lm.peakOldPct, rm.peakOldPct, '%')} |`,
    `| Peak Metaspace % | ${lm.peakMetaPct}% | ${rm.peakMetaPct}% | ${delta(lm.peakMetaPct, rm.peakMetaPct, '%')} |`,
    `| Total Young GCs | ${lm.totalYgc} | ${rm.totalYgc} | ${delta(lm.totalYgc, rm.totalYgc)} |`,
    `| Total Full GCs | ${lm.totalFgc} | ${rm.totalFgc} | ${delta(lm.totalFgc, rm.totalFgc)} |`,
    `| Window Full GC Spikes | ${lm.fullGcEvents} | ${rm.fullGcEvents} | ${delta(lm.fullGcEvents, rm.fullGcEvents)} |`,
    `| Total GC Time | ${lm.totalGct}s | ${rm.totalGct}s | ${delta(lm.totalGct, rm.totalGct, 's')} |`,
    `| Max Pause Delta | ${lm.maxPauseDelta}s | ${rm.maxPauseDelta}s | ${delta(lm.maxPauseDelta, rm.maxPauseDelta, 's')} |`,
    `| Error Findings | ${left.stats.findingErrors} | ${right.stats.findingErrors} | ${delta(left.stats.findingErrors, right.stats.findingErrors)} |`,
    '',
  ];
  return out.join('\n');
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# JVM jstat GC Inventory (${fileName})`,
    '',
    `- Format: ${parsed.meta.format}`,
    `- Samples: ${parsed.meta.sampleCount}`,
    `- Peak Old Gen: ${parsed.meta.peakOldPct}%`,
    `- Peak Metaspace: ${parsed.meta.peakMetaPct}%`,
    '',
    '| Line | Badge | Sample | Scope | Metrics | Status |',
    '|---:|---|---|---|---|---|',
  ];
  for (const r of parsed.rows) {
    out.push(`| ${r.line} | ${r.badge} | ${r.name} | ${r.scope.replace(/\|/g, '/')} | ${r.value.replace(/\|/g, '/')} | ${r.security.replace(/\|/g, '/')} |`);
  }
  return out.join('\n') + '\n';
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildInventoryCsv(parsed) {
  const lines = ['line,badge,sample,old_pct,meta_pct,eden_pct,ygc,fgc,d_fgc,d_gct,cause,status'];
  for (const r of parsed.rows) {
    lines.push([
      r.line,
      r.badge,
      r.name,
      Number.isFinite(r.oldPct) ? r.oldPct : '',
      Number.isFinite(r.metaPct) ? r.metaPct : '',
      Number.isFinite(r.edenPct) ? r.edenPct : '',
      Number.isFinite(r.ygc) ? r.ygc : '',
      Number.isFinite(r.fgc) ? r.fgc : '',
      r.dFgc,
      Number(r.dGct.toFixed(3)),
      r.lgcc || '',
      r.security,
    ].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

module.exports = {
  MATCH_RE,
  parseJstat,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryMarkdown,
  buildInventoryCsv,
};
