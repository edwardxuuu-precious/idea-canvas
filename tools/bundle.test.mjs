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
});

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
});
