const supportsCrispZoom = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('zoom', '1.5');
let worldZoom = 1;
let crispZoomTimer = 0;

function syncZoomCardGeometry() {
  const dirtyIds = new Set();
  for (const [id, view] of cardIndex) {
    if (view.element.hidden || !view.element.offsetWidth) {
      view.size = null;
      continue;
    }
    const w = view.element.offsetWidth;
    const h = view.element.offsetHeight;
    if (!view.size || view.size.w !== w || view.size.h !== h) {
      view.size = { w, h };
      dirtyIds.add(id);
    }
  }
  if (!dirtyIds.size) return;
  const positions = activePositions();
  renderEdges(positions, dirtyIds);
  CanvasViews.renderFrames(positions, visibility.hidden, null, !!layoutDraft);
}

function applyWorldTransform(left, top, settle = false) {
  const s = camera.scale;
  const prevZoom = worldZoom;
  const wantCrisp = supportsCrispZoom && s > 1 + 1e-4;
  const scaleMatches = Math.abs(s - worldZoom) < 1e-4;
  const activeZoom = Boolean(cameraAnim?.zooming || nativeGesture || gesture?.kind === 'pinch');
  if (settle || (!activeZoom && scaleMatches && (wantCrisp || worldZoom === 1))) {
    clearTimeout(crispZoomTimer);
    crispZoomTimer = 0;
    const snapLeft = Math.round(left);
    const snapTop = Math.round(top);
    if (wantCrisp) {
      worldZoom = s;
      world.style.zoom = String(s);
      world.style.transform = 'translate(' + (snapLeft / s) + 'px,' + (snapTop / s) + 'px)';
    } else {
      worldZoom = 1;
      world.style.zoom = '';
      world.style.transform = Math.abs(s - 1) < 1e-4
        ? 'translate(' + snapLeft + 'px,' + snapTop + 'px)'
        : 'translate(' + snapLeft + 'px,' + snapTop + 'px) scale(' + s + ')';
    }
    if (Math.abs(worldZoom - prevZoom) > 1e-4) syncZoomCardGeometry();
    return;
  }
  worldZoom = 1;
  world.style.zoom = '';
  world.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0) scale(' + s + ')';
  if (Math.abs(worldZoom - prevZoom) > 1e-4) syncZoomCardGeometry();
  clearTimeout(crispZoomTimer);
  crispZoomTimer = setTimeout(() => {
    crispZoomTimer = 0;
    if (cameraAnim?.zooming || panInertiaFrame || nativeGesture || gesture?.kind === 'pinch' || gesture?.kind === 'pan') return;
    const { width, height } = viewportSize();
    applyWorldTransform(width / 2 - camera.x * camera.scale, height / 2 - camera.y * camera.scale, true);
    positionSelectionBar();
    positionSourcePopover();
    inlineEdit?.positionTonePopover?.();
  }, 140);
}

function showBoardView() {
  cancelCameraAnimation();
  const current = board();
  if (typeof CanvasViews !== 'undefined' && CanvasViews.maybeApplyAutoDepth?.()) return;
  if (current.view) {
    camera = { ...current.view };
    paintView(true);
  } else if (current.id === 'starter' && viewport.clientWidth < 710 && nodeBy('subject')) {
    const subject = cardRect(nodeBy('subject'));
    setCamera(subject.x + subject.w / 2, subject.y + subject.h / 2, .88, true);
  } else {
    fitView({ instant: true });
  }
}

const OVERVIEW_SCALE = .45;

function paintView(settle = false) {
  const { width, height } = viewportSize();
  const left = width / 2 - camera.x * camera.scale;
  const top = height / 2 - camera.y * camera.scale;
  applyWorldTransform(left, top, settle);
  viewport.style.setProperty('--canvas-scale', camera.scale);
  const spacing = board().settings.appearance.gridSize * camera.scale * (camera.scale < .5 ? 2 : 1) * (camera.scale < .22 ? 2 : 1);
  viewport.style.backgroundSize = spacing + 'px ' + spacing + 'px';
  viewport.style.backgroundPosition = (left % spacing) + 'px ' + (top % spacing) + 'px';
  viewport.classList.toggle('is-overview', camera.scale < OVERVIEW_SCALE);
  viewport.classList.toggle('is-zoomed-out', camera.scale < .4);
  viewport.style.setProperty('--glance-scale', Math.max(.025, Math.round(camera.scale * 40) / 40));
  $('#zoom-value').textContent = Math.round(camera.scale * 100) + '%';
  positionSelectionBar();
  positionSourcePopover();
  inlineEdit?.positionTonePopover?.();
  if (camera.scale >= OVERVIEW_SCALE || gesture) hideGlancePreview();
  else positionGlancePreview();
  scheduleMap();
}

function reveal(node, center = false) {
  const { x, y, w, h } = cardRect(positionedNode(node));
  const { width, height } = viewportSize();
  const safe = canvasSafeInsets();
  const zoom = Math.max(camera.scale, .7);
  const left = width / 2 + (x - camera.x) * camera.scale;
  const top = height / 2 + (y - camera.y) * camera.scale;
  const outside = left < safe.left || left + w * camera.scale > width - safe.right ||
    top < safe.top || top + h * camera.scale > height - safe.bottom;
  if (center || outside) {
    animateCamera({
      x: x + w / 2 - (safe.left - safe.right) / (2 * zoom),
      y: y + h / 2 - (safe.top - safe.bottom) / (2 * zoom),
      scale: zoom,
    }, { duration: 240 });
  }
}

function isInView(node) {
  const { x, y, w, h } = cardRect(positionedNode(node));
  const size = viewportSize();
  const halfWidth = size.width / (2 * camera.scale);
  const halfHeight = size.height / (2 * camera.scale);
  return x < camera.x + halfWidth && x + w > camera.x - halfWidth &&
    y < camera.y + halfHeight && y + h > camera.y - halfHeight;
}

function svg(name, attributes) {
  const element = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function connectionSide(from, to, forceHorizontal = false) {
  const dx = to.x + to.w / 2 - from.x - from.w / 2;
  const dy = to.y + to.h / 2 - from.y - from.h / 2;
  const horizontal = forceHorizontal || Math.abs(dx) - (from.w + to.w) / 2 > 38 || Math.abs(dx) >= Math.abs(dy) * .94;
  if (horizontal) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

const sideVectors = {
  right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, down: { x: 0, y: 1 }, bottom: { x: 0, y: 1 }, up: { x: 0, y: -1 }, top: { x: 0, y: -1 },
};

function unitVector(x, y, fallback) {
  const length = Math.hypot(x, y);
  return length > 0.001 ? { x: x / length, y: y / length } : fallback;
}

function linkCurve(from, to, forceRight = false, shape = "curve", side = connectionSide(from, to, forceRight), startSide = null) {
  const aMid = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const bMid = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const horizontal = side === 'left' || side === 'right';
  const sign = side === 'left' || side === 'up' ? -1 : 1;
  const direction = horizontal ? { x: sign, y: 0 } : { x: 0, y: sign };
  const backward = { x: -direction.x, y: -direction.y };
  const aDir = startSide && sideVectors[startSide] ? sideVectors[startSide] : (forceRight ? { x: 1, y: 0 } : direction);
  const a = { x: aMid.x + aDir.x * (from.w / 2 + 2), y: aMid.y + aDir.y * (from.h / 2 + 2) };
  const b = {
    x: bMid.x - direction.x * (to.w / 2 + (to.w ? 3 : 0)),
    y: bMid.y - direction.y * (to.h / 2 + (to.h ? 3 : 0)),
  };
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const ends = (startDir, endDir) => ({
    start: { x: a.x, y: a.y, dx: startDir.x, dy: startDir.y },
    end: { x: b.x, y: b.y, dx: endDir.x, dy: endDir.y },
  });
  const straight = () => ({
    path: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, label: middle,
    ...ends(unitVector(a.x - b.x, a.y - b.y, backward), unitVector(b.x - a.x, b.y - a.y, direction)),
  });
  if (shape === 'straight') return straight();
  if (shape === 'elbow') {
    const r = Math.min(12, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2);
    if (r < 1) return straight();
    const sx = b.x >= a.x ? 1 : -1;
    const sy = b.y >= a.y ? 1 : -1;
    const path = horizontal
      ? `M ${a.x} ${a.y} H ${middle.x - sx * r} Q ${middle.x} ${a.y} ${middle.x} ${a.y + sy * r} V ${b.y - sy * r} Q ${middle.x} ${b.y} ${middle.x + sx * r} ${b.y} H ${b.x}`
      : `M ${a.x} ${a.y} V ${middle.y - sy * r} Q ${a.x} ${middle.y} ${a.x + sx * r} ${middle.y} H ${b.x - sx * r} Q ${b.x} ${middle.y} ${b.x} ${middle.y + sy * r} V ${b.y}`;
    return horizontal
      ? { path, label: middle, ...ends({ x: -sx, y: 0 }, { x: sx, y: 0 }) }
      : { path, label: middle, ...ends({ x: 0, y: -sy }, { x: 0, y: sy }) };
  }
  const forward = (b.x - a.x) * direction.x + (b.y - a.y) * direction.y;
  const bend = forward > 0 && (!forceRight || sign > 0) && (!startSide || aDir.x === direction.x && aDir.y === direction.y)
    ? Math.min(forward * .56, 280)
    : clamp(Math.hypot(b.x - a.x, b.y - a.y) * .39, 28, 220);
  const c = { x: a.x + aDir.x * bend, y: a.y + aDir.y * bend };
  const d = { x: b.x - direction.x * bend, y: b.y - direction.y * bend };
  return {
    path: 'M ' + a.x + ' ' + a.y + ' C ' + c.x + ' ' + c.y + ' ' + d.x + ' ' + d.y + ' ' + b.x + ' ' + b.y,
    label: { x: (a.x + 3 * c.x + 3 * d.x + b.x) / 8, y: (a.y + 3 * c.y + 3 * d.y + b.y) / 8 },
    ...ends(unitVector(a.x - c.x, a.y - c.y, backward), unitVector(b.x - d.x, b.y - d.y, direction)),
  };
}

function roundedOrthogonalPath(points, maxRadius = 10) {
  const clean = [];
  for (const p of points) {
    const prev = clean.at(-1);
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 0.5) clean.push(p);
  }
  for (let i = clean.length - 2; i >= 1; i--) {
    const a = clean[i - 1], b = clean[i], c = clean[i + 1];
    const colX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5 && (b.y - a.y) * (c.y - b.y) >= 0;
    const colY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5 && (b.x - a.x) * (c.x - b.x) >= 0;
    if (colX || colY) clean.splice(i, 1);
  }
  if (clean.length < 2) return '';
  const parts = [`M ${clean[0].x} ${clean[0].y}`];
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1], curr = clean[i], next = clean[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(maxRadius, i === 1 ? d1 : d1 / 2, i === clean.length - 2 ? d2 : d2 / 2);
    if (r < 0.5) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }
    const inX = curr.x + ((prev.x - curr.x) / d1) * r;
    const inY = curr.y + ((prev.y - curr.y) / d1) * r;
    const outX = curr.x + ((next.x - curr.x) / d2) * r;
    const outY = curr.y + ((next.y - curr.y) / d2) * r;
    parts.push(`L ${inX} ${inY} Q ${curr.x} ${curr.y} ${outX} ${outY}`);
  }
  const last = clean.at(-1);
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

