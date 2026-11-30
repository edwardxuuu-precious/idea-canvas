const CanvasLibrary = (() => {
  const SYSTEM_TITLES = { all: '全部画布', recent: '最近打开', pinned: '星标置顶', ungrouped: '未分组', archived: '已归档' };
  const INERT_TARGETS = ['header.bar', 'main.stage', '#layout-panel', '#inspector-panel', '#views-panel'];

  const state = {
    open: false,
    scope: 'all',
    query: '',
    view: 'grid',
    groupEditor: null,
    openCardMenuId: null,
    draggingBoardId: null,
    lastPointerTarget: null,
  };

  const thumbCache = new Map();
  let thumbCanvas = null;
  let mounted = false;

  const isOpen = () => state.open;
  const elOf = event => (event.target instanceof Element ? event.target : null);
  const currentGroupId = () => ((workspace.groups || []).some(item => item.id === state.scope) ? state.scope : null);
  const normalizeScope = (ws = workspace) =>
    (Object.hasOwn(SYSTEM_TITLES, state.scope) || (ws?.groups || []).some(item => item.id === state.scope)) ? state.scope : 'all';

  function resetTransientState() {
    state.groupEditor = null;
    state.openCardMenuId = null;
    state.draggingBoardId = null;
    state.lastPointerTarget = null;
  }

  function forgetBoard(boardId) {
    if (!boardId) return;
    thumbCache.delete(boardId);
    if (state.openCardMenuId === boardId) state.openCardMenuId = null;
  }

  function forgetGroup(groupId) {
    if (state.scope === groupId) state.scope = 'all';
    if (state.groupEditor?.mode === 'edit' && state.groupEditor.id === groupId) state.groupEditor = null;
  }

  function setBackgroundInert(flag) {
    if (!flag && $('#sync-gate') && !$('#sync-gate').hidden) return;
    for (const sel of INERT_TARGETS) {
      const target = $(sel);
      if (target) target.inert = flag;
    }
  }

  function restoreFocus() {
    if (!state.open) return;
    const searchEl = $('#lib-search');
    if (searchEl && !searchEl.disabled) searchEl.focus({ preventScroll: true });
    else $('#board-library')?.focus({ preventScroll: true });
  }

  function boardThumbSignature(target) {
    let hash = 2166136261;
    const mix = text => {
      for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    };
    const app = target.settings?.appearance || {};
    mix(`${target.nodes.length}|${target.edges.length}|${app.background || ''}|${app.accent || ''}|${app.card?.fill || ''}|${app.branch?.color || ''}`);
    for (const n of target.nodes) {
      mix(`;${n.id}:${Math.round(n.x)},${Math.round(n.y)},${Math.round(n.w)},${Math.round(n.h)},${n.tone},${n.style?.fill || ''},${n.branchStyle?.color || ''}`);
    }
    for (const e of target.edges) mix(`|${e.from}>${e.to}:${e.kind}`);
    for (const f of target.settings?.frames || []) {
      mix(`#${f.id}:${f.color || ''}:${(f.members || []).length}:${f.box ? `${Math.round(f.box.x)},${Math.round(f.box.y)},${Math.round(f.box.w)},${Math.round(f.box.h)}` : ''}`);
    }
    return `${(hash >>> 0).toString(36)}:${target.nodes.length}:${target.edges.length}`;
  }

  function createThumbnailElement(target) {
    const sig = boardThumbSignature(target);
    const cached = thumbCache.get(target.id);
    if (cached?.sig === sig && cached.dataUrl) {
      return h('img', { className: 'lib-thumb-img', src: cached.dataUrl, alt: '', draggable: false });
    }
    const canvas = thumbCanvas || (thumbCanvas = document.createElement('canvas'));
    if (typeof paintBoardPreview === 'function') paintBoardPreview(canvas, target, { width: 220, height: 138 });
    try {
      const dataUrl = canvas.toDataURL?.('image/png');
      if (dataUrl) {
        thumbCache.set(target.id, { sig, dataUrl });
        return h('img', { className: 'lib-thumb-img', src: dataUrl, alt: '', draggable: false });
      }
    } catch {}
    const direct = h('canvas', { className: 'lib-thumb-img' });
    if (typeof paintBoardPreview === 'function') paintBoardPreview(direct, target, { width: 220, height: 138 });
    return direct;
  }

  function pruneThumbCache() {
    const ids = new Set((workspace.boards || []).map(item => item.id));
    for (const key of thumbCache.keys()) if (!ids.has(key)) thumbCache.delete(key);
  }

  function closeCardMenuDom() {
    state.openCardMenuId = null;
    $('#board-library .lib-card-popover')?.remove();
    document.querySelector('#board-library [data-lib-card-menu][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  }

  function positionCardMenuPopover() {
    const pop = $('#board-library .lib-card-popover');
    const contentEl = $('#lib-content');
    const anchor = state.openCardMenuId ? document.querySelector(`[data-lib-card-menu="${CSS.escape(state.openCardMenuId)}"]`) : null;
    if (!pop || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const box = contentEl?.getBoundingClientRect();
    if (box?.height > 0 && (rect.bottom < box.top || rect.top > box.bottom)) {
      closeCardMenuDom();
      return;
    }
    const popW = pop.offsetWidth || 220;
    const popH = pop.offsetHeight || 236;
    const pad = 12;
    const left = clamp(rect.right - popW, pad, Math.max(pad, window.innerWidth - popW - pad));
    const below = rect.bottom + 6;
    const above = rect.top - popH - 6;
    const top = below + popH <= window.innerHeight - pad ? below : (above >= pad ? above : clamp(below, pad, Math.max(pad, window.innerHeight - popH - pad)));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function renderGroupEditor() {
    const editorEl = $('#lib-group-editor');
    if (!editorEl) return;
    const draft = state.groupEditor;
    if (!draft) { editorEl.hidden = true; editorEl.replaceChildren(); return; }
    editorEl.hidden = false;
    editorEl.replaceChildren(
      h('input', { type: 'text', id: 'lib-group-name-input', maxLength: 40, placeholder: '输入分组名称…', value: draft.name }),
      h('div', { className: 'lib-group-swatches' }, CanvasData.GROUP_COLORS.map(color => h('button', {
        type: 'button', className: 'lib-swatch', style: { background: color },
        dataset: { libCmd: 'swatch', libId: color }, 'aria-label': `选择颜色 ${color}`,
        'aria-pressed': String(draft.color.toLowerCase() === color.toLowerCase()),
      }))),
      h('div', { className: 'lib-group-editor-actions' },
        draft.mode === 'edit' ? h('button', { type: 'button', className: 'btn btn-quiet btn-danger lib-group-delete', dataset: { libCmd: 'group-delete' } }, '删除') : null,
        h('button', { type: 'button', className: 'btn btn-outline', dataset: { libCmd: 'group-cancel' } }, '取消'),
        h('button', { type: 'button', className: 'btn btn-primary', dataset: { libCmd: 'group-save' } }, draft.mode === 'edit' ? '保存' : '创建'),
      ),
    );
  }

  function makeCardMenuPopover(target, groups, activeCount, totalBoards) {
    const currentGid = target.settings?.groupId || null;
    const pills = [
      ...groups.map(group => h('button', {
        type: 'button', className: 'pill-btn lib-popover-pill',
        dataset: { libCmd: 'move', libId: target.id, libGroup: group.id },
        'aria-pressed': String(currentGid === group.id),
      }, CanvasOrg.makeGroupDot(group, 'is-sm'), group.name)),
      h('button', {
        type: 'button', className: 'pill-btn lib-popover-pill',
        dataset: { libCmd: 'move', libId: target.id, libGroup: '' },
        'aria-pressed': String(!currentGid),
      }, '未分组'),
    ];
    const items = CanvasOrg.boardActions(target, activeCount, totalBoards).map(act => h('button', {
      type: 'button', className: 'menu-item' + (act.danger ? ' btn-danger' : ''),
      disabled: act.disabled, dataset: { libCmd: act.cmd, libId: target.id },
    }, svgIcon(act.icon), h('span', null, act.label)));

    return h('div', { className: 'lib-card-popover', role: 'dialog', 'aria-label': `整理「${target.name}」` },
      h('div', { className: 'lib-popover-label' }, '移动到分组'),
      h('div', { className: 'lib-popover-pills' }, pills),
      h('div', { className: 'menu-divider' }),
      items,
    );
  }

  function boardMeta(item, summary) {
    return {
      isActive: item.id === workspace.activeId,
      isArchived: item.settings?.archived === true,
      group: item.settings?.groupId ? summary.groupById.get(item.settings.groupId) : null,
      childCount: summary.childCounts.get(item.id) || 0,
      rel: CanvasOrg.formatRelativeTime(item.settings?.lastOpenedAt),
      draggingClass: state.draggingBoardId === item.id ? ' is-dragging' : '',
    };
  }

  function renderGridCards(container, boards, summary, groups) {
    const activeCount = summary.counts.all;
    const cards = boards.map(item => {
      const { isActive, isArchived, group, childCount, rel, draggingClass } = boardMeta(item, summary);
      const leftBadges = [
        isActive ? h('span', { className: 'lib-badge is-active' }, '当前') : null,
        isArchived ? h('span', { className: 'lib-badge is-archived' }, '已归档') : null,
      ].filter(Boolean);
      const menuOpen = state.openCardMenuId === item.id;

      return h('article', { className: 'lib-card' + draggingClass, draggable: true, dataset: { libBoard: item.id, active: String(isActive) } },
        h('button', { type: 'button', className: 'lib-card-thumb-btn', dataset: { libCmd: 'open', libId: item.id }, 'aria-label': `打开画布「${item.name}」` },
          createThumbnailElement(item),
          h('div', { className: 'lib-card-badges' },
            leftBadges.length ? h('span', { className: 'lib-badge-group' }, leftBadges) : h('span'),
            childCount > 0 ? h('span', { className: 'lib-badge' }, `含 ${childCount} 子画布`) : null,
          ),
        ),
        h('div', { className: 'lib-card-body' },
          h('div', { className: 'lib-card-title-row' },
            h('button', { type: 'button', className: 'lib-card-title-btn', dataset: { libCmd: 'open', libId: item.id }, title: item.name }, item.name),
            CanvasOrg.makePinButton(item, 'lib-pin-btn'),
          ),
          h('div', { className: 'lib-card-footer' },
            h('div', { className: 'lib-card-meta' },
              h('span', { className: 'lib-group-pill' }, group ? CanvasOrg.makeGroupDot(group, 'is-sm') : null, h('span', null, group ? group.name : '未分组')),
              h('span', null, `${item.nodes.length} 张卡`),
              rel ? h('span', null, rel) : null,
            ),
            h('div', { className: 'lib-card-menu-wrap' },
              h('button', {
                type: 'button', className: 'icon-btn lib-more-btn',
                dataset: { libCardMenu: item.id, libCmd: 'card-menu', libId: item.id },
                'aria-expanded': String(menuOpen), 'aria-label': `整理「${item.name}」`, title: '整理、移动或更多操作',
              }, svgIcon('more')),
              menuOpen ? makeCardMenuPopover(item, groups, activeCount, workspace.boards.length) : null,
            ),
          ),
        ),
      );
    });
    container.replaceChildren(h('div', { className: 'lib-grid' }, cards));
  }

  function renderListRows(container, boards, summary, groups) {
    const activeCount = summary.counts.all;
    const listRows = boards.map(item => {
      const { isActive, isArchived, group, childCount, rel, draggingClass } = boardMeta(item, summary);
      const select = h('select', { className: 'lib-list-group-select', dataset: { libGroupSelect: item.id }, 'aria-label': `为「${item.name}」选择分组` },
        h('option', { value: '' }, '未分组'),
        groups.map(g => h('option', { value: g.id }, g.name)),
      );
      select.value = group ? group.id : '';

      return h('div', { className: 'lib-list-row' + draggingClass, draggable: true, dataset: { libBoard: item.id, active: String(isActive) } },
        h('button', { type: 'button', className: 'lib-list-main', dataset: { libCmd: 'open', libId: item.id } },
          CanvasOrg.makeGroupDot(group, 'is-md'),
          h('span', { className: 'lib-list-title', title: item.name }, item.name),
          isActive ? h('span', { className: 'lib-list-sub' }, '当前') : null,
          isArchived ? h('span', { className: 'lib-list-sub' }, '已归档') : null,
          childCount > 0 ? h('span', { className: 'lib-list-sub' }, `含 ${childCount} 子画布`) : null,
        ),
        select,
        h('span', { className: 'lib-list-meta' }, rel ? `${item.nodes.length} 张卡 · ${rel}` : `${item.nodes.length} 张卡`),
        h('div', { className: 'lib-list-actions' }, [
          CanvasOrg.makePinButton(item, 'icon-btn lib-pin-btn'),
          ...CanvasOrg.boardActions(item, activeCount, workspace.boards.length).map(act => h('button', {
            type: 'button', className: 'icon-btn' + (act.danger ? ' btn-danger' : ''),
            title: act.shortLabel, 'aria-label': act.shortLabel, disabled: act.disabled,
            dataset: { libCmd: act.cmd, libId: item.id },
          }, svgIcon(act.icon))),
        ]),
      );
    });
    container.replaceChildren(h('div', { className: 'lib-list' }, listRows));
  }

  function renderEmptyState(group) {
    if (state.query.trim()) {
      return h('div', { className: 'lib-empty' },
        h('h4', null, '没有找到匹配的画布'),
        h('p', null, '试试更短的关键词，或清空搜索条件查看当前空间下的全部画布。'),
        h('button', { type: 'button', className: 'btn btn-outline', dataset: { libCmd: 'clear-search' } }, '清空搜索'),
      );
    }
    const presets = {
      archived: ['暂无已归档画布', '归档暂不使用的画布后，它们会安静地保存在这里，随时可以恢复。'],
      pinned: ['暂无星标置顶画布', '点击画布上的星标，或将画布拖到这里，即可快速置顶常用画布。'],
    };
    const preset = presets[state.scope];
    if (preset) return h('div', { className: 'lib-empty' }, h('h4', null, preset[0]), h('p', null, preset[1]));
    return h('div', { className: 'lib-empty' },
      h('h4', null, group ? `「${group.name}」还没有画布` : '当前空间暂无画布'),
      h('p', null, group ? '可以新建一张画布，或从其他视图把画布拖到这个分组。' : '点击下方按钮创建一张新画布。'),
      h('button', { type: 'button', className: 'btn btn-primary', dataset: { action: 'board-new-from-library' } }, svgIcon('plus'), h('span', null, '新建画布')),
    );
  }

  function renderLibraryContent(summary = null) {
    const contentEl = $('#lib-content');
    if (!contentEl) return;
    pruneThumbCache();
    const groups = workspace.groups || [];
    const recentIds = CanvasOrg.getRecentIds();
    const s = summary || CanvasOrg.summarizeWorkspace(workspace, recentIds);
    const boards = CanvasOrg.filterBoards(workspace, state.scope, state.query, recentIds, s);
    const group = s.groupById.get(state.scope);

    const viewTitleEl = $('#lib-view-title');
    const titleDot = $('#lib-title-dot');
    const viewCountEl = $('#lib-view-count');
    if (viewTitleEl) viewTitleEl.textContent = group ? group.name : (SYSTEM_TITLES[state.scope] || '全部画布');
    if (titleDot) {
      titleDot.hidden = !group;
      if (group) titleDot.style.background = group.color;
    }
    if (viewCountEl) viewCountEl.textContent = `${boards.length} 张`;
    for (const btn of document.querySelectorAll('[data-lib-cmd="view"]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.libId === state.view));
    }
    if (!boards.length) { contentEl.replaceChildren(renderEmptyState(group)); return; }
    if (state.view === 'list') renderListRows(contentEl, boards, s, groups);
    else {
      renderGridCards(contentEl, boards, s, groups);
      if (state.openCardMenuId) positionCardMenuPopover();
    }
  }

  function renderLibrary() {
    if (!state.open) return;
    CanvasOrg.syncRecentWithWorkspace();
    state.scope = normalizeScope();
    const summary = CanvasOrg.summarizeWorkspace(workspace, CanvasOrg.getRecentIds());
    const { counts } = summary;
    const groups = workspace.groups || [];

    for (const navBtn of document.querySelectorAll('.lib-sidebar [data-lib-cmd="scope"]')) {
      navBtn.setAttribute('aria-current', navBtn.dataset.libId === state.scope ? 'page' : 'false');
    }
    for (const key of ['all', 'recent', 'pinned', 'ungrouped', 'archived']) {
      const badge = document.querySelector(`[data-lib-count="${key}"]`);
      if (badge) badge.textContent = String(counts[key]);
    }
    const ungroupedBtn = $('#lib-ungrouped-btn');
    if (ungroupedBtn) ungroupedBtn.hidden = counts.ungrouped === 0 && !state.draggingBoardId && state.scope !== 'ungrouped';

    const groupListEl = $('#lib-group-list');
    if (groupListEl) {
      groupListEl.replaceChildren(...groups.map(group => h('div', {
        className: 'lib-group-row',
        dataset: { libDrop: `group:${group.id}`, active: String(state.scope === group.id) },
      },
        h('button', { type: 'button', className: 'lib-group-select', dataset: { libCmd: 'scope', libId: group.id } },
          CanvasOrg.makeGroupDot(group, 'is-md'),
          h('span', { className: 'lib-group-name' }, group.name),
          h('span', { className: 'lib-count' }, String(counts.byGroup.get(group.id) || 0)),
        ),
        h('button', {
          type: 'button', className: 'lib-group-edit-btn', dataset: { libCmd: 'edit-group', libId: group.id },
          'aria-label': `编辑分组「${group.name}」`, title: '编辑分组',
        }, svgIcon('edit')),
      )));
    }
    const defaultBtn = $('#lib-default-groups-btn');
    if (defaultBtn) defaultBtn.hidden = groups.length > 0 || !!state.groupEditor;
    renderGroupEditor();

    const searchEl = $('#lib-search');
    if (searchEl && searchEl.value !== state.query) searchEl.value = state.query;
    renderLibraryContent(summary);
  }

  function open({ scope, query } = {}) {
    if (inlineEdit) finishInline({ keepFocus: true });
    if (layoutDraft) cancelLayout();
    closeContextMenu();
    closeSelectionSubPopovers();
    hideGlancePreview();
    if (scope !== undefined) state.scope = scope;
    state.scope = normalizeScope();
    state.query = query !== undefined ? String(query) : '';
    resetTransientState();
    closePopover();
    state.open = true;
    setBackgroundInert(true);
    const overlay = $('#board-library');
    if (overlay) overlay.hidden = false;
    renderLibrary();
    restoreFocus();
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    resetTransientState();
    const overlay = $('#board-library');
    if (overlay) overlay.hidden = true;
    setBackgroundInert(false);
  }

  function handleEscape() {
    if (!state.open) return false;
    if (state.groupEditor) { state.groupEditor = null; renderLibrary(); return true; }
    if (state.openCardMenuId) { state.openCardMenuId = null; renderLibraryContent(); return true; }
    return false;
  }

  function focusGroupEditorInput() {
    const input = $('#lib-group-name-input');
    if (input) { input.focus(); input.select(); }
  }

  function openGroupEditor(group = null) {
    if (group) {
      state.groupEditor = { mode: 'edit', id: group.id, name: group.name, color: group.color };
    } else {
      const used = new Set((workspace.groups || []).map(item => item.color.toLowerCase()));
      const color = CanvasData.GROUP_COLORS.find(c => !used.has(c.toLowerCase())) || CanvasData.GROUP_COLORS[0];
      state.groupEditor = { mode: 'create', name: '', color };
    }
    renderLibrary();
    focusGroupEditorInput();
  }

  function commitGroupEditor() {
    const draft = state.groupEditor;
    if (!draft) return;
    const name = $('#lib-group-name-input')?.value ?? draft.name;
    const ok = draft.mode === 'edit'
      ? CanvasOrg.updateGroup(draft.id, { name, color: draft.color })
      : CanvasOrg.createGroup(name, draft.color);
    if (!ok) return focusGroupEditorInput();
    state.groupEditor = null;
    renderGroupEditor();
    const defaultBtn = $('#lib-default-groups-btn');
    if (defaultBtn) defaultBtn.hidden = (workspace.groups || []).length > 0;
  }

  function clearDragVisuals() {
    state.draggingBoardId = null;
    state.lastPointerTarget = null;
    const overlay = $('#board-library');
    if (!overlay) return;
    for (const el of overlay.querySelectorAll('.is-drop-over')) el.classList.remove('is-drop-over');
    for (const el of overlay.querySelectorAll('.is-dragging')) el.classList.remove('is-dragging');
    const ungroupedBtn = $('#lib-ungrouped-btn');
    if (ungroupedBtn) {
      const { counts } = CanvasOrg.summarizeWorkspace(workspace, CanvasOrg.getRecentIds());
      ungroupedBtn.hidden = counts.ungrouped === 0 && state.scope !== 'ungrouped';
    }
  }

  const commands = {
    close: () => { close(); focusCanvas(); },
    scope: id => { state.scope = id; renderLibrary(); },
    view: id => { state.view = id === 'list' ? 'list' : 'grid'; renderLibraryContent(); },
    open: id => { close(); switchBoard(id); },
    pin: id => CanvasOrg.togglePin(id),
    'card-menu': id => { state.openCardMenuId = state.openCardMenuId === id ? null : id; renderLibraryContent(); },
    move: (id, el) => CanvasOrg.assignGroup(id, el.dataset.libGroup || null),
    rename: id => {
      const target = workspace.boards.find(item => item.id === id);
      if (!target) return;
      renderLibraryContent();
      openText('board-rename', target.name, target.id);
    },
    duplicate: id => CanvasOrg.duplicateBoard(id),
    archive: id => CanvasOrg.toggleArchive(id),
    delete: id => deleteBoard(id),
    'group-new': () => openGroupEditor(),
    'edit-group': id => { const g = (workspace.groups || []).find(item => item.id === id); if (g) openGroupEditor(g); },
    swatch: id => { if (!state.groupEditor) return; state.groupEditor.color = id; renderGroupEditor(); focusGroupEditorInput(); },
    'group-cancel': () => { state.groupEditor = null; renderLibrary(); },
    'group-save': commitGroupEditor,
    'group-delete': () => {
      if (state.groupEditor?.mode !== 'edit') return;
      const id = state.groupEditor.id;
      state.groupEditor = null;
      CanvasOrg.deleteGroup(id);
    },
    'import-default-groups': () => CanvasOrg.importDefaultGroups(),
    'clear-search': () => {
      state.query = '';
      const searchEl = $('#lib-search');
      if (searchEl) searchEl.value = '';
      renderLibrary();
      searchEl?.focus();
    },
  };

  function mountDragDrop(overlay) {
    const resolveDrop = targetEl => targetEl?.closest?.('[data-lib-drop]') || null;
    overlay.addEventListener('dragstart', event => {
      const pointerTarget = state.lastPointerTarget;
      state.lastPointerTarget = null;
      if (pointerTarget?.closest('select, input, .lib-card-popover, .lib-more-btn, .lib-pin-btn')) {
        event.preventDefault();
        return;
      }
      const host = elOf(event)?.closest('[data-lib-board]');
      if (!host) return;
      state.draggingBoardId = host.dataset.libBoard;
      if (state.openCardMenuId) closeCardMenuDom();
      host.classList.add('is-dragging');
      const ungroupedBtn = $('#lib-ungrouped-btn');
      if (ungroupedBtn) ungroupedBtn.hidden = false;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', state.draggingBoardId);
      }
    });
    overlay.addEventListener('dragover', event => {
      const dropZone = state.draggingBoardId ? resolveDrop(elOf(event)) : null;
      if (!dropZone) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const el of overlay.querySelectorAll('.is-drop-over')) if (el !== dropZone) el.classList.remove('is-drop-over');
      dropZone.classList.add('is-drop-over');
    });
    overlay.addEventListener('dragleave', event => {
      const dropZone = resolveDrop(elOf(event));
      const next = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (dropZone && (!next || !dropZone.contains(next))) dropZone.classList.remove('is-drop-over');
    });
    overlay.addEventListener('drop', event => {
      const draggedId = state.draggingBoardId || event.dataTransfer?.getData('text/plain');
      const dropZone = resolveDrop(elOf(event));
      clearDragVisuals();
      if (!draggedId || !dropZone) return;
      event.preventDefault();
      const key = dropZone.dataset.libDrop;
      const target = workspace.boards.find(item => item.id === draggedId);
      if (key.startsWith('group:')) CanvasOrg.assignGroup(draggedId, key.slice(6));
      else if (key === 'ungrouped') CanvasOrg.assignGroup(draggedId, null);
      else if (key === 'pinned') (target && (target.settings?.archived || !target.settings?.pinned)) ? CanvasOrg.togglePin(draggedId) : renderLibrary();
      else if (key === 'archived') (target && !target.settings?.archived) ? CanvasOrg.toggleArchive(draggedId) : renderLibrary();
      else if (key === 'all') target?.settings?.archived ? CanvasOrg.toggleArchive(draggedId) : renderLibrary();
    });
    overlay.addEventListener('dragend', () => { clearDragVisuals(); renderLibrary(); });
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    CanvasOrg.syncRecentWithWorkspace();
    const overlay = $('#board-library');
    if (!overlay) return;

    const searchInputEl = $('#lib-search');
    searchInputEl?.addEventListener('input', () => {
      state.query = searchInputEl.value;
      state.openCardMenuId = null;
      renderLibraryContent();
    });
    $('#lib-content')?.addEventListener('scroll', () => { if (state.openCardMenuId) positionCardMenuPopover(); }, { passive: true });
    window.addEventListener('resize', () => { if (state.open && state.openCardMenuId) positionCardMenuPopover(); });
    overlay.addEventListener('pointerdown', event => { state.lastPointerTarget = elOf(event); });
    overlay.addEventListener('pointercancel', () => { state.lastPointerTarget = null; });
    overlay.addEventListener('change', event => {
      const select = elOf(event)?.closest('[data-lib-group-select]');
      if (select) CanvasOrg.assignGroup(select.dataset.libGroupSelect, select.value || null);
    });
    overlay.addEventListener('input', event => {
      const targetEl = elOf(event);
      if (targetEl?.id === 'lib-group-name-input' && state.groupEditor) state.groupEditor.name = targetEl.value;
    });
    overlay.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (elOf(event)?.id === 'lib-group-name-input' && event.key === 'Enter') {
        event.preventDefault();
        commitGroupEditor();
      }
    });
    overlay.addEventListener('click', event => {
      const targetEl = elOf(event);
      if (!targetEl) return;
      if (state.openCardMenuId && !targetEl.closest('.lib-card-menu-wrap')) closeCardMenuDom();
      if (targetEl === overlay) { commands.close(); return; }
      const cmdEl = targetEl.closest('[data-lib-cmd]');
      if (!cmdEl) return;
      const cmd = cmdEl.dataset.libCmd;
      if (cmd !== 'card-menu' && state.openCardMenuId) closeCardMenuDom();
      commands[cmd]?.(cmdEl.dataset.libId, cmdEl);
    });
    mountDragDrop(overlay);
  }

  return {
    mount,
    open,
    openFromMenu: () => open(CanvasBoardMenu.handoffState()),
    close,
    toggle: () => { if (state.open) { close(); focusCanvas(); } else open(); },
    isOpen,
    handleEscape,
    refreshIfOpen: () => { if (state.open) renderLibrary(); },
    currentGroupId,
    forgetBoard,
    forgetGroup,
    restoreFocus,
  };
})();
