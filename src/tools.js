'use strict';
// Pro tools for JVM jstat GC Viewer.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {
  MATCH_RE,
  parseJstat,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryMarkdown,
  buildInventoryCsv,
} = require('./jstat');

function uniquePath(base) {
  if (!fs.existsSync(base)) return base;
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  for (let i = 2; i < 1000; i++) {
    const cand = `${stem}-${i}${ext}`;
    if (!fs.existsSync(cand)) return cand;
  }
  return `${stem}-${Date.now()}${ext}`;
}

async function resolveTargetUri(uri, provider, openLabel = 'Select jstat GC dump') {
  if (uri && uri.scheme) return uri;
  if (provider && provider.active && provider.active.uri) return provider.active.uri;
  const ed = vscode.window.activeTextEditor;
  if (ed && ed.document && ed.document.uri && MATCH_RE.test(path.basename(ed.document.uri.fsPath || ed.document.uri.path))) {
    return ed.document.uri;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { 'jstat GC Dumps': ['jstat', 'txt', 'log'] },
    openLabel,
  });
  return picked && picked[0] ? picked[0] : null;
}

function listJstatFilesInDir(dirPath, maxDepth = 4) {
  const out = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'target') continue;
      const full = path.join(dir, e.name);
      if (e.isFile() && MATCH_RE.test(e.name)) out.push(full);
      else if (e.isDirectory() && depth < maxDepth) walk(full, depth + 1);
    }
  }
  walk(dirPath, 0);
  return out.sort();
}

function createTools({ provider, pro, reach: initialReach }) {
  let reach = initialReach;

  async function auditJstatGc(uri, opts = {}) {
    if (!(await pro.allowed('auditJstatGc', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const targetPath = target.fsPath;
    const isDir = target.scheme === 'file' && fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
    const files = isDir ? listJstatFilesInDir(targetPath) : [targetPath];
    if (!files.length) {
      vscode.window.showInformationMessage('No jstat GC dump files were found in this folder.');
      return undefined;
    }

    const entries = [];
    for (const f of files) {
      const buf = f === targetPath && target.scheme !== 'file'
        ? Buffer.from(await vscode.workspace.fs.readFile(target))
        : fs.readFileSync(f);
      const label = isDir ? path.relative(targetPath, f) : path.basename(f);
      entries.push({ fileName: label, parsed: parseJstat(buf, path.basename(f)) });
    }
    const md = buildAuditMarkdown(entries);
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('auditJstatGc');
    if (reach) reach.refresh();
    return { files: files.length, markdown: md };
  }

  async function diffJstatGc(uri, opts = {}) {
    if (!(await pro.allowed('diffJstatGc', opts))) return undefined;
    const left = await resolveTargetUri(uri, provider, 'Select baseline jstat GC dump');
    if (!left) return undefined;

    let right = opts.compareUri || null;
    if (!right) {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { 'jstat GC Dumps': ['jstat', 'txt', 'log'] },
        openLabel: 'Select second jstat GC dump to compare',
      });
      right = picked && picked[0] ? picked[0] : null;
    }
    if (!right) return undefined;

    const leftBuf = Buffer.from(await vscode.workspace.fs.readFile(left));
    const rightBuf = Buffer.from(await vscode.workspace.fs.readFile(right));
    const leftName = path.basename(left.fsPath || left.path);
    const rightName = path.basename(right.fsPath || right.path);
    const md = buildDiffMarkdown(
      leftName,
      parseJstat(leftBuf, leftName),
      rightName,
      parseJstat(rightBuf, rightName),
    );
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('diffJstatGc');
    if (reach) reach.refresh();
    return { markdown: md };
  }

  async function exportJstatInventory(uri, opts = {}) {
    if (!(await pro.allowed('exportJstatInventory', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const buf = Buffer.from(await vscode.workspace.fs.readFile(target));
    const name = path.basename(target.fsPath || target.path);
    const parsed = parseJstat(buf, name);
    const baseDir = opts.outDir || path.dirname(target.fsPath || process.cwd());
    const stem = name.replace(/^\./, '').replace(/[^a-zA-Z0-9_-]+/g, '-');
    const mdPath = uniquePath(path.join(baseDir, `${stem}-jstat-inventory.md`));
    const csvPath = uniquePath(path.join(baseDir, `${stem}-jstat-inventory.csv`));
    fs.writeFileSync(mdPath, buildInventoryMarkdown(parsed, name), 'utf8');
    fs.writeFileSync(csvPath, buildInventoryCsv(parsed), 'utf8');
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(mdPath));
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('exportJstatInventory');
    if (reach) reach.refresh();
    return { mdPath, csvPath };
  }

  return {
    setReach: (r) => { reach = r; },
    auditJstatGc,
    diffJstatGc,
    exportJstatInventory,
  };
}

module.exports = { createTools, uniquePath, listJstatFilesInDir };
