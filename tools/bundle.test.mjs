import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = fileURLToPath(new URL('..', import.meta.url));
const bundleScript = path.join(projectDir, 'tools', 'bundle.sh');

function copyBundleWorkspace(targetDir) {
  fs.mkdirSync(path.join(targetDir, 'tools'), { recursive: true });
  fs.copyFileSync(bundleScript, path.join(targetDir, 'tools', 'bundle.sh'));
  fs.chmodSync(path.join(targetDir, 'tools', 'bundle.sh'), 0o755);
  fs.cpSync(path.join(projectDir, 'src'), path.join(targetDir, 'src'), { recursive: true });
  fs.copyFileSync(path.join(projectDir, '想法画布.html'), path.join(targetDir, '想法画布.html'));
}

function setTreeMode(rootPath, dirMode, fileMode, execPaths = new Set()) {
  for (const entry of fs.readdirSync(rootPath, { withFileTypes: true })) {
    const full = path.join(rootPath, entry.name);
    if (entry.isDirectory()) {
      setTreeMode(full, dirMode, fileMode, execPaths);
    } else {
      fs.chmodSync(full, execPaths.has(full) ? dirMode : fileMode);
    }
  }
  fs.chmodSync(rootPath, dirMode);
}

test('想法画布.html matches what src/ bundles to', () => {
  const result = spawnSync('/bin/bash', [bundleScript, '--check'], { encoding: 'utf8' });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
});