function routedBranchCurve(from, to, siblings, nodeGap = 24, reverse = false) {
  const rightSide = to.x >= from.x + from.w;
  const leftSide = !rightSide && to.x + to.w <= from.x;
  if (!rightSide && !leftSide) return null;
  const between = siblings.filter(s => rightSide
    ? s.x >= from.x + from.w && s.x + s.w <= to.x
    : s.x + s.w <= from.x && s.x >= to.x + to.w);
  if (!between.length) return null;
  const laneTop = to.y - Math.min(nodeGap, 24);
  if (between.some(s => s.y < to.y && s.y + s.h > laneTop)) return null;
  const sx = rightSide ? 1 : -1;
  const parentEdge = rightSide ? from.x + from.w : from.x;
  const nearestEdge = rightSide ? Math.min(...between.map(s => s.x)) : Math.max(...between.map(s => s.x + s.w));
  const prevEdge = rightSide ? Math.max(...between.map(s => s.x + s.w)) : Math.min(...between.map(s => s.x));
  const childEdge = rightSide ? to.x : to.x + to.w;
  const spineX = (parentEdge + nearestEdge) / 2;
  const gutterX = (prevEdge + childEdge) / 2;
  const laneY = to.y - Math.min(nodeGap, 24) / 2;
  const a = { x: parentEdge + sx * 2, y: from.y + from.h / 2 };
  const b = { x: childEdge - sx * (to.w ? 3 : 0), y: to.y + to.h / 2 };
  const waypoints = [
    a,
    { x: spineX, y: a.y },
    { x: spineX, y: laneY },
    { x: gutterX, y: laneY },
    { x: gutterX, y: b.y },
    b,
  ];
  const path = roundedOrthogonalPath(reverse ? waypoints.reverse() : waypoints, 10);
  const start = { x: a.x, y: a.y, dx: -sx, dy: 0 };
  const end = { x: b.x, y: b.y, dx: sx, dy: 0 };
  return {
    path,
    label: { x: (spineX + gutterX) / 2, y: laneY },
    start: reverse ? end : start,
    end: reverse ? start : end,
  };
}

function branchEdgeCurve(edge, from, to, rects, tree, layoutOptions, shape) {
  const mode = layoutOptions.mode;
  const isForward = tree.parent.get(edge.to) === edge.from;
  const isReverse = !isForward && tree.parent.get(edge.from) === edge.to;
  if ((mode === 'right' || mode === 'double') && (isForward || isReverse)) {
    const parentId = isForward ? edge.from : edge.to;
    const childId = isForward ? edge.to : edge.from;
    const parentRect = isForward ? from : to;
    const childRect = isForward ? to : from;
    const siblings = (tree.children.get(parentId) || [])
      .filter(id => id !== childId && rects.has(id))
      .map(id => rects.get(id));
    const routed = routedBranchCurve(parentRect, childRect, siblings, layoutOptions.nodeGap, isReverse);
    if (routed) return routed;
  }
  const side = mode === 'down' && isForward && to.y >= from.y + from.h ? 'down' : undefined;
  return linkCurve(from, to, false, shape, side);
}

let nodeDepths = new Map();

function mixHex(hexA, hexB, ratio) {
  if (!/^#[0-9a-f]{6}$/i.test(hexA || '') || !/^#[0-9a-f]{6}$/i.test(hexB || '')) return hexA || hexB;
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const mix = shift => Math.round(((a >> shift) & 255) * (1 - ratio) + ((b >> shift) & 255) * ratio);
  return '#' + [16, 8, 0].map(shift => clamp(mix(shift), 0, 255).toString(16).padStart(2, '0')).join('');
}

function isDarkHex(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return false;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.35;
}

function paintAppearance() {
  const current = board();
  const appearance = current.settings.appearance;
  const dark = isDarkHex(appearance.background);
  document.documentElement.dataset.chrome = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) colorSchemeMeta.setAttribute('content', dark ? 'dark' : 'light');
  const themeBtn = $('#theme-toggle');
  if (themeBtn) {
    themeBtn.setAttribute('aria-pressed', String(dark));
    themeBtn.title = dark ? '切换为晨雾纸白浅色外观' : '切换为静谧夜色深色外观';
    themeBtn.querySelector('use')?.setAttribute('href', dark ? '#i-sun' : '#i-theme');
  }
  viewport.dataset.grid = appearance.grid;
  viewport.style.setProperty('--grid-dots', appearance.gridColor + (dark ? '60' : '78'));
  viewport.style.setProperty('--grid-ink', appearance.gridColor + (dark ? '44' : '58'));
  const accentHex = /^#[0-9a-f]{6}$/i.test(appearance.accent || '') ? appearance.accent : (dark ? '#10b981' : '#0f766e');
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--board-accent', appearance.accent);
  rootStyle.setProperty('--guide-ink', appearance.accent);
  rootStyle.setProperty('--canvas', appearance.background);
  rootStyle.setProperty('--topic-bg-start', mixHex(accentHex, '#081116', 0.68));
  rootStyle.setProperty('--topic-bg-end', mixHex(accentHex, '#0b171d', 0.54));
  rootStyle.setProperty('--topic-line', mixHex(accentHex, '#081116', 0.62));
  rootStyle.setProperty('--topic-sub', mixHex(accentHex, '#ffffff', 0.80));
  rootStyle.setProperty('--topic-accent', mixHex(accentHex, '#ffffff', 0.52));
  rootStyle.setProperty('--topic-map', mixHex(accentHex, '#0b171d', 0.56));

  inheritedBranches = new Map();
  nodeDepths = new Map();
  const nodes = new Map(current.nodes.map(node => [node.id, node]));
  const queue = hierarchy.roots.map(id => [id, 0]);
  for (const id of hierarchy.roots) nodeDepths.set(id, 0);
  while (queue.length) {
    const [id, depth] = queue.shift();
    const parentId = hierarchy.parent.get(id);
    inheritedBranches.set(id, {
      ...(parentId ? inheritedBranches.get(parentId) : null),
      ...nodes.get(id)?.branchStyle,
    });
    for (const child of hierarchy.children.get(id) || []) {
      if (!nodeDepths.has(child)) {
        nodeDepths.set(child, depth + 1);
        queue.push([child, depth + 1]);
      }
    }
  }
  if (desktop && (dark !== lastDesktopDark || appearance.background !== lastDesktopBg)) {
    lastDesktopDark = dark;
    lastDesktopBg = appearance.background;
    desktop.postMessage({ operation: 'window-chrome', dark, background: appearance.background }).catch(() => {});
  }
}

const lineDashes = { dashed: '7 5', dotted: '1 5' };

function edgeStyle(edge) {
  const { appearance } = board().settings;
  const branch = edge.kind === 'branch';
  const inherited = hierarchy.parent.get(edge.to) === edge.from
    ? inheritedBranches.get(edge.to)
    : { ...inheritedBranches.get(edge.from), ...nodeBy(edge.to)?.branchStyle };
  const dark = isDarkHex(appearance.background);
  const depth = nodeDepths.get(edge.from) ?? 1;
  const defaultWidth = branch ? (depth === 0 ? 2.2 : depth === 1 ? 1.65 : 1.25) : 1.5;
  return {
    color: branch ? (dark ? '#475569' : '#64748b') : (dark ? '#64748b' : '#94a3b8'),
    width: defaultWidth, shape: 'curve', dash: 'solid', arrow: branch ? 'none' : 'end',
    ...(branch ? appearance.branch : appearance.link),
    ...(branch ? inherited : {}),
    ...edge.style,
  };
}

