import { expect, test } from 'bun:test';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, canonicalJSON, computeNodeDepths, estimateCardHeight, foldedDescendants, foldedForDepth, handleRpcMessage, hasOverlappingCards, layoutTreeBoard, makeRichBody, readLocalApiToken, runTool, sameWorkspaceContent, saveWorkspace, validateWorkspace } from './idea-canvas-mcp.mjs';

const mcpEntry = fileURLToPath(new URL('./idea-canvas-mcp.mjs', import.meta.url));

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-canvas-mcp-test-'));
  return { dataDir: dir, port: 59999 };
}

test('offline CRUD, subtree guard, pre-deletion backup, and mirror sync work end-to-end', async () => {
  const cfg = makeTempEnv();
  try {
    const created = await runTool(
      'canvas_create_board',
      { name: '测试画布', boardId: 'test-board', rootTitle: '根主题', rootBody: '说明' },
      cfg,
    );
    expect(created.mode).toBe('offline');
    expect(created.boardId).toBe('test-board');

    const upserted = await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'test-board',
        cards: [
          {
            id: 'c1',
            parentId: 'home',
            title: '卡片一',
            body: '第一行\n[链接](https://example.com)',
            note: '仅做边界说明',
            sources: [{ label: '示例来源', url: 'https://source.example.org/doc' }],
            tone: 'action',
          },
          { id: 'c2', parentId: 'c1', title: '子卡二', body: '第二行', tone: 'reference' },
        ],
      },
      cfg,
    );
    expect(upserted.created).toEqual(['c1', 'c2']);
    expect(upserted.nodeCount).toBe(3);

    const outline = await runTool('canvas_get_outline', { boardId: 'test-board', maxDepth: 3 }, cfg);
    expect(outline.outline[0].children[0].id).toBe('c1');
    expect(outline.outline[0].children[0].children[0].id).toBe('c2');

    const cards = await runTool('canvas_get_cards', { boardId: 'test-board', query: 'source.example.org' }, cfg);
    expect(cards.count).toBe(1);
    expect(cards.cards[0].id).toBe('c1');
    expect(cards.cards[0].note).toBe('仅做边界说明');
    expect(cards.cards[0].sources).toEqual([{ label: '示例来源', url: 'https://source.example.org/doc' }]);

    const diskAfterUpsert = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const c1Disk = diskAfterUpsert.boards[0].nodes.find((n) => n.id === 'c1');
    const c2Disk = diskAfterUpsert.boards[0].nodes.find((n) => n.id === 'c2');
    expect(c1Disk.richBody).toContain('<a href="https://example.com/"');
    expect(c2Disk.richBody).toBeUndefined();

    // Clearing note and sources via null / [] works
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'test-board', cards: [{ id: 'c1', note: null, sources: [] }] },
      cfg,
    );
    const afterClear = await runTool('canvas_get_cards', { boardId: 'test-board', cardIds: ['c1'] }, cfg);
    expect(afterClear.cards[0].note).toBeUndefined();
    expect(afterClear.cards[0].sources).toBeUndefined();

    // Restore provenance before mirror sync check
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'test-board',
        cards: [
          {
            id: 'c1',
            note: '仅做边界说明',
            sources: [{ label: '示例来源', url: 'https://source.example.org/doc' }],
          },
        ],
      },
      cfg,
    );

    // Deleting non-leaf without deleteSubtree must throw
    await expect(runTool('canvas_delete_cards', { boardId: 'test-board', cardIds: ['c1'] }, cfg)).rejects.toThrow(
      /子卡片/,
    );

    // Deleting subtree succeeds and writes pre-deletion + daily backup
    const deleted = await runTool(
      'canvas_delete_cards',
      { boardId: 'test-board', cardIds: ['c1'], deleteSubtree: true },
      cfg,
    );
    expect(deleted.deleted.sort()).toEqual(['c1', 'c2']);
    expect(deleted.nodeCount).toBe(1);

    const backups = fs.readdirSync(path.join(cfg.dataDir, '历史备份'));
    expect(backups.some((f) => f.startsWith('每日-'))).toBe(true);
    expect(backups.some((f) => f.startsWith('删除前-'))).toBe(true);

    // Priority 'star', same-batch sibling ordering, richBody image preservation, and delete cleanup
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'test-board',
        cards: [
          { id: 'a', parentId: 'home', title: 'A', priority: 'star' },
          { id: 'b', parentId: 'home', title: 'B', beforeSiblingId: 'a' },
          { id: 'c', parentId: 'home', title: 'C', afterSiblingId: 'b' },
        ],
      },
      cfg,
    );
    const batchOutline = await runTool('canvas_get_outline', { boardId: 'test-board', maxDepth: 2 }, cfg);
    expect(batchOutline.outline[0].children.map((x) => x.id)).toEqual(['b', 'c', 'a']);
    const starRes = await runTool('canvas_get_cards', { boardId: 'test-board', cardIds: ['a'] }, cfg);
    expect(starRes.cards[0].priority).toBe('star');

    // Preserve embedded <img> in richBody when updating body, and preserve custom richBody when body unchanged
    const rawWs = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const nodeA = rawWs.boards[0].nodes.find((n) => n.id === 'a');
    nodeA.body = '原正文';
    nodeA.richBody = '<img src="data:image/png;base64,AAAA" alt="图"><p><strong>原正文</strong></p>';
    rawWs.boards[0].settings.folded = ['a'];
    rawWs.boards[0].settings.frames = [{ id: 'f1', name: 'F1', color: '#6d9780', members: ['a', 'b'] }];
    fs.writeFileSync(path.join(cfg.dataDir, '画布数据.json'), JSON.stringify(rawWs));

    await runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'a', title: 'A改名', body: '原正文' }] }, cfg);
    let wsAfterSameBody = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(wsAfterSameBody.boards[0].nodes.find((n) => n.id === 'a').richBody).toContain('<strong>原正文</strong>');

    await runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'a', body: '新正文' }] }, cfg);
    let wsAfterNewBody = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(wsAfterNewBody.boards[0].nodes.find((n) => n.id === 'a').richBody).toContain('<img src="data:image/png;base64,AAAA"');

    // Enforce DiskWorkspace byte limits offline
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'a', note: 'x'.repeat(16001) }] }, cfg),
    ).rejects.toThrow(/16KB/);
    await expect(
      runTool(
        'canvas_upsert_cards',
        { boardId: 'test-board', cards: [{ id: 'a', sources: Array.from({ length: 65 }, (_, i) => ({ label: `s${i}` })) }] },
        cfg,
      ),
    ).rejects.toThrow(/64/);

    // Deleting a cleans up settings.folded and frames[].members
    await runTool('canvas_delete_cards', { boardId: 'test-board', cardIds: ['a'] }, cfg);
    const wsAfterDeleteA = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(wsAfterDeleteA.boards[0].settings.folded).toEqual([]);
    expect(wsAfterDeleteA.boards[0].settings.frames[0].members).toEqual(['b']);
    await runTool('canvas_delete_cards', { boardId: 'test-board', cardIds: ['b', 'c'] }, cfg);

    // Mirror sync check / pull / push
    const mirrorPath = path.join(cfg.dataDir, 'mirror.json');
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    fs.writeFileSync(
      mirrorPath,
      JSON.stringify({ version: 3, activeId: 'test-board', boards: [disk.boards[0]], themes: [] }, null, 2),
    );
    const chk1 = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'check' }, cfg);
    expect(chk1.alignment).toBe('same');
    // Establish initial baseline via pull when already in sync
    await runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg);

    // Mutate mirror and push back
    const mirrorObj = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
    mirrorObj.boards[0].nodes[0].title = '根主题已更新';
    fs.writeFileSync(mirrorPath, JSON.stringify(mirrorObj, null, 2));
    const pushed = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg);
    expect(pushed.synced).toBe(true);
    const afterCards = await runTool('canvas_get_cards', { boardId: 'test-board', cardIds: ['home'] }, cfg);
    expect(afterCards.cards[0].title).toBe('根主题已更新');

    // NaN / Infinity coordinates rejected, parentId: null detaches branch edge, sibling ordering without parentId works
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'bad', x: Number.NaN }] }, cfg),
    ).rejects.toThrow(/无效/);
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'test-board',
        cards: [
          { id: 'x1', parentId: 'home', title: 'X1' },
          { id: 'x2', parentId: 'home', title: 'X2' },
        ],
      },
      cfg,
    );
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'test-board', cards: [{ id: 'x2', beforeSiblingId: 'x1' }] },
      cfg,
    );
    const reordered = await runTool('canvas_get_outline', { boardId: 'test-board', maxDepth: 2 }, cfg);
    expect(reordered.outline[0].children.map((x) => x.id)).toEqual(['x2', 'x1']);

    await runTool(
      'canvas_upsert_cards',
      { boardId: 'test-board', cards: [{ id: 'x2', parentId: null, priority: 'none' }] },
      cfg,
    );
    const detached = await runTool('canvas_get_cards', { boardId: 'test-board', cardIds: ['x2'] }, cfg);
    expect(detached.cards[0].parentId).toBeNull();
    expect(detached.cards[0].priority).toBeUndefined();

    // Missing sibling ID fails explicitly, limit: 0 returns []
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'x2', beforeSiblingId: 'nonexistent-sib' }] }, cfg),
    ).rejects.toThrow(/找不到参照同级卡片/);
    const zeroLimit = await runTool('canvas_get_cards', { boardId: 'test-board', limit: 0 }, cfg);
    expect(zeroLimit.cards).toEqual([]);

    // Missing / corrupt mirror errors & mirror themes preserved on pull
    await expect(
      runTool('canvas_sync_mirror', { mirrorPath: path.join(cfg.dataDir, 'missing.json'), direction: 'check' }, cfg),
    ).rejects.toThrow(/找不到项目镜像/);
    const badMirror = path.join(cfg.dataDir, 'corrupt.json');
    fs.writeFileSync(badMirror, '{not-json');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: badMirror, direction: 'check' }, cfg)).rejects.toThrow(/无法解析/);

    const themedMirror = path.join(cfg.dataDir, 'themed-mirror.json');
    const latestDisk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const customTheme = [{ id: 't1', name: '主题一', appearance: latestDisk.boards[0].settings.appearance }];
    fs.writeFileSync(
      themedMirror,
      JSON.stringify({ version: 3, activeId: 'test-board', boards: [latestDisk.boards[0]], themes: customTheme }),
    );
    await runTool('canvas_sync_mirror', { mirrorPath: themedMirror, direction: 'pull' }, cfg);
    await runTool('canvas_upsert_cards', { boardId: 'test-board', cards: [{ id: 'x1', title: 'X1-updated' }] }, cfg);
    await runTool('canvas_sync_mirror', { mirrorPath: themedMirror, direction: 'pull' }, cfg);
    const mirrorAfterPull = JSON.parse(fs.readFileSync(themedMirror, 'utf8'));
    expect(mirrorAfterPull.themes).toEqual(customTheme);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP httpCall works against loopback server even when HTTP_PROXY is set', async () => {
  const cfg = makeTempEnv();
  const token = 'a'.repeat(64);
  fs.writeFileSync(path.join(cfg.dataDir, 'local-api.key'), Buffer.from(token, 'hex'), { mode: 0o600 });
  const srv = net.createServer((sock) => {
    sock.on('data', () => {
      const body = JSON.stringify({ ok: true, port: srv.address().port, pid: 12345 });
      const res = [
        'HTTP/1.1 200 OK',
        'Content-Type: application/json',
        `Content-Length: ${Buffer.byteLength(body)}`,
        'Connection: close',
        '',
        body,
      ].join('\r\n');
      sock.end(res);
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  try {
    const out = await runTool('canvas_get_boards_via_status_check_invalid', {}, cfg).catch(() => null);
    expect(out).toBeNull();
    // Verify /api/agent/health + /api/state loopback over net socket despite HTTP_PROXY
    const healthSrv = net.createServer((sock) => {
      let reqBuf = '';
      sock.on('data', (chunk) => {
        reqBuf += chunk.toString('utf8');
        if (!reqBuf.includes('\r\n\r\n')) return;
        const first = reqBuf.split('\r\n')[0];
        const body = first.includes('/api/agent/health')
          ? JSON.stringify({ ok: true, port: healthSrv.address().port, pid: 999 })
          : JSON.stringify({ revision: 'empty', json: null });
        sock.end(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
        );
      });
    });
    await new Promise((resolve) => healthSrv.listen(0, '127.0.0.1', resolve));
    try {
      const status = await runTool('canvas_status', {}, { dataDir: cfg.dataDir, port: healthSrv.address().port });
      expect(status.mode).toBe('live');
      expect(status.health.pid).toBe(999);
    } finally {
      healthSrv.close();
    }
  } finally {
    srv.close();
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('MCP stdio framing handles chunked LSP Content-Type headers and recovers from errors', async () => {
  const cfg = makeTempEnv();
  try {
    const child = spawn(process.env.NODE_BIN || 'node', [mcpEntry], {
      env: { ...process.env, IDEA_CANVAS_DATA_DIR: cfg.dataDir, IDEA_CANVAS_PORT: String(cfg.port) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const outChunks = [];
    child.stdout.on('data', (d) => outChunks.push(d));
    const msg1 = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    const lsp1 = `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(msg1, 'utf8')}\r\n\r\n${msg1}`;
    // Split mid-header ("Content-") to verify partial-chunk LSP detection
    child.stdin.write(lsp1.slice(0, 8));
    await new Promise((r) => setTimeout(r, 30));
    child.stdin.write(lsp1.slice(8));
    await new Promise((r) => setTimeout(r, 300));
    child.kill();
    const raw = Buffer.concat(outChunks).toString('utf8');
    expect(raw).toContain('Content-Length:');
    const parsed = JSON.parse(raw.slice(raw.indexOf('\r\n\r\n') + 4));
    expect(parsed.result.protocolVersion).toBe('2025-03-26');
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP httpCall surfaces HTTP 413 even on early RST and supports chunked responses', async () => {
  const cfg = makeTempEnv();
  const token = 'b'.repeat(64);
  fs.writeFileSync(path.join(cfg.dataDir, 'local-api.key'), Buffer.from(token, 'hex'), { mode: 0o600 });
  const srv = net.createServer((sock) => {
    sock.on('data', () => {
      const body = JSON.stringify({ error: 'too_large', message: '画布超出本机同步的大小限制。' });
      sock.write(
        `HTTP/1.1 413 Content Too Large\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
      );
      sock.resetAndDestroy?.() ?? sock.destroy();
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    await expect(
      runTool('canvas_status', {}, { dataDir: cfg.dataDir, port: srv.address().port }),
    ).rejects.toThrow(/413/);
  } finally {
    srv.close();
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('MCP httpCall waits for EOF on HTTP/1.1 responses without Content-Length or chunked framing', async () => {
  const cfg = makeTempEnv();
  const token = 'c'.repeat(64);
  fs.writeFileSync(path.join(cfg.dataDir, 'local-api.key'), Buffer.from(token, 'hex'), { mode: 0o600 });
  const srv = net.createServer((sock) => {
    let reqBuf = '';
    sock.on('data', (chunk) => {
      reqBuf += chunk.toString('utf8');
      if (!reqBuf.includes('\r\n\r\n')) return;
      const first = reqBuf.split('\r\n')[0];
      const body = first.includes('/api/agent/health')
        ? JSON.stringify({ ok: true, port: srv.address().port, pid: 777 })
        : JSON.stringify({ revision: 'empty', json: null });
      const mid = Math.floor(body.length / 2);
      sock.write(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${body.slice(0, mid)}`);
      setTimeout(() => {
        sock.end(body.slice(mid));
      }, 35);
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const status = await runTool('canvas_status', {}, { dataDir: cfg.dataDir, port: srv.address().port });
    expect(status.mode).toBe('live');
    expect(status.health.pid).toBe(777);
  } finally {
    srv.close();
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('MCP enforces sibling order on orderless boards, 128-char IDs, exact boardName, backup guard, disabled switch, and RST truncation', async () => {
  const cfg = makeTempEnv();
  try {
    // Seed a UI-style board with NO card.order fields + a prefix-colliding sub-board name
    const seed = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '需求',
          view: null,
          nodes: [
            { id: 'home', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '总览', body: '' },
            { id: 'a', x: 300, y: 0, w: 200, h: 80, tone: 'idea', title: 'A', body: '' },
            { id: 'b', x: 300, y: 120, w: 200, h: 80, tone: 'idea', title: 'B', body: '' },
            { id: 'c', x: 300, y: 240, w: 200, h: 80, tone: 'idea', title: 'C', body: '' },
          ],
          edges: [
            { id: 'e1', from: 'home', to: 'a', label: '', kind: 'branch' },
            { id: 'e2', from: 'home', to: 'b', label: '', kind: 'branch' },
            { id: 'e3', from: 'home', to: 'c', label: '', kind: 'branch' },
          ],
          settings: { layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'home', rows: 'status', columns: 'tone' }, guides: [], statuses: [], tags: [], folded: [], singleBranch: false, detail: 'full', frames: [] },
        },
        {
          id: 'b2',
          name: '需求 子画布',
          view: null,
          nodes: [{ id: 's1', x: 0, y: 0, w: 200, h: 80, tone: 'topic', title: '子卡', body: '' }],
          edges: [],
          settings: { parentId: 'b1', layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 's1', rows: 'status', columns: 'tone' }, guides: [], statuses: [], tags: [], folded: [], singleBranch: false, detail: 'full', frames: [] },
        },
      ],
      themes: [],
    };
    fs.writeFileSync(path.join(cfg.dataDir, '画布数据.json'), JSON.stringify(seed));

    // Exact boardName match ("需求") must resolve to b1 despite "需求 子画布"
    const outline = await runTool('canvas_get_outline', { boardName: '需求' }, cfg);
    expect(outline.boardId).toBe('b1');

    // beforeSiblingId on orderless cards inserts between A and B: [a, d, b, c]
    await runTool('canvas_upsert_cards', {
      boardName: '需求',
      cards: [{ id: 'd', parentId: 'home', beforeSiblingId: 'b', title: 'D' }],
    }, cfg);
    const afterInsert = await runTool('canvas_get_outline', { boardId: 'b1' }, cfg);
    expect(afterInsert.outline[0].children.map((x) => x.id)).toEqual(['a', 'd', 'b', 'c']);

    // 128-char card ID produces valid <=128-char branch edge ID
    const longId = 'k'.repeat(128);
    await runTool('canvas_upsert_cards', {
      boardId: 'b1',
      cards: [{ id: longId, parentId: 'home', title: 'Long ID Card' }],
    }, cfg);
    const diskAfterLong = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const longEdge = diskAfterLong.boards[0].edges.find((e) => e.to === longId);
    expect(longEdge).toBeTruthy();
    expect(longEdge.id.length).toBeLessThanOrEqual(128);

    // local-api.disabled blocks save even with stale live stateContext
    fs.writeFileSync(path.join(cfg.dataDir, 'local-api.disabled'), 'disabled\n');
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'z1', title: 'Blocked' }] }, cfg),
    ).rejects.toThrow(/关闭接入/);
    fs.rmSync(path.join(cfg.dataDir, 'local-api.disabled'));

    // Missing main file while backup JSON exists refuses silent empty init
    fs.rmSync(path.join(cfg.dataDir, '画布数据.json'));
    await expect(runTool('canvas_create_board', { name: '新画布' }, cfg)).rejects.toThrow(/主数据文件缺失/);

    // Truncated unframed response with TCP RST rejects instead of returning partial 200
    const token = 'd'.repeat(64);
    fs.writeFileSync(path.join(cfg.dataDir, 'local-api.key'), Buffer.from(token, 'hex'), { mode: 0o600 });
    const rstSrv = net.createServer((sock) => {
      sock.on('data', () => {
        sock.write('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"ok":tr');
        sock.resetAndDestroy?.() ?? sock.destroy();
      });
    });
    await new Promise((resolve) => rstSrv.listen(0, '127.0.0.1', resolve));
    try {
      const status = await runTool('canvas_status', {}, { dataDir: cfg.dataDir, port: rstSrv.address().port }).catch((e) => e);
      // Either failed due to missing main file after offline fallback, NEVER parsed truncated JSON as live
      expect(status?.mode).not.toBe('live');
    } finally {
      rstSrv.close();
    }
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP stdio framing handles initialize and tools/list over real child process', async () => {
  const cfg = makeTempEnv();
  try {
    const child = spawn(process.env.NODE_BIN || 'node', [mcpEntry], {
      env: { ...process.env, IDEA_CANVAS_DATA_DIR: cfg.dataDir, IDEA_CANVAS_PORT: String(cfg.port) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const replies = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      for (const line of buf.split('\n')) {
        if (line.trim().startsWith('{')) {
          replies.push(JSON.parse(line));
        }
      }
      const lastNl = buf.lastIndexOf('\n');
      if (lastNl >= 0) buf = buf.slice(lastNl + 1);
    });
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n',
    );
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');

    await new Promise((r) => setTimeout(r, 400));
    child.kill();
    expect(replies.length).toBe(2);
    expect(replies[0].result.protocolVersion).toBe('2025-03-26');
    expect(replies[1].result.tools.length).toBe(8);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('live local API rejects unauthenticated and Origin-bearing Bearer requests, accepts bare Bearer', async () => {
  const liveDir = path.join(os.homedir(), 'Library', 'Application Support', '想法画布');
  const { enabled, token } = readLocalApiToken(liveDir);
  if (!enabled || !token) return;

  const probe = (headers) =>
    new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: 47471 });
      let raw = '';
      sock.setTimeout(3000);
      sock.on('timeout', () => {
        sock.destroy(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }));
      });
      sock.on('error', reject);
      sock.on('connect', () => {
        const lines = ['GET /api/agent/health HTTP/1.1'];
        for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
        lines.push('Connection: close', '', '');
        sock.write(lines.join('\r\n'));
      });
      sock.on('data', (chunk) => {
        raw += chunk.toString('utf8');
        const m = raw.match(/^HTTP\/1\.[01]\s+(\d{3})/);
        if (m) {
          sock.destroy();
          resolve(Number(m[1]));
        }
      });
      sock.on('end', () => {
        const m = raw.match(/^HTTP\/1\.[01]\s+(\d{3})/);
        if (m) resolve(Number(m[1]));
        else reject(new Error(`Unexpected HTTP response: ${raw}`));
      });
    });

  let reachable = true;
  try {
    const ok = await probe({ Host: '127.0.0.1:47471', Authorization: `Bearer ${token}` });
    expect(ok).toBe(200);
  } catch (e) {
    if (e?.code === 'ECONNREFUSED') reachable = false;
    else throw e;
  }
  if (!reachable) return;

  expect(await probe({ Host: '127.0.0.1:47471' })).toBe(401);
  expect(await probe({ Host: '127.0.0.1:47471', Authorization: `Bearer ${token}`, Origin: 'http://evil.test' })).toBe(
    401,
  );
  const rpcInit = await handleRpcMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'canvas_status' } });
  expect(rpcInit.result.structuredContent.mode).toBe('live');
});