test('tools/bundle.sh rejects unknown arguments without modifying 想法画布.html', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bundle-args-'));
  try {
    copyBundleWorkspace(tmpDir);
    const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
    const tmpHtml = path.join(tmpDir, '想法画布.html');
    const sentinel = 'stale-sentinel-html\n';
    fs.writeFileSync(tmpHtml, sentinel, 'utf8');

    for (const args of [['--bogus'], ['--check', '--extra'], ['']]) {
      const result = spawnSync('/bin/bash', [tmpScript, ...args], { encoding: 'utf8' });
      expect(result.status).not.toBe(0);
      expect(result.stderr.trim().length).toBeGreaterThan(0);
      expect(fs.readFileSync(tmpHtml, 'utf8')).toBe(sentinel);
      const stagedFiles = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.bundle.'));
      expect(stagedFiles).toEqual([]);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}, 20000);

test('tools/bundle.sh --check succeeds on a read-only workspace copy in /tmp', () => {
  const tmpDir = fs.mkdtempSync('/tmp/ic-bundle-ro-');
  const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
  try {
    copyBundleWorkspace(tmpDir);
    setTreeMode(tmpDir, 0o555, 0o444, new Set([tmpScript]));

    const result = spawnSync('/bin/bash', [tmpScript, '--check'], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);

    const noTmpDirResult = spawnSync('/bin/bash', [tmpScript, '--check'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
    });
    expect(noTmpDirResult.stderr).toBe('');
    expect(noTmpDirResult.status).toBe(0);
  } finally {
    setTreeMode(tmpDir, 0o755, 0o644, new Set([tmpScript]));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}, 20000);

test('tools/bundle.sh fails non-zero when 想法画布.html is a directory', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bundle-dir-'));
  try {
    copyBundleWorkspace(tmpDir);
    const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
    const tmpHtml = path.join(tmpDir, '想法画布.html');
    fs.rmSync(tmpHtml);
    fs.mkdirSync(tmpHtml);

    const result = spawnSync('/bin/bash', [tmpScript], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr.trim().length).toBeGreaterThan(0);
    expect(fs.statSync(tmpHtml).isDirectory()).toBe(true);
    expect(fs.readdirSync(tmpHtml)).toEqual([]);
    const stagedFiles = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.bundle.'));
    expect(stagedFiles).toEqual([]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tools/bundle.sh rejects @include path traversal and absolute paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bundle-trav-'));
  try {
    copyBundleWorkspace(tmpDir);
    const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
    const tmpHtml = path.join(tmpDir, '想法画布.html');
    const sentinel = 'untouched-output\n';
    fs.writeFileSync(tmpHtml, sentinel, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'TOP_SECRET\n', 'utf8');
    const indexPath = path.join(tmpDir, 'src', 'index.html');
    const originalIndex = fs.readFileSync(indexPath, 'utf8');

    for (const badInclude of ['../secret.txt', 'scripts/../../secret.txt', 'scripts/..', '..', '/etc/passwd']) {
      fs.writeFileSync(indexPath, `${originalIndex}\n<!-- @include ${badInclude} -->\n`, 'utf8');
      for (const args of [[], ['--check']]) {
        const result = spawnSync('/bin/bash', [tmpScript, ...args], { encoding: 'utf8' });
        expect(result.status).not.toBe(0);
        expect(result.stderr.trim().length).toBeGreaterThan(0);
        expect(fs.readFileSync(tmpHtml, 'utf8')).toBe(sentinel);
        const stagedFiles = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.bundle.'));
        expect(stagedFiles).toEqual([]);
      }
    }

    // Legitimate filename containing '..' inside a path segment remains allowed
    fs.writeFileSync(path.join(tmpDir, 'src', 'styles', '01..double.css'), '/* ok */\n', 'utf8');
    fs.writeFileSync(indexPath, `${originalIndex}\n<!-- @include styles/01..double.css -->\n`, 'utf8');
    const okResult = spawnSync('/bin/bash', [tmpScript], { encoding: 'utf8' });
    expect(okResult.status).toBe(0);
    expect(fs.readFileSync(tmpHtml, 'utf8')).toContain('/* ok */');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}, 20000);

test('tools/bundle.sh strips CRLF from src/index.html and expands @include directives cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bundle-crlf-'));
  try {
    copyBundleWorkspace(tmpDir);
    const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
    const tmpHtml = path.join(tmpDir, '想法画布.html');
    const expectedHtml = fs.readFileSync(tmpHtml, 'utf8');
    const indexPath = path.join(tmpDir, 'src', 'index.html');
    const lfIndex = fs.readFileSync(indexPath, 'utf8');
    const crlfIndex = lfIndex.replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(indexPath, crlfIndex, 'utf8');

    const checkRes = spawnSync('/bin/bash', [tmpScript, '--check'], { encoding: 'utf8' });
    expect(checkRes.stderr).toBe('');
    expect(checkRes.status).toBe(0);

    fs.writeFileSync(tmpHtml, 'stale\n', 'utf8');
    const buildRes = spawnSync('/bin/bash', [tmpScript], { encoding: 'utf8' });
    expect(buildRes.stderr).toBe('');
    expect(buildRes.status).toBe(0);
    const actualHtml = fs.readFileSync(tmpHtml, 'utf8');
    expect(actualHtml).toBe(expectedHtml);
    expect(actualHtml).not.toContain('<!-- @include ');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tools/bundle.sh blocks @include symlinks escaping src/ and broken symlinks while allowing in-src symlinks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bundle-sym-'));
  try {
    copyBundleWorkspace(tmpDir);
    const tmpScript = path.join(tmpDir, 'tools', 'bundle.sh');
    const tmpHtml = path.join(tmpDir, '想法画布.html');
    const sentinel = 'untouched-symlink-sentinel\n';
    fs.writeFileSync(tmpHtml, sentinel, 'utf8');

    const outsideSecret = path.join(tmpDir, 'outside-secret.txt');
    fs.writeFileSync(outsideSecret, 'SECRET_OUTSIDE_SRC\n', 'utf8');
    const stylesDir = path.join(tmpDir, 'src', 'styles');
    fs.symlinkSync(outsideSecret, path.join(stylesDir, 'escape-file.css'));
    fs.symlinkSync(tmpDir, path.join(stylesDir, 'escape-dir'));
    fs.symlinkSync(path.join(tmpDir, 'does-not-exist.txt'), path.join(stylesDir, 'broken-link.css'));
    fs.symlinkSync('loop.css', path.join(stylesDir, 'loop.css'));
    fs.symlinkSync(path.join(stylesDir, '01-tokens.css'), path.join(stylesDir, 'internal-alias.css'));

    const indexPath = path.join(tmpDir, 'src', 'index.html');
    const originalIndex = fs.readFileSync(indexPath, 'utf8');

    for (const badInclude of [
      'styles/escape-file.css',
      'styles/escape-dir/outside-secret.txt',
      'styles/broken-link.css',
      'styles/loop.css',
      'styles',
    ]) {
      fs.writeFileSync(indexPath, `${originalIndex}\n<!-- @include ${badInclude} -->\n`, 'utf8');
      for (const args of [[], ['--check']]) {
        const result = spawnSync('/bin/bash', [tmpScript, ...args], { encoding: 'utf8' });
        expect(result.status).not.toBe(0);
        expect(result.stderr.trim().length).toBeGreaterThan(0);
        expect(fs.readFileSync(tmpHtml, 'utf8')).toBe(sentinel);
        const stagedFiles = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.bundle.'));
        expect(stagedFiles).toEqual([]);
      }
    }

    // Legitimate symlink whose resolved target remains a regular file inside src/ is allowed
    fs.writeFileSync(indexPath, `${originalIndex}\n<!-- @include styles/internal-alias.css -->\n`, 'utf8');
    const okResult = spawnSync('/bin/bash', [tmpScript], { encoding: 'utf8' });
    expect(okResult.stderr).toBe('');
    expect(okResult.status).toBe(0);
    expect(fs.readFileSync(tmpHtml, 'utf8')).not.toContain('SECRET_OUTSIDE_SRC');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}, 20000);
