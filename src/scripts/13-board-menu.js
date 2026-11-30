const CanvasBoardMenu = (() => {
  const POPOVER_SCOPES = new Set(['all', 'ungrouped']);
  const state = {
    scope: 'all',
    query: '',
    collapsedGroups: new Set(),
    activeIndex: -1,
  };

  let rows = [];
  let mounted = false;

  function normalizeScope(ws = workspace) {
    if (POPOVER_SCOPES.has(state.scope)) return state.scope;
    if ((ws?.groups || []).some(item => item.id === state.scope)) return state.scope;
    return 'all';
  }

  function currentGroupId() {
    return (workspace.groups || []).some(item => item.id === state.scope) ? state.scope : null;
  }

  function handoffState() {
    return { scope: normalizeScope(), query: state.query };
  }

  function forgetGroup(groupId) {
    state.collapsedGroups.delete(groupId);
    if (state.scope === groupId) state.scope = 'all';
  }

  function makeRowElement(item, depth, group, activeId) {
    const isActive = item.id === activeId;
    const main = h('button', {
      type: 'button',
      className: 'board-row-main' + (depth ? ' is-child' : ''),
      dataset: { board: item.id },
      role: 'option',
      'aria-selected': String(isActive),
      'aria-current': String(isActive),
      style: depth ? { '--board-depth': String(Math.min(depth, 4)) } : null,
    },
      depth ? h('span', { className: 'menu-branch-glyph', 'aria-hidden': 'true', textContent: '↳' }) : null,
      group ? CanvasOrg.makeGroupDot(group) : svgIcon('board'),
      h('span', { className: 'board-row-name', textContent: item.name }),
      h('span', { className: 'menu-count', textContent: String(item.nodes.length) }),
      isActive ? svgIcon('check', 'end-icon') : null,
    );

    return h('div', {
      className: 'board-row',
      dataset: { boardRow: item.id, active: String(isActive) },
    }, main, CanvasOrg.makePinButton(item, 'board-row-pin', { menuPin: item.id }));
  }

  function makeSectionHeader(sectionKey, label, count, { color = null, star = false } = {}) {
    const collapsed = state.collapsedGroups.has(sectionKey);
    return h('button', {
      type: 'button',
      className: 'board-section-head',
      dataset: { menuSection: sectionKey },
      'aria-expanded': String(!collapsed),
    },
      star ? svgIcon('star-fill', 'board-section-star') : (color ? CanvasOrg.makeGroupDot({ color }) : null),
      h('span', { className: 'board-section-name', textContent: label }),
      h('span', { className: 'board-section-count', textContent: String(count) }),
      svgIcon('chevron', 'board-section-chevron'),
    );
  }

  function renderPills(counts) {
    const pillsEl = $('#board-menu-pills');
    if (!pillsEl) return;
    const groups = workspace.groups || [];
    if (!groups.length) {
      pillsEl.hidden = true;
      pillsEl.replaceChildren();
      return;
    }
    pillsEl.hidden = false;
    const addPill = (scope, label, color = null) => h('button', {
      type: 'button',
      className: 'pill-btn board-pill',
      dataset: { menuScope: scope },
      role: 'tab',
      'aria-selected': String(state.scope === scope),
    }, color ? CanvasOrg.makeGroupDot({ color }, 'is-sm') : null, label);

    const pills = [addPill('all', `全部 ${counts.all}`)];
    for (const group of groups) pills.push(addPill(group.id, group.name, group.color));
    if (counts.ungrouped > 0) pills.push(addPill('ungrouped', `未分组 ${counts.ungrouped}`));
    pillsEl.replaceChildren(...pills);
  }

  function updateHighlight(scroll = false) {
    rows.forEach((entry, index) => {
      const active = index === state.activeIndex;
      entry.el.classList.toggle('is-kbd-active', active);
      if (active && scroll) entry.el.scrollIntoView({ block: 'nearest' });
    });
  }

  function renderMenu() {
    const listEl = $('#board-list');
    if (!listEl) return;
    const groups = workspace.groups || [];
    const recentIds = CanvasOrg.getRecentIds();
    const summary = CanvasOrg.summarizeWorkspace(workspace, recentIds);
    state.scope = normalizeScope();
    renderPills(summary.counts);

    const archivedHint = $('#board-menu-archived-hint');
    if (archivedHint) {
      archivedHint.hidden = summary.counts.archived === 0;
      if (summary.counts.archived > 0) archivedHint.textContent = `(${summary.counts.archived}归档)`;
    }

    rows = [];
    const nodes = [];
    const q = state.query.trim();
    const ql = q.toLocaleLowerCase();

    const emitBoards = sectionBoards => {
      for (const { item, depth } of CanvasOrg.hierarchyOrder(sectionBoards)) {
        const row = makeRowElement(item, depth, summary.groupById.get(item.settings?.groupId), workspace.activeId);
        rows.push({ id: item.id, el: row });
        nodes.push(row);
      }
    };

    const activeBoard = workspace.boards.find(item => item.id === workspace.activeId) || null;
    if (activeBoard?.settings?.archived) {
      const matchesScope = state.scope === 'all'
        || (state.scope === 'ungrouped'
          ? !summary.groupById.has(activeBoard.settings?.groupId)
          : activeBoard.settings?.groupId === state.scope);
      const matchesQuery = !ql || (activeBoard.name || '').toLocaleLowerCase().includes(ql);
      if (matchesScope && matchesQuery) {
        nodes.push(makeSectionHeader('__active_archived__', '当前（已归档）', 1));
        if (!state.collapsedGroups.has('__active_archived__')) emitBoards([activeBoard]);
      }
    }

    if (q || state.scope !== 'all') {
      const matching = CanvasOrg.filterBoards(workspace, state.scope, q, recentIds, summary);
      if (!matching.length && !nodes.length) {
        listEl.replaceChildren(h('p', {
          className: 'board-menu-empty',
          textContent: q ? '没有匹配的画布' : '当前分组还没有画布',
        }));
        state.activeIndex = -1;
        return;
      }
      if (matching.length) emitBoards(matching);
    } else {
      const pinnedBoards = summary.pinned;
      const emittedIds = new Set(pinnedBoards.map(item => item.id));
      if (pinnedBoards.length) {
        nodes.push(makeSectionHeader('__pinned__', '已置顶', pinnedBoards.length, { star: true }));
        if (!state.collapsedGroups.has('__pinned__')) emitBoards(pinnedBoards);
      }
      if (!groups.length) {
        const remaining = summary.active.filter(item => !emittedIds.has(item.id));
        if (remaining.length) emitBoards(remaining);
      } else {
        for (const group of groups) {
          const members = (summary.byGroup.get(group.id) || []).filter(item => !emittedIds.has(item.id));
          if (!members.length) continue;
          nodes.push(makeSectionHeader(group.id, group.name, members.length, { color: group.color }));
          if (!state.collapsedGroups.has(group.id)) emitBoards(members);
        }
        const ungrouped = summary.ungrouped.filter(item => !emittedIds.has(item.id));
        if (ungrouped.length) {
          nodes.push(makeSectionHeader('__ungrouped__', '未分组', ungrouped.length));
          if (!state.collapsedGroups.has('__ungrouped__')) emitBoards(ungrouped);
        }
      }
    }

    if (state.activeIndex < 0 || state.activeIndex >= rows.length) {
      const currentIdx = rows.findIndex(entry => entry.id === workspace.activeId);
      state.activeIndex = currentIdx >= 0 ? currentIdx : (rows.length ? 0 : -1);
    }
    listEl.replaceChildren(...nodes);
    updateHighlight(false);
  }

  function open() {
    CanvasOrg.syncRecentWithWorkspace();
    state.scope = normalizeScope();
    state.query = '';
    state.activeIndex = -1;
    const filterInput = $('#board-menu-filter');
    if (filterInput) filterInput.value = '';
    renderMenu();
    filterInput?.focus();
  }

  function close() {
    rows = [];
  }

  function refresh() {
    if (openPopover !== 'boards') return;
    renderMenu();
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    CanvasOrg.syncRecentWithWorkspace();

    const menu = $('#board-menu');
    const filterInput = $('#board-menu-filter');
    if (filterInput) {
      filterInput.addEventListener('input', () => {
        state.query = filterInput.value;
        state.activeIndex = 0;
        renderMenu();
      });
      filterInput.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229 || !rows.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          state.activeIndex = (state.activeIndex + delta + rows.length) % rows.length;
          updateHighlight(true);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const target = rows[state.activeIndex] || rows[0];
          if (target) switchBoard(target.id);
        }
      });
    }

    if (!menu) return;
    menu.addEventListener('click', event => {
      const targetEl = event.target instanceof Element ? event.target : null;
      if (!targetEl) return;
      const pill = targetEl.closest('[data-menu-scope]');
      if (pill) {
        event.stopPropagation();
        state.scope = pill.dataset.menuScope;
        state.activeIndex = -1;
        renderMenu();
        filterInput?.focus({ preventScroll: true });
        return;
      }
      const section = targetEl.closest('[data-menu-section]');
      if (section) {
        event.stopPropagation();
        const key = section.dataset.menuSection;
        if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
        else state.collapsedGroups.add(key);
        state.activeIndex = -1;
        renderMenu();
        filterInput?.focus({ preventScroll: true });
        return;
      }
      const pinBtn = targetEl.closest('[data-menu-pin]');
      if (pinBtn) {
        event.stopPropagation();
        CanvasOrg.togglePin(pinBtn.dataset.menuPin);
        filterInput?.focus({ preventScroll: true });
      }
    });
  }

  return { mount, open, close, refresh, currentGroupId, handoffState, forgetGroup };
})();