function ensureEdgeMarker(color) {
  const id = 'edge-arrow-' + color.slice(1).toLowerCase();
  if (!markerColors.has(id)) {
    markerColors.add(id);
    const marker = svg('marker', {
      id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse',
    });
    marker.append(svg('path', {
      d: 'M2 1.8L8.2 5L2 8.2', fill: 'none', stroke: color,
      'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
    $('#edge-markers').append(marker);
  }
  return 'url(#' + id + ')';
}

function renderEdges(positions = activePositions(), dirtyNodeIds = null) {
  const effectiveList = effectiveNodes(positions);
  const nodes = new Map(effectiveList.filter(node => !visibility.hidden.has(node.id)).map(node => [node.id, cardRect(node)]));
  const layout = displayedLayout().options;
  const orientedTree = layout.rootId && hierarchy.parent.has(layout.rootId)
    ? CanvasLayout.orient(effectiveList, hierarchy, layout.rootId)
    : hierarchy;
  const horizontalTree = layout.mode === 'right' || layout.mode === 'double';
  const dirtyParents = dirtyNodeIds && horizontalTree
    ? new Set([...dirtyNodeIds].map(id => orientedTree.parent.get(id)).filter(Boolean))
    : null;
  const currentEdges = board().edges;
  const visibleEdgeIds = new Set();
  for (const edge of currentEdges) {
    if (nodes.has(edge.from) && nodes.has(edge.to)) visibleEdgeIds.add(edge.id);
  }
  for (const [id, view] of edgeIndex) {
    if (!visibleEdgeIds.has(id)) {
      view.element.remove();
      edgeIndex.delete(id);
    }
  }

  for (const edge of currentEdges) {
    if (!visibleEdgeIds.has(edge.id)) continue;
    let view = edgeIndex.get(edge.id);
    const dimmed = visibility.dimmed.has(edge.from) || visibility.dimmed.has(edge.to);
    const active = selection.kind === 'edge' && selection.id === edge.id;
    if (view && dirtyNodeIds && !dirtyNodeIds.has(edge.from) && !dirtyNodeIds.has(edge.to) &&
        !(dirtyParents?.has(edge.from) || dirtyParents?.has(edge.to))) {
      view.element.classList.toggle('is-dimmed', dimmed);
      view.path.classList.toggle('selected', active);
      continue;
    }

    const style = edgeStyle(edge);
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const curve = branchEdgeCurve(edge, from, to, nodes, orientedTree, layout, style.shape);

    if (!view) {
      const element = svg('g', { 'data-edge': edge.id, role: 'group' });
      const path = svg('path', { class: 'edge ' + edge.kind });
      const hit = svg('path', { class: 'edge-hit', 'aria-hidden': 'true' });
      element.append(path, hit);
      edgeLayer.append(element);
      view = { element, path, hit, labelBg: null, labelText: null };
      edgeIndex.set(edge.id, view);
      lastConnectedEdgeIds.delete(edge.id);
    }

    view.element.setAttribute('aria-label', edge.label || '卡片连线');
    view.element.classList.toggle('is-dimmed', dimmed);
    const connected = lastConnectedEdgeIds.has(edge.id);
    view.path.className.baseVal = 'edge ' + edge.kind + (active ? ' selected' : '') + (connected ? ' is-connected' : '');
    view.path.setAttribute('d', curve.path);
    view.hit.setAttribute('d', curve.path);
    view.path.style.setProperty('--edge-color', style.color);
    view.path.style.setProperty('--edge-width', style.width + 'px');

    if (style.arrow === 'end' || style.arrow === 'both') view.path.style.setProperty('--edge-end', ensureEdgeMarker(style.color));
    else view.path.style.removeProperty('--edge-end');
    if (style.arrow === 'start' || style.arrow === 'both') view.path.style.setProperty('--edge-start', ensureEdgeMarker(style.color));
    else view.path.style.removeProperty('--edge-start');

    if (lineDashes[style.dash]) view.path.setAttribute('stroke-dasharray', lineDashes[style.dash]);
    else view.path.removeAttribute('stroke-dasharray');
    if (style.dash === 'dotted') view.path.setAttribute('stroke-linecap', 'round');
    else view.path.removeAttribute('stroke-linecap');

    if (edge.label) {
      const label = [...edge.label].length > 20 ? [...edge.label].slice(0, 20).join('') + '…' : edge.label;
      const { x, y } = curve.label;
      const width = [...label].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 12 : 7), 16);
      if (!view.labelBg) {
        view.labelBg = svg('rect', { height: 20, rx: 10, class: 'edge-label-bg' });
        view.labelText = svg('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'edge-label' });
        view.hit.before(view.labelBg, view.labelText);
      }
      view.labelBg.setAttribute('x', x - width / 2);
      view.labelBg.setAttribute('y', y - 10);
      view.labelBg.setAttribute('width', width);
      view.labelText.setAttribute('x', x);
      view.labelText.setAttribute('y', y);
      view.labelText.textContent = label;
    } else if (view.labelBg) {
      view.labelBg.remove();
      view.labelText.remove();
      view.labelBg = null;
      view.labelText = null;
    }
  }
}

function placeCard(element, node) {
  element.style.transform = 'translate(' + node.x + 'px,' + node.y + 'px)';
  const profile = element.dataset.profile;
  const compactPill = (profile === 'title' || profile === 'empty') && !element.hasAttribute('data-intrinsic');
  element.style.width = '';
  element.style.height = '';
  element.style.maxWidth = compactPill ? '254px' : node.w + 'px';
}

const priorityLabels = {
  star: ['★', '星标'], low: ['↓', '低优先级'], medium: ['●', '中优先级'], high: ['↑', '高优先级'],
};

function cardChip(label, { color, mark, pin = false, subBoardId = null, drillBranchId = null, drillFolded = false, progress = null, sourcesForId = null, expanded = false } = {}) {
  const chip = document.createElement(subBoardId || drillBranchId || sourcesForId ? 'button' : 'span');
  chip.className = 'card-chip';
  if (subBoardId) {
    chip.type = 'button';
    chip.className += ' is-subboard';
    chip.dataset.subboard = subBoardId;
    chip.setAttribute('aria-label', '进入子画布 · ' + label);
  } else if (drillBranchId) {
    chip.type = 'button';
    chip.className += ' is-drill' + (drillFolded ? ' is-folded-drill' : '');
    chip.dataset.drillBranch = drillBranchId;
    chip.setAttribute('aria-label', label);
  } else if (sourcesForId) {
    chip.type = 'button';
    chip.className += ' is-sources';
    chip.dataset.cardSources = sourcesForId;
    chip.setAttribute('aria-haspopup', 'dialog');
    chip.setAttribute('aria-expanded', String(expanded));
    chip.setAttribute('aria-label', '查看' + label);
  } else if (progress) {
    chip.className += ' is-progress' + (progress.done === progress.total ? ' is-complete' : '');
    chip.style.setProperty('--progress', Math.round(progress.done / progress.total * 100) + '%');
  }
  chip.title = pin ? '自动布局时保留当前位置' : subBoardId ? '点击进入子画布' : drillBranchId ? '进入此分支的独立子脑图' : sourcesForId ? '点击查看来源与补充说明' : label;
  if (color || mark) {
    const indicator = document.createElement(mark ? 'span' : 'i');
    indicator.className = 'card-chip-mark';
    indicator.setAttribute('aria-hidden', 'true');
    if (mark) indicator.textContent = mark;
    if (color) indicator.style.setProperty('--chip-ink', color);
    chip.append(indicator);
  }
  if (pin || subBoardId || drillBranchId || sourcesForId) {
    const symbol = document.createElement('span');
    symbol.innerHTML = icon(pin ? 'pin' : subBoardId ? 'subboard' : drillBranchId ? 'target' : 'source');
    chip.append(symbol.firstElementChild);
  }
  if (!pin) {
    chip.append(document.createTextNode(label));
  }
  if (pin) chip.setAttribute('aria-label', label);
  return chip;
}

function compactUrlLabel(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    if (!path) return host + ' ↗';
    const shortPath = path.length > 18 ? path.slice(0, 17) + '…' : path;
    return host + shortPath + ' ↗';
  } catch {
    return rawUrl;
  }
}

function trimBareUrlSuffix(url) {
  let end = url.length;
  while (end > 0) {
    if (/[.,;:!?]/.test(url[end - 1])) {
      end--;
      continue;
    }
    if (url[end - 1] === ')') {
      let depth = 0;
      for (let i = 0; i < end - 1; i++) {
        if (url[i] === '(') depth++;
        else if (url[i] === ')' && depth > 0) depth--;
      }
      if (depth === 0) {
        end--;
        continue;
      }
    }
    break;
  }
  return [url.slice(0, end), url.slice(end)];
}

function appendExternalLink(container, href, label) {
  const link = document.createElement('a');
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = href;
  link.textContent = label ? `${label} ↗` : compactUrlLabel(href);
  container.append(link);
}

function scanMarkdownLink(text, start) {
  if (text[start] !== '[') return null;
  let bracketDepth = 1;
  let j = start + 1;
  while (j < text.length && bracketDepth > 0) {
    const ch = text[j];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '[') {
      bracketDepth++;
      if (bracketDepth > 32) return null;
    } else if (ch === ']') {
      bracketDepth--;
    }
    if (bracketDepth > 0) j++;
  }
  if (bracketDepth !== 0) return null;
  const label = text.slice(start + 1, j);
  if (!label.trim() || text[j + 1] !== '(') return null;
  const urlStart = j + 2;
  if (!/^https?:\/\//i.test(text.slice(urlStart))) return null;
  let parenDepth = 1;
  let k = urlStart;
  while (k < text.length && parenDepth > 0) {
    const ch = text[k];
    if (/[\s\u0000-\u001f\u007f]/.test(ch)) return null;
    if (ch === '(') {
      parenDepth++;
      if (parenDepth > 32) return null;
    } else if (ch === ')') {
      parenDepth--;
    }
    if (parenDepth > 0) k++;
  }
  if (parenDepth !== 0) return null;
  const href = safeExternalUrl(text.slice(urlStart, k));
  return href ? { end: k + 1, label, href } : null;
}

function appendNonMarkdownLinks(container, text) {
  if (!/https?:\/\//i.test(text)) {
    container.append(text);
    return;
  }
  const urlRe = /（(https?:\/\/[^\s）<>"']+)）|(https?:\/\/[^\s<>"'，。；：！？、【】《》「」『』（）\[\]]+)/gi;
  const labelBoundaryRe = /[（）()\n；·，。：]/;
  let lastIndex = 0;
  let match;
  while ((match = urlRe.exec(text)) !== null) {
    if (match[1]) {
      const gap = text.slice(lastIndex, match.index);
      let cut = gap.length;
      while (cut > 0 && !labelBoundaryRe.test(gap[cut - 1])) cut--;
      let rawLabel = gap.slice(cut);
      if (/https?:\/\//i.test(rawLabel)) rawLabel = rawLabel.replace(/^[\s\S]*https?:\/\//i, '');
      const trimmedLead = rawLabel.replace(/^\s+/, '');
      const label = trimmedLead.trim();
      if (!label) {
        urlRe.lastIndex = match.index + 1;
        continue;
      }
      const labelStart = match.index - trimmedLead.length;
      if (labelStart > lastIndex) container.append(text.slice(lastIndex, labelStart));
      const href = safeExternalUrl(match[1]);
      if (href) appendExternalLink(container, href, label);
      else container.append(text.slice(labelStart, match.index + match[0].length));
      lastIndex = match.index + match[0].length;
      continue;
    }
    const start = match.index;
    if (start > lastIndex) container.append(text.slice(lastIndex, start));
    const [rawUrl, suffix] = trimBareUrlSuffix(match[2]);
    const href = safeExternalUrl(rawUrl);
    if (href) {
      appendExternalLink(container, href, '');
      if (suffix) container.append(suffix);
    } else {
      container.append(match[0]);
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) container.append(text.slice(lastIndex));
}

function appendLinkedText(container, text) {
  let plainStart = 0;
  let closePos = text.indexOf('](');
  let idx = closePos === -1 ? -1 : text.indexOf('[');
  while (idx !== -1 && closePos !== -1) {
    if (closePos < idx) {
      closePos = text.indexOf('](', idx);
      if (closePos === -1) break;
    }
    const md = scanMarkdownLink(text, idx);
    if (md) {
      if (idx > plainStart) appendNonMarkdownLinks(container, text.slice(plainStart, idx));
      appendExternalLink(container, md.href, md.label);
      plainStart = md.end;
      idx = text.indexOf('[', plainStart);
    } else {
      idx = text.indexOf('[', idx + 1);
    }
  }
  if (plainStart < text.length) appendNonMarkdownLinks(container, text.slice(plainStart));
}

function renderPlainCardBody(container, text) {
  const fragment = document.createDocumentFragment();
  const lines = text.split(/\r?\n/);
  let list = null;
  lines.forEach((line, index) => {
    const match = line.match(checklistLineRe);
    if (match) {
      if (!list) {
        list = document.createElement('ul');
        fragment.append(list);
      }
      const checked = match[2] !== ' ';
      const item = document.createElement('li');
      item.className = 'checklist-item';
      item.dataset.done = String(checked);
      const box = document.createElement('button');
      box.type = 'button';
      box.className = 'check-box';
      box.dataset.cardCheck = 'line:' + index;
      box.setAttribute('role', 'checkbox');
      box.setAttribute('aria-checked', String(checked));
      box.setAttribute('aria-label', checked ? '取消完成待办' : '完成待办');
      const copy = document.createElement('span');
      copy.className = 'check-text';
      appendLinkedText(copy, line.replace(/^\s*[-*]\s*\[[ xX✓]\]\s+/, ''));
      item.append(box, copy);
      list.append(item);
      return;
    }
    list = null;
    const row = document.createElement('div');
    if (line) appendLinkedText(row, line);
    else row.append(document.createElement('br'));
    fragment.append(row);
  });
  container.replaceChildren(fragment);
}

function linkifyRichElement(container) {
  const skipTags = new Set(['A', 'CODE', 'PRE', 'BUTTON', 'SCRIPT', 'STYLE']);
  function walk(node) {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (!/https?:\/\//i.test(child.textContent)) continue;
        const frag = document.createDocumentFragment();
        appendLinkedText(frag, child.textContent);
        child.replaceWith(frag);
      } else if (child.nodeType === Node.ELEMENT_NODE && !skipTags.has(child.tagName)) {
        walk(child);
      }
    }
  }
  walk(container);
}

function decorateRichChecklists(container) {
  let checkIndex = 0;
  for (const li of container.querySelectorAll('li[data-done]')) {
    const checked = li.getAttribute('data-done') === 'true';
    li.classList.add('checklist-item');
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'check-box';
    box.dataset.cardCheck = 'rich:' + (checkIndex++);
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(checked));
    box.setAttribute('aria-label', checked ? '取消完成待办' : '完成待办');
    const textWrap = document.createElement('span');
    textWrap.className = 'check-text';
    while (li.firstChild) textWrap.append(li.firstChild);
    li.append(box, textWrap);
  }
}

function cardDefaultsFor(id, settings) {
  const branchColor = inheritedBranches.get(id)?.color;
  const dark = isDarkHex(settings.appearance.background);
  const border = branchColor ? mixHex(branchColor, dark ? '#2a303c' : '#e2e8f0', 0.52) : undefined;
  const base = nodeBy(id)?.tone === 'topic'
    ? (({ fill, border: _b, text, ...rest }) => rest)(settings.appearance.card || {})
    : settings.appearance.card;
  return { ...base, ...(border ? { border } : {}) };
}

function decorateCard(view, node, settings, statusBy, tagBy, drillInfo = null, activeDetail = settings.detail) {
  const element = view.element;
  element.hidden = visibility.hidden.has(node.id);
  element.classList.toggle('is-dimmed', visibility.dimmed.has(node.id));
  element.dataset.detail = activeDetail;
  const style = { ...cardDefaultsFor(node.id, settings), ...node.style };
  const properties = {
    '--card-bg': style.fill, '--card-line': style.border, '--card-ink': style.text, '--card-sub': style.text,
    '--empty-fill': style.fill, '--empty-border': style.border, '--empty-text': style.text,
    '--plain-ink': style.text, '--card-font-size': style.size ? style.size + 'px' : '',
  };
  for (const [name, value] of Object.entries(properties)) {
    if (value) element.style.setProperty(name, value);
    else element.style.removeProperty(name);
  }
  if (style.shape) element.dataset.shape = style.shape;
  else delete element.dataset.shape;
  element.toggleAttribute('data-custom-fill', !!node.style?.fill);
  element.toggleAttribute('data-sized', !!style.size);
  const status = statusBy.get(node.status);
  const tags = (node.tags || []).map(id => tagBy.get(id)).filter(Boolean);
  const priority = priorityLabels[node.priority];
  const progress = checklistStats(node);
  const subBoard = node.subBoardId ? workspace.boards.find(item => item.id === node.subBoardId) : null;
  const subBoardInfo = subBoard ? [subBoard.id, subBoard.nodes.length] : null;
  const sourceCount = node.sources?.length || 0;
  const hasNote = !!node.note?.trim();
  const sourcesExpanded = openSourceCardId === node.id;
  const metaKey = JSON.stringify([status, tags, priority, node.pinned, progress, subBoardInfo, drillInfo, sourceCount, hasNote, sourcesExpanded]);
  if (view.metaKey !== metaKey) {
    const chips = [];
    if (drillInfo) {
      const drillLabel = drillInfo.folded ? `进入子图 · ${drillInfo.count} 卡` : `子图 · ${drillInfo.count}`;
      chips.push(cardChip(drillLabel, { drillBranchId: drillInfo.id, drillFolded: drillInfo.folded }));
    }
    if (subBoard) chips.push(cardChip(`子画布 · ${subBoard.nodes.length} 张卡`, { subBoardId: subBoard.id }));
    if (progress) chips.push(cardChip(`✓ ${progress.done}/${progress.total}`, { progress }));
    for (const tag of tags) chips.push(cardChip(tag.name, { color: tag.color }));
    if (priority) chips.push(cardChip(priority[1], { mark: priority[0] }));
    if (node.pinned) chips.push(cardChip('已固定', { pin: true }));
    if (sourceCount || hasNote) {
      const label = sourceCount && hasNote ? `来源 ${sourceCount} · 备注` : sourceCount ? `来源 ${sourceCount}` : '备注';
      chips.push(cardChip(label, { sourcesForId: node.id, expanded: sourcesExpanded }));
    }
    view.meta.replaceChildren(...chips);
    view.meta.hidden = !chips.length;
    view.status.hidden = !status;
    if (status) {
      view.status.style.setProperty('--chip-ink', status.color);
      view.status.lastElementChild.textContent = status.name;
      view.status.title = status.name;
      view.status.setAttribute('aria-label', '更改状态 · ' + status.name);
    }
    view.metaKey = metaKey;
  }
  element.toggleAttribute('data-has-status', !!status);
  element.toggleAttribute('data-intrinsic',
    (element.dataset.profile === 'title' || element.dataset.profile === 'empty') && !view.meta.hidden);
}

function foldSide(node, children, byId, lanes, mode) {
  if (mode === 'right' || mode === 'down') return mode;
  if (lanes.has(node.id)) return lanes.get(node.id);
  const counts = { right: 0, left: 0, down: 0, up: 0 };
  for (const child of children) {
    const side = lanes.get(child) || connectionSide(node, byId.get(child));
    counts[side] += 1;
  }
  return Object.keys(counts).reduce((best, side) => counts[side] > counts[best] ? side : best);
}

function createCardView(id) {
  const element = document.createElement('article');
  element.className = 'card';
  element.tabIndex = 0;
  element.dataset.card = id;
  element.innerHTML = '<div class="card-copy"><h2 class="card-title"></h2><button type="button" class="card-pill-drill" data-drill-branch hidden></button><div class="card-cover" hidden></div><div class="card-body flow-text"></div><button type="button" class="done-toggle" data-done-toggle hidden></button><div class="card-meta" hidden></div></div>' +
    '<button type="button" tabindex="-1" class="card-status" data-card-status hidden><i></i><span></span></button>' +
    '<div class="card-glance"><span aria-hidden="true"></span><small class="card-glance-sub" aria-hidden="true" hidden></small><button type="button" tabindex="-1" class="card-glance-drill" data-drill-branch hidden></button></div>' +
    '<button type="button" tabindex="-1" class="card-port" data-handle="link" data-port-side="top" aria-label="从上方连线" title="拖动连线"></button>' +
    '<button type="button" tabindex="-1" class="card-port" data-handle="link" data-port-side="right" aria-label="从右侧连线" title="拖动连线"></button>' +
    '<button type="button" tabindex="-1" class="card-port" data-handle="link" data-port-side="bottom" aria-label="从下方连线" title="拖动连线"></button>' +
    '<button type="button" tabindex="-1" class="card-port" data-handle="link" data-port-side="left" aria-label="从左侧连线" title="拖动连线"></button>' +
    '<button type="button" class="card-fold" data-card-fold hidden></button>' +
    '<button type="button" tabindex="-1" class="card-size" data-handle="resize" aria-label="调整卡片宽度" title="拖动调整换行宽度">' + icon('resize') + '</button>';
  cards.append(element);
  cardSizes.observe(element);
  const view = {
    element,
    title: element.querySelector('.card-title'),
    pillDrill: element.querySelector('.card-pill-drill'),
    status: element.querySelector('.card-status'),
    glance: element.querySelector('.card-glance span'),
    glanceSub: element.querySelector('.card-glance-sub'),
    glanceDrill: element.querySelector('.card-glance-drill'),
    cover: element.querySelector('.card-cover'),
    body: element.querySelector('.card-body'),
    doneToggle: element.querySelector('.done-toggle'),
    meta: element.querySelector('.card-meta'),
    fold: element.querySelector('.card-fold'),
  };
  cardIndex.set(id, view);
  return view;
}

function renderCards(nodes = board().nodes) {
  const { settings } = board();
  const statusBy = new Map(settings.statuses.map(status => [status.id, status]));
  const tagBy = new Map(settings.tags.map(tag => [tag.id, tag]));
  const positions = activePositions();
  const drawn = new Map(nodes.map(node => [node.id, positions?.has(node.id) ? { ...node, ...positions.get(node.id) } : node]));
  const layout = displayedLayout().options;
  const lanes = CanvasLayout.branchLanes(hierarchy, drawn, layout);
  const foldedSet = CanvasViews.effectiveFolded(hierarchy);
  const descCounts = CanvasLayout.descendantCounts(hierarchy);
  const focusedId = CanvasViews.focusedId?.() || null;
  const scopedDepths = focusedId ? CanvasLayout.nodeDepths(hierarchy, focusedId) : nodeDepths;
  for (const [id, view] of cardIndex) {
    if (!drawn.has(id)) {
      cardSizes.unobserve(view.element);
      view.element.remove();
      cardIndex.delete(id);
      lastNeighborIds.delete(id);
    }
  }
  const activeDetail = typeof CanvasViews !== 'undefined' && CanvasViews.effectiveDetail ? CanvasViews.effectiveDetail() : settings.detail;
  for (const node of drawn.values()) {
    if (!cardIndex.has(node.id)) {
      createCardView(node.id);
      lastNeighborIds.delete(node.id);
    }
    const view = cardIndex.get(node.id);
    const content = cardProfile(node);
    const profile = activeDetail === 'title' && content !== 'empty' ? 'title' : content;
    const prevProfile = view.element.dataset.profile;
    const prevDetail = view.element.dataset.detail;
    const prevTone = view.element.dataset.tone;
    const prevDepth = view.element.dataset.depth;
    const prevTitle = view.title.textContent;
    const prevWidth = view.element.style.maxWidth;
    const prevIntrinsic = view.element.hasAttribute('data-intrinsic');
    const prevHasStatus = view.element.hasAttribute('data-has-status');
    const prevFontSize = view.element.style.getPropertyValue('--card-font-size');
    const prevPillVisible = !view.pillDrill.hidden;
    const prevPillText = view.pillDrill.textContent;
    const masterDepth = nodeDepths.get(node.id) ?? 0;
    const nextDepth = String(Math.min(scopedDepths.get(node.id) ?? masterDepth, 3));
    const descCount = descCounts.get(node.id) || 0;
    const isFolded = foldedSet.has(node.id);
    const isFocusedRoot = node.id === focusedId;
    const canDrill = descCount > 0 && !isFocusedRoot && (focusedId ? true : masterDepth > 0);
    const showMetaDrill = canDrill && profile !== 'title' && profile !== 'empty' && (isFolded || descCount >= 2);
    const showPillDrill = canDrill && profile === 'title';
    view.element.dataset.tone = node.tone;
    view.element.dataset.depth = nextDepth;
    view.element.dataset.profile = profile;
    view.element.setAttribute('aria-label', CanvasData.tone[node.tone].label + ' · ' + titleOf(node));
    view.title.hidden = !node.title.trim() && (profile === 'note' || profile === 'image');
    view.title.textContent = profile === 'empty' ? '待补充' : titleOf(node);
    view.pillDrill.hidden = !showPillDrill;
    if (showPillDrill) {
      view.pillDrill.dataset.drillBranch = node.id;
      view.pillDrill.classList.toggle('is-folded-drill', isFolded);
      view.pillDrill.textContent = '↗ ' + descCount;
      view.pillDrill.title = `进入子脑图（共 ${descCount} 张子卡）`;
      view.pillDrill.setAttribute('aria-label', `进入子脑图 · ${titleOf(node)}（共 ${descCount} 张子卡）`);
    } else {
      delete view.pillDrill.dataset.drillBranch;
      view.pillDrill.classList.remove('is-folded-drill');
      view.pillDrill.textContent = '';
    }
    const bodyLead = node.body.trim().split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
    view.glance.textContent = node.title.trim() || bodyLead || (profile === 'empty' ? '待补充' : '未命名卡片');
    const showGlanceDrill = canDrill && (isFolded || descCount >= 2);
    view.glanceDrill.hidden = !showGlanceDrill;
    if (showGlanceDrill) {
      view.glanceDrill.dataset.drillBranch = node.id;
      view.glanceDrill.classList.toggle('is-folded-drill', isFolded);
      view.glanceDrill.textContent = isFolded ? `↗ 进入子图 · ${descCount} 卡` : `↗ 子图 · ${descCount}`;
      view.glanceDrill.title = `进入子脑图（共 ${descCount} 张子卡）`;
      view.glanceDrill.setAttribute('aria-label', `进入子脑图 · ${titleOf(node)}（共 ${descCount} 张子卡）`);
    } else {
      delete view.glanceDrill.dataset.drillBranch;
      view.glanceDrill.classList.remove('is-folded-drill');
      view.glanceDrill.textContent = '';
    }
    const glanceSubText = (showGlanceDrill || activeDetail === 'title') ? '' : (node.title.trim() && bodyLead ? bodyLead : '');
    view.glanceSub.textContent = glanceSubText;
    view.glanceSub.hidden = !glanceSubText;
    const contentChanged = view.plain !== node.body || view.rich !== node.richBody;
    if (contentChanged) {
      view.plain = node.body;
      view.rich = node.richBody;
      view.cover.replaceChildren();
      view.cover.hidden = content !== 'image';
      view.body.classList.toggle('is-plain', false);
      if (node.richBody) {
        const fragment = richFragment(node.richBody);
        const images = fragment.querySelectorAll('img');
        if (images.length) view.cover.append(images[0]);
        view.body.replaceChildren(fragment);
        decorateRichChecklists(view.body);
        linkifyRichElement(view.body);
      } else if (node.body.trim()) {
        renderPlainCardBody(view.body, node.body);
      } else {
        view.body.replaceChildren();
      }
      const doneCount = view.body.querySelectorAll('.checklist-item[data-done="true"]').length;
      view.doneToggle.hidden = !doneCount;
      if (doneCount) view.doneToggle.textContent = `已完成 ${doneCount} 项`;
      else view.element.removeAttribute('data-show-done');
    }
    view.body.hidden = !node.body.trim() && !view.body.querySelector('img');
    const prevMetaKey = view.metaKey;
    decorateCard(view, node, settings, statusBy, tagBy, showMetaDrill ? { id: node.id, count: descCount, folded: isFolded } : null, activeDetail);
    const children = hierarchy.children.get(node.id) || [];
    view.fold.hidden = !children.length || isFocusedRoot;
    if (!view.fold.hidden) {
      const expanded = !isFolded;
      const shownCount = descCount || children.length;
      const label = foldLabel(node, expanded, children.length, shownCount);
      view.element.dataset.foldSide = foldSide(node, children, drawn, lanes, layout.mode);
      view.fold.textContent = expanded ? '−' : '+' + shownCount;
      view.fold.setAttribute('aria-expanded', String(expanded));
      view.fold.setAttribute('aria-label', label);
      view.fold.title = label;
    } else delete view.element.dataset.foldSide;
    if (inlineEdit?.node.id !== node.id) placeCard(view.element, node);
    if (contentChanged || prevProfile !== profile || prevDetail !== activeDetail ||
        prevTone !== node.tone || prevDepth !== nextDepth ||
        prevTitle !== view.title.textContent || prevMetaKey !== view.metaKey || prevWidth !== view.element.style.maxWidth ||
        prevIntrinsic !== view.element.hasAttribute('data-intrinsic') ||
        prevHasStatus !== view.element.hasAttribute('data-has-status') ||
        prevPillVisible !== !view.pillDrill.hidden || prevPillText !== view.pillDrill.textContent ||
        prevFontSize !== view.element.style.getPropertyValue('--card-font-size')) {
      view.size = null;
    }
  }
}

let glancePreviewId = null;

function hideGlancePreview() {
  const el = $('#glance-preview');
  if (!el) return;
  glancePreviewId = null;
  el.hidden = true;
  el.style.left = '';
  el.style.top = '';
}

function positionGlancePreview() {
  const el = $('#glance-preview');
  if (!el || el.hidden || !glancePreviewId) return;
  const view = cardIndex.get(glancePreviewId);
  if (!view || view.element.hidden) {
    hideGlancePreview();
    return;
  }
  const rect = view.element.getBoundingClientRect();
  const topMin = chromeTopLimit();
  if (rect.right < 0 || rect.left > window.innerWidth || rect.bottom < topMin || rect.top > window.innerHeight) {
    hideGlancePreview();
    return;
  }
  el.style.left = '0px';
  el.style.top = '0px';
  const w = el.offsetWidth || 260;
  const h = el.offsetHeight || 72;
  const left = clamp(rect.left + rect.width / 2 - w / 2, 16, Math.max(16, window.innerWidth - w - 16));
  const above = rect.top - h - 10;
  const below = rect.bottom + 10;
  const maxTop = Math.max(topMin, window.innerHeight - h - 16);
  const selBar = !$('#selection-tools').hidden ? $('#selection-tools').getBoundingClientRect() : null;
  const overlapsSel = top => selBar && top < selBar.bottom + 6 && top + h > selBar.top - 6 && left < selBar.right + 6 && left + w > selBar.left - 6;
  const canAbove = above >= topMin && above <= maxTop && !overlapsSel(above);
  const canBelow = below >= topMin && below <= maxTop && !overlapsSel(below);
  const top = canAbove ? above : (canBelow ? below : (below <= maxTop ? below : clamp(above, topMin, maxTop)));
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
}

function updateGlancePreview(cardId) {
  const el = $('#glance-preview');
  if (!el) return;
  if (!cardId || camera.scale >= OVERVIEW_SCALE || gesture || layoutDraft || inlineEdit || modalOpen() ||
      openPopover || openSelectionSubPopover || openSourceCardId || !contextMenu.hidden) {
    hideGlancePreview();
    return;
  }
  const node = nodeBy(cardId);
  const view = cardIndex.get(cardId);
  if (!node || !view || view.element.hidden) {
    hideGlancePreview();
    return;
  }
  glancePreviewId = cardId;
  const settings = board().settings;
  const status = node.status ? settings.statuses.find(item => item.id === node.status) : null;
  const childCount = hierarchy?.children.get(cardId)?.length || 0;
  const parts = [];
  if (status || childCount) {
    const meta = document.createElement('div');
    meta.className = 'glance-preview-meta';
    if (status) {
      const badge = document.createElement('span');
      badge.className = 'glance-preview-status';
      const dot = document.createElement('i');
      dot.style.setProperty('--chip-ink', status.color);
      badge.append(dot, status.name);
      meta.append(badge);
    }
    if (childCount) {
      const count = document.createElement('span');
      count.textContent = (status ? '· ' : '') + childCount + ' 个子项';
      meta.append(count);
    }
    parts.push(meta);
  }
  const title = document.createElement('p');
  title.className = 'glance-preview-title';
  const profile = cardProfile(node);
  const bodyLines = node.body.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  title.textContent = node.title.trim() || bodyLines[0] || (profile === 'empty' ? '待补充' : '未命名卡片');
  parts.push(title);
  const excerptLines = (node.title.trim() ? bodyLines : bodyLines.slice(1)).slice(0, 3);
  if (excerptLines.length) {
    const excerpt = document.createElement('p');
    excerpt.className = 'glance-preview-body';
    excerpt.textContent = excerptLines.join('\n').slice(0, 240);
    parts.push(excerpt);
  }
  const accent = node.tone === 'topic' ? (settings.appearance.accent || colors.topic) : (colors[node.tone] || settings.appearance.accent);
  el.style.setProperty('--glance-accent', accent);
  el.replaceChildren(...parts);
  el.hidden = false;
  positionGlancePreview();
}

let lastNeighborIds = new Set();
let lastConnectedEdgeIds = new Set();

function updateHoverHighlight() {
  if (hoveredCardId && (!nodeBy(hoveredCardId) || visibility.hidden.has(hoveredCardId))) hoveredCardId = null;
  const focusId = hoveredCardId || (selection.kind === 'cards' && selection.ids.size === 1 ? [...selection.ids][0] : null);
  const activeHover = !!(hoveredCardId && !gesture && !layoutDraft && !inlineEdit);
  viewport.classList.toggle('has-hover-focus', activeHover);
  const neighborIds = new Set();
  const connectedEdgeIds = new Set();
  if (focusId && nodeBy(focusId)) {
    for (const edge of board().edges) {
      if (edge.from === focusId || edge.to === focusId) {
        connectedEdgeIds.add(edge.id);
        const other = edge.from === focusId ? edge.to : edge.from;
        if (other !== focusId) neighborIds.add(other);
      }
    }
  }
  for (const id of lastNeighborIds) {
    if (!neighborIds.has(id)) cardIndex.get(id)?.element.classList.remove('is-neighbor');
  }
  for (const id of neighborIds) {
    if (!lastNeighborIds.has(id)) cardIndex.get(id)?.element.classList.add('is-neighbor');
  }
  for (const id of lastConnectedEdgeIds) {
    if (!connectedEdgeIds.has(id)) {
      const ev = edgeIndex.get(id);
      if (ev) {
        ev.element.classList.remove('is-connected');
        ev.path.classList.remove('is-connected');
      }
    }
  }
  for (const id of connectedEdgeIds) {
    if (!lastConnectedEdgeIds.has(id)) {
      const ev = edgeIndex.get(id);
      if (ev) {
        ev.element.classList.add('is-connected');
        ev.path.classList.add('is-connected');
      }
    }
  }
  lastNeighborIds = neighborIds;
  lastConnectedEdgeIds = connectedEdgeIds;
  updateGlancePreview(activeHover ? hoveredCardId : null);
}

function renderBreadcrumbs() {
  const container = $('#board-breadcrumbs');
  const chain = [];
  const seen = new Set();
  let cursor = board();
  while (cursor?.settings?.parentId && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const parent = workspace.boards.find(item => item.id === cursor.settings.parentId);
    if (!parent) break;
    chain.unshift(parent);
    cursor = parent;
  }
  container.hidden = !chain.length;
  if (!chain.length) {
    container.replaceChildren();
    return;
  }
  const nodes = [];
  const immediateParent = chain.at(-1);
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'crumb-btn';
  backBtn.dataset.board = immediateParent.id;
  backBtn.title = '返回上级画布：' + immediateParent.name;
  backBtn.innerHTML = icon('back') + '<span>返回上级</span>';
  nodes.push(backBtn);
  const shown = chain.slice(-3);
  for (const ancestor of shown) {
    const sep = document.createElement('span');
    sep.className = 'crumb-sep';
    sep.textContent = '›';
    const crumb = document.createElement('button');
    crumb.type = 'button';
    crumb.className = 'crumb-btn';
    crumb.dataset.board = ancestor.id;
    crumb.title = ancestor.name;
    const label = document.createElement('span');
    label.textContent = ancestor.name;
    crumb.append(label);
    nodes.push(sep, crumb);
  }
  container.replaceChildren(...nodes);
}

function renderSourcePopoverContent(node) {
  const head = document.createElement('div');
  head.className = 'source-popover-head';
  const heading = document.createElement('h3');
  heading.className = 'source-popover-title';
  heading.textContent = titleOf(node);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.dataset.sourceClose = 'true';
  closeBtn.setAttribute('aria-label', '关闭来源面板');
  closeBtn.innerHTML = icon('close');
  head.append(heading, closeBtn);

  const parts = [head];
  if (node.note?.trim()) {
    const noteEl = document.createElement('p');
    noteEl.className = 'source-popover-note';
    noteEl.textContent = node.note.trim();
    parts.push(noteEl);
  }
  if (node.sources?.length) {
    const list = document.createElement('ul');
    list.className = 'source-popover-list';
    for (const src of node.sources) {
      const li = document.createElement('li');
      li.className = 'source-popover-item';
      const href = src.url ? safeExternalUrl(src.url) : null;
      const link = document.createElement(href ? 'a' : 'div');
      link.className = 'source-popover-link';
      if (href) {
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = href;
      } else if (src.url) {
        link.title = src.url;
      }
      const lbl = document.createElement('span');
      lbl.className = 'source-popover-label';
      lbl.textContent = src.label;
      link.append(lbl);
      if (href) {
        const dom = document.createElement('span');
        dom.className = 'source-popover-domain';
        try { dom.textContent = new URL(href).hostname.replace(/^www\./, '') + ' ↗'; } catch { dom.textContent = '↗'; }
        link.append(dom);
      } else if (src.url) {
        const doc = document.createElement('span');
        doc.className = 'source-popover-domain';
        doc.textContent = src.url;
        link.append(doc);
      }
      li.append(link);
      if (src.url) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'icon-btn source-popover-copy';
        copyBtn.dataset.copySource = src.url;
        copyBtn.title = '复制来源地址';
        copyBtn.setAttribute('aria-label', '复制来源地址');
        copyBtn.innerHTML = icon('copy');
        li.append(copyBtn);
      }
      list.append(li);
    }
    parts.push(list);
  }
  sourcePopover.replaceChildren(...parts);
}

function positionSourcePopover() {
  if (!openSourceCardId || sourcePopover.hidden) return;
  const view = cardIndex.get(openSourceCardId);
  const trigger = view?.element.querySelector('[data-card-sources]');
  if (!view || view.element.hidden || !trigger) {
    closeSourcePopover();
    return;
  }
  const rect = trigger.getBoundingClientRect();
  const popW = sourcePopover.offsetWidth || 340;
  const popH = sourcePopover.offsetHeight || 160;
  const left = clamp(rect.left, 16, Math.max(16, window.innerWidth - popW - 16));
  const topMin = chromeTopLimit();
  const below = rect.bottom + 8;
  const above = rect.top - popH - 8;
  const top = below + popH <= window.innerHeight - 16 || above < topMin
    ? clamp(below, topMin, Math.max(topMin, window.innerHeight - popH - 16))
    : above;
  sourcePopover.style.left = Math.round(left) + 'px';
  sourcePopover.style.top = Math.round(top) + 'px';
}

function closeSourcePopover() {
  if (!openSourceCardId && sourcePopover.hidden) return;
  const prevId = openSourceCardId;
  openSourceCardId = null;
  sourcePopover.hidden = true;
  sourcePopover.replaceChildren();
  const trigger = prevId ? cardIndex.get(prevId)?.element.querySelector('[data-card-sources]') : null;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openSourcePopover(cardId) {
  if (openSourceCardId === cardId && !sourcePopover.hidden) {
    closeSourcePopover();
    return;
  }
  const node = nodeBy(cardId);
  if (!node || (!node.sources?.length && !node.note?.trim())) {
    closeSourcePopover();
    return;
  }
  closePopover();
  hideGlancePreview();
  if (openSourceCardId && openSourceCardId !== cardId) closeSourcePopover();
  openSourceCardId = cardId;
  renderSourcePopoverContent(node);
  sourcePopover.hidden = false;
  const trigger = cardIndex.get(cardId)?.element.querySelector('[data-card-sources]');
  if (trigger) trigger.setAttribute('aria-expanded', 'true');
  positionSourcePopover();
}

const selectionSubPopovers = {
  tone: { panel: $('#tone-popover'), toggle: $('#tone-menu-btn') },
  align: { panel: $('#align-popover'), toggle: $('#align-menu-btn') },
  more: { panel: $('#selection-more-popover'), toggle: $('#selection-more-btn') },
};

function closeSelectionSubPopovers() {
  if (!openSelectionSubPopover) return;
  const { panel, toggle } = selectionSubPopovers[openSelectionSubPopover];
  panel.hidden = true;
  toggle?.setAttribute('aria-expanded', 'false');
  openSelectionSubPopover = null;
}

function positionSelectionSubPopover() {
  if (!openSelectionSubPopover) return;
  const entry = selectionSubPopovers[openSelectionSubPopover];
  if (!entry || entry.panel.hidden || $('#selection-tools').hidden) return;
  const anchorRect = entry.toggle.getBoundingClientRect();
  const topMin = chromeTopLimit();
  const maxH = Math.max(80, Math.floor(window.innerHeight - topMin - 16));
  entry.panel.style.maxHeight = maxH + 'px';
  const popW = entry.panel.offsetWidth || 224;
  const popH = entry.panel.offsetHeight || Math.min(180, maxH);
  const left = clamp(anchorRect.left + anchorRect.width / 2 - popW / 2, 16, Math.max(16, window.innerWidth - popW - 16));
  const above = anchorRect.top - popH - 8;
  const below = anchorRect.bottom + 8;
  const top = above >= topMin ? above : clamp(below, topMin, Math.max(topMin, window.innerHeight - popH - 16));
  entry.panel.style.left = Math.round(left) + 'px';
  entry.panel.style.top = Math.round(top) + 'px';
}

function toggleSelectionSubPopover(key) {
  const prev = openSelectionSubPopover;
  closeSelectionSubPopovers();
  if (prev === key) return;
  const entry = selectionSubPopovers[key];
  if (!entry || $('#selection-tools').hidden || entry.toggle?.hidden) return;
  openSelectionSubPopover = key;
  entry.panel.hidden = false;
  entry.toggle?.setAttribute('aria-expanded', 'true');
  positionSelectionSubPopover();
}

function positionSelectionBar() {
  const bar = $('#selection-tools');
  if (bar.hidden) return;
  if (gesture?.moved && (gesture.kind === 'drag' || gesture.kind === 'resize' || gesture.kind === 'marquee')) {
    closeSelectionSubPopovers();
    bar.style.opacity = '0';
    bar.style.pointerEvents = 'none';
    return;
  }
  bar.style.opacity = '';
  bar.style.pointerEvents = '';
  const vpRect = viewport.getBoundingClientRect();
  const toScreenX = wx => vpRect.left + vpRect.width / 2 + (wx - camera.x) * camera.scale;
  const toScreenY = wy => vpRect.top + vpRect.height / 2 + (wy - camera.y) * camera.scale;
  let boxLeft, boxRight, boxTop, boxBottom;
  const labelRects = [];
  const collectFrameLabels = relevantIds => {
    for (const frame of board().settings.frames) {
      if (!frame.members.some(member => relevantIds.has(member))) continue;
      const lbl = document.querySelector(`.canvas-frame[data-frame="${frame.id}"]:not([hidden]) .canvas-frame-label`);
      if (!lbl || lbl.hidden) continue;
      const lr = lbl.getBoundingClientRect();
      if (lr.width > 0 && lr.height > 0) labelRects.push(lr);
    }
    labelRects.sort((a, b) => a.top - b.top);
  };
  const ids = selection.kind === 'cards' ? [...selection.ids].map(nodeBy).filter(Boolean) : [];
  if (ids.length) {
    const b = boundsOf(ids);
    if (!b) return;
    boxLeft = toScreenX(b.left);
    boxRight = toScreenX(b.right);
    boxTop = toScreenY(b.top);
    boxBottom = toScreenY(b.bottom);
    collectFrameLabels(selection.ids);
  } else {
    const edge = chosenEdge();
    if (!edge) return;
    const from = nodeBy(edge.from);
    const to = nodeBy(edge.to);
    if (!from || !to) return;
    const f = cardRect(positionedNode(from));
    const t = cardRect(positionedNode(to));
    const mx = (f.x + f.w / 2 + t.x + t.w / 2) / 2;
    const my = (f.y + f.h / 2 + t.y + t.h / 2) / 2;
    boxLeft = boxRight = toScreenX(mx);
    boxTop = boxBottom = toScreenY(my);
    collectFrameLabels(new Set([edge.from, edge.to]));
  }
  const barW = bar.offsetWidth || 240;
  const barH = bar.offsetHeight || 40;
  const centerX = (boxLeft + boxRight) / 2;
  const left = clamp(centerX - barW / 2, 16, Math.max(16, window.innerWidth - barW - 16));
  const topMin = chromeTopLimit();
  const preferAbove = boxTop - barH - 12;
  const fallbackBelow = boxBottom + 12;
  const maxTop = Math.max(topMin, window.innerHeight - barH - 80);
  const hitLabels = y => labelRects.filter(lr =>
    left < lr.right + 4 && left + barW > lr.left - 4 && y < lr.bottom + 4 && y + barH > lr.top - 4);
  let top = preferAbove >= topMin ? preferAbove : (fallbackBelow <= maxTop ? fallbackBelow : clamp(preferAbove, topMin, maxTop));
  const initialHits = hitLabels(top);
  if (initialHits.length) {
    const aboveLabels = Math.min(...initialHits.map(lr => lr.top)) - barH - 8;
    if (aboveLabels >= topMin && !hitLabels(aboveLabels).length) {
      top = aboveLabels;
    } else if (fallbackBelow <= maxTop && !hitLabels(fallbackBelow).length) {
      top = fallbackBelow;
    } else {
      let candidate = top;
      for (let pass = 0; pass < labelRects.length; pass++) {
        const hit = hitLabels(candidate)[0];
        if (!hit) break;
        candidate = Math.min(maxTop, hit.bottom + 8);
      }
      top = candidate;
    }
  }
  bar.style.left = Math.round(left) + 'px';
  bar.style.top = Math.round(top) + 'px';
  if (openSelectionSubPopover) positionSelectionSubPopover();
}

function renderSelection() {
  const current = board();
  const ids = selection.kind === 'cards' ? selection.ids : new Set();
  for (const [id, view] of cardIndex) view.element.classList.toggle('selected', ids.has(id));
  const edge = chosenEdge();
  const hasSelection = !!edge || ids.size > 0;
  const showActions = hasSelection && mode !== 'link' && !layoutDraft && !inlineEdit;
  if (!showActions) closeSelectionSubPopovers();
  $('#selection-tools').hidden = !showActions;
  $('#idle-tip').hidden = tipDismissed || showActions || mode === 'link' || current.nodes.length === 0 || !!inlineEdit;
  $('#link-tip').hidden = mode !== 'link';
  if (mode === 'link') {
    $('#link-tip').textContent = linkSource ? '点击目标卡片完成连线' : '点击一张卡片作为连线起点';
  }
  controls['edit-selected'].hidden = ids.size > 1;
  const editTitle = edge ? '编辑连线说明' : '编辑卡片 (E)';
  controls['edit-selected'].title = editTitle;
  controls['edit-selected'].setAttribute('aria-label', editTitle);
  controls['branch-selected'].hidden = ids.size !== 1;
  const toneBtn = $('#tone-menu-btn');
  toneBtn.hidden = !ids.size;
  $('#selection-tone-divider').hidden = !ids.size;
  if (ids.size) {
    const selectedNodes = [...ids].map(nodeBy).filter(Boolean);
    const commonTone = selectedNodes.length && selectedNodes.every(n => n.tone === selectedNodes[0].tone) ? selectedNodes[0].tone : '';
    const toneKey = commonTone || 'mixed';
    const toneLabel = commonTone ? (toneSpecBy.get(commonTone)?.label || '想法') : '混合类型';
    toneBtn.dataset.tone = toneKey;
    const swatch = toneBtn.querySelector('.tone-swatch');
    if (swatch) swatch.dataset.tone = toneKey;
    const labelEl = toneBtn.querySelector('.tone-trigger-label');
    if (labelEl) labelEl.textContent = toneLabel;
    toneBtn.setAttribute('aria-label', '切换卡片类型 · 当前：' + toneLabel);
    for (const opt of $('#tone-popover').querySelectorAll('[data-tone-option]')) {
      opt.setAttribute('aria-checked', String(opt.dataset.toneOption === commonTone));
    }
  }
  controls.duplicate.hidden = !ids.size;
  controls['pin-layout'].hidden = !ids.size;
  controls['pin-layout'].setAttribute('aria-pressed', String(ids.size > 0 && [...ids].every(id => nodeBy(id)?.pinned)));
  controls['focus-branch'].hidden = ids.size !== 1;
  controls['frame-add'].hidden = !ids.size;
  controls['extract-subboard'].hidden = !ids.size;
  controls['copy-markdown'].hidden = !ids.size;
  controls['branch-layout'].hidden = ids.size !== 1 || !hierarchy?.children.get([...ids][0])?.length;
  $('#selection-more-btn').hidden = !ids.size;
  $('#align-menu-btn').hidden = ids.size < 2;
  for (const option of $('#align-popover').querySelectorAll('[data-align-cmd^="distribute"]')) option.disabled = ids.size < 3;
  $('#selected-count').hidden = ids.size <= 1;
  $('#selected-count').textContent = '已选 ' + ids.size + ' 张';
  for (const item of edgeLayer.querySelectorAll('[data-edge]')) {
    const active = item.dataset.edge === edge?.id;
    item.firstElementChild.classList.toggle('selected', active);
  }
  if (showActions) positionSelectionBar();
  updateHoverHighlight();
}

function setSelected(ids, edgeId = null) {
  closeSelectionSubPopovers();
  selection = edgeId ? { kind: 'edge', id: edgeId } : { kind: 'cards', ids: new Set(ids) };
  renderSelection();
  CanvasInspector.refresh();
  CanvasViews.refresh();
}

function setPreviewHidden(hidden) {
  preview.toggleAttribute('hidden', hidden);
}

function setMode(next) {
  mode = next;
  linkSource = null;
  setPreviewHidden(true);
  for (const tool of ['select', 'hand', 'link']) controls['mode-' + tool].setAttribute('aria-pressed', tool === next);
  paintMode();
  renderSelection();
}

function paintMode() {
  viewport.classList.toggle('is-hand', spaceHeld || mode === 'hand');
  viewport.classList.toggle('is-link', !spaceHeld && mode === 'link');
  viewport.classList.toggle('is-moving', !!gesture?.moved && (gesture.kind === 'pan' || gesture.kind === 'drag'));
  viewport.classList.toggle('is-matrix-dragging', !!gesture?.moved && !!gesture.matrix);
}

function render() {
  cancelPositionAnimation();
  const current = board();
  $('#board-title').textContent = current.name;
  const groupDot = $('#board-group-dot');
  if (groupDot) {
    const group = current.settings?.groupId
      ? (workspace.groups || []).find(item => item.id === current.settings.groupId)
      : null;
    groupDot.hidden = !group;
    if (group) {
      groupDot.style.background = group.color;
      groupDot.title = group.name;
    } else {
      groupDot.style.background = '';
      groupDot.removeAttribute('title');
    }
  }
  const archivedTag = $('#board-archived-tag');
  if (archivedTag) archivedTag.hidden = current.settings?.archived !== true;
  document.title = current.name + ' · 想法画布';
  renderBreadcrumbs();
  $('#sample-hint').hidden = current.id !== 'starter';
  $('#empty-state').hidden = current.nodes.length !== 0;
  const { past, future } = selectedBoardHistory();
  controls.undo.disabled = !past.length;
  controls.redo.disabled = !future.length;
  hierarchy = CanvasLayout.tree(current.nodes, current.edges);
  visibility = CanvasViews.visibility(hierarchy);
  const totalCount = current.nodes.length;
  const visibleCount = Math.max(0, totalCount - visibility.hidden.size);
  const countsEl = $('#counts');
  if (visibility.hidden.size > 0) {
    countsEl.textContent = `${visibleCount}/${totalCount} 卡`;
    countsEl.title = `当前显示 ${visibleCount} 张，共 ${totalCount} 张卡片 · ${current.edges.length} 条连线`;
  } else {
    countsEl.textContent = `${totalCount} 张卡片 · ${current.edges.length} 条连线`;
    countsEl.title = countsEl.textContent;
  }
  if (inlineEdit && !inlineEdit.isNew && (!nodeBy(inlineEdit.node.id) || visibility.hidden.has(inlineEdit.node.id))) {
    finishInline({ keepFocus: true });
    return;
  }
  if (selection.kind === 'cards') selection.ids = new Set([...selection.ids].filter(id => nodeBy(id) && !visibility.hidden.has(id)));
  else {
    const edge = chosenEdge();
    if (edge && (visibility.hidden.has(edge.from) || visibility.hidden.has(edge.to))) selection = noSelection();
  }
  controls.arrange.disabled = !current.nodes.length;
  controls['auto-arrange'].disabled = !current.nodes.length;
  paintAppearance();
  renderCards();
  renderEdges();
  CanvasViews.renderFrames(activePositions(), visibility.hidden, null, !!layoutDraft);
  paintLayoutGuides();
  renderSelection();
  CanvasInspector.refresh();
  CanvasViews.refresh();
  paintView();
  if (openSourceCardId) {
    const activeNode = nodeBy(openSourceCardId);
    if (!activeNode || (!activeNode.sources?.length && !activeNode.note?.trim())) closeSourcePopover();
    else {
      renderSourcePopoverContent(activeNode);
      positionSourcePopover();
    }
  }
  if (typeof CanvasBoardMenu !== 'undefined') CanvasBoardMenu.refresh();
  if (typeof CanvasLibrary !== 'undefined') CanvasLibrary.refreshIfOpen();
}

function scheduleMap() {
  if (!mapFrame) mapFrame = requestAnimationFrame(paintMap);
}

const chromeIslands = ['.bar-left', '.search-trigger', '.bar-right', '.rail', '#map-panel', '.float-controls'];

function paintChromeCover(rects) {
  const area = viewport.getBoundingClientRect();
  const toWorldX = px => camera.x + (px - area.left - area.width / 2) / camera.scale;
  const toWorldY = py => camera.y + (py - area.top - area.height / 2) / camera.scale;
  for (const selector of chromeIslands) {
    const island = $(selector);
    if (!island) continue;
    const box = island.getBoundingClientRect();
    const left = toWorldX(box.left);
    const right = toWorldX(box.right);
    const top = toWorldY(box.top);
    const bottom = toWorldY(box.bottom);
    const covering = box.width > 0 && box.height > 0 &&
      rects.some(r => r.x < right && r.x + r.w > left && r.y < bottom && r.y + r.h > top);
    island.classList.toggle('is-covering', covering);
  }
}

function rectBounds(items) {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let count = 0;
  for (const item of items) {
    left = Math.min(left, item.x);
    right = Math.max(right, item.x + item.w);
    top = Math.min(top, item.y);
    bottom = Math.max(bottom, item.y + item.h);
    count++;
  }
  return count ? { left, right, top, bottom, w: right - left, h: bottom - top } : null;
}

function boardPreviewMeta(targetBoard, nodeMap = null, tree = null) {
  const nodes = nodeMap || new Map((targetBoard.nodes || []).map(node => [node.id, node]));
  const resolvedTree = tree || CanvasLayout.tree(targetBoard.nodes || [], targetBoard.edges || []);
  const depths = new Map();
  const branchColors = new Map();
  const queue = resolvedTree.roots.map(id => [id, 0]);
  for (const id of resolvedTree.roots) depths.set(id, 0);
  for (let head = 0; head < queue.length; head++) {
    const [id, depth] = queue[head];
    const parentId = resolvedTree.parent.get(id);
    const color = nodes.get(id)?.branchStyle?.color || (parentId ? branchColors.get(parentId) : undefined);
    if (color) branchColors.set(id, color);
    for (const childId of resolvedTree.children.get(id) || []) {
      if (!depths.has(childId)) {
        depths.set(childId, depth + 1);
        queue.push([childId, depth + 1]);
      }
    }
  }
  return { tree: resolvedTree, depths, branchColors };
}

function boardPreviewFrames(targetBoard, nodeMap, tree) {
  const frames = targetBoard.settings?.frames || [];
  if (!frames.length) return [];
  const folded = targetBoard.settings?.folded;
  const entries = [];
  for (const frame of frames) {
    const members = (frame.members || []).map(id => nodeMap.get(id)).filter(Boolean);
    const memberBox = members.length
      ? CanvasViews.paddedBounds(members, { useActiveState: false, folded, childrenBy: tree?.children })
      : null;
    const box = CanvasViews.unionBox(frame.box || null, memberBox);
    if (box) entries.push({ frame, box });
  }
  return CanvasViews.orderedFrames(entries);
}

function paintBoardScene(ctx, targetBoard, {
  width,
  height,
  nodes,
  frameBoxes,
  bounds,
  viewportBox = null,
  selectedSet = null,
  dimmedSet = null,
  depthOf,
  branchColorOf,
  fillBackground = false,
  paddingX = 12,
  paddingY = 10,
  margin = 85,
}) {
  const appearance = targetBoard.settings?.appearance || CanvasData.newAppearance();
  const dark = isDarkHex(appearance.background);
  const accent = appearance.accent || (dark ? '#10b981' : '#0f766e');
  const topicColor = mixHex(accent, '#0b171d', 0.56);
  const softTopicColor = mixHex(accent, dark ? '#181c24' : '#ffffff', 0.7);

  if (fillBackground) {
    ctx.fillStyle = appearance.background || (dark ? '#101216' : '#f8f9fb');
    ctx.fillRect(0, 0, width, height);
  }

  if (!bounds && !viewportBox) {
    ctx.strokeStyle = dark ? 'rgba(148, 163, 184, 0.2)' : 'rgba(100, 116, 139, 0.2)';
    ctx.lineWidth = 1;
    const w = 52;
    const h = 28;
    const rx = (width - w) / 2;
    const ry = (height - h) / 2;
    ctx.setLineDash?.([4, 3]);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, w, h, 6);
    else ctx.rect(rx, ry, w, h);
    ctx.stroke();
    ctx.setLineDash?.([]);
    return null;
  }

  const scale = bounds
    ? Math.min((width - paddingX) / (bounds.w + margin * 2), (height - paddingY) / (bounds.h + margin * 2))
    : Math.min((width - 14) / viewportBox.visibleWidth, (height - 14) / viewportBox.visibleHeight);
  const centerX = bounds ? (bounds.left + bounds.right) / 2 : viewportBox.cameraX;
  const centerY = bounds ? (bounds.top + bounds.bottom) / 2 : viewportBox.cameraY;
  const display = {
    scale,
    offsetX: width / 2 - centerX * scale,
    offsetY: height / 2 - centerY * scale,
  };
  const x = value => value * scale + display.offsetX;
  const y = value => value * scale + display.offsetY;
  const lod = nodes.size > 300;

  for (const { frame, box } of frameBoxes) {
    const fx = x(box.x);
    const fy = y(box.y);
    const fw = Math.max(4, box.w * scale);
    const fh = Math.max(4, box.h * scale);
    const frameColor = frame.color || '#6d9780';
    if (lod) {
      ctx.fillStyle = frameColor;
      ctx.globalAlpha = 0.09;
      ctx.fillRect(fx, fy, fw, fh);
      ctx.globalAlpha = 0.36;
      ctx.lineWidth = 1;
      ctx.strokeStyle = frameColor;
      ctx.strokeRect(fx, fy, fw, fh);
      continue;
    }
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(fx, fy, fw, fh, 3);
    else ctx.rect(fx, fy, fw, fh);
    ctx.fillStyle = frameColor;
    ctx.globalAlpha = 0.09;
    ctx.fill();
    ctx.globalAlpha = 0.36;
    ctx.lineWidth = 1;
    ctx.strokeStyle = frameColor;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  ctx.lineWidth = lod ? 0.85 : 1;
  ctx.strokeStyle = dark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.35)';
  ctx.beginPath();
  for (const edge of targetBoard.edges || []) {
    if (lod && edge.kind === 'link') continue;
    const a = nodes.get(edge.from);
    const b = nodes.get(edge.to);
    if (!a || !b) continue;
    ctx.moveTo(x(a.x + a.w / 2), y(a.y + a.h / 2));
    ctx.lineTo(x(b.x + b.w / 2), y(b.y + b.h / 2));
  }
  ctx.stroke();

  const cardFillDefault = appearance.card?.fill;
  const nonTopicDefault = dark ? '#334155' : '#cbd5e1';
  if (lod && !dimmedSet?.size) ctx.globalAlpha = 0.92;
  for (const node of nodes.values()) {
    const customFill = node.style?.fill || branchColorOf(node.id) || cardFillDefault;
    const topicFill = depthOf(node.id) >= 3 ? softTopicColor : topicColor;
    ctx.fillStyle = customFill || (node.tone === 'topic' ? topicFill : nonTopicDefault);
    const rw = Math.max(lod ? 2.5 : 3, node.w * scale);
    const rh = Math.max(lod ? 2 : 2.5, node.h * scale);
    const rx = x(node.x);
    const ry = y(node.y);
    if (lod) {
      if (dimmedSet?.size) ctx.globalAlpha = dimmedSet.has(node.id) ? 0.28 : 0.92;
      ctx.fillRect(rx, ry, rw, rh);
      continue;
    }
    ctx.globalAlpha = dimmedSet?.has(node.id) ? 0.28 : 0.92;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, rw, rh, Math.min(2.5, rw / 3, rh / 3));
    else ctx.rect(rx, ry, rw, rh);
    ctx.fill();
    if (selectedSet?.has(node.id)) {
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
  }

  if (viewportBox) {
    ctx.globalAlpha = 1;
    const viewW = viewportBox.visibleWidth * scale;
    const viewH = viewportBox.visibleHeight * scale;
    const viewX = x(viewportBox.cameraX) - viewW / 2;
    const viewY = y(viewportBox.cameraY) - viewH / 2;
    const boxLeft = clamp(viewX, 1.5, width - 1.5);
    const boxTop = clamp(viewY, 1.5, height - 1.5);
    const boxRight = clamp(viewX + viewW, 1.5, width - 1.5);
    const boxBottom = clamp(viewY + viewH, 1.5, height - 1.5);
    if (boxRight - boxLeft > 2 && boxBottom - boxTop > 2) {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(boxLeft, boxTop, boxRight - boxLeft, boxBottom - boxTop, 3);
      else ctx.rect(boxLeft, boxTop, boxRight - boxLeft, boxBottom - boxTop);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  return display;
}

function paintBoardPreview(canvasEl, targetBoard, { width = 220, height = 138 } = {}) {
  if (!canvasEl || !targetBoard) return null;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvasEl.width = Math.round(w * density);
  canvasEl.height = Math.round(h * density);
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform ? ctx.setTransform(density, 0, 0, density, 0, 0) : ctx.scale(density, density);
  ctx.clearRect(0, 0, w, h);

  const nodes = new Map((targetBoard.nodes || []).map(node => [node.id, node]));
  const isCurrent = targetBoard === board();
  const tree = isCurrent && typeof hierarchy !== 'undefined' && hierarchy
    ? hierarchy
    : CanvasLayout.tree(targetBoard.nodes || [], targetBoard.edges || []);
  const frameBoxes = boardPreviewFrames(targetBoard, nodes, tree);
  const bounds = rectBounds([...nodes.values(), ...frameBoxes.map(({ box }) => box)]);
  const meta = isCurrent ? null : boardPreviewMeta(targetBoard, nodes, tree);

  return paintBoardScene(ctx, targetBoard, {
    width: w,
    height: h,
    nodes,
    frameBoxes,
    bounds,
    depthOf: id => (isCurrent ? nodeDepths.get(id) : meta.depths.get(id)) ?? 0,
    branchColorOf: id => isCurrent ? inheritedBranches.get(id)?.color : meta.branchColors.get(id),
    fillBackground: true,
    paddingX: 20,
    paddingY: 16,
    margin: 70,
  });
}

function paintMap() {
  mapFrame = 0;
  const positions = activePositions();
  const nodes = new Map(effectiveNodes(positions).filter(node => !visibility.hidden.has(node.id)).map(node => [node.id, cardRect(node)]));
  paintChromeCover([...nodes.values()]);
  const width = minimap.clientWidth;
  const height = minimap.clientHeight;
  if (!width || !height) return;
  const density = Math.min(window.devicePixelRatio || 1, 3);
  minimap.width = Math.round(width * density);
  minimap.height = Math.round(height * density);
  const ctx = minimap.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.scale(density, density);
  const current = board();
  const viewportSizeNow = viewportSize();
  const visibleWidth = viewportSizeNow.width / camera.scale;
  const visibleHeight = viewportSizeNow.height / camera.scale;
  const frameBoxes = CanvasViews.orderedFrames(
    current.settings.frames
      .map(frame => ({ frame, box: CanvasViews.frameRect(frame, positions, visibility.hidden) }))
      .filter(item => item.box),
  );
  const bounds = rectBounds([...nodes.values(), ...frameBoxes.map(({ box }) => box)]);
  mapGeometry = paintBoardScene(ctx, current, {
    width,
    height,
    nodes,
    frameBoxes,
    bounds,
    viewportBox: { visibleWidth, visibleHeight, cameraX: camera.x, cameraY: camera.y },
    selectedSet: selection.kind === 'cards' ? selection.ids : null,
    dimmedSet: visibility.dimmed,
    depthOf: id => nodeDepths.get(id) ?? 0,
    branchColorOf: id => inheritedBranches.get(id)?.color,
    fillBackground: false,
  });
}