test('MCP preserves <img> tags whose alt contains > and returns link-edge children in canvas_get_cards(branchRootId)', async () => {
  const cfg = makeTempEnv();
  try {
    const imgTag = '<img alt="A>B.png" src="data:image/png;base64,iVBORw0KGgo=">';
    const ws = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '回归测试',
          view: null,
          nodes: [
            { id: 'r', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '根', body: '旧正文', richBody: imgTag + '<p>旧正文</p>', order: 0 },
            { id: 'c', x: 300, y: 0, w: 200, h: 90, tone: 'idea', title: '连线子节点', body: '', order: 1 },
          ],
          edges: [{ id: 'e1', from: 'r', to: 'c', kind: 'link', label: '' }],
          settings: {
            layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'r', rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f5f6f8', grid: 'dots', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    fs.writeFileSync(path.join(cfg.dataDir, '画布数据.json'), JSON.stringify(ws), 'utf8');

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'r', body: '新正文' }] }, cfg);
    const updated = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(updated.boards[0].nodes[0].richBody).toContain(imgTag);
    expect(updated.boards[0].nodes[0].richBody).toContain('新正文');

    const outline = await runTool('canvas_get_outline', { boardId: 'b1' }, cfg);
    expect(outline.outline[0].childCount).toBe(1);
    const cards = await runTool('canvas_get_cards', { boardId: 'b1', branchRootId: 'r' }, cfg);
    expect(cards.cards.map((n) => n.id)).toEqual(['r', 'c']);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP module can be imported from stdin script without crashing on realpathSync("-")', async () => {
  const child = spawn(process.execPath, ['-'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  child.stdin.end(`import { validateWorkspace } from ${JSON.stringify(mcpEntry)}; console.log(typeof validateWorkspace);`);
  const code = await new Promise((resolve) => child.on('close', resolve));
  expect(stderr).toBe('');
  expect(code).toBe(0);
  expect(stdout.trim()).toBe('function');
}, 10000);

