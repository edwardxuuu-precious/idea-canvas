const CanvasOrg = (() => {
  const RECENT_STORAGE_KEY = 'idea-canvas:recent-boards:v1';
  let recentIds = loadRecentIds();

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
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(recentIds.slice(0, 50)));
    } catch {}
  }

  function syncRecentWithWorkspace(ws = workspace) {
    const valid = new Set((ws?.boards || []).map(item => item.id));
    const filtered = [];
    const seen = new Set();
    for (const id of recentIds) {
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
    recentIds = filtered.slice(0, 50);
    return recentIds;
  }

  function recordRecent(boardId) {
    if (!boardId) return;
    recentIds = [boardId, ...recentIds.filter(id => id !== boardId)].slice(0, 50);
    saveRecentIds();
  }

  function forgetBoard(boardId) {
    if (!boardId) return;
    recentIds = recentIds.filter(id => id !== boardId);
    saveRecentIds();
  }

  function orderedRecentBoards(activeBoards, ids = recentIds, activeId = null) {
    const rank = new Map(ids.map((id, idx) => [id, idx]));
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

  function summarizeWorkspace(ws = workspace, ids = recentIds) {
    const boards = ws?.boards || [];
    const groups = ws?.groups || [];
    const groupById = new Map(groups.map(item => [item.id, item]));
    const validBoardIds = new Set(boards.map(item => item.id));
    const byGroup = new Map(groups.map(item => [item.id, []]));
    const active = [];
    const archived = [];
    const pinned = [];
    const ungrouped = [];
    const childCounts = new Map();

    for (const item of boards) {
      const parentId = item.settings?.parentId;
      if (parentId && parentId !== item.id && validBoardIds.has(parentId)) {
        childCounts.set(parentId, (childCounts.get(parentId) || 0) + 1);
      }
      if (item.settings?.archived) {
        archived.push(item);
        continue;
      }
      active.push(item);
      if (item.settings?.pinned) pinned.push(item);
      const gid = item.settings?.groupId;
      if (gid && byGroup.has(gid)) byGroup.get(gid).push(item);
      else ungrouped.push(item);
    }

    const recent = orderedRecentBoards(active, ids, ws?.activeId);
    const byGroupCounts = new Map();
    for (const [gid, list] of byGroup) byGroupCounts.set(gid, list.length);
    const counts = {
      all: active.length,
      recent: recent.length,
      pinned: pinned.length,
      ungrouped: ungrouped.length,
      archived: archived.length,
      byGroup: byGroupCounts,
    };
    return { active, archived, pinned, byGroup, ungrouped, recent, childCounts, counts, groupById };
  }

  function filterBoards(ws = workspace, scope = 'all', query = '', ids = recentIds, summary = null) {
    const s = summary || summarizeWorkspace(ws, ids);
    const q = typeof query === 'string' ? query.trim().toLocaleLowerCase() : '';
    let pool;
    if (scope === 'archived') pool = s.archived;
    else if (scope === 'recent') pool = s.recent;
    else if (scope === 'pinned') pool = s.pinned;
    else if (scope === 'ungrouped') pool = s.ungrouped;
    else if (s.byGroup.has(scope)) pool = s.byGroup.get(scope);
    else pool = s.active;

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

  function boardActions(target, activeCount, totalBoards) {
    const isArchived = target.settings?.archived === true;
    return [
      { cmd: 'rename', label: '重命名画布', shortLabel: '重命名', icon: 'edit', disabled: false, danger: false },
      { cmd: 'duplicate', label: '创建副本', shortLabel: '创建副本', icon: 'copy', disabled: false, danger: false },
      { cmd: 'archive', label: isArchived ? '取消归档' : '归档画布', shortLabel: isArchived ? '取消归档' : '归档画布', icon: 'archive', disabled: !isArchived && activeCount <= 1, danger: false },
      { cmd: 'delete', label: '删除画布', shortLabel: '删除画布', icon: 'trash', disabled: totalBoards <= 1, danger: true },
    ];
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

  function makeGroupDot(group, sizeClass = '') {
    return h('span', {
      className: sizeClass ? `group-dot ${sizeClass}` : 'group-dot',
      style: { background: group ? group.color : 'var(--line)' },
      'aria-hidden': 'true',
    });
  }

  function makePinButton(item, extraClass = '', dataset = { libCmd: 'pin', libId: item.id }) {
    const pinned = item.settings?.pinned === true;
    const label = pinned ? '取消置顶' : '置顶画布';
    return h('button', {
      type: 'button',
      className: `pin-btn ${extraClass}`.trim(),
      dataset,
      'aria-pressed': String(pinned),
      'aria-label': label,
      title: label,
    }, svgIcon(pinned ? 'star-fill' : 'star'));
  }

  function commitMutation() {
    invalidateCrossBoardUndo();
    render();
    save();
  }

  function togglePin(boardId) {
    const target = workspace.boards.find(item => item.id === boardId);
    if (!target) return false;
    if (!target.settings) target.settings = CanvasData.newSettings();
    const wasArchived = target.settings.archived === true;
    if (wasArchived) {
      target.settings.archived = false;
      target.settings.pinned = true;
      target.settings.lastOpenedAt = Date.now();
      commitMutation();
      toast(`已恢复并置顶「${target.name}」`);
      return true;
    }
    target.settings.pinned = !target.settings.pinned;
    commitMutation();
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
    if (!wasArchived && (target.settings.groupId || null) === nextGroupId) return true;
    target.settings.groupId = nextGroupId;
    if (wasArchived) {
      target.settings.archived = false;
      target.settings.lastOpenedAt = Date.now();
    }
    commitMutation();
    if (wasArchived) toast(valid ? `已恢复并移入「${valid.name}」` : '已恢复并移至未分组');
    else toast(valid ? `已移入「${valid.name}」` : '已移至未分组');
    return true;
  }

  function toggleArchive(boardId, { switchWhenActive = false } = {}) {
    const target = workspace.boards.find(item => item.id === boardId);
    if (!target) return false;
    if (!target.settings) target.settings = CanvasData.newSettings();
    if (target.settings.archived) {
      target.settings.archived = false;
      target.settings.lastOpenedAt = Date.now();
      commitMutation();
      toast(`已恢复「${target.name}」`);
      return true;
    }
    const activeBoards = workspace.boards.filter(item => !item.settings?.archived);
    if (activeBoards.length <= 1) {
      toast('至少保留一张未归档画布', 'error');
      return false;
    }
    target.settings.archived = true;
    invalidateCrossBoardUndo();
    if (target.id === workspace.activeId) {
      const fallback = activeBoards.find(item => item.id !== target.id);
      if (fallback) {
        const libraryOpen = typeof CanvasLibrary !== 'undefined' && CanvasLibrary.isOpen();
        if (switchWhenActive && !libraryOpen) switchBoard(fallback.id);
        else activateBoardInPlace(fallback.id);
      }
    } else {
      render();
      save();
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
    commitMutation();
    toast(`已创建副本「${copy.name}」`);
    return copy;
  }

  function createGroup(name, color) {
    const cleanName = CanvasData.asText(String(name ?? ''), 40);
    if (!cleanName) {
      toast('请输入分组名称', 'error');
      return null;
    }
    if (!Array.isArray(workspace.groups)) workspace.groups = [];
    const safeColor = CanvasData.isColor(color) ? color : CanvasData.GROUP_COLORS[0];
    const group = { id: CanvasData.uid(), name: cleanName, color: safeColor };
    workspace.groups.push(group);
    commitMutation();
    toast(`已新建分组「${cleanName}」`);
    return group;
  }

  function updateGroup(groupId, { name, color }) {
    const group = (workspace.groups || []).find(item => item.id === groupId);
    if (!group) return false;
    const cleanName = CanvasData.asText(String(name ?? ''), 40);
    if (!cleanName) {
      toast('请输入分组名称', 'error');
      return false;
    }
    group.name = cleanName;
    if (CanvasData.isColor(color)) group.color = color;
    commitMutation();
    return true;
  }

  function deleteGroup(groupId) {
    const existing = (workspace.groups || []).find(item => item.id === groupId);
    if (!existing) return false;
    workspace.groups = workspace.groups.filter(item => item.id !== groupId);
    for (const item of workspace.boards) {
      if (item.settings?.groupId === groupId) item.settings.groupId = null;
    }
    if (typeof CanvasBoardMenu !== 'undefined') CanvasBoardMenu.forgetGroup?.(groupId);
    if (typeof CanvasLibrary !== 'undefined') CanvasLibrary.forgetGroup?.(groupId);
    commitMutation();
    toast('已删除分组，组内画布已移至未分组');
    return true;
  }

  function importDefaultGroups() {
    if (!Array.isArray(workspace.groups)) workspace.groups = [];
    if (workspace.groups.length > 0) return false;
    workspace.groups = CanvasData.defaultGroups();
    commitMutation();
    toast('已导入推荐分组');
    return true;
  }

  return {
    getRecentIds: () => recentIds,
    syncRecentWithWorkspace,
    recordRecent,
    forgetBoard,
    summarizeWorkspace,
    filterBoards,
    hierarchyOrder,
    boardActions,
    formatRelativeTime,
    makeGroupDot,
    makePinButton,
    togglePin,
    assignGroup,
    toggleArchive,
    duplicateBoard,
    createGroup,
    updateGroup,
    deleteGroup,
    importDefaultGroups,
  };
})();
