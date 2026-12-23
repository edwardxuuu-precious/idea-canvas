import { expect, test } from 'bun:test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

function loadFrontendModules() {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const dataSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/02-data.js', import.meta.url)), 'utf8');
  const layoutSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/04-layout.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const clipSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/10-clipboard.js', import.meta.url)), 'utf8');
  const layoutEnd = layoutSrc.indexOf('const layoutOptions =');
  const layoutModuleSrc = layoutEnd >= 0 ? layoutSrc.slice(0, layoutEnd) : layoutSrc;
  const curveStart = renderSrc.indexOf('function connectionSide(');
  const curveEnd = renderSrc.indexOf('let nodeDepths =');
  const curveModuleSrc = renderSrc.slice(curveStart, curveEnd);
  const parseMdStart = clipSrc.indexOf('function parseMarkdownTree(');
  const parseMdEnd = clipSrc.indexOf('function buildInternalClipboard(');
  const parseMdSrc = clipSrc.slice(parseMdStart, parseMdEnd);

  const factory = new Function(
    'clamp',
    'richContent',
    `${richSrc}\n${dataSrc}\n${layoutModuleSrc}\n${curveModuleSrc}\n${parseMdSrc}\nreturn { trimUnicode, sliceChars, utf8Slice, safeExternalUrl, cleanSourceUrl, CanvasData, CanvasLayout, linkCurve, routedBranchCurve, branchEdgeCurve, parseMarkdownTree };`,
  );
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const richContent = (html) => ({ text: String(html || ''), html: String(html || '') });
  return factory(clamp, richContent);
}

const {
  trimUnicode, sliceChars, utf8Slice, safeExternalUrl, cleanSourceUrl, CanvasData, CanvasLayout, linkCurve, routedBranchCurve, branchEdgeCurve, parseMarkdownTree,
} = loadFrontendModules();

test('CanvasData.parse migrates legacy default appearance and preserves valid subBoard links', () => {
  const legacy = {
    version: 3,
    activeId: 'b1',
    boards: [
      {
        id: 'b1',
        name: '主画布',
        view: null,
        nodes: [{ id: 'n1', x: 0, y: 0, w: 200, h: 100, tone: 'topic', title: '主卡', body: '', subBoardId: 'b2' }],
        edges: [],
        settings: {
          appearance: { background: '#f6f6ef', gridColor: '#a7b3a4', gridSize: 23, accent: '#347853', grid: 'dots' },
        },
      },
      {
        id: 'b2',
        name: '子画布',
        view: null,
        nodes: [{ id: 'n2', x: 10, y: 10, w: 200, h: 100, tone: 'idea', title: '子卡', body: '' }],
        edges: [],
        settings: { parentId: 'b1' },
      },
    ],
    themes: [],
  };
  const parsed = CanvasData.parse(JSON.stringify(legacy));
  expect(parsed.boards[0].settings.appearance.background).toBe('#f8f9fb');
  expect(parsed.boards[0].settings.appearance.grid).toBe('none');
  expect(parsed.boards[0].settings.appearance.accent).toBe('#0f766e');
  expect(parsed.boards[0].nodes[0].subBoardId).toBe('b2');
  expect(parsed.boards[1].settings.parentId).toBe('b1');
});

test('CanvasLayout tree, project, align, and compute behave consistently', () => {
  const nodes = [
    { id: 'r', x: 0, y: 0, w: 200, h: 100, tone: 'topic' },
    { id: 'a', x: 300, y: 0, w: 180, h: 80, tone: 'idea', order: 0 },
    { id: 'b', x: 300, y: 140, w: 180, h: 80, tone: 'action', order: 1 },
    { id: 'c', x: 560, y: 140, w: 180, h: 80, tone: 'reference', order: 2 },
  ];
  const edges = [
    { id: 'e1', from: 'r', to: 'a', kind: 'branch', label: '' },
    { id: 'e2', from: 'r', to: 'b', kind: 'branch', label: '' },
    { id: 'e3', from: 'b', to: 'c', kind: 'link', label: '' },
  ];
  const hierarchy = CanvasLayout.tree(nodes, edges);
  expect(hierarchy.roots).toEqual(['r']);
  expect(hierarchy.parent.get('c')).toBe('b');
  expect(CanvasLayout.subtree(hierarchy, 'b')).toEqual(['b', 'c']);

  const sub = CanvasLayout.project(hierarchy, new Set(['b', 'c']));
  expect(sub.roots).toEqual(['b']);
  expect(sub.children.get('b')).toEqual(['c']);

  const aligned = CanvasLayout.align([nodes[1], nodes[2]], 'left');
  expect(aligned.get('a').x).toBe(300);
  expect(aligned.get('b').x).toBe(300);

  const computed = CanvasLayout.compute(nodes, edges, { mode: 'right', nodeGap: 24, levelGap: 76 });
  expect(computed.positions.size).toBe(4);
  expect(computed.positions.get('a').x).toBeGreaterThan(computed.positions.get('r').x);
});

test('utf8Slice, cleanSourceUrl, and CanvasData.parse provenance limits match DiskWorkspace', () => {
  expect(utf8Slice('你好世界', 6)).toBe('你好');
  expect(Buffer.byteLength(utf8Slice('🚀🔥💡', 7), 'utf8')).toBeLessThanOrEqual(7);
  expect(cleanSourceUrl('docs/调研记录/访谈.md#L10')).toBe('docs/调研记录/访谈.md#L10');
  expect(cleanSourceUrl('https://example.com/a?x=1')).toBe('https://example.com/a?x=1');
  expect(cleanSourceUrl('javascript:alert(1)')).toBe('');

  const longNote = '中'.repeat(5000); // 15,000 bytes <= 16,000 limit
  const overNote = '中'.repeat(6000); // 18,000 bytes > 16,000 limit
  const sources64 = Array.from({ length: 64 }, (_, i) => ({
    label: `来源-${i}`,
    url: `docs/调研记录/第${i}份.md`,
  }));
  const ws = {
    version: 3,
    activeId: 'b1',
    boards: [
      {
        id: 'b1',
        name: '边界测试',
        view: null,
        nodes: [
          {
            id: 'n1', x: 0, y: 0, w: 240, h: 120, tone: 'topic', title: 'T1', body: '',
            note: longNote, sources: sources64,
          },
          {
            id: 'n2', x: 300, y: 0, w: 240, h: 120, tone: 'idea', title: 'T2', body: '',
            note: overNote, richBody: null,
          },
        ],
        edges: [],
        settings: {},
      },
    ],
    themes: [],
  };
  const parsed = CanvasData.parse(JSON.stringify(ws));
  expect(parsed.boards[0].nodes[0].note).toBe(longNote);
  expect(parsed.boards[0].nodes[0].sources.length).toBe(64);
  expect(parsed.boards[0].nodes[0].sources[0].url).toBe('docs/调研记录/第0份.md');
  expect(Buffer.byteLength(parsed.boards[0].nodes[1].note, 'utf8')).toBeLessThanOrEqual(16_000);
  expect(parsed.boards[0].nodes[1].richBody).toBeUndefined();
});

test('parseMarkdownTree preserves fenced code blocks and [✓] checklists', () => {
  const md = [
    '# 主题',
    '## 脚本示例',
    '```python',
    '# python comment should not become heading',
    '- not a list item',
    '```',
    '- [✓] 已完成的行动项',
    '  补充验收说明',
  ].join('\n');
  const tree = parseMarkdownTree(md);
  expect(tree).not.toBeNull();
  expect(tree.nodes.length).toBe(3);
  expect(tree.nodes[1].body).toContain('# python comment should not become heading');
  expect(tree.nodes[1].body).toContain('- not a list item');
  expect(tree.nodes[2].tone).toBe('action');
  expect(tree.nodes[2].body).toContain('- [✓] 已完成的行动项');
  expect(tree.nodes[2].body).toContain('补充验收说明');
});

test('CanvasLayout supports all 7 layout modes, edge cases, and orient safely', () => {
  const empty = CanvasLayout.compute([], [], { mode: 'right' });
  expect(empty.positions.size).toBe(0);

  const nodes = [
    { id: 'r', x: 0, y: 0, w: 220, h: 110, tone: 'topic', order: 0 },
    { id: 'a', x: 300, y: -60, w: 180, h: 80, tone: 'idea', status: 'pending', priority: 'high', order: 1 },
    { id: 'b', x: -300, y: 60, w: 180, h: 80, tone: 'action', status: 'reviewed', priority: 'star', order: 2 },
    { id: 'loose', x: 500, y: 300, w: 160, h: 70, tone: 'question', order: 3 },
  ];
  const edges = [
    { id: 'e1', from: 'r', to: 'a', kind: 'branch', label: '' },
    { id: 'e2', from: 'r', to: 'b', kind: 'branch', label: '' },
    { id: 'e3', from: 'a', to: 'b', kind: 'link', label: '' },
  ];
  const statuses = [
    { id: 'pending', name: '待验证', color: '#ad7429', icon: '○' },
    { id: 'reviewed', name: '已复盘', color: '#3d7c61', icon: '✓' },
  ];
  for (const mode of ['right', 'double', 'down', 'free', 'timeline', 'matrix', 'fishbone']) {
    const res = CanvasLayout.compute(nodes, edges, {
      mode, nodeGap: 24, levelGap: 76, rootId: 'r', statuses, rows: 'status', columns: 'tone',
    });
    expect(res.positions.size).toBe(4);
    for (const pos of res.positions.values()) {
      expect(Number.isFinite(pos.x)).toBe(true);
      expect(Number.isFinite(pos.y)).toBe(true);
    }
  }
  const allPinned = nodes.map((n) => ({ ...n, pinned: true }));
  const pinnedRes = CanvasLayout.compute(allPinned, edges, { mode: 'right' });
  expect(pinnedRes.positions.get('a')).toEqual({ x: 300, y: -60 });
});

test('CanvasData.exportHtml preserves clean static shell and escapes embedded workspace JSON', () => {
  const bundled = fs.readFileSync(fileURLToPath(new URL('../想法画布.html', import.meta.url)), 'utf8');
  const ws = {
    version: 3,
    activeId: 'b1',
    boards: [
      {
        id: 'b1',
        name: '导出测试',
        view: null,
        nodes: [{ id: 'n1', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '<script>alert(1)</script>&', body: 'ok' }],
        edges: [],
        settings: CanvasData.newSettings(),
      },
    ],
    themes: [],
  };
  const exported = CanvasData.exportHtml(bundled, ws);
  expect(exported.startsWith('<!doctype html>\n<html lang="zh-CN">')).toBe(true);
  const headSlice = exported.slice(0, 240);
  expect(headSlice).not.toContain('data-chrome');
  expect(headSlice).not.toContain('data-desktop');
  expect(headSlice).not.toContain('style=');
  expect(exported).toContain('<!-- LOCAL_CANVAS_SYNC -->');
  expect(exported).not.toContain('<script>alert(1)</script>');
  const m = exported.match(/<script id="canvas-data" type="application\/json">([\s\S]*?)<\/script>/);
  expect(m).not.toBeNull();
  const payload = JSON.parse(m[1]);
  const reparsed = CanvasData.parse(JSON.stringify(payload.workspace));
  expect(reparsed.boards[0].nodes[0].title).toBe('<script>alert(1)</script>&');
});

test('writeClipboardText routes desktop IPC, secure navigator.clipboard, and non-secure file:// execCommand fallback', async () => {
  const clipSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/10-clipboard.js', import.meta.url)), 'utf8');
  const start = clipSrc.indexOf('function copyTextWithExecCommand(');
  const end = clipSrc.indexOf('async function copySelectionAsMarkdown(');
  const helperSrc = clipSrc.slice(start, end);

  const loadHelper = (env) => new Function(
    'window', 'navigator', 'document', 'desktop',
    `${helperSrc}\nreturn { writeClipboardText };`,
  )(env.window, env.navigator, env.document, env.desktop);

  // 1. Direct clipboardData (copy/cut DOM event)
  let eventText = '';
  const { writeClipboardText: writeEvent } = loadHelper({ window: { isSecureContext: false }, navigator: {}, document: {}, desktop: null });
  expect(await writeEvent('from-event', { setData: (_t, v) => { eventText = v; } })).toBe(true);
  expect(eventText).toBe('from-event');

  // 2. macOS desktop bridge takes priority over navigator.clipboard on file://
  let ipcPayload = null;
  const { writeClipboardText: writeDesktop } = loadHelper({
    window: { isSecureContext: false },
    navigator: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    document: {},
    desktop: { postMessage: async (msg) => { ipcPayload = msg; return true; } },
  });
  expect(await writeDesktop('# 桌面剪贴板')).toBe(true);
  expect(ipcPayload).toEqual({ operation: 'clipboard-write', text: '# 桌面剪贴板' });

  // 3. Non-secure file:// HTML falls back synchronously to execCommand('copy') and restores focus
  let restoredFocus = false;
  let copiedText = '';
  let removed = false;
  const prevActive = { focus: () => { restoredFocus = true; } };
  const fakeDoc = {
    activeElement: prevActive,
    body: { append: (el) => { fakeDoc._appended = el; } },
    contains: (el) => el === prevActive,
    createElement: () => ({
      value: '',
      style: {},
      setAttribute() {},
      focus() {},
      select() {},
      setSelectionRange() {},
      remove() { removed = true; },
    }),
    execCommand: (cmd) => {
      if (cmd === 'copy') {
        copiedText = fakeDoc._appended.value;
        return true;
      }
      return false;
    },
  };
  let asyncClipCalled = false;
  const { writeClipboardText: writeFile } = loadHelper({
    window: { isSecureContext: false },
    navigator: { clipboard: { writeText: async () => { asyncClipCalled = true; } } },
    document: fakeDoc,
    desktop: null,
  });
  expect(await writeFile('离线 HTML 复制')).toBe(true);
  expect(asyncClipCalled).toBe(false);
  expect(copiedText).toBe('离线 HTML 复制');
  expect(removed).toBe(true);
  expect(restoredFocus).toBe(true);
});

test('CanvasExport includes matrix, timeline, and fishbone guides in full-board SVG export and omits them for single-card export', () => {
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');
  const canvasExportSrc = exportSrc.slice(exportStart);

  const nodes = [
    { id: 'r', x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '核心主题', body: '', status: 'pending' },
    { id: 'a', x: 320, y: 0, w: 180, h: 80, tone: 'idea', title: '子想法', body: '', status: 'reviewed' },
    { id: 'b', x: 320, y: 120, w: 180, h: 80, tone: 'action', title: '行动项', body: '', status: 'pending' },
  ];
  const edges = [
    { id: 'e1', from: 'r', to: 'a', kind: 'branch', label: '' },
    { id: 'e2', from: 'r', to: 'b', kind: 'branch', label: '' },
  ];
  const statuses = [
    { id: 'pending', name: '待验证', color: '#ad7429', icon: '○' },
    { id: 'reviewed', name: '已复盘', color: '#3d7c61', icon: '✓' },
  ];
  const currentBoard = {
    id: 'b1',
    name: '导图',
    nodes,
    edges,
    settings: {
      ...CanvasData.newSettings(),
      statuses,
      frames: [],
      guides: [],
    },
  };
  let currentLayout = { options: currentBoard.settings.layout, guides: [] };

  const fakeCtx = {
    font: '',
    fillStyle: '',
    measureText: (t) => ({ width: [...String(t)].length * 10 }),
  };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: () => ({ getContext: () => fakeCtx }),
  };
  const fakeViewport = {
    classList: { contains: () => false, remove() {}, toggle() {} },
  };
  const makeCardView = (n) => ({
    element: {
      hidden: false,
      dataset: { profile: 'title', tone: n.tone },
      offsetWidth: n.w,
      offsetHeight: n.h,
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: n.w, height: n.h }),
      querySelector: () => null,
    },
    status: { hidden: true },
    title: { hidden: false, textContent: n.title, offsetLeft: 12, offsetTop: 12, offsetWidth: 160, offsetHeight: 24, offsetParent: null },
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true, textContent: '', offsetLeft: 12, offsetTop: 48, offsetWidth: 120, offsetHeight: 18, offsetParent: null },
    meta: { hidden: true, children: [] },
    cover: { hidden: true, querySelector: () => null },
  });
  const cardIndex = new Map(nodes.map((n) => [n.id, makeCardView(n)]));
  for (const v of cardIndex.values()) {
    v.title.offsetParent = v.element;
    v.doneToggle.offsetParent = v.element;
  }

  let focused = false;
  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${canvasExportSrc}\nreturn { CanvasExport };`,
  )(
    fakeDoc,
    (_el, pseudo) => pseudo === '::before'
      ? { content: '""', display: 'block', width: '3px', top: '12px', bottom: '12px', backgroundColor: '#0f766e' }
      : {
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '20px',
        color: '#0f172a', backgroundColor: 'color(srgb 0.934 0.962 0.96)', backgroundImage: 'none', borderTopColor: '#e2e8f0',
        borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '7px', display: 'inline-flex', opacity: '0.82',
        getPropertyValue: (k) => ({ '--ink': '#0f172a', '--ink-soft': '#475569', '--paper': '#ffffff', '--line': '#e2e8f0', '--board-accent': '#0f766e', '--guide-ink': '#0f766e' }[k] || ''),
      },
    fakeViewport,
    () => currentBoard,
    () => currentLayout,
    { hidden: new Set(), dimmed: new Set() },
    (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }),
    (rects) => ({ left: Math.min(...rects.map((r) => r.x)), top: Math.min(...rects.map((r) => r.y)), right: Math.max(...rects.map((r) => r.x + r.w)), bottom: Math.max(...rects.map((r) => r.y + r.h)), w: 100, h: 100 }),
    {
      frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 },
      frameLabelInk: () => '#ffffff',
      paddedBounds: () => null,
      orderedFrames: (entries) => entries,
      frameRect: () => null,
      isFocused: () => focused,
    },
    CanvasLayout,
    (tracks, value) => tracks.find((t) => value >= t.start && value < t.end),
    CanvasLayout.tree(nodes, edges),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    cardIndex,
    (n) => n.title,
    (value, low, high) => Math.max(low, Math.min(high, value)),
  );

  for (const mode of ['matrix', 'timeline', 'fishbone']) {
    const opts = { ...currentBoard.settings.layout, mode, rows: 'status', columns: 'tone', statuses };
    const computed = CanvasLayout.compute(nodes, edges, opts);
    expect(computed.guides.length).toBeGreaterThan(0);
    for (const n of nodes) Object.assign(n, computed.positions.get(n.id));
    currentLayout = { options: opts, guides: computed.guides };

    const fullScene = CanvasExport.scene(null);
    const fullSvg = CanvasExport.toSVG(fullScene);
    // color(srgb ...) must be normalized to SVG 1.1 rgb(...) and 3px left bar must be emitted
    expect(fullSvg).not.toContain('color(srgb');
    expect(fullSvg).toContain('rgb(238, 245, 245)');
    expect(fullScene.shapes.some((s) => s.type === 'rect' && s.w === 3 && s.fill === '#0f766e')).toBe(true);
    const guideLines = fullScene.shapes.filter((s) => s.type === 'path' && s.opacity === 0.42);
    expect(guideLines.length).toBe(computed.guides.filter((g) => g.kind === 'line').length);
    if (mode === 'matrix') {
      expect(fullSvg).toContain('待验证');
      expect(fullSvg).toContain('已复盘');
      expect(fullSvg).toContain('主题');
      expect(fullSvg).toContain('paint-order="stroke"');
      expect(fullScene.shapes.some((s) => s.type === 'rect' && s.fillOpacity === 0.045)).toBe(true);
      expect(fullScene.shapes.some((s) => s.type === 'path' && s.opacity === 0.28)).toBe(true);
    } else if (mode === 'timeline') {
      expect(fullSvg).toContain('>1</tspan>');
      expect(fullSvg).toContain('>2</tspan>');
    }
    const singleScene = CanvasExport.scene(['a']);
    expect(singleScene.shapes.some((s) => s.type === 'path' && s.opacity === 0.42)).toBe(false);
    focused = true;
    const focusedScene = CanvasExport.scene(null);
    expect(focusedScene.shapes.some((s) => s.type === 'path' && s.opacity === 0.42)).toBe(false);
    focused = false;
  }

  // Visible .done-toggle renders into SVG export
  cardIndex.get('a').doneToggle.hidden = false;
  cardIndex.get('a').doneToggle.textContent = '已完成 2 项';
  const doneSvg = CanvasExport.toSVG(CanvasExport.scene(['a']));
  expect(doneSvg).toContain('▸ 已完成 2 项');
  cardIndex.get('a').doneToggle.hidden = true;
});

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function assertNoOverlaps(rects) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(rectsOverlap(rects[i], rects[j])).toBe(false);
    }
  }
}

function sampleSvgPath(d, steps = 40) {
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/g) || [];
  const points = [];
  let i = 0;
  let cur = { x: 0, y: 0 };
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cur = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
      points.push(cur);
    } else if (cmd === 'L') {
      const next = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        points.push({ x: cur.x + (next.x - cur.x) * t, y: cur.y + (next.y - cur.y) * t });
      }
      cur = next;
    } else if (cmd === 'Q') {
      const ctrl = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
      const next = { x: Number(tokens[i++]), y: Number(tokens[i++]) };
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        points.push({
          x: u * u * cur.x + 2 * u * t * ctrl.x + t * t * next.x,
          y: u * u * cur.y + 2 * u * t * ctrl.y + t * t * next.y,
        });
      }
      cur = next;
    }
  }
  return points;
}

function pointInRect(p, r) {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

function makeStarTree(count, w = 200, h = 80) {
  const nodes = [{ id: 'root', x: 0, y: 0, w, h: 100, tone: 'topic', order: 0 }];
  const edges = [];
  for (let i = 0; i < count; i++) {
    const id = `c${i}`;
    nodes.push({ id, x: 0, y: i * 100, w, h, tone: 'idea', order: i + 1 });
    edges.push({ id: `e${i}`, from: 'root', to: id, kind: 'branch', label: '' });
  }
  return { nodes, edges };
}

test('CanvasLayout wraps ≥5 leaf children into 2–3 column-major grids in right mode and keeps exceptions single-column', () => {
  const opts = { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' };

  const tree6 = makeStarTree(6, 200, 80);
  const res6 = CanvasLayout.compute(tree6.nodes, tree6.edges, opts);
  const placed6 = tree6.nodes.map((n) => ({ ...n, ...res6.positions.get(n.id) }));
  assertNoOverlaps(placed6);
  const kids6 = placed6.slice(1);
  const xs6 = [...new Set(kids6.map((n) => n.x))].sort((a, b) => a - b);
  expect(xs6.length).toBe(2);
  expect(kids6.slice(0, 3).every((n) => n.x === xs6[0])).toBe(true);
  expect(kids6.slice(3, 6).every((n) => n.x === xs6[1])).toBe(true);
  expect(kids6[0].y).toBeLessThan(kids6[1].y);
  expect(kids6[1].y).toBeLessThan(kids6[2].y);
  expect(kids6[3].y).toBeLessThan(kids6[4].y);
  expect(kids6[4].y).toBeLessThan(kids6[5].y);

  const tree4 = makeStarTree(4, 200, 80);
  const res4 = CanvasLayout.compute(tree4.nodes, tree4.edges, opts);
  const xs4 = new Set(tree4.nodes.slice(1).map((n) => res4.positions.get(n.id).x));
  expect(xs4.size).toBe(1);

  const treeGrand = makeStarTree(6, 200, 80);
  treeGrand.nodes.push({ id: 'g0', x: 0, y: 0, w: 200, h: 80, tone: 'action', order: 99 });
  treeGrand.edges.push({ id: 'eg', from: 'c0', to: 'g0', kind: 'branch', label: '' });
  const resGrand = CanvasLayout.compute(treeGrand.nodes, treeGrand.edges, opts);
  const xsGrand = new Set(treeGrand.nodes.slice(1, 7).map((n) => resGrand.positions.get(n.id).x));
  expect(xsGrand.size).toBe(1);

  const tree10 = makeStarTree(10, 200, 80);
  const res10 = CanvasLayout.compute(tree10.nodes, tree10.edges, opts);
  const placed10 = tree10.nodes.map((n) => ({ ...n, ...res10.positions.get(n.id) }));
  assertNoOverlaps(placed10);
  const kids10 = placed10.slice(1);
  const xs10 = [...new Set(kids10.map((n) => n.x))].sort((a, b) => a - b);
  expect(xs10.length).toBe(3);
  expect(kids10.slice(0, 4).every((n) => n.x === xs10[0])).toBe(true);
  expect(kids10.slice(4, 8).every((n) => n.x === xs10[1])).toBe(true);
  expect(kids10.slice(8, 10).every((n) => n.x === xs10[2])).toBe(true);

  const resDown = CanvasLayout.compute(tree6.nodes, tree6.edges, { ...opts, mode: 'down' });
  const ysDown = new Set(tree6.nodes.slice(1).map((n) => resDown.positions.get(n.id).y));
  expect(ysDown.size).toBe(1);

  const mixedNodes = [
    { id: 'r', x: 0, y: 0, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'a', x: 0, y: 0, w: 180, h: 80, tone: 'idea', order: 1 },
    { id: 'b', x: 0, y: 0, w: 180, h: 80, tone: 'idea', order: 2 },
    { id: 'b1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', order: 3 },
    { id: 'b2', x: 0, y: 0, w: 180, h: 80, tone: 'action', order: 4 },
  ];
  const mixedEdges = [
    { id: 'ea', from: 'r', to: 'a', kind: 'branch', label: '' },
    { id: 'eb', from: 'r', to: 'b', kind: 'branch', label: '' },
    { id: 'eb1', from: 'b', to: 'b1', kind: 'branch', label: '' },
    { id: 'eb2', from: 'b1', to: 'b2', kind: 'branch', label: '' },
  ];
  for (let i = 0; i < 6; i++) {
    const id = `al${i}`;
    mixedNodes.push({ id, x: 0, y: 0, w: i >= 3 ? 500 : 160, h: 80, tone: 'idea', order: 10 + i });
    mixedEdges.push({ id: `eal${i}`, from: 'a', to: id, kind: 'branch', label: '' });
  }
  const mixedRes = CanvasLayout.compute(mixedNodes, mixedEdges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'r' });
  expect(mixedRes.positions.get('b2').x).toBe(788);

  const tree6Hierarchy = CanvasLayout.tree(tree6.nodes, tree6.edges);
  const reflow6 = CanvasLayout.reflowBranch(tree6.nodes, tree6Hierarchy, 'root', opts);
  expect(new Set([...reflow6.values()].map((p) => p.x)).size).toBe(2);
});

test('CanvasLayout double mode mirrors leaf-grid columns leftwards without overlap', () => {
  const nodes = [
    { id: 'root', x: 0, y: 0, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'rightLeg', x: 280, y: 0, w: 180, h: 80, tone: 'idea', order: 1 },
    { id: 'leftLeg', x: -280, y: 0, w: 180, h: 80, tone: 'idea', order: 2 },
  ];
  const edges = [
    { id: 'er', from: 'root', to: 'rightLeg', kind: 'branch', label: '' },
    { id: 'el', from: 'root', to: 'leftLeg', kind: 'branch', label: '' },
  ];
  for (let i = 0; i < 6; i++) {
    const id = `lc${i}`;
    nodes.push({ id, x: -500, y: i * 90, w: 200, h: 80, tone: 'action', order: 10 + i });
    edges.push({ id: `elc${i}`, from: 'leftLeg', to: id, kind: 'branch', label: '' });
  }
  const preferredSides = new Map([['rightLeg', 'right'], ['leftLeg', 'left']]);
  const res = CanvasLayout.compute(nodes, edges, {
    mode: 'double', nodeGap: 24, levelGap: 76, rootId: 'root', preferredSides,
  });
  const placed = nodes.map((n) => ({ ...n, ...res.positions.get(n.id) }));
  assertNoOverlaps(placed);
  const byId = new Map(placed.map((n) => [n.id, n]));
  const root = byId.get('root');
  const leg = byId.get('leftLeg');
  expect(leg.x + leg.w).toBeLessThan(root.x);
  const leaves = placed.filter((n) => n.id.startsWith('lc'));
  const xs = [...new Set(leaves.map((n) => n.x))].sort((a, b) => b - a);
  expect(xs.length).toBe(2);
  expect(xs[0] + 200).toBeLessThan(leg.x);
  expect(xs[1] + 200).toBeLessThan(xs[0]);
});

test('routedBranchCurve routes around column-1 cards without entering them on both right and left sides', () => {
  const tree6 = makeStarTree(6, 200, 80);
  const resRight = CanvasLayout.compute(tree6.nodes, tree6.edges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' });
  const rightRects = tree6.nodes.map((n) => ({ ...n, ...resRight.positions.get(n.id) }));
  const rootRight = rightRects[0];
  const col1Right = rightRects.slice(1, 4);
  const col2Right = rightRects.slice(4, 7);

  for (const child of col1Right) {
    const siblings = rightRects.slice(1).filter((n) => n.id !== child.id);
    expect(routedBranchCurve(rootRight, child, siblings, 24)).toBeNull();
  }
  for (const child of col2Right) {
    const siblings = rightRects.slice(1).filter((n) => n.id !== child.id);
    const curve = routedBranchCurve(rootRight, child, siblings, 24);
    expect(curve).not.toBeNull();
    expect(curve.start).toEqual({ x: rootRight.x + rootRight.w + 2, y: rootRight.y + rootRight.h / 2, dx: -1, dy: 0 });
    expect(curve.end).toEqual({ x: child.x - 3, y: child.y + child.h / 2, dx: 1, dy: 0 });
    expect(curve.label).toBeDefined();
    for (const pt of sampleSvgPath(curve.path)) {
      for (const blocker of col1Right) expect(pointInRect(pt, blocker)).toBe(false);
    }
  }

  const leftParent = { id: 'lp', x: -256, y: 0, w: 180, h: 80 };
  const leftSiblings = [
    { id: 'l0', x: -532, y: 0, w: 200, h: 80 },
    { id: 'l1', x: -532, y: 104, w: 200, h: 80 },
    { id: 'l2', x: -532, y: 208, w: 200, h: 80 },
    { id: 'l3', x: -768, y: 0, w: 200, h: 80 },
    { id: 'l4', x: -768, y: 104, w: 200, h: 80 },
    { id: 'l5', x: -768, y: 208, w: 200, h: 80 },
  ];
  for (const child of leftSiblings.slice(3)) {
    const curve = routedBranchCurve(leftParent, child, leftSiblings.filter((s) => s.id !== child.id), 24);
    expect(curve).not.toBeNull();
    expect(curve.start).toEqual({ x: leftParent.x - 2, y: leftParent.y + leftParent.h / 2, dx: 1, dy: 0 });
    expect(curve.end).toEqual({ x: child.x + child.w + 3, y: child.y + child.h / 2, dx: -1, dy: 0 });
    for (const pt of sampleSvgPath(curve.path)) {
      for (const blocker of leftSiblings.slice(0, 3)) expect(pointInRect(pt, blocker)).toBe(false);
    }
  }

  const tree10 = makeStarTree(10, 200, 80);
  const res10 = CanvasLayout.compute(tree10.nodes, tree10.edges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' });
  const rects10 = tree10.nodes.map((n) => ({ ...n, ...res10.positions.get(n.id) }));
  const col3Blockers = rects10.slice(1, 9);
  for (const child of rects10.slice(9)) {
    const siblings = rects10.slice(1).filter((n) => n.id !== child.id);
    const curve = routedBranchCurve(rects10[0], child, siblings, 24);
    expect(curve).not.toBeNull();
    for (const pt of sampleSvgPath(curve.path)) {
      for (const blocker of col3Blockers) expect(pointInRect(pt, blocker)).toBe(false);
    }
  }

  const rectMap = new Map(rightRects.map((r) => [r.id, r]));
  const tree6H = CanvasLayout.tree(tree6.nodes, tree6.edges);
  const edgeCol2 = tree6.edges[4];
  const routedCurveMode = branchEdgeCurve(edgeCol2, rootRight, rightRects[5], rectMap, tree6H, { mode: 'right', nodeGap: 24 }, 'curve');
  expect(routedCurveMode.path).toContain(' Q ');
  const timelineCurve = branchEdgeCurve(edgeCol2, rootRight, rightRects[5], rectMap, tree6H, { mode: 'timeline', nodeGap: 24 }, 'curve');
  expect(timelineCurve.path).not.toContain(' Q ');
  expect(timelineCurve.path).toContain(' C ');
  const linkTreeCurve = branchEdgeCurve({ ...edgeCol2, kind: 'link' }, rootRight, rightRects[5], rectMap, tree6H, { mode: 'right', nodeGap: 24 }, 'curve');
  expect(linkTreeCurve.path).toContain(' Q ');
  const crossLinkCurve = branchEdgeCurve({ id: 'x', from: 'c0', to: 'c5', kind: 'link' }, rightRects[1], rightRects[6], rectMap, tree6H, { mode: 'right', nodeGap: 24 }, 'curve');
  expect(crossLinkCurve.path).toContain(' C ');

  // Re-rooted non-root layout.rootId: reversed edge (child -> parent in original edges) must route cleanly with swapped normals
  const rerootNodes = [
    { id: 'orig', x: 0, y: 0, w: 200, h: 80, tone: 'idea', order: 0 },
    { id: 'hub', x: 0, y: 0, w: 200, h: 100, tone: 'topic', order: 1 },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, x: 0, y: 0, w: 200, h: 80, tone: 'idea', order: i + 2 })),
  ];
  const rerootEdges = [
    { id: 'e-orig', from: 'orig', to: 'hub', kind: 'branch', label: '' },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `ek${i}`, from: 'hub', to: `k${i}`, kind: 'branch', label: '' })),
  ];
  const rawTree = CanvasLayout.tree(rerootNodes, rerootEdges);
  const oriented = CanvasLayout.orient(rerootNodes, rawTree, 'hub');
  expect(oriented.parent.get('orig')).toBe('hub');
  const rerootRes = CanvasLayout.compute(rerootNodes, rerootEdges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'hub' });
  const rerootPlaced = rerootNodes.map((n) => ({ ...n, ...rerootRes.positions.get(n.id) }));
  const rerootMap = new Map(rerootPlaced.map((n) => [n.id, n]));
  const col2Ids = oriented.children.get('hub').slice(3);
  const col1Blockers = oriented.children.get('hub').slice(0, 3).map((id) => rerootMap.get(id));
  for (const id of col2Ids) {
    const edge = rerootEdges.find((e) => e.from === id || e.to === id);
    const curve = branchEdgeCurve(edge, rerootMap.get(edge.from), rerootMap.get(edge.to), rerootMap, oriented, { mode: 'right', nodeGap: 24 }, 'curve');
    expect(curve.path).toContain(' Q ');
    for (const pt of sampleSvgPath(curve.path)) {
      for (const blocker of col1Blockers) expect(pointInRect(pt, blocker)).toBe(false);
    }
  }
});

test('CanvasLayout.avoidFixed preserves sibling order and avoids float-drift teleportation in compact density', () => {
  const nodes = [
    { id: 'root', x: 0, y: 10.1, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'c1', x: 280, y: 0, w: 200, h: 100, tone: 'idea', order: 1 },
    { id: 'c2', x: 280, y: 120, w: 200, h: 100, tone: 'idea', order: 2 },
    { id: 'c3', x: 280, y: 240, w: 200, h: 100, tone: 'idea', order: 3 },
    { id: 'pin', x: 5000, y: 5000, w: 180, h: 80, tone: 'action', pinned: true, order: 4 },
  ];
  const edges = [
    { id: 'e1', from: 'root', to: 'c1', kind: 'branch', label: '' },
    { id: 'e2', from: 'root', to: 'c2', kind: 'branch', label: '' },
    { id: 'e3', from: 'root', to: 'c3', kind: 'branch', label: '' },
  ];
  const compact = CanvasLayout.compute(nodes, edges, { mode: 'right', nodeGap: 12, levelGap: 40, rootId: 'root' });
  expect(compact.positions.get('c1').y).toBeLessThan(compact.positions.get('c2').y);
  expect(compact.positions.get('c2').y).toBeLessThan(compact.positions.get('c3').y);

  const blockerNodes = [
    { id: 'root', x: 0, y: 0, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'c1', x: 276, y: 0, w: 200, h: 100, tone: 'idea', order: 1 },
    { id: 'c2', x: 276, y: 124, w: 200, h: 100, tone: 'idea', order: 2 },
    { id: 'c3', x: 276, y: 248, w: 200, h: 100, tone: 'idea', order: 3 },
    { id: 'pin', x: 276, y: -120, w: 200, h: 100, tone: 'action', pinned: true, order: 4 },
  ];
  const standard = CanvasLayout.compute(blockerNodes, edges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' });
  expect(standard.positions.get('c1').y).toBeLessThan(standard.positions.get('c2').y);
  expect(standard.positions.get('c2').y).toBeLessThan(standard.positions.get('c3').y);
  assertNoOverlaps(blockerNodes.map((n) => ({ ...n, ...standard.positions.get(n.id) })));
});

test('CanvasData.parse breaks multi-board parentId cycles and bundled HTML keeps a single LOCAL_CANVAS_SYNC marker', () => {
  const cyclic = {
    version: 3,
    activeId: 'b1',
    boards: [
      { id: 'b1', name: 'A', view: null, nodes: [], edges: [], settings: { parentId: 'b2' } },
      { id: 'b2', name: 'B', view: null, nodes: [], edges: [], settings: { parentId: 'b1' } },
    ],
    themes: [],
  };
  const parsed = CanvasData.parse(JSON.stringify(cyclic));
  const p1 = parsed.boards[0].settings.parentId;
  const p2 = parsed.boards[1].settings.parentId;
  expect(p1 === null || p2 === null).toBe(true);

  const bundled = fs.readFileSync(fileURLToPath(new URL('../想法画布.html', import.meta.url)), 'utf8');
  const markers = bundled.match(/<!-- LOCAL_CANVAS_SYNC -->/g) || [];
  expect(markers.length).toBe(1);
});

test('history helpers scrub deleted board references and sanitize dangling/duplicate subBoard links on undo', () => {
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const start = syncSrc.indexOf('function invalidateCrossBoardUndo(');
  const end = syncSrc.indexOf('function undoRedo(');
  const snippet = syncSrc.slice(start, end);

  const history = new Map();
  const workspace = {
    activeId: 'c',
    boards: [
      { id: 'a', name: 'A', nodes: [{ id: 'n1', subBoardId: 'b' }], edges: [], settings: { parentId: null } },
      { id: 'c', name: 'C', nodes: [], edges: [], settings: { parentId: 'a' } },
      { id: 'd', name: 'D', nodes: [{ id: 'n2', subBoardId: 's1' }], edges: [], settings: { parentId: null } },
      { id: 's1', name: 'S1', nodes: [], edges: [], settings: { parentId: 'd' } },
    ],
    themes: [],
  };
  history.set('a', {
    past: [
      { name: 'A', nodes: [{ id: 'n1', subBoardId: 'b' }, { id: 'n3', subBoardId: 's1' }], edges: [], settings: { parentId: null } },
      { workspaceBoards: [], workspaceActiveId: 'a', themes: [] },
    ],
    future: [],
  });
  history.set('c', {
    past: [{ name: 'C', nodes: [], edges: [], settings: { parentId: 'b' } }],
    future: [{ name: 'C', nodes: [], edges: [], settings: { parentId: 'b' } }],
  });

  const { invalidateCrossBoardUndo, scrubDeletedBoardFromHistory, sanitizeBoardLinks } = new Function(
    'history', 'workspace', 'selectedBoardHistory', 'snapshot',
    `${snippet}\nreturn { invalidateCrossBoardUndo, scrubDeletedBoardFromHistory, sanitizeBoardLinks };`,
  )(history, workspace, () => history.get(workspace.activeId), () => ({}));

  // 1. Deleting board 'b' with fallbackParent 'a' rewires history snapshots across remaining boards
  scrubDeletedBoardFromHistory('b', 'a');
  expect(history.get('c').past[0].settings.parentId).toBe('a');
  expect(history.get('c').future[0].settings.parentId).toBe('a');
  expect(history.get('a').past[0].nodes[0].subBoardId).toBeUndefined();

  // 2. invalidateCrossBoardUndo clears cross-board snapshots on other boards (preserving active board)
  invalidateCrossBoardUndo('c', true);
  expect(history.get('a').past.some((e) => e.workspaceBoards)).toBe(false);

  // 3. sanitizeBoardLinks removes dangling parentId, cycles, and subBoardId already claimed on another board
  const boardA = workspace.boards[0];
  boardA.settings.parentId = 'deleted-parent';
  boardA.nodes.push({ id: 'dup', subBoardId: 's1' }, { id: 'self', subBoardId: 'a' });
  sanitizeBoardLinks(boardA);
  expect(boardA.settings.parentId).toBeNull();
  expect(boardA.nodes.find((n) => n.id === 'dup').subBoardId).toBeUndefined();
  expect(boardA.nodes.find((n) => n.id === 'self').subBoardId).toBeUndefined();
});

test('CanvasViews Figma section metrics, contrast, folded clearance, and CanvasExport frame output match spec', async () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const viewsStart = viewsSrc.indexOf('const CanvasViews = (() => {');
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');

  const nodes = [
    { id: 'r', x: 100, y: 120, w: 200, h: 100, tone: 'topic', title: '根节点', body: '' },
    { id: 'c1', x: 380, y: 120, w: 180, h: 80, tone: 'idea', title: '子节点', body: '' },
    { id: 'solo', x: 100, y: 320, w: 180, h: 80, tone: 'action', title: '亮点分区', body: '' },
  ];
  const edges = [{ id: 'e1', from: 'r', to: 'c1', kind: 'branch', label: '' }];
  const tree = CanvasLayout.tree(nodes, edges);
  const currentBoard = {
    id: 'b1',
    name: '分区测试',
    nodes,
    edges,
    settings: {
      ...CanvasData.newSettings(),
      folded: [],
      frames: [
        { id: 'f1', name: '核心分支', color: '#2b7a52', members: ['r'], box: null },
        { id: 'f2', name: '高亮分组', color: '#fde047', members: ['solo'], box: null },
      ],
    },
  };
  const rectStrokeCalls = [];
  const fakeCtx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    measureText: (t) => ({ width: [...String(t)].length * 8 }),
    save() {},
    restore() {},
    scale() {},
    translate() {},
    fillRect() {},
    beginPath() {},
    moveTo() {},
    arcTo() {},
    closePath() {},
    fill() {},
    stroke(pathArg) {
      if (!pathArg) rectStrokeCalls.push({ strokeStyle: this.strokeStyle, globalAlpha: this.globalAlpha });
    },
    setLineDash() {},
    fillText() {},
  };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: (tag) => ({
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
      toDataURL: () => (tag === 'canvas' ? 'data:image/png;base64,QQ==' : ''),
    }),
  };
  const fakeViewport = {
    classList: { contains: () => false, remove() {}, toggle() {} },
  };
  const makeCardView = (n) => ({
    element: {
      hidden: false,
      dataset: { profile: 'title', tone: n.tone },
      offsetWidth: n.w,
      offsetHeight: n.h,
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: n.w, height: n.h }),
      querySelector: () => null,
    },
    status: { hidden: true },
    title: { hidden: false, textContent: n.title, offsetLeft: 12, offsetTop: 12, offsetWidth: 140, offsetHeight: 24, offsetParent: null },
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true, textContent: '', offsetLeft: 12, offsetTop: 48, offsetWidth: 100, offsetHeight: 18, offsetParent: null },
    meta: { hidden: true, children: [] },
    cover: { hidden: true, querySelector: () => null },
  });
  const cardIndex = new Map(nodes.map((n) => [n.id, makeCardView(n)]));
  for (const v of cardIndex.values()) {
    v.title.offsetParent = v.element;
    v.doneToggle.offsetParent = v.element;
  }
  const nodeBy = (id) => nodes.find((n) => n.id === id) || null;
  const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id });
  const boundsOf = (rects) => rects.length ? {
    left: Math.min(...rects.map((r) => r.x)),
    top: Math.min(...rects.map((r) => r.y)),
    right: Math.max(...rects.map((r) => r.x + r.w)),
    bottom: Math.max(...rects.map((r) => r.y + r.h)),
    w: Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x)),
    h: Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...rects.map((r) => r.y)),
  } : null;

  const { CanvasViews } = new Function(
    'board', 'hierarchy', 'cardRect', 'cardIndex', 'nodeBy', 'boundsOf', 'CanvasLayout', 'CanvasData',
    `${viewsSrc.slice(viewsStart)}\nreturn { CanvasViews };`,
  )(() => currentBoard, tree, cardRect, cardIndex, nodeBy, boundsOf, CanvasLayout, CanvasData);

  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp', 'Path2D',
    `${exportSrc.slice(exportStart)}\nreturn { CanvasExport };`,
  )(
    fakeDoc,
    () => ({
      fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '20px',
      color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '7px', display: 'inline-flex', opacity: '1',
      getPropertyValue: (k) => ({ '--ink': '#0f172a', '--ink-soft': '#475569', '--paper': '#ffffff', '--line': '#e2e8f0' }[k] || ''),
    }),
    fakeViewport,
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    cardRect,
    boundsOf,
    CanvasViews,
    CanvasLayout,
    () => null,
    tree,
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    cardIndex,
    (n) => n.title,
    (value, low, high) => Math.max(low, Math.min(high, value)),
    function FakePath2D(d) { this.d = d; },
  );

  expect(CanvasViews.frameLabelInk('#2b7a52')).toBe('#ffffff');
  expect(CanvasViews.frameLabelInk('#fde047')).toBe('#0f172a');
  expect(CanvasViews.frameLabelInk('#fff')).toBe('#ffffff');
  expect(CanvasViews.frameLabelInk('not-hex')).toBe('#ffffff');

  expect(CanvasViews.paddedBounds([])).toBeNull();
  const baseBox = CanvasViews.paddedBounds([nodes[0]]);
  expect(baseBox).toEqual({ x: 80, y: 104, w: 240, h: 134 });

  currentBoard.settings.folded = ['r', 'solo'];
  cardIndex.get('r').element.dataset.foldSide = 'right';
  expect(CanvasViews.paddedBounds([nodes[0]])).toEqual({ x: 80, y: 104, w: 274, h: 134 });
  cardIndex.get('r').element.dataset.foldSide = 'left';
  expect(CanvasViews.paddedBounds([nodes[0]])).toEqual({ x: 46, y: 104, w: 274, h: 134 });
  cardIndex.get('r').element.dataset.foldSide = 'down';
  expect(CanvasViews.paddedBounds([nodes[0]])).toEqual({ x: 80, y: 104, w: 240, h: 168 });
  cardIndex.get('r').element.dataset.foldSide = 'up';
  expect(CanvasViews.paddedBounds([nodes[0]])).toEqual({ x: 80, y: 70, w: 240, h: 168 });
  cardIndex.get('r').element.dataset.foldSide = 'right';

  expect(CanvasViews.paddedBounds([nodes[2]])).toEqual({ x: 80, y: 304, w: 220, h: 114 });
  currentBoard.settings.folded = [];

  const scene = CanvasExport.scene(null);
  const f1Container = scene.shapes.find((s) => s.type === 'rect' && s.fill === '#f0f1f4' && s.strokeWidth === 1);
  expect(f1Container).toMatchObject({ x: 80, y: 104, w: 240, h: 134, r: 14, fill: '#f0f1f4', stroke: '#0f172a', strokeOpacity: 0.09, strokeWidth: 1 });

  const f1Pill = scene.shapes.find((s) => s.type === 'rect' && s.fill === '#2b7a52' && s.strokeWidth === undefined);
  expect(f1Pill.x).toBe(f1Container.x);
  expect(f1Pill.y).toBe(f1Container.y - 5 - 22);
  expect(f1Pill.h).toBe(22);
  expect(f1Pill.r).toBe(5);

  const f1Text = scene.shapes.find((s) => s.type === 'text' && s.lines[0] === '核心分支');
  expect(f1Text.font.color).toBe('#ffffff');
  const f2Text = scene.shapes.find((s) => s.type === 'text' && s.lines[0] === '高亮分组');
  expect(f2Text.font.color).toBe('#0f172a');

  expect(scene.y).toBe(f1Pill.y - 48);

  const svg = CanvasExport.toSVG(scene);
  expect(svg).toContain('fill="#f0f1f4"');
  expect(svg).toContain('stroke-opacity="0.09"');

  await CanvasExport.toPNG(scene);
  expect(rectStrokeCalls).toContainEqual({ strokeStyle: '#0f172a', globalAlpha: 0.09 });

  fakeDoc.documentElement.dataset.chrome = 'dark';
  currentBoard.settings.folded = ['r'];
  const darkSubset = CanvasExport.scene(['r']);
  const darkContainer = darkSubset.shapes.find((s) => s.type === 'rect' && s.fill === '#151921' && s.strokeWidth === 1);
  expect(darkContainer.w).toBe(274);
  expect(darkContainer.fill).toBe('#151921');
  expect(darkContainer.stroke).toBe('#ffffff');
  expect(darkContainer.strokeOpacity).toBe(0.09);
  expect(CanvasExport.toSVG(darkSubset)).toContain('fill="#151921"');
  expect(CanvasExport.toSVG(darkSubset)).toContain('stroke-opacity="0.09"');
});

test('CanvasData.parse preserves 80-char frame names and 600-byte source labels', () => {
  const ws80 = {
    version: 3, activeId: 'b1',
    boards: [{
      id: 'b1', name: '契约测试', view: null,
      nodes: [{
        id: 'n1', x: 0, y: 0, w: 240, h: 120, tone: 'topic', title: 'T', body: '',
        sources: [{ label: 'S'.repeat(200), url: 'https://example.com' }],
      }],
      edges: [],
      settings: {
        ...CanvasData.newSettings(),
        frames: [{ id: 'f80', name: '区'.repeat(80), color: '#2b7a52', members: ['n1'] }],
      },
    }],
    themes: [],
  };
  const parsed80 = CanvasData.parse(JSON.stringify(ws80));
  expect(parsed80.boards[0].settings.frames[0].name.length).toBe(80);
  expect(parsed80.boards[0].nodes[0].sources[0].label.length).toBe(200);
});

test('CanvasViews frame stacking, selection, resize, folded membership, and tab sync hold invariants', () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const nodes = [
    { id: 'p', x: 100, y: 100, w: 200, h: 100, tone: 'topic', title: 'P', body: '' },
    { id: 'c', x: 400, y: 100, w: 200, h: 100, tone: 'idea', title: 'C', body: '' },
    { id: 'out', x: 100, y: 400, w: 200, h: 100, tone: 'idea', title: 'Out', body: '' },
  ];
  const edges = [{ id: 'e1', from: 'p', to: 'c', kind: 'branch', label: '' }];
  const currentBoard = { id: 'b1', name: 'T', view: null, nodes, edges, settings: CanvasData.newSettings() };
  let hierarchy = CanvasLayout.tree(nodes, edges);
  let visibility = { hidden: new Set(), dimmed: new Set() };
  let selectedIds = [];
  const makeEl = () => {
    const ch = [];
    const props = new Map();
    const classes = new Set();
    return {
      hidden: false, dataset: {}, style: { setProperty: (k, v) => props.set(k, v), getPropertyValue: (k) => props.get(k) || '', zIndex: '' },
      children: ch, childNodes: ch,
      classList: {
        toggle: (k, f) => (f === undefined ? (classes.has(k) ? classes.delete(k) : classes.add(k)) : (f ? classes.add(k) : classes.delete(k))),
        add: (k) => classes.add(k), remove: (k) => classes.delete(k), contains: (k) => classes.has(k),
      },
      setAttribute() {}, append(...a) { ch.push(...a); }, replaceChildren(...a) { ch.length = 0; ch.push(...a); }, remove() {},
      querySelector: () => ({ hidden: false, disabled: false, setAttribute() {} }), querySelectorAll: () => [], addEventListener() {},
    };
  };
  const selMap = {
    '#frames': makeEl(), '#views-panel': Object.assign(makeEl(), { hidden: true }),
    '#view-frame-select': Object.assign(makeEl(), { options: [] }), '#view-frame-edit': makeEl(),
    '#view-frame-name': makeEl(), '#view-frame-color': makeEl(), '#view-frame-summary': makeEl(),
    '#view-outline-list': makeEl(), '#view-focus-strip': makeEl(), '#view-filter-strip': makeEl(),
    '#view-status': Object.assign(makeEl(), { options: [] }), '#view-tag': Object.assign(makeEl(), { options: [] }),
    '#view-filter-mode': makeEl(), '#view-filter-summary': makeEl(), '#view-focus-name': makeEl(), '#view-filter-strip-text': makeEl(),
  };
  const cardIndex = new Map(nodes.map((n) => [n.id, {
    element: { hidden: false, dataset: { foldSide: 'right', profile: 'title', tone: n.tone }, offsetWidth: n.w, offsetHeight: n.h, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, width: n.w, height: n.h }), querySelector: () => null },
    status: { hidden: true }, title: { hidden: false, textContent: n.title, offsetLeft: 12, offsetTop: 12, offsetWidth: 160, offsetHeight: 24, offsetParent: null },
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true, textContent: '', offsetLeft: 12, offsetTop: 48, offsetWidth: 120, offsetHeight: 18, offsetParent: null },
    meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
  }]));
  const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id });
  const nodeBy = (id) => nodes.find((n) => n.id === id) || null;
  const boundsOf = (list) => {
    const rects = list.map(cardRect);
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
    return { left, top, right, bottom, w: right - left, h: bottom - top };
  };
  const fakeDoc = { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, createElement: makeEl, querySelector: (s) => selMap[s] || null, querySelectorAll: () => [] };
  const ctx = {
    document: fakeDoc, $: (s) => selMap[s] || null, controls: { 'view-options': makeEl(), outline: makeEl() },
    board: () => currentBoard, get hierarchy() { return hierarchy; }, get visibility() { return visibility; },
    cardRect, cardIndex, nodeBy, noteIds: () => selectedIds, setSelected: (ids) => { selectedIds = [...ids]; },
    boundsOf, coordinate: (v) => v, camera: { x: 0, y: 0, scale: 1 },
    applyChange: (fn) => { fn(); visibility = CanvasViews.visibility(hierarchy); CanvasViews.renderFrames(null, visibility.hidden); },
    render: () => { visibility = CanvasViews.visibility(hierarchy); CanvasViews.renderFrames(null, visibility.hidden); },
    CanvasLayout, CanvasData, CanvasInspector: { close() {} }, Option: function (t, v) { return { text: t, value: v }; },
    icon: () => '', toast() {}, focusCanvas() {}, animateCamera() {}, fitNodes() {},
    capturePositions: () => new Map(), animatePositions() {}, layoutAnchor: () => null, titleOf: (n) => n.title,
    viewport: { classList: { remove() {}, contains: () => false, toggle() {} } }, scheduleMap() {},
  };
  const CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)(ctx);

  selectedIds = ['p', 'c'];
  const fInner = CanvasViews.addFrame();
  expect(fInner.box).toBeUndefined();

  selectedIds = ['p', 'c', 'out'];
  const fOuter = CanvasViews.addFrame();
  fOuter.box = { x: 20, y: 20, w: 900, h: 600 };
  ctx.render();
  const zById = Object.fromEntries(selMap['#frames'].children.map((el) => [el.dataset.frame, Number(el.style.zIndex)]));
  expect(zById[fOuter.id]).toBeLessThan(zById[fInner.id]);

  const measureCtx = { font: '', measureText: (s) => ({ width: [...String(s)].length * 8 }) };
  const expDoc = { documentElement: { dataset: { chrome: 'light' } }, createElement: () => ({ getContext: () => measureCtx }) };
  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${exportSrc.slice(exportSrc.indexOf('const CanvasExport ='))}\nreturn { CanvasExport };`,
  )(
    expDoc,
    () => ({
      fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '20px',
      color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '7px', display: 'inline-flex', opacity: '1',
      getPropertyValue: () => '',
    }),
    ctx.viewport, () => currentBoard, () => ({ options: currentBoard.settings.layout, guides: [] }),
    visibility, cardRect, boundsOf, CanvasViews, CanvasLayout, () => null, hierarchy,
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve, { dashed: '7 5', dotted: '1 5' }, cardIndex, (n) => n.title, clamp,
  );
  const frameRectsInExport = CanvasExport.scene(null).shapes.filter((s) => s.type === 'rect' && s.fill === '#f0f1f4');
  expect(frameRectsInExport[0].w).toBeGreaterThan(frameRectsInExport[1].w);

  const dragUnrelated = new Map([['unrelated', { x: 999, y: 999 }]]);
  CanvasViews.renderFrames(dragUnrelated, visibility.hidden, null, false);
  const outerEl = selMap['#frames'].children.find((el) => el.dataset.frame === fOuter.id);
  expect(outerEl.style.width).toBe('900px');
  const previewMove = new Map([['p', { x: 100, y: 100 }], ['c', { x: 400, y: 100 }], ['out', { x: 100, y: 400 }]]);
  CanvasViews.renderFrames(previewMove, visibility.hidden, null, true);
  expect(parseFloat(outerEl.style.width)).toBeLessThan(900);

  CanvasViews.open('view');
  expect(outerEl.classList.contains('is-selected')).toBe(false);
  CanvasViews.open('frames');
  expect(outerEl.classList.contains('is-selected')).toBe(true);
  CanvasViews.close();
  expect(outerEl.classList.contains('is-selected')).toBe(false);

  CanvasViews.resetFrameBoxesForMoved(['out']);
  expect(fOuter.box).toBeUndefined();

  currentBoard.settings.folded = ['p'];
  ctx.render();
  CanvasViews.selectFrame(fInner.id);
  expect(selectedIds).toEqual(['p']);

  const shrunk = CanvasViews.resolveFrameResize(fInner, { x: 80, y: 84, w: 160, h: 110 });
  expect(shrunk.members).toContain('p');
  expect(shrunk.box.w).toBeGreaterThanOrEqual(274);

  const fHiddenOnly = { id: 'f-hidden-only', name: 'HiddenOnly', color: '#2b7a52', members: ['c'] };
  currentBoard.settings.frames.push(fHiddenOnly);
  const preDrag = new Map(currentBoard.settings.frames.map((frame) => [frame.id, CanvasViews.frameRect(frame, null, visibility.hidden)]));
  nodeBy('p').x += 1200;
  nodeBy('c').x += 1200;
  CanvasViews.syncMembershipAfterDrag([nodeBy('p')], preDrag);
  expect(fInner.members).toEqual([]);
  expect(fHiddenOnly.members).toEqual(['c']);
});

test('toggle-dark preserves user layout/grid/accent/line customizations and SVG wrap avoids lone surrogates', () => {
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const { isDarkHex } = new Function('clamp', `${renderSrc.slice(renderSrc.indexOf('function connectionSide('), renderSrc.indexOf('function paintAppearance('))}\nreturn { isDarkHex };`)(clamp);
  const toggleMatch = inputSrc.slice(inputSrc.indexOf('const action = {'), inputSrc.indexOf('const layoutSafeActions =')).match(/'toggle-dark':\s*(\(\)\s*=>\s*\{[\s\S]*?\n  \}),/);
  const customBoard = {
    settings: {
      appearance: {
        background: '#f1f5f9', grid: 'lines', gridColor: '#94a3b8', gridSize: 32, accent: '#2563eb',
        card: { shape: 'pill', size: 16, fill: '#fffdf7' }, branch: { shape: 'elbow', width: 2 }, link: { dash: 'dashed' },
      },
    },
  };
  const runToggle = new Function('board', 'isDarkHex', 'applyChange', 'CanvasData', 'toast', 'focusCanvas', `return (${toggleMatch[1]});`)(
    () => customBoard, isDarkHex, (fn) => fn(), CanvasData, () => {}, () => {},
  );
  runToggle();
  expect(customBoard.settings.appearance).toMatchObject({
    background: '#101216', grid: 'lines', gridSize: 32, accent: '#2563eb',
    card: { shape: 'pill', size: 16 }, branch: { shape: 'elbow', width: 2, color: '#475569' }, link: { dash: 'dashed', color: '#64748b' },
  });
  expect(customBoard.settings.appearance.card.fill).toBeUndefined();

  const utf16LengthMeasure = {
    font: '',
    measureText: (s) => ({ width: s.length * 10 }),
  };
  const expDoc = { documentElement: { dataset: { chrome: 'light' } }, createElement: () => ({ getContext: () => utf16LengthMeasure }) };
  const emojiBoard = {
    id: 'eb', name: 'Emoji', view: null,
    nodes: [{ id: 'e1', x: 0, y: 0, w: 120, h: 80, tone: 'idea', title: 'AAAA🔥BBBB🔥CCCC', body: '' }],
    edges: [],
    settings: { ...CanvasData.newSettings(), frames: [{ id: 'ef', name: '🔥🔥🔥超长测试分组名🔥🔥🔥', color: '#2b7a52', members: ['e1'] }] },
  };
  const emojiCardIndex = new Map([['e1', {
    element: { hidden: false, dataset: { profile: 'title', tone: 'idea' }, offsetWidth: 120, offsetHeight: 80, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 80 }), querySelector: () => null },
    status: { hidden: true }, title: { hidden: false, textContent: 'AAAA🔥BBBB🔥CCCC', offsetLeft: 10, offsetTop: 10, offsetWidth: 75, offsetHeight: 20, offsetParent: null },
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
  }]]);
  emojiCardIndex.get('e1').title.offsetParent = emojiCardIndex.get('e1').element;
  const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id });
  const boundsOf = (list) => {
    const rects = list.map(cardRect);
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
    return { left, top, right, bottom, w: right - left, h: bottom - top };
  };
  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${exportSrc.slice(exportSrc.indexOf('const CanvasExport ='))}\nreturn { CanvasExport };`,
  )(
    expDoc,
    () => ({
      fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '20px',
      color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '7px', display: 'inline-flex', opacity: '1',
      getPropertyValue: () => '',
    }),
    { classList: { remove() {}, contains: () => false, toggle() {} } }, () => emojiBoard, () => ({ options: emojiBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() }, cardRect, boundsOf,
    {
      frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 },
      frameLabelInk: () => '#ffffff',
      paddedBounds: () => ({ x: -20, y: -16, w: 160, h: 114 }),
      orderedFrames: (entries) => entries,
      frameRect: () => ({ x: -20, y: -16, w: 160, h: 114 }),
      isFocused: () => false,
    },
    CanvasLayout, () => null, CanvasLayout.tree(emojiBoard.nodes, []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve, { dashed: '7 5', dotted: '1 5' }, emojiCardIndex, (n) => n.title, clamp,
  );
  const emojiSvg = CanvasExport.toSVG(CanvasExport.scene(null));
  const loneSurrogates = emojiSvg.match(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g);
  expect(loneSurrogates).toBeNull();
});

test('CanvasExport centers pill titles in SVG/PNG while keeping note text left-aligned, and placeCard uses CSS intrinsic pill sizing', async () => {
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');

  expect(syncSrc).not.toContain('compactCardSize');

  const placeStart = renderSrc.indexOf('function placeCard(');
  const placeEnd = renderSrc.indexOf('const priorityLabels =');
  const { placeCard } = new Function(`${renderSrc.slice(placeStart, placeEnd)}\nreturn { placeCard };`)();

  const makeEl = (profile, intrinsic = false) => ({
    dataset: { profile },
    style: { width: '150px', height: '42px', maxWidth: '', transform: '' },
    hasAttribute: (attr) => attr === 'data-intrinsic' && intrinsic,
  });

  const pureTitle = makeEl('title', false);
  placeCard(pureTitle, { x: 10, y: 20, w: 320, h: 120 });
  expect(pureTitle.style).toEqual({ transform: 'translate(10px,20px)', width: '', height: '', maxWidth: '254px' });

  const pureEmpty = makeEl('empty', false);
  placeCard(pureEmpty, { x: 15, y: 25, w: 320, h: 120 });
  expect(pureEmpty.style).toEqual({ transform: 'translate(15px,25px)', width: '', height: '', maxWidth: '254px' });

  const intrinsicTitle = makeEl('title', true);
  placeCard(intrinsicTitle, { x: 30, y: 40, w: 320, h: 120 });
  expect(intrinsicTitle.style).toEqual({ transform: 'translate(30px,40px)', width: '', height: '', maxWidth: '320px' });

  const noteCard = makeEl('note', false);
  placeCard(noteCard, { x: 50, y: 60, w: 280, h: 140 });
  expect(noteCard.style).toEqual({ transform: 'translate(50px,60px)', width: '', height: '', maxWidth: '280px' });

  const nodes = [
    { id: 'pill', x: 100, y: 40, w: 120, h: 42, tone: 'idea', title: '居中胶囊', body: '' },
    { id: 'note', x: 300, y: 40, w: 220, h: 120, tone: 'idea', title: '左对齐标题', body: '左对齐正文' },
  ];
  const currentBoard = { id: 'b1', name: '对齐测试', view: null, nodes, edges: [], settings: CanvasData.newSettings() };
  const pillEl = {
    hidden: false, dataset: { profile: 'title', tone: 'idea' }, offsetWidth: 120, offsetHeight: 42,
    hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 42 }),
    querySelector: () => null,
  };
  const pillTitle = { hidden: false, textContent: '居中胶囊', offsetLeft: 20, offsetTop: 10, offsetWidth: 80, offsetHeight: 22, offsetParent: pillEl, _align: 'center' };
  const noteEl = {
    hidden: false, dataset: { profile: 'note', tone: 'idea' }, offsetWidth: 220, offsetHeight: 120,
    hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height: 120 }),
    querySelector: () => ({}),
  };
  const noteTitle = { hidden: false, textContent: '左对齐标题', offsetLeft: 16, offsetTop: 14, offsetWidth: 188, offsetHeight: 22, offsetParent: noteEl, _align: 'start' };
  const noteBody = {
    hidden: false, offsetLeft: 16, offsetTop: 42, offsetWidth: 188, offsetHeight: 40, offsetParent: noteEl, _align: 'start',
    childNodes: [{ nodeType: 3, textContent: '左对齐正文' }],
    querySelector: () => null, querySelectorAll: () => [],
  };
  const cardIndex = new Map([
    ['pill', {
      element: pillEl, status: { hidden: true }, title: pillTitle,
      body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
      doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
    }],
    ['note', {
      element: noteEl, status: { hidden: true }, title: noteTitle, body: noteBody,
      doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
    }],
  ]);

  const drawCalls = [];
  const fakeCtx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, textAlign: 'start', textBaseline: 'alphabetic',
    measureText: (t) => ({ width: [...String(t)].length * 8 }),
    save() {}, restore() {}, scale() {}, translate() {}, fillRect() {}, beginPath() {}, moveTo() {}, arcTo() {},
    closePath() {}, fill() {}, stroke() {}, setLineDash() {},
    fillText(text, x, y) { drawCalls.push({ text, x, y, textAlign: this.textAlign }); },
  };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: (tag) => ({
      width: 0, height: 0, getContext: () => fakeCtx,
      toDataURL: () => (tag === 'canvas' ? 'data:image/png;base64,QQ==' : ''),
    }),
  };
  const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id });
  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp', 'Node',
    `${exportSrc.slice(exportSrc.indexOf('const CanvasExport ='))}\nreturn { CanvasExport };`,
  )(
    fakeDoc,
    (el) => ({
      fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '22px',
      color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '14px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: el?._padL || '0px',
      paddingRight: el?._padR || '0px', display: 'block', opacity: '1', textAlign: el?._align || 'start',
      getPropertyValue: () => '',
    }),
    { classList: { remove() {}, contains: () => false, toggle() {} } },
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    cardRect,
    () => null,
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#ffffff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout, () => null, CanvasLayout.tree(nodes, []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve, { dashed: '7 5', dotted: '1 5' }, cardIndex, (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    { TEXT_NODE: 3, ELEMENT_NODE: 1 },
  );

  const scene = CanvasExport.scene(null);
  const svg = CanvasExport.toSVG(scene);
  expect(svg).toMatch(/<text[^>]*text-anchor="middle"[^>]*><tspan x="160"[^>]*>居中胶囊<\/tspan><\/text>/);
  const noteTitleMatch = svg.match(/<text[^>]*><tspan x="316"[^>]*>左对齐标题<\/tspan><\/text>/);
  const noteBodyMatch = svg.match(/<text[^>]*><tspan x="316"[^>]*>左对齐正文<\/tspan><\/text>/);
  expect(noteTitleMatch).not.toBeNull();
  expect(noteTitleMatch[0]).not.toContain('text-anchor="middle"');
  expect(noteBodyMatch).not.toBeNull();
  expect(noteBodyMatch[0]).not.toContain('text-anchor="middle"');

  await CanvasExport.toPNG(scene);
  expect(drawCalls.find((c) => c.text === '居中胶囊')).toMatchObject({ textAlign: 'center', x: 160 });
  expect(drawCalls.find((c) => c.text === '左对齐标题')).toMatchObject({ textAlign: 'left', x: 316 });
  expect(drawCalls.find((c) => c.text === '左对齐正文')).toMatchObject({ textAlign: 'left', x: 316 });
});

test('CanvasViews.adoptAsChildren removes stale link parent edge and dropParentCandidate supports padded hit & skips current parent', () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  const nodes = [
    { id: 'root', x: 0, y: 100, w: 160, h: 44, tone: 'topic', title: '根', body: '' },
    { id: 'grid', x: 300, y: 0, w: 248, h: 140, tone: 'idea', title: '爬格子', body: '正文' },
    { id: 'struct', x: 300, y: 200, w: 88, h: 38, tone: 'idea', title: '结构', body: '' },
    { id: 'other', x: 0, y: 360, w: 120, h: 44, tone: 'idea', title: '旁支', body: '' },
  ];
  const edges = [
    { id: 'e-grid', from: 'root', to: 'grid', kind: 'link', label: '' },
    { id: 'e-struct', from: 'root', to: 'struct', kind: 'link', label: '' },
    { id: 'e-xref', from: 'other', to: 'grid', kind: 'link', label: '参考' },
  ];
  const currentBoard = { id: 'b1', name: 'T', view: null, nodes, edges, settings: CanvasData.newSettings() };
  let hierarchy = CanvasLayout.tree(nodes, edges);
  const visibility = { hidden: new Set(), dimmed: new Set() };
  const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id });
  const nodeBy = (id) => nodes.find((n) => n.id === id) || null;
  const boundsOf = (list) => {
    const rects = list.map(cardRect);
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
    return { left, top, right, bottom, w: right - left, h: bottom - top };
  };
  const cardIndex = new Map(nodes.map((n) => [n.id, { element: { hidden: false, dataset: { card: n.id } } }]));
  const CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
    document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] },
    $: () => null, controls: {}, board: () => currentBoard,
    get hierarchy() { return hierarchy; }, get visibility() { return visibility; },
    cardRect, cardIndex, nodeBy, noteIds: () => [], setSelected() {}, boundsOf,
    coordinate: (v) => Math.round(v * 100) / 100, camera: { x: 0, y: 0, scale: 1 },
    shiftFoldedDescendants() {},
    applyChange: (fn) => { fn(); hierarchy = CanvasLayout.tree(currentBoard.nodes, currentBoard.edges); },
    render() {}, CanvasLayout, CanvasData, CanvasInspector: { close() {} },
    icon: () => '', toast() {}, focusCanvas() {}, animateCamera() {}, fitNodes() {},
    capturePositions: () => new Map(), animatePositions() {}, layoutAnchor: () => null,
    titleOf: (n) => n.title, viewport: { classList: { remove() {}, contains: () => false, toggle() {} } }, scheduleMap() {},
  });

  // Before reparent: test dropParentCandidate hit logic (exact, padded fallback, and existing-parent skip)
  const fnStart = inputSrc.indexOf('function dropParentCandidate(active, event) {');
  const fnEnd = inputSrc.indexOf('\nfunction setDropParent(', fnStart);
  const dropParentCandidateSrc = inputSrc.slice(fnStart, fnEnd);
  let domHits = [];
  const dropParentCandidate = new Function('ctx', `with(ctx){\n${dropParentCandidateSrc}\nreturn dropParentCandidate;\n}`)({
    CanvasLayout, hierarchy, cardIndex, nodeBy, positionedNode: (n) => n, visibility, cardRect,
    camera: { x: 0, y: 0, scale: 0.8 },
    point: (e) => ({ x: e.clientX, y: e.clientY }),
    worldPoint: (p) => ({ x: p.x / 0.8, y: p.y / 0.8 }),
    document: { elementsFromPoint: () => domHits },
  });

  const active = { nodes: new Map([['grid', nodeBy('grid')]]) };
  // Near-miss 8px below the small 'struct' pill (world y = 238 + 8 = 246 -> client y = 196.8)
  domHits = [{ closest: () => ({ dataset: { card: 'grid' } }) }];
  expect(dropParentCandidate(active, { clientX: 344 * 0.8, clientY: 246 * 0.8 })).toBe('struct');
  // Hovering directly over existing parent 'root' returns null (not eligible)
  domHits = [{ closest: () => ({ dataset: { card: 'root' } }) }];
  expect(dropParentCandidate(active, { clientX: 80 * 0.8, clientY: 120 * 0.8 })).toBeNull();

  // Reparent 'grid' under 'struct': stale 'root -> grid' link edge must be removed, cross-branch 'other -> grid' preserved
  const adopted = CanvasViews.adoptAsChildren(['grid'], 'struct', new Map([['grid', { x: 300, y: 200 }]]));
  expect(adopted).toBe(true);
  expect(currentBoard.edges.some((e) => e.from === 'root' && e.to === 'grid')).toBe(false);
  expect(currentBoard.edges.some((e) => e.from === 'struct' && e.to === 'grid' && e.kind === 'branch')).toBe(true);
  expect(currentBoard.edges.some((e) => e.from === 'other' && e.to === 'grid' && e.kind === 'link')).toBe(true);
});

test('toneSpecs covers CanvasData.tone with unique 1-5 shortcuts and bundled UI removes bare tone dots', () => {
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const toneStart = syncSrc.indexOf('const toneSpecs =');
  const toneEnd = syncSrc.indexOf('const modKey =', toneStart);
  const { toneSpecs, toneSpecBy } = new Function(`${syncSrc.slice(toneStart, toneEnd)}\nreturn { toneSpecs, toneSpecBy };`)();

  const dataToneKeys = Object.keys(CanvasData.tone);
  expect(toneSpecs.map((spec) => spec.id)).toEqual(dataToneKeys);
  expect(toneSpecs.map((spec) => spec.key)).toEqual(['1', '2', '3', '4', '5']);
  for (const spec of toneSpecs) {
    expect(spec.label.trim().length).toBeGreaterThan(0);
    expect(spec.desc.trim().length).toBeGreaterThan(0);
    expect(toneSpecBy.get(spec.id)).toEqual(spec);
  }

  const srcDir = fileURLToPath(new URL('../src', import.meta.url));
  const srcFiles = [
    fileURLToPath(new URL('../src/index.html', import.meta.url)),
    ...fs.readdirSync(`${srcDir}/styles`).map((name) => `${srcDir}/styles/${name}`),
    ...fs.readdirSync(`${srcDir}/scripts`).map((name) => `${srcDir}/scripts/${name}`),
  ];
  const legacyClasses = ['selection-tone-dot', 'inline-tone-dot', 'context-tone-dot', 'selection-tones', 'context-tone-dots'];
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const legacyClass of legacyClasses) {
      expect(content).not.toContain(legacyClass);
    }
  }

  const bundleHtml = fs.readFileSync(fileURLToPath(new URL('../想法画布.html', import.meta.url)), 'utf8');
  for (const legacyClass of legacyClasses) {
    expect(bundleHtml).not.toContain(legacyClass);
  }
  expect(bundleHtml).toContain('id="tone-menu-btn"');
  expect(bundleHtml).toContain('id="tone-popover"');
  expect(bundleHtml).toContain('id="selection-tone-divider"');
  expect(bundleHtml).toContain('.tone-swatch');
  expect(bundleHtml).toContain('.context-tone-pill');
  expect(bundleHtml).toContain('.inline-tone-popover');
});

test('URL validation, Unicode trimming, bare fullwidth parenthesis linkifier, and markdown empty checkbox parsing hold parity', () => {
  expect(safeExternalUrl('https://example.com/a\n第二行笔记')).toBeNull();
  expect(safeExternalUrl('https://example.com/a 附带正文')).toBeNull();
  expect(safeExternalUrl('https://example.com/a\u0007')).toBeNull();
  expect(safeExternalUrl('  https://example.com/docs  ')).toBe('https://example.com/docs');

  expect(cleanSourceUrl('docs/记录\uD800.md')).toBe('docs/记录\uFFFD.md');
  expect(cleanSourceUrl('docs/a\nb.md')).toBe('');
  expect(cleanSourceUrl('docs/a\u0001b.md')).toBe('');
  expect(cleanSourceUrl('https://example.com/a\n第二行')).toBe('');

  const parsed = CanvasData.parse(JSON.stringify({
    version: 3, activeId: 'b1', themes: [],
    boards: [{
      id: 'b1', name: 'Unicode 源测试', view: null, edges: [], settings: {},
      nodes: [{
        id: 'n1', x: 0, y: 0, w: 200, h: 90, tone: 'idea', title: 'T', body: '',
        sources: [
          { label: '\u0085\uFEFF有效来源\uFEFF\u0085', url: 'docs/调研\uD800.md' },
          { label: '\u0085\uFEFF', url: 'https://example.com' },
        ],
      }],
    }],
  }));
  expect(parsed.boards[0].nodes[0].sources).toEqual([
    { label: '有效来源', url: 'docs/调研\uFFFD.md' },
  ]);

  const mdTree = parseMarkdownTree('# 主题\n- [] 空方括号待办\n- [x] 已完成待办');
  expect(mdTree).not.toBeNull();
  expect(mdTree.nodes[1].tone).toBe('action');
  expect(mdTree.nodes[1].title).toBe('空方括号待办');
  expect(mdTree.nodes[1].body).toBe('- [ ] 空方括号待办');
  expect(mdTree.nodes[2].body).toBe('- [x] 已完成待办');

  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const linkStart = renderSrc.indexOf('function compactUrlLabel(');
  const linkEnd = renderSrc.indexOf('function renderPlainCardBody(');
  const linksOut = [];
  const fakeDoc = {
    createElement: (tag) => ({ tagName: tag.toUpperCase(), href: '', target: '', rel: '', title: '', textContent: '' }),
  };
  const { appendLinkedText } = new Function(
    'document',
    `${richSrc}\n${renderSrc.slice(linkStart, linkEnd)}\nreturn { appendLinkedText };`,
  )(fakeDoc);
  const container = { append: (...items) => linksOut.push(...items) };
  appendLinkedText(container, '参考：（https://example.com/docs）');
  expect(linksOut.length).toBe(3);
  expect(linksOut[0]).toBe('参考：（');
  expect(linksOut[1].href).toBe('https://example.com/docs');
  expect(linksOut[2]).toBe('）');
});

test('CanvasExport strips XML 1.0 control chars, insets status-dot title padding, and renders pinned chip icon path', async () => {
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const nodes = [
    { id: 'n1', x: 0, y: 0, w: 200, h: 120, tone: 'idea', title: '带控制符\u0000\u0008\u000B\u001F\uFFFE一二三四五六七八九十甲乙丙丁戊', body: '', status: 'pending', pinned: true },
  ];
  const currentBoard = { id: 'b1', name: '导出修复', view: null, nodes, edges: [], settings: CanvasData.newSettings() };
  const cardEl = {
    hidden: false, dataset: { profile: 'note', tone: 'idea' }, offsetWidth: 200, offsetHeight: 120,
    hasAttribute: (attr) => attr === 'data-has-status',
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 120 }),
    querySelector: () => null,
  };
  const titleEl = {
    hidden: false, textContent: nodes[0].title,
    offsetLeft: 16, offsetTop: 14, offsetWidth: 168, offsetHeight: 44, offsetParent: cardEl,
    _padL: '0px', _padR: '16px',
  };
  const pinChipEl = {
    textContent: '',
    offsetLeft: 16, offsetTop: 64, offsetWidth: 28, offsetHeight: 18, offsetParent: cardEl,
    _padL: '7px', _color: '#475569',
    querySelector: (sel) => sel.includes('#i-pin') ? {} : null,
    getAttribute: (attr) => (attr === 'aria-label' ? '已固定' : null),
  };
  const dotEl = { offsetLeft: 175, offsetTop: 14, offsetWidth: 8, offsetHeight: 8, offsetParent: cardEl };
  const cardIndex = new Map([['n1', {
    element: cardEl,
    status: { hidden: false, querySelector: () => dotEl },
    title: titleEl,
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true },
    meta: { hidden: false, children: [pinChipEl] },
    cover: { hidden: true, querySelector: () => null },
  }]]);

  const strokedPaths = [];
  const fakeCtx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '', globalAlpha: 1,
    textAlign: 'start', textBaseline: 'alphabetic',
    measureText: (t) => ({ width: [...String(t)].length * 8 }),
    save() {}, restore() {}, scale() {}, translate() {}, fillRect() {}, beginPath() {}, moveTo() {}, arcTo() {},
    closePath() {}, fill() {}, stroke(p) { if (p) strokedPaths.push(p.d); }, setLineDash() {}, fillText() {},
  };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: (tag) => ({
      width: 0, height: 0, getContext: () => fakeCtx,
      toDataURL: () => (tag === 'canvas' ? 'data:image/png;base64,QQ==' : ''),
    }),
  };
  const { CanvasExport } = new Function(
    'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp', 'Path2D',
    `${exportSrc.slice(exportSrc.indexOf('const CanvasExport ='))}\nreturn { CanvasExport };`,
  )(
    fakeDoc,
    (el) => ({
      fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '22px',
      color: el?._color || '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '14px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: el?._padL || '0px',
      paddingRight: el?._padR || '0px', display: 'block', opacity: '1', textAlign: 'start',
      getPropertyValue: () => '',
    }),
    { classList: { remove() {}, contains: () => false, toggle() {} } },
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }),
    () => null,
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#ffffff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout, () => null, CanvasLayout.tree(nodes, []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve, { dashed: '7 5', dotted: '1 5' }, cardIndex, (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    function FakePath2D(d) { this.d = d; },
  );

  const scene = CanvasExport.scene(null);
  const titleShape = scene.shapes.find((s) => s.type === 'text');
  expect(titleShape.lines.length).toBeGreaterThan(1); // 168 - 16 = 152px forces wrap clear of status dot
  const pinPaths = scene.shapes.filter((s) => s.type === 'path' && s.round);
  expect(pinPaths.length).toBe(1);
  expect(scene.shapes.some((s) => s.type === 'text' && s.lines.every((l) => !l))).toBe(false);

  const svg = CanvasExport.toSVG(scene);
  expect(svg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
  expect(svg).toContain('带控制符一二三四五六七八九十');
  expect(svg).toContain('甲乙丙丁戊');
  expect(svg).toContain('stroke-linejoin="round"');

  await CanvasExport.toPNG(scene);
  expect(strokedPaths.length).toBe(1);
});

test('CanvasViews.adoptAsChildren avoids overlapping unfolded siblings in free mode and pinned parents in tree mode', () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const makeHarness = (mode, nodes, edges, folded = []) => {
    const currentBoard = {
      id: 'b1', name: 'T', view: null, nodes, edges,
      settings: { ...CanvasData.newSettings(), folded, layout: { ...CanvasData.newSettings().layout, mode } },
    };
    let hierarchy = CanvasLayout.tree(nodes, edges);
    let visibility = { hidden: CanvasLayout.foldedDescendants(hierarchy, folded), dimmed: new Set() };
    const cardRect = (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id, pinned: !!n.pinned });
    const nodeBy = (id) => nodes.find((n) => n.id === id) || null;
    const boundsOf = (list) => {
      const rects = list.map(cardRect);
      if (!rects.length) return null;
      const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
      const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
      return { left, top, right, bottom, w: right - left, h: bottom - top };
    };
    const cardIndex = new Map(nodes.map((n) => [n.id, { element: { hidden: false, dataset: { card: n.id } } }]));
    const CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
      document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] },
      $: () => null, controls: {}, board: () => currentBoard,
      get hierarchy() { return hierarchy; }, get visibility() { return visibility; },
      cardRect, cardIndex, nodeBy, noteIds: () => [], setSelected() {}, boundsOf,
      coordinate: (v) => Math.round(v * 100) / 100, camera: { x: 0, y: 0, scale: 1 },
      shiftFoldedDescendants() {},
      applyChange: (fn) => { fn(); hierarchy = CanvasLayout.tree(currentBoard.nodes, currentBoard.edges); visibility = CanvasViews.visibility(hierarchy); },
      render() {}, CanvasLayout, CanvasData, CanvasInspector: { close() {} },
      icon: () => '', toast() {}, focusCanvas() {}, animateCamera() {}, fitNodes() {},
      capturePositions: () => new Map(), animatePositions() {}, layoutAnchor: () => null,
      titleOf: (n) => n.title, viewport: { classList: { remove() {}, contains: () => false, toggle() {} } }, scheduleMap() {},
    });
    return { CanvasViews, nodeBy, currentBoard };
  };

  // Free mode: folded parent already has hidden sibling at (276, 100)
  const freeNodes = [
    { id: 'p', x: 0, y: 100, w: 200, h: 80, tone: 'topic', title: 'P', body: '' },
    { id: 's1', x: 276, y: 100, w: 180, h: 80, tone: 'idea', title: 'S1', body: '' },
    { id: 'drop', x: 10, y: 300, w: 180, h: 80, tone: 'idea', title: 'Drop', body: '' },
  ];
  const free = makeHarness('free', freeNodes, [{ id: 'e1', from: 'p', to: 's1', kind: 'branch', label: '' }], ['p']);
  expect(free.CanvasViews.adoptAsChildren(['drop'], 'p', new Map([['drop', { x: 20, y: 110 }]]))).toBe(true);
  expect(free.nodeBy('drop').y).toBeGreaterThanOrEqual(free.nodeBy('s1').y + free.nodeBy('s1').h + 24);

  // Tree mode: both parent and adopted child are pinned
  const treeNodes = [
    { id: 'p', x: 100, y: 100, w: 200, h: 80, tone: 'topic', title: 'P', body: '', pinned: true },
    { id: 'c', x: 400, y: 300, w: 180, h: 80, tone: 'idea', title: 'C', body: '', pinned: true },
  ];
  const tree = makeHarness('right', treeNodes, []);
  expect(tree.CanvasViews.adoptAsChildren(['c'], 'p', new Map([['c', { x: 110, y: 105 }]]))).toBe(true);
  expect(tree.nodeBy('p').x).toBe(100);
  expect(tree.nodeBy('p').y).toBe(100);
  expect(tree.nodeBy('c').x).toBeGreaterThanOrEqual(tree.nodeBy('p').x + tree.nodeBy('p').w + 76);
  expect(tree.nodeBy('c').pinned).toBe(true);
});

test('Round-2: appendLinkedText handles balanced markdown parens, non-spanning label（url）, and Chinese bare URL punctuation', () => {
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const linkStart = renderSrc.indexOf('function compactUrlLabel(');
  const linkEnd = renderSrc.indexOf('function renderPlainCardBody(');
  const fakeDoc = {
    createElement: (tag) => ({ tagName: tag.toUpperCase(), href: '', target: '', rel: '', title: '', textContent: '' }),
  };
  const { appendLinkedText } = new Function(
    'document',
    `${richSrc}\n${renderSrc.slice(linkStart, linkEnd)}\nreturn { appendLinkedText };`,
  )(fakeDoc);

  const runLinkify = (text) => {
    const out = [];
    appendLinkedText({ append: (...items) => out.push(...items) }, text);
    return out;
  };

  // 1. Markdown [label](url) with balanced 1-level parens
  const mdOut = runLinkify('详见 [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) 说明');
  expect(mdOut.length).toBe(3);
  expect(mdOut[0]).toBe('详见 ');
  expect(mdOut[1].href).toBe('https://en.wikipedia.org/wiki/Foo_(bar)');
  expect(mdOut[1].textContent).toBe('Wiki ↗');
  expect(mdOut[2]).toBe(' 说明');

  // 2. Bare URL before label（url） must not be swallowed into the label
  const nonSpan = runLinkify('查看 https://a.com 文档（https://b.com/path）');
  expect(nonSpan.length).toBe(4);
  expect(nonSpan[0]).toBe('查看 ');
  expect(nonSpan[1].href).toBe('https://a.com/');
  expect(nonSpan[2]).toBe(' ');
  expect(nonSpan[3].href).toBe('https://b.com/path');
  expect(nonSpan[3].textContent).toBe('文档 ↗');

  // 3. Bare URLs stop at CJK punctuation/brackets and trim trailing punctuation + unbalanced parens
  const bareCjk = runLinkify('见 https://a.com/x，和(https://b.com/y(1))！以及(https://c.com/z.)');
  expect(bareCjk.map((x) => (typeof x === 'string' ? x : x.href))).toEqual([
    '见 ',
    'https://a.com/x',
    '，和(',
    'https://b.com/y(1)',
    ')',
    '！以及(',
    'https://c.com/z',
    '.)',
  ]);
});

test('Round-2: U+200B trimming parity and checklistStats strict richBody handling', () => {
  const parsed = CanvasData.parse(JSON.stringify({
    version: 3, activeId: 'b1', themes: [],
    boards: [{
      id: 'b1', name: 'ZWSP测试', view: null, edges: [], settings: {},
      nodes: [{
        id: 'n1', x: 0, y: 0, w: 200, h: 90, tone: 'idea', title: 'T', body: '',
        sources: [
          { label: '\u200B\u0085零宽空格\u200B\uFEFF', url: 'https://example.com' },
          { label: '\u200B\u200B', url: 'https://example.com' },
        ],
      }],
    }],
  }));
  expect(parsed.boards[0].nodes[0].sources).toEqual([{ label: '零宽空格', url: 'https://example.com' }]);

  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const fakeDoc = {
    createDocumentFragment: () => ({ append() {} }),
    createElement: (tag) => (tag === 'template'
      ? { innerHTML: '', content: { childNodes: [] } }
      : { append() {}, querySelectorAll: () => [] }),
  };
  const { checklistStats } = new Function(
    'document',
    `${richSrc}\nreturn { checklistStats };`,
  )(fakeDoc);
  // When richBody exists and renders 0 li[data-done], checklistStats must return null instead of falling back to node.body
  expect(checklistStats({ body: '- [ ] phantom', richBody: '<pre>- [ ] phantom</pre>' })).toBeNull();
  expect(checklistStats({ body: '- [ ] real\n- [x] done' })).toEqual({ total: 2, done: 1 });
});

test('Round-2: CanvasViews relayoutAround unhides hidden non-folded cards, preserves labeled cross-links on outdent, and handles drag/frame invariants', () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const nodes = [
    { id: 'gp', x: 0, y: 0, w: 200, h: 80, tone: 'topic', title: 'GP', body: '' },
    { id: 'p', x: 300, y: 0, w: 200, h: 80, tone: 'idea', title: 'P', body: '' },
    { id: 'c', x: 600, y: 0, w: 200, h: 80, tone: 'idea', title: 'C', body: '' },
    { id: 'fc', x: 600, y: 200, w: 180, h: 80, tone: 'idea', title: 'FC', body: '' },
  ];
  const edges = [
    { id: 'e-gp-p', from: 'gp', to: 'p', kind: 'branch', label: '' },
    { id: 'e-p-c', from: 'p', to: 'c', kind: 'link', label: '依赖' },
    { id: 'e-p-fc', from: 'p', to: 'fc', kind: 'branch', label: '' },
  ];
  const currentBoard = {
    id: 'b1', name: 'T', view: null, nodes, edges,
    settings: {
      ...CanvasData.newSettings(),
      folded: ['p'],
      frames: [
        { id: 'f1', name: 'F1', color: '#2b7a52', members: ['fc'] },
      ],
    },
  };
  let hierarchy = CanvasLayout.tree(nodes, edges);
  let visibility = { hidden: new Set(['c', 'fc']), dimmed: new Set() };
  const panelHandlers = {};
  const outlineHandlers = {};
  const panelEl = {
    hidden: false, tabIndex: -1, contains: () => false,
    querySelectorAll: () => [],
    querySelector: () => ({ disabled: false, hidden: false, setAttribute() {} }),
    addEventListener: (ev, fn) => { panelHandlers[ev] = fn; },
    focus() {},
  };
  const outlineEl = { addEventListener: (ev, fn) => { outlineHandlers[ev] = fn; } };
  const cardIndex = new Map(nodes.map((n) => [n.id, {
    size: { w: n.w, h: n.h },
    element: { hidden: n.id === 'c' || n.id === 'fc', dataset: { card: n.id, foldSide: 'right' } },
  }]));
  // Suppose 'fc' will actually measure taller (220px) once unhidden
  const cardRect = (n) => {
    const view = cardIndex.get(n.id);
    if (view && !view.element.hidden && !view.size) {
      view.size = { w: n.w, h: n.id === 'fc' ? 220 : n.h };
    }
    return view?.size ? { ...n, ...view.size } : n;
  };
  const nodeBy = (id) => nodes.find((n) => n.id === id) || null;
  const boundsOf = (list) => {
    const rects = list.map(cardRect);
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
    return { left, top, right, bottom, w: right - left, h: bottom - top };
  };
  const toasts = [];
  const selMap = {
    '#views-panel': panelEl,
    '#view-outline-list': outlineEl,
    '#frames': { addEventListener() {} },
    '#view-focus-strip': { hidden: true, addEventListener() {} },
    '#view-filter-strip': { hidden: true, addEventListener() {} },
  };
  class FakeElement {}
  const targetBtn = Object.assign(new FakeElement(), {
    closest: () => ({ dataset: { viewAction: 'outdent', viewId: 'c' } }),
  });
  const CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
    Element: FakeElement,
    document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] },
    window: { addEventListener() {} },
    $: (s) => selMap[s] || null,
    controls: { 'view-options': { setAttribute() {} }, outline: { setAttribute() {} } },
    board: () => currentBoard,
    get hierarchy() { return hierarchy; },
    get visibility() { return visibility; },
    cardRect, cardIndex, nodeBy, noteIds: () => [], setSelected() {}, boundsOf,
    coordinate: (v) => Math.round(v * 100) / 100, camera: { x: 0, y: 0, scale: 1 },
    shiftFoldedDescendants() {},
    applyChange: (fn) => { fn(); hierarchy = CanvasLayout.tree(currentBoard.nodes, currentBoard.edges); visibility = CanvasViews.visibility(hierarchy); },
    render() {}, CanvasLayout, CanvasData, CanvasInspector: { close() {} },
    icon: () => '', toast: (m) => toasts.push(m), focusCanvas() {}, animateCamera() {}, fitNodes() {},
    capturePositions: () => new Map(), animatePositions() {}, layoutAnchor: () => null,
    titleOf: (n) => n.title, viewport: { classList: { remove() {}, contains: () => false, toggle() {} } }, scheduleMap() {},
    inlineEdit: null,
  });

  CanvasViews.mount();
  expect(CanvasViews.isDragging()).toBe(false);

  // 1. resolveFrameResize: 'fc' is in frame 'f1', its folded ancestor 'p' is NOT in 'f1' -> check 'fc' own rect (at 600,200)
  const kept = CanvasViews.resolveFrameResize(currentBoard.settings.frames[0], { x: 550, y: 150, w: 280, h: 180 });
  expect(kept.members).toContain('fc');

  // 2. Dragging folded 'p' into a frame adds both 'p' and its folded descendant 'c'
  const fDrop = { id: 'fDrop', name: 'Drop', color: '#2b7a52', members: [] };
  currentBoard.settings.frames.push(fDrop);
  const preDragBoxes = new Map([['fDrop', { x: 250, y: -50, w: 300, h: 200 }]]);
  CanvasViews.syncMembershipAfterDrag([nodeBy('p')], preDragBoxes);
  expect(fDrop.members).toContain('p');
  expect(fDrop.members).toContain('c');

  // 3. Clicking outdent on 'c' (whose parent 'p' is via labeled link '依赖') creates gp->c branch AND preserves 'p->c' labeled link
  panelHandlers.click({ target: targetBtn });
  expect(currentBoard.edges.some((e) => e.id === 'e-p-c' && e.label === '依赖')).toBe(true);
  expect(currentBoard.edges.some((e) => e.from === 'gp' && e.to === 'c' && e.kind === 'branch')).toBe(true);

  // 4. adoptAsChildren unfolds 'p' and relayoutAround must unhide 'fc' and measure its updated height (220)
  nodeBy('fc').x = 600;
  nodeBy('fc').y = 0;
  const dummy = { id: 'd', x: 100, y: 400, w: 180, h: 80, tone: 'idea', title: 'D', body: '' };
  currentBoard.nodes.push(dummy);
  cardIndex.set('d', { size: { w: 180, h: 80 }, element: { hidden: false, dataset: { card: 'd' } } });
  CanvasViews.adoptAsChildren(['d'], 'p', new Map([['d', { x: 600, y: 100 }]]));
  expect(cardIndex.get('fc').size.h).toBe(220);
  expect(nodeBy('d').y).toBeGreaterThanOrEqual(nodeBy('fc').y + 220 + 24);
});

test('Round-2: CanvasExport sanitizes surrogates, emits checklist markers on li/img items, and crops clipped summary images', async () => {
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const { fileSafe } = new Function('trimUnicode', 'sliceChars', `${exportSrc.slice(0, exportSrc.indexOf('async function saveFile('))}\nreturn { fileSafe };`)(trimUnicode, sliceChars);
  expect(fileSafe('标题\u0000\u0007\u001f\u007f测试')).toBe('标题测试');
  expect(fileSafe('\u0000\u001f\u007f')).toBe('想法画布');
  expect(fileSafe('\u200B')).toBe('想法画布');
  expect(fileSafe('\uFEFF')).toBe('想法画布');
  expect(fileSafe('\u0085 \u200B \uFEFF')).toBe('想法画布');
  const emoji60 = 'a'.repeat(59) + '🚀';
  expect(fileSafe(emoji60 + 'extra')).toBe(emoji60);

  const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const nodes = [
    { id: 'n1', x: 0, y: 0, w: 220, h: 120, tone: 'idea', title: '孤立代理\uD800标题', body: 'x' },
  ];
  const currentBoard = { id: 'b1', name: '导出2', view: null, nodes, edges: [], settings: CanvasData.newSettings() };
  const cardEl = {
    hidden: false, dataset: { profile: 'image', tone: 'idea' }, offsetWidth: 220, offsetHeight: 120,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height: 120 }),
    querySelector: () => null,
  };
  const checkBtn = { nodeType: 1, tagName: 'BUTTON', classList: { contains: () => false }, childNodes: [], offsetLeft: 16, offsetTop: 44, offsetWidth: 16, offsetHeight: 16, offsetParent: cardEl, querySelector: () => null };
  const imgNode = { nodeType: 1, tagName: 'IMG', src: pngDataUrl, offsetLeft: 40, offsetTop: 68, offsetWidth: 160, offsetHeight: 120, offsetParent: cardEl, classList: { contains: () => false }, querySelector: () => null };
  const liImg = {
    nodeType: 1, tagName: 'LI',
    classList: { contains: (c) => c === 'checklist-item' },
    dataset: { done: 'true' },
    childNodes: [checkBtn, imgNode],
    offsetLeft: 16, offsetTop: 44, offsetWidth: 184, offsetHeight: 140, offsetParent: cardEl,
    querySelector: (sel) => (sel === 'img' ? imgNode : sel === '.check-box' ? checkBtn : null),
  };
  const liPlain = {
    nodeType: 1, tagName: 'LI',
    classList: { contains: (c) => c === 'checklist-item' },
    dataset: { done: 'false' },
    childNodes: [{ nodeType: 3, textContent: '待办一项' }],
    offsetLeft: 16, offsetTop: 22, offsetWidth: 184, offsetHeight: 20, offsetParent: cardEl,
    querySelector: () => null,
  };
  const ulNode = {
    nodeType: 1, tagName: 'UL',
    classList: { contains: () => false },
    childNodes: [liPlain, liImg],
    querySelector: (sel) => (sel === 'img' ? imgNode : null),
  };
  const cardIndex = new Map([['n1', {
    element: cardEl,
    status: { hidden: true },
    title: { hidden: false, textContent: nodes[0].title, offsetLeft: 16, offsetTop: 10, offsetWidth: 188, offsetHeight: 20, offsetParent: cardEl },
    body: { hidden: false, offsetLeft: 16, offsetTop: 22, offsetWidth: 188, offsetHeight: 86, offsetParent: cardEl, childNodes: [ulNode], querySelectorAll: () => [imgNode] },
    doneToggle: { hidden: true },
    meta: { hidden: true, children: [] },
    cover: { hidden: true, querySelector: () => null },
  }]]);

  const drawImages = [];
  const fakeCtx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '', globalAlpha: 1,
    textAlign: 'start', textBaseline: 'alphabetic',
    measureText: (t) => ({ width: [...String(t)].length * 8 }),
    save() {}, restore() {}, scale() {}, translate() {}, fillRect() {}, beginPath() {}, moveTo() {}, arcTo() {},
    closePath() {}, fill() {}, stroke() {}, setLineDash() {}, fillText() {}, clip() {},
    drawImage(_img, _x, _y, w, h) { drawImages.push({ w, h }); },
  };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: (tag) => ({
      width: 0, height: 0, getContext: () => fakeCtx,
      toDataURL: () => (tag === 'canvas' ? 'data:image/png;base64,QQ==' : ''),
    }),
  };
  const origImage = globalThis.Image;
  const origNode = globalThis.Node;
  globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
  globalThis.Image = class { set src(_v) {} async decode() {} };
  try {
    const { CanvasExport } = new Function(
      'document', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
      'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
      'lineDashes', 'cardIndex', 'titleOf', 'clamp', 'Path2D',
      `${exportSrc.slice(exportSrc.indexOf('const CanvasExport ='))}\nreturn { CanvasExport };`,
    )(
      fakeDoc,
      () => ({
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '14px', lineHeight: '20px',
        color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
        borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '0px', paddingRight: '0px',
        display: 'block', opacity: '1', textAlign: 'start', getPropertyValue: () => '',
      }),
      { classList: { remove() {}, contains: () => false, toggle() {} } },
      () => currentBoard, () => ({ options: currentBoard.settings.layout, guides: [] }),
      { hidden: new Set(), dimmed: new Set() }, (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }), () => null,
      { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#ffffff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
      CanvasLayout, () => null, CanvasLayout.tree(nodes, []),
      () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
      branchEdgeCurve, { dashed: '7 5', dotted: '1 5' }, cardIndex, (n) => n.title, (v, l, h) => Math.max(l, Math.min(h, v)),
      function FakePath2D(d) { this.d = d; },
    );

    const scene = CanvasExport.scene(null);
    const svg = CanvasExport.toSVG(scene);
    expect(svg).toContain('孤立代理\uFFFD标题');
    expect(svg).toContain('☐ 待办一项');
    expect(svg).toContain('>☑<');
    expect(svg).toContain('preserveAspectRatio="xMidYMin slice"');
    expect(svg).toContain('height="120"');
    expect(svg).toContain('<clipPath id="clip-0"><rect x="40" y="68" width="160" height="40" rx="7"/></clipPath>');

    await CanvasExport.toPNG(scene);
    expect(drawImages).toEqual([{ w: 160, h: 120 }]);
  } finally {
    globalThis.Image = origImage;
    globalThis.Node = origNode;
  }
});

test('Round-2: extractToSubBoard preserves frames, invalidateCrossBoardUndo drops no-op theme entries, alignSelection resets only moved frames, and matrix status edit relayouts', () => {
  // 1. invalidateCrossBoardUndo drops zombie theme-only entries
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const start = syncSrc.indexOf('function invalidateCrossBoardUndo(');
  const end = syncSrc.indexOf('function undoRedo(');
  const history = new Map();
  const boardA = { id: 'a', name: 'A', nodes: [{ id: 'n1', title: 'T' }], edges: [], settings: { parentId: null } };
  const workspace = { activeId: 'b', boards: [boardA, { id: 'b', name: 'B', nodes: [], edges: [], settings: { parentId: null } }], themes: [] };
  history.set('a', {
    past: [
      { name: 'A', nodes: [{ id: 'n1', title: 'Old' }], edges: [], settings: { parentId: null } },
      { name: 'A', nodes: [{ id: 'n1', title: 'T' }], edges: [], settings: { parentId: null }, themes: [{ id: 't1' }] },
    ],
    future: [
      { name: 'A', nodes: [{ id: 'n1', title: 'T' }], edges: [], settings: { parentId: null }, themes: [{ id: 't2' }] },
    ],
  });
  const { invalidateCrossBoardUndo } = new Function(
    'history', 'workspace', 'selectedBoardHistory', 'snapshot',
    `${syncSrc.slice(start, end)}\nreturn { invalidateCrossBoardUndo };`,
  )(history, workspace, () => history.get('b'), () => ({}));
  invalidateCrossBoardUndo('b', true);
  expect(history.get('a').past.length).toBe(1);
  expect(history.get('a').past[0].nodes[0].title).toBe('Old');
  expect(history.get('a').future.length).toBe(0);

  // 2. alignSelection passes only movedDeltas.keys() to resetFrameBoxesForMoved
  const layoutSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/04-layout.js', import.meta.url)), 'utf8');
  const alignStart = layoutSrc.indexOf('function alignSelection(');
  const alignEnd = layoutSrc.indexOf('function mountLayout(');
  const n1 = { id: 'n1', x: 100, y: 100, w: 120, h: 60 };
  const n2 = { id: 'n2', x: 240, y: 200, w: 120, h: 60 };
  const resetCalls = [];
  const { alignSelection } = new Function('ctx', `with(ctx){\n${layoutSrc.slice(alignStart, alignEnd)}\nreturn { alignSelection };\n}`)({
    noteIds: () => ['n1', 'n2'],
    nodeBy: (id) => (id === 'n1' ? n1 : n2),
    cardRect: (n) => n,
    CanvasLayout,
    capturePositions: () => new Map(),
    applyChange: (fn) => fn(),
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved: (ids) => resetCalls.push(ids) },
    animatePositions() {},
    focusCanvas() {},
  });
  alignSelection('left');
  expect(n1.x).toBe(100);
  expect(n2.x).toBe(100);
  expect(resetCalls).toEqual([['n2']]);

  // 3. extractToSubBoard multi-select replaces extracted frame members with portal.id
  const clipSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/10-clipboard.js', import.meta.url)), 'utf8');
  const extStart = clipSrc.indexOf('function extractToSubBoard(');
  const extEnd = clipSrc.indexOf('function openLightbox(');
  const extBoard = {
    id: 'main', name: 'Main',
    nodes: [
      { id: 'c1', x: 0, y: 0, w: 120, h: 60, tone: 'idea', title: 'C1', body: '' },
      { id: 'c2', x: 200, y: 0, w: 120, h: 60, tone: 'idea', title: 'C2', body: '' },
      { id: 'stay', x: 400, y: 0, w: 120, h: 60, tone: 'idea', title: 'Stay', body: '' },
    ],
    edges: [],
    settings: {
      ...CanvasData.newSettings(),
      frames: [{ id: 'f1', name: 'Group', color: '#2b7a52', members: ['c1', 'c2'] }],
    },
  };
  const extWs = { activeId: 'main', boards: [extBoard], themes: [] };
  const { extractToSubBoard } = new Function('ctx', `with(ctx){\n${clipSrc.slice(extStart, extEnd)}\nreturn { extractToSubBoard };\n}`)({
    board: () => extBoard,
    workspace: extWs,
    noteIds: () => ['c1', 'c2'],
    nodeBy: (id) => extBoard.nodes.find((n) => n.id === id) || null,
    hierarchy: CanvasLayout.tree(extBoard.nodes, []),
    CanvasLayout, CanvasData,
    titleOf: (n) => n.title,
    checkpoint() {}, boundsOf: () => ({ left: 0, right: 320, top: 0, bottom: 60 }),
    coordinate: (v) => v, camera: { x: 0, y: 0 },
    CanvasViews: { ensureVisible() {} },
    selection: { kind: 'cards', ids: new Set(['c1', 'c2']) },
    render() {}, save() {}, toast() {}, modKey: '⌘',
  });
  extractToSubBoard();
  const portal = extBoard.nodes.find((n) => n.subBoardId);
  expect(portal).toBeDefined();
  expect(extBoard.settings.frames.length).toBe(1);
  expect(extBoard.settings.frames[0].members).toEqual([portal.id]);

  // 4. CanvasInspector matrix status mutation relayouts positions & guides without leaving ghost rows
  const inspSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/05-inspector.js', import.meta.url)), 'utf8');
  const mNodes = [
    { id: 'm1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', status: 's1', title: 'M1', body: '' },
    { id: 'm2', x: 0, y: 200, w: 180, h: 80, tone: 'idea', status: 's2', title: 'M2', body: '' },
  ];
  const mStatuses = [
    { id: 's1', name: '待办', color: '#ad7429', icon: '○' },
    { id: 's2', name: '完成', color: '#3d7c61', icon: '✓' },
  ];
  const initialMatrix = CanvasLayout.compute(mNodes, [], { mode: 'matrix', rows: 'status', columns: 'tone', statuses: mStatuses, nodeGap: 24, levelGap: 76 });
  for (const n of mNodes) Object.assign(n, initialMatrix.positions.get(n.id));
  const initialY2 = mNodes[1].y;
  const mBoard = {
    id: 'mb', name: 'M', view: null, nodes: mNodes, edges: [],
    settings: {
      ...CanvasData.newSettings(),
      statuses: mStatuses,
      layout: { mode: 'matrix', rows: 'status', columns: 'tone', nodeGap: 24, levelGap: 76, rootId: null },
      guides: initialMatrix.guides,
    },
  };
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), hidden: false, children: [], childNodes: [], dataset: {},
      style: {}, listeners: {}, attrs: {}, className: '', textContent: '', value: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { node.attrs[k] = v; },
      append(...items) {
        for (const it of items) {
          if (typeof it === 'object' && it) { it.parentNode = node; node.children.push(it); node.childNodes.push(it); }
        }
      },
      prepend(...items) {
        const objs = items.filter((it) => typeof it === 'object' && it);
        for (const it of objs) it.parentNode = node;
        node.children.unshift(...objs);
        node.childNodes.unshift(...objs);
      },
      replaceChildren(...items) { node.children.length = 0; node.childNodes.length = 0; node.append(...items); },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn); },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (sel === 'details[open]' && ch.tagName === 'DETAILS' && ch.open) out.push(ch);
            else if (sel === '[data-inspector-tab]' && ch.dataset?.inspectorTab) out.push(ch);
            else if (sel === 'details[data-inspector-section]' && ch.tagName === 'DETAILS' && ch.dataset?.inspectorSection) out.push(ch);
            else if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((ch) => ch.contains?.(target));
      },
      focus() {},
    };
    return node;
  };
  const inspPanel = makeNode('aside');
  const inspBody = makeNode('div');
  const inspScope = makeNode('p');
  inspPanel.append(inspBody, inspScope);
  const winListeners = {};
  const inspSel = { '#inspector-panel': inspPanel, '#inspector-body': inspBody, '#inspector-scope': inspScope };
  const CanvasInspector = new Function('ctx', `with(ctx){\n${inspSrc}\nreturn CanvasInspector;\n}`)({
    document: {
      createElement: makeNode,
      querySelector: (s) => inspSel[s] || null,
      querySelectorAll: () => [],
    },
    window: { addEventListener: (ev, fn) => { winListeners[ev] = fn; } },
    $: (s) => inspSel[s] || null,
    board: () => mBoard,
    workspace: { themes: [] },
    hierarchy: CanvasLayout.tree(mNodes, []),
    noteIds: () => [],
    chosenEdge: () => null,
    nodeBy: (id) => mNodes.find((n) => n.id === id) || null,
    edgeBy: () => null,
    cardRect: (n) => n,
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved() {} },
    CanvasData, CanvasLayout,
    applyChange: (fn) => { fn(); CanvasInspector.refresh(); },
    scheduleMap() {}, toast() {},
    isDarkHex: () => false, mixHex: (a) => a, nodeDepths: new Map(),
    inlineEdit: null, finishInline() {},
  });
  CanvasInspector.mount();
  CanvasInspector.open('state');
  const buttons = inspBody.querySelectorAll('button');
  const delStatusBtn = buttons.find((b) => b.attrs['aria-label'] === '删除状态「待办」');
  expect(delStatusBtn).toBeDefined();

  // Verify pointerdown capture on window ignores right-click and defers refresh on left-click
  winListeners.pointerdown({ button: 2, pointerId: 9, target: delStatusBtn });
  const beforeRight = inspBody.children[0];
  CanvasInspector.refresh();
  expect(inspBody.children[0]).not.toBe(beforeRight); // right-click did NOT stick activePointer

  const freshDelBtn = inspBody.querySelectorAll('button').find((b) => b.attrs['aria-label'] === '删除状态「待办」');
  winListeners.pointerdown({ button: 0, pointerId: 10, target: freshDelBtn });
  const frozenRoot = inspBody.children[0];
  CanvasInspector.refresh();
  expect(inspBody.children[0]).toBe(frozenRoot); // left-click deferred DOM replacement!
  winListeners.pointerup({ pointerId: 10 });
  freshDelBtn.listeners.click[0]({ stopPropagation() {} });

  expect(mBoard.settings.statuses.map((s) => s.id)).toEqual(['s2']);
  const hLines = mBoard.settings.guides.filter((g) => g.kind === 'line' && g.y === g.y2);
  expect(hLines.length).toBe(3); // 1 status + 1 empty row => 3 horizontal grid lines (was 4)
  expect(mNodes[1].y).toBeLessThan(initialY2);
});

test('Round-3 (R3-F1, R3-F10): canonical 3-way URL contract and balanced-delimiter markdown link scanner', () => {
  expect(trimUnicode('\u200B\u0085\uFEFF  有效  \u200B\uFEFF')).toBe('有效');
  expect(cleanSourceUrl('\u200b')).toBe('');
  expect(cleanSourceUrl('\u0085')).toBe('');
  expect(cleanSourceUrl('\uFEFF')).toBe('');
  expect(cleanSourceUrl('\u200bjavascript:alert(1)')).toBe('');
  expect(safeExternalUrl('\u200bjavascript:alert(1)')).toBeNull();
  expect(safeExternalUrl('https:///path')).toBeNull();
  expect(safeExternalUrl('https://?q=1')).toBeNull();
  expect(safeExternalUrl('https://#frag')).toBeNull();
  expect(cleanSourceUrl('https:///path')).toBe('');
  expect(safeExternalUrl('https://example.com\\evil')).toBeNull();
  expect(cleanSourceUrl('https://example.com\\evil')).toBe('');
  expect(safeExternalUrl('https://example.com/a\u200Bb')).toBeNull();
  expect(safeExternalUrl('https://example.com/a\u0085b')).toBeNull();
  expect(safeExternalUrl('https://example.com/a\uFEFFb')).toBeNull();
  expect(safeExternalUrl('\u200Bhttps://example.com/ok\uFEFF')).toBe('https://example.com/ok');
  expect(cleanSourceUrl('docs/foo:bar.md')).toBe('docs/foo:bar.md');
  expect(cleanSourceUrl(' ' + 'a'.repeat(4096))).toBe('');
  expect(cleanSourceUrl('\thttps://example.com')).toBe('');

  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const linkStart = renderSrc.indexOf('function compactUrlLabel(');
  const linkEnd = renderSrc.indexOf('function renderPlainCardBody(');
  const fakeDoc = {
    createElement: (tag) => ({ tagName: tag.toUpperCase(), href: '', target: '', rel: '', title: '', textContent: '' }),
  };
  const { appendLinkedText } = new Function(
    'document',
    `${richSrc}\n${renderSrc.slice(linkStart, linkEnd)}\nreturn { appendLinkedText };`,
  )(fakeDoc);
  const runLinkify = (text) => {
    const out = [];
    appendLinkedText({ append: (...items) => out.push(...items) }, text);
    return out;
  };

  const nestedBrackets = runLinkify('见 [数组 [1]](https://example.com/arr) 结束');
  expect(nestedBrackets.length).toBe(3);
  expect(nestedBrackets[0]).toBe('见 ');
  expect(nestedBrackets[1].href).toBe('https://example.com/arr');
  expect(nestedBrackets[1].textContent).toBe('数组 [1] ↗');
  expect(nestedBrackets[2]).toBe(' 结束');

  const nestedParens = runLinkify('见 [嵌套括号](https://en.wikipedia.org/wiki/Foo_(a_(b))) 结束');
  expect(nestedParens.length).toBe(3);
  expect(nestedParens[1].href).toBe('https://en.wikipedia.org/wiki/Foo_(a_(b))');
  expect(nestedParens[1].textContent).toBe('嵌套括号 ↗');

  const outerBracket = runLinkify('[外层 [内层](https://example.com/in)]');
  expect(outerBracket.length).toBe(3);
  expect(outerBracket[0]).toBe('[外层 ');
  expect(outerBracket[1].href).toBe('https://example.com/in');
  expect(outerBracket[1].textContent).toBe('内层 ↗');
  expect(outerBracket[2]).toBe(']');

  expect(runLinkify('[bad](https:///evil)').every((x) => typeof x === 'string')).toBe(true);
  expect(runLinkify('[bad](https://example.com\\x)').every((x) => typeof x === 'string')).toBe(true);
  const pathological = runLinkify('['.repeat(2000) + '](https://example.com/p)');
  expect(pathological.length).toBeGreaterThan(0);
});

test('Round-3 (R3-F3, R3-F4, R3-F10): Inspector preserves pinned matrix guides, defers rebuild for focused controls, and honors IME guards', async () => {
  const inspSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/05-inspector.js', import.meta.url)), 'utf8');
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');

  const mNodes = [
    { id: 'm1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', status: 's1', title: 'M1', body: '' },
    { id: 'm2', x: 0, y: 200, w: 180, h: 80, tone: 'idea', status: 's2', title: 'M2', body: '' },
  ];
  const mStatuses = [
    { id: 's1', name: '待办', color: '#ad7429', icon: '○' },
    { id: 's2', name: '完成', color: '#3d7c61', icon: '✓' },
  ];
  const initialMatrix = CanvasLayout.compute(mNodes, [], { mode: 'matrix', rows: 'status', columns: 'tone', statuses: mStatuses, nodeGap: 24, levelGap: 76 });
  for (const n of mNodes) {
    Object.assign(n, initialMatrix.positions.get(n.id));
    n.pinned = true;
  }
  const mBoard = {
    id: 'mb', name: 'M', view: null, nodes: mNodes, edges: [],
    settings: {
      ...CanvasData.newSettings(),
      statuses: mStatuses,
      layout: { mode: 'matrix', rows: 'status', columns: 'tone', nodeGap: 24, levelGap: 76, rootId: null },
      guides: structuredClone(initialMatrix.guides),
    },
  };
  let selectedIds = ['m1'];
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), hidden: false, children: [], childNodes: [], dataset: {},
      style: {}, listeners: {}, attrs: {}, className: '', textContent: '', value: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { node.attrs[k] = v; },
      append(...items) {
        for (const it of items) {
          if (typeof it === 'object' && it) { it.parentNode = node; node.children.push(it); node.childNodes.push(it); }
        }
      },
      prepend(...items) {
        const objs = items.filter((it) => typeof it === 'object' && it);
        for (const it of objs) it.parentNode = node;
        node.children.unshift(...objs);
        node.childNodes.unshift(...objs);
      },
      replaceChildren(...items) { node.children.length = 0; node.childNodes.length = 0; node.append(...items); },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn); },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (sel === 'details[open]' && ch.tagName === 'DETAILS' && ch.open) out.push(ch);
            else if (sel === '[data-inspector-tab]' && ch.dataset?.inspectorTab) out.push(ch);
            else if (sel === 'details[data-inspector-section]' && ch.tagName === 'DETAILS' && ch.dataset?.inspectorSection) out.push(ch);
            else if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
            else if (sel === 'input' && ch.tagName === 'INPUT') out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((ch) => ch.contains?.(target));
      },
      focus() {},
      blur() { if (fakeDoc.activeElement === node) fakeDoc.activeElement = null; },
    };
    return node;
  };
  const inspPanel = makeNode('aside');
  const inspBody = makeNode('div');
  const inspScope = makeNode('p');
  inspPanel.append(inspBody, inspScope);
  const inspSel = { '#inspector-panel': inspPanel, '#inspector-body': inspBody, '#inspector-scope': inspScope };
  const fakeDoc = {
    activeElement: null,
    createElement: makeNode,
    querySelector: (s) => inspSel[s] || null,
    querySelectorAll: () => [],
  };
  const fakeWorkspace = { themes: [] };
  const winListeners = {};
  let fakeInlineEdit = null;
  const CanvasInspector = new Function('ctx', `with(ctx){\n${inspSrc}\nreturn CanvasInspector;\n}`)({
    document: fakeDoc,
    window: { addEventListener: (ev, fn) => { winListeners[ev] = fn; } },
    $: (s) => inspSel[s] || null,
    board: () => mBoard,
    workspace: fakeWorkspace,
    hierarchy: CanvasLayout.tree(mNodes, []),
    noteIds: () => selectedIds,
    chosenEdge: () => null,
    nodeBy: (id) => mNodes.find((n) => n.id === id) || null,
    edgeBy: () => null,
    cardRect: (n) => n,
    cardDefaultsFor: () => ({}),
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved() {} },
    CanvasData, CanvasLayout,
    applyChange: (fn) => { fn(); CanvasInspector.refresh(); },
    scheduleMap() {}, toast() {},
    isDarkHex: () => false, mixHex: (a) => a, nodeDepths: new Map(),
    get inlineEdit() { return fakeInlineEdit; },
    finishInline() { fakeInlineEdit = null; CanvasInspector.refresh(); },
  });

  // 1. R3-F3: deleting a status when all visible cards are pinned must NOT wipe matrix guides
  CanvasInspector.mount();
  CanvasInspector.open('state');
  const delBtn = inspBody.querySelectorAll('button').find((b) => b.attrs['aria-label'] === '删除状态「待办」');
  expect(delBtn).toBeDefined();
  delBtn.listeners.click[0]({ stopPropagation() {} });
  expect(mBoard.settings.statuses.map((s) => s.id)).toEqual(['s2']);
  expect(mBoard.settings.guides.length).toBe(initialMatrix.guides.length);

  // 2. R3-F4 + R4-F2: pointerdown during inlineEdit preserves focused control once and flushes on focusout,
  //    while direct mutations rebuild immediately (no stale DOM)
  CanvasInspector.open('card');
  const sizeInput = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '文字字号');
  expect(sizeInput).toBeDefined();
  const rootBefore = inspBody.children[0];
  fakeInlineEdit = { node: mNodes[0] };
  winListeners.pointerdown({ button: 0, pointerId: 1, target: sizeInput });
  mNodes[0].title = 'M1-Updated';
  inspPanel.listeners.pointerdown[0]({ target: sizeInput }); // triggers finishInline -> refresh() deferred by activePointer
  fakeDoc.activeElement = sizeInput;
  winListeners.pointerup({ pointerId: 1 });
  await new Promise((r) => setTimeout(r, 15));
  expect(inspBody.children[0]).toBe(rootBefore);
  expect(inspScope.textContent).toBe('M1-Updated');

  fakeDoc.activeElement = null;
  inspPanel.listeners.focusout[0]();
  await new Promise((r) => setTimeout(r, 15));
  expect(inspBody.children[0]).not.toBe(rootBefore);

  // Direct mutation while focused rebuilds immediately instead of deferring
  const sizeInput2 = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '文字字号');
  const rootBeforeDirect = inspBody.children[0];
  fakeDoc.activeElement = sizeInput2;
  sizeInput2.value = '22';
  sizeInput2.listeners.change[0]({ target: sizeInput2 });
  expect(mNodes[0].style.size).toBe(22);
  expect(inspBody.children[0]).not.toBe(rootBeforeDirect);

  // Selection change also rebuilds immediately
  const sizeInput3 = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '文字字号');
  const rootBeforeSwitch = inspBody.children[0];
  fakeDoc.activeElement = sizeInput3;
  selectedIds = ['m2'];
  CanvasInspector.refresh();
  expect(inspBody.children[0]).not.toBe(rootBeforeSwitch);
  expect(inspScope.textContent).toBe('M2');
  fakeDoc.activeElement = null;

  // 3. R3-F10: IME composition guards on Inspector panel keydown, commitOnEnter, and Views panel keydown
  inspPanel.listeners.keydown[0]({ key: 'Escape', isComposing: true, keyCode: 229, target: { closest: () => null }, stopPropagation() {} });
  expect(inspPanel.hidden).toBe(false);
  inspPanel.listeners.keydown[0]({ key: 'Escape', isComposing: false, keyCode: 229, target: { closest: () => null }, stopPropagation() {} });
  expect(inspPanel.hidden).toBe(false);

  CanvasInspector.open('board');
  const themeInput = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '新主题名称');
  expect(themeInput).toBeDefined();
  themeInput.value = '输入法未上屏';
  themeInput.listeners.keydown[0]({ key: 'Enter', isComposing: false, keyCode: 229, preventDefault() {} });
  expect(fakeWorkspace.themes.length).toBe(0);

  const viewsPanel = makeNode('aside');
  const viewsSel = {
    '#views-panel': viewsPanel,
    '#view-outline-list': makeNode('div'),
    '#frames': makeNode('div'),
    '#view-focus-strip': Object.assign(makeNode('div'), { hidden: true }),
    '#view-filter-strip': Object.assign(makeNode('div'), { hidden: true }),
  };
  const CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
    Element: class {},
    document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] },
    window: { addEventListener() {} },
    $: (s) => viewsSel[s] || null,
    controls: { 'view-options': { setAttribute() {} }, outline: { setAttribute() {} } },
    board: () => mBoard,
    hierarchy: CanvasLayout.tree(mNodes, []),
    visibility: { hidden: new Set(), dimmed: new Set() },
    cardRect: (n) => n, cardIndex: new Map(), nodeBy: () => null, noteIds: () => [], setSelected() {}, boundsOf: () => null,
    coordinate: (v) => v, camera: { x: 0, y: 0, scale: 1 }, applyChange: (fn) => fn(), render() {},
    CanvasLayout, CanvasData, CanvasInspector: { close() {} }, icon: () => '', toast() {}, focusCanvas() {},
    animateCamera() {}, fitNodes() {}, capturePositions: () => new Map(), animatePositions() {},
    layoutAnchor: () => null, titleOf: (n) => n.title, viewport: { classList: { remove() {}, contains: () => false, toggle() {} } },
    scheduleMap() {}, inlineEdit: null,
  });
  CanvasViews.mount();
  viewsPanel.hidden = false;
  viewsPanel.listeners.keydown[0]({ key: 'Escape', isComposing: true, keyCode: 229, target: { closest: () => null }, stopPropagation() {}, preventDefault() {} });
  expect(viewsPanel.hidden).toBe(false);
  viewsPanel.listeners.keydown[0]({ key: 'Escape', isComposing: false, keyCode: 229, target: { closest: () => null }, stopPropagation() {}, preventDefault() {} });
  expect(viewsPanel.hidden).toBe(false);
});

test('Round-4 (R4-F1): consecutive cross-board checkpoints preserve active WS stack and invalidation truncates across workspace boundaries', () => {
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const start = syncSrc.indexOf('function selectedBoardHistory(');
  const end = syncSrc.indexOf('function undoRedo(');
  const snippet = syncSrc.slice(start, end);

  // Vector A: 2 consecutive workspace checkpoints on active board keep BOTH WS entries on active board's past
  const historyA = new Map();
  const wsA = {
    activeId: 'starter',
    boards: [
      { id: 'starter', name: 'Starter', nodes: [{ id: 'n1', title: 'A' }, { id: 'n2', title: 'B' }], edges: [], settings: { parentId: null } },
    ],
    themes: [],
  };
  const hA = new Function(
    'history', 'workspace', 'board', 'camera',
    `${snippet}\nreturn { checkpoint, invalidateCrossBoardUndo, selectedBoardHistory };`,
  )(historyA, wsA, () => wsA.boards.find((b) => b.id === wsA.activeId), { x: 0, y: 0, scale: 1 });

  hA.checkpoint(true, false, true);
  wsA.boards.push({ id: 'sub1', name: 'Sub1', nodes: [{ id: 'n1', title: 'A' }], edges: [], settings: { parentId: 'starter' } });
  wsA.boards[0].nodes = [{ id: 'n1', title: 'A', subBoardId: 'sub1' }, { id: 'n2', title: 'B' }];

  hA.checkpoint(true, false, true);
  wsA.boards.push({ id: 'sub2', name: 'Sub2', nodes: [{ id: 'n2', title: 'B' }], edges: [], settings: { parentId: 'starter' } });
  wsA.boards[0].nodes = [{ id: 'n1', title: 'A', subBoardId: 'sub1' }, { id: 'n2', title: 'B', subBoardId: 'sub2' }];

  const starterPast = historyA.get('starter').past;
  expect(starterPast.length).toBe(2);
  expect(starterPast.every((entry) => Array.isArray(entry.workspaceBoards))).toBe(true);
  expect(starterPast[0].workspaceBoards.length).toBe(1);
  expect(starterPast[1].workspaceBoards.length).toBe(2);

  // Vector B: editing OtherB truncates MainB's past AND future at the invalidated WS boundary
  const historyB = new Map();
  const wsB = {
    activeId: 'other',
    boards: [
      { id: 'main', name: 'MainB', nodes: [{ id: 'p', subBoardId: 'sub' }], edges: [], settings: { parentId: null } },
      { id: 'sub', name: 'Sub', nodes: [{ id: 'm1' }], edges: [], settings: { parentId: 'main' } },
      { id: 'other', name: 'OtherB', nodes: [], edges: [], settings: { parentId: null } },
    ],
    themes: [],
  };
  historyB.set('main', {
    past: [
      { name: 'MainB', nodes: [{ id: 'm0' }], edges: [], settings: { parentId: null } },
      { workspaceBoards: [{ id: 'main', nodes: [{ id: 'm1' }] }], workspaceActiveId: 'main', themes: [] },
      { name: 'MainB', nodes: [{ id: 'p', subBoardId: 'sub' }, { id: 'post' }], edges: [], settings: { parentId: null } },
    ],
    future: [
      { name: 'MainB', nodes: [{ id: 'post-redo' }], edges: [], settings: { parentId: null } },
      { workspaceBoards: [{ id: 'main', nodes: [] }], workspaceActiveId: 'main', themes: [] },
      { name: 'MainB', nodes: [{ id: 'same-side-redo' }], edges: [], settings: { parentId: null } },
    ],
  });
  const hB = new Function(
    'history', 'workspace', 'board', 'camera',
    `${snippet}\nreturn { checkpoint, invalidateCrossBoardUndo };`,
  )(historyB, wsB, () => wsB.boards.find((b) => b.id === wsB.activeId), { x: 0, y: 0, scale: 1 });

  hB.checkpoint(); // edits OtherB
  expect(historyB.get('main').past.map((e) => e.nodes[0].id)).toEqual(['p']); // pre-WS 'm0' AND WS both truncated!
  expect(historyB.get('main').future.map((e) => e.nodes[0].id)).toEqual(['same-side-redo']); // post-WS 'post-redo' AND WS truncated!

  // Also verify clearThemes=true truncates at WS boundary when no post-WS entries exist
  historyB.set('main', {
    past: [
      { name: 'MainB', nodes: [{ id: 'pre' }], edges: [], settings: { parentId: null } },
      { workspaceBoards: [], workspaceActiveId: 'main', themes: [] },
    ],
    future: [
      { name: 'MainB', nodes: [{ id: 'beyond' }], edges: [], settings: { parentId: null } },
      { workspaceBoards: [], workspaceActiveId: 'main', themes: [] },
    ],
  });
  hB.invalidateCrossBoardUndo('other', true);
  expect(historyB.get('main').past).toEqual([]);
  expect(historyB.get('main').future).toEqual([]);
});

test('Round-4 (R4-F2, R4-F3): Inspector rebuilds on control change/focus transfer and syncs clamped/empty number inputs', async () => {
  const inspSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/05-inspector.js', import.meta.url)), 'utf8');
  const nodes = [
    { id: 'n1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', status: 's1', title: 'N1', body: '', style: { size: 32 } },
    { id: 'n2', x: 240, y: 0, w: 180, h: 80, tone: 'idea', status: 's2', title: 'N2', body: '' },
  ];
  const currentBoard = {
    id: 'b1', name: 'InspectorTest', view: null, nodes, edges: [],
    settings: {
      ...CanvasData.newSettings(),
      statuses: [
        { id: 's1', name: '待办', color: '#ad7429', icon: '○' },
        { id: 's2', name: '完成', color: '#3d7c61', icon: '✓' },
      ],
    },
  };
  currentBoard.settings.appearance.gridSize = 64;
  let selectedIds = ['n1', 'n2'];
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), hidden: false, children: [], childNodes: [], dataset: {},
      style: {}, listeners: {}, attrs: {}, className: '', textContent: '', value: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { node.attrs[k] = v; },
      getAttribute(k) { return node.attrs[k] ?? null; },
      append(...items) {
        for (const it of items) {
          if (typeof it === 'object' && it) { it.parentNode = node; node.children.push(it); node.childNodes.push(it); }
        }
      },
      prepend(...items) {
        const objs = items.filter((it) => typeof it === 'object' && it);
        for (const it of objs) it.parentNode = node;
        node.children.unshift(...objs);
        node.childNodes.unshift(...objs);
      },
      replaceChildren(...items) { node.children.length = 0; node.childNodes.length = 0; node.append(...items); },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn); },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (sel === 'details[open]' && ch.tagName === 'DETAILS' && ch.open) out.push(ch);
            else if (sel === '[data-inspector-tab]' && ch.dataset?.inspectorTab) out.push(ch);
            else if (sel === 'details[data-inspector-section]' && ch.tagName === 'DETAILS' && ch.dataset?.inspectorSection) out.push(ch);
            else if (sel.split(',').map((s) => s.trim().toUpperCase()).includes(ch.tagName)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((ch) => ch.contains?.(target));
      },
      focus() { fakeDoc.activeElement = node; },
      blur() { if (fakeDoc.activeElement === node) fakeDoc.activeElement = null; },
    };
    return node;
  };
  const inspPanel = makeNode('aside');
  const inspBody = makeNode('div');
  const inspScope = makeNode('p');
  inspPanel.append(inspBody, inspScope);
  const inspSel = { '#inspector-panel': inspPanel, '#inspector-body': inspBody, '#inspector-scope': inspScope };
  const fakeDoc = {
    body: makeNode('body'),
    activeElement: null,
    createElement: makeNode,
    querySelector: (s) => inspSel[s] || null,
    querySelectorAll: () => [],
  };
  const winListeners = {};
  let applyCount = 0;
  const CanvasInspector = new Function('ctx', `with(ctx){\n${inspSrc}\nreturn CanvasInspector;\n}`)({
    document: fakeDoc,
    window: { addEventListener: (ev, fn) => { winListeners[ev] = fn; } },
    $: (s) => inspSel[s] || null,
    board: () => currentBoard,
    workspace: { themes: [] },
    hierarchy: CanvasLayout.tree(nodes, []),
    noteIds: () => selectedIds,
    chosenEdge: () => null,
    nodeBy: (id) => nodes.find((n) => n.id === id) || null,
    edgeBy: () => null,
    cardRect: (n) => n,
    cardDefaultsFor: () => ({}),
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved() {} },
    CanvasData, CanvasLayout,
    applyChange: (fn) => { applyCount++; fn(); CanvasInspector.refresh(); },
    scheduleMap() {}, toast() {},
    isDarkHex: (hex) => hex === '#101216', mixHex: (a) => a, nodeDepths: new Map(),
    inlineEdit: null, finishInline() {},
  });

  CanvasInspector.mount();

  // 1. R4-F2: mixed status <select> change rebuilds immediately and drops '__mixed__' while restoring focus
  CanvasInspector.open('state');
  const statusSelect = inspBody.querySelectorAll('select').find((s) => s.attrs['aria-label'] === '卡片状态');
  expect(statusSelect.children.some((o) => o.value === '__mixed__')).toBe(true);
  fakeDoc.activeElement = statusSelect;
  statusSelect.value = 's1';
  fakeDoc.activeElement = fakeDoc.body; // simulate DOM detachment dropping focus to body during replaceChildren
  statusSelect.focus();
  statusSelect.listeners.change[0]({ target: statusSelect });
  const rebuiltStatusSelect = inspBody.querySelectorAll('select').find((s) => s.attrs['aria-label'] === '卡片状态');
  expect(rebuiltStatusSelect).not.toBe(statusSelect);
  expect(rebuiltStatusSelect.children.some((o) => o.value === '__mixed__')).toBe(false);

  // 2. R4-F2: renaming status A when pointerdown clicks status B (non-inlineEdit) rebuilds <select> options cleanly
  const statusNameA = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '状态「待办」名称');
  const statusIconA = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '状态「待办」图标');
  winListeners.pointerdown({ button: 0, pointerId: 7, target: statusIconA });
  statusNameA.value = '进行中';
  statusNameA.listeners.change[0]({ target: statusNameA }); // deferred while pointerdown is active
  fakeDoc.activeElement = statusIconA;
  winListeners.pointerup({ pointerId: 7 });
  await new Promise((r) => setTimeout(r, 15));
  const afterRenameSelect = inspBody.querySelectorAll('select').find((s) => s.attrs['aria-label'] === '卡片状态');
  expect(afterRenameSelect.children.some((o) => o.textContent.includes('进行中'))).toBe(true);

  // 3. R4-F3: clamped/empty <input type="number"> syncs event.target.value even when model already equals clamped value
  CanvasInspector.open('board');
  const gridSizeInput = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '网格间距');
  const beforeApply = applyCount;
  gridSizeInput.value = '999';
  gridSizeInput.listeners.change[0]({ target: gridSizeInput });
  expect(gridSizeInput.value).toBe('64');
  expect(applyCount).toBe(beforeApply);
  gridSizeInput.value = '';
  gridSizeInput.listeners.change[0]({ target: gridSizeInput });
  expect(gridSizeInput.value).toBe('64');

  selectedIds = ['n1'];
  CanvasInspector.open('card');
  const fontSizeInput = inspBody.querySelectorAll('input').find((i) => i.attrs['aria-label'] === '文字字号');
  const beforeCardApply = applyCount;
  fontSizeInput.value = '999';
  fontSizeInput.listeners.change[0]({ target: fontSizeInput });
  expect(fontSizeInput.value).toBe('32');
  expect(applyCount).toBe(beforeCardApply);
  fontSizeInput.value = '';
  fontSizeInput.listeners.change[0]({ target: fontSizeInput });
  expect(fontSizeInput.value).toBe('32');
});

test('Round-4 (R4-F4, R4-F5, R4-F6, R4-F7, R4-F8): verbatim source URLs, folded sibling shift, whitespace MD link, cross-boundary checklist, and menu/IME guards', () => {
  // R4-F4: unified verbatim cleanSourceUrl (raw <=4096 bytes, no WHATWG mutation, safeExternalUrl still normalizes)
  expect(cleanSourceUrl('https://example.com')).toBe('https://example.com');
  expect(safeExternalUrl('https://example.com')).toBe('https://example.com/');
  const cjkUrl = 'https://example.com/' + '中'.repeat(1300); // 20 + 3900 = 3920 raw UTF-8 bytes (percent-encoded > 4096)
  expect(cleanSourceUrl(cjkUrl)).toBe(cjkUrl);
  expect(cleanSourceUrl('https://example.com/' + 'a'.repeat(4077))).toBe(''); // 4097 bytes

  // R4-F6: whitespace-only Markdown link label falls back to compact bare URL
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const linkStart = renderSrc.indexOf('function compactUrlLabel(');
  const linkEnd = renderSrc.indexOf('function renderPlainCardBody(');
  const fakeDoc = {
    createElement: (tag) => ({ tagName: tag.toUpperCase(), href: '', target: '', rel: '', title: '', textContent: '' }),
  };
  const { appendLinkedText } = new Function(
    'document',
    `${richSrc}\n${renderSrc.slice(linkStart, linkEnd)}\nreturn { appendLinkedText };`,
  )(fakeDoc);
  const out = [];
  appendLinkedText({ append: (...items) => out.push(...items) }, '[   ](https://x.com)');
  const linkEl = out.find((item) => typeof item === 'object');
  expect(linkEl).toBeDefined();
  expect(linkEl.href).toBe('https://x.com/');
  expect(linkEl.textContent).toBe('x.com ↗');

  // R4-F5: toggleFold (applyBranchPositions) and relayoutAround shift hidden descendants of moved folded siblings
  const layoutSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/04-layout.js', import.meta.url)), 'utf8');
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const shiftStart = layoutSrc.indexOf('function shiftFoldedDescendants(');
  const shiftEnd = layoutSrc.indexOf('function applyLayout(', shiftStart);
  const shiftSrc = layoutSrc.slice(shiftStart, shiftEnd);

  const fNodes = [
    { id: 'root', x: 0, y: 120, w: 180, h: 80, tone: 'topic', title: 'R', body: '', order: 0 },
    { id: 'b1', x: 260, y: 0, w: 180, h: 80, tone: 'idea', title: 'B1', body: '', order: 0 },
    { id: 'b1c1', x: 520, y: -60, w: 180, h: 80, tone: 'idea', title: 'B1C1', body: '', order: 0 },
    { id: 'b1c2', x: 520, y: 60, w: 180, h: 80, tone: 'idea', title: 'B1C2', body: '', order: 1 },
    { id: 'b2', x: 260, y: 240, w: 180, h: 80, tone: 'idea', title: 'B2', body: '', order: 1 },
    { id: 'b2c1', x: 520, y: 240, w: 180, h: 80, tone: 'idea', title: 'B2C1', body: '', order: 0 },
  ];
  const fEdges = [
    { id: 'e1', from: 'root', to: 'b1', kind: 'branch', label: '' },
    { id: 'e2', from: 'b1', to: 'b1c1', kind: 'branch', label: '' },
    { id: 'e3', from: 'b1', to: 'b1c2', kind: 'branch', label: '' },
    { id: 'e4', from: 'root', to: 'b2', kind: 'branch', label: '' },
    { id: 'e5', from: 'b2', to: 'b2c1', kind: 'branch', label: '' },
  ];
  const fBoard = {
    id: 'fb', name: 'FoldShift', view: null, nodes: fNodes, edges: fEdges,
    settings: { ...CanvasData.newSettings(), layout: { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' }, folded: [] },
  };
  let fHierarchy = CanvasLayout.tree(fNodes, fEdges);
  let fVis = { hidden: new Set(), dimmed: new Set() };
  const fCardIndex = new Map(fNodes.map((n) => [n.id, { element: { hidden: false, dataset: { card: n.id, foldSide: 'right' } } }]));
  const fNodeBy = (id) => fNodes.find((n) => n.id === id) || null;
  const fCtx = {
    document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] },
    $: () => null, controls: {}, board: () => fBoard,
    get hierarchy() { return fHierarchy; }, get visibility() { return fVis; },
    cardRect: (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id, pinned: !!n.pinned }),
    cardIndex: fCardIndex, nodeBy: fNodeBy, noteIds: () => [], setSelected() {},
    boundsOf: (list) => list.length ? {
      left: Math.min(...list.map((r) => r.x)), top: Math.min(...list.map((r) => r.y)),
      right: Math.max(...list.map((r) => r.x + r.w)), bottom: Math.max(...list.map((r) => r.y + r.h)),
      w: 100, h: 100,
    } : null,
    coordinate: (v) => Math.round(v * 100) / 100, camera: { x: 0, y: 0, scale: 1 },
    applyChange: (fn) => { fn(); fHierarchy = CanvasLayout.tree(fBoard.nodes, fBoard.edges); fVis = fViews.visibility(fHierarchy); },
    render() {}, CanvasLayout, CanvasData, CanvasInspector: { close() {} },
    icon: () => '', toast() {}, focusCanvas() {}, animateCamera() {}, fitNodes() {},
    capturePositions: () => new Map(), animatePositions() {}, layoutAnchor: () => 'root',
    titleOf: (n) => n.title, viewport: { classList: { remove() {}, contains: () => false, toggle() {} } }, scheduleMap() {},
  };
  const { shiftFoldedDescendants, CanvasViews: fViews } = new Function('ctx', `with(ctx){\n${shiftSrc}\n${viewsSrc}\nreturn { shiftFoldedDescendants, CanvasViews };\n}`)(fCtx);
  expect(typeof shiftFoldedDescendants).toBe('function');

  // Lay out initially, fold b2, then fold b1 -> b2 moves up AND hidden b2c1 shifts up by exact same dy
  const initPos = CanvasLayout.compute(fNodes, fEdges, fBoard.settings.layout).positions;
  for (const n of fNodes) Object.assign(n, initPos.get(n.id));
  const initialDy = fNodeBy('b2c1').y - fNodeBy('b2').y;
  fViews.toggleFold('b2');
  const b2YBeforeFoldB1 = fNodeBy('b2').y;
  fViews.toggleFold('b1');
  expect(fNodeBy('b2').y).not.toBe(b2YBeforeFoldB1);
  expect(fNodeBy('b2c1').y - fNodeBy('b2').y).toBe(initialDy);

  // R4-F7: resolveChecklistLi ignores endContainer/focusNode when non-collapsed selection starts outside li[data-done]
  const editSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/08-editing-and-search.js', import.meta.url)), 'utf8');
  const resStart = editSrc.indexOf('function resolveChecklistLi(');
  const resEnd = editSrc.indexOf('function repairSplitChecklist(', resStart);
  const { resolveChecklistLi } = new Function('Node', `${editSrc.slice(resStart, resEnd)}\nreturn { resolveChecklistLi };`)({ TEXT_NODE: 3, ELEMENT_NODE: 1 });

  const liDone = { nodeName: 'LI', matches: (s) => s === 'li[data-done]', closest: (s) => (s === 'li[data-done]' ? liDone : null) };
  const divBefore = { nodeName: 'DIV', closest: () => null };
  const beforeText = { nodeType: 3, parentElement: divBefore };
  const liText = { nodeType: 3, parentElement: liDone };
  const container = { contains: (n) => n === liDone || n === divBefore };

  // Cross-boundary forward & backward selections starting in divBefore and ending in liDone must return null
  expect(resolveChecklistLi(container, {
    rangeCount: 1, anchorNode: beforeText, focusNode: liText,
    getRangeAt: () => ({ collapsed: false, startContainer: beforeText, startOffset: 2, endContainer: liText, endOffset: 3 }),
  })).toBeNull();
  expect(resolveChecklistLi(container, {
    rangeCount: 1, anchorNode: liText, focusNode: beforeText,
    getRangeAt: () => ({ collapsed: false, startContainer: beforeText, startOffset: 2, endContainer: liText, endOffset: 3 }),
  })).toBeNull();
  // Selection starting inside liDone still resolves liDone
  expect(resolveChecklistLi(container, {
    rangeCount: 1, anchorNode: liText, focusNode: liText,
    getRangeAt: () => ({ collapsed: false, startContainer: liText, startOffset: 0, endContainer: liText, endOffset: 3 }),
  })).toBe(liDone);

  // R4-F8: input/startup guards for context-menu Tab + focusin and note-dialog IME cancel
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  expect(inputSrc).toContain("if (!contextMenu.hidden) return;\n  const id = event.target.dataset.card;");
  expect(inputSrc).toContain("if (key === 'tab') {\n      event.preventDefault();\n      return;\n    }");
  expect(inputSrc).toContain('guardDialogIme(noteDialog, () => Boolean(modalNote?.imageJob));');
  expect(inputSrc).toContain('guardDialogIme(textDialog);');
});

test('Round-5 (R5-F1..F4): Inspector unique focusKeys, button Tab focus restore, popup/color live preservation, and dark-mode line defaults', async () => {
  const inspSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/05-inspector.js', import.meta.url)), 'utf8');
  const nodes = [
    { id: 'n1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', status: 's1', title: 'N1', body: '', style: { size: 32 } },
    { id: 'n2', x: 240, y: 0, w: 180, h: 80, tone: 'idea', status: 's2', title: 'N2', body: '' },
  ];
  const currentBoard = {
    id: 'b1', name: 'R5Inspector', view: null, nodes, edges: [],
    settings: {
      ...CanvasData.newSettings(),
      statuses: [
        { id: 's1', name: '待办', color: '#ad7429', icon: '○' },
        { id: 's2', name: '完成', color: '#3d7c61', icon: '✓' },
      ],
    },
  };
  currentBoard.settings.appearance.gridSize = 64;
  let selectedIds = ['n1'];
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), hidden: false, children: [], childNodes: [], dataset: {},
      style: {}, listeners: {}, attrs: {}, className: '', textContent: '', value: '',
      isConnected: false,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { node.attrs[k] = v; },
      getAttribute(k) { return node.attrs[k] ?? null; },
      append(...items) {
        for (const it of items) {
          if (typeof it === 'object' && it) {
            it.parentNode = node;
            if (node.isConnected) markConnected(it, true);
            node.children.push(it);
            node.childNodes.push(it);
          }
        }
      },
      prepend(...items) {
        const objs = items.filter((it) => typeof it === 'object' && it);
        for (const it of objs) {
          it.parentNode = node;
          if (node.isConnected) markConnected(it, true);
        }
        node.children.unshift(...objs);
        node.childNodes.unshift(...objs);
      },
      replaceChildren(...items) {
        for (const ch of node.children) markConnected(ch, false);
        node.children.length = 0;
        node.childNodes.length = 0;
        node.append(...items);
      },
      remove() {
        markConnected(node, false);
        if (node.parentNode) {
          node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
          node.parentNode.childNodes = node.parentNode.childNodes.filter((c) => c !== node);
        }
      },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn); },
      querySelectorAll(sel) {
        const out = [];
        const tags = sel.split(',').map((s) => s.trim().toUpperCase());
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (sel === 'details[open]' && ch.tagName === 'DETAILS' && ch.open) out.push(ch);
            else if (sel === '[data-inspector-tab]' && ch.dataset?.inspectorTab) out.push(ch);
            else if (sel === 'details[data-inspector-section]' && ch.tagName === 'DETAILS' && ch.dataset?.inspectorSection) out.push(ch);
            else if (tags.includes(ch.tagName)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      querySelector(sel) {
        const matchClass = sel.startsWith('.') ? sel.slice(1) : '';
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (matchClass && (ch.className || '').split(/\s+/).includes(matchClass)) return ch;
            const nested = walk(ch);
            if (nested) return nested;
          }
          return null;
        };
        return walk(node);
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((ch) => ch.contains?.(target));
      },
      focus() { fakeDoc.activeElement = node; },
      blur() { if (fakeDoc.activeElement === node) fakeDoc.activeElement = fakeDoc.body; },
    };
    return node;
  };
  const markConnected = (node, state) => {
    node.isConnected = state;
    for (const ch of node.children || []) markConnected(ch, state);
  };
  const inspPanel = makeNode('aside');
  inspPanel.isConnected = true;
  const inspBody = makeNode('div');
  const inspScope = makeNode('p');
  inspPanel.append(inspBody, inspScope);
  const inspSel = { '#inspector-panel': inspPanel, '#inspector-body': inspBody, '#inspector-scope': inspScope };
  const fakeDoc = {
    body: makeNode('body'),
    activeElement: null,
    createElement: makeNode,
    querySelector: (s) => inspSel[s] || null,
    querySelectorAll: () => [],
  };
  const winListeners = {};
  let renderCount = 0;
  const CanvasInspector = new Function('ctx', `with(ctx){\n${inspSrc}\nreturn CanvasInspector;\n}`)({
    document: fakeDoc,
    window: { addEventListener: (ev, fn) => { winListeners[ev] = fn; } },
    $: (s) => inspSel[s] || null,
    board: () => currentBoard,
    workspace: { themes: [] },
    hierarchy: CanvasLayout.tree(nodes, []),
    noteIds: () => selectedIds,
    chosenEdge: () => null,
    nodeBy: (id) => nodes.find((n) => n.id === id) || null,
    edgeBy: () => null,
    cardRect: (n) => n,
    cardDefaultsFor: () => ({}),
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved() {} },
    CanvasData, CanvasLayout,
    applyChange: (fn) => { fn(); renderCount++; CanvasInspector.refresh(); },
    scheduleMap() {}, toast() {},
    isDarkHex: (hex) => (hex || '').toLowerCase() === '#101216',
    mixHex: (a) => a,
    nodeDepths: new Map(),
    inlineEdit: null, finishInline() {},
  });
  CanvasInspector.mount();

  // 1. R5-F1 + R5-F4: unique focusKeys across board:branch vs board:link + dark-mode defaults (#475569 / #64748b)
  currentBoard.settings.appearance.background = '#101216';
  CanvasInspector.open('board');
  const allControls = inspBody.querySelectorAll('input, select, button');
  const focusKeys = allControls.map((el) => el.dataset?.focusKey).filter(Boolean);
  expect(focusKeys.length).toBe(allControls.length);
  expect(new Set(focusKeys).size).toBe(focusKeys.length);

  const branchWidth = allControls.find((el) => el.dataset.focusKey === 'board:branch:width');
  const linkWidth = allControls.find((el) => el.dataset.focusKey === 'board:link:width');
  const branchColor = allControls.find((el) => el.dataset.focusKey === 'board:branch:color');
  const linkColor = allControls.find((el) => el.dataset.focusKey === 'board:link:color');
  expect(branchColor.value).toBe('#475569');
  expect(linkColor.value).toBe('#64748b');
  expect(branchWidth).not.toBe(linkWidth);

  linkWidth.focus();
  linkWidth.value = '3';
  fakeDoc.activeElement = fakeDoc.body; // simulate replaceChildren dropping focus
  linkWidth.focus();
  linkWidth.listeners.change[0]({ target: linkWidth });
  expect(fakeDoc.activeElement?.dataset?.focusKey).toBe('board:link:width');

  // 2. R5-F2: Tab out of dirty input onto adjacent <button> restores focus to that <button>
  CanvasInspector.open('state');
  const statusName = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:s1:name');
  const statusDown = inspBody.querySelectorAll('button').find((el) => el.dataset.focusKey === 'status:s1:down');
  expect(statusDown).toBeDefined();
  statusDown.focus(); // Tab landed on adjacent button before change fired
  statusName.value = '进行中';
  statusName.listeners.change[0]({ target: statusName });
  expect(fakeDoc.activeElement?.dataset?.focusKey).toBe('status:s1:down');

  // 3. R5-F3(a): dirty input + pointer click onto <select> keeps <select> connected, patches options, and flushes on focusout
  const statusName2 = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:s1:name');
  const statusSelect = inspBody.querySelectorAll('select').find((el) => el.dataset.focusKey === 'state:status');
  winListeners.pointerdown({ button: 0, pointerId: 11, target: statusSelect });
  statusName2.value = '已阻塞';
  statusName2.listeners.change[0]({ target: statusName2 });
  statusSelect.focus();
  winListeners.pointerup({ pointerId: 11 });
  await new Promise((r) => setTimeout(r, 15));
  expect(statusSelect.isConnected).toBe(true);
  expect(statusSelect.children.some((o) => o.textContent.includes('已阻塞'))).toBe(true);
  statusSelect.blur();
  inspPanel.listeners.focusout[0]();
  await new Promise((r) => setTimeout(r, 15));
  expect(statusSelect.isConnected).toBe(false);

  // 4. R5-F3(b): <input type="color"> applies 'input' and 'change' live while staying connected, updating swatch + reset btn + dark theme aria-pressed
  CanvasInspector.open('card');
  const fillPicker = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'card:fill');
  expect(fillPicker).toBeDefined();
  expect(inspBody.querySelectorAll('button').find((el) => el.dataset.focusKey === 'card:fill:reset')).toBeUndefined();
  fillPicker.focus();
  fillPicker.value = '#ff0000';
  const beforeRender = renderCount;
  fillPicker.listeners.input[0]({ target: fillPicker });
  expect(renderCount).toBe(beforeRender + 1);
  expect(fillPicker.isConnected).toBe(true);
  expect(nodes[0].style.fill).toBe('#ff0000');
  expect(inspBody.querySelectorAll('button').find((el) => el.dataset.focusKey === 'card:fill:reset')).toBeDefined();
  const fillField = fillPicker.parentNode.parentNode.parentNode;
  expect(fillField.querySelector('.inspector-swatch-value').textContent).toBe('#FF0000');
  fillPicker.blur();
  inspPanel.listeners.focusout[0]();
  await new Promise((r) => setTimeout(r, 15));
  expect(fillPicker.isConnected).toBe(false);

  // Also test board background color picker switching to #101216 updates dark theme card aria-pressed in-place
  currentBoard.settings.appearance = {
    background: '#f8f9fb', grid: 'none', gridColor: '#334155', gridSize: 24, accent: '#10b981',
    card: {}, branch: { color: '#475569' }, link: { color: '#64748b' },
  };
  CanvasInspector.open('board');
  const bgPicker = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'board:background');
  const darkThemeBtn = inspBody.querySelectorAll('button').find((el) => el.dataset.focusKey === 'board:theme:linear-dark');
  expect(darkThemeBtn.attrs['aria-pressed']).toBe('false');
  bgPicker.focus();
  bgPicker.value = '#101216';
  bgPicker.listeners.input[0]({ target: bgPicker });
  expect(bgPicker.isConnected).toBe(true);
  expect(darkThemeBtn.attrs['aria-pressed']).toBe('true');
});

test('Round-5 (R5-F5, R5-F6): checklist normalization cases and search-panel flex containment CSS', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const chromeCss = fs.readFileSync(fileURLToPath(new URL('../src/styles/02-chrome.css', import.meta.url)), 'utf8');

  expect(chromeCss).toContain('.search-panel:not([hidden])');
  expect(chromeCss).toContain('max-height: calc(100dvh - var(--chrome-top) - 62px)');
  expect(chromeCss).toContain('min-height: 0');
  expect(chromeCss).toContain('.search-box {\n  flex: none;');
  expect(chromeCss).toContain('.search-footer {\n  flex: none;');

  // Lightweight DOM node implementation for normalizeChecklistBlocks
  const createNodeTreeDoc = () => {
    const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
    const mk = (nodeType, tagName = '') => {
      const n = {
        nodeType,
        tagName: tagName.toUpperCase(),
        childNodes: [],
        attrs: {},
        parentNode: null,
        get firstChild() { return n.childNodes[0] || null; },
        get firstElementChild() { return n.childNodes.find((c) => c.nodeType === 1) || null; },
        get lastElementChild() { return [...n.childNodes].reverse().find((c) => c.nodeType === 1) || null; },
        get children() { return n.childNodes.filter((c) => c.nodeType === 1); },
        get previousSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
        },
        get nextSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
        },
        get textContent() {
          return n.nodeType === 3 ? n._text : n.childNodes.map((c) => c.textContent).join('');
        },
        set textContent(v) {
          if (n.nodeType === 3) { n._text = String(v); return; }
          n.childNodes = [];
          if (v !== '') n.append(String(v));
        },
        get innerHTML() {
          return n.childNodes.map((c) => c.nodeType === 3 ? c._text : c.outerHTML).join('');
        },
        get outerHTML() {
          const tag = n.tagName.toLowerCase();
          const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
          if (tag === 'br' || tag === 'img') return `<${tag}${attrs}>`;
          return `<${tag}${attrs}>${n.innerHTML}</${tag}>`;
        },
        setAttribute(k, v) { n.attrs[k] = String(v); },
        getAttribute(k) { return n.attrs[k] ?? null; },
        hasAttribute(k) { return k in n.attrs; },
        normalize() {
          const out = [];
          for (const ch of n.childNodes) {
            if (ch.nodeType === 3 && out.length && out.at(-1).nodeType === 3) {
              out.at(-1)._text += ch._text;
            } else {
              out.push(ch);
              if (ch.nodeType === 1) ch.normalize();
            }
          }
          n.childNodes = out;
        },
        cloneNode(deep = false) {
          const copy = mk(n.nodeType, n.tagName);
          if (n.nodeType === 3) { copy._text = n._text; return copy; }
          copy.attrs = { ...n.attrs };
          if (deep) copy.append(...n.childNodes.map((c) => c.cloneNode(true)));
          return copy;
        },
        append(...items) {
          for (const item of items) {
            const node = typeof item === 'string' ? doc.createTextNode(item) : item;
            if (node.nodeType === 11) {
              n.append(...[...node.childNodes]);
              continue;
            }
            node.remove();
            node.parentNode = n;
            n.childNodes.push(node);
          }
        },
        before(...items) {
          if (!n.parentNode) return;
          const parent = n.parentNode;
          const expanded = [];
          for (const item of items) {
            const node = typeof item === 'string' ? doc.createTextNode(item) : item;
            if (node.nodeType === 11) expanded.push(...node.childNodes);
            else expanded.push(node);
          }
          for (const node of expanded) {
            node.remove();
            node.parentNode = parent;
          }
          const idx = parent.childNodes.indexOf(n);
          parent.childNodes.splice(idx, 0, ...expanded);
        },
        replaceWith(...items) {
          n.before(...items);
          n.remove();
        },
        remove() {
          if (!n.parentNode) return;
          const idx = n.parentNode.childNodes.indexOf(n);
          if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
          n.parentNode = null;
        },
        querySelectorAll(sel) {
          const sels = sel.split(',').map((s) => s.trim());
          const out = [];
          const walk = (cur) => {
            for (const ch of cur.childNodes) {
              if (ch.nodeType !== 1) continue;
              const matches = sels.some((s) => {
                if (s === '*') return true;
                if (s === 'li[data-done]') return ch.tagName === 'LI' && ch.hasAttribute('data-done');
                return ch.tagName === s.toUpperCase();
              });
              if (matches) out.push(ch);
              walk(ch);
            }
          };
          walk(n);
          return out;
        },
        querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
      };
      if (nodeType === 3) n._text = '';
      return n;
    };
    const doc = {
      createElement: (tag) => mk(1, tag),
      createTextNode: (t) => Object.assign(mk(3), { _text: String(t) }),
      createDocumentFragment: () => mk(11, '#fragment'),
    };
    return { doc, NodeConsts };
  };

  const { doc, NodeConsts } = createNodeTreeDoc();
  const { normalizeChecklistBlocks, checklistLineRe } = new Function(
    'document', 'Node',
    `${richSrc}\nreturn { normalizeChecklistBlocks, checklistLineRe };`,
  )(doc, NodeConsts);
  const el = (tag, ...kids) => {
    const n = doc.createElement(tag);
    n.append(...kids);
    return n;
  };
  const br = () => el('br');
  const img = () => {
    const n = doc.createElement('img');
    n.setAttribute('src', 'data:image/png;base64,AA==');
    return n;
  };

  // 1. Middle blank line in - [ ] <b>a<br><br>- [x] b</b> emits <div><br></div>
  const r1 = el('div', '- [ ] ', el('strong', 'a', br(), br(), '- [x] b'));
  normalizeChecklistBlocks(r1);
  expect(r1.querySelectorAll('li[data-done]').length).toBe(2);
  expect(r1.innerHTML).toContain('<div><br></div>');

  // 2. Trailing <br> in - [ ] <b>a<br></b> skips empty <div></div>
  const r2 = el('div', '- [ ] ', el('strong', 'a', br()));
  normalizeChecklistBlocks(r2);
  expect(r2.querySelectorAll('li[data-done]').length).toBe(1);
  expect(r2.innerHTML).not.toContain('<div></div>');

  // 3. <div>- [ ] 任务A<img></div> and top-level - [ ] 任务A<img> both keep 任务A in <li> and <img> outside <li>
  const r3Div = el('div', el('div', '- [ ] 任务A', img()));
  normalizeChecklistBlocks(r3Div);
  const r3Top = el('div', '- [ ] 任务A', img());
  normalizeChecklistBlocks(r3Top);
  expect(r3Div.querySelectorAll('li[data-done]').map((li) => li.textContent)).toEqual(['任务A']);
  expect(r3Top.querySelectorAll('li[data-done]').map((li) => li.textContent)).toEqual(['任务A']);
  expect(r3Div.querySelector('li[data-done]').querySelector('img')).toBeNull();
  expect(r3Top.querySelector('li[data-done]').querySelector('img')).toBeNull();
  expect(r3Div.querySelectorAll('img').length).toBe(1);
  expect(r3Top.querySelectorAll('img').length).toBe(1);

  // 4. Image-only - [ ] <img> stays unconverted in both <div> and top-level
  const r4Div = el('div', el('div', '- [ ] ', img()));
  normalizeChecklistBlocks(r4Div);
  const r4Top = el('div', '- [ ] ', img());
  normalizeChecklistBlocks(r4Top);
  expect(r4Div.querySelectorAll('li[data-done]').length).toBe(0);
  expect(r4Top.querySelectorAll('li[data-done]').length).toBe(0);

  // 5. Top-level inline-wrapped <b>- [ ] a<br>- [x] b</b> produces 2 <li> items and preserves formatting
  const r5 = el('div', el('strong', '- [ ] a', br(), '- [x] b'));
  normalizeChecklistBlocks(r5);
  const items5 = r5.querySelectorAll('li[data-done]');
  expect(items5.length).toBe(2);
  expect(items5.map((li) => [li.getAttribute('data-done'), li.innerHTML])).toEqual([
    ['false', '<strong>a</strong>'],
    ['true', '<strong>b</strong>'],
  ]);
  expect(checklistLineRe.test('- [ ] a')).toBe(true);
});

test('Round-6 (R6-F1, R6-F2): trailing <br>/tailDiv checklist continuation and recursive nested-inline <img> split', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  const makeEl = (doc) => (nodeType, tagName = '') => {
    const n = {
      nodeType,
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
      attrs: {},
      style: {},
      parentNode: null,
      get firstChild() { return n.childNodes[0] || null; },
      get lastElementChild() { return [...n.childNodes].reverse().find((c) => c.nodeType === 1) || null; },
      get children() { return n.childNodes.filter((c) => c.nodeType === 1); },
      get previousSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
      },
      get nextSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
      },
      get textContent() { return n.nodeType === 3 ? n._text : n.childNodes.map((c) => c.textContent).join(''); },
      set textContent(v) {
        if (n.nodeType === 3) { n._text = String(v); return; }
        n.childNodes = [];
        if (v !== '') n.append(String(v));
      },
      get innerHTML() { return n.childNodes.map((c) => c.nodeType === 3 ? c._text : c.outerHTML).join(''); },
      get outerHTML() {
        const tag = n.tagName.toLowerCase();
        const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
        if (tag === 'br' || tag === 'img') return `<${tag}${attrs}>`;
        return `<${tag}${attrs}>${n.innerHTML}</${tag}>`;
      },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k] ?? null; },
      hasAttribute(k) { return k in n.attrs; },
      normalize() {
        const out = [];
        for (const ch of n.childNodes) {
          if (ch.nodeType === 3 && out.length && out.at(-1).nodeType === 3) out.at(-1)._text += ch._text;
          else { out.push(ch); if (ch.nodeType === 1) ch.normalize(); }
        }
        n.childNodes = out;
      },
      cloneNode(deep = false) {
        const copy = makeEl(doc)(n.nodeType, n.tagName);
        if (n.nodeType === 3) { copy._text = n._text; return copy; }
        copy.attrs = { ...n.attrs };
        if (deep) copy.append(...n.childNodes.map((c) => c.cloneNode(true)));
        return copy;
      },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) { n.append(...[...node.childNodes]); continue; }
          node.remove();
          node.parentNode = n;
          n.childNodes.push(node);
        }
      },
      before(...items) {
        if (!n.parentNode) return;
        const parent = n.parentNode;
        const expanded = items.flatMap((it) => {
          const node = typeof it === 'string' ? doc.createTextNode(it) : it;
          return node.nodeType === 11 ? [...node.childNodes] : [node];
        });
        for (const node of expanded) { node.remove(); node.parentNode = parent; }
        parent.childNodes.splice(parent.childNodes.indexOf(n), 0, ...expanded);
      },
      replaceWith(...items) { n.before(...items); n.remove(); },
      remove() {
        if (!n.parentNode) return;
        const idx = n.parentNode.childNodes.indexOf(n);
        if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
        n.parentNode = null;
      },
      querySelectorAll(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.childNodes) {
            if (ch.nodeType !== 1) continue;
            if (sels.some((s) => s === '*' ? true : s === 'li[data-done]' ? (ch.tagName === 'LI' && ch.hasAttribute('data-done')) : ch.tagName === s.toUpperCase())) {
              out.push(ch);
            }
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    };
    if (nodeType === 3) n._text = '';
    return n;
  };
  const doc = {};
  const mk = makeEl(doc);
  doc.createElement = (tag) => mk(1, tag);
  doc.createTextNode = (t) => Object.assign(mk(3), { _text: String(t) });
  doc.createDocumentFragment = () => mk(11, '#fragment');

  const { normalizeChecklistBlocks, checklistStats } = new Function(
    'document', 'Node',
    `${richSrc}\nreturn { normalizeChecklistBlocks, checklistStats };`,
  )(doc, NodeConsts);
  const el = (tag, ...kids) => { const n = doc.createElement(tag); n.append(...kids); return n; };
  const br = () => el('br');
  const img = () => { const n = doc.createElement('img'); n.setAttribute('src', 'data:image/png;base64,AA=='); return n; };

  const collectText = (root) => {
    const block = new Set(['DIV', 'P', 'H3', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
    const parts = [];
    const sep = () => { if (parts.length && !parts.at(-1).endsWith('\n')) parts.push('\n'); };
    const walk = (cur) => {
      for (const ch of cur.childNodes) {
        if (ch.nodeType === 3) parts.push(ch.textContent);
        else if (ch.tagName === 'BR') parts.push('\n');
        else {
          if (block.has(ch.tagName)) sep();
          if (ch.tagName === 'LI' && ch.hasAttribute('data-done')) parts.push(ch.getAttribute('data-done') === 'true' ? '- [x] ' : '- [ ] ');
          walk(ch);
          if (block.has(ch.tagName)) sep();
        }
      }
    };
    walk(root);
    return parts.join('').trim();
  };

  // R6-F1(b): <b>- [ ] a<br></b>- [x] b and <b>- [ ] a<br></b><b>- [x] b</b> merge into one <ul> with 2 items
  const c1 = el('div', el('strong', '- [ ] a', br()), '- [x] b');
  normalizeChecklistBlocks(c1);
  expect(c1.querySelectorAll('ul').length).toBe(1);
  expect(c1.querySelectorAll('li[data-done]').map((li) => [li.getAttribute('data-done'), li.innerHTML])).toEqual([
    ['false', '<strong>a</strong>'],
    ['true', 'b'],
  ]);
  expect(checklistStats({ body: collectText(c1) })).toEqual({ total: 2, done: 1 });

  const c2 = el('div', el('strong', '- [ ] a', br()), el('strong', '- [x] b'));
  normalizeChecklistBlocks(c2);
  expect(c2.querySelectorAll('ul').length).toBe(1);
  expect(c2.querySelectorAll('li[data-done]').length).toBe(2);
  expect(checklistStats({ body: collectText(c2) })).toEqual({ total: 2, done: 1 });

  // R6-F1(a): no spurious blank line or stray <br> after collected tailDiv / tailSeg
  const c3 = el('div', el('strong', '- [ ] a', br()), 'plain', br(), '- [x] b');
  normalizeChecklistBlocks(c3);
  expect(collectText(c3)).toBe('- [ ] a\nplain\n- [x] b');
  expect(c3.querySelectorAll('br').length).toBe(0);

  const c4 = el('div', '- [ ] a', el('strong', ' tail', br(), 'middle'), ' plain', br(), '- [x] b');
  normalizeChecklistBlocks(c4);
  expect(collectText(c4)).toBe('- [ ] a tail\nmiddle plain\n- [x] b');
  expect(c4.querySelectorAll('br').length).toBe(0);

  // Intentional double <br> stays a single blank line
  const c5 = el('div', el('strong', '- [ ] a', br()), br(), '- [x] b');
  normalizeChecklistBlocks(c5);
  expect(collectText(c5)).toBe('- [ ] a\n\n- [x] b');

  // R6-F2: nested inline formatting around <img>
  const imgCases = [
    el('div', el('div', el('strong', '- [ ] a', img()))),
    el('div', el('b', el('i', '- [ ] a', img()))),
    el('div', el('div', '- [ ] ', el('strong', 'a', img()))),
  ];
  for (const tree of imgCases) {
    normalizeChecklistBlocks(tree);
    expect(tree.querySelectorAll('ul').length).toBe(1);
    expect(tree.querySelectorAll('li[data-done]').map((li) => [li.getAttribute('data-done'), li.textContent])).toEqual([['false', 'a']]);
    expect(tree.querySelector('li[data-done]').querySelector('img')).toBeNull();
    expect(tree.querySelectorAll('img').length).toBe(1);
    expect(tree.innerHTML).toMatch(/<\/ul><img\b/);
  }

  // Image-only nested inline stays unconverted
  const imgOnly = el('div', el('div', el('strong', '- [ ] ', img())));
  normalizeChecklistBlocks(imgOnly);
  expect(imgOnly.querySelectorAll('li[data-done]').length).toBe(0);
});

test('Round-6 (R6-F3..F8): Inspector Tab/draft/select/mixed-swatch fixes, grapheme fileSafe, and search scrollTop reset', async () => {
  const inspSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/05-inspector.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const editSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/08-editing-and-search.js', import.meta.url)), 'utf8');

  const nodes = [
    { id: 'n1', x: 0, y: 0, w: 180, h: 80, tone: 'idea', status: 'pending', title: 'N1', body: '', style: { fill: '#ffffff' } },
    { id: 'n2', x: 240, y: 0, w: 180, h: 80, tone: 'idea', status: 'watching', title: 'N2', body: '', style: { fill: '#181c24' } },
  ];
  const currentBoard = {
    id: 'b1', name: 'R6Inspector', view: null, nodes, edges: [],
    settings: {
      ...CanvasData.newSettings(),
      statuses: [
        { id: 'pending', name: '待办', color: '#ad7429', icon: '○' },
        { id: 'watching', name: '观察', color: '#486c9c', icon: '◎' },
        { id: 'done', name: '完成', color: '#3d7c61', icon: '✓' },
      ],
    },
  };
  let selectedIds = ['n1'];
  let fakeInlineEdit = null;
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), hidden: false, children: [], childNodes: [], dataset: {},
      style: {}, listeners: {}, attrs: {}, className: '', textContent: '', value: '',
      isConnected: false, disabled: false,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { node.attrs[k] = v; },
      getAttribute(k) { return node.attrs[k] ?? null; },
      append(...items) {
        for (const it of items) {
          if (typeof it === 'object' && it) {
            it.parentNode = node;
            if (node.isConnected) markConnected(it, true);
            node.children.push(it);
            node.childNodes.push(it);
          }
        }
      },
      prepend(...items) {
        const objs = items.filter((it) => typeof it === 'object' && it);
        for (const it of objs) {
          it.parentNode = node;
          if (node.isConnected) markConnected(it, true);
        }
        node.children.unshift(...objs);
        node.childNodes.unshift(...objs);
      },
      replaceChildren(...items) {
        for (const ch of node.children) markConnected(ch, false);
        node.children.length = 0;
        node.childNodes.length = 0;
        node.append(...items);
      },
      remove() {
        markConnected(node, false);
        if (node.parentNode) {
          node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
          node.parentNode.childNodes = node.parentNode.childNodes.filter((c) => c !== node);
        }
      },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn); },
      querySelectorAll(sel) {
        const out = [];
        const tags = sel.split(',').map((s) => s.trim().toUpperCase());
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (sel === 'details[open]' && ch.tagName === 'DETAILS' && ch.open) out.push(ch);
            else if (sel === '[data-inspector-tab]' && ch.dataset?.inspectorTab) out.push(ch);
            else if (sel === 'details[data-inspector-section]' && ch.tagName === 'DETAILS' && ch.dataset?.inspectorSection) out.push(ch);
            else if (tags.includes(ch.tagName)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      contains(target) { return target === node || node.children.some((ch) => ch.contains?.(target)); },
      closest() { return null; },
      focus() { fakeDoc.activeElement = node; },
      blur() { if (fakeDoc.activeElement === node) fakeDoc.activeElement = fakeDoc.body; },
    };
    return node;
  };
  const markConnected = (node, state) => {
    node.isConnected = state;
    for (const ch of node.children || []) markConnected(ch, state);
  };
  const inspPanel = makeNode('aside');
  inspPanel.isConnected = true;
  const inspBody = makeNode('div');
  const inspScope = makeNode('p');
  inspPanel.append(inspBody, inspScope);
  const inspSel = { '#inspector-panel': inspPanel, '#inspector-body': inspBody, '#inspector-scope': inspScope };
  const fakeDoc = {
    body: makeNode('body'),
    activeElement: null,
    createElement: makeNode,
    querySelector: (s) => inspSel[s] || null,
    querySelectorAll: () => [],
  };
  const winListeners = {};
  const CanvasInspector = new Function('ctx', `with(ctx){\n${inspSrc}\nreturn CanvasInspector;\n}`)({
    document: fakeDoc,
    window: { addEventListener: (ev, fn) => { winListeners[ev] = fn; } },
    $: (s) => inspSel[s] || null,
    board: () => currentBoard,
    workspace: { themes: [] },
    hierarchy: CanvasLayout.tree(nodes, []),
    noteIds: () => selectedIds,
    chosenEdge: () => null,
    nodeBy: (id) => nodes.find((n) => n.id === id) || null,
    edgeBy: () => null,
    cardRect: (n) => n,
    cardDefaultsFor: () => ({}),
    coordinate: (v) => v,
    shiftFoldedDescendants() {},
    CanvasViews: { resetFrameBoxesForMoved() {} },
    CanvasData, CanvasLayout,
    applyChange: (fn) => { fn(); CanvasInspector.refresh(); },
    scheduleMap() {}, toast() {},
    isDarkHex: () => false, mixHex: (a) => a,
    nodeDepths: new Map(),
    get inlineEdit() { return fakeInlineEdit; },
    finishInline() { fakeInlineEdit = null; CanvasInspector.refresh(); },
  });
  CanvasInspector.mount();

  // R6-F3: real browser blur timing (activeElement === body when change fires after Tab keydown)
  CanvasInspector.open('state');
  const pendingName = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:pending:name');
  pendingName.focus();
  inspPanel.listeners.keydown[0]({ key: 'Tab', shiftKey: false, isComposing: false, keyCode: 0, target: pendingName, stopPropagation() {} });
  pendingName.blur();
  expect(fakeDoc.activeElement).toBe(fakeDoc.body);
  pendingName.value = '待处理2';
  pendingName.listeners.change[0]({ target: pendingName });
  expect(fakeDoc.activeElement?.dataset?.focusKey).toBe('status:pending:down');

  const watchingName = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:watching:name');
  watchingName.focus();
  inspPanel.listeners.keydown[0]({ key: 'Tab', shiftKey: false, isComposing: false, keyCode: 0, target: watchingName, stopPropagation() {} });
  watchingName.blur();
  watchingName.value = '观察中2';
  watchingName.listeners.change[0]({ target: watchingName });
  expect(fakeDoc.activeElement?.dataset?.focusKey).toBe('status:watching:up');

  CanvasInspector.open('card');
  const sizeInput = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'card:size');
  sizeInput.focus();
  inspPanel.listeners.keydown[0]({ key: 'Tab', shiftKey: false, isComposing: false, keyCode: 0, target: sizeInput, stopPropagation() {} });
  sizeInput.blur();
  sizeInput.value = '20';
  sizeInput.listeners.change[0]({ target: sizeInput });
  expect(fakeDoc.activeElement?.dataset?.focusKey).toBe('card:size:reset');

  // R6-F4: inline-edit -> pointerdown status:new -> type '待上线' -> Tab onto status:add button keeps draft & focus
  CanvasInspector.open('state');
  fakeInlineEdit = { node: nodes[0] };
  const statusNew = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:new');
  const statusAdd = inspBody.querySelectorAll('button').find((el) => el.dataset.focusKey === 'status:add');
  winListeners.pointerdown({ button: 0, pointerId: 21, target: statusNew });
  inspPanel.listeners.pointerdown[0]({ target: statusNew });
  statusNew.focus();
  winListeners.pointerup({ pointerId: 21 });
  await new Promise((r) => setTimeout(r, 15));
  statusNew.value = '待上线';
  statusAdd.focus();
  inspPanel.listeners.focusout[0]();
  await new Promise((r) => setTimeout(r, 15));
  expect(statusNew.isConnected).toBe(true);
  expect(statusNew.value).toBe('待上线');
  expect(fakeDoc.activeElement).toBe(statusAdd);
  statusAdd.listeners.click[0]();
  expect(currentBoard.settings.statuses.some((s) => s.name === '待上线')).toBe(true);
  expect(inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:new').value).toBe('');

  // R6-F5: dirty status name -> pointerdown onto <select> updates <option> synchronously before pointerup
  const pName2 = inspBody.querySelectorAll('input').find((el) => el.dataset.focusKey === 'status:pending:name');
  const statusSel = inspBody.querySelectorAll('select').find((el) => el.dataset.focusKey === 'state:status');
  winListeners.pointerdown({ button: 0, pointerId: 22, target: statusSel });
  pName2.value = '已阻塞';
  pName2.listeners.change[0]({ target: pName2 });
  expect(statusSel.isConnected).toBe(true);
  expect(statusSel.children.some((o) => o.textContent.includes('已阻塞'))).toBe(true);
  winListeners.pointerup({ pointerId: 22 });
  await new Promise((r) => setTimeout(r, 15));

  // R6-F6: mixed multi-select swatches never highlight first card's swatch
  selectedIds = ['n1', 'n2'];
  CanvasInspector.open('card');
  const fillSwatches = inspBody.querySelectorAll('button').filter((el) => el.dataset?.focusKey?.startsWith('card:fill:swatch:'));
  expect(fillSwatches.length).toBeGreaterThan(0);
  expect(fillSwatches.every((b) => b.attrs['aria-pressed'] === 'false')).toBe(true);

  // R6-F7: fileSafe grapheme cluster truncation (ZWJ, flag, keycap, overflow, and fallback without Intl.Segmenter)
  const exportHead = exportSrc.slice(0, exportSrc.indexOf('async function saveFile('));
  const { fileSafe } = new Function('trimUnicode', 'sliceChars', `${exportHead}\nreturn { fileSafe };`)(trimUnicode, sliceChars);
  expect(fileSafe('a'.repeat(58) + '👨‍👩‍👧‍👦')).toBe('a'.repeat(58) + '👨‍👩‍👧‍👦');
  expect(fileSafe('a'.repeat(59) + '🇺🇸')).toBe('a'.repeat(59) + '🇺🇸');
  expect(fileSafe('a'.repeat(59) + '1️⃣')).toBe('a'.repeat(59) + '1️⃣');
  expect(fileSafe('a'.repeat(60) + '👨‍👩‍👧‍👦')).toBe('a'.repeat(60));
  const { fileSafe: fileSafeFallback } = new Function('trimUnicode', 'sliceChars', 'Intl', `${exportHead}\nreturn { fileSafe };`)(trimUnicode, sliceChars, undefined);
  expect(fileSafeFallback('a'.repeat(59) + '🚀' + 'extra')).toBe('a'.repeat(59) + '🚀');

  // R6-F8: searchResults.scrollTop reset in renderResults() and togglePopover('search')
  const toggleStart = editSrc.indexOf('function togglePopover(');
  const toggleEnd = editSrc.indexOf('function renderBoardMenu(', toggleStart);
  const renderStart = editSrc.indexOf('function renderResults(');
  const renderEnd = editSrc.indexOf('function goToMatch(', renderStart);
  const selectStart = editSrc.indexOf('function selectMatch(');
  const selectEnd = editSrc.indexOf('function paletteCommands(', selectStart);
  const searchResultsEl = {
    scrollTop: 0,
    children: [],
    replaceChildren(...items) { searchResultsEl.children = items; },
    querySelectorAll() { return []; },
  };
  const searchPanelEl = { hidden: true, contains: () => false };
  const searchToggleEl = { setAttribute() {} };
  const searchInputEl = { value: '', focus() {}, select() {}, setAttribute() {}, removeAttribute() {} };
  const { renderResults, togglePopover } = new Function('ctx', `with(ctx){\n${editSrc.slice(toggleStart, toggleEnd)}\n${editSrc.slice(selectStart, selectEnd)}\n${editSrc.slice(renderStart, renderEnd)}\nreturn { renderResults, togglePopover };\n}`)({
    document: {
      createElement: (tag) => ({ tagName: tag, className: '', textContent: '', dataset: {}, style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, append() {} }),
      getElementById: (id) => id.startsWith('match-') ? { id, scrollIntoView() {} } : null,
      activeElement: null,
    },
    $: (s) => s === '#palette-backdrop' ? { hidden: true } : null,
    openPopover: null,
    popovers: { search: { panel: searchPanelEl, toggle: searchToggleEl } },
    closePopover() {},
    closeSourcePopover() {},
    hideGlancePreview() {},
    renderBoardMenu() {},
    searchResults: searchResultsEl,
    searchInput: searchInputEl,
    activeMatch: 0,
    matches: [],
    board: () => currentBoard,
    workspace: { boards: [currentBoard] },
    paletteCommands: () => [],
    appendHighlighted() {},
    commandRow: () => ({}),
    searchSection: () => ({}),
    titleOf: (n) => n.title,
    colors: { topic: '#0f766e', idea: '#0f766e' },
    CanvasData,
    CanvasViews: { isFocused: () => false, effectiveFolded: () => new Set(), isAutoDepthActive: () => false },
    hierarchy: CanvasLayout.tree(currentBoard.nodes, currentBoard.edges),
    noteIds: () => [],
    chosenCard: () => null,
    isDarkHex: () => false,
    icon: () => '<svg/>',
    modKey: '⌘',
  });
  searchResultsEl.scrollTop = 250;
  renderResults();
  expect(searchResultsEl.scrollTop).toBe(0);
  searchResultsEl.scrollTop = 180;
  searchInputEl.value = 'no-match-xyz';
  renderResults();
  expect(searchResultsEl.scrollTop).toBe(0);
  searchResultsEl.scrollTop = 140;
  togglePopover('search', true);
  expect(searchResultsEl.scrollTop).toBe(0);
});

test('Round-7 (R7-F1, R7-F2): top-level text checklist preserves blank lines and textDialog guards IME cancel', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  const makeEl = (doc) => function create(nodeType, tagName = '') {
    const n = {
      nodeType,
      tagName: tagName.toUpperCase(),
      parentNode: null,
      childNodes: [],
      _attrs: new Map(),
      get firstChild() { return this.childNodes[0] || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i >= 0 ? (this.parentNode.childNodes[i + 1] || null) : null;
      },
      get previousSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i > 0 ? this.parentNode.childNodes[i - 1] : null;
      },
      get textContent() {
        if (this.nodeType === 3) return this._text;
        return this.childNodes.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        if (this.nodeType === 3) { this._text = String(v); return; }
        this.childNodes = [];
        if (v !== '') this.append(doc.createTextNode(String(v)));
      },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      hasAttribute(k) { return this._attrs.has(k); },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) {
            const kids = [...node.childNodes];
            node.childNodes = [];
            for (const k of kids) { k.parentNode = this; this.childNodes.push(k); }
          } else {
            if (node.parentNode) node.remove();
            node.parentNode = this;
            this.childNodes.push(node);
          }
        }
      },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentNode = null;
      },
      replaceWith(...items) {
        if (!this.parentNode) return;
        const parent = this.parentNode;
        const idx = parent.childNodes.indexOf(this);
        const flat = [];
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) {
            const kids = [...node.childNodes];
            node.childNodes = [];
            flat.push(...kids);
          } else {
            if (node.parentNode) node.remove();
            flat.push(node);
          }
        }
        for (const k of flat) k.parentNode = parent;
        parent.childNodes.splice(idx, 1, ...flat);
        this.parentNode = null;
      },
      normalize() {},
      cloneNode(deep) {
        const copy = create(this.nodeType, this.tagName);
        if (this.nodeType === 3) copy._text = this._text;
        for (const [k, v] of this._attrs) copy._attrs.set(k, v);
        if (deep) for (const ch of this.childNodes) copy.append(ch.cloneNode(true));
        return copy;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.childNodes) {
            if (ch.nodeType !== 1) continue;
            if (ch.tagName === sel.toUpperCase()) out.push(ch);
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    };
    if (nodeType === 3) n._text = '';
    return n;
  };
  const doc = {};
  const mk = makeEl(doc);
  doc.createElement = (tag) => mk(1, tag);
  doc.createTextNode = (t) => Object.assign(mk(3), { _text: String(t) });
  doc.createDocumentFragment = () => mk(11, '#fragment');
  const { normalizeChecklistBlocks } = new Function('document', 'Node', `${richSrc}\nreturn { normalizeChecklistBlocks };`)(doc, NodeConsts);
  const el = (tag, ...kids) => { const n = doc.createElement(tag); n.append(...kids); return n; };

  // R7-F1: interior blank lines (\n\n) split into separate <ul> blocks with <div><br></div>
  const t1 = el('div', '- [ ] a\n\n- [x] b');
  normalizeChecklistBlocks(t1);
  expect(t1.querySelectorAll('ul').length).toBe(2);
  expect(t1.querySelectorAll('br').length).toBe(1);

  const t2 = el('div', '- [ ] a\nplain\n\n- [x] b');
  normalizeChecklistBlocks(t2);
  expect(t2.querySelectorAll('ul').length).toBe(2);
  expect(t2.querySelectorAll('br').length).toBe(1);

  const t3 = el('div', el('strong', 'x'), '\n\n- [ ] a');
  normalizeChecklistBlocks(t3);
  expect(t3.querySelectorAll('ul').length).toBe(1);
  expect(t3.querySelectorAll('br').length).toBe(1);

  // Leading single newline after inline element still emits zero blank lines
  const t4 = el('div', el('strong', '前'), '\n- [ ] 任务1');
  normalizeChecklistBlocks(t4);
  expect(t4.querySelectorAll('ul').length).toBe(1);
  expect(t4.querySelectorAll('br').length).toBe(0);

  // R7-F2: guardDialogIme wires both noteDialog and textDialog
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  expect(inputSrc).toContain('guardDialogIme(noteDialog');
  expect(inputSrc).toContain('guardDialogIme(textDialog)');
});

test('Round-8 (R8-F1, R8-F2): unified checklist normalization handles cross-node breaks, inline continuations, and whitespace blanks; guardDialogIme blocks active-IME Enter submission', async () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  const makeEl = (doc) => function create(nodeType, tagName = '') {
    const n = {
      nodeType,
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
      attrs: {},
      style: {},
      parentNode: null,
      get firstChild() { return n.childNodes[0] || null; },
      get previousSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
      },
      get nextSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
      },
      get textContent() { return n.nodeType === 3 ? n._text : n.childNodes.map((c) => c.textContent).join(''); },
      set textContent(v) {
        if (n.nodeType === 3) { n._text = String(v); return; }
        n.childNodes = [];
        if (v !== '') n.append(String(v));
      },
      get innerHTML() { return n.childNodes.map((c) => c.nodeType === 3 ? c._text : c.outerHTML).join(''); },
      get outerHTML() {
        const tag = n.tagName.toLowerCase();
        const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
        if (tag === 'br' || tag === 'img') return `<${tag}${attrs}>`;
        return `<${tag}${attrs}>${n.innerHTML}</${tag}>`;
      },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k] ?? null; },
      hasAttribute(k) { return k in n.attrs; },
      normalize() {
        const out = [];
        for (const ch of n.childNodes) {
          if (ch.nodeType === 3 && out.length && out.at(-1).nodeType === 3) out.at(-1)._text += ch._text;
          else { out.push(ch); if (ch.nodeType === 1) ch.normalize(); }
        }
        n.childNodes = out;
      },
      cloneNode(deep = false) {
        const copy = create(n.nodeType, n.tagName);
        if (n.nodeType === 3) { copy._text = n._text; return copy; }
        copy.attrs = { ...n.attrs };
        if (deep) copy.append(...n.childNodes.map((c) => c.cloneNode(true)));
        return copy;
      },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) { n.append(...[...node.childNodes]); continue; }
          node.remove();
          node.parentNode = n;
          n.childNodes.push(node);
        }
      },
      before(...items) {
        if (!n.parentNode) return;
        const parent = n.parentNode;
        const expanded = items.flatMap((it) => {
          const node = typeof it === 'string' ? doc.createTextNode(it) : it;
          return node.nodeType === 11 ? [...node.childNodes] : [node];
        });
        for (const node of expanded) { node.remove(); node.parentNode = parent; }
        parent.childNodes.splice(parent.childNodes.indexOf(n), 0, ...expanded);
      },
      replaceWith(...items) { n.before(...items); n.remove(); },
      remove() {
        if (!n.parentNode) return;
        const idx = n.parentNode.childNodes.indexOf(n);
        if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
        n.parentNode = null;
      },
      querySelectorAll(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.childNodes) {
            if (ch.nodeType !== 1) continue;
            if (sels.some((s) => s === '*' ? true : s === 'li[data-done]' ? (ch.tagName === 'LI' && ch.hasAttribute('data-done')) : ch.tagName === s.toUpperCase())) {
              out.push(ch);
            }
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    };
    if (nodeType === 3) n._text = '';
    return n;
  };
  const doc = {};
  const mk = makeEl(doc);
  doc.createElement = (tag) => mk(1, tag);
  doc.createTextNode = (t) => Object.assign(mk(3), { _text: String(t) });
  doc.createDocumentFragment = () => mk(11, '#fragment');
  const { normalizeChecklistBlocks } = new Function('document', 'Node', `${richSrc}\nreturn { normalizeChecklistBlocks };`)(doc, NodeConsts);
  const el = (tag, ...kids) => { const n = doc.createElement(tag); n.append(...kids); return n; };
  const br = () => el('br');
  const aEl = (href, label) => { const a = el('a', label); a.setAttribute('href', href); return a; };

  const collectText = (root) => {
    const block = new Set(['DIV', 'P', 'H3', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
    const parts = [];
    const sep = () => { if (parts.length && !parts.at(-1).endsWith('\n')) parts.push('\n'); };
    const walk = (cur) => {
      for (const ch of cur.childNodes) {
        if (ch.nodeType === 3) parts.push(ch.textContent);
        else if (ch.tagName === 'BR') parts.push('\n');
        else {
          if (block.has(ch.tagName)) sep();
          if (ch.tagName === 'LI' && ch.hasAttribute('data-done')) parts.push(ch.getAttribute('data-done') === 'true' ? '- [x] ' : '- [ ] ');
          walk(ch);
          if (block.has(ch.tagName)) sep();
        }
      }
    };
    walk(root);
    return parts.join('').trim();
  };

  // R8-F1 #1: <b>- [ ] a</b>\n\n- [x] b, tail\n\n, and \n\n\n preserve blank lines & split <ul>
  const f1a = el('div', el('strong', '- [ ] a'), '\n\n- [x] b');
  normalizeChecklistBlocks(f1a);
  expect(f1a.querySelectorAll('ul').length).toBe(2);
  expect(collectText(f1a)).toBe('- [ ] a\n\n- [x] b');

  const f1b = el('div', el('strong', '- [ ] a'), ' tail\n\n- [x] b');
  normalizeChecklistBlocks(f1b);
  expect(f1b.querySelectorAll('ul').length).toBe(2);
  expect(collectText(f1b)).toBe('- [ ] a tail\n\n- [x] b');

  const f1c = el('div', el('strong', '- [ ] a'), '\n\n\n- [x] b');
  normalizeChecklistBlocks(f1c);
  expect(f1c.querySelectorAll('ul').length).toBe(2);
  expect(f1c.querySelectorAll('br').length).toBe(2);
  expect(collectText(f1c)).toBe('- [ ] a\n\n\n- [x] b');

  // R8-F1 #2: trailing \n in preceding text node still starts checklist on new visual line
  const f2a = el('div', el('strong', '- [ ] a'), '\n\n', el('strong', '- [x] b'));
  normalizeChecklistBlocks(f2a);
  expect(f2a.querySelectorAll('ul').length).toBe(2);
  expect(f2a.querySelectorAll('li[data-done]').length).toBe(2);
  expect(collectText(f2a)).toBe('- [ ] a\n\n- [x] b');

  const f2b = el('div', 'plain\n', el('strong', '- [ ] a'));
  normalizeChecklistBlocks(f2b);
  expect(f2b.querySelectorAll('li[data-done]').length).toBe(1);
  expect(collectText(f2b)).toBe('plain\n- [ ] a');

  const f2c = el('div', 'plain\n\n', el('strong', '- [ ] a'));
  normalizeChecklistBlocks(f2c);
  expect(f2c.querySelectorAll('li[data-done]').length).toBe(1);
  expect(f2c.querySelectorAll('br').length).toBe(1);
  expect(collectText(f2c)).toBe('plain\n\n- [ ] a');

  // R8-F1 #3: plain continuation lines keep inline siblings together and consume <br>
  const f3a = el('div', '- [ ] a\nplain', el('strong', 'bold'));
  normalizeChecklistBlocks(f3a);
  expect(f3a.innerHTML).toBe('<ul><li data-done="false">a</li></ul><div>plain<strong>bold</strong></div>');

  const f3b = el('div', '- [ ] a\nSee ', aEl('https://example.com', 'docs'));
  normalizeChecklistBlocks(f3b);
  expect(f3b.innerHTML).toBe('<ul><li data-done="false">a</li></ul><div>See <a href="https://example.com">docs</a></div>');

  const f3c = el('div', '- [ ] a\nplain', br(), 'next');
  normalizeChecklistBlocks(f3c);
  expect(f3c.querySelectorAll('br').length).toBe(0);
  expect(collectText(f3c)).toBe('- [ ] a\nplain\nnext');

  const f3d = el('div', '- [ ] a\nplain', br(), '- [x] b');
  normalizeChecklistBlocks(f3d);
  expect(f3d.querySelectorAll('ul').length).toBe(2);
  expect(f3d.querySelectorAll('br').length).toBe(0);
  expect(collectText(f3d)).toBe('- [ ] a\nplain\n- [x] b');

  // R8-F1 #4: whitespace-only blank lines inside <div> and inline wrappers emit <div><br></div>
  const f4a = el('div', el('div', '- [ ] a\n \t \n- [x] b'));
  normalizeChecklistBlocks(f4a);
  expect(f4a.innerHTML).toBe('<ul><li data-done="false">a</li></ul><div><br></div><ul><li data-done="true">b</li></ul>');

  const f4b = el('div', el('strong', '- [ ] a\n \t \n- [x] b'));
  normalizeChecklistBlocks(f4b);
  expect(f4b.innerHTML).toBe('<ul><li data-done="false"><strong>a</strong></li></ul><div><br></div><ul><li data-done="true"><strong>b</strong></li></ul>');

  // Idempotency: re-running normalizeChecklistBlocks leaves output identical
  for (const tree of [f1a, f1b, f1c, f2a, f2b, f2c, f3a, f3b, f3c, f3d, f4a, f4b]) {
    const before = tree.innerHTML;
    normalizeChecklistBlocks(tree);
    expect(tree.innerHTML).toBe(before);
  }

  // R8-F2: guardDialogIme blocks active-IME Enter & submit, allows normal Enter and explicit submit click
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  const fnStart = inputSrc.indexOf('function guardDialogIme(');
  const fnEnd = inputSrc.indexOf('\nguardDialogIme(noteDialog', fnStart);
  const { guardDialogIme } = new Function(`${inputSrc.slice(fnStart, fnEnd)}\nreturn { guardDialogIme };`)();

  const listeners = new Map();
  const fakeDialog = {
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
  };
  const emit = (type, extra = {}) => {
    const ev = {
      defaultPrevented: false,
      stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() { this.stopped = true; },
      ...extra,
    };
    for (const fn of listeners.get(type) || []) fn(ev);
    return ev;
  };
  guardDialogIme(fakeDialog);

  // Active IME composition + Enter (keyCode 13 & 229) prevents default and blocks submit
  emit('compositionstart');
  const kd13 = emit('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: true });
  expect(kd13.defaultPrevented).toBe(true);
  const sub1 = emit('submit');
  expect(sub1.defaultPrevented).toBe(true);
  expect(sub1.stopped).toBe(true);

  const kd229 = emit('keydown', { key: 'Process', code: 'Enter', keyCode: 229, isComposing: true });
  expect(kd229.defaultPrevented).toBe(true);
  const sub2 = emit('submit');
  expect(sub2.defaultPrevented).toBe(true);

  // Post-compositionend same-tick Enter (macOS WebKit order) is also blocked
  emit('compositionend');
  const kdSameTick = emit('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false });
  expect(kdSameTick.defaultPrevented).toBe(true);
  expect(emit('submit').defaultPrevented).toBe(true);

  // After macrotask tick clears imeSubmit, normal Enter and submit work cleanly
  await new Promise((r) => setTimeout(r, 15));
  const kdNormal = emit('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false });
  expect(kdNormal.defaultPrevented).toBe(false);
  expect(emit('submit').defaultPrevented).toBe(false);

  // Explicit click on submit button right after compositionend is allowed
  emit('compositionstart');
  emit('compositionend');
  emit('click', { target: { closest: (sel) => sel.includes('submit') ? {} : null } });
  expect(emit('submit').defaultPrevented).toBe(false);
});

test('Round-9 (R9-F1, R9-F2, R9-F4..F7): inter-block whitespace, div+block sibling checklist, guardDialogIme edge cases, and 3-way frontend IDNA Bidi/leading-mark parity', async () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  const makeEl = (doc) => function create(nodeType, tagName = '') {
    const n = {
      nodeType,
      tagName: tagName.toUpperCase(),
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
      attrs: {},
      style: {},
      parentNode: null,
      get firstChild() { return n.childNodes[0] || null; },
      get previousSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
      },
      get nextSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
      },
      get textContent() { return n.nodeType === 3 ? n._text : n.childNodes.map((c) => c.textContent).join(''); },
      set textContent(v) {
        if (n.nodeType === 3) { n._text = String(v); return; }
        n.childNodes = [];
        if (v !== '') n.append(String(v));
      },
      get innerHTML() { return n.childNodes.map((c) => c.nodeType === 3 ? c._text : c.outerHTML).join(''); },
      get outerHTML() {
        const tag = n.tagName.toLowerCase();
        const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
        if (tag === 'br' || tag === 'img') return `<${tag}${attrs}>`;
        return `<${tag}${attrs}>${n.innerHTML}</${tag}>`;
      },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k] ?? null; },
      hasAttribute(k) { return k in n.attrs; },
      normalize() {
        const out = [];
        for (const ch of n.childNodes) {
          if (ch.nodeType === 3 && out.length && out.at(-1).nodeType === 3) out.at(-1)._text += ch._text;
          else { out.push(ch); if (ch.nodeType === 1) ch.normalize(); }
        }
        n.childNodes = out;
      },
      cloneNode(deep = false) {
        const copy = create(n.nodeType, n.tagName);
        if (n.nodeType === 3) { copy._text = n._text; return copy; }
        copy.attrs = { ...n.attrs };
        if (deep) copy.append(...n.childNodes.map((c) => c.cloneNode(true)));
        return copy;
      },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) { n.append(...[...node.childNodes]); continue; }
          node.remove();
          node.parentNode = n;
          n.childNodes.push(node);
        }
      },
      before(...items) {
        if (!n.parentNode) return;
        const parent = n.parentNode;
        const expanded = items.flatMap((it) => {
          const node = typeof it === 'string' ? doc.createTextNode(it) : it;
          return node.nodeType === 11 ? [...node.childNodes] : [node];
        });
        for (const node of expanded) { node.remove(); node.parentNode = parent; }
        parent.childNodes.splice(parent.childNodes.indexOf(n), 0, ...expanded);
      },
      replaceWith(...items) { n.before(...items); n.remove(); },
      remove() {
        if (!n.parentNode) return;
        const idx = n.parentNode.childNodes.indexOf(n);
        if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
        n.parentNode = null;
      },
      querySelectorAll(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.childNodes) {
            if (ch.nodeType !== 1) continue;
            if (sels.some((s) => s === '*' ? true : s === 'li[data-done]' ? (ch.tagName === 'LI' && ch.hasAttribute('data-done')) : ch.tagName === s.toUpperCase())) {
              out.push(ch);
            }
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    };
    if (nodeType === 3) n._text = '';
    return n;
  };
  const doc = {};
  const mk = makeEl(doc);
  doc.createElement = (tag) => mk(1, tag);
  doc.createTextNode = (t) => Object.assign(mk(3), { _text: String(t) });
  doc.createDocumentFragment = () => mk(11, '#fragment');
  const { normalizeChecklistBlocks, blockTags } = new Function(
    'document', 'Node',
    `${richSrc}\nreturn { normalizeChecklistBlocks, blockTags };`,
  )(doc, NodeConsts);
  const el = (tag, ...kids) => { const n = doc.createElement(tag); n.append(...kids); return n; };

  const collectText = (root) => {
    const parts = [];
    const sep = () => { if (parts.length && !parts.at(-1).endsWith('\n')) parts.push('\n'); };
    const walk = (cur) => {
      for (const ch of cur.childNodes) {
        if (ch.nodeType === 3) {
          const prevB = ch.previousSibling?.nodeType === 1 && blockTags.has(ch.previousSibling.tagName);
          const nextB = ch.nextSibling?.nodeType === 1 && blockTags.has(ch.nextSibling.tagName);
          if ((prevB || nextB) && !ch.textContent.trim()) {
            const nls = (ch.textContent.match(/\r?\n/g) || []).length;
            if (prevB) { if (nls > 1) parts.push('\n'.repeat(nls - 1)); }
            else if (nls > 1) parts.push('\n'.repeat(nls));
          } else {
            parts.push(ch.textContent);
          }
        } else if (ch.tagName === 'BR') parts.push('\n');
        else {
          if (blockTags.has(ch.tagName)) sep();
          if (ch.tagName === 'LI' && ch.hasAttribute('data-done')) parts.push(ch.getAttribute('data-done') === 'true' ? '- [x] ' : '- [ ] ');
          walk(ch);
          if (blockTags.has(ch.tagName)) sep();
        }
      }
    };
    walk(root);
    return parts.join('').trim();
  };

  // R9-F1: inter-block whitespace between <div> checklist blocks does not inflate blank lines
  const w1 = el('div', el('div', '- [ ] a'), '\n', el('div', '- [x] b'), '\n', el('div', 'c'));
  normalizeChecklistBlocks(w1);
  expect(w1.innerHTML).toBe('<ul><li data-done="false">a</li><li data-done="true">b</li></ul><div>c</div>');
  expect(collectText(w1)).toBe('- [ ] a\n- [x] b\nc');

  const w2 = el('div', el('div', '- [ ] a'), '\n\n', el('div', '- [x] b'));
  normalizeChecklistBlocks(w2);
  expect(w2.innerHTML).toBe('<ul><li data-done="false">a</li></ul><div><br></div><ul><li data-done="true">b</li></ul>');
  expect(collectText(w2)).toBe('- [ ] a\n\n- [x] b');

  const w3 = el('div', el('div', '- [ ] a'), '\n', el('div', '- [x] b'), '\n\n', el('div', 'c'));
  normalizeChecklistBlocks(w3);
  expect(w3.innerHTML).toBe('<ul><li data-done="false">a</li><li data-done="true">b</li></ul><div><br></div><div>c</div>');
  expect(collectText(w3)).toBe('- [ ] a\n- [x] b\n\nc');

  // R9-F2: <div> containing <ul>/<ol>/<h3>/<blockquote>/<pre> still normalizes sibling checklist text
  for (const tag of ['ul', 'ol', 'h3', 'blockquote', 'pre']) {
    const inner = tag === 'ul' || tag === 'ol' ? el(tag, el('li', 'x')) : el(tag, '- [ ] keep');
    const wrap = el('div', el('div', inner, '- [ ] task'));
    normalizeChecklistBlocks(wrap);
    expect(wrap.querySelectorAll('li[data-done]').map((li) => li.textContent)).toEqual(['task']);
    if (tag !== 'ul' && tag !== 'ol') {
      expect(wrap.querySelector(tag).textContent).toBe('- [ ] keep');
    }
  }

  // R9-F4, R9-F5, R9-F6: guardDialogIme clears clickedSubmit on keydown/composition, catches NumpadEnter, stops propagation
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  expect(inputSrc).toContain('if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;');
  const fnStart = inputSrc.indexOf('function guardDialogIme(');
  const fnEnd = inputSrc.indexOf('\nguardDialogIme(noteDialog', fnStart);
  const { guardDialogIme } = new Function(`${inputSrc.slice(fnStart, fnEnd)}\nreturn { guardDialogIme };`)();
  const listeners = new Map();
  const fakeDialog = { addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); } };
  const emit = (type, extra = {}) => {
    const ev = {
      defaultPrevented: false, stopped: false, propagated: true,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagated = false; },
      stopImmediatePropagation() { this.stopped = true; this.propagated = false; },
      ...extra,
    };
    for (const fn of listeners.get(type) || []) fn(ev);
    return ev;
  };
  guardDialogIme(fakeDialog);

  // R9-F4: pointerdown-drag-off never sets clickedSubmit; even click before compositionstart is cleared
  emit('click', { target: { closest: (sel) => sel.includes('submit') ? {} : null } });
  emit('compositionstart');
  const numpadEv = emit('keydown', { key: 'Process', code: 'NumpadEnter', keyCode: 229, isComposing: true });
  expect(numpadEv.defaultPrevented).toBe(true);
  expect(numpadEv.propagated).toBe(false);
  expect(emit('submit').defaultPrevented).toBe(true);

  // R9-F6: post-compositionend same-tick Cmd+Enter stops propagation to document keydown listener
  emit('compositionend');
  const cmdEnterEv = emit('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, metaKey: true, isComposing: false });
  expect(cmdEnterEv.defaultPrevented).toBe(true);
  expect(cmdEnterEv.propagated).toBe(false);

  // R9-F7: frontend safeExternalUrl/cleanSourceUrl rejects Bidi & leading combining marks under real Node v24
  const { execFileSync } = await import('node:child_process');
  const richPath = fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url));
  const nodeCheck = execFileSync('node', ['--input-type=module', '-e', `
    import fs from 'node:fs';
    const src = fs.readFileSync(${JSON.stringify(richPath)}, 'utf8');
    const { safeExternalUrl, cleanSourceUrl } = new Function(src + '; return { safeExternalUrl, cleanSourceUrl };')();
    const bad = [
      'http://aa\\u05d0.example/',
      'http://xn--aa-wld.example/',
      'http://xn--4db.123/',
      'http://xn--4db.a-/',
      'https://a\\u0627.com/',
      'https://\\u0897a.com/',
      'https://\\u0678\\u200c\\u0628.com/',
    ];
    const good = [
      'https://\\u0645\\u062b\\u0627\\u0644.example/',
      'https://\\u05d9\\u05e9\\u05e8\\u05d0\\u05dc.com/',
      'https://xn--mgbh0fb.example/',
      'https://example.com/a?b=1',
    ];
    const badAccepted = bad.filter((u) => safeExternalUrl(u) !== null || cleanSourceUrl(u) !== '');
    const goodRejected = good.filter((u) => safeExternalUrl(u) === null || cleanSourceUrl(u) !== u);
    console.log(JSON.stringify({ badAccepted, goodRejected }));
  `], { encoding: 'utf8' });
  expect(JSON.parse(nodeCheck.trim())).toEqual({ badAccepted: [], goodRejected: [] });

  // R9-F3: CanvasExport multi-image body unifies contiguous inline runs and clamps width inside bodyBox
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');
  const canvasExportSrc = exportSrc.slice(exportStart);
  const imgData = 'data:image/png;base64,AA==';
  const bodyNode1 = { nodeType: 3, textContent: 'Prefix text ' };
  const boldText = { nodeType: 3, textContent: 'very long bold text wrapping across lines' };
  const boldEl = { nodeType: 1, tagName: 'STRONG', childNodes: [boldText], classList: { contains: () => false }, querySelector: () => null, textContent: boldText.textContent };
  const bodyNode3 = { nodeType: 3, textContent: ' and trailing text' };
  const imgEl1 = { nodeType: 1, tagName: 'IMG', src: imgData, offsetLeft: 16, offsetTop: 180, offsetWidth: 120, offsetHeight: 80, offsetParent: null, classList: { contains: () => false }, querySelector: () => null };
  const imgEl2 = { nodeType: 1, tagName: 'IMG', src: imgData, offsetLeft: 16, offsetTop: 268, offsetWidth: 120, offsetHeight: 80, offsetParent: null, classList: { contains: () => false }, querySelector: () => null };
  const cardEl = {
    hidden: false, dataset: { profile: 'full', tone: 'idea' },
    offsetWidth: 240, offsetHeight: 380,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 380 }),
    querySelector: (sel) => sel === '.card-copy' ? { paddingBottom: '12px' } : null,
  };
  imgEl1.offsetParent = cardEl;
  imgEl2.offsetParent = cardEl;
  const bodyEl = {
    hidden: false,
    offsetLeft: 16, offsetTop: 48, offsetWidth: 208, offsetHeight: 320, offsetParent: cardEl,
    childNodes: [bodyNode1, boldEl, bodyNode3, imgEl1, imgEl2],
    querySelectorAll: (sel) => sel === 'img' ? [imgEl1, imgEl2] : [],
    querySelector: (sel) => sel === 'img' ? imgEl1 : null,
  };
  const nodeObj = { id: 'n1', x: 0, y: 0, w: 240, h: 380, tone: 'idea', title: '图卡', body: 'Prefix' };
  const currentBoard = { id: 'b1', name: 'R9Export', nodes: [nodeObj], edges: [], settings: CanvasData.newSettings() };
  let rangeStart = null;
  let rangeEnd = null;
  const fakeCtx = { font: '', fillStyle: '', measureText: (t) => ({ width: [...String(t)].length * 7 }) };
  const fakeExportDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: () => ({ getContext: () => fakeCtx }),
    createRange: () => ({
      setStartBefore(n) { rangeStart = n; },
      setEndAfter(n) { rangeEnd = n; },
      getBoundingClientRect: () => ({ left: 16, top: 48, right: 260, width: 244, height: 72 }),
    }),
  };
  const { CanvasExport: R9Export } = new Function(
    'document', 'Node', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${canvasExportSrc}\nreturn { CanvasExport };`,
  )(
    fakeExportDoc,
    { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    (_el, pseudo) => pseudo === '::before'
      ? { content: 'none', display: 'none' }
      : {
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '400', fontSize: '13.5px', lineHeight: '22px',
        color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
        borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '0px', display: 'block', opacity: '1',
        getPropertyValue: () => '#0f172a',
      },
    { classList: { contains: () => false, remove() {}, toggle() {} } },
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }),
    (rects) => ({ left: Math.min(...rects.map((r) => r.x)), top: Math.min(...rects.map((r) => r.y)), right: Math.max(...rects.map((r) => r.x + r.w)), bottom: Math.max(...rects.map((r) => r.y + r.h)), w: 240, h: 380 }),
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#fff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout,
    () => null,
    CanvasLayout.tree([nodeObj], []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    new Map([['n1', {
      element: cardEl,
      status: { hidden: true },
      title: { hidden: true },
      body: bodyEl,
      doneToggle: { hidden: true },
      meta: { hidden: true, children: [] },
      cover: { hidden: true, querySelector: () => null },
    }]]),
    (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  );
  const r9Scene = R9Export.scene(['n1']);
  const textShapes = r9Scene.shapes.filter((s) => s.type === 'text');
  const imgShapes = r9Scene.shapes.filter((s) => s.type === 'image');
  expect(rangeStart).toBe(bodyNode1);
  expect(rangeEnd).toBe(bodyNode3);
  expect(textShapes.length).toBe(1);
  expect(textShapes[0].lines.join(' ')).toContain('Prefix text');
  expect(textShapes[0].lines.join(' ')).toContain('very long bold text');
  const maxLineW = Math.max(...textShapes[0].lines.map((line) => fakeCtx.measureText(line).width));
  expect(textShapes[0].lines.length).toBeGreaterThanOrEqual(2);
  expect(textShapes[0].x + maxLineW).toBeLessThanOrEqual(16 + 208 + 2);
  expect(imgShapes.length).toBe(2);
});

test('Round-10 (R10-F1..F4): stale async dialog close guard, multi-image getClientRects line split, strict xn-- Punycode UTS46 check, and inline-wrapped block tag preservation', async () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');
  const editSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/08-editing-and-search.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');

  // R10-F1: stale async close event ignored when dialog is already reopened; _resetImeGuard clears stale state on reopen
  expect(inputSrc).toContain('if (noteDialog.open) return;');
  expect(inputSrc).toContain('if (textDialog.open) return;');
  expect(inputSrc).toContain('if (!helpDialog.open) focusCanvas();');
  expect(editSrc).toContain('if (!modalText) return;');
  expect(editSrc).toContain('noteDialog._resetImeGuard?.();');
  expect(editSrc).toContain('textDialog._resetImeGuard?.();');

  const fnStart = inputSrc.indexOf('function guardDialogIme(');
  const fnEnd = inputSrc.indexOf('\nguardDialogIme(noteDialog', fnStart);
  const { guardDialogIme } = new Function(`${inputSrc.slice(fnStart, fnEnd)}\nreturn { guardDialogIme };`)();
  const listeners = new Map();
  const fakeDialog = {
    open: true,
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
  };
  const emit = (type, extra = {}) => {
    const ev = {
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...extra,
    };
    for (const fn of listeners.get(type) || []) fn(ev);
    return ev;
  };
  guardDialogIme(fakeDialog);
  emit('compositionstart');
  // Stale async close event firing while dialog is already open again must NOT wipe composing state
  fakeDialog.open = true;
  emit('close');
  expect(emit('submit').defaultPrevented).toBe(true);
  // Explicit _resetImeGuard on reopen resets composing cleanly
  fakeDialog._resetImeGuard();
  expect(emit('submit').defaultPrevented).toBe(false);

  // R10-F3 & R11-F1: strict xn-- Punycode + UTS46 round-trip & Blink %20 hostname guard
  const { safeExternalUrl, cleanSourceUrl } = new Function(`${richSrc}\nreturn { safeExternalUrl, cleanSourceUrl };`)();
  for (const bad of [
    'https://xn--a-.example/',
    'https://xn--abc-.example/',
    'https://xn---.example/',
    'https://xn---tda.example/',
    'https://xn--a.example/',
    'https://xn--e-cfa.example/',
    'https://xn--1ug.example/',
    'https://xn--2ug.example/',
    'https://foo%20bar.example/',
  ]) {
    expect(safeExternalUrl(bad)).toBeNull();
    expect(cleanSourceUrl(bad)).toBe('');
  }
  // Simulate Blink's URL quirk that leaves %20 in parsed.hostname without throwing
  const blinkLikeUrl = function (raw) {
    return { protocol: 'https:', hostname: raw.replace(/^https?:\/\//i, '').split('/')[0], href: raw };
  };
  const { safeExternalUrl: blinkSafeUrl, cleanSourceUrl: blinkCleanUrl } = new Function(
    'URL',
    `${richSrc}\nreturn { safeExternalUrl, cleanSourceUrl };`,
  )(blinkLikeUrl);
  expect(blinkSafeUrl('https://foo%20bar.example/')).toBeNull();
  expect(blinkCleanUrl('https://foo%20bar.example/')).toBe('');
  expect(blinkSafeUrl('https://foo%20bar.xn--mgbh0fb.example/')).toBeNull();
  for (const good of [
    'https://xn--mgbh0fb.example/',
    'https://xn--4dbrk0ce.com/',
    'https://xn--mnchen-3ya.de/',
    'https://xn--fsq.com/',
  ]) {
    expect(safeExternalUrl(good)).not.toBeNull();
    expect(cleanSourceUrl(good)).toBe(good);
  }

  // R10-F4: inline wrappers around <pre>/<h3>/<blockquote> are NOT converted into checklist items
  const NodeConsts = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  const makeEl = (doc) => function create(nodeType, tagName = '') {
    const n = {
      nodeType,
      tagName: tagName.toUpperCase(),
      childNodes: [],
      attrs: {},
      parentNode: null,
      get firstChild() { return n.childNodes[0] || null; },
      get previousSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
      },
      get nextSibling() {
        if (!n.parentNode) return null;
        const idx = n.parentNode.childNodes.indexOf(n);
        return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
      },
      get textContent() { return n.nodeType === 3 ? n._text : n.childNodes.map((c) => c.textContent).join(''); },
      set textContent(v) { if (n.nodeType === 3) { n._text = String(v); return; } n.childNodes = []; if (v !== '') n.append(String(v)); },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return n.attrs[k] ?? null; },
      hasAttribute(k) { return k in n.attrs; },
      normalize() {},
      cloneNode(deep = false) {
        const copy = create(n.nodeType, n.tagName);
        if (n.nodeType === 3) { copy._text = n._text; return copy; }
        copy.attrs = { ...n.attrs };
        if (deep) copy.append(...n.childNodes.map((c) => c.cloneNode(true)));
        return copy;
      },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? doc.createTextNode(item) : item;
          if (node.nodeType === 11) { n.append(...[...node.childNodes]); continue; }
          node.remove();
          node.parentNode = n;
          n.childNodes.push(node);
        }
      },
      before(...items) {
        if (!n.parentNode) return;
        const parent = n.parentNode;
        const expanded = items.flatMap((it) => { const node = typeof it === 'string' ? doc.createTextNode(it) : it; return node.nodeType === 11 ? [...node.childNodes] : [node]; });
        for (const node of expanded) { node.remove(); node.parentNode = parent; }
        parent.childNodes.splice(parent.childNodes.indexOf(n), 0, ...expanded);
      },
      replaceWith(...items) { n.before(...items); n.remove(); },
      remove() { if (!n.parentNode) return; const idx = n.parentNode.childNodes.indexOf(n); if (idx >= 0) n.parentNode.childNodes.splice(idx, 1); n.parentNode = null; },
      querySelectorAll(sel) {
        const sels = sel.split(',').map((s) => s.trim());
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.childNodes) {
            if (ch.nodeType !== 1) continue;
            if (sels.some((s) => s === '*' ? true : s === 'li[data-done]' ? (ch.tagName === 'LI' && ch.hasAttribute('data-done')) : ch.tagName === s.toUpperCase())) out.push(ch);
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    };
    if (nodeType === 3) n._text = '';
    return n;
  };
  const doc = {};
  const mk = makeEl(doc);
  doc.createElement = (tag) => mk(1, tag);
  doc.createTextNode = (t) => Object.assign(mk(3), { _text: String(t) });
  doc.createDocumentFragment = () => mk(11, '#fragment');
  const { normalizeChecklistBlocks } = new Function('document', 'Node', `${richSrc}\nreturn { normalizeChecklistBlocks };`)(doc, NodeConsts);
  const el = (tag, ...kids) => { const n = doc.createElement(tag); n.append(...kids); return n; };

  for (const tag of ['pre', 'h3', 'blockquote']) {
    const r1 = el('div', el('strong', el(tag, '- [ ] keep')));
    normalizeChecklistBlocks(r1);
    expect(r1.querySelectorAll('li[data-done]').length).toBe(0);
    expect(r1.querySelector(tag).textContent).toBe('- [ ] keep');

    const r2 = el('div', el('div', el('strong', el(tag, '- [ ] keep'))));
    normalizeChecklistBlocks(r2);
    expect(r2.querySelectorAll('li[data-done]').length).toBe(0);
    expect(r2.querySelector(tag).textContent).toBe('- [ ] keep');
  }

  // R10-F2: CanvasExport per-visual-line getClientRects() emits distinct non-overlapping lines with full block bounds
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');
  const canvasExportSrc = exportSrc.slice(exportStart);
  const imgData = 'data:image/png;base64,AA==';
  const img1 = { nodeType: 1, tagName: 'IMG', src: imgData, offsetLeft: 16, offsetTop: 48, offsetWidth: 36, offsetHeight: 36, offsetParent: null, classList: { contains: () => false }, querySelector: () => null };
  const trailingText = { nodeType: 3, textContent: 'LineOne LineTwo' };
  const inlineWrap = {
    nodeType: 1, tagName: 'STRONG', offsetLeft: 144, offsetTop: 48, offsetWidth: 78, offsetHeight: 60, offsetParent: null,
    childNodes: [img1, trailingText], classList: { contains: () => false },
    querySelector: (sel) => sel === 'img' ? img1 : null,
  };
  const cardEl = {
    hidden: false, dataset: { profile: 'full', tone: 'idea' }, offsetWidth: 240, offsetHeight: 240,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 240 }),
    querySelector: (sel) => sel === '.card-copy' ? { paddingBottom: '12px' } : null,
  };
  img1.offsetParent = cardEl;
  inlineWrap.offsetParent = cardEl;
  const bodyEl = {
    hidden: false, offsetLeft: 16, offsetTop: 48, offsetWidth: 206, offsetHeight: 160, offsetParent: cardEl,
    childNodes: [inlineWrap],
    querySelectorAll: (sel) => sel === 'img' ? [img1] : [],
    querySelector: (sel) => sel === 'img' ? img1 : null,
  };
  const nodeObj = { id: 'n1', x: 0, y: 0, w: 240, h: 240, tone: 'idea', title: '图', body: 'LineOne LineTwo' };
  const currentBoard = { id: 'b1', name: 'R10Export', nodes: [nodeObj], edges: [], settings: CanvasData.newSettings() };
  const fakeCtx = { font: '', fillStyle: '', measureText: (t) => ({ width: [...String(t)].length * 7 }) };
  const fakeDoc = {
    documentElement: { dataset: { chrome: 'light' } },
    createElement: () => ({ getContext: () => fakeCtx }),
    createRange: () => {
      let sOff = 0;
      let eOff = 0;
      return {
        setStart(_n, o) { sOff = o; },
        setEnd(_n, o) { eOff = o; },
        getClientRects() {
          const out = [];
          // chars 0..7 ("LineOne") sit on row 0 at x=60 (right of 36px img); chars 8..15 ("LineTwo") wrap to row 1 at x=16
          if (sOff < 7 && eOff > 0) out.push({ left: 60, top: 58, right: 120, bottom: 74, width: 60, height: 16 });
          if (eOff > 8) out.push({ left: 16, top: 88, right: 80, bottom: 104, width: 64, height: 16 });
          return out;
        },
      };
    },
  };
  const { CanvasExport: R10Export } = new Function(
    'document', 'Node', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${canvasExportSrc}\nreturn { CanvasExport };`,
  )(
    fakeDoc,
    { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    (el, pseudo) => pseudo === '::before'
      ? { content: 'none', display: 'none' }
      : {
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '400', fontSize: '13.5px', lineHeight: '22.41px',
        color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
        borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '0px',
        display: el === inlineWrap ? 'inline' : 'block', opacity: '1', getPropertyValue: () => '#0f172a',
      },
    { classList: { contains: () => false, remove() {}, toggle() {} } },
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }),
    () => ({ left: 0, top: 0, right: 240, bottom: 240, w: 240, h: 240 }),
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#fff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout,
    () => null,
    CanvasLayout.tree([nodeObj], []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    new Map([['n1', {
      element: cardEl, status: { hidden: true }, title: { hidden: true }, body: bodyEl,
      doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
    }]]),
    (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  );
  const r10Scene = R10Export.scene(['n1']);
  const r10Texts = r10Scene.shapes.filter((s) => s.type === 'text');
  expect(r10Texts.length).toBe(2);
  expect(r10Texts[0].x).toBe(60);
  expect(r10Texts[0].lines).toEqual(['LineOne']);
  expect(r10Texts[1].x).toBe(16);
  expect(r10Texts[1].lines).toEqual(['LineTwo']);
});

test('Round-12 (R12-F1..F5, R12-M1): leading-hyphen IDNs, Blink * (%2A) & IPv4-in-IPv6 leading-zero, grapheme-safe wrap, full-mode non-truncation, and openText customValidity reset', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const editSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/08-editing-and-search.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');

  // R12-F5: openText clears stale customValidity on rapid reopen
  expect(editSrc).toContain("textField.required = kind !== 'edge';\n  textField.setCustomValidity('');");

  // R12-M1, R12-F2, R14: leading-hyphen IDNs and '*' in userinfo/path/query/hash stay valid; '*'/'%2A'/'＊' in hostname and invalid IPv6 are rejected consistently across engines
  const { safeExternalUrl, cleanSourceUrl } = new Function(`${richSrc}\nreturn { safeExternalUrl, cleanSourceUrl };`)();
  for (const good of [
    'https://-bücher.example/',
    'https://xn---bcher-4ya.example/',
    'https://xn---bcher-kva.example/',
    'https://user*pass@example.com/a*b?q=*#s*',
    'https://[:1]@example.com/',
    'https://[1:]@example.com/',
    'https://[01.2]@example.com/',
    'https://x@[::1:]@example.com/',
    'https://[::ffff:192.0.2.01]@example.com/',
    'https://[:1]@[::1]/',
    'https://[::ffff:192.0.2.1]/',
    'https://[0001::1]/',
  ]) {
    expect(safeExternalUrl(good)).not.toBeNull();
    expect(cleanSourceUrl(good)).toBe(good);
  }
  for (const bad of [
    'https://xn---tda.example/',
    'https://xn---foo.example/',
    'https://[::ffff:192.0.2.01]/',
    'https://[::ffff:0177.0.0.1]/',
    'https://[::192.0.2.01]/',
    'https://a@b@[::ffff:192.0.2.01]/',
    'https://[:1]@[::ffff:192.0.2.01]/',
    'https://[:1]@[::1:]/',
    'https://[::1:]/',
    'https://[1::2:]/',
    'https://[:1]/',
    'https://foo*bar.example/',
    'https://foo%2abar.example/',
    'https://a\uFF0Ab.example/',
    'https://*bücher.example/',
    'https://foo*bücher.example/',
    'https://bücher*foo.example/',
    'https://bücher%2Afoo.example/',
    'https://xn--%2Abcher-95a.example/',
    'https://xn--foo%2Abcher-zhb.example/',
    'https://xn---bcher%2a-4ya.example/',
    'https://xn--bcher*foo-q9a.example/',
    'https://foo*.xn--mgbh0fb.example/',
    'https://foo%2A.xn--mgbh0fb.example/',
    'https://مثال*مثال.example/',
    'https://مثال%2Aمثال.example/',
    'https://xn--*-ymcbnc2mdbe.example/',
    'https://xn--%2A-ymcbnc2mdbe.example/',
  ]) {
    expect(safeExternalUrl(bad)).toBeNull();
    expect(cleanSourceUrl(bad)).toBe('');
  }
  // Simulate Blink encoding '*' to '%2A' and accepting '%20' in hostname
  const blinkUrl = function (raw) {
    const host = raw.replace(/^https?:\/\//i, '').split('/')[0].replace(/\*/g, '%2A').replace(/%2a/g, '%2A');
    return { protocol: 'https:', hostname: host, href: raw };
  };
  const { safeExternalUrl: blinkSafe } = new Function('URL', `${richSrc}\nreturn { safeExternalUrl };`)(blinkUrl);
  expect(blinkSafe('https://foo*bar.example/')).toBeNull();
  expect(blinkSafe('https://foo%2abar.example/')).toBeNull();
  expect(blinkSafe('https://foo%20bar.example/')).toBeNull();

  // R12-F3 & R12-F4: CanvasExport wrap keeps keycap 1️⃣ intact and does not truncate full-mode body text
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');
  const canvasExportSrc = exportSrc.slice(exportStart);
  const emojiText = '前缀1️⃣1️⃣1️⃣1️⃣1️⃣1️⃣1️⃣1️⃣1️⃣后面汉字再加一些文字';
  const cardEl = {
    hidden: false, dataset: { profile: 'full', tone: 'idea', detail: 'full' }, offsetWidth: 140, offsetHeight: 100,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 140, height: 100 }),
    querySelector: (sel) => sel === '.card-copy' ? { paddingBottom: '12px' } : null,
  };
  const bodyEl = {
    hidden: false, offsetLeft: 14, offsetTop: 32, offsetWidth: 112, offsetHeight: 44, offsetParent: cardEl,
    childNodes: [{ nodeType: 3, textContent: emojiText }],
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const nodeObj = { id: 'n1', x: 0, y: 0, w: 140, h: 100, tone: 'idea', title: 'E', body: emojiText };
  const currentBoard = { id: 'b1', name: 'R12Export', nodes: [nodeObj], edges: [], settings: CanvasData.newSettings() };
  const fakeCtx = {
    font: '', fillStyle: '',
    measureText: (t) => ({ width: [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(t))].length * 14 }),
  };
  const { CanvasExport: R12Export } = new Function(
    'document', 'Node', 'getComputedStyle', 'viewport', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${canvasExportSrc}\nreturn { CanvasExport };`,
  )(
    { documentElement: { dataset: { chrome: 'light' } }, createElement: () => ({ getContext: () => fakeCtx }) },
    { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    (_el, pseudo) => pseudo === '::before'
      ? { content: 'none', display: 'none' }
      : {
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '400', fontSize: '13.5px', lineHeight: '22px',
        color: '#0f172a', backgroundColor: '#ffffff', backgroundImage: 'none', borderTopColor: '#e2e8f0',
        borderTopLeftRadius: '12px', borderTopWidth: '1px', paddingBottom: '12px', paddingLeft: '0px', display: 'block', opacity: '1',
        getPropertyValue: () => '#0f172a',
      },
    { classList: { contains: () => false, remove() {}, toggle() {} } },
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    (n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }),
    () => ({ left: 0, top: 0, right: 140, bottom: 100, w: 140, h: 100 }),
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#fff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout,
    () => null,
    CanvasLayout.tree([nodeObj], []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    new Map([['n1', {
      element: cardEl, status: { hidden: true }, title: { hidden: true }, body: bodyEl,
      doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
    }]]),
    (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  );
  const fullScene = R12Export.scene(['n1']);
  const fullBody = fullScene.shapes.find((s) => s.type === 'text');
  expect(fullBody.lines.join('')).toBe(emojiText);
  expect(fullBody.lines.some((l) => l.includes('…'))).toBe(false);
  expect(fullBody.lines.some((l) => l.startsWith('\u20E3') || l.endsWith('1\uFE0F'))).toBe(false);

  // Summary mode still clips cleanly without splitting 1️⃣
  cardEl.dataset.detail = 'summary';
  const sumScene = R12Export.scene(['n1']);
  const sumBody = sumScene.shapes.find((s) => s.type === 'text');
  expect(sumBody.lines.length).toBeLessThanOrEqual(2);
  expect(sumBody.lines.at(-1).endsWith('…')).toBe(true);
  expect(sumBody.lines.some((l) => l.startsWith('\u20E3') || l.endsWith('1\uFE0F'))).toBe(false);
});

test('Round-16 (R16-F1..F3): reject percent/hex IPv6 literals, keep export zoom-invariant under CSS zoom, and linkify long Chinese-paren bodies in O(N)', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');

  // R16-F1: Simulate Blink accepting percent-encoded IPv6 and 0x hex IPv4-in-IPv6 octets
  const blinkIpv6Url = function (raw) {
    if (/^https:\/\/\[%3a%3a1\]\/$/i.test(raw)) return { protocol: 'https:', hostname: '[::1]', href: 'https://[::1]/' };
    if (/^https:\/\/(?:\[:1\]@)?\[::ffff:0x7f\.0\.0\.1\]\/$/i.test(raw)) return { protocol: 'https:', hostname: '[::ffff:7f00:1]', href: 'https://[::ffff:7f00:1]/' };
    if (/^https:\/\/\[::ffff:192\.0\.2\.%31\]\/$/i.test(raw)) return { protocol: 'https:', hostname: '[::ffff:c000:201]', href: 'https://[::ffff:c000:201]/' };
    return new URL(raw);
  };
  const { safeExternalUrl: blinkSafeIpv6 } = new Function('URL', `${richSrc}\nreturn { safeExternalUrl };`)(blinkIpv6Url);
  for (const badIpv6 of [
    'https://[%3a%3a1]/',
    'https://[::ffff:0x7f.0.0.1]/',
    'https://[::ffff:0X7F.0.0.1]/',
    'https://[::ffff:127.0.0.0x1]/',
    'https://[1:2:3:4:5:6:0x7f.0.0.1]/',
    'https://[:1]@[::ffff:0x7f.0.0.1]/',
    'https://[::ffff:192.0.2.%31]/',
  ]) {
    expect(blinkSafeIpv6(badIpv6)).toBeNull();
  }
  expect(blinkSafeIpv6('https://[::ffff:192.0.2.1]/')).not.toBeNull();
  expect(blinkSafeIpv6('https://[::ffff:0.0.0.0]/')).not.toBeNull();

  // R16-F2: CanvasExport.scene temporarily clears world.style.zoom and cached view.size before measuring, then restores both
  const exportStart = exportSrc.indexOf('const CanvasExport = (() => {');
  const canvasExportSrc = exportSrc.slice(exportStart);
  const fakeWorld = { style: { zoom: '1.5' } };
  const fakeCtx = { font: '', fillStyle: '', measureText: (t) => ({ width: [...String(t)].length * 10 }) };
  const titleText = '🚀项目进展与阶段复盘';
  const cardEl = {
    hidden: false, dataset: { profile: 'title', tone: 'topic', detail: 'full' },
    get offsetWidth() { return fakeWorld.style.zoom ? 140 : 240; },
    get offsetHeight() { return 48; },
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: fakeWorld.style.zoom ? 140 : 240, height: 48 }),
    querySelector: () => null,
  };
  const titleEl = {
    hidden: false, textContent: titleText, offsetLeft: 12, offsetTop: 10,
    get offsetWidth() { return fakeWorld.style.zoom ? 116 : 216; },
    offsetHeight: 28, offsetParent: cardEl,
  };
  const viewObj = {
    size: { w: 140, h: 48 }, // stale zoomed ResizeObserver cache
    element: cardEl, status: { hidden: true }, title: titleEl,
    body: { hidden: true, childNodes: [], querySelector: () => null, querySelectorAll: () => [] },
    doneToggle: { hidden: true }, meta: { hidden: true, children: [] }, cover: { hidden: true, querySelector: () => null },
  };
  const nodeObj = { id: 'z1', x: 0, y: 0, w: 140, h: 48, tone: 'topic', title: titleText, body: '' };
  const currentBoard = { id: 'b1', name: 'ZoomExport', nodes: [nodeObj], edges: [], settings: CanvasData.newSettings() };
  const cardIndexMap = new Map([['z1', viewObj]]);
  const { CanvasExport: ZoomExport } = new Function(
    'document', 'Node', 'getComputedStyle', 'viewport', 'world', 'board', 'displayedLayout', 'visibility', 'cardRect',
    'boundsOf', 'CanvasViews', 'CanvasLayout', 'matrixTrackAt', 'hierarchy', 'edgeStyle', 'branchEdgeCurve',
    'lineDashes', 'cardIndex', 'titleOf', 'clamp',
    `${canvasExportSrc}\nreturn { CanvasExport };`,
  )(
    { documentElement: { dataset: { chrome: 'light' } }, createElement: () => ({ getContext: () => fakeCtx }) },
    { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    (_el, pseudo) => pseudo === '::before'
      ? { content: 'none', display: 'none' }
      : {
        fontFamily: 'sans-serif', fontStyle: 'normal', fontWeight: '600', fontSize: '15px', lineHeight: '22px',
        color: '#ffffff', backgroundColor: '#0f2f2b', backgroundImage: 'none', borderTopColor: '#0f2f2b',
        borderTopLeftRadius: '24px', borderTopWidth: '0px', paddingBottom: '12px', paddingLeft: '0px', paddingRight: '0px', display: 'block', opacity: '1',
        getPropertyValue: () => '#0f172a',
      },
    { classList: { contains: () => false, remove() {}, toggle() {} } },
    fakeWorld,
    () => currentBoard,
    () => ({ options: currentBoard.settings.layout, guides: [] }),
    { hidden: new Set(), dimmed: new Set() },
    (n) => {
      const v = cardIndexMap.get(n.id);
      if (!v.size && v.element.offsetWidth) v.size = { w: v.element.offsetWidth, h: v.element.offsetHeight };
      return v.size ? { ...n, ...v.size } : n;
    },
    () => ({ left: 0, top: 0, right: 240, bottom: 48, w: 240, h: 48 }),
    { frameMetrics: { padX: 20, padTop: 16, padBottom: 18, minW: 120, minH: 90, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 }, frameLabelInk: () => '#fff', paddedBounds: () => null, orderedFrames: (e) => e, frameRect: () => null, isFocused: () => false },
    CanvasLayout,
    () => null,
    CanvasLayout.tree([nodeObj], []),
    () => ({ color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' }),
    branchEdgeCurve,
    { dashed: '7 5', dotted: '1 5' },
    cardIndexMap,
    (n) => n.title,
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  );
  const zoomScene = ZoomExport.scene(['z1']);
  const titleShape = zoomScene.shapes.find((s) => s.type === 'text');
  expect(titleShape.lines).toEqual([titleText]);
  expect(fakeWorld.style.zoom).toBe('1.5');
  expect(viewObj.size).toEqual({ w: 140, h: 48 });

  // R17-F1: Even after world.style.zoom is cleared (e.g. 1.5x -> 0.8x zoomTo), stale zoomed view.size is invalidated during export
  fakeWorld.style.zoom = '';
  viewObj.size = { w: 140, h: 48 };
  const afterZoomOutScene = ZoomExport.scene(['z1']);
  expect(afterZoomOutScene.shapes.find((s) => s.type === 'text').lines).toEqual([titleText]);
  expect(afterZoomOutScene.shapes.find((s) => s.type === 'rect').w).toBe(240);
  expect(viewObj.size).toEqual({ w: 140, h: 48 });

  // R16-F3 & R17-F2: Linear O(N) performance in appendLinkedText on 40KB CN-paren and 200KB repeated '[' before ']('
  const linkStart = renderSrc.indexOf('function trimBareUrlSuffix(');
  const linkEnd = renderSrc.indexOf('function renderPlainCardBody(');
  const { appendLinkedText } = new Function(
    'document',
    `${richSrc}\n${renderSrc.slice(linkStart, linkEnd)}\nreturn { appendLinkedText };`,
  )({
    createElement: (tag) => ({ tag, className: '', href: '', target: '', rel: '', textContent: '', setAttribute() {} }),
  });
  const longNoUrl = 'word '.repeat(8000) + '（说明）';
  const longWithUrl = 'word '.repeat(8000) + '（说明） 参考文档（https://example.com/doc）';
  const longBrackets = '[a'.repeat(100000) + '](';
  const t0 = performance.now();
  const out1 = [];
  appendLinkedText({ append: (...items) => out1.push(...items) }, longNoUrl);
  const out2 = [];
  appendLinkedText({ append: (...items) => out2.push(...items) }, longWithUrl);
  const out3 = [];
  appendLinkedText({ append: (...items) => out3.push(...items) }, longBrackets);
  const elapsedMs = performance.now() - t0;
  expect(elapsedMs).toBeLessThan(150);
  expect(out1).toEqual([longNoUrl]);
  expect(out2.some((x) => typeof x === 'object' && x.href === 'https://example.com/doc' && x.textContent === '参考文档 ↗')).toBe(true);
  expect(out3).toEqual([longBrackets]);

  // R18-F1: applyWorldTransform syncs changed card sizes and re-renders edges & frames immediately when leaving CSS crisp zoom
  const zoomStart = renderSrc.indexOf('const supportsCrispZoom');
  const zoomEnd = renderSrc.indexOf('function showBoardView()');
  const mockWorld = { style: { zoom: '', transform: '' } };
  const mockCardView = {
    size: { w: 240, h: 52 },
    element: { hidden: false, get offsetWidth() { return mockWorld.style.zoom ? 240 : 248; }, offsetHeight: 52 },
  };
  const mockCards = new Map([['pill1', mockCardView]]);
  const edgeCalls = [];
  const frameCalls = [];
  const cam = { x: 0, y: 0, scale: 1.5 };
  const { applyWorldTransform } = new Function(
    'CSS', 'camera', 'cameraAnim', 'nativeGesture', 'gesture', 'panInertiaFrame', 'world', 'cardIndex',
    'activeLayoutPositions', 'layoutDraft', 'activePositions', 'visibility', 'renderEdges', 'CanvasViews', 'viewportSize',
    'positionSelectionBar', 'positionSourcePopover', 'inlineEdit',
    `${renderSrc.slice(zoomStart, zoomEnd)}\nreturn { applyWorldTransform };`,
  )(
    { supports: () => true }, cam, null, null, null, 0, mockWorld, mockCards,
    null, null, () => null, { hidden: new Set() },
    (pos, dirty) => edgeCalls.push([...dirty]),
    { renderFrames: (pos, hidden) => frameCalls.push(hidden.size) },
    () => ({ width: 1200, height: 800 }),
    () => {}, () => {}, null,
  );
  // Enter 1.5x crisp zoom (settled) -> sizes match 240, no redundant edge/frame redraw
  applyWorldTransform(0, 0, true);
  expect(mockWorld.style.zoom).toBe('1.5');
  expect(edgeCalls).toEqual([]);
  // Leave 1.5x crisp zoom to 0.8x -> must update view.size to 248 and immediately redraw edges & frames
  cam.scale = 0.8;
  applyWorldTransform(0, 0, false);
  expect(mockWorld.style.zoom).toBe('');
  expect(mockCardView.size).toEqual({ w: 248, h: 52 });
  expect(edgeCalls).toEqual([['pill1']]);
  expect(frameCalls).toEqual([0]);
});

test('Board organization data model: CanvasData groups, settings round-trip, and legacy purity', () => {
  expect(CanvasData.GROUP_COLORS).toEqual(['#0f766e', '#4f46e5', '#d97706', '#2563eb', '#be185d', '#059669', '#7c3aed', '#475569']);
  const g1 = CanvasData.defaultGroups();
  const g2 = CanvasData.defaultGroups();
  expect(g1.map(g => g.id)).toEqual(['work-projects', 'work-thinking', 'personal']);
  g1[0].name = '已修改';
  expect(g2[0].name).toBe('工作项目');

  expect(CanvasData.newSettings()).toMatchObject({
    groupId: null,
    pinned: false,
    archived: false,
    lastOpenedAt: 0,
  });

  // Legacy workspace without groups keeps groups === [] (never silently injects defaults)
  const legacyRaw = JSON.stringify({
    version: 3,
    activeId: 'b1',
    boards: [
      { id: 'b1', name: '旧画布', view: null, nodes: [], edges: [], settings: { groupId: 'work-projects' } },
    ],
    themes: [],
  });
  const parsedLegacy = CanvasData.parse(legacyRaw);
  expect(parsedLegacy.groups).toEqual([]);
  expect(parsedLegacy.boards[0].settings.groupId).toBeNull();
  expect(parsedLegacy.boards[0].settings.pinned).toBe(false);
  expect(parsedLegacy.boards[0].settings.archived).toBe(false);
  expect(parsedLegacy.boards[0].settings.lastOpenedAt).toBe(0);

  // Full groups + invalid sanitization + dangling groupId cleanup + board org metadata
  const richWs = {
    version: 3,
    activeId: 'b1',
    groups: [
      { id: 'g1', name: '  项目A  ', color: '#4f46e5' },
      { id: 'g1', name: '重复ID应忽略', color: '#000000' },
      { id: 'bad id!', name: '非法ID', color: '#000000' },
      { id: 'empty-name', name: '   ', color: '#000000' },
      { id: 'g2', name: 'x'.repeat(55), color: 'not-a-color' },
    ],
    boards: [
      {
        id: 'b1',
        name: 'B1',
        view: null,
        nodes: [],
        edges: [],
        settings: { groupId: 'g1', pinned: true, archived: false, lastOpenedAt: 1700000000123.9 },
      },
      {
        id: 'b2',
        name: 'B2',
        view: null,
        nodes: [],
        edges: [],
        settings: { groupId: 'missing-group', pinned: 'yes', archived: true, lastOpenedAt: -10 },
      },
    ],
    themes: [],
  };
  const parsedRich = CanvasData.parse(JSON.stringify(richWs));
  expect(parsedRich.groups).toEqual([
    { id: 'g1', name: '项目A', color: '#4f46e5' },
    { id: 'g2', name: 'x'.repeat(40), color: '#0f766e' },
  ]);
  expect(parsedRich.boards[0].settings.groupId).toBe('g1');
  expect(parsedRich.boards[0].settings.pinned).toBe(true);
  expect(parsedRich.boards[0].settings.archived).toBe(false);
  expect(parsedRich.boards[0].settings.lastOpenedAt).toBe(1700000000123);
  expect(parsedRich.boards[1].settings.groupId).toBeNull();
  expect(parsedRich.boards[1].settings.pinned).toBe(false);
  expect(parsedRich.boards[1].settings.archived).toBe(true);
  expect(parsedRich.boards[1].settings.lastOpenedAt).toBe(0);
});

test('Group sync & import: mergeGroups collision remapping, contentOf groups tracking, saveConflictCopy, and undo org preservation', async () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const clipSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/10-clipboard.js', import.meta.url)), 'utf8');

  // 1. contentOf includes groups & excludes view
  const contentLine = syncSrc.slice(syncSrc.indexOf('const contentOf ='), syncSrc.indexOf('const dirty ='));
  const { contentOf } = new Function(`${contentLine}\nreturn { contentOf };`)();
  const sA = { boards: [{ id: 'b1', name: 'A', view: { x: 1, y: 2, scale: 1 } }], themes: [], groups: [{ id: 'g1', name: 'G', color: '#0f766e' }] };
  const sB = { boards: [{ id: 'b1', name: 'A', view: { x: 9, y: 9, scale: 2 } }], themes: [], groups: [{ id: 'g1', name: 'G', color: '#0f766e' }] };
  const sC = { boards: [{ id: 'b1', name: 'A', view: { x: 1, y: 2, scale: 1 } }], themes: [], groups: [{ id: 'g1', name: 'G2', color: '#0f766e' }] };
  expect(contentOf(sA)).toBe(contentOf(sB));
  expect(contentOf(sA)).not.toBe(contentOf(sC));

  // 2. mergeGroups + importFile remap colliding group IDs while keeping identical groups deduplicated
  const mergeStart = clipSrc.indexOf('function mergeThemes(');
  const mergeEnd = clipSrc.indexOf('function formatNodesAsMarkdown(');
  const importStart = clipSrc.indexOf('async function importFile(');
  let uidSeq = 1;
  const ws = {
    version: 3,
    activeId: 'b1',
    groups: [
      { id: 'same-id', name: '相同分组', color: '#0f766e' },
      { id: 'collide-id', name: '本地工作', color: '#4f46e5' },
    ],
    themes: [],
    boards: [{ id: 'b1', name: '主画布', view: null, nodes: [], edges: [], settings: CanvasData.newSettings() }],
  };
  const { mergeGroups, remapImportedBoards, importFile } = new Function(
    'workspace', 'CanvasData', 'sliceChars', 'invalidateCrossBoardUndo', 'switchBoard', 'toast',
    `${clipSrc.slice(mergeStart, mergeEnd)}\n${clipSrc.slice(importStart)}\nreturn { mergeGroups, remapImportedBoards, importFile };`,
  )(
    ws,
    { ...CanvasData, uid: () => 'uid-' + (uidSeq++) },
    sliceChars,
    () => {},
    id => { ws.activeId = id; },
    () => {},
  );

  const importPayload = {
    version: 3,
    activeId: 'imp-1',
    groups: [
      { id: 'same-id', name: '相同分组', color: '#0f766e' },
      { id: 'collide-id', name: '导入工作', color: '#d97706' },
      { id: 'fresh-id', name: '全新分组', color: '#2563eb' },
    ],
    themes: [],
    boards: [
      { id: 'imp-1', name: '导入1', view: null, nodes: [], edges: [], settings: { groupId: 'collide-id' } },
      { id: 'imp-2', name: '导入2', view: null, nodes: [], edges: [], settings: { groupId: 'same-id' } },
      { id: 'imp-3', name: '导入3', view: null, nodes: [], edges: [], settings: { groupId: 'fresh-id' } },
    ],
  };
  await importFile({ text: async () => JSON.stringify(importPayload) });
  expect(ws.groups.length).toBe(4);
  const remappedGroup = ws.groups.find(g => g.name === '导入工作（导入）');
  expect(remappedGroup).toBeDefined();
  expect(remappedGroup.id).not.toBe('collide-id');
  expect(ws.boards.find(b => b.name === '导入1').settings.groupId).toBe(remappedGroup.id);
  expect(ws.boards.find(b => b.name === '导入2').settings.groupId).toBe('same-id');
  expect(ws.boards.find(b => b.name === '导入3').settings.groupId).toBe('fresh-id');
  expect(mergeGroups).toBeTypeOf('function');

  // 3. saveConflictCopy merges groups and remaps colliding groupIds, and clears dangling groupIds when remote deleted a group
  const conflictStart = syncSrc.indexOf('async function saveConflictCopy(');
  const conflictEnd = syncSrc.indexOf('function save(');
  const syncWs = {
    version: 3,
    activeId: 'local-b',
    groups: [
      { id: 'g-collide', name: '本地修改后分组', color: '#be185d' },
    ],
    themes: [],
    boards: [
      { id: 'local-b', name: '草稿改', view: null, nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g-collide' } },
    ],
  };
  let seq2 = 10;
  const syncLast = JSON.stringify({
    boards: [
      { id: 'local-b', name: '草稿', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g-collide' } },
    ],
    themes: [],
    groups: [{ id: 'g-collide', name: '原始分组', color: '#4f46e5' }],
  });
  const makeSaveConflictRunner = (wsRef, lastStr, adoptFn) => {
    const mockUid = () => 'b-' + (seq2++);
    const localMergeGroups = incoming => {
      const byId = new Map(wsRef.groups.map(item => [item.id, item]));
      const idMap = new Map();
      for (const group of incoming) {
        const existing = byId.get(group.id);
        if (existing && existing.name === group.name && existing.color === group.color) {
          idMap.set(group.id, existing.id);
          continue;
        }
        const entry = existing ? { ...group, id: 'c-' + (seq2++), name: group.name + '（导入）' } : { ...group };
        wsRef.groups.push(entry);
        byId.set(entry.id, entry);
        idMap.set(group.id, entry.id);
      }
      return idMap;
    };
    const { remapImportedBoards: localRemap } = new Function(
      'workspace', 'CanvasData', 'sliceChars',
      `${clipSrc.slice(mergeStart, mergeEnd)}\nreturn { remapImportedBoards };`,
    )(wsRef, { ...CanvasData, uid: mockUid }, sliceChars);
    return new Function(
      'unresolved', 'polling', 'controls', 'readShared', 'lastSyncedContent', 'contentOf', 'workspace',
      'adoptShared', 'mergeThemes', 'mergeGroups', 'remapImportedBoards', 'CanvasData', 'render', 'showBoardView', 'save', 'handleSyncFailure', 'handleSyncConflict',
      `${syncSrc.slice(conflictStart, conflictEnd)}\nreturn { saveConflictCopy };`,
    )(
      true, false, { 'sync-copy': { disabled: false } },
      async () => ({ revision: 'r2', json: '{}' }),
      lastStr,
      contentOf,
      wsRef,
      adoptFn,
      () => {},
      localMergeGroups,
      localRemap,
      { ...CanvasData, uid: mockUid },
      () => {}, () => {}, async () => true, () => {}, () => {},
    );
  };

  await makeSaveConflictRunner(syncWs, syncLast, () => {
    syncWs.groups = [{ id: 'g-collide', name: '远端版本分组', color: '#0f766e' }];
    syncWs.boards = [{ id: 'remote-b', name: '远端画布', view: null, nodes: [], edges: [], settings: CanvasData.newSettings() }];
    syncWs.activeId = 'remote-b';
  }).saveConflictCopy();
  const conflictGroup = syncWs.groups.find(g => g.name === '本地修改后分组（导入）');
  expect(conflictGroup).toBeDefined();
  const copy1 = syncWs.boards.find(b => b.name === '草稿改（同步草稿）');
  expect(copy1.settings.groupId).toBe(conflictGroup.id);

  // When groups didn't change locally vs lastSyncedContent, but remote deleted the group, copied board clears dangling groupId
  const syncWs2 = {
    version: 3,
    activeId: 'local-b2',
    groups: [{ id: 'g-gone', name: '远端已删分组', color: '#059669' }],
    themes: [],
    boards: [{ id: 'local-b2', name: '本地改', view: null, nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g-gone' } }],
  };
  const syncLast2 = JSON.stringify({
    boards: [{ id: 'local-b2', name: '原始', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g-gone' } }],
    themes: [],
    groups: [{ id: 'g-gone', name: '远端已删分组', color: '#059669' }],
  });
  await makeSaveConflictRunner(syncWs2, syncLast2, () => {
    syncWs2.groups = [];
    syncWs2.boards = [{ id: 'remote-b2', name: '远端画布', view: null, nodes: [], edges: [], settings: CanvasData.newSettings() }];
    syncWs2.activeId = 'remote-b2';
  }).saveConflictCopy();
  const copy2 = syncWs2.boards.find(b => b.name === '本地改（同步草稿）');
  expect(copy2.settings.groupId).toBeNull();

  // 4. undoRedo preserves live board organization metadata (groupId, pinned, archived, lastOpenedAt)
  const undoStart = syncSrc.indexOf('function undoRedo(');
  const undoEnd = syncSrc.indexOf('function applyChange(');
  const undoHistory = new Map([
    ['b1', {
      past: [{ name: '旧名称', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: null, pinned: false, archived: false, lastOpenedAt: 1 } }],
      future: [],
    }],
  ]);
  const undoWs = {
    activeId: 'b1',
    groups: [{ id: 'g1', name: 'G1', color: '#0f766e' }],
    themes: [],
    boards: [{
      id: 'b1', name: '新名称', nodes: [{ id: 'n1' }], edges: [],
      settings: { ...CanvasData.newSettings(), parentId: null, groupId: 'g1', pinned: true, archived: false, lastOpenedAt: 99999 },
    }],
  };
  const { undoRedo } = new Function(
    'inlineEdit', 'gesture', 'layoutDraft', 'selectedBoardHistory', 'snapshot', 'workspace',
    'invalidateCrossBoardUndo', 'CanvasViews', 'noSelection', 'selection', 'linkSource', 'render',
    'showBoardView', 'save', 'focusCanvas', 'capturePositions', 'board', 'sanitizeBoardLinks',
    'animatePositions', 'animateCamera',
    `${syncSrc.slice(undoStart, undoEnd)}\nreturn { undoRedo };`,
  )(
    null, null, null, () => undoHistory.get('b1'), () => ({}), undoWs,
    () => {}, { reset() {} }, () => ({ kind: 'cards', ids: new Set() }), { kind: 'cards', ids: new Set() }, null,
    () => {}, () => {}, () => {}, () => {}, () => new Map(), () => undoWs.boards[0], () => {}, () => {}, () => {},
  );
  undoRedo('undo');
  expect(undoWs.boards[0].settings.groupId).toBe('g1');
  expect(undoWs.boards[0].settings.pinned).toBe(true);
  expect(undoWs.boards[0].settings.lastOpenedAt).toBe(99999);
});

test('CanvasOrg & paintBoardPreview: filtering, counts, hierarchy, pin/archive guards, group CRUD, duplicateBoard, and 947-card LOD paintBoardPreview', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const layoutSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/04-layout.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const orgSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/12-board-org.js', import.meta.url)), 'utf8');
  const { CanvasLayout } = new Function(`${layoutSrc}\nreturn { CanvasLayout };`)();

  const store = new Map();
  const mockStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };
  let libUid = 1;
  const toasts = [];
  const switched = [];
  const silentActivated = [];
  const ws = {
    version: 3,
    activeId: 'b1',
    groups: [
      { id: 'g1', name: '工作项目', color: '#0f766e' },
      { id: 'g2', name: '思考与方法', color: '#4f46e5' },
    ],
    themes: [],
    boards: [
      { id: 'b1', name: '路线图', view: { x: 10, y: 20, scale: 1.5 }, nodes: [{ id: 'n1', x: 0, y: 0, w: 200, h: 100, tone: 'topic', subBoardId: 'b2' }], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g1', pinned: true, lastOpenedAt: 500 } },
      { id: 'b2', name: '子图', view: null, nodes: [], edges: [], settings: { ...CanvasData.newSettings(), parentId: 'b1', groupId: 'g1', pinned: false, lastOpenedAt: 200 } },
      { id: 'b3', name: '未分组笔记', view: null, nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: null, pinned: false, lastOpenedAt: 0 } },
      { id: 'b4', name: '旧归档', view: null, nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g2', pinned: true, archived: true, lastOpenedAt: 900 } },
    ],
  };
  const { CanvasOrg } = new Function(
    'localStorage', 'workspace', 'CanvasData', 'render', 'save', 'toast', 'switchBoard',
    'activateBoardInPlace', 'invalidateCrossBoardUndo', 'h', 'svgIcon',
    `${richSrc}\n${orgSrc}\nreturn { CanvasOrg };`,
  )(
    mockStorage,
    ws,
    { ...CanvasData, uid: () => 'lib-uid-' + (libUid++) },
    () => {},
    () => {},
    (msg, kind) => toasts.push({ msg, kind }),
    id => { ws.activeId = id; switched.push(id); },
    id => { ws.activeId = id; silentActivated.push(id); },
    () => {},
    () => ({}),
    () => ({}),
  );

  // Counts & Filtering
  expect(CanvasOrg.summarizeWorkspace(ws, ['b2', 'b1']).counts).toMatchObject({
    all: 3, pinned: 1, ungrouped: 1, archived: 1,
  });
  expect(CanvasOrg.filterBoards(ws, 'all', '').map(b => b.id)).toEqual(['b1', 'b2', 'b3']);
  expect(CanvasOrg.filterBoards(ws, 'g1', '').map(b => b.id)).toEqual(['b1', 'b2']);
  expect(CanvasOrg.filterBoards(ws, 'ungrouped', '').map(b => b.id)).toEqual(['b3']);
  expect(CanvasOrg.filterBoards(ws, 'pinned', '').map(b => b.id)).toEqual(['b1']);
  expect(CanvasOrg.filterBoards(ws, 'archived', '').map(b => b.id)).toEqual(['b4']);
  expect(CanvasOrg.filterBoards(ws, 'recent', '', ['b2', 'b1']).map(b => b.id)).toEqual(['b2', 'b1']);
  expect(CanvasOrg.filterBoards(ws, 'all', '笔记').map(b => b.id)).toEqual(['b3']);

  // Hierarchy order preserves parent -> child and safely handles cycles
  const ordered = CanvasOrg.hierarchyOrder([ws.boards[1], ws.boards[0]]);
  expect(ordered.map(o => [o.item.id, o.depth])).toEqual([['b1', 0], ['b2', 1]]);

  // duplicateBoard invariants
  const dup = CanvasOrg.duplicateBoard('b1');
  expect(dup.id).not.toBe('b1');
  expect(dup.name).toBe('路线图（副本）');
  expect(dup.view).toBeNull();
  expect(dup.settings.parentId).toBeNull();
  expect(dup.settings.groupId).toBe('g1');
  expect(dup.settings.archived).toBe(false);
  expect(dup.settings.pinned).toBe(false);
  expect(dup.nodes[0].subBoardId).toBeUndefined();
  const dup2 = CanvasOrg.duplicateBoard('b1');
  expect(dup2.name).toBe('路线图（副本） (2)');

  // Pin & Group CRUD & Delete group orphan clearing
  expect(CanvasOrg.togglePin('b3')).toBe(true);
  expect(ws.boards.find(b => b.id === 'b3').settings.pinned).toBe(true);
  const gNew = CanvasOrg.createGroup('  新研究空间  ', '#2563eb');
  expect(gNew.name).toBe('新研究空间');
  expect(CanvasOrg.assignGroup('b3', gNew.id)).toBe(true);
  expect(ws.boards.find(b => b.id === 'b3').settings.groupId).toBe(gNew.id);
  expect(CanvasOrg.updateGroup(gNew.id, { name: '研究空间v2', color: '#be185d' })).toBe(true);
  expect(ws.groups.find(g => g.id === gNew.id)).toMatchObject({ name: '研究空间v2', color: '#be185d' });
  expect(CanvasOrg.deleteGroup(gNew.id)).toBe(true);
  expect(ws.boards.find(b => b.id === 'b3').settings.groupId).toBeNull();

  // Archive active board auto-switches fallback, and last active board cannot be archived
  expect(CanvasOrg.toggleArchive('b1')).toBe(true);
  expect(ws.boards.find(b => b.id === 'b1').settings.archived).toBe(true);
  expect(silentActivated.length).toBe(1);
  expect(ws.activeId).not.toBe('b1');
  // Archive remaining down to 1 active board, then verify guard refuses archiving last active board
  for (const b of ws.boards) {
    if (b.id !== ws.activeId && !b.settings.archived) CanvasOrg.toggleArchive(b.id);
  }
  expect(CanvasOrg.toggleArchive(ws.activeId)).toBe(false);
  expect(toasts.at(-1).kind).toBe('error');

  // paintBoardPreview renders non-active board + applies LOD on 947-card board
  const previewStart = renderSrc.indexOf('function mixHex(');
  const previewMidEnd = renderSrc.indexOf('function paintAppearance(');
  const sceneStart = renderSrc.indexOf('function rectBounds(');
  const sceneEnd = renderSrc.indexOf('function paintMap(');
  const bigNodes = Array.from({ length: 947 }, (_, i) => ({
    id: 'n' + i, x: (i % 30) * 300, y: Math.floor(i / 30) * 160, w: 240, h: 110, tone: i === 0 ? 'topic' : 'idea',
  }));
  const bigEdges = [
    ...Array.from({ length: 946 }, (_, i) => ({ id: 'eb' + i, from: 'n0', to: 'n' + (i + 1), kind: 'branch', label: '' })),
    { id: 'el1', from: 'n1', to: 'n2', kind: 'link', label: '' },
  ];
  const smallBoard = { id: 'small', name: 'Small', nodes: bigNodes.slice(0, 4), edges: bigEdges.slice(0, 3), settings: CanvasData.newSettings() };
  const bigBoard = { id: 'big', name: 'Big', nodes: bigNodes, edges: bigEdges, settings: CanvasData.newSettings() };

  const stats = { roundRects: 0, fillRects: 0, lineTos: 0 };
  const mockCtx = {
    fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1,
    setTransform() {}, scale() {}, clearRect() {}, beginPath() {}, moveTo() {}, stroke() {}, fill() {},
    setLineDash() {},
    lineTo() { stats.lineTos++; },
    rect() {},
    roundRect() { stats.roundRects++; },
    fillRect() { stats.fillRects++; },
    strokeRect() {},
  };
  const mockCanvas = { width: 0, height: 0, clientWidth: 220, clientHeight: 138, getContext: () => mockCtx };
  const { paintBoardPreview } = new Function(
    'clamp', 'CanvasData', 'CanvasLayout', 'CanvasViews', 'board', 'window', 'selection', 'nodeDepths', 'inheritedBranches',
    `${renderSrc.slice(previewStart, previewMidEnd)}\n${renderSrc.slice(sceneStart, sceneEnd)}\nreturn { paintBoardPreview };`,
  )(
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    CanvasData,
    CanvasLayout,
    { paddedBounds: () => null, unionBox: (a, b) => a || b, orderedFrames: entries => entries },
    () => smallBoard,
    { devicePixelRatio: 2 },
    { kind: 'cards', ids: new Set() },
    new Map(),
    new Map(),
  );

  // Small board uses roundRect
  paintBoardPreview(mockCanvas, smallBoard, { width: 220, height: 138 });
  expect(stats.roundRects).toBe(4);

  // 947-card board triggers LOD: skips roundRect for cards & skips 'link' edge, draws via fillRect rapidly
  stats.roundRects = 0;
  stats.fillRects = 0;
  stats.lineTos = 0;
  const t0 = performance.now();
  paintBoardPreview(mockCanvas, bigBoard, { width: 220, height: 138 });
  const elapsed = performance.now() - t0;
  expect(stats.roundRects).toBe(0);
  expect(stats.fillRects).toBe(948); // 1 background + 947 cards
  expect(stats.lineTos).toBe(946); // link edge skipped in LOD
  expect(elapsed).toBeLessThan(100);
});

function createMockDom() {
  const byId = new Map();
  const makeClassList = el => ({
    contains: cls => (el.className || '').split(/\s+/).includes(cls),
    add: (...cls) => {
      const set = new Set((el.className || '').split(/\s+/).filter(Boolean));
      for (const c of cls) set.add(c);
      el.className = [...set].join(' ');
    },
    remove: (...cls) => {
      const drop = new Set(cls);
      el.className = (el.className || '').split(/\s+/).filter(c => c && !drop.has(c)).join(' ');
    },
    toggle: (cls, force) => {
      const has = (el.className || '').split(/\s+/).includes(cls);
      const next = force === undefined ? !has : !!force;
      if (next) makeClassList(el).add(cls);
      else makeClassList(el).remove(cls);
      return next;
    },
  });

  function matchSimple(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    sel = sel.trim();
    if (!sel) return false;
    const parts = sel.split(/\s+/);
    if (parts.length > 1) {
      if (!matchCompound(el, parts.at(-1))) return false;
      let idx = parts.length - 2;
      let cur = el.parentNode;
      while (cur && idx >= 0) {
        if (matchCompound(cur, parts[idx])) idx--;
        cur = cur.parentNode;
      }
      return idx < 0;
    }
    return matchCompound(el, sel);
  }

  function matchCompound(el, token) {
    if (!el || el.nodeType !== 1) return false;
    if (token.startsWith('#')) {
      const rest = token.slice(1).split('.');
      return el.id === rest[0] && rest.slice(1).every(c => el.classList.contains(c));
    }
    const bracketMatch = token.match(/^([^[]*)(\[.+)$/);
    let base = bracketMatch ? bracketMatch[1] : token;
    const attrStr = bracketMatch ? bracketMatch[2] : '';
    if (base) {
      const dotIdx = base.indexOf('.');
      if (dotIdx >= 0) {
        const tag = base.slice(0, dotIdx);
        const classes = base.slice(dotIdx + 1).split('.').filter(Boolean);
        if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
        if (!classes.every(c => el.classList.contains(c))) return false;
      } else if (base !== '*' && el.tagName.toLowerCase() !== base.toLowerCase()) {
        return false;
      }
    }
    if (attrStr) {
      for (const m of attrStr.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)) {
        const key = m[1];
        const expected = m[2];
        let val;
        if (key.startsWith('data-')) {
          const dk = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          val = el.dataset[dk];
        } else {
          val = el.attrs[key];
        }
        if (expected === undefined ? val === undefined : val !== expected) return false;
      }
    }
    return true;
  }

  function matchesAny(el, selector) {
    return selector.split(',').some(part => matchSimple(el, part));
  }

  class MockElement {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this._id = '';
      this.className = '';
      this.attrs = {};
      this.dataset = {};
      this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
      this.children = [];
      this.parentNode = null;
      this.hidden = false;
      this.inert = false;
      this.disabled = false;
      this.value = '';
      this._textContent = '';
      this.listeners = new Map();
      this.rect = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
      this.focusCount = 0;
      this.classList = makeClassList(this);
    }
    set id(v) {
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
      this._id = v;
      if (v) byId.set(v, this);
    }
    get id() { return this._id; }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    get textContent() {
      if (this.children.length) return this.children.map(c => (typeof c === 'string' ? c : c.textContent)).join('');
      return this._textContent;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs || (k.startsWith('data-') && k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()) in this.dataset); }
    append(...nodes) {
      for (const n of nodes) {
        if (n == null) continue;
        if (typeof n === 'string') this.children.push(n);
        else { n.parentNode = this; this.children.push(n); }
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this._textContent = '';
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesAny(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const ch of node.children || []) {
          if (typeof ch === 'string') continue;
          if (matchesAny(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      if (event.defaultPrevented === undefined) event.defaultPrevented = false;
      if (!event.preventDefault) event.preventDefault = () => { event.defaultPrevented = true; };
      if (!event.stopPropagation) event.stopPropagation = () => { event._stopped = true; };
      let cur = this;
      while (cur && !event._stopped) {
        for (const fn of cur.listeners?.get(event.type) || []) fn(event);
        cur = event.bubbles === false ? null : cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    getBoundingClientRect() { return this.rect; }
    scrollIntoView() {}
    focus() { this.focusCount++; doc.activeElement = this; }
    select() {}
  }

  const root = new MockElement('body');
  const doc = {
    documentElement: new MockElement('html'),
    body: root,
    activeElement: root,
    createElement: tag => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    querySelector: sel => {
      if (sel.startsWith('#') && !/[\s.\[]/.test(sel.slice(1))) return byId.get(sel.slice(1)) || null;
      return root.querySelector(sel);
    },
    querySelectorAll: sel => root.querySelectorAll(sel),
  };
  return { doc, MockElement, byId };
}

test('P1 #2, #5c & P2 #9: CanvasBoardMenu focus restore, no duplicate pinned rows, archived active board, and popover keystroke guard', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const orgSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/12-board-org.js', import.meta.url)), 'utf8');
  const menuSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/13-board-menu.js', import.meta.url)), 'utf8');
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');

  const domHelpers = syncSrc.slice(syncSrc.indexOf('const icon ='), syncSrc.indexOf('function createToneSwatch('));
  const { doc, MockElement } = createMockDom();
  const makeEl = (tag, id, cls) => {
    const el = new MockElement(tag);
    if (id) el.id = id;
    if (cls) el.className = cls;
    return el;
  };

  const boardMenu = makeEl('section', 'board-menu', 'popover board-menu');
  const filterInput = makeEl('input', 'board-menu-filter');
  const pillsEl = makeEl('div', 'board-menu-pills');
  const listEl = makeEl('div', 'board-list');
  const archivedHint = makeEl('span', 'board-menu-archived-hint');
  boardMenu.append(filterInput, pillsEl, listEl, archivedHint);
  doc.body.append(boardMenu);

  const ws = {
    version: 3,
    activeId: 'b2',
    groups: [
      { id: 'g1', name: '工作', color: '#0f766e' },
      { id: 'g2', name: '个人', color: '#d97706' },
      { id: 'g3', name: '全置顶组', color: '#4f46e5' },
    ],
    themes: [],
    boards: [
      { id: 'b1', name: '置顶工作', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g1', pinned: true } },
      { id: 'b2', name: '普通工作', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g1', pinned: false } },
      { id: 'b3', name: '置顶未分组', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: null, pinned: true } },
      { id: 'b4', name: '普通个人', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g2', pinned: false } },
      { id: 'b5', name: '唯独置顶', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g3', pinned: true } },
    ],
  };

  let currentOpenPopover = 'boards';
  const store = new Map();
  const env = {
    Element: MockElement,
    document: doc,
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    $: sel => doc.querySelector(sel),
    svgNS: 'http://www.w3.org/2000/svg',
    workspace: ws,
    CanvasData,
    render: () => { env.CanvasBoardMenu?.refresh(); },
    save: () => {},
    toast: () => {},
    switchBoard: id => { ws.activeId = id; },
    activateBoardInPlace: id => { ws.activeId = id; },
    invalidateCrossBoardUndo: () => {},
    get openPopover() { return currentOpenPopover; },
  };

  const { CanvasOrg, CanvasBoardMenu } = new Function(
    'env',
    `with (env) {\n${richSrc}\n${domHelpers}\n${orgSrc}\n${menuSrc}\nreturn { CanvasOrg, CanvasBoardMenu };\n}`,
  )(env);
  env.CanvasOrg = CanvasOrg;
  env.CanvasBoardMenu = CanvasBoardMenu;

  CanvasBoardMenu.mount();
  CanvasBoardMenu.open();

  // P2 #9: Every board appears at most once in 全部 view, g3 empty section is omitted, and clicking g3 pill shows b5
  const optionIds = listEl.querySelectorAll('[role="option"]').map(el => el.dataset.board);
  expect(optionIds.length).toBe(5);
  expect(new Set(optionIds).size).toBe(5);
  const sectionKeys = listEl.querySelectorAll('[data-menu-section]').map(el => el.dataset.menuSection);
  expect(sectionKeys).toEqual(['__pinned__', 'g1', 'g2']);

  // P1 #2: Clicking scope pill, section header, and pin button ALWAYS restores focus to #board-menu-filter
  const g3Pill = pillsEl.querySelector('[data-menu-scope="g3"]');
  doc.activeElement = g3Pill;
  g3Pill.dispatchEvent({ type: 'click', target: g3Pill, bubbles: true });
  expect(listEl.querySelectorAll('[role="option"]').map(el => el.dataset.board)).toEqual(['b5']);
  expect(doc.activeElement).toBe(filterInput);

  const allPill = pillsEl.querySelector('[data-menu-scope="all"]');
  allPill.dispatchEvent({ type: 'click', target: allPill, bubbles: true });
  expect(doc.activeElement).toBe(filterInput);

  const sectionBtn = listEl.querySelector('[data-menu-section="g1"]');
  doc.activeElement = sectionBtn;
  sectionBtn.dispatchEvent({ type: 'click', target: sectionBtn, bubbles: true });
  expect(doc.activeElement).toBe(filterInput);
  // Re-expand g1
  listEl.querySelector('[data-menu-section="g1"]').dispatchEvent({ type: 'click', target: listEl.querySelector('[data-menu-section="g1"]'), bubbles: true });

  const pinBtn = listEl.querySelector('[data-menu-pin="b2"]');
  doc.activeElement = pinBtn;
  pinBtn.dispatchEvent({ type: 'click', target: pinBtn, bubbles: true });
  expect(ws.boards.find(b => b.id === 'b2').settings.pinned).toBe(true);
  expect(doc.activeElement).toBe(filterInput);

  // P1 #5c: If active board is archived, Scheme 1 shows it under 当前（已归档） at top
  ws.boards.find(b => b.id === 'b2').settings.archived = true;
  CanvasBoardMenu.open();
  const topSections = listEl.querySelectorAll('[data-menu-section]').map(el => el.dataset.menuSection);
  expect(topSections[0]).toBe('__active_archived__');
  expect(listEl.querySelectorAll('[role="option"]')[0].dataset.board).toBe('b2');
  filterInput.value = '没有这个画布';
  filterInput.dispatchEvent({ type: 'input', target: filterInput, bubbles: false });
  expect(listEl.querySelectorAll('[role="option"]').length).toBe(0);

  // P1 #2: Canvas keystroke leak guard in 11-input-and-startup.js blocks shortcuts when openPopover is 'boards' or 'files'
  const kStart = inputSrc.indexOf("document.addEventListener('keydown', event => {");
  const kEnd = inputSrc.indexOf('\nfunction releaseSpace()', kStart);
  let keyListener = null;
  let canvasTriggered = 0;
  let closePopCalled = 0;
  const keyEnv = {
    document: { addEventListener: (type, fn) => { if (type === 'keydown') keyListener = fn; }, activeElement: doc.body },
    dialogOpen: () => false,
    CanvasLibrary: { isOpen: () => false },
    gesture: null,
    contextMenu: { hidden: true },
    inlineEdit: null,
    openSourceCardId: null,
    get openPopover() { return currentOpenPopover; },
    openSelectionSubPopover: null,
    layoutDraft: null,
    isTextInputEl: () => false,
    closePopover: () => { closePopCalled++; currentOpenPopover = null; },
    focusCanvas: () => {},
    noteIds: () => ['c1'],
    chosenCard: () => ({ id: 'c1' }),
    chosenEdge: () => null,
    toneByKey: new Map([['1', 'topic']]),
    setNodesTone: () => { canvasTriggered++; },
    nudge: () => { canvasTriggered++; },
    navigateSelection: () => { canvasTriggered++; },
    addBranch: () => { canvasTriggered++; },
    editSelection: () => { canvasTriggered++; },
    removeSelected: () => { canvasTriggered++; },
    openInline: () => { canvasTriggered++; },
    blankCard: () => ({}),
    dismissIdleTip: () => {},
    paintMode: () => {},
    spaceHeld: false,
    action: {
      'mode-select': () => { canvasTriggered++; },
      'mode-hand': () => { canvasTriggered++; },
      'mode-link': () => { canvasTriggered++; },
      fit: () => { canvasTriggered++; },
      'toggle-map': () => { canvasTriggered++; },
      'zoom-in': () => { canvasTriggered++; },
      'zoom-out': () => { canvasTriggered++; },
      'zoom-reset': () => { canvasTriggered++; },
    },
    $: () => ({ hidden: true }),
    undoRedo: () => { canvasTriggered++; },
    download: () => { canvasTriggered++; },
    copySelectionAsMarkdown: () => { canvasTriggered++; },
    copySelectionToClipboard: () => { canvasTriggered++; },
    hasSelectedText: () => false,
    board: () => ({ nodes: [] }),
    visibility: { hidden: new Set() },
  };
  new Function('env', `with (env) {\n${inputSrc.slice(kStart, kEnd)}\n}`)(keyEnv);

  for (const popName of ['boards', 'files']) {
    currentOpenPopover = popName;
    for (const key of ['n', 'e', 'c', 'f', 'm', 'Delete', 'Backspace', 'Tab', 'Enter', 'ArrowDown', '1', ' ']) {
      const ev = {
        key,
        code: key === ' ' ? 'Space' : key,
        defaultPrevented: false,
        isComposing: false,
        keyCode: 0,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        target: boardMenu,
        preventDefault() { this.defaultPrevented = true; },
      };
      keyListener(ev);
    }
    expect(canvasTriggered).toBe(0);
    expect(keyEnv.spaceHeld).toBe(false);
  }
  const escEv = { key: 'Escape', code: 'Escape', defaultPrevented: false, isComposing: false, keyCode: 0, target: boardMenu, preventDefault() { this.defaultPrevented = true; } };
  keyListener(escEv);
  expect(closePopCalled).toBe(1);
});

test('P1 #3: All org mutations and non-active board-rename invalidate cross-board undo snapshots', () => {
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const editSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/08-editing-and-search.js', import.meta.url)), 'utf8');
  const orgSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/12-board-org.js', import.meta.url)), 'utf8');

  const histStart = syncSrc.indexOf('function selectedBoardHistory(');
  const histEnd = syncSrc.indexOf('function scrubDeletedBoardFromHistory(');
  const undoStart = syncSrc.indexOf('function undoRedo(');
  const undoEnd = syncSrc.indexOf('function applyChange(');
  const commitStart = editSrc.indexOf('function commitText(');
  const commitEnd = editSrc.indexOf('\nfunction deleteBoard(', commitStart);

  let uidSeq = 1;
  const ws = {
    version: 3,
    activeId: 'b2',
    groups: [],
    themes: [],
    boards: [
      { id: 'b1', name: '画布1', view: null, nodes: [], edges: [], settings: CanvasData.newSettings() },
      { id: 'b2', name: '画布2', view: null, nodes: [], edges: [], settings: CanvasData.newSettings() },
    ],
  };
  const textField = { value: '画布1新名', setCustomValidity() {}, reportValidity() {} };
  const store = new Map();
  const env = {
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    workspace: ws,
    board: () => ws.boards.find(b => b.id === ws.activeId),
    camera: { x: 0, y: 0, scale: 1 },
    history: new Map(),
    CanvasData: { ...CanvasData, uid: () => 'org-uid-' + (uidSeq++) },
    CanvasViews: { reset() {} },
    noSelection: () => ({ kind: 'cards', ids: new Set() }),
    selection: { kind: 'cards', ids: new Set() },
    linkSource: null,
    inlineEdit: null,
    gesture: null,
    layoutDraft: null,
    modalText: null,
    textDialog: { close() {} },
    textField,
    render: () => {},
    save: () => {},
    toast: () => {},
    showBoardView: () => {},
    focusCanvas: () => {},
    capturePositions: () => new Map(),
    animatePositions: () => {},
    animateCamera: () => {},
    sanitizeBoardLinks: () => {},
    switchBoard: id => { ws.activeId = id; },
    activateBoardInPlace: id => { ws.activeId = id; },
    h: () => ({}),
    svgIcon: () => ({}),
  };

  const exports = new Function(
    'env',
    `with (env) {\n${richSrc}\n${syncSrc.slice(histStart, histEnd)}\n${syncSrc.slice(undoStart, undoEnd)}\n${editSrc.slice(commitStart, commitEnd)}\n${orgSrc}\nreturn { history, selectedBoardHistory, undoRedo, commitText, CanvasOrg };\n}`,
  )(env);

  const seedCrossBoardHistory = () => {
    exports.history.set('b2', {
      past: [
        { workspaceBoards: structuredClone(ws.boards), workspaceActiveId: 'b2', themes: [] },
        { name: '画布2', nodes: [], edges: [], settings: structuredClone(ws.boards[1].settings) },
      ],
      future: [],
    });
  };
  const assertCrossBoardTruncated = fn => {
    seedCrossBoardHistory();
    fn();
    const past = exports.history.get('b2').past;
    expect(past.some(e => Boolean(e.workspaceBoards))).toBe(false);
    expect(past.length).toBe(1);
  };

  assertCrossBoardTruncated(() => exports.CanvasOrg.importDefaultGroups());
  assertCrossBoardTruncated(() => exports.CanvasOrg.createGroup('额外组', '#0f766e'));
  const extraId = ws.groups.find(g => g.name === '额外组').id;
  assertCrossBoardTruncated(() => exports.CanvasOrg.updateGroup(extraId, { name: '额外组2', color: '#4f46e5' }));
  assertCrossBoardTruncated(() => exports.CanvasOrg.assignGroup('b1', extraId));
  assertCrossBoardTruncated(() => exports.CanvasOrg.togglePin('b1'));
  assertCrossBoardTruncated(() => exports.CanvasOrg.toggleArchive('b1'));
  assertCrossBoardTruncated(() => exports.CanvasOrg.toggleArchive('b1')); // unarchive
  assertCrossBoardTruncated(() => exports.CanvasOrg.duplicateBoard('b1'));
  assertCrossBoardTruncated(() => exports.CanvasOrg.deleteGroup(extraId));
  assertCrossBoardTruncated(() => {
    env.modalText = { kind: 'board-rename', id: 'b1' };
    textField.value = '改名后画布1';
    exports.commitText();
  });
  expect(ws.boards[0].name).toBe('改名后画布1');
  // Calling undoRedo on b2 restores b2's single-board snapshot without reverting b1's rename or org
  exports.undoRedo('undo');
  expect(ws.boards[0].name).toBe('改名后画布1');
});

test('P1 #4: Inactive board thumbnails ignore active board folded, hierarchy, and cardIndex sizes', () => {
  const layoutSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/04-layout.js', import.meta.url)), 'utf8');
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const renderSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/07-render.js', import.meta.url)), 'utf8');
  const { CanvasLayout } = new Function(`${layoutSrc}\nreturn { CanvasLayout };`)();

  const activeBoard = {
    id: 'active',
    name: 'Active',
    nodes: [
      { id: 'shared', x: 0, y: 0, w: 100, h: 40, tone: 'topic' },
      { id: 'child', x: 200, y: 0, w: 100, h: 40, tone: 'idea' },
    ],
    edges: [{ id: 'e1', from: 'shared', to: 'child', kind: 'branch', label: '' }],
    settings: { ...CanvasData.newSettings(), folded: ['shared'], frames: [] },
  };
  const inactiveBoard = {
    id: 'inactive',
    name: 'Inactive',
    nodes: [{ id: 'shared', x: 0, y: 0, w: 120, h: 60, tone: 'topic' }],
    edges: [],
    settings: {
      ...CanvasData.newSettings(),
      folded: [],
      frames: [{ id: 'f1', name: 'F1', color: '#6d9780', members: ['shared'] }],
    },
  };
  const activeHierarchy = CanvasLayout.tree(activeBoard.nodes, activeBoard.edges);
  // Active DOM cardIndex has inflated size and left foldSide for node id 'shared'
  const cardIndex = new Map([
    ['shared', { size: { w: 800, h: 600 }, element: { dataset: { foldSide: 'left' } } }],
  ]);
  const { CanvasViews } = new Function(
    'board', 'nodeBy', 'cardRect', 'cardIndex', 'graph', 'CanvasLayout', 'CanvasData', 'document', '$', 'icon', 'applyChange', 'render', 'toast', 'noteIds', 'setSelected', 'focusCanvas', 'animateCamera', 'fitNodes', 'camera', 'coordinate', 'boundsOf', 'visibility', 'animatePositions', 'CanvasInspector', 'readOptions', 'controls',
    `${viewsSrc.slice(viewsSrc.indexOf('const CanvasViews ='))}\nreturn { CanvasViews };`,
  )(
    () => activeBoard,
    id => activeBoard.nodes.find(n => n.id === id) || null,
    n => { const v = cardIndex.get(n.id); return v?.size ? { ...n, ...v.size } : n; },
    cardIndex,
    () => activeHierarchy,
    CanvasLayout,
    CanvasData,
    { querySelectorAll: () => [], querySelector: () => null },
    () => null,
    () => '',
    () => {},
    () => {},
    () => {},
    () => [],
    () => {},
    () => {},
    () => {},
    () => {},
    { x: 0, y: 0, scale: 1 },
    v => v,
    () => null,
    { hidden: new Set(), dimmed: new Set() },
    () => {},
    { close() {} },
    () => {},
    { 'view-options': { setAttribute() {} } },
  );

  // Verify direct CanvasViews.paddedBounds with useActiveState: false ignores active board & cardIndex
  const box = CanvasViews.paddedBounds(inactiveBoard.nodes, {
    useActiveState: false,
    folded: inactiveBoard.settings.folded,
    childrenBy: new Map(),
  });
  // Expected: w = 120 + padX*2 (40) = 160, h = 60 + padTop(16) + padBottom(18) = 94 (NOT 800+34+40!)
  expect(box).toEqual({ x: -20, y: -16, w: 160, h: 94 });

  // Verify folded clearance IS applied when inactiveBoard itself folds a parent with children
  const foldedInactive = {
    id: 'folded-inactive',
    name: 'FoldedInactive',
    nodes: [
      { id: 'p', x: 0, y: 0, w: 100, h: 50, tone: 'topic' },
      { id: 'c', x: 200, y: 0, w: 100, h: 50, tone: 'idea' },
    ],
    edges: [{ id: 'eb', from: 'p', to: 'c', kind: 'branch', label: '' }],
    settings: {
      ...CanvasData.newSettings(),
      folded: ['p'],
      frames: [{ id: 'f2', name: 'F2', color: '#6d9780', members: ['p'] }],
    },
  };
  const previewStart = renderSrc.indexOf('function mixHex(');
  const previewMidEnd = renderSrc.indexOf('function paintAppearance(');
  const sceneStart = renderSrc.indexOf('function rectBounds(');
  const sceneEnd = renderSrc.indexOf('function paintMap(');
  const drawnRoundRects = [];
  const mockCtx = {
    fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1,
    setTransform() {}, scale() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    setLineDash() {}, rect() {}, fillRect() {}, strokeRect() {},
    roundRect(x, y, w, h) { drawnRoundRects.push({ x, y, w, h }); },
  };
  const mockCanvas = { width: 0, height: 0, clientWidth: 220, clientHeight: 138, getContext: () => mockCtx };
  const { paintBoardPreview } = new Function(
    'clamp', 'CanvasData', 'CanvasLayout', 'CanvasViews', 'board', 'window', 'selection', 'nodeDepths', 'inheritedBranches',
    `${renderSrc.slice(previewStart, previewMidEnd)}\n${renderSrc.slice(sceneStart, sceneEnd)}\nreturn { paintBoardPreview };`,
  )(
    (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    CanvasData,
    CanvasLayout,
    CanvasViews,
    () => activeBoard,
    { devicePixelRatio: 1 },
    { kind: 'cards', ids: new Set() },
    new Map(),
    new Map(),
  );

  // Compare frame width on inactiveBoard (not folded, 120px node) vs foldedInactive (folded parent, 100px node + 34px foldClearance)
  paintBoardPreview(mockCanvas, inactiveBoard, { width: 220, height: 138 });
  const frameRect1 = drawnRoundRects[0];
  drawnRoundRects.length = 0;
  paintBoardPreview(mockCanvas, foldedInactive, { width: 220, height: 138 });
  const frameRect2 = drawnRoundRects[0];
  // foldedInactive has foldClearance (34px) added even though activeBoard's folded set didn't contain 'p'
  expect(frameRect2.w).toBeGreaterThan(0);
  expect(frameRect1.w).toBeGreaterThan(0);
  const unFoldedTree = CanvasLayout.tree(foldedInactive.nodes, foldedInactive.edges);
  const foldedBox = CanvasViews.paddedBounds([foldedInactive.nodes[0]], { useActiveState: false, folded: ['p'], childrenBy: unFoldedTree.children });
  expect(foldedBox.w).toBe(100 + 20 * 2 + 34);
});

test('P1 #5 & P2 #6, #7, #8, #10, #11: Archived pin/group/parse invariants, independent scopes, popover scroll/close, inert, drag guard, and CSS/HTML contracts', () => {
  // P1 #5c: CanvasData.parse guarantees >= 1 unarchived board (unarchives activeId when all archived)
  const allArchivedRaw = JSON.stringify({
    version: 3,
    activeId: 'b2',
    boards: [
      { id: 'b1', name: 'A1', view: null, nodes: [], edges: [], settings: { archived: true } },
      { id: 'b2', name: 'A2', view: null, nodes: [], edges: [], settings: { archived: true } },
    ],
    themes: [],
    groups: [],
  });
  const parsedAllArchived = CanvasData.parse(allArchivedRaw);
  expect(parsedAllArchived.boards.find(b => b.id === 'b1').settings.archived).toBe(true);
  expect(parsedAllArchived.boards.find(b => b.id === 'b2').settings.archived).toBe(false);

  // Full DOM integration for CanvasOrg + CanvasBoardMenu + CanvasLibrary + textDialog close focus return
  const richSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/01-rich-text.js', import.meta.url)), 'utf8');
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const orgSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/12-board-org.js', import.meta.url)), 'utf8');
  const menuSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/13-board-menu.js', import.meta.url)), 'utf8');
  const libSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/14-board-library.js', import.meta.url)), 'utf8');
  const inputSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/11-input-and-startup.js', import.meta.url)), 'utf8');

  const domHelpers = syncSrc.slice(syncSrc.indexOf('const icon ='), syncSrc.indexOf('function createToneSwatch('));
  const { doc, MockElement } = createMockDom();
  const makeEl = (tag, id, cls) => {
    const el = new MockElement(tag);
    if (id) el.id = id;
    if (cls) el.className = cls;
    return el;
  };

  // Background regions for inert test (P2 #8)
  const headerBar = makeEl('header', '', 'bar');
  const mainStage = makeEl('main', '', 'stage');
  const layoutPanel = makeEl('aside', 'layout-panel');
  const inspectorPanel = makeEl('aside', 'inspector-panel');
  const viewsPanel = makeEl('aside', 'views-panel');
  const syncGate = makeEl('div', 'sync-gate');
  syncGate.hidden = true;

  // Scheme 1 DOM
  const boardMenu = makeEl('section', 'board-menu');
  const menuFilter = makeEl('input', 'board-menu-filter');
  const menuPills = makeEl('div', 'board-menu-pills');
  const boardList = makeEl('div', 'board-list');
  const archivedHint = makeEl('span', 'board-menu-archived-hint');
  boardMenu.append(menuFilter, menuPills, boardList, archivedHint);

  // Scheme 3 DOM
  const overlay = makeEl('section', 'board-library');
  overlay.hidden = true;
  const navAll = makeEl('button', '', 'lib-nav-item'); navAll.dataset.libCmd = 'scope'; navAll.dataset.libId = 'all';
  const navPinned = makeEl('button', '', 'lib-nav-item'); navPinned.dataset.libCmd = 'scope'; navPinned.dataset.libId = 'pinned'; navPinned.dataset.libDrop = 'pinned';
  const navUngrouped = makeEl('button', 'lib-ungrouped-btn', 'lib-nav-item'); navUngrouped.dataset.libCmd = 'scope'; navUngrouped.dataset.libId = 'ungrouped'; navUngrouped.dataset.libDrop = 'ungrouped';
  const navArchived = makeEl('button', '', 'lib-nav-item'); navArchived.dataset.libCmd = 'scope'; navArchived.dataset.libId = 'archived'; navArchived.dataset.libDrop = 'archived';
  const sidebar = makeEl('aside', '', 'lib-sidebar');
  const groupEditor = makeEl('div', 'lib-group-editor');
  const groupList = makeEl('div', 'lib-group-list');
  const defaultGroupsBtn = makeEl('button', 'lib-default-groups-btn');
  const libTitle = makeEl('h3', 'lib-view-title');
  const libTitleDot = makeEl('span', 'lib-title-dot');
  const libCount = makeEl('span', 'lib-view-count');
  const libSearch = makeEl('input', 'lib-search');
  const libContent = makeEl('div', 'lib-content');
  libContent.rect = { left: 0, top: 100, right: 900, bottom: 500, width: 900, height: 400 };
  const addGroupBtn = makeEl('button', '', 'lib-add-group-btn');
  addGroupBtn.dataset.libCmd = 'group-new';
  sidebar.append(navAll, navPinned, navUngrouped, navArchived, addGroupBtn, groupEditor, groupList, defaultGroupsBtn);
  overlay.append(sidebar, libTitle, libTitleDot, libCount, libSearch, libContent);

  doc.body.append(headerBar, mainStage, layoutPanel, inspectorPanel, viewsPanel, syncGate, boardMenu, overlay);

  const ws = {
    version: 3,
    activeId: 'b_arch_active',
    groups: [
      { id: 'g1', name: '工作', color: '#0f766e' },
      { id: 'g2', name: '个人', color: '#d97706' },
    ],
    themes: [],
    boards: [
      { id: 'b1', name: '正常画布', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g1', pinned: false } },
      { id: 'b_ungrouped', name: '未分组活跃', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: null, pinned: false } },
      { id: 'b_arch_pin', name: '已归档置顶', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: 'g2', pinned: true, archived: true } },
      { id: 'b_arch_active', name: '活跃却已归档', nodes: [], edges: [], settings: { ...CanvasData.newSettings(), groupId: null, pinned: false, archived: true } },
    ],
  };

  let renderCount = 0;
  let saveCount = 0;
  let invalidateCount = 0;
  const toasts = [];
  let currentPopover = null;
  let focusCanvasCalls = 0;
  const store = new Map();
  const env = {
    Element: MockElement,
    document: doc,
    window: { innerWidth: 1200, innerHeight: 800, addEventListener() {} },
    CSS: { escape: s => s },
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    $: sel => doc.querySelector(sel),
    svgNS: 'http://www.w3.org/2000/svg',
    workspace: ws,
    CanvasData,
    paintBoardPreview: () => {},
    render: () => { renderCount++; env.CanvasBoardMenu?.refresh(); env.CanvasLibrary?.refreshIfOpen(); },
    save: () => { saveCount++; },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    switchBoard: id => { ws.activeId = id; },
    activateBoardInPlace: id => { ws.activeId = id; },
    invalidateCrossBoardUndo: () => { invalidateCount++; },
    get openPopover() { return currentPopover; },
    closePopover: () => { currentPopover = null; },
    inlineEdit: null,
    layoutDraft: null,
    finishInline: () => {},
    cancelLayout: () => {},
    closeContextMenu: () => {},
    closeSelectionSubPopovers: () => {},
    hideGlancePreview: () => {},
    focusCanvas: () => { focusCanvasCalls++; },
    openText: () => {},
    deleteBoard: () => {},
  };

  const { CanvasOrg, CanvasBoardMenu, CanvasLibrary } = new Function(
    'env',
    `with (env) {\n${richSrc}\n${domHelpers}\n${orgSrc}\n${menuSrc}\n${libSrc}\nreturn { CanvasOrg, CanvasBoardMenu, CanvasLibrary };\n}`,
  )(env);
  env.CanvasOrg = CanvasOrg;
  env.CanvasBoardMenu = CanvasBoardMenu;
  env.CanvasLibrary = CanvasLibrary;

  CanvasBoardMenu.mount();
  CanvasLibrary.mount();

  // P1 #5a: togglePin on archived board (even with pinned: true!) unarchives + pins + toasts
  expect(CanvasOrg.togglePin('b_arch_pin')).toBe(true);
  const bArchPin = ws.boards.find(b => b.id === 'b_arch_pin');
  expect(bArchPin.settings.archived).toBe(false);
  expect(bArchPin.settings.pinned).toBe(true);
  expect(toasts.at(-1).msg).toBe('已恢复并置顶「已归档置顶」');

  // P1 #5b: assignGroup on archived board unarchives for BOTH null (未分组) and named group; no-op when unchanged
  expect(CanvasOrg.assignGroup('b_arch_active', null)).toBe(true);
  expect(ws.boards.find(b => b.id === 'b_arch_active').settings.archived).toBe(false);
  expect(toasts.at(-1).msg).toBe('已恢复并移至未分组');

  const rBefore = renderCount, sBefore = saveCount, iBefore = invalidateCount, tBefore = toasts.length;
  expect(CanvasOrg.assignGroup('b1', 'g1')).toBe(true); // already in g1 & unarchived -> pure no-op
  expect(renderCount).toBe(rBefore);
  expect(saveCount).toBe(sBefore);
  expect(invalidateCount).toBe(iBefore);
  expect(toasts.length).toBe(tBefore);

  // Put b_arch_active back into archived to test BOTH badges in Grid view (P1 #5c) and drag-to-pinned (P1 #5a)
  ws.boards.find(b => b.id === 'b_arch_active').settings.archived = true;
  ws.boards.find(b => b.id === 'b_arch_active').settings.pinned = true;

  // P2 #6: Independent Scheme 1 & Scheme 3 scopes
  currentPopover = 'boards';
  CanvasBoardMenu.open();
  menuPills.querySelector('[data-menu-scope="ungrouped"]').dispatchEvent({ type: 'click', target: menuPills.querySelector('[data-menu-scope="ungrouped"]'), bubbles: true });
  menuFilter.value = '关键词';
  menuFilter.dispatchEvent({ type: 'input', target: menuFilter, bubbles: false });
  currentPopover = null;
  CanvasBoardMenu.close();

  CanvasLibrary.open(); // brand icon / Cmd+Shift+O
  expect(libSearch.value).toBe(''); // NOT leaked from Scheme 1
  expect(navAll.getAttribute('aria-current')).toBe('page'); // preserved Scheme 3's own scope ('all'), NOT 'ungrouped'

  // Switch Scheme 3 to g1, close, then open from Scheme 1 menu handoff
  const g1Btn = groupList.querySelector('[data-lib-cmd="scope"][data-lib-id="g1"]');
  g1Btn.dispatchEvent({ type: 'click', target: g1Btn, bubbles: true });
  expect(libTitle.textContent).toBe('工作');
  CanvasLibrary.close();

  // Reopen Scheme 3 via open(): still keeps 'g1'
  CanvasLibrary.open();
  expect(libTitle.textContent).toBe('工作');
  CanvasLibrary.close();

  // Reopen via openFromMenu(): adopts Scheme 1's { scope: 'ungrouped', query: '关键词' }
  CanvasLibrary.openFromMenu();
  expect(libTitle.textContent).toBe('未分组');
  expect(libSearch.value).toBe('关键词');

  // Switch Scheme 3 to archived view to inspect b_arch_active badges (P1 #5c)
  libSearch.value = '';
  libSearch.dispatchEvent({ type: 'input', target: libSearch, bubbles: false });
  navArchived.dispatchEvent({ type: 'click', target: navArchived, bubbles: true });
  const archCard = libContent.querySelector('[data-lib-board="b_arch_active"]');
  const archBadges = archCard.querySelectorAll('.lib-badge').map(b => b.textContent);
  expect(archBadges).toEqual(['当前', '已归档']);

  // P1 #5a drag archived+pinned board onto星标置顶 (data-lib-drop="pinned") unarchives it & increments pinned count
  const thumbBtn = archCard.querySelector('.lib-card-thumb-btn');
  overlay.dispatchEvent({ type: 'pointerdown', target: thumbBtn, bubbles: true });
  const dragEv = { type: 'dragstart', target: archCard, bubbles: true, dataTransfer: { effectAllowed: '', setData() {} }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  archCard.dispatchEvent(dragEv);
  expect(dragEv.defaultPrevented).toBe(false);
  navPinned.dispatchEvent({ type: 'drop', target: navPinned, bubbles: true, dataTransfer: null, preventDefault() {} });
  expect(ws.boards.find(b => b.id === 'b_arch_active').settings.archived).toBe(false);
  expect(ws.boards.find(b => b.id === 'b_arch_active').settings.pinned).toBe(true);

  // P2 #11: Drag guard blocks select, input, .lib-more-btn, .lib-pin-btn, .lib-card-popover
  navAll.dispatchEvent({ type: 'click', target: navAll, bubbles: true });
  const activeCard = libContent.querySelector('[data-lib-board="b1"]');
  for (const blockedTarget of [
    activeCard.querySelector('.lib-more-btn'),
    activeCard.querySelector('.lib-pin-btn'),
    makeEl('select'),
    makeEl('input'),
  ]) {
    overlay.dispatchEvent({ type: 'pointerdown', target: blockedTarget, bubbles: true });
    const blockedDrag = { type: 'dragstart', target: activeCard, bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    activeCard.dispatchEvent(blockedDrag);
    expect(blockedDrag.defaultPrevented).toBe(true);
  }

  // P2 #7: Card '...' popover closes on outside click, group-new, and clipped scroll
  const moreBtn = activeCard.querySelector('.lib-more-btn');
  moreBtn.dispatchEvent({ type: 'click', target: moreBtn, bubbles: true });
  expect(libContent.querySelector('.lib-card-popover')).not.toBeNull();
  // Scroll clips anchor above container top -> closes popover
  const liveMore = libContent.querySelector('[data-lib-card-menu="b1"]');
  liveMore.rect = { left: 100, top: 20, right: 120, bottom: 40, width: 20, height: 20 }; // < libContent.rect.top (100)
  libContent.dispatchEvent({ type: 'scroll', target: libContent, bubbles: false });
  expect(libContent.querySelector('.lib-card-popover')).toBeNull();

  // Reopen card popover then click group-new -> card popover closes cleanly
  libContent.querySelector('[data-lib-card-menu="b1"]').dispatchEvent({ type: 'click', target: libContent.querySelector('[data-lib-card-menu="b1"]'), bubbles: true });
  expect(libContent.querySelector('.lib-card-popover')).not.toBeNull();
  addGroupBtn.dispatchEvent({ type: 'click', target: addGroupBtn, bubbles: true });
  expect(libContent.querySelector('.lib-card-popover')).toBeNull();
  expect(groupEditor.hidden).toBe(false);

  // P2 #8: Modal inert on open & sync-gate guard on close + textDialog close focus return
  expect(headerBar.inert).toBe(true);
  expect(mainStage.inert).toBe(true);
  expect(layoutPanel.inert).toBe(true);
  expect(inspectorPanel.inert).toBe(true);
  expect(viewsPanel.inert).toBe(true);

  // textDialog close while CanvasLibrary.isOpen() returns focus to #lib-search, NOT focusCanvas()
  const tdStart = inputSrc.indexOf("textDialog.addEventListener('close'");
  const tdEnd = inputSrc.indexOf("helpDialog.addEventListener('close'");
  let tdCloseListener = null;
  new Function('env', `with (env) {\n${inputSrc.slice(tdStart, tdEnd)}\n}`)({
    textDialog: { addEventListener: (t, fn) => { if (t === 'close') tdCloseListener = fn; }, open: false },
    modalText: { kind: 'board-rename', id: 'b1' },
    textField: { setCustomValidity() {} },
    CanvasLibrary,
    focusCanvas: () => { focusCanvasCalls++; },
  });
  const priorFocusCount = libSearch.focusCount;
  const priorCanvasFocus = focusCanvasCalls;
  tdCloseListener();
  expect(libSearch.focusCount).toBe(priorFocusCount + 1);
  expect(focusCanvasCalls).toBe(priorCanvasFocus);

  // Closing when sync-gate is visible keeps background inert
  syncGate.hidden = false;
  CanvasLibrary.close();
  expect(headerBar.inert).toBe(true);
  expect(mainStage.inert).toBe(true);

  // Reopen & close with sync-gate hidden restores inert = false
  syncGate.hidden = true;
  CanvasLibrary.open();
  CanvasLibrary.close();
  expect(headerBar.inert).toBe(false);
  expect(mainStage.inert).toBe(false);
  expect(layoutPanel.inert).toBe(false);
  expect(inspectorPanel.inert).toBe(false);
  expect(viewsPanel.inert).toBe(false);

  // P2 #10 & P2 #8 static HTML/CSS contract checks
  const htmlSrc = fs.readFileSync(fileURLToPath(new URL('../src/index.html', import.meta.url)), 'utf8');
  const chromeCss = fs.readFileSync(fileURLToPath(new URL('../src/styles/02-chrome.css', import.meta.url)), 'utf8');
  const dockCss = fs.readFileSync(fileURLToPath(new URL('../src/styles/04-dock-and-dialogs.css', import.meta.url)), 'utf8');
  const panelsCss = fs.readFileSync(fileURLToPath(new URL('../src/styles/05-panels.css', import.meta.url)), 'utf8');
  const libCss = fs.readFileSync(fileURLToPath(new URL('../src/styles/07-board-library.css', import.meta.url)), 'utf8');

  expect(htmlSrc).toContain('board-trigger-icon');
  expect(htmlSrc).toContain('id="board-archived-tag"');
  expect(htmlSrc).not.toContain('id="i-folder"');
  expect(htmlSrc.indexOf('id="sync-alert"')).toBeGreaterThan(htmlSrc.indexOf('</main>'));
  expect(chromeCss).toContain('.group-dot');
  expect(chromeCss).not.toContain('.menu-item.is-child');
  expect(chromeCss).not.toContain('#board-list');
  expect(dockCss).toMatch(/\.sync-alert\s*\{[^}]*z-index:\s*24/);
  expect(panelsCss).toContain('#board-toggle > .board-trigger-icon');
  expect(panelsCss).not.toContain('#board-toggle > .icon:first-child');
  expect(libCss).toContain('@media (hover: none)');
  expect(libCss).toContain('z-index: 21');
  expect(libCss).not.toContain('calc(var(--chrome-top) + 100px)');
});

test('CanvasLayout depth/descendant helpers handle master root, scoped sub-map root, and stale folded entries', () => {
  const nodes = [
    { id: 'r', x: 0, y: 0, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'a', x: 260, y: 0, w: 180, h: 80, tone: 'idea', order: 1 },
    { id: 'b', x: 260, y: 120, w: 180, h: 80, tone: 'idea', order: 2 },
    { id: 'a1', x: 520, y: 0, w: 180, h: 80, tone: 'idea', order: 3 },
    { id: 'a2', x: 520, y: 100, w: 180, h: 80, tone: 'idea', order: 4 },
    { id: 'a1x', x: 780, y: 0, w: 180, h: 80, tone: 'action', order: 5 },
    { id: 'a1y', x: 780, y: 90, w: 180, h: 80, tone: 'action', order: 6 },
    { id: 'a1x1', x: 1040, y: 0, w: 180, h: 80, tone: 'reference', order: 7 },
  ];
  const edges = [
    { id: 'e1', from: 'r', to: 'a', kind: 'branch', label: '' },
    { id: 'e2', from: 'r', to: 'b', kind: 'branch', label: '' },
    { id: 'e3', from: 'a', to: 'a1', kind: 'branch', label: '' },
    { id: 'e4', from: 'a', to: 'a2', kind: 'branch', label: '' },
    { id: 'e5', from: 'a1', to: 'a1x', kind: 'branch', label: '' },
    { id: 'e6', from: 'a1', to: 'a1y', kind: 'branch', label: '' },
    { id: 'e7', from: 'a1x', to: 'a1x1', kind: 'branch', label: '' },
  ];
  const tree = CanvasLayout.tree(nodes, edges);

  const masterDepths = CanvasLayout.nodeDepths(tree);
  expect(masterDepths.get('r')).toBe(0);
  expect(masterDepths.get('a')).toBe(1);
  expect(masterDepths.get('a1')).toBe(2);
  expect(masterDepths.get('a1x')).toBe(3);
  expect(masterDepths.get('a1x1')).toBe(4);

  const scopedDepths = CanvasLayout.nodeDepths(tree, 'a');
  expect(scopedDepths.has('r')).toBe(false);
  expect(scopedDepths.has('b')).toBe(false);
  expect(scopedDepths.get('a')).toBe(0);
  expect(scopedDepths.get('a1')).toBe(1);
  expect(scopedDepths.get('a1x')).toBe(2);
  expect(scopedDepths.get('a1x1')).toBe(3);

  const counts = CanvasLayout.descendantCounts(tree);
  expect(counts.get('r')).toBe(7);
  expect(counts.get('a')).toBe(5);
  expect(counts.get('a1')).toBe(3);
  expect(counts.get('a1x')).toBe(1);
  expect(counts.get('a1x1')).toBe(0);
  expect(counts.get('b')).toBe(0);

  expect(CanvasLayout.foldedForDepth(tree, 0)).toEqual([]);
  expect(CanvasLayout.foldedForDepth(tree, Infinity)).toEqual([]);
  expect(CanvasLayout.foldedForDepth(tree, 1)).toEqual(['a']);
  expect(CanvasLayout.foldedForDepth(tree, 2)).toEqual(['a1']);
  expect(CanvasLayout.foldedForDepth(tree, 3)).toEqual(['a1x']);
  expect(CanvasLayout.foldedForDepth(tree, 1, 'a')).toEqual(['a1']);
  expect(CanvasLayout.foldedForDepth(tree, 2, 'a')).toEqual(['a1x']);

  expect(CanvasLayout.collapseAllIds(tree)).toEqual(['r']);
  expect(CanvasLayout.collapseAllIds(tree, 'a')).toEqual(['a1']);
  expect(CanvasLayout.activeDepthLevel(tree, [])).toBe('all');
  expect(CanvasLayout.activeDepthLevel(tree, ['b'])).toBe('all');
  expect(CanvasLayout.activeDepthLevel(tree, ['a', 'a1'])).toBe('1');
  expect(CanvasLayout.activeDepthLevel(tree, ['a1'])).toBe('2');
  expect(CanvasLayout.activeDepthLevel(tree, ['a1x'])).toBe('3');
  expect(CanvasLayout.activeDepthLevel(tree, ['a', 'a1x'])).toBe('1');
  expect(CanvasLayout.activeDepthLevel(tree, ['a1', 'a1x'], 'a')).toBe('1');
  expect(CanvasLayout.activeDepthLevel(tree, ['a1x'], 'a')).toBe('2');
  expect(CanvasLayout.activeDepthLevel(tree, ['r'])).toBe('0');
  expect(CanvasLayout.activeDepthLevel(tree, ['r', 'a1'])).toBe('0');
});

test('CanvasLayout.compute anchors pinned branch parent subtrees rigidly without detachment or overlap', () => {
  const nodes = [
    { id: 'root', x: 0, y: 400, w: 200, h: 100, tone: 'topic', order: 0 },
    { id: 'b', x: 276, y: 120, w: 200, h: 90, tone: 'topic', pinned: true, order: 1 },
    ...Array.from({ length: 4 }, (_, i) => ({ id: `b${i}`, x: 552, y: 40 + i * 100, w: 180, h: 72, tone: 'idea', order: 10 + i })),
    { id: 'a', x: 276, y: 500, w: 200, h: 90, tone: 'topic', order: 0 },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, x: 552, y: 300 + i * 100, w: 180, h: 80, tone: 'idea', order: 20 + i })),
  ];
  const edges = [
    { id: 'ea', from: 'root', to: 'a', kind: 'branch', label: '' },
    { id: 'eb', from: 'root', to: 'b', kind: 'branch', label: '' },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `ea${i}`, from: 'a', to: `a${i}`, kind: 'branch', label: '' })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `eb${i}`, from: 'b', to: `b${i}`, kind: 'branch', label: '' })),
  ];
  const res = CanvasLayout.compute(nodes, edges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'root' });
  const placed = nodes.map((n) => ({ ...n, ...res.positions.get(n.id) }));
  assertNoOverlaps(placed);
  const byId = new Map(placed.map((n) => [n.id, n]));
  expect(byId.get('b').x).toBe(276);
  expect(byId.get('b').y).toBe(120);
  const bCenterY = byId.get('b').y + byId.get('b').h / 2;
  expect(byId.get('b0').y).toBe(byId.get('b').y);
  for (let i = 0; i < 4; i++) {
    const child = byId.get(`b${i}`);
    expect(Math.abs(child.y + child.h / 2 - bCenterY)).toBeLessThanOrEqual(300);
    expect(child.x).toBeGreaterThanOrEqual(byId.get('b').x + byId.get('b').w);
  }

  const nestedNodes = [
    { id: 'r', x: 0, y: 0, w: 200, h: 100, tone: 'topic', pinned: true, order: 0 },
    { id: 'p', x: 300, y: -400, w: 200, h: 80, tone: 'topic', pinned: true, order: 1 },
    { id: 'p1', x: 580, y: -400, w: 180, h: 70, tone: 'idea', order: 2 },
    { id: 'q', x: 300, y: 200, w: 200, h: 80, tone: 'idea', order: 3 },
  ];
  const nestedEdges = [
    { id: 'ep', from: 'r', to: 'p', kind: 'branch', label: '' },
    { id: 'ep1', from: 'p', to: 'p1', kind: 'branch', label: '' },
    { id: 'eq', from: 'r', to: 'q', kind: 'branch', label: '' },
  ];
  const nestedRes = CanvasLayout.compute(nestedNodes, nestedEdges, { mode: 'right', nodeGap: 24, levelGap: 76, rootId: 'r' });
  const nestedPlaced = nestedNodes.map((n) => ({ ...n, ...nestedRes.positions.get(n.id) }));
  assertNoOverlaps(nestedPlaced);
  const p1 = nestedPlaced.find((n) => n.id === 'p1');
  expect(Math.abs(p1.y - (-400))).toBeLessThan(20);
  expect(p1.x).toBe(576);
});

test('CanvasViews virtual sub-mind-map lifecycle, autoDepth, revealFromOutline, and detail auto-relayout', () => {
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');
  const buildBigBoard = () => {
    const nodes = [{ id: 'root', x: 0, y: 0, w: 200, h: 100, tone: 'topic', title: '总纲', body: '', order: 0 }];
    const edges = [];
    for (let i = 0; i < 4; i++) {
      const l1 = `l1-${i}`;
      nodes.push({ id: l1, x: 0, y: 0, w: 180, h: 80, tone: 'topic', title: `分支${i}`, body: '', order: i });
      edges.push({ id: `e-${l1}`, from: 'root', to: l1, kind: 'branch', label: '' });
      const hubs = i === 0 ? 6 : 2;
      for (let j = 0; j < hubs; j++) {
        const l2 = `l2-${i}-${j}`;
        nodes.push({ id: l2, x: 0, y: 0, w: 180, h: 80, tone: 'idea', title: `主题${i}-${j}`, body: '摘要内容', order: j });
        edges.push({ id: `e-${l2}`, from: l1, to: l2, kind: 'branch', label: '' });
        for (let k = 0; k < 2; k++) {
          const l3 = `l3-${i}-${j}-${k}`;
          nodes.push({ id: l3, x: 0, y: 0, w: 180, h: 90, tone: 'action', title: `细节${i}-${j}-${k}`, body: '正文明细', order: k });
          edges.push({ id: `e-${l3}`, from: l2, to: l3, kind: 'branch', label: '' });
        }
      }
    }
    return {
      id: 'big',
      name: '大画布',
      view: null,
      nodes,
      edges,
      settings: { ...CanvasData.newSettings(), folded: [], layout: { ...CanvasData.newSettings().layout, mode: 'right' } },
    };
  };

  const makeEl = () => {
    const attrs = new Map();
    return {
      hidden: false,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      className: '',
      textContent: '',
      innerHTML: '',
      children: [],
      offsetWidth: 0,
      offsetHeight: 0,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      replaceChildren(...items) { this.children = items; },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    };
  };

  const currentBoard = buildBigBoard();
  let hierarchy = CanvasLayout.tree(currentBoard.nodes, currentBoard.edges);
  let visibility = { hidden: new Set(), dimmed: new Set() };
  let camera = { x: 120, y: 240, scale: 0.9 };
  const elements = new Map([
    ['#view-focus-strip', makeEl()],
    ['#view-focus-name', makeEl()],
    ['#view-focus-master', makeEl()],
    ['#view-focus-back', makeEl()],
    ['#view-filter-strip', makeEl()],
    ['#depth-bar', makeEl()],
    ['#detail-bar', makeEl()],
    ['#views-panel', Object.assign(makeEl(), { hidden: true })],
  ]);
  const toasts = [];
  const fitCalls = [];
  const nodeBy = (id) => currentBoard.nodes.find((n) => n.id === id);
  const cardIndex = new Map(currentBoard.nodes.map((n) => [n.id, {
    element: Object.assign(makeEl(), { dataset: { card: n.id } }),
    size: null,
  }]));
  const cardRect = (n) => ({
    ...n,
    h: currentBoard.settings.detail === 'title' ? 42 : n.h,
  });
  const boundsOf = (list) => {
    const rects = list.map(cardRect);
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.x)), top = Math.min(...rects.map((r) => r.y));
    const right = Math.max(...rects.map((r) => r.x + r.w)), bottom = Math.max(...rects.map((r) => r.y + r.h));
    return { left, top, right, bottom, w: right - left, h: bottom - top };
  };
  let CanvasViews;
  const render = () => {
    hierarchy = CanvasLayout.tree(currentBoard.nodes, currentBoard.edges);
    visibility = CanvasViews.visibility(hierarchy);
    CanvasViews.refresh();
  };
  CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
    document: {
      documentElement: { dataset: { chrome: 'light' } },
      activeElement: null,
      createElement: () => makeEl(),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    $: (s) => elements.get(s) || null,
    controls: { 'view-options': makeEl(), outline: makeEl() },
    board: () => currentBoard,
    get hierarchy() { return hierarchy; },
    get visibility() { return visibility; },
    get camera() { return camera; },
    set camera(v) { camera = v; },
    cardRect,
    inlineEdit: null,
    cardProfile: (n) => (n.body.trim() ? 'note' : 'title'),
    placeCard() {},
    cardIndex,
    nodeBy,
    noteIds: () => [],
    setSelected() {},
    boundsOf,
    coordinate: (v) => Math.round(v * 100) / 100,
    shiftFoldedDescendants() {},
    applyChange: (fn) => { fn(); render(); },
    render,
    CanvasLayout,
    CanvasData,
    CanvasInspector: { close() {} },
    icon: () => '',
    toast: (msg) => toasts.push(msg),
    focusCanvas() {},
    animateCamera: (cam) => { camera = { ...cam }; },
    fitNodes: (ids, temp, anchor, opts) => fitCalls.push({ ids, temp, anchor, opts }),
    fitView: (opts) => fitCalls.push({ all: true, opts }),
    capturePositions: () => new Map(),
    animatePositions() {},
    layoutAnchor: () => null,
    titleOf: (n) => n.title,
    reveal() {},
    viewport: makeEl(),
    scheduleMap() {},
  });

  expect(currentBoard.nodes.length).toBeGreaterThanOrEqual(35);
  expect(CanvasViews.maybeApplyAutoDepth()).toBe(true);
  expect(CanvasViews.isAutoDepthActive()).toBe(true);
  expect(currentBoard.settings.folded).toEqual([]);
  expect(toasts.at(-1)).toContain('2 层骨架');
  const autoPos = CanvasViews.activePositions();
  const autoVisible = currentBoard.nodes
    .filter((n) => !visibility.hidden.has(n.id))
    .map((n) => ({ ...n, ...autoPos.get(n.id) }));
  assertNoOverlaps(autoVisible);
  expect(visibility.hidden.has('l3-0-0-0')).toBe(true);
  expect(visibility.hidden.has('l2-0-0')).toBe(false);

  CanvasViews.revealFromOutline('l3-0-0-0');
  expect(CanvasViews.isFocused()).toBe(true);
  expect(CanvasViews.focusedId()).toBe('l2-0-0');
  expect(currentBoard.settings.folded).toEqual([]);
  expect(visibility.hidden.has('l3-0-0-0')).toBe(false);
  expect(visibility.hidden.has('l1-1')).toBe(true);
  expect(CanvasViews.exitFocus(true)).toBe(true);
  expect(CanvasViews.isFocused()).toBe(false);
  expect(CanvasViews.isAutoDepthActive()).toBe(true);

  currentBoard.settings.folded = ['l1-0'];
  CanvasViews.clearAutoDepth();
  render();
  const rootCam = { x: 120, y: 240, scale: 0.9 };
  camera = { ...rootCam };
  CanvasViews.focus('l1-0');
  expect(CanvasViews.isFocused()).toBe(true);
  expect(CanvasViews.focusedId()).toBe('l1-0');
  expect(CanvasViews.focusedMode()).toBe('double');
  expect(currentBoard.settings.folded).toEqual(['l1-0']);
  const l1Pos = CanvasViews.activePositions();
  const l1Visible = currentBoard.nodes
    .filter((n) => !visibility.hidden.has(n.id))
    .map((n) => ({ ...n, ...l1Pos.get(n.id) }));
  assertNoOverlaps(l1Visible);

  CanvasViews.toggleFold('l2-0-0');
  expect(CanvasViews.effectiveFolded(hierarchy).has('l2-0-0')).toBe(true);
  expect(currentBoard.settings.folded).toEqual(['l1-0']);
  CanvasViews.setDepth(1);
  expect(CanvasViews.effectiveFolded(hierarchy).has('l2-0-1')).toBe(true);
  expect(currentBoard.settings.folded).toEqual(['l1-0']);

  CanvasViews.focus('l2-0-0');
  expect(CanvasViews.focusedId()).toBe('l2-0-0');
  expect(elements.get('#view-focus-master').hidden).toBe(false);
  expect(CanvasViews.exitFocus(false)).toBe(true);
  expect(CanvasViews.focusedId()).toBe('l1-0');
  expect(elements.get('#view-focus-master').hidden).toBe(true);
  expect(CanvasViews.exitFocus(true)).toBe(true);
  expect(CanvasViews.isFocused()).toBe(false);
  expect(camera).toEqual(rootCam);

  currentBoard.settings.folded = [];
  render();
  CanvasViews.setDepth(1);
  CanvasViews.setDepth(Infinity);
  const fullHeightSpan = (() => {
    const ys = currentBoard.nodes.map((n) => n.y);
    return Math.max(...ys) - Math.min(...ys);
  })();
  expect(fullHeightSpan).toBeGreaterThan(0);
  assertNoOverlaps(currentBoard.nodes.map(cardRect));
  CanvasViews.setDetail('title');
  const titleHeightSpan = (() => {
    const ys = currentBoard.nodes.map((n) => n.y);
    return Math.max(...ys) - Math.min(...ys);
  })();
  expect(currentBoard.settings.detail).toBe('title');
  expect(titleHeightSpan).toBeLessThan(fullHeightSpan);
  assertNoOverlaps(currentBoard.nodes.map(cardRect));

  currentBoard.settings.folded = [];
  expect(CanvasViews.maybeApplyAutoDepth()).toBe(false);
  currentBoard.id = 'big-2';
  render();
  expect(CanvasViews.maybeApplyAutoDepth()).toBe(true);
  currentBoard.nodes[1].h = 140;
  CanvasViews.activePositions();
  expect(CanvasViews.reflowActiveVirtual()).toBe(true);
  expect(CanvasViews.reflowActiveVirtual()).toBe(false);
  expect(CanvasViews.materializeAutoDepth()).toBe(true);
  expect(CanvasViews.isAutoDepthActive()).toBe(false);
  expect(currentBoard.settings.folded.length).toBeGreaterThan(0);
  expect(currentBoard.settings.folded).toEqual(CanvasLayout.foldedForDepth(hierarchy, 2));
});

test('nodeBy/edgeBy WeakMap cache stays consistent across array replacement, push/pop, and endpoint swaps', () => {
  const syncSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/03-workspace-sync.js', import.meta.url)), 'utf8');
  const start = syncSrc.indexOf('const boardIndexCache = new WeakMap();');
  const end = syncSrc.indexOf('const noteIds = () =>');
  const b1 = {
    id: 'b1',
    nodes: [{ id: 'n1', x: 0 }, { id: 'n2', x: 10 }],
    edges: [{ id: 'e1', from: 'n1', to: 'n2' }],
  };
  let active = b1;
  const { nodeBy, edgeBy } = new Function('board', `${syncSrc.slice(start, end)}\nreturn { nodeBy, edgeBy };`)(() => active);

  expect(nodeBy('n1').x).toBe(0);
  expect(nodeBy('missing')).toBeUndefined();
  expect(edgeBy('e1').to).toBe('n2');

  b1.nodes.push({ id: 'n3', x: 20 });
  expect(nodeBy('n3').x).toBe(20);

  b1.nodes[b1.nodes.length - 1] = { id: 'n4', x: 40 };
  expect(nodeBy('n4').x).toBe(40);
  expect(nodeBy('n3')).toBeUndefined();

  b1.nodes = [{ id: 'n9', x: 90 }];
  expect(nodeBy('n9').x).toBe(90);
  expect(nodeBy('n1')).toBeUndefined();

  active = { id: 'b2', nodes: [{ id: 'b2n1', x: 7 }], edges: [{ id: 'b2e1', from: 'b2n1', to: 'b2n1' }] };
  expect(nodeBy('b2n1').x).toBe(7);
  expect(nodeBy('n9')).toBeUndefined();
  expect(edgeBy('b2e1').from).toBe('b2n1');
});

test('Review regressions: virtual export coords, focus adoptAsChildren isolation, autoDepth materialize/undo, and remote sync', () => {
  const exportSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/09-export.js', import.meta.url)), 'utf8');
  const viewsSrc = fs.readFileSync(fileURLToPath(new URL('../src/scripts/06-views.js', import.meta.url)), 'utf8');

  const expBoard = {
    id: 'exp-1',
    name: '导出虚拟位置',
    nodes: [
      { id: 'r', x: 1000, y: 2000, w: 200, h: 80, tone: 'topic', title: '父', body: '', order: 0 },
      { id: 'c', x: 1400, y: 2500, w: 180, h: 60, tone: 'idea', title: '子', body: '', order: 1 },
    ],
    edges: [{ id: 'e1', from: 'r', to: 'c', kind: 'branch', label: '' }],
    settings: { ...CanvasData.newSettings(), frames: [] },
  };
  const virtualPos = new Map([['r', { x: 10, y: 20 }], ['c', { x: 290, y: 30 }]]);
  const expTree = CanvasLayout.tree(expBoard.nodes, expBoard.edges);
  const expCardIndex = new Map(expBoard.nodes.map((n) => [n.id, {
    element: {
      hidden: false,
      style: { getPropertyValue: () => '' },
      dataset: { profile: 'title', tone: n.tone, depth: '0' },
      hasAttribute: () => false,
      querySelector: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: n.w, height: n.h }),
      offsetWidth: n.w,
      offsetHeight: n.h,
    },
    title: { hidden: true, textContent: n.title },
    cover: { hidden: true, querySelector: () => null },
    body: { hidden: true, querySelectorAll: () => [] },
    doneToggle: { hidden: true },
    status: { hidden: true, querySelector: () => null },
    meta: { hidden: true, children: [] },
    fold: { hidden: true },
    size: { w: n.w, h: n.h },
  }]));
  const CanvasExport = new Function('ctx', `with(ctx){\n${exportSrc}\nreturn CanvasExport;\n}`)({
    document: {
      createElement: () => ({
        getContext: () => ({
          font: '',
          measureText: (t) => ({ width: String(t || '').length * 8 }),
        }),
      }),
      documentElement: { dataset: { chrome: 'light' } },
    },
    getComputedStyle: () => ({
      fontFamily: 'sans-serif',
      backgroundColor: '#ffffff',
      backgroundImage: 'none',
      borderTopWidth: '1px',
      borderTopColor: '#e2e8f0',
      borderTopLeftRadius: '10px',
      content: 'none',
      display: 'block',
      getPropertyValue: () => '',
    }),
    viewport: { classList: { contains: () => false, remove() {}, toggle() {} } },
    world: { style: { zoom: '' } },
    board: () => expBoard,
    hierarchy: expTree,
    visibility: { hidden: new Set(), dimmed: new Set() },
    cardIndex: expCardIndex,
    activePositions: () => virtualPos,
    cardRect: (n) => ({ ...n, w: n.w || 180, h: n.h || 60 }),
    displayedLayout: () => ({ options: expBoard.settings.layout, guides: [] }),
    edgeStyle: () => ({ color: '#64748b', width: 2, dash: 'solid', arrow: 'none', shape: 'curve' }),
    lineDashes: {},
    branchEdgeCurve: (_edge, from, to) => ({
      path: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
      label: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    }),
    cardColors: () => ({ fill: '#ffffff', stroke: '#e2e8f0', ink: '#0f172a', soft: '#475569' }),
    cardFontSize: () => 14,
    cardProfile: () => 'title',
    titleOf: (n) => n.title,
    CanvasData,
    CanvasLayout,
    CanvasViews: {
      frameMetrics: { padX: 20, padTop: 16, padBottom: 18, radius: 14, labelHeight: 22, labelGap: 5, labelRadius: 5 },
      isFocused: () => true,
      isAutoDepthActive: () => false,
      orderedFrames: (x) => x,
      frameRect: () => null,
      paddedBounds: () => null,
      frameLabelInk: () => '#ffffff',
    },
  });
  const exported = CanvasExport.scene();
  expect(exported).not.toBeNull();
  const cardRectShapes = exported.shapes.filter((s) => s.type === 'rect' && s.w >= 180);
  expect(cardRectShapes.some((s) => s.x === 10 && s.y === 20)).toBe(true);
  expect(cardRectShapes.some((s) => s.x === 290 && s.y === 30)).toBe(true);
  expect(cardRectShapes.some((s) => s.x >= 900)).toBe(false);

  const nodes = [{ id: 'root', x: 0, y: 0, w: 200, h: 100, tone: 'topic', title: '总纲', body: '', order: 0 }];
  const edges = [];
  for (let i = 0; i < 4; i++) {
    const l1 = `l1-${i}`;
    nodes.push({ id: l1, x: 500 + i * 10, y: i * 10, w: 180, h: 80, tone: 'topic', title: `分支${i}`, body: '', order: i });
    edges.push({ id: `e-${l1}`, from: 'root', to: l1, kind: 'branch', label: '' });
    for (let j = 0; j < 3; j++) {
      const l2 = `l2-${i}-${j}`;
      nodes.push({ id: l2, x: 900 + i * 20, y: j * 20, w: 180, h: 80, tone: 'idea', title: `主题${i}-${j}`, body: '正文', order: j });
      edges.push({ id: `e-${l2}`, from: l1, to: l2, kind: 'branch', label: '' });
      for (let k = 0; k < 2; k++) {
        const l3 = `l3-${i}-${j}-${k}`;
        nodes.push({ id: l3, x: 1200 + i * 20, y: j * 20 + k * 50, w: 180, h: 80, tone: 'action', title: `明细${i}-${j}-${k}`, body: '长文', order: k });
        edges.push({ id: `e-${l3}`, from: l2, to: l3, kind: 'branch', label: '' });
      }
    }
  }
  const b = {
    id: 'rev-board',
    name: '审查回归',
    view: null,
    nodes,
    edges,
    settings: { ...CanvasData.newSettings(), detail: 'full', folded: [], layout: { ...CanvasData.newSettings().layout, mode: 'right' } },
  };
  const makeEl = () => {
    const attrs = new Map();
    return {
      hidden: false, dataset: {}, style: { setProperty() {}, removeProperty() {} }, className: '', textContent: '', innerHTML: '',
      children: [], offsetWidth: 0, offsetHeight: 0,
      setAttribute(k, v) { attrs.set(k, String(v)); }, getAttribute(k) { return attrs.get(k); },
      querySelector() { return null; }, querySelectorAll() { return []; },
      replaceChildren(...items) { this.children = items; },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    };
  };
  let hierarchy = CanvasLayout.tree(b.nodes, b.edges);
  let visibility = { hidden: new Set(), dimmed: new Set() };
  let camera = { x: 0, y: 0, scale: 1 };
  const elements = new Map([
    ['#view-focus-strip', makeEl()], ['#view-focus-name', makeEl()], ['#view-focus-master', makeEl()],
    ['#view-focus-back', makeEl()], ['#view-filter-strip', makeEl()], ['#depth-bar', makeEl()],
    ['#detail-bar', makeEl()], ['#views-panel', Object.assign(makeEl(), { hidden: true })],
  ]);
  const cardIndex = new Map(b.nodes.map((n) => [n.id, { element: makeEl(), size: null }]));
  const nodeBy = (id) => b.nodes.find((n) => n.id === id);
  const snapshots = [];
  let CanvasViews;
  const render = () => {
    hierarchy = CanvasLayout.tree(b.nodes, b.edges);
    visibility = CanvasViews.visibility(hierarchy);
    CanvasViews.refresh();
  };
  const shiftFoldedDescendants = (deltas, tree = hierarchy) => {
    for (const [id, d] of deltas) {
      if (!b.settings.folded.includes(id)) continue;
      for (const subId of CanvasLayout.subtree(tree, id)) {
        if (subId === id) continue;
        const sub = nodeBy(subId);
        if (sub && !sub.pinned) {
          sub.x += d.dx;
          sub.y += d.dy;
        }
      }
    }
  };
  const applyChange = (fn) => {
    if (!CanvasViews.isFocused() && CanvasViews.isAutoDepthActive()) CanvasViews.materializeAutoDepth();
    snapshots.push(structuredClone({ nodes: b.nodes, edges: b.edges, folded: b.settings.folded, detail: b.settings.detail }));
    fn();
    render();
  };
  CanvasViews = new Function('ctx', `with(ctx){\n${viewsSrc}\nreturn CanvasViews;\n}`)({
    document: { documentElement: { dataset: { chrome: 'light' } }, activeElement: null, createElement: () => makeEl(), querySelector: () => null, querySelectorAll: () => [] },
    $: (s) => elements.get(s) || null,
    controls: { 'view-options': makeEl(), outline: makeEl() },
    board: () => b,
    get hierarchy() { return hierarchy; },
    get visibility() { return visibility; },
    get camera() { return camera; },
    set camera(v) { camera = v; },
    cardRect: (n) => n,
    inlineEdit: null,
    cardProfile: (n) => (n.body.trim() ? 'note' : 'title'),
    placeCard() {},
    cardIndex,
    nodeBy,
    noteIds: () => [],
    setSelected() {},
    boundsOf: () => ({ left: 0, top: 0, right: 200, bottom: 100, w: 200, h: 100 }),
    coordinate: (v) => Math.round(v * 100) / 100,
    shiftFoldedDescendants,
    applyChange,
    render,
    CanvasLayout,
    CanvasData,
    CanvasInspector: { close() {} },
    icon: () => '',
    toast() {},
    focusCanvas() {},
    animateCamera: (cam) => { camera = { ...cam }; },
    fitNodes() {},
    fitView() {},
    capturePositions: () => new Map(),
    animatePositions() {},
    layoutAnchor: () => null,
    titleOf: (n) => n.title,
    reveal() {},
    viewport: makeEl(),
    scheduleMap() {},
  });

  expect(CanvasViews.maybeApplyAutoDepth()).toBe(true);
  const snapsBeforeDetail = snapshots.length;
  CanvasViews.setDetail('title');
  expect(CanvasViews.effectiveDetail()).toBe('title');
  expect(b.settings.detail).toBe('full');
  expect(snapshots.length).toBe(snapsBeforeDetail);

  const masterBeforeFocus = { x: nodeBy('l2-0-1').x, y: nodeBy('l2-0-1').y };
  CanvasViews.focus('l1-0');
  const focusPos = CanvasViews.activePositions();
  expect(CanvasViews.adoptAsChildren(['l2-0-1'], 'l2-0-0', new Map([['l2-0-1', { x: 9999, y: 9999 }]]))).toBe(true);
  expect(nodeBy('l2-0-1').x).toBe(masterBeforeFocus.x);
  expect(nodeBy('l2-0-1').y).toBe(masterBeforeFocus.y);
  expect(b.settings.folded).toEqual([]);
  expect(hierarchy.parent.get('l2-0-1')).toBe('l2-0-0');
  expect(focusPos.has('l2-0-1')).toBe(true);

  CanvasViews.setDetail('summary');
  expect(b.settings.detail).toBe('summary');
  CanvasViews.exitFocus(true);
  expect(CanvasViews.effectiveDetail()).toBe('summary');

  const hub = nodeBy('l2-1-0');
  const child = nodeBy('l3-1-0-0');
  const origRelDx = child.x - hub.x;
  const origRelDy = child.y - hub.y;
  const autoBeforeAdopt = CanvasViews.activePositions();
  const hubVirt = autoBeforeAdopt.get('l2-1-0');
  expect(CanvasViews.adoptAsChildren(['l2-1-0'], 'l1-2', new Map([['l2-1-0', { x: hubVirt.x + 120, y: hubVirt.y + 80 }]]))).toBe(true);
  expect(CanvasViews.isAutoDepthActive()).toBe(false);
  expect(snapshots.at(-1).folded.length).toBeGreaterThan(0);
  expect(nodeBy('l3-1-0-0').x - nodeBy('l2-1-0').x).toBe(origRelDx);
  expect(nodeBy('l3-1-0-0').y - nodeBy('l2-1-0').y).toBe(origRelDy);

  b.id = 'rev-board-2';
  b.settings.folded = [];
  b.settings.layout.mode = 'right';
  render();
  expect(CanvasViews.maybeApplyAutoDepth()).toBe(true);
  b.settings.layout.mode = 'free';
  CanvasViews.syncWithBoard();
  expect(CanvasViews.isAutoDepthActive()).toBe(false);

  b.settings.layout.mode = 'right';
  b.settings.folded = [];
  render();
  expect(CanvasViews.canCollapseAll()).toBe(true);
  expect(CanvasViews.toggleExpandCollapseAll()).toBe('collapse');
  expect(b.settings.folded).toEqual(['root']);
  expect(CanvasViews.canCollapseAll()).toBe(false);
  expect(CanvasViews.toggleExpandCollapseAll()).toBe('expand');
  expect(b.settings.folded).toEqual([]);
  expect(CanvasViews.canCollapseAll()).toBe(true);

  CanvasViews.focus('l1-0');
  expect(CanvasViews.canCollapseAll()).toBe(true);
  expect(CanvasViews.toggleExpandCollapseAll()).toBe('collapse');
  expect(CanvasViews.effectiveFolded(hierarchy).size).toBeGreaterThan(0);
  expect(b.settings.folded).toEqual([]);
  expect(CanvasViews.canCollapseAll()).toBe(false);
  expect(CanvasViews.toggleExpandCollapseAll()).toBe('expand');
  expect(CanvasViews.effectiveFolded(hierarchy).size).toBe(0);
  CanvasViews.exitFocus(true);
});
