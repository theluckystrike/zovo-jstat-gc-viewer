'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  MATCH_RE,
  parseJstat,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryMarkdown,
  buildInventoryCsv,
} = require('../src/jstat');
const { JstatViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

let pass = 0;
let fail = 0;
function test(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    fail += 1;
    console.error(`FAIL ${name}: ${e.stack || e.message}`);
  }
}

const root = path.resolve(__dirname, '..');
const prodSample = fs.readFileSync(path.join(root, 'samples', 'prod-gccause.jstat'));
const healthySample = fs.readFileSync(path.join(root, 'samples', 'healthy-g1.jstat'));

test('MATCH_RE matches expected filenames', () => {
  assert.strictEqual(MATCH_RE.test('prod.jstat'), true);
  assert.strictEqual(MATCH_RE.test('jstat-api.txt'), true);
  assert.strictEqual(MATCH_RE.test('jstat-prod.log'), true);
  assert.strictEqual(MATCH_RE.test('gcutil-01.txt'), true);
  assert.strictEqual(MATCH_RE.test('gccause-prod.txt'), true);
  assert.strictEqual(MATCH_RE.test('pom.xml'), false);
});

test('parseJstat parses prod-gccause sample and detects Full GC, Old Gen and Metaspace findings', () => {
  const p = parseJstat(prodSample, 'prod-gccause.jstat');
  assert.strictEqual(p.meta.format, 'jstat -gccause');
  assert.strictEqual(p.meta.sampleCount, 10);
  assert.ok(p.meta.peakOldPct >= 96);
  assert.ok(p.meta.peakMetaPct >= 94);
  assert.strictEqual(p.meta.fullGcEvents, 3);
  assert.ok(p.meta.maxPauseDelta >= 1.5);
  assert.ok(p.findings.some((f) => f.code === 'JSTAT_FULL_GC_SPIKE'));
  assert.ok(p.findings.some((f) => f.code === 'JSTAT_OLD_GEN_SATURATION'));
  assert.ok(p.findings.some((f) => f.code === 'JSTAT_METASPACE_PRESSURE'));
  assert.ok(p.findings.some((f) => f.code === 'JSTAT_EXPLICIT_SYSTEM_GC'));
  assert.ok(p.findings.some((f) => f.code === 'JSTAT_LONG_GC_PAUSE'));
});

test('parseJstat parses healthy-g1 sample with zero findings', () => {
  const p = parseJstat(healthySample, 'healthy-g1.jstat');
  assert.strictEqual(p.meta.sampleCount, 5);
  assert.strictEqual(p.stats.findingErrors, 0);
  assert.strictEqual(p.stats.findingWarnings, 0);
  assert.strictEqual(p.meta.fullGcEvents, 0);
});

test('parseJstat parses jstat -gc capacity/usage mode and computes percentages', () => {
  const txt = `S0C    S1C    S0U    S1U      EC       EU        OC         OU       MC     MU    CCSC   CCSU   YGC     YGCT    FGC    FGCT     GCT
1024.0 1024.0  0.0   512.0  8192.0   4096.0   10000.0    9000.0   2000.0 1850.0  256.0  200.0     10    0.100     1    0.200    0.300
1024.0 1024.0  0.0   512.0  8192.0   6144.0   10000.0    9200.0   2000.0 1860.0  256.0  200.0     11    0.110     2    0.950    1.060`;
  const p = parseJstat(txt, 'jstat-gc.txt');
  assert.strictEqual(p.meta.format, 'jstat -gc');
  assert.strictEqual(p.meta.peakOldPct, 92);
  assert.strictEqual(p.meta.peakMetaPct, 93);
  assert.strictEqual(p.meta.fullGcEvents, 1);
});

test('JstatViewModel filters and paginates properly', () => {
  const p = parseJstat(prodSample, 'prod-gccause.jstat');
  const vm = new JstatViewModel(p, 'prod-gccause.jstat', prodSample.length);
  assert.strictEqual(vm.count(), 10);
  const fullGc = vm.setFilter({ kind: 'full_gc' });
  assert.strictEqual(fullGc, 3);
  const sysGc = vm.setFilter({ text: 'system.gc' });
  assert.strictEqual(sysGc, 1);
  const d = vm.detail(p.rows[0].index);
  assert.ok(d && d.name === p.rows[0].name);
});

test('Markdown audit, diff, inventory and CSV builders produce valid output', () => {
  const p1 = parseJstat(prodSample, 'prod-gccause.jstat');
  const p2 = parseJstat(healthySample, 'healthy-g1.jstat');
  const audit = buildAuditMarkdown([{ fileName: 'prod-gccause.jstat', parsed: p1 }]);
  assert.ok(audit.includes('# JVM jstat GC Pressure and Pause Audit'));
  assert.ok(audit.includes('JSTAT_FULL_GC_SPIKE'));
  const diff = buildDiffMarkdown('prod-gccause.jstat', p1, 'healthy-g1.jstat', p2);
  assert.ok(diff.includes('# JVM jstat GC Dump Comparison'));
  assert.ok(diff.includes('Peak Old Gen %'));
  const invMd = buildInventoryMarkdown(p1, 'prod-gccause.jstat');
  assert.ok(invMd.includes('# JVM jstat GC Inventory'));
  const invCsv = buildInventoryCsv(p1);
  assert.ok(invCsv.startsWith('line,badge,sample,old_pct,meta_pct,eden_pct,ygc,fgc,d_fgc,d_gct,cause,status\n'));
});

test('editorHtml enforces strict CSP with nonce and footer links', () => {
  const html = editorHtml({ cspSource: 'vscode-webview://x', script: 'v.js', styleUri: 'v.css', title: 'prod.jstat', nonce: 'abc123' });
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("script-src 'nonce-abc123'"));
  assert.ok(csp('vscode-webview://x', 'n1').includes("style-src vscode-webview://x 'nonce-n1'"));
});

test('package.json, readme.md and license modules pass Sprint v5 checks', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.activationEvents.includes('onUri'));
  const readme = fs.readFileSync(path.join(root, 'readme.md'), 'utf8');
  assert.ok(readme.includes('Works 100% offline in Cursor, Windsurf, VSCodium, Trae, and VS Code.'));
  assert.ok(readme.includes('https://license.zovo.one/buy'));
  assert.ok(readme.includes('https://github.com/sponsors/theluckystrike?frequency=one-time&amount=29'));
  assert.ok(readme.includes('https://vscode.zovo.one/open-vsx/'));
  assert.ok(readme.includes('https://vscode.zovo.one/enterprise/'));
  assert.ok(readme.includes('## Related Offline Zovo Tools'));
  const sponsors = fs.readFileSync(path.join(root, 'src', 'license', 'sponsors.js'), 'utf8');
  assert.ok(!sponsors.includes('USD 10'));
  assert.ok(!sponsors.includes('buy.stripe.com'));
});

console.log(`1..${pass + fail}\n# tests ${pass + fail}\n# pass ${pass}\n# fail ${fail}`);
if (fail > 0) process.exit(1);
