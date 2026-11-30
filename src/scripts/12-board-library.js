const CanvasLibrary = (() => {
  const RECENT_STORAGE_KEY = 'idea-canvas:recent-boards:v1';
  const POPOVER_SCOPES = new Set(['all', 'ungrouped']);
  const SYSTEM_TITLES = {
    all: '全部画布',
    recent: '最近打开',
    pinned: '星标置顶',
    ungrouped: '未分组',
    archived: '已归档',
  };

  const state = {
    surface: 'closed', // 'closed' | 'popover' | 'library'
    scope: 'all',
    query: '',
    view: 'grid', // 'grid' | 'list'
    collapsedGroups: new Set(),
    groupEditor: null, // null | { mode: 'create', name, color } | { mode: 'edit', id, name, color }
    openCardMenuId: null,
    popoverActiveIndex: -1,
    draggingBoardId: null,
    recentIds: loadRecentIds(),
  };

  const thumbCache = new Map();
  let thumbCanvas = null;
  let popoverRows = [];
  let mounted = false;

  function loadRecentIds() {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string' && id) : [];
    } catch {
      return [];
    }
  }

  function saveRecentIds() {
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(state.recentIds.slice(0, 50)));
    } catch {}
  }

  function syncRecentWithWorkspace(ws = workspace) {
    const valid = new Set((ws?.boards || []).map(item => item.id));
    const filtered = [];
    const seen = new Set();
    for (const id of state.recentIds) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        filtered.push(id);
      }
    }
    if (ws?.activeId && valid.has(ws.activeId) && !seen.has(ws.activeId)) {
      seen.add(ws.activeId);
      filtered.unshift(ws.activeId);
    }
    const stamped = (ws?.boards || [])
      .filter(item => !seen.has(item.id) && (item.settings?.lastOpenedAt || 0) > 0)
      .sort((a, b) => (b.settings?.lastOpenedAt || 0) - (a.settings?.lastOpenedAt || 0));
    for (const item of stamped) {
      seen.add(item.id);
      filtered.push(item.id);
    }
    state.recentIds = filtered.slice(0, 50);
  }

  function recordRecent(boardId) {
    if (!boardId) return;
    state.recentIds = [boardId, ...state.recentIds.filter(id => id !== boardId)].slice(0, 50);
    saveRecentIds();
  }

  function forgetBoard(boardId) {
    if (!boardId) return;
    thumbCache.delete(boardId);
    state.recentIds = state.recentIds.filter(id => id !== boardId);
    if (state.openCardMenuId === boardId) state.openCardMenuId = null;
    saveRecentIds();
  }

  function orderedRecentBoards(activeBoards, recentIds, activeId) {
    const rank = new Map(recentIds.map((id, idx) => [id, idx]));
    const picked = activeBoards.filter(item =>
      item.id === activeId || rank.has(item.id) || (item.settings?.lastOpenedAt || 0) > 0
    );
    return picked.sort((a, b) => {
      if (a.id === activeId && b.id !== activeId && !rank.has(b.id)) return -1;
      if (b.id === activeId && a.id !== activeId && !rank.has(a.id)) return 1;
      const ra = rank.has(a.id) ? rank.get(a.id) : Infinity;
      const rb = rank.has(b.id) ? rank.get(b.id) : Infinity;
      if (ra !== rb) return ra - rb;
      return (b.settings?.lastOpenedAt || 0) - (a.settings?.lastOpenedAt || 0);
    });
  }

  function libraryCounts(ws, recentIds = state.recentIds) {
    const boards = ws?.boards || [];
    const groups = ws?.groups || [];
    const groupIds = new Set(groups.map(item => item.id));
    const byGroup = new Map(groups.map(item => [item.id, 0]));
    let all = 0;
    let pinned = 0;
    let ungrouped = 0;
    let archived = 0;
    const activeBoards = [];

    for (const item of boards) {
      if (item.settings?.archived) {
        archived++;
        continue;
      }
      all++;
      activeBoards.push(item);
      if (item.settings?.pinned) pinned++;
      const gid = item.settings?.groupId;
      if (gid && groupIds.has(gid)) {
        byGroup.set(gid, (byGroup.get(gid) || 0) + 1);
      } else {
        ungrouped++;
      }
    }
    const recent = orderedRecentBoards(activeBoards, recentIds, ws?.activeId).length;
    return { all, recent, pinned, ungrouped, archived, byGroup };
  }

  function filterBoards(ws, scope = 'all', query = '', recentIds = state.recentIds) {
    const boards = ws?.boards || [];
    const groups = ws?.groups || [];
    const groupIds = new Set(groups.map(item => item.id));
    const active = boards.filter(item => !item.settings?.archived);
    const archived = boards.filter(item => item.settings?.archived === true);
    const q = typeof query === 'string' ? query.trim().toLocaleLowerCase() : '';

    let pool;
    if (scope === 'archived') {
      pool = archived;
    } else if (scope === 'recent') {
      pool = orderedRecentBoards(active, recentIds, ws?.activeId);
    } else if (scope === 'pinned') {
      pool = active.filter(item => item.settings?.pinned === true);
    } else if (scope === 'ungrouped') {
      pool = active.filter(item => !item.settings?.groupId || !groupIds.has(item.settings.groupId));
    } else if (groupIds.has(scope)) {
      pool = active.filter(item => item.settings?.groupId === scope);
    } else {
      pool = active;
    }

    const filtered = q ? pool.filter(item => (item.name || '').toLocaleLowerCase().includes(q)) : [...pool];
    if (scope !== 'recent' && scope !== 'archived' && scope !== 'pinned') {
      filtered.sort((a, b) => (b.settings?.pinned === true ? 1 : 0) - (a.settings?.pinned === true ? 1 : 0));
    }
    return filtered;
  }

  function hierarchyOrder(poolBoards) {
    const byId = new Map(poolBoards.map(item => [item.id, item]));
    const childrenOf = new Map();
    const roots = [];
    for (const item of poolBoards) {
      const parentId = item.settings?.parentId;
      if (parentId && parentId !== item.id && byId.has(parentId)) {
        if (!childrenOf.has(parentId)) childrenOf.set(parentId, []);
        childrenOf.get(parentId).push(item);
      } else {
        roots.push(item);
      }
    }
    const ordered = [];
    const seen = new Set();
    const walk = (item, depth) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      ordered.push({ item, depth });
      for (const child of childrenOf.get(item.id) || []) walk(child, depth + 1);
    };
    for (const root of roots) walk(root, 0);
    for (const item of poolBoards) walk(item, 0);
    return ordered;
  }

  function childCountsByBoard(ws = workspace) {
    const counts = new Map();
    const valid = new Set((ws?.boards || []).map(item => item.id));
    for (const item of ws?.boards || []) {
      const parentId = item.settings?.parentId;
      if (parentId && parentId !== item.id && valid.has(parentId)) {
        counts.set(parentId, (counts.get(parentId) || 0) + 1);
      }
    }
    return counts;
  }

  function groupMap(ws = workspace) {
    return new Map((ws?.groups || []).map(item => [item.id, item]));
  }

  function normalizeScopeForPopover(ws = workspace) {
    if (POPOVER_SCOPES.has(state.scope)) return state.scope;
    if ((ws?.groups || []).some(item => item.id === state.scope)) return state.scope;
    return 'all';
  }

  function normalizeScopeForLibrary(ws = workspace) {
    if (Object.hasOwn(SYSTEM_TITLES, state.scope)) return state.scope;
    if ((ws?.groups || []).some(item => item.id === state.scope)) return state.scope;
    return 'all';
  }

  function newBoardGroupId() {
    if (state.surface === 'closed') return null;
    return (workspace.groups || []).some(item => item.id === state.scope) ? state.scope : null;
  }

  function currentGroupId() {
    return (workspace.groups || []).some(item => item.id === state.scope) ? state.scope : null;
  }

  function formatRelativeTime(ts) {
    if (!ts || ts <= 0) return '';
    const diff = Date.now() - ts;
    if (diff < 60_000) return '刚刚';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    const date = new Date(ts);
    return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function boardThumbSignature(target) {
    let hash = 2166136261;
    const mix = text => {
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
    };
    const app = target.settings?.appearance || {};
    mix(`${target.nodes.length}|${target.edges.length}|${app.background || ''}|${app.accent || ''}|${app.card?.fill || ''}|${app.branch?.color || ''}`);
    for (const node of target.nodes) {
      mix(`;${node.id}:${Math.round(node.x)},${Math.round(node.y)},${Math.round(node.w)},${Math.round(node.h)},${node.tone},${node.style?.fill || ''},${node.branchStyle?.color || ''}`);
    }
    for (const edge of target.edges) {
      mix(`|${edge.from}>${edge.to}:${edge.kind}`);
    }
    for (const frame of target.settings?.frames || []) {
      mix(`#${frame.id}:${frame.color || ''}:${(frame.members || []).length}:${frame.box ? `${Math.round(frame.box.x)},${Math.round(frame.box.y)},${Math.round(frame.box.w)},${Math.round(frame.box.h)}` : ''}`);
    }
    return `${(hash >>> 0).toString(36)}:${target.nodes.length}:${target.edges.length}`;
  }

  function createThumbnailElement(target) {
    const sig = boardThumbSignature(target);
    const cached = thumbCache.get(target.id);
    if (cached && cached.sig === sig && cached.dataUrl) {
      const img = document.createElement('img');
      img.className = 'lib-thumb-img';
      img.src = cached.dataUrl;
      img.alt = '';
      img.draggable = false;
      return img;
    }
    if (!thumbCanvas) thumbCanvas = document.createElement('canvas');
    if (typeof paintBoardPreview === 'function') {
      paintBoardPreview(thumbCanvas, target, { width: 220, height: 138 });
    }
    if (typeof thumbCanvas.toDataURL === 'function') {
      try {
        const dataUrl = thumbCanvas.toDataURL('image/png');
        if (dataUrl) {
          thumbCache.set(target.id, { sig, dataUrl });
          const img = document.createElement('img');
          img.className = 'lib-thumb-img';
          img.src = dataUrl;
          img.alt = '';
          img.draggable = false;
          return img;
        }
      } catch {}
    }
    const direct = document.createElement('canvas');
    direct.className = 'lib-thumb-img';
    if (typeof paintBoardPreview === 'function') paintBoardPreview(direct, target, { width: 220, height: 138 });
    return direct;
  }

  function pruneThumbCache() {
    const ids = new Set((workspace.boards || []).map(item => item.id));
    for (const key of thumbCache.keys()) {
      if (!ids.has(key)) thumbCache.delete(key);
    }
  }

  function afterWorkspaceChange() {
    render();
    save();
  }

  function togglePin(boardId) {
    const target = workspace.boards.find(item => item.id === boardId);
    if (!target) return false;
    if (!target.settings) target.settings = CanvasData.newSettings();
    target.settings.pinned = !target.settings.pinned;
    afterWorkspaceChange();
    toast(target.settings.pinned ? `已置顶「${target.name}」` : `已取消置顶「${target.name}」`);
    return true;
  }

  function assignGroup(boardId, groupId) {
    const target = workspace.boards.find(item => item.id === boardId);
    if (!target) return false;
    const valid = groupId ? (workspace.groups || []).find(item => item.id === groupId) : null;
    if (groupId && !valid) return false;
    if (!target.settings) target.settings = CanvasData.newSettings();
    const nextGroupId = valid ? valid.id : null;
    const wasArchived = target.settings.archived === true;
    if (target.settings.groupId === nextGroupId && !wasArchived) return true;
    target.settings.groupId = nextGroupId;
    if (wasArchived && nextGroupId) target.settings.archived = false;
    state.openCardMenuId = null;
    afterWorkspaceChange();
    toast(valid ? `已移入「${valid.name}」` : '已移至未分组');
    return true;
  }

  function toggleArchive(boardId, { switchWhenActive = false } = {}) {
    const target = workspace.boards.find(item => item.id === boardId);
    if (!target) return false;
    if (!target.settings) target.settings = CanvasData.newSettings();
    if (target.settings.archived) {
      target.settings.archived = false;
      target.settings.lastOpenedAt = Date.now();
      state.openCardMenuId = null;
      afterWorkspaceChange();
      toast(`已恢复「${target.name}」`);
      return true;
    }
    const activeBoards = workspace.boards.filter(item => !item.settings?.archived);
    if (activeBoards.length <= 1) {
      toast('至少保留一张未归档画布', 'error');
      return false;
    }
    target.settings.archived = true;
    state.openCardMenuId = null;
    if (target.id === workspace.activeId) {
      const fallback = activeBoards.find(item => item.id !== target.id);
      if (fallback) {
        if (switchWhenActive && state.surface !== 'library') {
          switchBoard(fallback.id);
        } else {
          activateBoardInPlace(fallback.id);
        }
      }
    } else {
      afterWorkspaceChange();
    }
    toast(`已归档「${target.name}」`);
    return true;
  }

  function duplicateBoard(boardId) {
    const index = workspace.boards.findIndex(item => item.id === boardId);
    if (index < 0) return null;
    const source = workspace.boards[index];
    const copy = structuredClone(source);
    copy.id = CanvasData.uid();
    const names = new Set(workspace.boards.map(item => item.name));
    const base = `${source.name || '未命名画布'}（副本）`;
    let unique = base;
    for (let i = 2; names.has(unique); i++) unique = `${base} (${i})`;
    copy.name = unique;
    copy.view = null;
    if (!copy.settings) copy.settings = CanvasData.newSettings();
    copy.settings.parentId = null;
    copy.settings.archived = false;
    copy.settings.pinned = false;
    copy.settings.lastOpenedAt = Date.now();
    for (const node of copy.nodes || []) delete node.subBoardId;
    workspace.boards.splice(index + 1, 0, copy);
    invalidateCrossBoardUndo();
    state.openCardMenuId = null;
    afterWorkspaceChange();
    toast(`已创建副本「${copy.name}」`);
    return copy;
  }

  function createGroup(name, color) {
    const cleanName = sliceChars(trimUnicode(String(name ?? '')), 40);
    if (!cleanName) {
      toast('请输入分组名称', 'error');
      return null;
    }
    if (!Array.isArray(workspace.groups)) workspace.groups = [];
    const safeColor = /^#[0-9a-f]{6}$/i.test(color || '') ? color : CanvasData.GROUP_COLORS[0];
    const group = { id: CanvasData.uid(), name: cleanName, color: safeColor };
    workspace.groups.push(group);
    state.groupEditor = null;
    afterWorkspaceChange();
    toast(`已新建分组「${cleanName}」`);
    return group;
  }

  function updateGroup(groupId, { name, color }) {
    const group = (workspace.groups || []).find(item => item.id === groupId);
    if (!group) return false;
    const cleanName = sliceChars(trimUnicode(String(name ?? '')), 40);
    if (!cleanName) {
      toast('请输入分组名称', 'error');
      return false;
    }
    group.name = cleanName;
    if (/^#[0-9a-f]{6}$/i.test(color || '')) group.color = color;
    state.groupEditor = null;
    afterWorkspaceChange();
    return true;
  }

  function deleteGroup(groupId) {
    const existing = (workspace.groups || []).find(item => item.id === groupId);
    if (!existing) return false;
    workspace.groups = workspace.groups.filter(item => item.id !== groupId);
    for (const item of workspace.boards) {
      if (item.settings?.groupId === groupId) item.settings.groupId = null;
    }
    if (state.scope === groupId) state.scope = 'all';
    state.groupEditor = null;
    afterWorkspaceChange();
    toast('已删除分组，组内画布已移至未分组');
    return true;
  }

  function importDefaultGroups() {
    if (!Array.isArray(workspace.groups)) workspace.groups = [];
    if (workspace.groups.length > 0) return false;
    workspace.groups = CanvasData.defaultGroups();
    afterWorkspaceChange();
    toast('已导入推荐分组');
    return true;
  }

  function makeBoardRowElement(item, depth, group, activeId, rowIndex) {
    const row = document.createElement('div');
    row.className = 'board-row';
    row.dataset.boardRow = item.id;
    row.dataset.active = String(item.id === activeId);
    if (rowIndex === state.popoverActiveIndex) row.classList.add('is-kbd-active');

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'board-row-main' + (depth ? ' is-child' : '');
    main.dataset.board = item.id;
    main.setAttribute('role', 'option');
    main.setAttribute('aria-selected', String(item.id === activeId));
    main.setAttribute('aria-current', String(item.id === activeId));
    if (depth) {
      main.style.setProperty('--board-depth', Math.min(depth, 4));
      const glyph = document.createElement('span');
      glyph.className = 'menu-branch-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = '↳';
      main.append(glyph);
    }
    if (group) {
      const dot = document.createElement('span');
      dot.className = 'board-row-dot';
      dot.style.background = group.color;
      dot.setAttribute('aria-hidden', 'true');
      main.append(dot);
    } else {
      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = icon('board');
      main.append(iconWrap.firstElementChild);
    }
    const title = document.createElement('span');
    title.className = 'board-row-name';
    title.textContent = item.name;
    const count = document.createElement('span');
    count.className = 'menu-count';
    count.textContent = String(item.nodes.length);
    main.append(title, count);
    if (item.id === activeId) {
      const checkWrap = document.createElement('span');
      checkWrap.innerHTML = '<svg class="icon end-icon" aria-hidden="true"><use href="#i-check"/></svg>';
      main.append(checkWrap.firstElementChild);
    }

    const pinned = item.settings?.pinned === true;
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'board-row-pin';
    pinBtn.dataset.libPin = item.id;
    pinBtn.setAttribute('aria-pressed', String(pinned));
    pinBtn.setAttribute('aria-label', pinned ? '取消置顶' : '置顶画布');
    pinBtn.title = pinned ? '取消置顶' : '置顶画布';
    pinBtn.innerHTML = icon(pinned ? 'star-fill' : 'star');

    row.append(main, pinBtn);
    return row;
  }

  function makeSectionHeader(sectionKey, label, count, { color = null, star = false } = {}) {
    const collapsed = state.collapsedGroups.has(sectionKey);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'board-section-head';
    btn.dataset.libSection = sectionKey;
    btn.setAttribute('aria-expanded', String(!collapsed));
    if (star) {
      const wrap = document.createElement('span');
      wrap.innerHTML = '<svg class="icon board-section-star" aria-hidden="true"><use href="#i-star-fill"/></svg>';
      btn.append(wrap.firstElementChild);
    } else if (color) {
      const dot = document.createElement('span');
      dot.className = 'board-section-dot';
      dot.style.background = color;
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot);
    }
    const nameEl = document.createElement('span');
    nameEl.className = 'board-section-name';
    nameEl.textContent = label;
    const countEl = document.createElement('span');
    countEl.className = 'board-section-count';
    countEl.textContent = String(count);
    const chevWrap = document.createElement('span');
    chevWrap.innerHTML = '<svg class="icon board-section-chevron" aria-hidden="true"><use href="#i-chevron"/></svg>';
    btn.append(nameEl, countEl, chevWrap.firstElementChild);
    return btn;
  }

  function renderPopoverPills(counts) {
    const pillsEl = $('#board-menu-pills');
    if (!pillsEl) return;
    const groups = workspace.groups || [];
    if (!groups.length) {
      pillsEl.hidden = true;
      pillsEl.replaceChildren();
      return;
    }
    pillsEl.hidden = false;
    const pills = [];
    const addPill = (scope, label, color = null) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'board-pill';
      btn.dataset.libScope = scope;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.scope === scope));
      if (color) {
        const dot = document.createElement('span');
        dot.className = 'board-pill-dot';
        dot.style.background = color;
        dot.setAttribute('aria-hidden', 'true');
        btn.append(dot);
      }
      btn.append(document.createTextNode(label));
      pills.push(btn);
    };
    addPill('all', `全部 ${counts.all}`);
    for (const group of groups) addPill(group.id, group.name, group.color);
    if (counts.ungrouped > 0) addPill('ungrouped', `未分组 ${counts.ungrouped}`);
    pillsEl.replaceChildren(...pills);
  }

  function renderPopoverList() {
    const listEl = $('#board-list');
    if (!listEl) return;
    const groups = workspace.groups || [];
    const byGroupId = groupMap();
    const counts = libraryCounts(workspace, state.recentIds);
    state.scope = normalizeScopeForPopover();
    renderPopoverPills(counts);

    const archivedHint = $('#board-menu-archived-hint');
    if (archivedHint) {
      archivedHint.hidden = counts.archived === 0;
      if (counts.archived > 0) archivedHint.textContent = `(${counts.archived}归档)`;
    }

    popoverRows = [];
    const nodes = [];
    const q = state.query.trim();
    const activeBoards = workspace.boards.filter(item => !item.settings?.archived);

    const emitBoards = sectionBoards => {
      for (const { item, depth } of hierarchyOrder(sectionBoards)) {
        const row = makeBoardRowElement(item, depth, byGroupId.get(item.settings?.groupId), workspace.activeId, -1);
        popoverRows.push({ id: item.id, el: row });
        nodes.push(row);
      }
    };

    if (q || state.scope !== 'all') {
      const matching = filterBoards(workspace, state.scope, q, state.recentIds);
      if (!matching.length) {
        const empty = document.createElement('p');
        empty.className = 'board-menu-empty';
        empty.textContent = q ? '没有匹配的画布' : '当前分组还没有画布';
        listEl.replaceChildren(empty);
        state.popoverActiveIndex = -1;
        return;
      }
      emitBoards(matching);
    } else {
      const pinnedBoards = activeBoards.filter(item => item.settings?.pinned === true);
      if (pinnedBoards.length) {
        nodes.push(makeSectionHeader('__pinned__', '已置顶', pinnedBoards.length, { star: true }));
        if (!state.collapsedGroups.has('__pinned__')) emitBoards(pinnedBoards);
      }
      if (!groups.length) {
        emitBoards(activeBoards);
      } else {
        for (const group of groups) {
          const members = activeBoards.filter(item => item.settings?.groupId === group.id);
          if (!members.length) continue;
          nodes.push(makeSectionHeader(group.id, group.name, members.length, { color: group.color }));
          if (!state.collapsedGroups.has(group.id)) emitBoards(members);
        }
        const ungrouped = activeBoards.filter(item => !item.settings?.groupId || !byGroupId.has(item.settings.groupId));
        if (ungrouped.length) {
          nodes.push(makeSectionHeader('__ungrouped__', '未分组', ungrouped.length));
          if (!state.collapsedGroups.has('__ungrouped__')) emitBoards(ungrouped);
        }
      }
    }

    if (state.popoverActiveIndex < 0 || state.popoverActiveIndex >= popoverRows.length) {
      const currentIdx = popoverRows.findIndex(entry => entry.id === workspace.activeId);
      state.popoverActiveIndex = currentIdx >= 0 ? currentIdx : (popoverRows.length ? 0 : -1);
    }
    listEl.replaceChildren(...nodes);
    updatePopoverHighlight(false);
  }

  function updatePopoverHighlight(scroll = false) {
    popoverRows.forEach((entry, index) => {
      const active = index === state.popoverActiveIndex;
      entry.el.classList.toggle('is-kbd-active', active);
      if (active && scroll) entry.el.scrollIntoView({ block: 'nearest' });
    });
  }

  function renderGroupEditor() {
    const editorEl = $('#lib-group-editor');
    if (!editorEl) return;
    const draft = state.groupEditor;
    if (!draft) {
      editorEl.hidden = true;
      editorEl.replaceChildren();
      return;
    }
    editorEl.hidden = false;
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'lib-group-name-input';
    input.maxLength = 40;
    input.placeholder = '输入分组名称…';
    input.value = draft.name;

    const swatches = document.createElement('div');
    swatches.className = 'lib-group-swatches';
    for (const color of CanvasData.GROUP_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lib-swatch';
      btn.style.background = color;
      btn.dataset.libSwatch = color;
      btn.setAttribute('aria-label', `选择颜色 ${color}`);
      btn.setAttribute('aria-pressed', String(draft.color.toLowerCase() === color.toLowerCase()));
      swatches.append(btn);
    }

    const actions = document.createElement('div');
    actions.className = 'lib-group-editor-actions';
    if (draft.mode === 'edit') {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-quiet btn-danger lib-group-delete';
      del.dataset.libAction = 'group-delete';
      del.textContent = '删除';
      actions.append(del);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-outline';
    cancel.dataset.libAction = 'group-cancel';
    cancel.textContent = '取消';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.dataset.libAction = 'group-save';
    saveBtn.textContent = draft.mode === 'edit' ? '保存' : '创建';
    actions.append(cancel, saveBtn);

    editorEl.replaceChildren(input, swatches, actions);
  }

  function makeCardMenuPopover(target, groups, activeCount, totalBoards) {
    const pop = document.createElement('div');
    pop.className = 'lib-card-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', `整理「${target.name}」`);

    const moveLabel = document.createElement('div');
    moveLabel.className = 'lib-popover-label';
    moveLabel.textContent = '移动到分组';
    const pills = document.createElement('div');
    pills.className = 'lib-popover-pills';
    const currentGid = target.settings?.groupId || null;

    for (const group of groups) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lib-popover-pill';
      btn.dataset.libMoveBoard = target.id;
      btn.dataset.libMoveGroup = group.id;
      btn.setAttribute('aria-pressed', String(currentGid === group.id));
      const dot = document.createElement('span');
      dot.className = 'board-pill-dot';
      dot.style.background = group.color;
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot, document.createTextNode(group.name));
      pills.append(btn);
    }
    const ungroupedBtn = document.createElement('button');
    ungroupedBtn.type = 'button';
    ungroupedBtn.className = 'lib-popover-pill';
    ungroupedBtn.dataset.libMoveBoard = target.id;
    ungroupedBtn.dataset.libMoveGroup = '';
    ungroupedBtn.setAttribute('aria-pressed', String(!currentGid));
    ungroupedBtn.textContent = '未分组';
    pills.append(ungroupedBtn);

    const divider = document.createElement('div');
    divider.className = 'menu-divider';

    const addAction = (label, iconName, attrs, { danger = false, disabled = false } = {}) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item' + (danger ? ' btn-danger' : '');
      btn.disabled = disabled;
      for (const [k, v] of Object.entries(attrs)) btn.dataset[k] = v;
      btn.innerHTML = `${icon(iconName)}<span></span>`;
      btn.querySelector('span').textContent = label;
      return btn;
    };

    const isArchived = target.settings?.archived === true;
    pop.append(
      moveLabel,
      pills,
      divider,
      addAction('重命名画布', 'edit', { libRename: target.id }),
      addAction('创建副本', 'copy', { libDuplicate: target.id }),
      addAction(isArchived ? '取消归档' : '归档画布', 'archive', { libArchive: target.id }, {
        disabled: !isArchived && activeCount <= 1,
      }),
      addAction('删除画布', 'trash', { libDelete: target.id }, {
        danger: true,
        disabled: totalBoards <= 1,
      }),
    );
    return pop;
  }

  function renderGridCards(container, boards, childCounts, byGroupId, groups, activeCount) {
    const grid = document.createElement('div');
    grid.className = 'lib-grid';
    for (const item of boards) {
      const card = document.createElement('article');
      card.className = 'lib-card';
      card.draggable = true;
      card.dataset.libBoard = item.id;
      card.dataset.active = String(item.id === workspace.activeId);
      if (state.draggingBoardId === item.id) card.classList.add('is-dragging');

      const thumbBtn = document.createElement('button');
      thumbBtn.type = 'button';
      thumbBtn.className = 'lib-card-thumb-btn';
      thumbBtn.dataset.libOpen = item.id;
      thumbBtn.setAttribute('aria-label', `打开画布「${item.name}」`);
      thumbBtn.append(createThumbnailElement(item));

      const badges = document.createElement('div');
      badges.className = 'lib-card-badges';
      if (item.id === workspace.activeId) {
        const badge = document.createElement('span');
        badge.className = 'lib-badge is-active';
        badge.textContent = '当前';
        badges.append(badge);
      } else if (item.settings?.archived) {
        const badge = document.createElement('span');
        badge.className = 'lib-badge is-archived';
        badge.textContent = '已归档';
        badges.append(badge);
      } else {
        badges.append(document.createElement('span'));
      }
      const childCount = childCounts.get(item.id) || 0;
      if (childCount > 0) {
        const sub = document.createElement('span');
        sub.className = 'lib-badge';
        sub.textContent = `含 ${childCount} 子画布`;
        badges.append(sub);
      }
      thumbBtn.append(badges);

      const body = document.createElement('div');
      body.className = 'lib-card-body';

      const titleRow = document.createElement('div');
      titleRow.className = 'lib-card-title-row';
      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'lib-card-title-btn';
      titleBtn.dataset.libOpen = item.id;
      titleBtn.textContent = item.name;
      titleBtn.title = item.name;

      const pinned = item.settings?.pinned === true;
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'lib-pin-btn';
      pinBtn.dataset.libPin = item.id;
      pinBtn.setAttribute('aria-pressed', String(pinned));
      pinBtn.setAttribute('aria-label', pinned ? '取消置顶' : '置顶画布');
      pinBtn.title = pinned ? '取消置顶' : '置顶画布';
      pinBtn.innerHTML = icon(pinned ? 'star-fill' : 'star');
      titleRow.append(titleBtn, pinBtn);

      const footer = document.createElement('div');
      footer.className = 'lib-card-footer';
      const meta = document.createElement('div');
      meta.className = 'lib-card-meta';
      const group = item.settings?.groupId ? byGroupId.get(item.settings.groupId) : null;
      const groupPill = document.createElement('span');
      groupPill.className = 'lib-group-pill';
      if (group) {
        const dot = document.createElement('span');
        dot.className = 'board-pill-dot';
        dot.style.background = group.color;
        dot.setAttribute('aria-hidden', 'true');
        groupPill.append(dot);
      }
      const groupLabel = document.createElement('span');
      groupLabel.textContent = group ? group.name : '未分组';
      groupPill.append(groupLabel);
      meta.append(groupPill);

      const cardCount = document.createElement('span');
      cardCount.textContent = `${item.nodes.length} 张卡`;
      meta.append(cardCount);
      const rel = formatRelativeTime(item.settings?.lastOpenedAt);
      if (rel) {
        const timeEl = document.createElement('span');
        timeEl.textContent = rel;
        meta.append(timeEl);
      }

      const menuWrap = document.createElement('div');
      menuWrap.className = 'lib-card-menu-wrap';
      const menuOpen = state.openCardMenuId === item.id;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'icon-btn lib-more-btn';
      moreBtn.dataset.libCardMenu = item.id;
      moreBtn.setAttribute('aria-expanded', String(menuOpen));
      moreBtn.setAttribute('aria-label', `整理「${item.name}」`);
      moreBtn.title = '整理、移动或更多操作';
      moreBtn.innerHTML = icon('more');
      menuWrap.append(moreBtn);
      if (menuOpen) menuWrap.append(makeCardMenuPopover(item, groups, activeCount, workspace.boards.length));

      footer.append(meta, menuWrap);
      body.append(titleRow, footer);
      card.append(thumbBtn, body);
      grid.append(card);
    }
    container.replaceChildren(grid);
  }

  function renderListRows(container, boards, childCounts, byGroupId, groups, activeCount) {
    const list = document.createElement('div');
    list.className = 'lib-list';
    for (const item of boards) {
      const row = document.createElement('div');
      row.className = 'lib-list-row';
      row.draggable = true;
      row.dataset.libBoard = item.id;
      row.dataset.active = String(item.id === workspace.activeId);
      if (state.draggingBoardId === item.id) row.classList.add('is-dragging');

      const group = item.settings?.groupId ? byGroupId.get(item.settings.groupId) : null;
      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'lib-list-main';
      mainBtn.dataset.libOpen = item.id;
      const dot = document.createElement('span');
      dot.className = 'lib-group-dot';
      dot.style.background = group ? group.color : 'var(--line)';
      dot.setAttribute('aria-hidden', 'true');
      const title = document.createElement('span');
      title.className = 'lib-list-title';
      title.textContent = item.name;
      title.title = item.name;
      mainBtn.append(dot, title);
      if (item.id === workspace.activeId) {
        const badge = document.createElement('span');
        badge.className = 'lib-list-sub';
        badge.textContent = '当前';
        mainBtn.append(badge);
      }
      const childCount = childCounts.get(item.id) || 0;
      if (childCount > 0) {
        const sub = document.createElement('span');
        sub.className = 'lib-list-sub';
        sub.textContent = `含 ${childCount} 子画布`;
        mainBtn.append(sub);
      }

      const select = document.createElement('select');
      select.className = 'lib-list-group-select';
      select.dataset.libGroupSelect = item.id;
      select.setAttribute('aria-label', `为「${item.name}」选择分组`);
      const ungroupedOpt = document.createElement('option');
      ungroupedOpt.value = '';
      ungroupedOpt.textContent = '未分组';
      select.append(ungroupedOpt);
      for (const g of groups) {
        const opt = document.createElement('option');
        opt.value = g.id;
        opt.textContent = g.name;
        select.append(opt);
      }
      select.value = group ? group.id : '';

      const meta = document.createElement('span');
      meta.className = 'lib-list-meta';
      const rel = formatRelativeTime(item.settings?.lastOpenedAt);
      meta.textContent = rel ? `${item.nodes.length} 张卡 · ${rel}` : `${item.nodes.length} 张卡`;

      const actions = document.createElement('div');
      actions.className = 'lib-list-actions';
      const pinned = item.settings?.pinned === true;
      const isArchived = item.settings?.archived === true;
      const addIconBtn = (iconName, titleText, datasetObj, { pressed = null, disabled = false, danger = false } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'icon-btn' + (danger ? ' btn-danger' : '');
        btn.title = titleText;
        btn.setAttribute('aria-label', titleText);
        if (pressed !== null) btn.setAttribute('aria-pressed', String(pressed));
        btn.disabled = disabled;
        for (const [k, v] of Object.entries(datasetObj)) btn.dataset[k] = v;
        btn.innerHTML = icon(iconName);
        return btn;
      };
      const pinBtn = addIconBtn(pinned ? 'star-fill' : 'star', pinned ? '取消置顶' : '置顶画布', { libPin: item.id }, { pressed: pinned });
      pinBtn.classList.add('lib-pin-btn');
      actions.append(
        pinBtn,
        addIconBtn('edit', '重命名', { libRename: item.id }),
        addIconBtn('copy', '创建副本', { libDuplicate: item.id }),
        addIconBtn('archive', isArchived ? '取消归档' : '归档画布', { libArchive: item.id }, {
          disabled: !isArchived && activeCount <= 1,
        }),
        addIconBtn('trash', '删除画布', { libDelete: item.id }, {
          danger: true,
          disabled: workspace.boards.length <= 1,
        }),
      );
      row.append(mainBtn, select, meta, actions);
      list.append(row);
    }
    container.replaceChildren(list);
  }

  function renderLibraryContent() {
    const contentEl = $('#lib-content');
    if (!contentEl) return;
    pruneThumbCache();
    const groups = workspace.groups || [];
    const byGroupId = groupMap();
    const counts = libraryCounts(workspace, state.recentIds);
    const boards = filterBoards(workspace, state.scope, state.query, state.recentIds);
    const viewTitleEl = $('#lib-view-title');
    const titleDot = $('#lib-title-dot');
    const viewCountEl = $('#lib-view-count');
    const group = byGroupId.get(state.scope);

    if (viewTitleEl) viewTitleEl.textContent = group ? group.name : (SYSTEM_TITLES[state.scope] || '全部画布');
    if (titleDot) {
      titleDot.hidden = !group;
      if (group) titleDot.style.background = group.color;
    }
    if (viewCountEl) viewCountEl.textContent = `${boards.length} 张`;

    for (const btn of document.querySelectorAll('[data-lib-view]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.libView === state.view));
    }

    if (!boards.length) {
      const empty = document.createElement('div');
      empty.className = 'lib-empty';
      const heading = document.createElement('h4');
      const desc = document.createElement('p');
      if (state.query.trim()) {
        heading.textContent = '没有找到匹配的画布';
        desc.textContent = '试试更短的关键词，或清空搜索条件查看当前空间下的全部画布。';
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn btn-outline';
        clearBtn.dataset.libAction = 'clear-search';
        clearBtn.textContent = '清空搜索';
        empty.append(heading, desc, clearBtn);
      } else if (state.scope === 'archived') {
        heading.textContent = '暂无已归档画布';
        desc.textContent = '归档暂不使用的画布后，它们会安静地保存在这里，随时可以恢复。';
        empty.append(heading, desc);
      } else if (state.scope === 'pinned') {
        heading.textContent = '暂无星标置顶画布';
        desc.textContent = '点击画布上的星标，或将画布拖到这里，即可快速置顶常用画布。';
        empty.append(heading, desc);
      } else {
        heading.textContent = group ? `「${group.name}」还没有画布` : '当前空间暂无画布';
        desc.textContent = group ? '可以新建一张画布，或从其他视图把画布拖到这个分组。' : '点击下方按钮创建一张新画布。';
        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'btn btn-primary';
        createBtn.dataset.action = 'board-new';
        createBtn.innerHTML = `${icon('plus')}<span>新建画布</span>`;
        empty.append(heading, desc, createBtn);
      }
      contentEl.replaceChildren(empty);
      return;
    }

    const childCounts = childCountsByBoard();
    if (state.view === 'list') {
      renderListRows(contentEl, boards, childCounts, byGroupId, groups, counts.all);
    } else {
      renderGridCards(contentEl, boards, childCounts, byGroupId, groups, counts.all);
      if (state.openCardMenuId) positionCardMenuPopover();
    }
  }

  function positionCardMenuPopover() {
    const pop = $('#board-library .lib-card-popover');
    const anchor = state.openCardMenuId
      ? document.querySelector(`[data-lib-card-menu="${CSS.escape(state.openCardMenuId)}"]`)
      : null;
    if (!pop || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popW = pop.offsetWidth || 220;
    const popH = pop.offsetHeight || 236;
    const pad = 12;
    const left = clamp(rect.right - popW, pad, Math.max(pad, window.innerWidth - popW - pad));
    const below = rect.bottom + 6;
    const above = rect.top - popH - 6;
    const top = below + popH <= window.innerHeight - pad
      ? below
      : (above >= pad ? above : clamp(below, pad, Math.max(pad, window.innerHeight - popH - pad)));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function renderLibrary() {
    if (state.surface !== 'library') return;
    syncRecentWithWorkspace();
    state.scope = normalizeScopeForLibrary();
    const counts = libraryCounts(workspace, state.recentIds);
    const groups = workspace.groups || [];

    for (const navBtn of document.querySelectorAll('.lib-sidebar [data-lib-scope]')) {
      navBtn.setAttribute('aria-current', navBtn.dataset.libScope === state.scope ? 'page' : 'false');
    }
    const countMap = { all: counts.all, recent: counts.recent, pinned: counts.pinned, ungrouped: counts.ungrouped, archived: counts.archived };
    for (const [key, val] of Object.entries(countMap)) {
      const badge = document.querySelector(`[data-lib-count="${key}"]`);
      if (badge) badge.textContent = String(val);
    }
    const ungroupedBtn = $('#lib-ungrouped-btn');
    if (ungroupedBtn) {
      ungroupedBtn.hidden = counts.ungrouped === 0 && !state.draggingBoardId && state.scope !== 'ungrouped';
    }

    const groupListEl = $('#lib-group-list');
    if (groupListEl) {
      const rows = groups.map(group => {
        const row = document.createElement('div');
        row.className = 'lib-group-row';
        row.dataset.libDropGroup = group.id;
        row.dataset.active = String(state.scope === group.id);

        const selBtn = document.createElement('button');
        selBtn.type = 'button';
        selBtn.className = 'lib-group-select';
        selBtn.dataset.libScope = group.id;
        const dot = document.createElement('span');
        dot.className = 'lib-group-dot';
        dot.style.background = group.color;
        dot.setAttribute('aria-hidden', 'true');
        const nameEl = document.createElement('span');
        nameEl.className = 'lib-group-name';
        nameEl.textContent = group.name;
        const countEl = document.createElement('span');
        countEl.className = 'lib-count';
        countEl.textContent = String(counts.byGroup.get(group.id) || 0);
        selBtn.append(dot, nameEl, countEl);

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'lib-group-edit-btn';
        editBtn.dataset.libEditGroup = group.id;
        editBtn.setAttribute('aria-label', `编辑分组「${group.name}」`);
        editBtn.title = '编辑分组';
        editBtn.innerHTML = icon('edit');

        row.append(selBtn, editBtn);
        return row;
      });
      groupListEl.replaceChildren(...rows);
    }

    const defaultBtn = $('#lib-default-groups-btn');
    if (defaultBtn) defaultBtn.hidden = groups.length > 0 || !!state.groupEditor;

    renderGroupEditor();

    const searchEl = $('#lib-search');
    if (searchEl && searchEl.value !== state.query) searchEl.value = state.query;

    renderLibraryContent();
  }

  function openMenu() {
    syncRecentWithWorkspace();
    state.surface = 'popover';
    state.scope = normalizeScopeForPopover();
    state.query = '';
    state.popoverActiveIndex = -1;
    const filterInput = $('#board-menu-filter');
    if (filterInput) filterInput.value = '';
    renderPopoverList();
    if (filterInput) {
      filterInput.focus();
    }
  }

  function closeMenu() {
    if (state.surface === 'popover') state.surface = 'closed';
    popoverRows = [];
  }

  function open({ preserveScope = false, preserveQuery = false } = {}) {
    if (inlineEdit) finishInline({ keepFocus: true });
    if (layoutDraft) cancelLayout();
    closeContextMenu();
    closeSelectionSubPopovers();
    hideGlancePreview();
    if (!preserveScope) state.scope = normalizeScopeForLibrary();
    if (!preserveQuery) state.query = '';
    state.groupEditor = null;
    state.openCardMenuId = null;
    closeMenu();
    closePopover();
    state.surface = 'library';
    const overlay = $('#board-library');
    if (overlay) overlay.hidden = false;
    renderLibrary();
    const searchEl = $('#lib-search');
    searchEl?.focus({ preventScroll: true });
  }

  function openFromMenu() {
    state.scope = normalizeScopeForPopover();
    open({ preserveScope: true, preserveQuery: true });
  }

  function close() {
    if (state.surface !== 'library') return;
    state.surface = 'closed';
    state.groupEditor = null;
    state.openCardMenuId = null;
    state.draggingBoardId = null;
    const overlay = $('#board-library');
    if (overlay) overlay.hidden = true;
  }

  function toggle() {
    if (state.surface === 'library') {
      close();
      focusCanvas();
    } else {
      open();
    }
  }

  function isOpen() {
    return state.surface === 'library';
  }

  function handleEscape() {
    if (state.surface !== 'library') return false;
    if (state.groupEditor) {
      state.groupEditor = null;
      renderLibrary();
      return true;
    }
    if (state.openCardMenuId) {
      state.openCardMenuId = null;
      renderLibraryContent();
      return true;
    }
    return false;
  }

  function refreshIfOpen() {
    if (state.surface === 'popover') renderPopoverList();
    else if (state.surface === 'library') renderLibrary();
  }

  function focusGroupEditorInput() {
    const input = $('#lib-group-name-input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  function commitGroupEditor() {
    const draft = state.groupEditor;
    if (!draft) return;
    const name = $('#lib-group-name-input')?.value ?? draft.name;
    if (draft.mode === 'edit') updateGroup(draft.id, { name, color: draft.color });
    else createGroup(name, draft.color);
  }

  function openBoardFromLibrary(boardId) {
    close();
    switchBoard(boardId);
  }

  function clearDragVisuals() {
    state.draggingBoardId = null;
    const overlay = $('#board-library');
    if (!overlay) return;
    for (const el of overlay.querySelectorAll('.is-drop-over')) el.classList.remove('is-drop-over');
    for (const el of overlay.querySelectorAll('.is-dragging')) el.classList.remove('is-dragging');
    const ungroupedBtn = $('#lib-ungrouped-btn');
    if (ungroupedBtn) {
      const counts = libraryCounts(workspace, state.recentIds);
      ungroupedBtn.hidden = counts.ungrouped === 0 && state.scope !== 'ungrouped';
    }
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    syncRecentWithWorkspace();

    const menu = $('#board-menu');
    const filterInput = $('#board-menu-filter');
    if (filterInput) {
      filterInput.addEventListener('input', () => {
        state.query = filterInput.value;
        state.popoverActiveIndex = 0;
        renderPopoverList();
      });
      filterInput.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229 || !popoverRows.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          state.popoverActiveIndex = (state.popoverActiveIndex + delta + popoverRows.length) % popoverRows.length;
          updatePopoverHighlight(true);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const target = popoverRows[state.popoverActiveIndex] || popoverRows[0];
          if (target) switchBoard(target.id);
        }
      });
    }

    if (menu) {
      menu.addEventListener('click', event => {
        const targetEl = event.target instanceof Element ? event.target : null;
        if (!targetEl) return;
        const pill = targetEl.closest('[data-lib-scope]');
        if (pill) {
          event.stopPropagation();
          state.scope = pill.dataset.libScope;
          state.popoverActiveIndex = -1;
          renderPopoverList();
          filterInput?.focus();
          return;
        }
        const section = targetEl.closest('[data-lib-section]');
        if (section) {
          event.stopPropagation();
          const key = section.dataset.libSection;
          if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
          else state.collapsedGroups.add(key);
          state.popoverActiveIndex = -1;
          renderPopoverList();
          return;
        }
        const pinBtn = targetEl.closest('[data-lib-pin]');
        if (pinBtn) {
          event.stopPropagation();
          togglePin(pinBtn.dataset.libPin);
        }
      });
    }

    const overlay = $('#board-library');
    if (!overlay) return;

    const searchInputEl = $('#lib-search');
    if (searchInputEl) {
      searchInputEl.addEventListener('input', () => {
        state.query = searchInputEl.value;
        state.openCardMenuId = null;
        renderLibraryContent();
      });
    }

    const contentEl = $('#lib-content');
    if (contentEl) {
      contentEl.addEventListener('scroll', () => {
        if (state.openCardMenuId) positionCardMenuPopover();
      }, { passive: true });
    }
    window.addEventListener('resize', () => {
      if (state.surface === 'library' && state.openCardMenuId) positionCardMenuPopover();
    });

    overlay.addEventListener('change', event => {
      const targetEl = event.target instanceof Element ? event.target : null;
      const select = targetEl?.closest('[data-lib-group-select]');
      if (select) assignGroup(select.dataset.libGroupSelect, select.value || null);
    });

    overlay.addEventListener('input', event => {
      const targetEl = event.target instanceof Element ? event.target : null;
      if (targetEl?.id === 'lib-group-name-input' && state.groupEditor) {
        state.groupEditor.name = targetEl.value;
      }
    });

    overlay.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      const targetEl = event.target instanceof Element ? event.target : null;
      if (targetEl?.id === 'lib-group-name-input' && event.key === 'Enter') {
        event.preventDefault();
        commitGroupEditor();
      }
    });

    overlay.addEventListener('click', event => {
      const targetEl = event.target instanceof Element ? event.target : null;
      if (!targetEl) return;
      if (targetEl === overlay) {
        close();
        focusCanvas();
        return;
      }

      const actionBtn = targetEl.closest('[data-lib-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.libAction;
        if (act === 'close') {
          close();
          focusCanvas();
        } else if (act === 'group-new') {
          const used = new Set((workspace.groups || []).map(item => item.color.toLowerCase()));
          const nextColor = CanvasData.GROUP_COLORS.find(c => !used.has(c.toLowerCase())) || CanvasData.GROUP_COLORS[0];
          state.groupEditor = { mode: 'create', name: '', color: nextColor };
          renderLibrary();
          focusGroupEditorInput();
        } else if (act === 'group-cancel') {
          state.groupEditor = null;
          renderLibrary();
        } else if (act === 'group-save') {
          commitGroupEditor();
        } else if (act === 'group-delete' && state.groupEditor?.mode === 'edit') {
          deleteGroup(state.groupEditor.id);
        } else if (act === 'import-default-groups') {
          importDefaultGroups();
        } else if (act === 'clear-search') {
          state.query = '';
          if (searchInputEl) searchInputEl.value = '';
          renderLibrary();
          searchInputEl?.focus();
        }
        return;
      }

      const swatch = targetEl.closest('[data-lib-swatch]');
      if (swatch && state.groupEditor) {
        state.groupEditor.color = swatch.dataset.libSwatch;
        renderGroupEditor();
        focusGroupEditorInput();
        return;
      }

      const editGroupBtn = targetEl.closest('[data-lib-edit-group]');
      if (editGroupBtn) {
        const group = (workspace.groups || []).find(item => item.id === editGroupBtn.dataset.libEditGroup);
        if (group) {
          state.groupEditor = { mode: 'edit', id: group.id, name: group.name, color: group.color };
          renderLibrary();
          focusGroupEditorInput();
        }
        return;
      }

      const scopeBtn = targetEl.closest('[data-lib-scope]');
      if (scopeBtn) {
        state.scope = scopeBtn.dataset.libScope;
        state.openCardMenuId = null;
        renderLibrary();
        return;
      }

      const viewBtn = targetEl.closest('[data-lib-view]');
      if (viewBtn) {
        state.view = viewBtn.dataset.libView === 'list' ? 'list' : 'grid';
        state.openCardMenuId = null;
        renderLibraryContent();
        return;
      }

      const pinBtn = targetEl.closest('[data-lib-pin]');
      if (pinBtn) {
        togglePin(pinBtn.dataset.libPin);
        return;
      }

      const cardMenuBtn = targetEl.closest('[data-lib-card-menu]');
      if (cardMenuBtn) {
        const id = cardMenuBtn.dataset.libCardMenu;
        state.openCardMenuId = state.openCardMenuId === id ? null : id;
        renderLibraryContent();
        return;
      }

      const moveBtn = targetEl.closest('[data-lib-move-board]');
      if (moveBtn) {
        assignGroup(moveBtn.dataset.libMoveBoard, moveBtn.dataset.libMoveGroup || null);
        return;
      }

      const renameBtn = targetEl.closest('[data-lib-rename]');
      if (renameBtn) {
        const target = workspace.boards.find(item => item.id === renameBtn.dataset.libRename);
        if (target) {
          state.openCardMenuId = null;
          renderLibraryContent();
          openText('board-rename', target.name, target.id);
        }
        return;
      }

      const dupBtn = targetEl.closest('[data-lib-duplicate]');
      if (dupBtn) {
        duplicateBoard(dupBtn.dataset.libDuplicate);
        return;
      }

      const archiveBtn = targetEl.closest('[data-lib-archive]');
      if (archiveBtn) {
        toggleArchive(archiveBtn.dataset.libArchive);
        return;
      }

      const delBtn = targetEl.closest('[data-lib-delete]');
      if (delBtn) {
        state.openCardMenuId = null;
        deleteBoard(delBtn.dataset.libDelete);
        return;
      }

      const openBtn = targetEl.closest('[data-lib-open]');
      if (openBtn) {
        openBoardFromLibrary(openBtn.dataset.libOpen);
        return;
      }

      if (state.openCardMenuId && !targetEl.closest('.lib-card-menu-wrap')) {
        state.openCardMenuId = null;
        renderLibraryContent();
      }
    });

    overlay.addEventListener('dragstart', event => {
      const targetEl = event.target instanceof Element ? event.target : null;
      if (!targetEl || targetEl.closest('button, select, input, .lib-card-popover')) {
        event.preventDefault();
        return;
      }
      const host = targetEl.closest('[data-lib-board]');
      if (!host) return;
      state.draggingBoardId = host.dataset.libBoard;
      state.openCardMenuId = null;
      host.classList.add('is-dragging');
      const ungroupedBtn = $('#lib-ungrouped-btn');
      if (ungroupedBtn) ungroupedBtn.hidden = false;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', state.draggingBoardId);
      }
    });

    const resolveDropTarget = targetEl => targetEl?.closest?.('[data-lib-drop-group], [data-lib-drop-ungrouped], [data-lib-drop-pinned], [data-lib-drop-archive]') || null;

    overlay.addEventListener('dragover', event => {
      if (!state.draggingBoardId) return;
      const dropZone = resolveDropTarget(event.target instanceof Element ? event.target : null);
      if (!dropZone) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const el of overlay.querySelectorAll('.is-drop-over')) {
        if (el !== dropZone) el.classList.remove('is-drop-over');
      }
      dropZone.classList.add('is-drop-over');
    });

    overlay.addEventListener('dragleave', event => {
      const dropZone = resolveDropTarget(event.target instanceof Element ? event.target : null);
      if (!dropZone) return;
      const next = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (!next || !dropZone.contains(next)) dropZone.classList.remove('is-drop-over');
    });

    overlay.addEventListener('drop', event => {
      const draggedId = state.draggingBoardId || event.dataTransfer?.getData('text/plain');
      const dropZone = resolveDropTarget(event.target instanceof Element ? event.target : null);
      clearDragVisuals();
      if (!draggedId || !dropZone) return;
      event.preventDefault();
      if (dropZone.dataset.libDropGroup) {
        assignGroup(draggedId, dropZone.dataset.libDropGroup);
      } else if (dropZone.hasAttribute('data-lib-drop-ungrouped')) {
        assignGroup(draggedId, null);
      } else if (dropZone.hasAttribute('data-lib-drop-pinned')) {
        const target = workspace.boards.find(item => item.id === draggedId);
        if (target && !target.settings?.pinned) togglePin(draggedId);
        else renderLibrary();
      } else if (dropZone.hasAttribute('data-lib-drop-archive')) {
        const target = workspace.boards.find(item => item.id === draggedId);
        if (target && !target.settings?.archived) toggleArchive(draggedId);
        else renderLibrary();
      }
    });

    overlay.addEventListener('dragend', () => {
      clearDragVisuals();
      renderLibrary();
    });
  }

  return {
    mount,
    open,
    openFromMenu,
    close,
    toggle,
    isOpen,
    handleEscape,
    openPopover: openMenu,
    closePopover: closeMenu,
    refreshIfOpen,
    newBoardGroupId,
    currentGroupId,
    recordRecent,
    forgetBoard,
    togglePin,
    toggleArchive,
    assignGroup,
    duplicateBoard,
    createGroup,
    updateGroup,
    deleteGroup,
    importDefaultGroups,
    filterBoards,
    libraryCounts,
    hierarchyOrder,
  };
})();