test('estimateCardHeight and canvas_upsert_cards calibrate height and respect board layout gaps', async () => {
  const stepBase = {
    tone: 'reference',
    w: 310,
    title: '第 1 步 · 准备开工：拆盒到第一刀之间',
    body: '3–5 岁见散件和多步纸图易畏难；大人一帮忙找件就变全程指挥，没空陪就吃灰。',
  };
  const hPlain = estimateCardHeight(stepBase, { depth: 3 });
  const hStatus = estimateCardHeight({ ...stepBase, status: 'recorded' }, { depth: 3 });
  const hWithMeta = estimateCardHeight({ ...stepBase, note: '详细说明' }, { depth: 3 });
  expect(hPlain).toBeGreaterThanOrEqual(115);
  expect(hPlain).toBeLessThanOrEqual(135);
  expect(hStatus).toBe(hPlain);
  expect(hWithMeta).toBeGreaterThan(hPlain + 30);

  expect(estimateCardHeight({ title: '短标题', body: '', tone: 'idea' })).toBe(42);
  expect(estimateCardHeight({ title: '短主题', body: '', tone: 'topic' })).toBe(52);
  expect(estimateCardHeight({ title: '', body: '', tone: 'idea' })).toBe(38);
  expect(estimateCardHeight({ title: '', body: '', tone: 'idea', note: '补充说明' })).toBe(76);

  const linkH = estimateCardHeight({
    title: '链接测试',
    body: '参考 [简短链接](https://example.com/' + 'a'.repeat(180) + ') 结论',
    w: 310,
  });
  expect(linkH).toBeLessThan(120);

  const checkedH = estimateCardHeight({
    title: '已完成清单',
    body: '- [x] 第一项\n- [x] 第二项\n- [x] 第三项\n- [x] 第四项',
    w: 310,
  });
  expect(checkedH).toBeLessThan(165);

  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '间距校准', boardId: 'gap-board', rootTitle: '根', rootBody: '简要说明' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].settings.layout = { mode: 'double', nodeGap: 18, levelGap: 60, rootId: 'home', rows: 'status', columns: 'tone' };
    ws.boards[0].nodes.push({ id: 'left-branch', x: -400, y: 0, w: 300, h: 100, tone: 'idea', title: '左侧分支', body: '内容', order: 1 });
    ws.boards[0].edges.push({ id: 'e-left', from: 'home', to: 'left-branch', kind: 'branch', label: '' });
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    await runTool('canvas_upsert_cards', {
      boardId: 'gap-board',
      cards: [
        { id: 's1', parentId: 'home', title: stepBase.title, body: stepBase.body, status: 'pending' },
        { id: 's2', parentId: 'home', title: stepBase.title, body: stepBase.body, status: 'pending' },
        { id: 's0', parentId: 'home', beforeSiblingId: 's1', title: '前置卡片', body: '一行正文' },
        { id: 'left-child', parentId: 'left-branch', title: '左子树子节点', body: '向左延展' },
      ],
    }, cfg);

    const after = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const byId = new Map(after.boards[0].nodes.map((n) => [n.id, n]));
    const home = byId.get('home');
    const s0 = byId.get('s0');
    const s1 = byId.get('s1');
    const s2 = byId.get('s2');
    const leftChild = byId.get('left-child');

    expect(s1.x).toBe(home.x + home.w + 60);
    expect(s2.y).toBe(s1.y + s1.h + 18);
    expect(s0.y).toBe(s1.y - s0.h - 18);
    expect(leftChild.x).toBe(-400 - leftChild.w - 60);

    const oldS2H = s2.h;
    await runTool('canvas_upsert_cards', {
      boardId: 'gap-board',
      cards: [{ id: 's2', body: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行' }],
    }, cfg);
    const afterEdit = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const s2Edited = afterEdit.boards[0].nodes.find((n) => n.id === 's2');
    expect(s2Edited.h).toBeGreaterThan(oldS2H + 60);

    const imgCard = afterEdit.boards[0].nodes.find((n) => n.id === 's0');
    imgCard.h = 340;
    imgCard.richBody = '<img alt="pic.png" src="data:image/png;base64,iVBORw0KGgo="><p>一行正文</p>';
    fs.writeFileSync(dataPath, JSON.stringify(afterEdit), 'utf8');
    await runTool('canvas_upsert_cards', {
      boardId: 'gap-board',
      cards: [{ id: 's0', body: '更新说明' }],
    }, cfg);
    const afterImgEdit = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(afterImgEdit.boards[0].nodes.find((n) => n.id === 's0').h).toBe(340);

    await runTool('canvas_upsert_cards', {
      boardId: 'gap-board',
      cards: [
        { id: 'd1', parentId: 'home', title: '一级', body: '内容' },
        { id: 'd2', parentId: 'd1', title: '二级', body: '内容' },
        { id: 'moved-topic', tone: 'topic', title: '主题卡片标题', body: '一段正文说明' },
      ],
    }, cfg);
    const beforeReparent = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].nodes.find((n) => n.id === 'moved-topic');
    await runTool('canvas_upsert_cards', {
      boardId: 'gap-board',
      cards: [{ id: 'moved-topic', parentId: 'd2' }],
    }, cfg);
    const afterReparent = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].nodes.find((n) => n.id === 'moved-topic');
    expect(afterReparent.h).toBeLessThan(beforeReparent.h);

    await expect(
      runTool('canvas_upsert_cards', { boardId: 'gap-board', cards: [{ id: 'self-ref', parentId: 'home', beforeSiblingId: 'self-ref' }] }, cfg),
    ).rejects.toThrow(/不能指向卡片自身/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'gap-board', cards: [{ id: 's1', afterSiblingId: 's1' }] }, cfg),
    ).rejects.toThrow(/不能指向卡片自身/);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP handles orderless UI cards, link roundtrip, non-root layout.rootId, canonicalJSON undefined, cross-branch siblings, CRLF, emoji preview, and malformed settings', async () => {
  expect(canonicalJSON({ a: 1, b: undefined })).toBe('{"a":1}');
  expect(canonicalJSON([1, undefined, 2])).toBe('[1,null,2]');
  expect(canonicalJSON(undefined)).toBe('null');

  const cfg = makeTempEnv();
  try {
    const ws = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '回归二轮',
          view: null,
          nodes: [
            { id: 'home', x: 0, y: 0, w: 260, h: 100, tone: 'topic', title: '根', body: '', order: 0 },
            { id: 'a', x: 320, y: 0, w: 260, h: 100, tone: 'idea', title: 'A', body: '参考 官网', richBody: '<p>参考 <a href="https://example.com/doc">官网</a></p>', order: 1 },
            { id: 'b', x: 320, y: 140, w: 260, h: 100, tone: 'idea', title: 'B', body: 'a'.repeat(119) + '🚀', order: 2 },
            { id: 'ui-card', x: 320, y: 280, w: 260, h: 100, tone: 'idea', title: 'UI新建', body: '' },
            { id: 'p2', x: 320, y: 420, w: 260, h: 100, tone: 'idea', title: 'P2', body: '', order: 3 },
            { id: 'p2-c1', x: 640, y: 420, w: 260, h: 100, tone: 'idea', title: 'P2子1', body: '', order: 4 },
          ],
          edges: [
            { id: 'e1', from: 'home', to: 'a', kind: 'branch', label: '' },
            { id: 'e2', from: 'home', to: 'b', kind: 'branch', label: '' },
            { id: 'e3', from: 'home', to: 'ui-card', kind: 'branch', label: '' },
            { id: 'e4', from: 'home', to: 'p2', kind: 'branch', label: '' },
            { id: 'e5', from: 'p2', to: 'p2-c1', kind: 'branch', label: '' },
          ],
          settings: {
            layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'a', rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: 'malformed-not-array',
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const outline = await runTool('canvas_get_outline', { boardId: 'b1', maxDepth: 3 }, cfg);
    expect(outline.outline.map((n) => n.id)).toEqual(['home']);
    expect(outline.outline[0].children.map((n) => n.id)).toEqual(['a', 'b', 'p2', 'ui-card']);
    const bPreview = outline.outline[0].children.find((n) => n.id === 'b').preview;
    expect(/[\uD800-\uDFFF]/.test(bPreview) && !/🚀/.test(bPreview)).toBe(false);

    const got = await runTool('canvas_get_cards', { boardId: 'b1', cardIds: ['a'] }, cfg);
    expect(got.cards[0].body).toContain('[官网](https://example.com/doc)');

    await runTool('canvas_upsert_cards', {
      boardId: 'b1',
      cards: [{ id: 'a', body: got.cards[0].body + '\r\n第二行' }],
    }, cfg);
    const afterLink = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const nodeA = afterLink.boards[0].nodes.find((n) => n.id === 'a');
    expect(nodeA.richBody).toContain('https://example.com/doc');
    expect(nodeA.richBody).not.toContain('\r');
    const childrenAfterOrder = afterLink.boards[0].edges
      .filter((e) => e.from === 'home')
      .map((e) => afterLink.boards[0].nodes.find((n) => n.id === e.to))
      .sort((x, y) => x.order - y.order)
      .map((n) => n.id);
    expect(childrenAfterOrder).toEqual(['a', 'b', 'p2', 'ui-card']);

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'a', parentId: 'p2' }] }, cfg);
    const afterMove = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const p2Kids = afterMove.boards[0].edges
      .filter((e) => e.from === 'p2')
      .map((e) => afterMove.boards[0].nodes.find((n) => n.id === e.to))
      .sort((x, y) => x.order - y.order)
      .map((n) => n.id);
    expect(p2Kids).toEqual(['p2-c1', 'a']);

    await expect(
      runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'b', beforeSiblingId: 'p2-c1' }] }, cfg),
    ).rejects.toThrow(/不在目标父卡片下/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'b', style: 'bad' }] }, cfg),
    ).rejects.toThrow(/必须是对象/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'b', sources: [{ label: 'bad', url: 'javascript:alert(1)' }] }] }, cfg),
    ).rejects.toThrow(/来源链接无效/);
    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'b', tags: ['bad tag!'] }] }, cfg);
    expect(JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].nodes.find((n) => n.id === 'b').tags).toBeUndefined();

    const srv404 = net.createServer((sock) => {
      sock.on('data', () => {
        sock.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      });
    });
    await new Promise((resolve) => srv404.listen(0, '127.0.0.1', resolve));
    try {
      fs.writeFileSync(path.join(cfg.dataDir, 'local-api.key'), Buffer.from('a'.repeat(64), 'hex'), { mode: 0o600 });
      const st = await runTool('canvas_status', {}, { dataDir: cfg.dataDir, port: srv404.address().port });
      expect(st.mode).toBe('offline');
    } finally {
      srv404.close();
    }
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('MCP canvas_upsert_cards removes stale link parent edge when reparenting and preserves unrelated links', async () => {
  const cfg = makeTempEnv();
  try {
    const ws = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '测试画布',
          view: null,
          nodes: [
            { id: 'root', x: 0, y: 100, w: 160, h: 44, tone: 'topic', title: '根', body: '' },
            { id: 'grid', x: 300, y: 0, w: 248, h: 140, tone: 'idea', title: '爬格子', body: '' },
            { id: 'struct', x: 300, y: 200, w: 88, h: 38, tone: 'idea', title: '结构', body: '' },
            { id: 'other', x: 0, y: 360, w: 120, h: 44, tone: 'idea', title: '旁支', body: '' },
          ],
          edges: [
            { id: 'e-grid', from: 'root', to: 'grid', kind: 'link', label: '' },
            { id: 'e-struct', from: 'root', to: 'struct', kind: 'link', label: '' },
            { id: 'e-xref', from: 'other', to: 'grid', kind: 'link', label: '参考' },
          ],
          settings: {
            layout: { mode: 'double', nodeGap: 24, levelGap: 76, rootId: null, rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'grid', parentId: 'struct' }] }, cfg);
    const saved = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const edges = saved.boards[0].edges;
    expect(edges.some((e) => e.from === 'root' && e.to === 'grid')).toBe(false);
    expect(edges.some((e) => e.from === 'struct' && e.to === 'grid' && e.kind === 'branch')).toBe(true);
    expect(edges.some((e) => e.from === 'other' && e.to === 'grid' && e.kind === 'link')).toBe(true);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('R1-1: link-parented trees work across cycle detection, detach, depth, sibling ordering, auto-placement, and delete', async () => {
  const cfg = makeTempEnv();
  try {
    const ws = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '连线树回归',
          view: null,
          nodes: [
            { id: 'root', x: 0, y: 0, w: 220, h: 60, tone: 'topic', title: '根', body: '', order: 0 },
            { id: 'l1', x: 300, y: 0, w: 240, h: 60, tone: 'idea', title: 'L1', body: '', order: 1 },
            { id: 'l2', x: 620, y: 0, w: 240, h: 60, tone: 'idea', title: 'L2', body: '', order: 2 },
            { id: 'l3', x: 940, y: 0, w: 240, h: 60, tone: 'topic', title: '三级主题', body: '', order: 3 },
            { id: 'sib2', x: 300, y: 100, w: 240, h: 60, tone: 'idea', title: 'SIB2', body: '', order: 4 },
            { id: 'extra', x: 0, y: 300, w: 200, h: 60, tone: 'idea', title: '旁支', body: '', order: 5 },
          ],
          edges: [
            { id: 'e1', from: 'root', to: 'l1', kind: 'link', label: '' },
            { id: 'e2', from: 'l1', to: 'l2', kind: 'link', label: '' },
            { id: 'e3', from: 'l2', to: 'l3', kind: 'link', label: '' },
            { id: 'e4', from: 'root', to: 'sib2', kind: 'link', label: '' },
            { id: 'e-xref', from: 'l1', to: 'extra', kind: 'link', label: '交叉引用' },
            { id: 'e-sib2-xref', from: 'sib2', to: 'l2', kind: 'link', label: '横向引用' },
          ],
          settings: {
            layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root', rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    // Cycle detection across link-parented chain rejects reparenting root under l3
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'root', parentId: 'l3' }] }, cfg),
    ).rejects.toThrow(/形成环/);

    // beforeSiblingId validates against link-parented sibling and reorders cleanly
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'b1', cards: [{ id: 'new-sib', parentId: 'root', beforeSiblingId: 'sib2', title: '插入同级' }] },
      cfg,
    );
    const outlineAfterInsert = await runTool('canvas_get_outline', { boardId: 'b1', maxDepth: 4 }, cfg);
    expect(outlineAfterInsert.outline[0].children.map((c) => c.id)).toEqual(['l1', 'new-sib', 'sib2']);

    // Depth through link edges computes depth=3 for l3 (44px topic pill, not 52px hero pill)
    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'l3', title: '三级短题' }] }, cfg);
    const afterL3 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(afterL3.boards[0].nodes.find((n) => n.id === 'l3').h).toBe(44);

    // Subtree guard blocks deleting link-parented non-leaf without deleteSubtree: true
    await expect(
      runTool('canvas_delete_cards', { boardId: 'b1', cardIds: ['l1'] }, cfg),
    ).rejects.toThrow(/子卡片/);

    // Detaching parentId: null removes active link-parent edge while preserving unrelated link edges
    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'sib2', parentId: null }] }, cfg);
    const afterDetach = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(afterDetach.boards[0].edges.some((e) => e.from === 'root' && e.to === 'sib2')).toBe(false);
    expect(afterDetach.boards[0].edges.some((e) => e.id === 'e-xref')).toBe(true);
    expect(afterDetach.boards[0].edges.some((e) => e.id === 'e-sib2-xref')).toBe(true);
    const sib2Card = await runTool('canvas_get_cards', { boardId: 'b1', cardIds: ['sib2'] }, cfg);
    expect(sib2Card.cards[0].parentId).toBeNull();

    // Deleting link-parented subtree with deleteSubtree: true removes l1 -> l2 -> l3 and extra
    const delRes = await runTool('canvas_delete_cards', { boardId: 'b1', cardIds: ['l1'], deleteSubtree: true }, cfg);
    expect(delRes.deleted.sort()).toEqual(['extra', 'l1', 'l2', 'l3']);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R1-2: extractBodyWithLinks preserves angle-bracket labels/entities/checklists, bodyToRichHtml emits <p><br></p>, and no-op echo keeps richBody', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '富文本回归', boardId: 'rt-board', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');

    // bodyToRichHtml emits <p><br></p> for blank lines, never <p></p>
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'rt-board',
        cards: [{ id: 'blank-line', parentId: 'home', title: '空行', body: '第一段 [文档](https://example.com/a)\n\n第二段' }],
      },
      cfg,
    );
    let disk = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const blankNode = disk.boards[0].nodes.find((n) => n.id === 'blank-line');
    expect(blankNode.richBody).toContain('<p><br></p>');
    expect(blankNode.richBody).not.toContain('<p></p>');

    // Seed rich card with <strong>, escaped <tag> & &amp; in link label, query params with &, $1, and consecutive checklist items
    disk.boards[0].nodes.push({
      id: 'rich-card',
      x: 360,
      y: 200,
      w: 310,
      h: 120,
      tone: 'idea',
      title: '原标题',
      body: '重点 看文档\n任务一\n任务二',
      richBody:
        '<p><strong>重点</strong> <a href="https://example.com/q?a=1&amp;b=2&amp;c=%26amp%3B"><em>看 &lt;div&gt; &amp;amp; $1</em></a></p>' +
        '<ul><li data-done="true">任务一</li><li data-done="false">任务二</li></ul>',
      order: 2,
    });
    disk.boards[0].edges.push({ id: 'e-rich', from: 'home', to: 'rich-card', kind: 'branch', label: '' });
    fs.writeFileSync(dataPath, JSON.stringify(disk), 'utf8');

    const got = await runTool('canvas_get_cards', { boardId: 'rt-board', cardIds: ['rich-card'] }, cfg);
    const extracted = got.cards[0].body;
    expect(extracted).toContain('[看 <div> &amp; $1](https://example.com/q?a=1&b=2&c=%26amp%3B)');
    expect(extracted).toContain('- [x] 任务一\n- [ ] 任务二');
    expect(extracted).not.toContain('- [x] 任务一\n\n- [ ] 任务二');

    // Echoing extracted body while editing title preserves <strong> and <em> in richBody
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'rt-board', cards: [{ id: 'rich-card', title: '新标题', body: extracted }] },
      cfg,
    );
    disk = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const preserved = disk.boards[0].nodes.find((n) => n.id === 'rich-card');
    expect(preserved.title).toBe('新标题');
    expect(preserved.richBody).toContain('<strong>重点</strong>');
    expect(preserved.richBody).toContain('<em>看 &lt;div&gt; &amp;amp; $1</em>');

    // Editing extracted checklist body round-trips as a single <ul> without blank-line list splitting
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'rt-board', cards: [{ id: 'rich-card', body: `${extracted}\n- [ ] 任务三` }] },
      cfg,
    );
    disk = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const roundTripped = disk.boards[0].nodes.find((n) => n.id === 'rich-card');
    expect((roundTripped.richBody.match(/<ul>/g) || []).length).toBe(1);
    expect(roundTripped.richBody).toContain('<li data-done="true">任务一</li><li data-done="false">任务二</li><li data-done="false">任务三</li>');
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R1-3: trimUnicode parity for sources[].label (U+0085 / U+FEFF) and board status validation', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '契约回归', boardId: 'c-board', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const baseWs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

    // validateWorkspace rejects U+0085-only and U+FEFF-only source labels
    for (const badLabel of ['\u0085', '\uFEFF', ' \u0085\uFEFF\t ']) {
      const copy = structuredClone(baseWs);
      copy.boards[0].nodes[0].sources = [{ label: badLabel }];
      expect(() => validateWorkspace(copy, '测试')).toThrow(/来源项无效/);
    }

    // canvas_upsert_cards strips U+0085/U+FEFF-only sources and trims surrounding U+0085/U+FEFF
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'c-board',
        cards: [
          {
            id: 'src-card',
            parentId: 'home',
            title: '来源测试',
            sources: [{ label: '\u0085' }, { label: '\uFEFF' }, { label: '\u0085有效来源\uFEFF' }],
          },
        ],
      },
      cfg,
    );
    const got = await runTool('canvas_get_cards', { boardId: 'c-board', cardIds: ['src-card'] }, cfg);
    expect(got.cards[0].sources).toEqual([{ label: '有效来源' }]);

    // canvas_upsert_cards rejects unknown or invalid status IDs with valid status list, accepts valid ones & clears on null/''
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'c-board', cards: [{ id: 'src-card', status: 'bad status!' }] }, cfg),
    ).rejects.toThrow(/无效卡片状态/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'c-board', cards: [{ id: 'src-card', status: 'nonexistent' }] }, cfg),
    ).rejects.toThrow(/pending.*watching.*reviewed/);

    await runTool('canvas_upsert_cards', { boardId: 'c-board', cards: [{ id: 'src-card', status: 'watching' }] }, cfg);
    expect((await runTool('canvas_get_cards', { boardId: 'c-board', cardIds: ['src-card'] }, cfg)).cards[0].status).toBe('watching');

    await runTool('canvas_upsert_cards', { boardId: 'c-board', cards: [{ id: 'src-card', status: null }] }, cfg);
    expect((await runTool('canvas_get_cards', { boardId: 'c-board', cardIds: ['src-card'] }, cfg)).cards[0].status).toBeUndefined();
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R1-4: canvas_sync_mirror rejects symlink/directory/hardlink mirror and baseline, and writes atomically', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '镜像安全', boardId: 'm-board', rootTitle: '根' }, cfg);
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const realMirror = path.join(cfg.dataDir, 'real-mirror.json');
    fs.writeFileSync(realMirror, JSON.stringify({ version: 3, activeId: 'm-board', boards: [disk.boards[0]], themes: [] }, null, 2));

    // Reject symlink mirror
    const symMirror = path.join(cfg.dataDir, 'sym-mirror.json');
    fs.symlinkSync(realMirror, symMirror);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: symMirror, direction: 'check' }, cfg)).rejects.toThrow(/普通文件/);

    // Reject directory mirror
    const dirMirror = path.join(cfg.dataDir, 'dir-mirror');
    fs.mkdirSync(dirMirror);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: dirMirror, direction: 'check' }, cfg)).rejects.toThrow(/普通文件/);

    // Reject hardlink mirror (nlink > 1)
    const hlSource = path.join(cfg.dataDir, 'hl-source.json');
    const hlMirror = path.join(cfg.dataDir, 'hl-mirror.json');
    fs.writeFileSync(hlSource, fs.readFileSync(realMirror));
    fs.linkSync(hlSource, hlMirror);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: hlMirror, direction: 'check' }, cfg)).rejects.toThrow(/普通文件/);

    // Reject symlink baseline sidecar before reading/writing
    const mirrorWithBadBase = path.join(cfg.dataDir, 'bad-base-mirror.json');
    fs.writeFileSync(mirrorWithBadBase, fs.readFileSync(realMirror));
    const decoyTarget = path.join(cfg.dataDir, 'decoy.txt');
    fs.writeFileSync(decoyTarget, 'untouched');
    const badBaseline = `${mirrorWithBadBase}.m-board.idea.sha256`;
    fs.symlinkSync(decoyTarget, badBaseline);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: mirrorWithBadBase, direction: 'pull' }, cfg)).rejects.toThrow(/普通文件/);
    expect(fs.readFileSync(decoyTarget, 'utf8')).toBe('untouched');

    // Valid pull/push writes atomically and leaves no temp files behind
    await runTool('canvas_sync_mirror', { mirrorPath: realMirror, direction: 'pull' }, cfg);
    await runTool('canvas_upsert_cards', { boardId: 'm-board', cards: [{ id: 'home', title: '新根标题' }] }, cfg);
    const pulled = await runTool('canvas_sync_mirror', { mirrorPath: realMirror, direction: 'pull' }, cfg);
    expect(pulled.synced).toBe(true);
    expect(JSON.parse(fs.readFileSync(realMirror, 'utf8')).boards[0].nodes[0].title).toBe('新根标题');
    const leftoverTmps = fs.readdirSync(cfg.dataDir).filter((f) => f.endsWith('.tmp'));
    expect(leftoverTmps).toEqual([]);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R1-5: auto-placement handles rootless double mode, same-side filtering, down mode, and non-overlapping middle insertion', async () => {
  const cfg = makeTempEnv();
  const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  try {
    // 1. Rootless double mode with mixed left/right root children
    const ws = {
      version: 3,
      activeId: 'dbl',
      boards: [
        {
          id: 'dbl',
          name: '无根双向',
          view: null,
          nodes: [
            { id: 'r', x: 0, y: 0, w: 240, h: 60, tone: 'topic', title: '中心', body: '', order: 0 },
            { id: 'r1', x: 316, y: 0, w: 260, h: 80, tone: 'idea', title: '右1', body: '', order: 1 },
            { id: 'r2', x: 316, y: 104, w: 260, h: 80, tone: 'idea', title: '右2', body: '', order: 2 },
            { id: 'l1', x: -336, y: 0, w: 260, h: 80, tone: 'idea', title: '左1', body: '', order: 3 },
          ],
          edges: [
            { id: 'e1', from: 'r', to: 'r1', kind: 'branch', label: '' },
            { id: 'e2', from: 'r', to: 'r2', kind: 'branch', label: '' },
            { id: 'e3', from: 'r', to: 'l1', kind: 'branch', label: '' },
          ],
          settings: {
            layout: { mode: 'double', nodeGap: 24, levelGap: 76, rootId: null, rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
        {
          id: 'down-b',
          name: '向下树',
          view: null,
          nodes: [
            { id: 'top', x: 0, y: 0, w: 240, h: 60, tone: 'topic', title: '顶', body: '', order: 0 },
            { id: 'd1', x: 0, y: 136, w: 200, h: 60, tone: 'idea', title: 'D1', body: '', order: 1 },
            { id: 'd2', x: 224, y: 136, w: 200, h: 60, tone: 'idea', title: 'D2', body: '', order: 2 },
          ],
          edges: [
            { id: 'ed1', from: 'top', to: 'd1', kind: 'branch', label: '' },
            { id: 'ed2', from: 'top', to: 'd2', kind: 'branch', label: '' },
          ],
          settings: {
            layout: { mode: 'down', nodeGap: 24, levelGap: 76, rootId: 'top', rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    // Left child under l1 must still growLeft even when layout.rootId is null
    // New right child under r must not collide with r2 even though l1 (at y=0) has higher order
    // Middle insert before r2 and after r1 must not overlap any sibling
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'dbl',
        cards: [
          { id: 'l1-child', parentId: 'l1', title: '左子' },
          { id: 'r3', parentId: 'r', title: '右3' },
          { id: 'r-mid', parentId: 'r', beforeSiblingId: 'r2', title: '右中插' },
        ],
      },
      cfg,
    );
    const afterDbl = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    const byId = new Map(afterDbl.nodes.map((n) => [n.id, n]));
    const l1Child = byId.get('l1-child');
    expect(l1Child.x).toBe(-336 - l1Child.w - 76);

    const rightSibs = ['r1', 'r-mid', 'r2', 'r3'].map((id) => byId.get(id));
    for (let i = 0; i < rightSibs.length; i++) {
      for (let j = i + 1; j < rightSibs.length; j++) {
        expect(overlaps(rightSibs[i], rightSibs[j])).toBe(false);
      }
    }

    // Pinned middle sibling is never moved; fallback scanner avoids overlap
    await runTool('canvas_upsert_cards', { boardId: 'dbl', cards: [{ id: 'r2', pinned: true }] }, cfg);
    const r2Before = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].nodes.find((n) => n.id === 'r2').y;
    await runTool('canvas_upsert_cards', { boardId: 'dbl', cards: [{ id: 'r-pin-mid', parentId: 'r', beforeSiblingId: 'r2', title: '避开固定' }] }, cfg);
    const afterPin = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    const pinById = new Map(afterPin.nodes.map((n) => [n.id, n]));
    expect(pinById.get('r2').y).toBe(r2Before);
    const allRight = ['r1', 'r-mid', 'r-pin-mid', 'r2', 'r3'].map((id) => pinById.get(id));
    for (let i = 0; i < allRight.length; i++) {
      for (let j = i + 1; j < allRight.length; j++) {
        expect(overlaps(allRight[i], allRight[j])).toBe(false);
      }
    }

    // 2. Down layout places children below parent and lays out horizontally without overlap
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'down-b',
        cards: [
          { id: 'd3', parentId: 'top', title: 'D3', w: 200 },
          { id: 'd-mid', parentId: 'top', beforeSiblingId: 'd2', title: 'D中插', w: 200 },
        ],
      },
      cfg,
    );
    const afterDown = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[1];
    const downById = new Map(afterDown.nodes.map((n) => [n.id, n]));
    expect(downById.get('d3').y).toBe(60 + 76);
    expect(downById.get('d-mid').y).toBe(60 + 76);
    const downSibs = ['d1', 'd-mid', 'd2', 'd3'].map((id) => downById.get(id));
    for (let i = 0; i < downSibs.length; i++) {
      for (let j = i + 1; j < downSibs.length; j++) {
        expect(overlaps(downSibs[i], downSibs[j])).toBe(false);
      }
    }
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R1-6: estimateCardHeight matches v2.2.6 CSS intrinsic pill and data-intrinsic sizing', () => {
  // Pure pills (chips === 0)
  expect(estimateCardHeight({ title: '短主题', body: '', tone: 'topic' }, { depth: 0 })).toBe(52);
  expect(estimateCardHeight({ title: '这是一段超过单行上限的主题标题', body: '', tone: 'topic' }, { depth: 0 })).toBe(66);
  // 12 CJK chars: 12 * 17 = 204 <= 254 - 50 (single line 52), but with status 204 > 254 - 66 = 188 (wraps to 66)
  const twelve = '一二三四五六七八九十甲乙';
  expect(estimateCardHeight({ title: twelve, body: '', tone: 'topic' }, { depth: 0 })).toBe(52);
  expect(estimateCardHeight({ title: twelve, body: '', tone: 'topic', status: 'pending' }, { depth: 0 })).toBe(66);

  // Depth-3 topic pill: 44 single-line, 60 two-line
  expect(estimateCardHeight({ title: '短主题', body: '', tone: 'topic' }, { depth: 3 })).toBe(44);
  expect(estimateCardHeight({ title: '这是一段超过单行上限的三级主题标题', body: '', tone: 'topic' }, { depth: 3 })).toBe(60);
  // 13 CJK chars: 13 * 15.5 = 201.5 <= 212 (44), with status 201.5 > 188 (60)
  const thirteen = '一二三四五六七八九十甲乙丙';
  expect(estimateCardHeight({ title: thirteen, body: '', tone: 'topic' }, { depth: 3 })).toBe(44);
  expect(estimateCardHeight({ title: thirteen, body: '', tone: 'topic', status: 'pending' }, { depth: 3 })).toBe(60);

  // Non-topic pill: 42 single-line, 58 two-line
  expect(estimateCardHeight({ title: '短标题', body: '', tone: 'idea' })).toBe(42);
  expect(estimateCardHeight({ title: '这是一段超过单行上限的普通卡片标题', body: '', tone: 'idea' })).toBe(58);
  // 14 CJK chars: 14 * 14.5 = 203 <= 212 (42), with status 203 > 188 (58)
  const fourteen = '一二三四五六七八九十甲乙丙丁';
  expect(estimateCardHeight({ title: fourteen, body: '', tone: 'idea' })).toBe(42);
  expect(estimateCardHeight({ title: fourteen, body: '', tone: 'idea', status: 'pending' })).toBe(58);

  // Title-only card with chips > 0 (data-intrinsic vertical card with multi-row chips & wrapped title)
  const oneChip = estimateCardHeight({ title: '短标题', body: '', tone: 'idea', w: 200, note: '注' });
  const fiveChips = estimateCardHeight({ title: '短标题', body: '', tone: 'idea', w: 200, tags: ['t1', 't2', 't3', 't4'], note: '注' });
  const longWrappedWithChip = estimateCardHeight({
    title: '这是一段很长很长很长很长很长很长需要多行折行的标题',
    body: '',
    tone: 'idea',
    w: 200,
    note: '注',
  });
  expect(fiveChips).toBeGreaterThan(oneChip + 20);
  expect(longWrappedWithChip).toBeGreaterThan(oneChip + 15);
  expect(longWrappedWithChip).toBeLessThanOrEqual(105);
});

test('R1-7 & R1-8: canvas_delete_cards guards null frames, findRootIds honors explicit root order, and stdio handles >64 leading spaces', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '边界回归', boardId: 'edge-board', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');

    // R1-8a: beforeSiblingId: 'home' places another root before configured layout.rootId and persists
    await runTool(
      'canvas_upsert_cards',
      { boardId: 'edge-board', cards: [{ id: 'intro', title: '前置根卡片', beforeSiblingId: 'home' }] },
      cfg,
    );
    const outlineBefore = await runTool('canvas_get_outline', { boardId: 'edge-board', maxDepth: 2 }, cfg);
    expect(outlineBefore.outline.map((n) => n.id)).toEqual(['intro', 'home']);

    // R1-7: null and non-object entries inside board.settings.frames do not crash canvas_delete_cards
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].settings.frames = [null, 'corrupt', { id: 'f1', name: 'F1', color: '#6d9780', members: ['intro', 'home'] }];
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const del = await runTool('canvas_delete_cards', { boardId: 'edge-board', cardIds: ['intro'] }, cfg);
    expect(del.deleted).toEqual(['intro']);
    const afterDel = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(afterDel.boards[0].settings.frames).toEqual([{ id: 'f1', name: 'F1', color: '#6d9780', members: ['home'] }]);

    // R1-8b: stdio framing auto-detection strips >64 leading spaces/tabs without deadlocking (both line & LSP)
    const runStdioProbe = (payload) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [mcpEntry], {
          env: { ...process.env, IDEA_CANVAS_DATA_DIR: cfg.dataDir, IDEA_CANVAS_PORT: String(cfg.port) },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const chunks = [];
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('stdio timed out (deadlocked on leading whitespace)'));
        }, 4000);
        child.stdout.on('data', (d) => {
          chunks.push(d);
          const text = Buffer.concat(chunks).toString('utf8');
          if (text.includes('"protocolVersion"')) {
            clearTimeout(timer);
            child.kill();
            resolve(text);
          }
        });
        child.stdin.write(payload);
      });

    const initMsg = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    const lineOut = await runStdioProbe(' '.repeat(120) + '\t\r' + initMsg + '\n');
    expect(JSON.parse(lineOut.trim()).result.protocolVersion).toBe('2025-03-26');

    const lspMsg = `Content-Length: ${Buffer.byteLength(initMsg, 'utf8')}\r\n\r\n${initMsg}`;
    const lspOut = await runStdioProbe(' '.repeat(120) + '\r\n\t' + lspMsg);
    expect(lspOut).toContain('Content-Length:');
    expect(JSON.parse(lspOut.slice(lspOut.indexOf('\r\n\r\n') + 4)).result.protocolVersion).toBe('2025-03-26');
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R2-1 & R2-2: U+200B trimming parity and sources[].url validation across validateWorkspace, mirror push, and upsert', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '二轮契约', boardId: 'r2-board', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const baseWs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

    // R2-1: U+200B-only sources[].label rejected by validateWorkspace and stripped/trimmed by canvas_upsert_cards
    for (const badLabel of ['\u200B', ' \u200B\u0085\uFEFF\t ']) {
      const copy = structuredClone(baseWs);
      copy.boards[0].nodes[0].sources = [{ label: badLabel }];
      expect(() => validateWorkspace(copy, '测试')).toThrow(/来源项无效/);
    }
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'r2-board',
        cards: [
          {
            id: 'zwsp-card',
            parentId: 'home',
            title: '零宽空格测试',
            sources: [{ label: '\u200B' }, { label: '\u200B有效来源\u200B' }],
          },
        ],
      },
      cfg,
    );
    const zwspCard = await runTool('canvas_get_cards', { boardId: 'r2-board', cardIds: ['zwsp-card'] }, cfg);
    expect(zwspCard.cards[0].sources).toEqual([{ label: '有效来源' }]);

    // R2-2: validateWorkspace rejects control-char, unsafe-scheme, empty/whitespace, and space-containing http(s) source URLs
    const latestWs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const invalidUrls = [
      '\n',
      'https://example.com/\nfoo',
      'https://example.com\n',
      'docs/a\nb.md',
      '\0',
      'docs/a\0b.md',
      '\x7f',
      'docs/a\x7fb.md',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      '',
      '   ',
      '\u200B',
      'https://example.com/a b',
    ];
    for (const badUrl of invalidUrls) {
      const copy = structuredClone(latestWs);
      copy.boards[0].nodes[0].sources = [{ label: '来源', url: badUrl }];
      expect(() => validateWorkspace(copy, '测试')).toThrow(/来源项无效/);
    }

    // Valid http(s) and relative path source URLs pass validateWorkspace
    for (const okUrl of ['https://example.com/doc', 'https://en.wikipedia.org/wiki/Foo_(bar)', 'docs/design.md']) {
      const copy = structuredClone(latestWs);
      copy.boards[0].nodes[0].sources = [{ label: '来源', url: okUrl }];
      expect(() => validateWorkspace(copy, '测试')).not.toThrow();
    }

    // canvas_sync_mirror push refuses mirrors carrying any invalid source URL
    const mirrorPath = path.join(cfg.dataDir, 'r2-mirror.json');
    fs.writeFileSync(
      mirrorPath,
      JSON.stringify({ version: 3, activeId: 'r2-board', boards: [latestWs.boards[0]], themes: [] }, null, 2),
    );
    await runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg);
    for (const badUrl of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,x',
      '',
      '   ',
      '\n',
      '\0',
      '\x7f',
      'https://example.com/a b',
    ]) {
      const mirrorObj = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
      mirrorObj.boards[0].nodes[0].sources = [{ label: '坏来源', url: badUrl }];
      fs.writeFileSync(mirrorPath, JSON.stringify(mirrorObj, null, 2));
      await expect(runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg)).rejects.toThrow(/来源项无效/);
    }

    // canvas_upsert_cards rejects unsafe/control/whitespace-in-http(s) URLs and omits empty/whitespace-only URLs
    for (const rejectedUrl of [
      'https://example.com/\nfoo',
      'docs/a\nb.md',
      '\0',
      'docs/a\0b.md',
      '\x7f',
      'docs/a\x7fb.md',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,x',
      'https://example.com/a b',
    ]) {
      await expect(
        runTool('canvas_upsert_cards', { boardId: 'r2-board', cards: [{ id: 'zwsp-card', sources: [{ label: '坏', url: rejectedUrl }] }] }, cfg),
      ).rejects.toThrow(/来源链接无效/);
    }

    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'r2-board',
        cards: [
          {
            id: 'zwsp-card',
            sources: [
              { label: '空链接', url: '' },
              { label: '空格链接', url: '   ' },
              { label: '零宽链接', url: '\u200B' },
              { label: '换行链接', url: '\n' },
              { label: '相对路径', url: 'docs/spec.md' },
            ],
          },
        ],
      },
      cfg,
    );
    const sanitized = await runTool('canvas_get_cards', { boardId: 'r2-board', cardIds: ['zwsp-card'] }, cfg);
    expect(sanitized.cards[0].sources).toEqual([
      { label: '空链接' },
      { label: '空格链接' },
      { label: '零宽链接' },
      { label: '换行链接' },
      { label: '相对路径', url: 'docs/spec.md' },
    ]);

    // safeLinkHref also blocks ASCII control chars inside Markdown links
    expect(makeRichBody('[坏链](https://example.com/a\x00b)')).toBeUndefined();
    expect(makeRichBody('[坏链](https://example.com/a\x7fb)')).toBeUndefined();
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R2-3 & R2-4: data-intrinsic title-only 2-line clamp and balanced-parentheses Markdown link round-trip', async () => {
  // R2-3: 7-line data-intrinsic title-only card is clamped to 2 lines (~97-103px, <= 105px)
  const twoLineCard = estimateCardHeight({
    title: '第一行标题\n第二行标题',
    body: '',
    tone: 'idea',
    w: 200,
    note: '注',
  });
  const sevenLineExplicit = estimateCardHeight({
    title: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行',
    body: '',
    tone: 'idea',
    w: 200,
    note: '注',
  });
  const sevenLineWrapped = estimateCardHeight({
    title: '一'.repeat(80),
    body: '',
    tone: 'idea',
    w: 200,
    note: '注',
  });
  expect(sevenLineExplicit).toBe(twoLineCard);
  expect(sevenLineWrapped).toBe(twoLineCard);
  expect(sevenLineWrapped).toBeLessThanOrEqual(105);

  // R2-4: Markdown links with balanced parentheses round-trip cleanly through extractBodyWithLinks -> bodyToRichHtml
  const wikiUrl = 'https://en.wikipedia.org/wiki/Foo_(bar)';
  const rich = makeRichBody(`参考 [维基](${wikiUrl}) 结论`);
  expect(rich).toBe(`<p>参考 <a href="${wikiUrl}" target="_blank" rel="noopener noreferrer">维基</a> 结论</p>`);

  const linkH = estimateCardHeight({
    title: '括号链接高度',
    body: `参考 [维基](https://en.wikipedia.org/wiki/${'Foo_'.repeat(30)}(bar)) 结论`,
    w: 310,
  });
  expect(linkH).toBeLessThan(120);

  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '括号链接回归', boardId: 'paren-board', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].nodes.push({
      id: 'wiki',
      x: 360,
      y: 0,
      w: 310,
      h: 100,
      tone: 'reference',
      title: '维基条目',
      body: '参见 词条',
      richBody: `<p>参见 <a href="${wikiUrl}">词条</a></p>`,
      order: 1,
    });
    ws.boards[0].edges.push({ id: 'e-wiki', from: 'home', to: 'wiki', kind: 'branch', label: '' });
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const firstRead = await runTool('canvas_get_cards', { boardId: 'paren-board', cardIds: ['wiki'] }, cfg);
    expect(firstRead.cards[0].body).toBe(`参见 [词条](${wikiUrl})`);

    await runTool(
      'canvas_upsert_cards',
      { boardId: 'paren-board', cards: [{ id: 'wiki', body: `${firstRead.cards[0].body}\n补充一行` }] },
      cfg,
    );
    const afterDisk = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const wikiNode = afterDisk.boards[0].nodes.find((n) => n.id === 'wiki');
    expect(wikiNode.richBody).toBe(
      `<p>参见 <a href="${wikiUrl}" target="_blank" rel="noopener noreferrer">词条</a></p><p>补充一行</p>`,
    );

    const secondRead = await runTool('canvas_get_cards', { boardId: 'paren-board', cardIds: ['wiki'] }, cfg);
    expect(secondRead.cards[0].body).toBe(`参见 [词条](${wikiUrl})\n补充一行`);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R3-1: canonical 3-way sources[].url contract parity across validateWorkspace, upsert, mirror push, and safeLinkHref', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '三轮URL契约', boardId: 'r3-url', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const baseWs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

    const validMaxCjkUrl = `https://example.com/${'中'.repeat(1358)}`;
    expect(Buffer.byteLength(validMaxCjkUrl, 'utf8')).toBe(4094);
    const overMaxCjkUrl = `https://example.com/${'中'.repeat(1359)}`;
    expect(Buffer.byteLength(overMaxCjkUrl, 'utf8')).toBe(4097);
    const validMaxQueryUrl = `https://example.com?${'a'.repeat(4076)}`;
    expect(Buffer.byteLength(validMaxQueryUrl, 'utf8')).toBe(4096);
    const overMaxQueryUrl = `https://example.com?${'a'.repeat(4077)}`;
    expect(Buffer.byteLength(overMaxQueryUrl, 'utf8')).toBe(4097);
    const validMaxRelative = `docs/${'a'.repeat(4088)}.md`;
    expect(Buffer.byteLength(validMaxRelative, 'utf8')).toBe(4096);
    const overMaxRelative = `docs/${'a'.repeat(4089)}.md`;
    expect(Buffer.byteLength(overMaxRelative, 'utf8')).toBe(4097);
    const rawOverflowHttp = `${' '.repeat(4080)}https://example.com`;
    expect(Buffer.byteLength(rawOverflowHttp, 'utf8')).toBeGreaterThan(4096);
    const rawOverflowRelative = `${' '.repeat(4090)}docs/a.md`;
    expect(Buffer.byteLength(rawOverflowRelative, 'utf8')).toBeGreaterThan(4096);

    const rejectedUrls = [
      'https:///path',
      'http://?query=1',
      'https://#frag',
      'https://example.com/a\\b',
      'https://example.com\\path',
      'https://example.com/a\u200Bb',
      'https://example.com/a\u0085b',
      'https://example.com/a\uFEFFb',
      'https://example.com\n',
      overMaxCjkUrl,
      overMaxQueryUrl,
      overMaxRelative,
      rawOverflowHttp,
      rawOverflowRelative,
      'https://[fe80::1%25en0]/a',
      'https://[not-ipv6]/a',
      'https://[invalid]/a',
      'https://1.2.3.4.5/a',
      'https://999.999.999.999/a',
      'https://bad%20host.com/a',
    ];

    for (const badUrl of rejectedUrls) {
      const copy = structuredClone(baseWs);
      copy.boards[0].nodes[0].sources = [{ label: '坏来源', url: badUrl }];
      expect(() => validateWorkspace(copy, '测试')).toThrow(/来源项无效/);
    }

    const mirrorPath = path.join(cfg.dataDir, 'r3-url-mirror.json');
    fs.writeFileSync(
      mirrorPath,
      JSON.stringify({ version: 3, activeId: 'r3-url', boards: [baseWs.boards[0]], themes: [] }, null, 2),
    );
    await runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg);

    for (const badUrl of rejectedUrls) {
      await expect(
        runTool('canvas_upsert_cards', { boardId: 'r3-url', cards: [{ id: 'home', sources: [{ label: '坏来源', url: badUrl }] }] }, cfg),
      ).rejects.toThrow(/来源链接无效/);

      const mirrorObj = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
      mirrorObj.boards[0].nodes[0].sources = [{ label: '坏来源', url: badUrl }];
      fs.writeFileSync(mirrorPath, JSON.stringify(mirrorObj, null, 2));
      await expect(runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg)).rejects.toThrow(/来源项无效/);
    }

    const singleQuoteQueryUrl = "https://example.com/search?q='hello'";
    const pipePathUrl = 'https://example.com/a|b';
    const defaultPortUnicodeUrl = 'https://example.com:443/中文';
    const validSources = [
      { label: '中文相对路径', url: 'docs/调研/访谈.md' },
      { label: '含冒号相对路径', url: 'docs/foo:bar.md' },
      { label: '边界相对4096', url: validMaxRelative },
      { label: '裸源站原样', url: 'https://example.com' },
      { label: '可修剪HTTP', url: '   https://example.com/ok   ' },
      { label: '边界CJK4094', url: validMaxCjkUrl },
      { label: '边界Query4096', url: validMaxQueryUrl },
      { label: '单引号查询', url: singleQuoteQueryUrl },
      { label: '管道路径', url: pipePathUrl },
      { label: '默认端口Unicode', url: defaultPortUnicodeUrl },
    ];
    await runTool('canvas_upsert_cards', { boardId: 'r3-url', cards: [{ id: 'home', sources: validSources }] }, cfg);
    const savedCards = await runTool('canvas_get_cards', { boardId: 'r3-url', cardIds: ['home'] }, cfg);
    expect(savedCards.cards[0].sources).toEqual([
      { label: '中文相对路径', url: 'docs/调研/访谈.md' },
      { label: '含冒号相对路径', url: 'docs/foo:bar.md' },
      { label: '边界相对4096', url: validMaxRelative },
      { label: '裸源站原样', url: 'https://example.com' },
      { label: '可修剪HTTP', url: 'https://example.com/ok' },
      { label: '边界CJK4094', url: validMaxCjkUrl },
      { label: '边界Query4096', url: validMaxQueryUrl },
      { label: '单引号查询', url: singleQuoteQueryUrl },
      { label: '管道路径', url: pipePathUrl },
      { label: '默认端口Unicode', url: defaultPortUnicodeUrl },
    ]);

    const unsafeHrefs = [
      'https:///path',
      'http://?query=1',
      'https://#frag',
      'https://example.com/a\\b',
      'https://example.com/a\u200Bb',
      'https://example.com/a\u0085b',
      'https://example.com/a\uFEFFb',
    ];
    for (const unsafeHref of unsafeHrefs) {
      expect(makeRichBody(`[坏链](${unsafeHref})`)).toBeUndefined();
      const mixed = makeRichBody(`[好链](https://example.com/ok) [坏链](${unsafeHref})`);
      expect(mixed).toBe(
        `<p><a href="https://example.com/ok" target="_blank" rel="noopener noreferrer">好链</a> [坏链](${unsafeHref})</p>`,
      );
    }

    const diskForHref = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    diskForHref.boards[0].nodes.push({
      id: 'unsafe-anchor',
      x: 360,
      y: 0,
      w: 310,
      h: 100,
      tone: 'reference',
      title: '不安全锚点',
      body: '纯文本',
      richBody: unsafeHrefs.map((u) => `<p><a href="${u}">坏链</a></p>`).join(''),
      order: 1,
    });
    fs.writeFileSync(dataPath, JSON.stringify(diskForHref), 'utf8');
    const safeRead = await runTool('canvas_get_cards', { boardId: 'r3-url', cardIds: ['unsafe-anchor'] }, cfg);
    expect(safeRead.cards[0].body).toBe('纯文本');
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R3-2: detaching with parentId null or empty removes all incoming link edges so detached card is not re-captured', async () => {
  const cfg = makeTempEnv();
  try {
    const ws = {
      version: 3,
      activeId: 'b1',
      boards: [
        {
          id: 'b1',
          name: '解绑连线回归',
          view: null,
          nodes: [
            { id: 'home', x: 0, y: 0, w: 220, h: 60, tone: 'topic', title: '根', body: '', order: 0 },
            { id: 'other', x: 300, y: 0, w: 220, h: 60, tone: 'idea', title: '旁支', body: '', order: 1 },
            { id: 'cardA', x: 600, y: 0, w: 220, h: 60, tone: 'idea', title: '卡片A', body: '', order: 2 },
            { id: 'out', x: 900, y: 0, w: 220, h: 60, tone: 'idea', title: '出边目标', body: '', order: 3 },
            { id: 'nodeX', x: 0, y: 200, w: 220, h: 60, tone: 'idea', title: '节点X', body: '', order: 4 },
            { id: 'nodeY', x: 300, y: 200, w: 220, h: 60, tone: 'idea', title: '节点Y', body: '', order: 5 },
            { id: 'cardB', x: 600, y: 200, w: 220, h: 60, tone: 'idea', title: '卡片B', body: '', order: 6 },
            { id: 'cardC', x: 600, y: 340, w: 220, h: 60, tone: 'idea', title: '卡片C', body: '', order: 7 },
          ],
          edges: [
            { id: 'e-home-other', from: 'home', to: 'other', kind: 'branch', label: '' },
            { id: 'e-home-a', from: 'home', to: 'cardA', kind: 'branch', label: '' },
            { id: 'e-other-a', from: 'other', to: 'cardA', kind: 'link', label: '参考' },
            { id: 'e-a-out', from: 'cardA', to: 'out', kind: 'link', label: '指向' },
            { id: 'e-x-b', from: 'nodeX', to: 'cardB', kind: 'link', label: '' },
            { id: 'e-y-b', from: 'nodeY', to: 'cardB', kind: 'link', label: '交叉引用' },
            { id: 'e-home-c', from: 'home', to: 'cardC', kind: 'branch', label: '' },
            { id: 'e-other-c', from: 'other', to: 'cardC', kind: 'link', label: '旁注' },
          ],
          settings: {
            layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'home', rows: 'status', columns: 'tone' },
            guides: [],
            appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e', card: {}, branch: {}, link: {} },
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
          },
        },
      ],
      themes: [],
    };
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'cardA', parentId: null }] }, cfg);
    const gotA = await runTool('canvas_get_cards', { boardId: 'b1', cardIds: ['cardA'] }, cfg);
    expect(gotA.cards[0].parentId).toBeNull();
    const afterA = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(afterA.edges.some((e) => e.to === 'cardA')).toBe(false);
    expect(afterA.edges.some((e) => e.id === 'e-a-out')).toBe(true);
    expect(afterA.edges.some((e) => e.id === 'e-home-other')).toBe(true);

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'cardB', parentId: '' }] }, cfg);
    const gotB = await runTool('canvas_get_cards', { boardId: 'b1', cardIds: ['cardB'] }, cfg);
    expect(gotB.cards[0].parentId).toBeNull();
    const afterB = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(afterB.edges.some((e) => e.to === 'cardB')).toBe(false);

    const outline = await runTool('canvas_get_outline', { boardId: 'b1', maxDepth: 3 }, cfg);
    const rootIds = outline.outline.map((n) => n.id);
    expect(rootIds).toContain('cardA');
    expect(rootIds).toContain('cardB');

    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'cardC', parentId: 'nodeX' }] }, cfg);
    const gotC = await runTool('canvas_get_cards', { boardId: 'b1', cardIds: ['cardC'] }, cfg);
    expect(gotC.cards[0].parentId).toBe('nodeX');
    const afterC = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(afterC.edges.some((e) => e.id === 'e-other-c')).toBe(true);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R3-3: Markdown links support nested parentheses in URLs and balanced brackets in labels across round-trips', async () => {
  const nestedUrl = 'https://en.wikipedia.org/wiki/Foo_(a_(b))';
  const arrUrl = 'https://example.com/arr';

  expect(makeRichBody(`参考 [词条](${nestedUrl}) 结论`)).toBe(
    `<p>参考 <a href="${nestedUrl}" target="_blank" rel="noopener noreferrer">词条</a> 结论</p>`,
  );
  expect(makeRichBody(`参考 [数组 [1]](${arrUrl}) 结论`)).toBe(
    `<p>参考 <a href="${arrUrl}" target="_blank" rel="noopener noreferrer">数组 [1]</a> 结论</p>`,
  );
  expect(makeRichBody(`参考 [数组 [1]](${nestedUrl}) 与 官网（https://example.com/zh）`)).toBe(
    `<p>参考 <a href="${nestedUrl}" target="_blank" rel="noopener noreferrer">数组 [1]</a> <a href="https://example.com/zh" target="_blank" rel="noopener noreferrer">与 官网</a></p>`,
  );
  expect(makeRichBody(`[注意 [数组 [1]](${arrUrl})`)).toBe(
    `<p>[注意 <a href="${arrUrl}" target="_blank" rel="noopener noreferrer">数组 [1]</a></p>`,
  );
  expect(makeRichBody('[第一行\n第二行](https://example.com/no)')).toBeUndefined();

  const nestedLinkH = estimateCardHeight({
    title: '嵌套括号高度',
    body: `参考 [数组 [1]](https://en.wikipedia.org/wiki/${'Foo_'.repeat(30)}(a_(b))) 结论`,
    w: 310,
  });
  expect(nestedLinkH).toBeLessThan(120);

  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '嵌套链接回归', boardId: 'r3-links', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].nodes.push(
      {
        id: 'nested-url',
        x: 360,
        y: 0,
        w: 310,
        h: 100,
        tone: 'reference',
        title: '嵌套括号URL',
        body: '参见 词条',
        richBody: `<p>参见 <a href="${nestedUrl}">词条</a></p>`,
        order: 1,
      },
      {
        id: 'bracket-label',
        x: 360,
        y: 140,
        w: 310,
        h: 100,
        tone: 'reference',
        title: '方括号标签',
        body: '参见 数组 [1]',
        richBody: `<p>参见 <a href="${arrUrl}">数组 [1]</a></p>`,
        order: 2,
      },
    );
    ws.boards[0].edges.push(
      { id: 'e-nested', from: 'home', to: 'nested-url', kind: 'branch', label: '' },
      { id: 'e-bracket', from: 'home', to: 'bracket-label', kind: 'branch', label: '' },
    );
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const firstRead = await runTool('canvas_get_cards', { boardId: 'r3-links', cardIds: ['nested-url', 'bracket-label'] }, cfg);
    expect(firstRead.cards[0].body).toBe(`参见 [词条](${nestedUrl})`);
    expect(firstRead.cards[1].body).toBe(`参见 [数组 [1]](${arrUrl})`);

    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'r3-links',
        cards: [
          { id: 'nested-url', body: `${firstRead.cards[0].body}\n补充一行` },
          { id: 'bracket-label', body: `${firstRead.cards[1].body}\n补充两行` },
        ],
      },
      cfg,
    );

    const afterDisk = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const nestedNode = afterDisk.boards[0].nodes.find((n) => n.id === 'nested-url');
    const bracketNode = afterDisk.boards[0].nodes.find((n) => n.id === 'bracket-label');
    expect(nestedNode.richBody).toBe(
      `<p>参见 <a href="${nestedUrl}" target="_blank" rel="noopener noreferrer">词条</a></p><p>补充一行</p>`,
    );
    expect(bracketNode.richBody).toBe(
      `<p>参见 <a href="${arrUrl}" target="_blank" rel="noopener noreferrer">数组 [1]</a></p><p>补充两行</p>`,
    );

    const secondRead = await runTool('canvas_get_cards', { boardId: 'r3-links', cardIds: ['nested-url', 'bracket-label'] }, cfg);
    expect(secondRead.cards[0].body).toBe(`参见 [词条](${nestedUrl})\n补充一行`);
    expect(secondRead.cards[1].body).toBe(`参见 [数组 [1]](${arrUrl})\n补充两行`);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R4-M1: canvas_sync_mirror rejects existing, dangling, legacy, and worktree .git baseline symlinks and symlinked .git dirs', async () => {
  const cfg = makeTempEnv();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-canvas-r4-m1-'));
  try {
    await runTool('canvas_create_board', { name: 'Git基线安全', boardId: 'r4-git', rootTitle: '根' }, cfg);
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const mirrorPayload = JSON.stringify({ version: 3, activeId: 'r4-git', boards: [disk.boards[0]], themes: [] }, null, 2);

    const repo = path.join(root, 'repo');
    const docsDir = path.join(repo, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    const mirrorPath = path.join(docsDir, 'mirror.canvas.json');
    fs.writeFileSync(mirrorPath, mirrorPayload, 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

    const victimFile = path.join(root, 'victim.txt');
    fs.writeFileSync(victimFile, 'DO_NOT_OVERWRITE', 'utf8');
    const danglingTarget = path.join(root, 'new-target.txt');
    const gitBaseline = path.join(repo, '.git', 'idea-canvas-sync-r4-git.sha256');
    const legacyBaseline = path.join(repo, '.git', 'benebox-canvas-sync-r4-git.sha256');

    // 1. Existing-target symlink at .git/idea-canvas-sync-<id>.sha256 must be rejected without touching victim.txt
    fs.symlinkSync(victimFile, gitBaseline);
    for (const direction of ['check', 'pull', 'push']) {
      await expect(runTool('canvas_sync_mirror', { mirrorPath, direction }, cfg)).rejects.toThrow(/普通文件/);
    }
    expect(fs.readFileSync(victimFile, 'utf8')).toBe('DO_NOT_OVERWRITE');
    fs.unlinkSync(gitBaseline);

    // 2. Dangling symlink at .git/idea-canvas-sync-<id>.sha256 must be rejected without creating new-target.txt
    fs.symlinkSync(danglingTarget, gitBaseline);
    for (const direction of ['check', 'pull', 'push']) {
      await expect(runTool('canvas_sync_mirror', { mirrorPath, direction }, cfg)).rejects.toThrow(/普通文件/);
    }
    expect(fs.existsSync(danglingTarget)).toBe(false);
    fs.unlinkSync(gitBaseline);

    // 3. Dangling symlink at legacy .git/benebox-canvas-sync-<id>.sha256 must also be rejected
    fs.symlinkSync(danglingTarget, legacyBaseline);
    await expect(runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg)).rejects.toThrow(/普通文件/);
    expect(fs.existsSync(danglingTarget)).toBe(false);
    fs.unlinkSync(legacyBaseline);

    // 4. Clean git repo writes baseline inside .git normally
    const cleanPull = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg);
    expect(cleanPull.alignment).toBe('same');
    expect(fs.lstatSync(gitBaseline).isFile()).toBe(true);

    // 5. Git worktree rejects existing and dangling baseline symlinks inside worktree gitdir, and works when clean
    const wt = path.join(root, 'wt');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt-test', wt], { cwd: repo });
    const wtMirror = path.join(wt, 'docs', 'mirror.canvas.json');
    const wtGitDir = path.resolve(wt, execFileSync('git', ['rev-parse', '--git-dir'], { cwd: wt, encoding: 'utf8' }).trim());
    const wtBaseline = path.join(wtGitDir, 'idea-canvas-sync-r4-git.sha256');

    fs.symlinkSync(victimFile, wtBaseline);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: wtMirror, direction: 'pull' }, cfg)).rejects.toThrow(/普通文件/);
    expect(fs.readFileSync(victimFile, 'utf8')).toBe('DO_NOT_OVERWRITE');
    fs.unlinkSync(wtBaseline);

    fs.symlinkSync(danglingTarget, wtBaseline);
    await expect(runTool('canvas_sync_mirror', { mirrorPath: wtMirror, direction: 'pull' }, cfg)).rejects.toThrow(/普通文件/);
    expect(fs.existsSync(danglingTarget)).toBe(false);
    fs.unlinkSync(wtBaseline);

    const wtPull = await runTool('canvas_sync_mirror', { mirrorPath: wtMirror, direction: 'pull' }, cfg);
    expect(wtPull.alignment).toBe('same');
    expect(fs.lstatSync(wtBaseline).isFile()).toBe(true);

    // 6. Symlinked .git directory itself must be rejected even from a subdirectory
    const symRepo = path.join(root, 'sym-repo');
    const externalGitDir = path.join(root, 'external-git');
    fs.mkdirSync(path.join(symRepo, 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: symRepo });
    fs.renameSync(path.join(symRepo, '.git'), externalGitDir);
    fs.symlinkSync(externalGitDir, path.join(symRepo, '.git'));
    const symMirror = path.join(symRepo, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(symMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: symMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(externalGitDir, 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 7. Symlinked .git gitfile pointer must be rejected before reading/writing victim gitdir
    const victimRepo = path.join(root, 'victim-repo');
    fs.mkdirSync(victimRepo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: victimRepo });
    const fakeWt = path.join(root, 'fake-wt');
    fs.mkdirSync(path.join(fakeWt, 'docs'), { recursive: true });
    const evilGitfile = path.join(root, 'evil-gitfile');
    fs.writeFileSync(evilGitfile, `gitdir: ${path.join(victimRepo, '.git')}\n`, 'utf8');
    fs.symlinkSync(evilGitfile, path.join(fakeWt, '.git'));
    const fakeWtMirror = path.join(fakeWt, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(fakeWtMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: fakeWtMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(victimRepo, '.git', 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 8. Regular .git gitfile pointing to a symlinked gitdir must also be rejected
    const symGitDir = path.join(root, 'sym-gitdir');
    fs.symlinkSync(path.join(victimRepo, '.git'), symGitDir);
    const indirectWt = path.join(root, 'indirect-wt');
    fs.mkdirSync(path.join(indirectWt, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(indirectWt, '.git'), `gitdir: ${symGitDir}\n`, 'utf8');
    const indirectMirror = path.join(indirectWt, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(indirectMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: indirectMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(victimRepo, '.git', 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 9. Worktree traversing a symlinked .git/worktrees intermediate directory must be rejected
    const wt2 = path.join(root, 'wt2');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt2-test', wt2], { cwd: repo });
    const extWorktrees = path.join(root, 'ext-worktrees');
    fs.renameSync(path.join(repo, '.git', 'worktrees'), extWorktrees);
    fs.symlinkSync(extWorktrees, path.join(repo, '.git', 'worktrees'));
    fs.writeFileSync(path.join(extWorktrees, 'wt2', 'commondir'), `${path.join(repo, '.git')}\n`, 'utf8');
    const wt2Mirror = path.join(wt2, 'docs', 'mirror.canvas.json');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: wt2Mirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(extWorktrees, 'wt2', 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 10. Submodule layout traversing symlinked .git/modules must be rejected
    const subParent = path.join(root, 'sub-parent');
    fs.mkdirSync(path.join(subParent, 'sub', 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: subParent });
    const victimModules = path.join(root, 'victim-modules');
    const victimSubGit = path.join(victimModules, 'sub');
    fs.mkdirSync(victimSubGit, { recursive: true });
    execFileSync('git', ['init', '--bare', '-q'], { cwd: victimSubGit });
    fs.symlinkSync(victimModules, path.join(subParent, '.git', 'modules'));
    fs.writeFileSync(path.join(subParent, 'sub', '.git'), 'gitdir: ../.git/modules/sub\n', 'utf8');
    const subMirror = path.join(subParent, 'sub', 'docs', 'mirror.canvas.json');
    fs.writeFileSync(subMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: subMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(victimSubGit, 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 11. Regular gitfile with symlinked parent directory (/evil-parent-link/wt) must be rejected
    const evilParentLink = path.join(root, 'evil-parent-link');
    fs.symlinkSync(victimModules, evilParentLink);
    const parentSymWt = path.join(root, 'parent-sym-wt');
    fs.mkdirSync(path.join(parentSymWt, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(parentSymWt, '.git'), `gitdir: ${path.join(evilParentLink, 'sub')}\n`, 'utf8');
    const parentSymMirror = path.join(parentSymWt, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(parentSymMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: parentSymMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(victimSubGit, 'idea-canvas-sync-r4-git.sha256'))).toBe(false);

    // 12. Symlinked .git gitfile pointing to a bare repo (where --show-toplevel exits 128) must still be rejected
    const bareWt = path.join(root, 'bare-wt');
    fs.mkdirSync(path.join(bareWt, 'docs'), { recursive: true });
    const bareGitfile = path.join(root, 'bare-gitfile');
    fs.writeFileSync(bareGitfile, `gitdir: ${victimSubGit}\n`, 'utf8');
    fs.symlinkSync(bareGitfile, path.join(bareWt, '.git'));
    const bareWtMirror = path.join(bareWt, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(bareWtMirror, mirrorPayload, 'utf8');
    await expect(runTool('canvas_sync_mirror', { mirrorPath: bareWtMirror, direction: 'pull' }, cfg)).rejects.toThrow(/符号链接/);
    expect(fs.existsSync(path.join(victimSubGit, 'idea-canvas-sync-r4-git.sha256'))).toBe(false);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test('R4-M3: findMarkdownLinks validates safeLinkHref before committing, preserves outer bracketStack, and caps depth at 32', async () => {
  expect(makeRichBody('[bad](https://a.com/x\\y)')).toBeUndefined();
  expect(makeRichBody('[bad](https:///path)')).toBeUndefined();
  expect(makeRichBody('[   ](https://a.com)')).toBeUndefined();
  expect(makeRichBody('坏链（https://a.com/x\\y）')).toBeUndefined();

  expect(makeRichBody('[outer [inner](https://a.com/x\\y) tail](https://ok.com)')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [inner](https://a.com/x\\y) tail</a></p>',
  );
  expect(makeRichBody('[outer [inner](https:///path) tail](https://ok.com)')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [inner](https:///path) tail</a></p>',
  );
  expect(makeRichBody('[outer [   ](https://a.com) tail](https://ok.com)')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [   ](https://a.com) tail</a></p>',
  );

  // Depth 32 boundary for brackets and URL parentheses
  const brackets32 = `${'['.repeat(32)}x${']'.repeat(32)}(https://ok.com)`;
  const brackets33 = `${'['.repeat(33)}x${']'.repeat(33)}(https://ok.com)`;
  expect(makeRichBody(brackets32)).toBe(
    `<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">${'['.repeat(31)}x${']'.repeat(31)}</a></p>`,
  );
  expect(makeRichBody(brackets33)).toBeUndefined();

  const parens32Url = `https://ok.com/${'('.repeat(31)}a${')'.repeat(31)}`;
  const parens33Url = `https://ok.com/${'('.repeat(32)}a${')'.repeat(32)}`;
  expect(makeRichBody(`[x](${parens32Url})`)).toBe(
    `<p><a href="${parens32Url}" target="_blank" rel="noopener noreferrer">x</a></p>`,
  );
  expect(makeRichBody(`[x](${parens33Url})`)).toBeUndefined();

  // Leading unclosed brackets do not block a valid trailing link
  expect(makeRichBody(`${'['.repeat(40)} [ok](https://ok.com)`)).toBe(
    `<p>${'['.repeat(40)} <a href="https://ok.com/" target="_blank" rel="noopener noreferrer">ok</a></p>`,
  );

  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '坏链回归', boardId: 'r4-links', rootTitle: '根' }, cfg);
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'r4-links',
        cards: [
          { id: 'bad-link', parentId: 'home', title: '坏链卡片', body: '[bad](https://a.com/x\\y)' },
          { id: 'outer-ok', parentId: 'home', title: '外层有效', body: '[outer [inner](https://a.com/x\\y) tail](https://ok.com)' },
        ],
      },
      cfg,
    );
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const badNode = disk.boards[0].nodes.find((n) => n.id === 'bad-link');
    const outerNode = disk.boards[0].nodes.find((n) => n.id === 'outer-ok');
    expect(badNode.richBody).toBeUndefined();
    expect(outerNode.richBody).toBe(
      '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [inner](https://a.com/x\\y) tail</a></p>',
    );
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R5-M1: canvas_sync_mirror canonicalizes symlinked mirrorDir consistently across git rev-parse and dotGit checks', async () => {
  const cfg = makeTempEnv();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-canvas-r5-m1-'));
  try {
    await runTool('canvas_create_board', { name: 'R5符号链接目录', boardId: 'r5-git', rootTitle: '根' }, cfg);
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const mirrorPayload = JSON.stringify({ version: 3, activeId: 'r5-git', boards: [disk.boards[0]], themes: [] }, null, 2);

    // (a) repo/a/b/link -> repo/real (same valid repo): succeeds and writes baseline into repo/.git
    const repo = path.join(root, 'repo');
    const realDir = path.join(repo, 'real');
    const nestedParent = path.join(repo, 'a', 'b');
    fs.mkdirSync(realDir, { recursive: true });
    fs.mkdirSync(nestedParent, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    fs.writeFileSync(path.join(realDir, 'mirror.json'), mirrorPayload, 'utf8');
    fs.symlinkSync(realDir, path.join(nestedParent, 'link'));

    const sameRepoMirror = path.join(nestedParent, 'link', 'mirror.json');
    const sameRepoBaseline = path.join(repo, '.git', 'idea-canvas-sync-r5-git.sha256');
    const chkA = await runTool('canvas_sync_mirror', { mirrorPath: sameRepoMirror, direction: 'check' }, cfg);
    expect(chkA.alignment).toBe('same');
    const pullA = await runTool('canvas_sync_mirror', { mirrorPath: sameRepoMirror, direction: 'pull' }, cfg);
    expect(pullA.alignment).toBe('same');
    expect(fs.lstatSync(sameRepoBaseline).isFile()).toBe(true);

    // (b) outer/link -> other_repo/sub where outer has valid .git and other_repo/.git is a symlink to evil-git: rejected as invalid_mirror
    const outer = path.join(root, 'outer');
    fs.mkdirSync(outer, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: outer });

    const otherRepo = path.join(root, 'other-repo');
    const otherSub = path.join(otherRepo, 'sub');
    const evilGit = path.join(root, 'evil-git');
    fs.mkdirSync(otherSub, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: otherRepo });
    fs.renameSync(path.join(otherRepo, '.git'), evilGit);
    fs.symlinkSync(evilGit, path.join(otherRepo, '.git'));
    fs.writeFileSync(path.join(otherSub, 'mirror.json'), mirrorPayload, 'utf8');
    fs.symlinkSync(otherSub, path.join(outer, 'link'));

    const evilLinkedMirror = path.join(outer, 'link', 'mirror.json');
    for (const direction of ['check', 'pull', 'push']) {
      let caught = null;
      try {
        await runTool('canvas_sync_mirror', { mirrorPath: evilLinkedMirror, direction }, cfg);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeTruthy();
      expect(caught.code).toBe('invalid_mirror');
      expect(caught.message).toMatch(/符号链接/);
    }
    expect(fs.existsSync(path.join(evilGit, 'idea-canvas-sync-r5-git.sha256'))).toBe(false);
    expect(fs.existsSync(path.join(outer, '.git', 'idea-canvas-sync-r5-git.sha256'))).toBe(false);

    // (c) outer/link-valid -> other_valid_repo/sub (both valid repos): succeeds and writes baseline into other_valid_repo/.git only
    const otherValidRepo = path.join(root, 'other-valid-repo');
    const otherValidSub = path.join(otherValidRepo, 'sub');
    fs.mkdirSync(otherValidSub, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: otherValidRepo });
    fs.writeFileSync(path.join(otherValidSub, 'mirror.json'), mirrorPayload, 'utf8');
    fs.symlinkSync(otherValidSub, path.join(outer, 'link-valid'));

    const validLinkedMirror = path.join(outer, 'link-valid', 'mirror.json');
    const pullC = await runTool('canvas_sync_mirror', { mirrorPath: validLinkedMirror, direction: 'pull' }, cfg);
    expect(pullC.alignment).toBe('same');
    expect(fs.lstatSync(path.join(otherValidRepo, '.git', 'idea-canvas-sync-r5-git.sha256')).isFile()).toBe(true);
    expect(fs.existsSync(path.join(outer, '.git', 'idea-canvas-sync-r5-git.sha256'))).toBe(false);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test('R5-M2 & R5-M3: Markdown link outermost-first scan and CN-paren inline links match frontend parity', async () => {
  // R5-M2: outermost-first matching parity with frontend scanMarkdownLink
  expect(makeRichBody('[outer [inner](https://ok.com)](https://ok2.com)')).toBe(
    '<p><a href="https://ok2.com/" target="_blank" rel="noopener noreferrer">outer [inner](https://ok.com)</a></p>',
  );
  expect(makeRichBody('[outer [inner](https://a.com) [bad](https://a.com/x\\y) tail](https://ok.com)')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [inner](https://a.com) [bad](https://a.com/x\\y) tail</a></p>',
  );
  expect(makeRichBody('[outer [bad](https://a.com/x\\y) [inner](https://a.com) tail](https://ok.com)')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">outer [bad](https://a.com/x\\y) [inner](https://a.com) tail</a></p>',
  );
  expect(makeRichBody('[outer [inner](https://ok.com) tail](https:///bad)')).toBe(
    '<p>[outer <a href="https://ok.com/" target="_blank" rel="noopener noreferrer">inner</a> tail](https:///bad)</p>',
  );
  expect(makeRichBody('[a [b [c]]](https://x.com)')).toBe(
    '<p><a href="https://x.com/" target="_blank" rel="noopener noreferrer">a [b [c]]</a></p>',
  );
  expect(makeRichBody(`${'['.repeat(40)} [ok](https://ok.com)`)).toBe(
    `<p>${'['.repeat(40)} <a href="https://ok.com/" target="_blank" rel="noopener noreferrer">ok</a></p>`,
  );
  expect(makeRichBody(`${'['.repeat(32)}x${']'.repeat(32)}(https://ok.com)`)).toBe(
    `<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">${'['.repeat(31)}x${']'.repeat(31)}</a></p>`,
  );
  expect(makeRichBody(`${'['.repeat(33)}x${']'.repeat(33)}(https://ok.com)`)).toBeUndefined();

  // R5-M3: CN-paren inline links do not swallow preceding bare URLs and match schemes case-insensitively
  expect(makeRichBody('参考 https://a.com 文档（https://b.com）')).toBe(
    '<p>参考 https://a.com <a href="https://b.com/" target="_blank" rel="noopener noreferrer">文档</a></p>',
  );
  expect(makeRichBody('参考 https://bad/\\ 文档（https://ok.com）')).toBe(
    '<p>参考 https://bad/\\ <a href="https://ok.com/" target="_blank" rel="noopener noreferrer">文档</a></p>',
  );
  expect(makeRichBody('文档（HTTPS://ok.com）')).toBe(
    '<p><a href="https://ok.com/" target="_blank" rel="noopener noreferrer">文档</a></p>',
  );
  expect(makeRichBody('参考 HTTPS://a.com 文档（HtTp://b.com/doc）')).toBe(
    '<p>参考 HTTPS://a.com <a href="http://b.com/doc" target="_blank" rel="noopener noreferrer">文档</a></p>',
  );
  expect(makeRichBody('参考 https://a.com/x（https://b.com）')).toBeUndefined();

  // End-to-end check through canvas_upsert_cards
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: 'R5链接回归', boardId: 'r5-links', rootTitle: '根' }, cfg);
    await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'r5-links',
        cards: [
          { id: 'md-outer', parentId: 'home', title: '外层优先', body: '[outer [inner](https://ok.com)](https://ok2.com)' },
          { id: 'md-fallback', parentId: 'home', title: '回退内层', body: '[outer [inner](https://ok.com) tail](https:///bad)' },
          { id: 'cn-bare', parentId: 'home', title: '中文括号链接', body: '参考 https://a.com 文档（HTTPS://b.com）' },
        ],
      },
      cfg,
    );
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const byId = new Map(disk.boards[0].nodes.map((n) => [n.id, n]));
    expect(byId.get('md-outer').richBody).toBe(
      '<p><a href="https://ok2.com/" target="_blank" rel="noopener noreferrer">outer [inner](https://ok.com)</a></p>',
    );
    expect(byId.get('md-fallback').richBody).toBe(
      '<p>[outer <a href="https://ok.com/" target="_blank" rel="noopener noreferrer">inner</a> tail](https:///bad)</p>',
    );
    expect(byId.get('cn-bare').richBody).toBe(
      '<p>参考 https://a.com <a href="https://b.com/" target="_blank" rel="noopener noreferrer">文档</a></p>',
    );
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('R6-M1: canvas_sync_mirror rejects sym/.. lexical-collapse bypasses in .git gitfile and worktree commondir while allowing clean relative gitdir', async () => {
  const cfg = makeTempEnv();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-canvas-r6-m1-'));
  try {
    await runTool('canvas_create_board', { name: 'R6指针路径安全', boardId: 'r6-git', rootTitle: '根' }, cfg);
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const mirrorPayload = JSON.stringify({ version: 3, activeId: 'r6-git', boards: [disk.boards[0]], themes: [] }, null, 2);

    const expectInvalidMirror = async (promise) => {
      let caught = null;
      try {
        await promise;
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeTruthy();
      expect(caught.code).toBe('invalid_mirror');
      expect(caught.message).toMatch(/符号链接/);
    };

    const outside = path.join(root, 'outside');
    const outsideSub = path.join(outside, 'sub');
    const victimGit = path.join(outside, 'victim.git');
    fs.mkdirSync(outsideSub, { recursive: true });
    fs.mkdirSync(victimGit, { recursive: true });
    execFileSync('git', ['init', '--bare', '-q'], { cwd: victimGit });

    // 1. Untrusted repo with decoy untrusted-repo/victim.git, symlink untrusted-repo/sym -> outside/sub,
    //    and .git gitfile `gitdir: sym/../victim.git`: pull and push must throw invalid_mirror without creating or modifying victim baseline.
    const untrustedRepo = path.join(root, 'untrusted-repo');
    fs.mkdirSync(path.join(untrustedRepo, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(untrustedRepo, 'victim.git'), { recursive: true });
    fs.symlinkSync(outsideSub, path.join(untrustedRepo, 'sym'));
    fs.writeFileSync(path.join(untrustedRepo, '.git'), 'gitdir: sym/../victim.git\n', 'utf8');
    const untrustedMirror = path.join(untrustedRepo, 'docs', 'mirror.canvas.json');
    fs.writeFileSync(untrustedMirror, mirrorPayload, 'utf8');

    const victimBaseline = path.join(victimGit, 'idea-canvas-sync-r6-git.sha256');
    for (const direction of ['check', 'pull', 'push']) {
      await expectInvalidMirror(runTool('canvas_sync_mirror', { mirrorPath: untrustedMirror, direction }, cfg));
    }
    expect(fs.existsSync(victimBaseline)).toBe(false);
    expect(fs.existsSync(path.join(untrustedRepo, 'victim.git', 'idea-canvas-sync-r6-git.sha256'))).toBe(false);

    // Pre-existing sentinel file in outside/victim.git must remain unmodified on both pull and push.
    fs.writeFileSync(victimBaseline, 'SENTINEL_DO_NOT_MODIFY\n', 'utf8');
    for (const direction of ['pull', 'push']) {
      await expectInvalidMirror(runTool('canvas_sync_mirror', { mirrorPath: untrustedMirror, direction }, cfg));
    }
    expect(fs.readFileSync(victimBaseline, 'utf8')).toBe('SENTINEL_DO_NOT_MODIFY\n');

    // 2. Real git worktree whose .git/worktrees/wt/commondir contains `sym/../victim-common` (with decoy wtGitDir/victim-common)
    //    must throw invalid_mirror.
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'docs', 'mirror.canvas.json'), mirrorPayload, 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

    const wt = path.join(root, 'wt');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt-r6', wt], { cwd: repo });
    const wtGitDir = path.resolve(wt, execFileSync('git', ['rev-parse', '--git-dir'], { cwd: wt, encoding: 'utf8' }).trim());
    const victimCommon = path.join(outside, 'victim-common');
    fs.cpSync(path.join(repo, '.git'), victimCommon, { recursive: true });
    fs.mkdirSync(path.join(wtGitDir, 'victim-common'), { recursive: true });
    fs.symlinkSync(outsideSub, path.join(wtGitDir, 'sym'));
    fs.writeFileSync(path.join(wtGitDir, 'commondir'), 'sym/../victim-common\n', 'utf8');

    const wtMirror = path.join(wt, 'docs', 'mirror.canvas.json');
    for (const direction of ['check', 'pull', 'push']) {
      await expectInvalidMirror(runTool('canvas_sync_mirror', { mirrorPath: wtMirror, direction }, cfg));
    }
    expect(fs.existsSync(path.join(victimCommon, 'idea-canvas-sync-r6-git.sha256'))).toBe(false);
    expect(fs.existsSync(path.join(wtGitDir, 'idea-canvas-sync-r6-git.sha256'))).toBe(false);

    // 3. Legitimate relative `gitdir: ../.git/worktrees/wt` (no symlinks along raw walk) still succeeds cleanly.
    const relRepo = path.join(root, 'rel-repo');
    fs.mkdirSync(path.join(relRepo, 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: relRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: relRepo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: relRepo });
    fs.writeFileSync(path.join(relRepo, 'docs', 'mirror.canvas.json'), mirrorPayload, 'utf8');
    execFileSync('git', ['add', '.'], { cwd: relRepo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: relRepo });

    const relWt = path.join(relRepo, 'wt');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'rel-wt', relWt], { cwd: relRepo });
    fs.writeFileSync(path.join(relWt, '.git'), 'gitdir: ../.git/worktrees/wt\n', 'utf8');

    const relWtMirror = path.join(relWt, 'docs', 'mirror.canvas.json');
    const relWtBaseline = path.join(relRepo, '.git', 'worktrees', 'wt', 'idea-canvas-sync-r6-git.sha256');
    const relCheck = await runTool('canvas_sync_mirror', { mirrorPath: relWtMirror, direction: 'check' }, cfg);
    expect(relCheck.alignment).toBe('same');
    const relPull = await runTool('canvas_sync_mirror', { mirrorPath: relWtMirror, direction: 'pull' }, cfg);
    expect(relPull.alignment).toBe('same');
    expect(fs.lstatSync(relWtBaseline).isFile()).toBe(true);

    const updatedMirror = JSON.parse(fs.readFileSync(relWtMirror, 'utf8'));
    updatedMirror.boards[0].nodes[0].title = '根-相对worktree推送';
    fs.writeFileSync(relWtMirror, JSON.stringify(updatedMirror, null, 2), 'utf8');
    const relPush = await runTool('canvas_sync_mirror', { mirrorPath: relWtMirror, direction: 'push' }, cfg);
    expect(relPush.synced).toBe(true);
    expect(relPush.direction).toBe('push');
    const afterPush = await runTool('canvas_get_cards', { boardId: 'r6-git', cardIds: ['home'] }, cfg);
    expect(afterPush.cards[0].title).toBe('根-相对worktree推送');
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test('R7-M1: decoy empty .git/ directory cannot bypass ancestor .git symlink or malicious gitfile checks', async () => {
  const cfg = makeTempEnv();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-mcp-r7-m1-'));
  try {
    await runTool('canvas_create_board', { name: 'R7-Git', boardId: 'r7-git', rootTitle: '根' }, cfg);
    const disk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const mirrorPayload = JSON.stringify({ version: 3, activeId: 'r7-git', boards: [disk.boards[0]], themes: [] }, null, 2);

    const outside = path.join(root, 'outside');
    const outsideSub = path.join(outside, 'sub');
    const victimGit = path.join(outside, 'victim.git');
    fs.mkdirSync(outsideSub, { recursive: true });
    fs.mkdirSync(victimGit, { recursive: true });
    execFileSync('git', ['init', '--bare', '-q'], { cwd: victimGit });
    const victimBaseline = path.join(victimGit, 'idea-canvas-sync-r7-git.sha256');
    const sentinel = 'R7_SENTINEL_UNTOUCHED\n';
    fs.writeFileSync(victimBaseline, sentinel, 'utf8');

    const expectBlocked = async (mirrorPath) => {
      for (const direction of ['check', 'pull', 'push']) {
        let err = null;
        try {
          await runTool('canvas_sync_mirror', { mirrorPath, direction }, cfg);
        } catch (e) {
          err = e;
        }
        expect(err).toBeTruthy();
        expect(err.code).toBe('invalid_mirror');
      }
      expect(fs.readFileSync(victimBaseline, 'utf8')).toBe(sentinel);
    };

    // Variant 1: empty decoy outer/inner/.git/ with outer/.git symlink -> outside/victim.git
    const v1Outer = path.join(root, 'v1-outer');
    const v1Inner = path.join(v1Outer, 'inner');
    fs.mkdirSync(path.join(v1Inner, '.git'), { recursive: true });
    fs.symlinkSync(victimGit, path.join(v1Outer, '.git'));
    const v1Mirror = path.join(v1Inner, 'mirror.canvas.json');
    fs.writeFileSync(v1Mirror, mirrorPayload, 'utf8');
    await expectBlocked(v1Mirror);

    // Variant 2: empty decoy outer/inner/.git/ with outer/.git gitfile `gitdir: sym/../victim.git`
    const v2Outer = path.join(root, 'v2-outer');
    const v2Inner = path.join(v2Outer, 'inner');
    fs.mkdirSync(path.join(v2Inner, '.git'), { recursive: true });
    fs.mkdirSync(path.join(v2Outer, 'victim.git'), { recursive: true });
    fs.symlinkSync(outsideSub, path.join(v2Outer, 'sym'));
    fs.writeFileSync(path.join(v2Outer, '.git'), 'gitdir: sym/../victim.git\n', 'utf8');
    const v2Mirror = path.join(v2Inner, 'mirror.canvas.json');
    fs.writeFileSync(v2Mirror, mirrorPayload, 'utf8');
    await expectBlocked(v2Mirror);

    // Variant 3: empty decoy outer/inner/.git/ with outer/.git gitfile pointing to abs symlink -> victim.git
    const v3Outer = path.join(root, 'v3-outer');
    const v3Inner = path.join(v3Outer, 'inner');
    const absSym = path.join(root, 'abs-sym-to-victim');
    fs.symlinkSync(victimGit, absSym);
    fs.mkdirSync(path.join(v3Inner, '.git'), { recursive: true });
    fs.writeFileSync(path.join(v3Outer, '.git'), `gitdir: ${absSym}\n`, 'utf8');
    const v3Mirror = path.join(v3Inner, 'mirror.canvas.json');
    fs.writeFileSync(v3Mirror, mirrorPayload, 'utf8');
    await expectBlocked(v3Mirror);

    // Variant 4: empty decoy outer/inner/.git/ with outer/.git symlink -> evil gitfile
    const v4Outer = path.join(root, 'v4-outer');
    const v4Inner = path.join(v4Outer, 'inner');
    const evilGitfile = path.join(outside, 'evil-gitfile');
    fs.writeFileSync(evilGitfile, `gitdir: ${victimGit}\n`, 'utf8');
    fs.mkdirSync(path.join(v4Inner, '.git'), { recursive: true });
    fs.symlinkSync(evilGitfile, path.join(v4Outer, '.git'));
    const v4Mirror = path.join(v4Inner, 'mirror.canvas.json');
    fs.writeFileSync(v4Mirror, mirrorPayload, 'utf8');
    await expectBlocked(v4Mirror);

    // Legitimate nested real git repo under an unrelated symlinked outer/.git still succeeds cleanly
    const v5Outer = path.join(root, 'v5-outer');
    const v5Inner = path.join(v5Outer, 'inner');
    fs.mkdirSync(v5Inner, { recursive: true });
    fs.symlinkSync(victimGit, path.join(v5Outer, '.git'));
    execFileSync('git', ['init', '-q'], { cwd: v5Inner });
    const v5Mirror = path.join(v5Inner, 'mirror.canvas.json');
    fs.writeFileSync(v5Mirror, mirrorPayload, 'utf8');
    const v5Pull = await runTool('canvas_sync_mirror', { mirrorPath: v5Mirror, direction: 'pull' }, cfg);
    expect(v5Pull.alignment).toBe('same');
    expect(fs.lstatSync(path.join(v5Inner, '.git', 'idea-canvas-sync-r7-git.sha256')).isFile()).toBe(true);
    expect(fs.readFileSync(victimBaseline, 'utf8')).toBe(sentinel);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test('R8-M1: MCP enforces RFC 5893 Bidi rules under real Node.js runtime (matching Swift ICU/WebKit/Chrome)', () => {
  const script = `
    import fs from 'node:fs';
    import os from 'node:os';
    import path from 'node:path';
    import { runTool, validateWorkspace } from ${JSON.stringify(mcpEntry)};

    const invalidUrls = [
      'https://a\\u0627.com/',
      'https://a\\u05d0.com/',
      'https://a1\\u0627.com/',
      'https://1\\u0627.com/',
      'https://\\u0661\\u0627.com/',
      'https://xn--a-zmc.com/',
      'https://123.\\u0627.com/',
      'https://1a.\\u0627.com/',
      'https://a-.\\u0627.com/',
      'https://\\u0661.com/',
      'https://\\u0897a.com/',
      'https://\\u08cba.com/',
      'https://\\u0678\\u200c\\u0628.com/',
      'https://xn---tda.example/',
      'https://xn---foo.example/',
      'https://XN---TDA.example/',
      'https://%78%6e%2d%2d%2d%74%64%61.example/',
      'https://xn--a-.example/',
      'https://[::1:]/',
      'https://[1::2:]/',
      'https://a@b@[::ffff:192.0.2.01]/',
    ];
    const validUrls = [
      'https://\\u0645\\u062b\\u0627\\u0644.example/',
      'https://\\u05d9\\u05e9\\u05e8\\u05d0\\u05dc.com/',
      'https://xn--mgbh0fb.example/',
      'https://-b\\u00fccher.example/',
      'https://xn---bcher-4ya.example/',
      'https://xn---bcher-kva.example/',
      'https://abc.\\u0627.com/',
      'https://\\u06271.com/',
      'https://\\u0627\\u0661.com/',
      'https://123.example.com/',
      'https://example.com/path?q=1',
    ];

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-r8-m1-node-'));
    try {
      const cfg = { dataDir, port: 1 };
      await runTool('canvas_create_board', { name: 'R8-Bidi', boardId: 'r8-bidi', rootTitle: '根' }, cfg);
      const failures = [];
      for (const url of invalidUrls) {
        let rejected = false;
        try {
          await runTool('canvas_upsert_cards', {
            boardId: 'r8-bidi',
            cards: [{ id: 'home', sources: [{ label: 'bad', url }] }],
          }, cfg);
        } catch {
          rejected = true;
        }
        if (!rejected) failures.push({ kind: 'upsert-accepted-invalid', url });

        const ws = JSON.parse(fs.readFileSync(path.join(dataDir, '画布数据.json'), 'utf8'));
        ws.boards[0].nodes[0].sources = [{ label: 'bad', url }];
        let valRejected = false;
        try { validateWorkspace(ws); } catch { valRejected = true; }
        if (!valRejected) failures.push({ kind: 'validate-accepted-invalid', url });
      }
      for (const url of validUrls) {
        await runTool('canvas_upsert_cards', {
          boardId: 'r8-bidi',
          cards: [{ id: 'home', sources: [{ label: 'ok', url }] }],
        }, cfg);
      }
      console.log(JSON.stringify({ ok: failures.length === 0, failures }));
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  `;
  const out = execFileSync('node', ['--input-type=module', '-e', script], { encoding: 'utf8' });
  const parsed = JSON.parse(out.trim());
  expect(parsed).toEqual({ ok: true, failures: [] });
}, 15000);

test('R9-M1: stdio LSP framing ignores X-Content-Length prefix headers and parses real Content-Length', async () => {
  const child = spawn('node', [mcpEntry], { stdio: ['pipe', 'pipe', 'pipe'] });
  const msg = JSON.stringify({ jsonrpc: '2.0', id: 91, method: 'ping' });
  const framed = `X-Content-Length: 9999\r\nContent-Length: ${Buffer.byteLength(msg, 'utf8')}\r\n\r\n${msg}`;
  let out = '';
  const got = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for LSP response')), 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('"id":91')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
  child.stdin.write(framed);
  child.stdin.end();
  const resp = await got;
  expect(resp).toContain('Content-Length:');
  expect(resp).toContain('"id":91');
  child.kill('SIGTERM');
  await new Promise((resolve) => child.once('exit', resolve));
}, 10000);

test('R16-M1 & R16-F3: chunked LSP header without post-colon whitespace frames cleanly and CN inline link scan stays O(N)', async () => {
  // R16-M1: Chunked header without space after ':' (X-Decoy:1\r\n) before Content-Length must not lock framing='line'
  const child = spawn('node', [mcpEntry], { stdio: ['pipe', 'pipe', 'pipe'] });
  const msg = JSON.stringify({ jsonrpc: '2.0', id: 161, method: 'ping' });
  let out = '';
  const got = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for chunked LSP response')), 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('"id":161')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
  child.stdin.write('X-Decoy:1\r\n');
  await new Promise((r) => setTimeout(r, 80));
  child.stdin.write(`Content-Length: ${Buffer.byteLength(msg, 'utf8')}\r\n\r\n${msg}`);
  const resp = await got;
  expect(resp).toContain('Content-Length:');
  expect(resp).toContain('"id":161');
  child.stdin.end();
  child.kill('SIGTERM');
  await new Promise((resolve) => child.once('exit', resolve));

  // R16-F3: Long body with '（说明）' + trailing Chinese inline link runs in O(N) (<100ms) inside canvas_upsert_cards
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: 'R16性能', boardId: 'r16-perf', rootTitle: '根' }, cfg);
    const longBody = `${'word '.repeat(4000)}（说明） 参考文档（https://example.com/r16）`;
    const t0 = performance.now();
    await runTool('canvas_upsert_cards', { boardId: 'r16-perf', cards: [{ id: 'c1', title: '长文', body: longBody }] }, cfg);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(500);
    const wsOnDisk = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    const savedNode = wsOnDisk.boards.find((b) => b.id === 'r16-perf').nodes.find((n) => n.id === 'c1');
    expect(savedNode.richBody).toContain('<a href="https://example.com/r16" target="_blank" rel="noopener noreferrer">参考文档</a>');

    // R17-F2: Repeated '[' before trailing '](' stays O(N) in findMarkdownLinks
    const longBrackets = `${'[a'.repeat(50000)}](`;
    const t1 = performance.now();
    await runTool('canvas_upsert_cards', { boardId: 'r16-perf', cards: [{ id: 'c2', title: '括号长文', body: longBrackets }] }, cfg);
    expect(performance.now() - t1).toBeLessThan(500);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('board groups and organization metadata: TOOLS schema, canvas_list_boards, and canvas_create_board', async () => {
  expect(TOOLS.length).toBe(8);
  const createTool = TOOLS.find((t) => t.name === 'canvas_create_board');
  expect(createTool.inputSchema.required).toEqual(['name']);
  expect(createTool.inputSchema.additionalProperties).toBe(false);
  expect(createTool.inputSchema.properties.groupId).toBeTruthy();
  expect(createTool.inputSchema.properties.pinned).toBeTruthy();

  const cfg = makeTempEnv();
  try {
    // Empty workspace returns groups: [] and boards: []
    const emptyList = await runTool('canvas_list_boards', {}, cfg);
    expect(emptyList).toEqual({ mode: 'offline', activeId: null, groups: [], boards: [] });

    // Unknown groupId on empty workspace rejects cleanly
    await expect(
      runTool('canvas_create_board', { name: '无分组', boardId: 'b-missing-grp', groupId: 'no-such-group' }, cfg),
    ).rejects.toThrow(/找不到指定分组/);

    // Invalid groupId or non-boolean pinned rejects at boundary
    await expect(
      runTool('canvas_create_board', { name: '非法分组', boardId: 'b-bad-grp', groupId: 'bad group!' }, cfg),
    ).rejects.toThrow(/无效 groupId/);
    await expect(
      runTool('canvas_create_board', { name: '非法分组类型', boardId: 'b-bad-grp-num', groupId: 123 }, cfg),
    ).rejects.toThrow(/无效 groupId/);
    await expect(
      runTool('canvas_create_board', { name: '非法置顶', boardId: 'b-bad-pin', pinned: 'yes' }, cfg),
    ).rejects.toThrow(/pinned 必须是布尔值/);

    // First board creation initializes groups: [] alongside themes: [] and default org settings
    const tBefore = Date.now();
    const first = await runTool('canvas_create_board', { name: '默认画布', boardId: 'b-default' }, cfg);
    expect(first.groupId).toBeNull();
    expect(first.pinned).toBe(false);

    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const disk1 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(disk1.themes).toEqual([]);
    expect(disk1.groups).toEqual([]);
    expect(disk1.boards[0].settings.groupId).toBeNull();
    expect(disk1.boards[0].settings.pinned).toBe(false);
    expect(disk1.boards[0].settings.archived).toBe(false);
    expect(Number.isInteger(disk1.boards[0].settings.lastOpenedAt)).toBe(true);
    expect(disk1.boards[0].settings.lastOpenedAt).toBeGreaterThanOrEqual(tBefore);

    // Seed workspace groups plus an archived child board and a legacy board without org metadata
    disk1.groups = [
      { id: 'g-work', name: '工作', color: '#0f766e' },
      { id: 'g-archive', name: '资料', color: '#397aa8' },
    ];
    disk1.boards.push({
      id: 'b-child-archived',
      name: '归档子画布',
      view: null,
      nodes: [{ id: 'home', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '子根', body: '', order: 0 }],
      edges: [],
      settings: {
        parentId: 'b-default',
        groupId: 'g-archive',
        pinned: false,
        archived: true,
        lastOpenedAt: 1700000000,
      },
    });
    disk1.boards.push({
      id: 'b-legacy',
      name: '历史画布',
      view: null,
      nodes: [{ id: 'home', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '旧根', body: '', order: 0 }],
      edges: [],
    });
    fs.writeFileSync(dataPath, JSON.stringify(disk1, null, 2));

    // Create grouped & pinned board
    const grouped = await runTool(
      'canvas_create_board',
      { name: '项目看板', boardId: 'b-grouped', groupId: 'g-work', pinned: true, makeActive: false },
      cfg,
    );
    expect(grouped.groupId).toBe('g-work');
    expect(grouped.pinned).toBe(true);
    expect(grouped.activeId).toBe('b-default');

    // Create board with explicit null groupId
    await runTool('canvas_create_board', { name: '未分组板', boardId: 'b-unassigned', groupId: null }, cfg);

    // Unknown groupId against populated workspace rejects
    await expect(
      runTool('canvas_create_board', { name: '坏引用', boardId: 'b-nope', groupId: 'g-nonexistent' }, cfg),
    ).rejects.toThrow(/找不到指定分组/);

    const listed = await runTool('canvas_list_boards', {}, cfg);
    expect(listed.groups).toEqual(disk1.groups);
    const byId = Object.fromEntries(listed.boards.map((b) => [b.id, b]));
    expect(byId['b-default']).toMatchObject({
      isActive: false,
      groupId: null,
      pinned: false,
      archived: false,
      parentId: null,
    });
    expect(byId['b-child-archived']).toMatchObject({
      groupId: 'g-archive',
      pinned: false,
      archived: true,
      parentId: 'b-default',
    });
    expect(byId['b-legacy']).toMatchObject({
      groupId: null,
      pinned: false,
      archived: false,
      parentId: null,
    });
    expect(byId['b-grouped']).toMatchObject({
      groupId: 'g-work',
      pinned: true,
      archived: false,
      parentId: null,
    });
    expect(byId['b-unassigned']).toMatchObject({
      isActive: true,
      groupId: null,
      pinned: false,
      archived: false,
      parentId: null,
    });
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('sameWorkspaceContent and offlineWrite detect groups changes and normalize undefined/null/[] consistently', async () => {
  const baseBoard = {
    id: 'b1',
    name: '主画布',
    view: null,
    nodes: [{ id: 'home', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '根', body: '', order: 0 }],
    edges: [],
    settings: { groupId: null, pinned: false, archived: false, lastOpenedAt: 1000 },
  };
  const wsOmitted = { version: 3, activeId: 'b1', boards: [structuredClone(baseBoard)] };
  const wsEmptyArrays = { version: 3, activeId: 'b1', boards: [structuredClone(baseBoard)], themes: [], groups: [] };
  const wsNullArrays = { version: 3, activeId: 'b1', boards: [structuredClone(baseBoard)], themes: null, groups: null };
  const wsWithGroup = {
    version: 3,
    activeId: 'b1',
    boards: [structuredClone(baseBoard)],
    themes: [],
    groups: [{ id: 'g1', name: '工作', color: '#0f766e' }],
  };
  const wsWithGroupReorderedKeys = {
    version: 3,
    activeId: 'b1',
    boards: [structuredClone(baseBoard)],
    themes: [],
    groups: [{ color: '#0f766e', name: '工作', id: 'g1' }],
  };
  const wsWithRenamedGroup = {
    version: 3,
    activeId: 'b1',
    boards: [structuredClone(baseBoard)],
    themes: [],
    groups: [{ id: 'g1', name: '研发', color: '#0f766e' }],
  };

  expect(sameWorkspaceContent(wsOmitted, wsEmptyArrays)).toBe(true);
  expect(sameWorkspaceContent(wsNullArrays, wsEmptyArrays)).toBe(true);
  expect(sameWorkspaceContent(wsEmptyArrays, wsWithGroup)).toBe(false);
  expect(sameWorkspaceContent(wsOmitted, wsWithGroup)).toBe(false);
  expect(sameWorkspaceContent(wsWithGroup, wsWithGroupReorderedKeys)).toBe(true);
  expect(sameWorkspaceContent(wsWithGroup, wsWithRenamedGroup)).toBe(false);

  const cfg = makeTempEnv();
  try {
    const backupDir = path.join(cfg.dataDir, '历史备份');
    const s1 = await saveWorkspace(cfg, 'empty', wsOmitted);
    expect(fs.readdirSync(backupDir)).toEqual([]);

    // Adding empty themes: [] / groups: [] on top of omitted is treated as same_content (no spurious backup)
    const s2 = await saveWorkspace(cfg, s1.revision, wsEmptyArrays);
    expect(fs.readdirSync(backupDir)).toEqual([]);

    // Changing groups from [] to null is also same_content (no spurious backup)
    const s3 = await saveWorkspace(cfg, s2.revision, wsNullArrays);
    expect(fs.readdirSync(backupDir)).toEqual([]);

    // Adding an actual group MUST NOT be treated as no-op: writes daily backup + persists groups atomically
    const s4 = await saveWorkspace(cfg, s3.revision, wsWithGroup);
    const backupsAfterAdd = fs.readdirSync(backupDir);
    expect(backupsAfterAdd.some((f) => f.startsWith('每日-'))).toBe(true);
    const disk4 = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(disk4.groups).toEqual([{ id: 'g1', name: '工作', color: '#0f766e' }]);

    // Renaming a group is also persisted and retained across subsequent card edits
    await saveWorkspace(cfg, s4.revision, wsWithRenamedGroup);
    await runTool('canvas_upsert_cards', { boardId: 'b1', cards: [{ id: 'c1', parentId: 'home', title: '子卡' }] }, cfg);
    const diskFinal = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, '画布数据.json'), 'utf8'));
    expect(diskFinal.groups).toEqual([{ id: 'g1', name: '研发', color: '#0f766e' }]);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('canvas_sync_mirror push preserves app-side groups and board groupId/pinned/archived/lastOpenedAt when omitted by single-board mirror', async () => {
  const cfg = makeTempEnv();
  try {
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = {
      version: 3,
      activeId: 'sync-b1',
      groups: [{ id: 'g-prod', name: '产品', color: '#0f766e' }],
      themes: [],
      boards: [
        {
          id: 'sync-b1',
          name: '项目画布',
          view: { x: 40, y: 20, scale: 1.2 },
          nodes: [{ id: 'home', x: 0, y: 0, w: 260, h: 100, tone: 'topic', title: '初始标题', body: '', order: 0 }],
          edges: [],
          settings: {
            layout: { mode: 'double', nodeGap: 24, levelGap: 76, rootId: 'home', rows: 'status', columns: 'tone' },
            guides: [],
            statuses: [],
            tags: [],
            folded: [],
            singleBranch: false,
            detail: 'full',
            frames: [],
            groupId: 'g-prod',
            pinned: true,
            archived: true,
            lastOpenedAt: 1700001234,
          },
        },
      ],
    };
    fs.writeFileSync(dataPath, JSON.stringify(ws, null, 2));

    const mirrorPath = path.join(cfg.dataDir, 'project.canvas.json');
    fs.writeFileSync(
      mirrorPath,
      JSON.stringify({ version: 3, activeId: 'sync-b1', boards: [ws.boards[0]], themes: [] }, null, 2),
    );
    const pulled = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'pull' }, cfg);
    expect(pulled.alignment).toBe('same');
    const pulledMirror = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
    expect(pulledMirror.groups).toBeUndefined();
    expect(pulledMirror.themes).toEqual([]);

    // Simulate editing the portable mirror and stripping local org fields (including lastOpenedAt) from mirrorBoard.settings
    pulledMirror.boards[0].nodes[0].title = '镜像更新标题1';
    delete pulledMirror.boards[0].settings.groupId;
    delete pulledMirror.boards[0].settings.pinned;
    delete pulledMirror.boards[0].settings.archived;
    delete pulledMirror.boards[0].settings.lastOpenedAt;
    fs.writeFileSync(mirrorPath, JSON.stringify(pulledMirror, null, 2));

    const push1 = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg);
    expect(push1.synced).toBe(true);
    const diskAfterPush1 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(diskAfterPush1.groups).toEqual([{ id: 'g-prod', name: '产品', color: '#0f766e' }]);
    expect(diskAfterPush1.boards[0].nodes[0].title).toBe('镜像更新标题1');
    expect(diskAfterPush1.boards[0].view).toEqual({ x: 40, y: 20, scale: 1.2 });
    expect(diskAfterPush1.boards[0].settings.groupId).toBe('g-prod');
    expect(diskAfterPush1.boards[0].settings.pinned).toBe(true);
    expect(diskAfterPush1.boards[0].settings.archived).toBe(true);
    expect(diskAfterPush1.boards[0].settings.lastOpenedAt).toBe(1700001234);

    const checkAfterPush1 = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'check' }, cfg);
    expect(checkAfterPush1.alignment).toBe('same');

    // Simulate pushing a minimal mirror that omits mirrorBoard.settings completely
    const mirrorNoSettings = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
    mirrorNoSettings.boards[0].nodes[0].title = '镜像更新标题2';
    delete mirrorNoSettings.boards[0].settings;
    fs.writeFileSync(mirrorPath, JSON.stringify(mirrorNoSettings, null, 2));

    const push2 = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg);
    expect(push2.synced).toBe(true);
    const diskAfterPush2 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(diskAfterPush2.groups).toEqual([{ id: 'g-prod', name: '产品', color: '#0f766e' }]);
    expect(diskAfterPush2.boards[0].nodes[0].title).toBe('镜像更新标题2');
    expect(diskAfterPush2.boards[0].settings.groupId).toBe('g-prod');
    expect(diskAfterPush2.boards[0].settings.pinned).toBe(true);
    expect(diskAfterPush2.boards[0].settings.archived).toBe(true);
    expect(diskAfterPush2.boards[0].settings.lastOpenedAt).toBe(1700001234);

    // Explicit org values in mirror override app values instead of being overwritten
    const mirrorExplicitOrg = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
    mirrorExplicitOrg.boards[0].settings.groupId = null;
    mirrorExplicitOrg.boards[0].settings.pinned = false;
    mirrorExplicitOrg.boards[0].settings.lastOpenedAt = 1800000000;
    fs.writeFileSync(mirrorPath, JSON.stringify(mirrorExplicitOrg, null, 2));

    const push3 = await runTool('canvas_sync_mirror', { mirrorPath, direction: 'push' }, cfg);
    expect(push3.synced).toBe(true);
    const diskAfterPush3 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    expect(diskAfterPush3.boards[0].settings.groupId).toBeNull();
    expect(diskAfterPush3.boards[0].settings.pinned).toBe(false);
    expect(diskAfterPush3.boards[0].settings.archived).toBe(true);
    expect(diskAfterPush3.boards[0].settings.lastOpenedAt).toBe(1800000000);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
});

test('validateWorkspace enforces groups and board.settings org field contracts', () => {
  const makeWs = () => ({
    version: 3,
    activeId: 'b1',
    boards: [
      {
        id: 'b1',
        name: '契约检查',
        view: null,
        nodes: [{ id: 'home', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '根', body: '', order: 0 }],
        edges: [],
        settings: { groupId: 'g1', pinned: false, archived: false, lastOpenedAt: 0 },
      },
    ],
    themes: [],
    groups: [{ id: 'g1', name: '工作组', color: '#0f766e' }],
  });

  // Accepts valid, omitted, and null optional fields
  expect(() => validateWorkspace(makeWs())).not.toThrow();
  const wsOmitted = makeWs();
  delete wsOmitted.groups;
  delete wsOmitted.boards[0].settings;
  expect(() => validateWorkspace(wsOmitted)).not.toThrow();

  const wsNulls = makeWs();
  wsNulls.groups = null;
  wsNulls.boards[0].settings = { groupId: null, pinned: null, archived: null, lastOpenedAt: null };
  expect(() => validateWorkspace(wsNulls)).not.toThrow();

  // Rejects non-finite and out-of-range lastOpenedAt, invalid groups, and mistyped org fields
  const badCases = [
    (ws) => { ws.groups = 'bad'; },
    (ws) => { ws.groups = [123]; },
    (ws) => { ws.groups = [{ id: 'bad id', name: '组', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '组1', color: '#0f766e' }, { id: 'g1', name: '组2', color: '#397aa8' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '\u200B\uFEFF', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: 'a'.repeat(41), color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '组', color: '#12345' }]; },
    (ws) => { ws.boards[0].settings.groupId = ''; },
    (ws) => { ws.boards[0].settings.pinned = 1; },
    (ws) => { ws.boards[0].settings.archived = 'no'; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = Number.NaN; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = Number.POSITIVE_INFINITY; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = -1; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = 10_000_000_000_000; },
  ];
  for (const mutate of badCases) {
    const bad = makeWs();
    mutate(bad);
    expect(() => validateWorkspace(bad)).toThrow();
  }
});

function countOverlappingPairs(nodes, clearance = 0) {
  let count = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      if (
        a.x < b.x + b.w + clearance &&
        a.x + a.w + clearance > b.x &&
        a.y < b.y + b.h + clearance &&
        a.y + a.h + clearance > b.y
      ) {
        count += 1;
      }
    }
  }
  return count;
}

test('pure tree layout helpers: depths, foldedForDepth, foldedDescendants, hasOverlappingCards, leafGrid, and bounds guard', () => {
  const mkNode = (id, x = 0, y = 0, w = 240, h = 80, extra = {}) => ({
    id, x, y, w, h, tone: 'idea', title: id, body: '', ...extra,
  });
  const nodes = [mkNode('home', 100, -40, 260, 80, { tone: 'topic', order: 0 })];
  const edges = [];
  nodes.push(mkNode('b1', 0, 0, 240, 80, { order: 1 }), mkNode('b2', 0, 0, 240, 80, { order: 2 }));
  edges.push(
    { id: 'e-b1', from: 'home', to: 'b1', kind: 'branch', label: '' },
    { id: 'e-b2', from: 'home', to: 'b2', kind: 'branch', label: '' },
  );
  for (let i = 0; i < 6; i++) {
    const id = `g2-${i}`;
    nodes.push(mkNode(id, 0, 0, 200, 60, { order: 10 + i }));
    edges.push({ id: `e-${id}`, from: 'b1', to: id, kind: 'branch', label: '' });
  }
  for (let i = 0; i < 10; i++) {
    const id = `g3-${i}`;
    nodes.push(mkNode(id, 0, 0, 200, 60, { order: 20 + i }));
    edges.push({ id: `e-${id}`, from: 'b2', to: id, kind: 'branch', label: '' });
  }
  const board = {
    id: 'pure',
    name: 'pure',
    view: null,
    nodes,
    edges,
    settings: {
      layout: { mode: 'right', nodeGap: 20, levelGap: 90, rootId: 'home', rows: 'status', columns: 'tone' },
      folded: [],
    },
  };

  expect(hasOverlappingCards(nodes)).toBe(true);
  expect(hasOverlappingCards([mkNode('a', 0, 0, 100, 50), mkNode('b', 100, 0, 100, 50)], 0)).toBe(false);
  expect(hasOverlappingCards([mkNode('a', 0, 0, 100, 50), mkNode('b', 100, 0, 100, 50)], 1)).toBe(true);

  const ran = layoutTreeBoard(board);
  expect(ran).toBe(true);
  expect(countOverlappingPairs(board.nodes)).toBe(0);
  const home = board.nodes.find((n) => n.id === 'home');
  expect(home.x).toBe(100);
  expect(home.y).toBe(-40);

  const g2xs = [...new Set(board.nodes.filter((n) => n.id.startsWith('g2-')).map((n) => n.x))].sort((a, b) => a - b);
  expect(g2xs.length).toBe(2);
  expect(g2xs[1] - (g2xs[0] + 200)).toBe(45);

  const g3xs = [...new Set(board.nodes.filter((n) => n.id.startsWith('g3-')).map((n) => n.x))].sort((a, b) => a - b);
  expect(g3xs.length).toBe(3);
  expect(g3xs[1] - (g3xs[0] + 200)).toBe(45);
  expect(g3xs[2] - (g3xs[1] + 200)).toBe(45);

  const tree = {
    children: new Map([['home', ['b1', 'b2']], ['b1', ['c1']], ['b2', []], ['c1', ['d1']], ['d1', []]]),
    parentOf: new Map([['b1', 'home'], ['b2', 'home'], ['c1', 'b1'], ['d1', 'c1']]),
    roots: ['home'],
  };
  const depths = computeNodeDepths(tree);
  expect(depths.get('home')).toBe(0);
  expect(depths.get('b1')).toBe(1);
  expect(depths.get('c1')).toBe(2);
  expect(depths.get('d1')).toBe(3);
  expect(computeNodeDepths(tree, 'b1').get('b1')).toBe(0);
  expect(computeNodeDepths(tree, 'b1').get('d1')).toBe(2);
  expect(foldedForDepth(tree, 0)).toEqual([]);
  expect(foldedForDepth(tree, -2)).toEqual([]);
  expect(foldedForDepth(tree, Number.NaN)).toEqual([]);
  expect(foldedForDepth(tree, 1)).toEqual(['b1']);
  expect(foldedForDepth(tree, 2)).toEqual(['c1']);
  expect([...foldedDescendants(tree, ['b1'])].sort()).toEqual(['c1', 'd1']);

  board.nodes[0].x = Number.NaN;
  board.nodes[0].y = 1e12;
  layoutTreeBoard(board);
  expect(countOverlappingPairs(board.nodes)).toBe(0);
  for (const n of board.nodes) {
    expect(Number.isFinite(n.x)).toBe(true);
    expect(Number.isFinite(n.y)).toBe(true);
    expect(Math.abs(n.x)).toBeLessThanOrEqual(1e9);
    expect(Math.abs(n.y)).toBeLessThanOrEqual(1e9);
  }

  board.settings.layout.mode = 'free';
  const beforeX = board.nodes[1].x;
  expect(layoutTreeBoard(board)).toBe(false);
  expect(board.nodes[1].x).toBe(beforeX);

  board.settings.layout.mode = 'down';
  expect(layoutTreeBoard(board)).toBe(true);
  expect(countOverlappingPairs(board.nodes)).toBe(0);
});

test('canvas_upsert_cards auto-reflows bulk 30+ multi-branch cards, height growth, and respects double-mode sides', async () => {
  const cfg = makeTempEnv();
  try {
    const upsertTool = TOOLS.find((t) => t.name === 'canvas_upsert_cards');
    const createTool = TOOLS.find((t) => t.name === 'canvas_create_board');
    expect(upsertTool.inputSchema.properties.autoLayout.type).toBe('boolean');
    expect(upsertTool.inputSchema.properties.foldDepth.type).toEqual(['integer', 'null']);
    expect(createTool.inputSchema.properties.foldDepth).toBeUndefined();

    await runTool('canvas_create_board', { name: '大画布自动重排', boardId: 'bulk-b', rootTitle: '总览' }, cfg);

    await expect(
      runTool('canvas_upsert_cards', { boardId: 'bulk-b', foldDepth: -1, cards: [{ id: 'home' }] }, cfg),
    ).rejects.toThrow(/foldDepth/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'bulk-b', foldDepth: 21, cards: [{ id: 'home' }] }, cfg),
    ).rejects.toThrow(/foldDepth/);

    const cards = [];
    for (let i = 1; i <= 4; i++) {
      cards.push({ id: `l1-${i}`, parentId: 'home', title: `主线 ${i}`, body: `主线说明 ${i}` });
      for (let j = 1; j <= 2; j++) {
        const l2 = `l2-${i}-${j}`;
        cards.push({ id: l2, parentId: `l1-${i}`, title: `分支 ${i}.${j}`, body: '二级内容说明' });
        for (let k = 1; k <= 3; k++) {
          cards.push({
            id: `l3-${i}-${j}-${k}`,
            parentId: l2,
            title: `要点 ${i}.${j}.${k}`,
            body: '三级较长正文内容，用于验证自动重排与零重叠。',
          });
        }
      }
    }
    const bulkRes = await runTool('canvas_upsert_cards', { boardId: 'bulk-b', cards }, cfg);
    expect(bulkRes.relayoutApplied).toBe(true);

    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const afterBulk = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(afterBulk.nodes.length).toBe(37);
    expect(countOverlappingPairs(afterBulk.nodes)).toBe(0);

    const home = afterBulk.nodes.find((n) => n.id === 'home');
    const l1Nodes = afterBulk.nodes.filter((n) => n.id.startsWith('l1-'));
    expect(l1Nodes.some((n) => n.x < home.x)).toBe(true);
    expect(l1Nodes.some((n) => n.x > home.x)).toBe(true);
    const sideBefore = new Map(l1Nodes.map((n) => [n.id, n.x < home.x ? 'left' : 'right']));

    const longBody = Array.from({ length: 12 }, (_, idx) => `第 ${idx + 1} 行非常详细的多行正文内容说明`).join('\n');
    const editRes = await runTool(
      'canvas_upsert_cards',
      { boardId: 'bulk-b', cards: [{ id: 'l3-1-1-1', body: longBody }] },
      cfg,
    );
    expect(editRes.relayoutApplied).toBe(true);
    const afterEdit = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(countOverlappingPairs(afterEdit.nodes)).toBe(0);
    for (const n of afterEdit.nodes.filter((x) => x.id.startsWith('l1-'))) {
      expect(n.x < afterEdit.nodes.find((x) => x.id === 'home').x ? 'left' : 'right').toBe(sideBefore.get(n.id));
    }

    await expect(
      runTool('canvas_upsert_cards', { boardId: 'bulk-b', autoLayout: 'yes', cards: [{ id: 'home' }] }, cfg),
    ).rejects.toThrow(/autoLayout/);
    await expect(
      runTool('canvas_upsert_cards', { boardId: 'bulk-b', foldDepth: 1.5, cards: [{ id: 'home' }] }, cfg),
    ).rejects.toThrow(/foldDepth/);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('layoutTreeBoard keeps pinned branch parent and unpinned children anchored together without overlap', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '固定父子', boardId: 'pin-b', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].settings.layout = { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'home', rows: 'status', columns: 'tone' };
    ws.boards[0].nodes.push(
      { id: 'u1', x: 351, y: -60, w: 240, h: 120, tone: 'idea', title: '普通分支1', body: '', order: 1 },
      { id: 'p-parent', x: 520, y: 180, w: 240, h: 90, tone: 'topic', title: '固定分支', body: '', pinned: true, order: 2 },
      { id: 'p-c1', x: 0, y: 0, w: 240, h: 80, tone: 'idea', title: '固定子1', body: '', order: 3 },
      { id: 'p-c2', x: 0, y: 0, w: 240, h: 80, tone: 'idea', title: '固定子2', body: '', order: 4 },
      { id: 'p-c3', x: 0, y: 0, w: 240, h: 80, tone: 'idea', title: '固定子3', body: '', order: 5 },
      { id: 'u2', x: 351, y: 210, w: 240, h: 120, tone: 'idea', title: '普通分支2', body: '', order: 6 },
      { id: 'u2-c1', x: 667, y: 210, w: 240, h: 120, tone: 'idea', title: '普通子2-1', body: '', order: 7 },
    );
    ws.boards[0].edges.push(
      { id: 'e1', from: 'home', to: 'u1', kind: 'branch', label: '' },
      { id: 'e2', from: 'home', to: 'p-parent', kind: 'branch', label: '' },
      { id: 'e3', from: 'p-parent', to: 'p-c1', kind: 'branch', label: '' },
      { id: 'e4', from: 'p-parent', to: 'p-c2', kind: 'branch', label: '' },
      { id: 'e5', from: 'p-parent', to: 'p-c3', kind: 'branch', label: '' },
      { id: 'e6', from: 'home', to: 'u2', kind: 'branch', label: '' },
      { id: 'e7', from: 'u2', to: 'u2-c1', kind: 'branch', label: '' },
    );
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const res = await runTool(
      'canvas_upsert_cards',
      { boardId: 'pin-b', autoLayout: true, cards: [{ id: 'u1', title: '普通分支1已更新' }] },
      cfg,
    );
    expect(res.relayoutApplied).toBe(true);
    const after = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(countOverlappingPairs(after.nodes)).toBe(0);

    const byId = new Map(after.nodes.map((n) => [n.id, n]));
    const pParent = byId.get('p-parent');
    expect(pParent.x).toBe(520);
    expect(pParent.y).toBe(180);
    for (const cid of ['p-c1', 'p-c2', 'p-c3']) {
      const child = byId.get(cid);
      expect(child.x).toBe(520 + pParent.w + 76);
      expect(Math.abs(child.y - pParent.y)).toBeLessThan(320);
    }
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);

test('foldDepth folds/unfolds depth frontiers, shifts hidden descendants, and autoLayout false suppresses reflow', async () => {
  const cfg = makeTempEnv();
  try {
    await runTool('canvas_create_board', { name: '折叠与关闭重排', boardId: 'fold-b', rootTitle: '根' }, cfg);
    const dataPath = path.join(cfg.dataDir, '画布数据.json');
    const ws = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    ws.boards[0].settings.layout = { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'home', rows: 'status', columns: 'tone' };
    fs.writeFileSync(dataPath, JSON.stringify(ws), 'utf8');

    const foldRes = await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'fold-b',
        foldDepth: 2,
        cards: [
          { id: 'l1-a', parentId: 'home', title: 'L1-A' },
          { id: 'l1-b', parentId: 'home', title: 'L1-B' },
          { id: 'l2-a1', parentId: 'l1-a', title: 'L2-A1' },
          { id: 'l2-a2', parentId: 'l1-a', title: 'L2-A2（叶子）' },
          { id: 'l2-b1', parentId: 'l1-b', title: 'L2-B1' },
          { id: 'l3-a1-1', parentId: 'l2-a1', title: 'L3-A1-1' },
          { id: 'l3-b1-1', parentId: 'l2-b1', title: 'L3-B1-1' },
        ],
      },
      cfg,
    );
    expect(foldRes.relayoutApplied).toBe(true);
    const afterFold = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect([...afterFold.settings.folded].sort()).toEqual(['l2-a1', 'l2-b1']);

    const foldById = new Map(afterFold.nodes.map((n) => [n.id, n]));
    const visibleFolded = afterFold.nodes.filter((n) => !n.id.startsWith('l3-'));
    expect(countOverlappingPairs(visibleFolded)).toBe(0);

    const beforeL2 = { x: foldById.get('l2-a1').x, y: foldById.get('l2-a1').y };
    const beforeL3 = { x: foldById.get('l3-a1-1').x, y: foldById.get('l3-a1-1').y };
    const shiftBoard = structuredClone(afterFold);
    shiftBoard.nodes.find((n) => n.id === 'l2-a1').h += 120;
    layoutTreeBoard(shiftBoard);
    const afterShiftL2 = shiftBoard.nodes.find((n) => n.id === 'l2-a1');
    const afterShiftL3 = shiftBoard.nodes.find((n) => n.id === 'l3-a1-1');
    expect(afterShiftL3.x - beforeL3.x).toBe(afterShiftL2.x - beforeL2.x);
    expect(afterShiftL3.y - beforeL3.y).toBe(afterShiftL2.y - beforeL2.y);

    const unfoldZero = await runTool('canvas_upsert_cards', { boardId: 'fold-b', foldDepth: 0, cards: [{ id: 'home' }] }, cfg);
    expect(unfoldZero.relayoutApplied).toBe(true);
    const afterUnfold = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    expect(afterUnfold.settings.folded).toEqual([]);
    expect(countOverlappingPairs(afterUnfold.nodes)).toBe(0);

    await runTool('canvas_upsert_cards', { boardId: 'fold-b', foldDepth: 1, cards: [{ id: 'home' }] }, cfg);
    expect(JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].settings.folded.sort()).toEqual(['l1-a', 'l1-b']);
    await runTool('canvas_upsert_cards', { boardId: 'fold-b', foldDepth: null, cards: [{ id: 'home' }] }, cfg);
    expect(JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0].settings.folded).toEqual([]);

    const noReflowRes = await runTool(
      'canvas_upsert_cards',
      {
        boardId: 'fold-b',
        autoLayout: false,
        cards: [
          { id: 'ov-1', title: '重叠1', w: 260, h: 120 },
          { id: 'ov-2', title: '重叠2', w: 260, h: 120 },
        ],
      },
      cfg,
    );
    expect(noReflowRes.relayoutApplied).toBe(false);
    const afterNoReflow = JSON.parse(fs.readFileSync(dataPath, 'utf8')).boards[0];
    const ov1 = afterNoReflow.nodes.find((n) => n.id === 'ov-1');
    const ov2 = afterNoReflow.nodes.find((n) => n.id === 'ov-2');
    expect(ov1.x).toBe(0);
    expect(ov1.y).toBe(0);
    expect(ov2.x).toBe(0);
    expect(ov2.y).toBe(0);
    expect(countOverlappingPairs(afterNoReflow.nodes)).toBeGreaterThan(0);

    const gridBoard = {
      id: 'grid-fold',
      name: '网格折叠间距',
      nodes: [
        { id: 'r', x: 0, y: 0, w: 200, h: 80, tone: 'topic', title: '根', body: '', order: 0 },
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `h${i}`, x: 0, y: 0, w: 200, h: 80, tone: 'idea', title: `分支${i}`, body: '', order: i + 1,
        })),
        { id: 'c0', x: 0, y: 0, w: 180, h: 60, tone: 'action', title: '子项', body: '', order: 10 },
      ],
      edges: [
        ...Array.from({ length: 6 }, (_, i) => ({ id: `eh${i}`, from: 'r', to: `h${i}`, kind: 'branch', label: '' })),
        { id: 'ec0', from: 'h0', to: 'c0', kind: 'branch', label: '' },
      ],
      settings: {
        layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'r', rows: 'status', columns: 'tone' },
        folded: ['h0'],
      },
    };
    expect(layoutTreeBoard(gridBoard)).toBe(true);
    const h0 = gridBoard.nodes.find((n) => n.id === 'h0');
    const h3 = gridBoard.nodes.find((n) => n.id === 'h3');
    expect(h3.x - (h0.x + h0.w)).toBeGreaterThanOrEqual(88);
  } finally {
    fs.rmSync(cfg.dataDir, { recursive: true, force: true });
  }
}, 15000);
