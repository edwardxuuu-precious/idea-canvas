const CanvasInspector = (() => {
  const color = /^#[0-9a-f]{6}$/i;
  const labels = ['board', 'card', 'branch', 'link', 'state'];
  const aliases = { node: 'card', relation: 'link', edge: 'link', status: 'state' };
  const colors = ['#387b69', '#486c9c', '#a0632b', '#78639b', '#a04f63', '#596a63'];
  const cardShape = [
    ['rounded', '圆角矩形'], ['pill', '胶囊'], ['square', '直角矩形'], ['plain', '无外框'],
  ];
  const lineShape = [['curve', '曲线'], ['straight', '直线'], ['elbow', '直角线']];
  const lineDash = [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线']];
  const lineArrows = [['end', '末端箭头'], ['start', '起点箭头'], ['both', '双向箭头'], ['none', '无箭头']];
  const priorities = [['none', '无优先级'], ['star', '星标'], ['low', '低'], ['medium', '中'], ['high', '高']];
  const builtInThemes = [
    {
      id: 'paper-green', name: '晨雾纸白',
      appearance: { background: '#f8f9fb', grid: 'none', gridColor: '#94a3b8', gridSize: 24, accent: '#0f766e',
        card: {}, branch: {}, link: {} },
    },
    {
      id: 'linear-dark', name: '静谧夜色',
      appearance: { background: '#101216', grid: 'none', gridColor: '#334155', gridSize: 24, accent: '#10b981',
        card: {}, branch: { color: '#475569' }, link: { color: '#64748b' } },
    },
    {
      id: 'cool-blue', name: '极简冷灰蓝',
      appearance: { background: '#f1f5f9', grid: 'lines', gridColor: '#94a3b8', gridSize: 26, accent: '#2563eb',
        card: { fill: '#ffffff', border: '#cbd5e1', text: '#0f172a' },
        branch: { color: '#64748b' }, link: { color: '#64748b', dash: 'dashed' } },
    },
    {
      id: 'sandstone', name: '暖调羊皮纸',
      appearance: { background: '#faf6f0', grid: 'dots', gridColor: '#b7a589', gridSize: 24, accent: '#b45309',
        card: { fill: '#fffcf7', border: '#e5d5bc', text: '#451a03' },
        branch: { color: '#a17b5c' }, link: { color: '#9b6864' } },
    },
  ];

  let panel;
  let body;
  let tab = 'board';
  let chosenTheme = '';
  let selection = '';
  let renderedBinding = '';
  let followSelection = true;
  let activePointer = null;
  let inlineDeferredPointer = false;
  let deferredInlineFocus = false;
  let refreshPending = false;
  let pendingTab = null;
  let pendingTabTimer = 0;
  let livePatches = [];
  const draftInputKeys = ['status:new', 'tag:new', 'board:theme:new'];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, handler, options = {}) {
    const node = el('button', options.className || 'btn btn-outline', text);
    node.type = 'button';
    if (options.label) {
      node.setAttribute('aria-label', options.label);
      node.title = options.label;
    }
    if (options.focusKey) node.dataset.focusKey = options.focusKey;
    if (options.disabled) node.disabled = true;
    node.addEventListener('click', handler);
    return node;
  }

  function section(title, folded = false) {
    const block = el(folded ? 'details' : 'section', 'inspector-section');
    if (folded) block.dataset.inspectorSection = title;
    block.append(el(folded ? 'summary' : 'h3', '', title));
    return block;
  }

  function field(title, input, value) {
    const component = el('div', 'inspector-field');
    const heading = el('span', 'inspector-field-title', title);
    if (value) heading.append(el('span', 'inspector-swatch-value', value));
    component.append(heading, input);
    return component;
  }

  function inputField(type, value, label, listener, bounds) {
    const control = el('input');
    control.type = type;
    control.value = value;
    control.setAttribute('aria-label', label);
    if (bounds) {
      control.min = bounds[0];
      control.max = bounds[1];
      control.step = bounds[2] || 1;
    }
    control.addEventListener('change', listener);
    if (type === 'color') control.addEventListener('input', listener);
    return control;
  }

  function selectField(label, value, choices, listener) {
    const control = el('select');
    control.setAttribute('aria-label', label);
    for (const [key, name] of choices) {
      const option = el('option', '', name);
      option.value = key;
      control.append(option);
    }
    control.value = value;
    control.addEventListener('change', listener);
    return control;
  }

  function row(...nodes) {
    const block = el('div', 'inspector-row');
    block.append(...nodes);
    return block;
  }

  function noteSelection() {
    return noteIds().map(id => nodeBy(id)).filter(Boolean);
  }

  function branchSelection() {
    const cards = noteSelection();
    const edge = chosenEdge();
    return cards.length ? cards : edge?.kind === 'branch' ? [nodeBy(edge.to)].filter(Boolean) : [];
  }

  function contextTab() {
    const edge = chosenEdge();
    if (edge) return edge.kind === 'branch' ? 'branch' : 'link';
    return noteSelection().length ? 'card' : 'board';
  }

  function selectionKey() {
    return JSON.stringify([board().id, noteIds(), chosenEdge()?.id]);
  }

  function currentTheme() {
    return [...builtInThemes, ...workspace.themes].find(theme => theme.id === chosenTheme);
  }

  function changeProperty(item, key, value) {
    if (item[key] === value) return;
    applyChange(() => { item[key] = value; });
  }

  const quickSwatches = {
    background: ['#f8f9fb', '#f1f5f9', '#faf6f0', '#101216', '#161b22'],
    accent: ['#0f766e', '#2563eb', '#7c3aed', '#b45309', '#10b981'],
    gridColor: ['#94a3b8', '#b7a589', '#475569', '#334155'],
    cardFill: ['#ffffff', '#f8fafc', '#fffdf7', '#181c24'],
    cardBorder: ['#e2e8f0', '#cbd5e1', '#fde68a', '#2a303c'],
    cardText: ['#0f172a', '#334155', '#1e3a8a', '#f1f5f9'],
    lineColor: ['#64748b', '#94a3b8', '#0f766e', '#475569'],
  };
  const toneDots = {
    topic: '#1f4238', idea: '#0f766e', question: '#7c3aed', action: '#b45309', reference: '#2563eb',
  };

  function colorFieldControl(value, label, swatches, onChange, focusKey = '', mixed = false) {
    const wrap = el('div', 'inspector-swatches');
    const current = (value || '').toLowerCase();
    for (const hex of swatches) {
      const btn = el('button', 'inspector-swatch-btn');
      btn.type = 'button';
      btn.style.background = hex;
      btn.title = hex.toUpperCase();
      btn.dataset.swatch = hex;
      if (focusKey) btn.dataset.focusKey = focusKey + ':swatch:' + hex.toLowerCase();
      btn.setAttribute('aria-label', label + ' ' + hex.toUpperCase());
      btn.setAttribute('aria-pressed', String(!mixed && current === hex.toLowerCase()));
      btn.addEventListener('click', () => onChange(hex));
      wrap.append(btn);
    }
    const picker = inputField('color', value, label + '自定义', event => onChange(event.target.value));
    picker.className = 'inspector-swatch-custom';
    if (focusKey) picker.dataset.focusKey = focusKey;
    wrap.append(picker);
    return wrap;
  }

  function syncColorField(wrap, nextValue, mixed = false) {
    const current = (nextValue || '').toLowerCase();
    for (const child of wrap.children) {
      if (child.tagName === 'BUTTON') {
        const hex = (child.dataset.swatch || '').toLowerCase();
        child.setAttribute('aria-pressed', String(!mixed && current === hex));
      } else if (child.tagName === 'INPUT' && child.type === 'color') {
        if (document.activeElement !== child && color.test(nextValue || '')) child.value = nextValue;
      }
    }
  }

  function boardColor(appearance, key, label, fallback, focusPrefix = 'board') {
    const value = color.test(appearance[key]) ? appearance[key] : fallback;
    const swatches = quickSwatches[key] || quickSwatches.accent;
    const focusKey = focusPrefix ? focusPrefix + ':' + key : key;
    const colorControl = colorFieldControl(value, label, swatches, next => changeProperty(appearance, key, next), focusKey);
    const comp = field(label, colorControl, value.toUpperCase());
    comp.classList.add('inspector-field-full');
    const badge = comp.children[0].children[0];
    livePatches.push(() => {
      const liveApp = board().settings.appearance;
      const next = color.test(liveApp[key]) ? liveApp[key] : fallback;
      if (badge) badge.textContent = next.toUpperCase();
      syncColorField(colorControl, next);
    });
    return comp;
  }

  function number(value, initial, bounds) {
    const parsed = Number(value);
    if (value === '' || !Number.isFinite(parsed)) return initial;
    return Math.max(bounds[0], Math.min(bounds[1], parsed));
  }

  function appearanceFields(appearance, focusPrefix = 'board') {
    const grid = selectField('网格样式', appearance.grid, [['dots', '点阵'], ['lines', '方格'], ['none', '纯色']], event => {
      changeProperty(appearance, 'grid', event.target.value);
    });
    grid.dataset.focusKey = focusPrefix + ':grid';
    const size = inputField('number', appearance.gridSize, '网格间距', event => {
      const range = [10, 64];
      const next = number(event.target.value, appearance.gridSize, range);
      event.target.value = String(next);
      changeProperty(appearance, 'gridSize', next);
    }, [10, 64]);
    size.dataset.focusKey = focusPrefix + ':gridSize';
    livePatches.push(() => {
      const liveApp = board().settings.appearance;
      if (document.activeElement !== grid) grid.value = liveApp.grid;
      if (document.activeElement !== size) size.value = String(liveApp.gridSize);
    });
    const fields = el('div', 'inspector-fields');
    fields.append(boardColor(appearance, 'background', '画布背景', '#f5f6f8', focusPrefix),
      boardColor(appearance, 'accent', '强调色', '#0f766e', focusPrefix),
      boardColor(appearance, 'gridColor', '网格颜色', '#94a3b8', focusPrefix),
      field('网格样式', grid), field('网格间距', size));
    return fields;
  }

  function sameName(existing, name) {
    return existing.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  }

  function nameField(label, placeholder, length = 32) {
    const control = el('input');
    control.type = 'text';
    control.placeholder = placeholder;
    control.maxLength = length;
    control.setAttribute('aria-label', label);
    return control;
  }

  function commitOnEnter(input, handler) {
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      handler();
    });
  }

  function sameAppearance(a, b) {
    const normalize = app => JSON.stringify({
      background: (app?.background || '').toLowerCase(),
      grid: app?.grid || 'dots',
      gridColor: (app?.gridColor || '').toLowerCase(),
      gridSize: app?.gridSize || 24,
      accent: (app?.accent || '').toLowerCase(),
      card: app?.card || {},
      branch: app?.branch || {},
      link: app?.link || {},
    });
    return normalize(a) === normalize(b);
  }

  function themeCard(theme, isCustom, currentAppearance) {
    const wrap = el('div', 'inspector-theme-wrap');
    wrap.style.position = 'relative';
    const cardBtn = el('button', 'inspector-theme-card');
    cardBtn.type = 'button';
    cardBtn.dataset.focusKey = 'board:theme:' + theme.id;
    cardBtn.setAttribute('aria-pressed', String(sameAppearance(theme.appearance, currentAppearance)));
    cardBtn.addEventListener('click', () => {
      chosenTheme = theme.id;
      applyChange(() => { board().settings.appearance = structuredClone(theme.appearance); });
    });
    livePatches.push(() => {
      cardBtn.setAttribute('aria-pressed', String(sameAppearance(theme.appearance, board().settings.appearance)));
    });

    const app = theme.appearance;
    const dark = isDarkHex(app.background);
    const preview = el('div', 'inspector-theme-preview' + (app.grid === 'lines' ? ' is-lines' : app.grid === 'dots' ? ' is-dots' : ''));
    preview.style.backgroundColor = app.background;
    if (app.grid === 'dots') {
      preview.style.backgroundImage = `radial-gradient(circle at 1px 1px, ${app.gridColor}66 1px, transparent 1.1px)`;
    } else if (app.grid === 'lines') {
      preview.style.backgroundImage = `linear-gradient(to right, ${app.gridColor}44 1px, transparent 1px), linear-gradient(to bottom, ${app.gridColor}44 1px, transparent 1px)`;
    }
    const topicBox = el('span', 'inspector-theme-topic');
    topicBox.style.background = mixHex(app.accent || '#0f766e', '#081116', 0.6);
    const nodeFill = app.card?.fill || (dark ? '#181c24' : '#ffffff');
    const nodeBorder = app.card?.border || (dark ? '#2a303c' : '#e2e8f0');
    const nodeA = el('span', 'inspector-theme-node');
    nodeA.style.background = nodeFill;
    nodeA.style.borderColor = nodeBorder;
    const nodeB = el('span', 'inspector-theme-node is-second');
    nodeB.style.background = nodeFill;
    nodeB.style.borderColor = app.accent || nodeBorder;
    preview.append(topicBox, nodeA, nodeB);

    cardBtn.append(preview, el('span', 'inspector-theme-name', theme.name));
    wrap.append(cardBtn);
    if (isCustom) {
      const del = button('×', event => {
        event.stopPropagation();
        applyChange(() => {
          workspace.themes = workspace.themes.filter(item => item.id !== theme.id);
          if (chosenTheme === theme.id) chosenTheme = '';
        }, { themes: true });
      }, { className: 'inspector-theme-del', label: '删除主题「' + theme.name + '」', focusKey: 'board:theme:' + theme.id + ':del' });
      wrap.append(del);
    }
    return wrap;
  }

  function showThemes(settings) {
    const block = section('主题');
    const grid = el('div', 'inspector-theme-grid');
    for (const theme of builtInThemes) grid.append(themeCard(theme, false, settings.appearance));
    for (const theme of workspace.themes) grid.append(themeCard(theme, true, settings.appearance));

    const input = nameField('新主题名称', '如「我的复盘主题」');
    input.dataset.focusKey = 'board:theme:new';
    const save = () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      if (sameName(workspace.themes, name) || sameName(builtInThemes, name)) {
        toast('已有同名主题', 'error');
        return;
      }
      input.value = '';
      input.blur();
      applyChange(() => {
        chosenTheme = CanvasData.uid();
        workspace.themes.push({ id: chosenTheme, name, appearance: structuredClone(board().settings.appearance) });
      }, { themes: true });
      toast('已保存主题「' + name + '」');
    };
    commitOnEnter(input, save);
    block.append(grid, row(input, button('保存当前主题', save, { focusKey: 'board:theme:save' })));
    return block;
  }

  function rainbowPalette(dark) {
    return dark
      ? ['#10b981', '#60a5fa', '#a78bfa', '#f59e0b', '#fb7185', '#22d3ee']
      : ['#0f766e', '#2563eb', '#7c3aed', '#d97706', '#e11d48', '#0891b2'];
  }

  function rainbowSection(focusPrefix = 'board') {
    const levelOne = hierarchy.roots.flatMap(rootId => hierarchy.children.get(rootId) || []);
    const hasBranchColors = levelOne.some(id => nodeBy(id)?.branchStyle?.color);
    const block = section('分支色彩');
    const applyBtn = button('一键多彩分支', () => {
      if (!levelOne.length) return toast('当前画布还没有分支');
      const palette = rainbowPalette(isDarkHex(board().settings.appearance.background));
      applyChange(() => {
        levelOne.forEach((id, idx) => {
          const node = nodeBy(id);
          if (node) node.branchStyle = { ...node.branchStyle, color: palette[idx % palette.length] };
        });
      });
      toast('已为一级分支分配多色主题');
    }, { disabled: !levelOne.length, focusKey: focusPrefix + ':rainbow:apply' });
    const clearBtn = button('还原默认色', () => {
      applyChange(() => {
        for (const id of levelOne) {
          const node = nodeBy(id);
          if (!node?.branchStyle) continue;
          delete node.branchStyle.color;
          if (!Object.keys(node.branchStyle).length) delete node.branchStyle;
        }
      });
      toast('已还原默认分支颜色');
    }, { disabled: !hasBranchColors, focusKey: focusPrefix + ':rainbow:clear' });
    block.append(row(applyBtn, clearBtn));
    return block;
  }

  function styleTarget(owners, name, inherited, defaultValues, hooks = null) {
    function current(owner) {
      return name ? owner[name] || {} : owner;
    }

    function read(key) {
      const baseOf = owner => typeof defaultValues === 'function' ? defaultValues(owner) : defaultValues;
      const fallback = owner => (typeof inherited === 'function' ? inherited(owner) : inherited)[key] ?? baseOf(owner)[key];
      const localOf = owner => {
        const override = hooks?.readOverride?.(owner, key);
        return override !== undefined ? override : current(owner)[key];
      };
      const effective = localOf(owners[0]) ?? fallback(owners[0]);
      const mixed = owners.some(owner => (localOf(owner) ?? fallback(owner)) !== effective);
      return { effective, mixed, overridden: owners.some(owner => localOf(owner) !== undefined) || !!hooks?.hasOverride?.(key) };
    }

    function write(key, value) {
      if (owners.every(owner => current(owner)[key] === value) && !hooks?.hasOverride?.(key)) return;
      const baseOf = owner => typeof defaultValues === 'function' ? defaultValues(owner) : defaultValues;
      const fallback = owner => (typeof inherited === 'function' ? inherited(owner) : inherited)[key] ?? baseOf(owner)[key];
      applyChange(() => {
        for (const owner of owners) {
          if (!name) {
            if (value === undefined) delete owner[key];
            else owner[key] = value;
          } else {
            const next = { ...current(owner) };
            const onlyEdgeOverride = value !== undefined && next[key] === undefined && hooks?.readOverride?.(owner, key) !== undefined && value === fallback(owner);
            if (value === undefined || onlyEdgeOverride) delete next[key];
            else next[key] = value;
            if (Object.keys(next).length) owner[name] = next;
            else delete owner[name];
          }
        }
        hooks?.onWrite?.(key, value);
      });
    }

    function reset() {
      if (owners.every(owner => !Object.keys(current(owner)).length) && !hooks?.hasOverride?.()) return;
      applyChange(() => {
        for (const owner of owners) {
          if (name) delete owner[name];
          else for (const key of Object.keys(owner)) delete owner[key];
        }
        hooks?.onReset?.();
      });
    }

    return { read, write, reset };
  }

  function styleControl(target, key, label, kind, choices, swatchPool = null, focusPrefix = '') {
    const state = target.read(key);
    const focusKey = focusPrefix ? focusPrefix + ':' + key : key;
    let input;
    let isFull = false;
    if (kind === 'segmented') {
      isFull = true;
      input = el('div', 'inspector-segmented');
      input.setAttribute('role', 'group');
      input.setAttribute('aria-label', label);
      for (const [choiceKey, choiceName] of choices) {
        const btn = el('button', '', choiceName);
        btn.type = 'button';
        btn.dataset.choice = choiceKey;
        btn.dataset.focusKey = focusKey + ':' + choiceKey;
        btn.setAttribute('aria-pressed', String(!state.mixed && state.effective === choiceKey));
        btn.addEventListener('click', () => target.write(key, choiceKey));
        input.append(btn);
      }
    } else if (kind === 'select') {
      input = selectField(label, state.mixed ? '' : state.effective, [
        ['', state.mixed ? '混合' : '继承'], ...choices,
      ], event => target.write(key, event.target.value || undefined));
      input.dataset.focusKey = focusKey;
    } else if (kind === 'color' && swatchPool) {
      isFull = true;
      input = colorFieldControl(state.effective, label, swatchPool, next => target.write(key, next), focusKey, state.mixed);
    } else {
      input = inputField(kind, state.effective, label, event => {
        const value = kind === 'number' ? number(event.target.value, state.effective, choices) : event.target.value;
        if (kind === 'number') event.target.value = String(value);
        target.write(key, value);
      }, choices);
      input.dataset.focusKey = focusKey;
    }
    const inline = el('div', 'inspector-inline');
    inline.append(input);
    const makeReset = () => button('继承', () => target.write(key, undefined), {
      className: 'inspector-reset', label: label + '恢复继承', focusKey: focusKey + ':reset',
    });
    let resetBtn = state.overridden ? makeReset() : null;
    if (resetBtn) inline.append(resetBtn);
    const swatch = kind === 'color' && state.effective ? state.effective.toUpperCase() : state.mixed ? '混合' : '';
    const comp = field(label, inline, state.mixed ? '混合' : swatch);
    if (isFull) comp.classList.add('inspector-field-full');
    const badge = comp.children[0].children[0] || null;
    livePatches.push(() => {
      const nextState = target.read(key);
      if (badge) {
        const nextSwatch = kind === 'color' && nextState.effective ? nextState.effective.toUpperCase() : nextState.mixed ? '混合' : '';
        badge.textContent = nextState.mixed ? '混合' : nextSwatch;
        badge.hidden = !badge.textContent;
      }
      if (kind === 'color' && swatchPool) {
        syncColorField(input, nextState.effective, nextState.mixed);
      } else if (kind === 'segmented') {
        for (const btn of input.children) {
          btn.setAttribute('aria-pressed', String(!nextState.mixed && nextState.effective === btn.dataset.choice));
        }
      } else if (kind === 'select') {
        if (document.activeElement !== input) input.value = nextState.mixed ? '' : nextState.effective;
      } else if (document.activeElement !== input) {
        input.value = String(nextState.effective);
      }
      if (nextState.overridden && !resetBtn) {
        resetBtn = makeReset();
        inline.append(resetBtn);
      } else if (!nextState.overridden && resetBtn) {
        resetBtn.remove?.();
        resetBtn = null;
      }
    });
    return comp;
  }

  function cardStyleFields(target, focusPrefix = 'card') {
    const fields = el('div', 'inspector-fields');
    fields.append(
      styleControl(target, 'fill', '填充色', 'color', null, quickSwatches.cardFill, focusPrefix),
      styleControl(target, 'border', '边框色', 'color', null, quickSwatches.cardBorder, focusPrefix),
      styleControl(target, 'text', '文字色', 'color', null, quickSwatches.cardText, focusPrefix),
      styleControl(target, 'size', '文字字号', 'number', [10, 32], null, focusPrefix),
      styleControl(target, 'shape', '卡片形状', 'segmented', cardShape, null, focusPrefix),
    );
    return fields;
  }

  function lineStyleFields(target, focusPrefix = 'line') {
    const fields = el('div', 'inspector-fields');
    fields.append(
      styleControl(target, 'color', '线条颜色', 'color', null, quickSwatches.lineColor, focusPrefix),
      styleControl(target, 'width', '线条宽度', 'number', [0.75, 8, 0.25], null, focusPrefix),
      styleControl(target, 'shape', '线条形状', 'segmented', lineShape, null, focusPrefix),
      styleControl(target, 'dash', '线条样式', 'segmented', lineDash, null, focusPrefix),
      styleControl(target, 'arrow', '箭头方向', 'select', lineArrows, null, focusPrefix),
    );
    return fields;
  }

  function styleSection(title, target, controls, folded = false, focusPrefix = '') {
    const block = section(title, folded);
    block.append(controls(target, focusPrefix));
    const actions = el('div', 'inspector-feedback');
    actions.append(button('恢复继承样式', target.reset, {
      className: 'inspector-reset', focusKey: focusPrefix ? focusPrefix + ':reset' : '',
    }));
    block.append(actions);
    return block;
  }

  const cardDefaults = { fill: '#ffffff', border: '#e2e8f0', text: '#0f172a', size: 14, shape: 'rounded' };
  const darkCardDefaults = { fill: '#181c24', border: '#2a303c', text: '#f1f5f9', size: 14, shape: 'rounded' };
  const branchDefaults = { color: '#64748b', width: 1.5, shape: 'curve', dash: 'solid', arrow: 'none' };
  const darkBranchDefaults = { ...branchDefaults, color: '#475569' };
  const linkDefaults = { ...branchDefaults, color: '#94a3b8', arrow: 'end' };
  const darkLinkDefaults = { ...linkDefaults, color: '#64748b' };

  function branchDefaultValues(settings = board().settings) {
    return isDarkHex(settings?.appearance?.background) ? darkBranchDefaults : branchDefaults;
  }

  function linkDefaultValues(settings = board().settings) {
    return isDarkHex(settings?.appearance?.background) ? darkLinkDefaults : linkDefaults;
  }

  function cardDefaultValues(node, settings = board().settings) {
    const dark = isDarkHex(settings?.appearance?.background);
    const base = dark ? darkCardDefaults : cardDefaults;
    if (!node || node.tone !== 'topic') return base;
    const accentHex = color.test(settings?.appearance?.accent || '') ? settings.appearance.accent : (dark ? '#10b981' : '#0f766e');
    if ((nodeDepths.get(node.id) ?? 0) >= 3) {
      return {
        ...base,
        fill: mixHex(accentHex, dark ? '#181c24' : '#ffffff', dark ? 0.85 : 0.93),
        border: mixHex(accentHex, dark ? '#181c24' : '#ffffff', dark ? 0.66 : 0.74),
        text: dark ? '#f1f5f9' : '#1e293b',
      };
    }
    return {
      ...base,
      fill: mixHex(accentHex, '#0b171d', 0.54),
      border: mixHex(accentHex, '#081116', 0.62),
      text: '#f8fafc',
    };
  }

  function showBoard(settings) {
    const appearance = settings.appearance;
    const canvas = section('背景与网格');
    canvas.append(appearanceFields(appearance, 'board'));
    const boardCardBase = () => (isDarkHex(board().settings.appearance.background) ? darkCardDefaults : cardDefaults);
    const titles = styleSection('默认卡片样式', styleTarget([appearance.card], null, {}, boardCardBase), cardStyleFields, true, 'board:card');
    const branches = styleSection('默认分支样式', styleTarget([appearance.branch], null, {}, () => branchDefaultValues(board().settings)), lineStyleFields, true, 'board:branch');
    const links = styleSection('默认关系线样式', styleTarget([appearance.link], null, {}, () => linkDefaultValues(board().settings)), lineStyleFields, true, 'board:link');
    body.append(showThemes(settings), canvas, rainbowSection('board'), titles, branches, links);
  }

  function showCard(settings) {
    const cards = noteSelection();
    if (!cards.length) {
      body.append(el('p', 'inspector-feedback inspector-empty', '选中一张或多张卡片后，可调整样式。'));
      return;
    }
    const type = commonValue(cards, card => card.tone, '');
    const tonePills = el('div', 'inspector-tone-pills');
    tonePills.setAttribute('role', 'group');
    tonePills.setAttribute('aria-label', '卡片类型');
    for (const [key, info] of Object.entries(CanvasData.tone)) {
      const btn = el('button', 'inspector-tone-pill');
      btn.type = 'button';
      btn.dataset.focusKey = 'card:tone:' + key;
      btn.setAttribute('aria-pressed', String(type === key));
      btn.addEventListener('click', () => {
        if (cards.some(card => card.tone !== key)) {
          applyChange(() => { for (const card of cards) card.tone = key; });
        }
      });
      const dot = el('i');
      dot.style.background = toneDots[key] || '#0f766e';
      btn.append(dot, el('span', '', info.label));
      tonePills.append(btn);
    }
    const typeField = field('卡片类型', tonePills);
    typeField.classList.add('inspector-field-full');
    const inherited = owner => cardDefaultsFor(owner.id, settings);
    const target = styleTarget(cards, 'style', inherited, owner => cardDefaultValues(owner, settings));
    body.append(styleSection('卡片样式', target, (owner, prefix) => {
      const fields = cardStyleFields(owner, prefix);
      fields.prepend(typeField);
      return fields;
    }, false, 'card'));
  }

  function showBranch(settings) {
    const cards = branchSelection();
    if (!cards.length) {
      body.append(el('p', 'inspector-feedback inspector-empty', '选中分支起点或一条分支线后，可设定该分支的样式。'), rainbowSection('branch'));
      return;
    }
    const inherited = owner => ({
      ...settings.appearance.branch,
      ...inheritedBranches.get(hierarchy.parent.get(owner.id)),
    });
    const branchEdges = () => {
      const ids = new Set(cards.map(card => card.id));
      const edge = chosenEdge();
      return board().edges.filter(item => item.kind === 'branch' && (item.id === edge?.id || ids.has(item.to)));
    };
    const clearEdgeOverride = key => {
      for (const edge of branchEdges()) {
        if (!edge.style) continue;
        if (key) {
          delete edge.style[key];
          if (!Object.keys(edge.style).length) delete edge.style;
        } else {
          delete edge.style;
        }
      }
    };
    const incomingEdge = owner => {
      const edge = chosenEdge();
      if (edge?.kind === 'branch' && edge.to === owner.id) return edge;
      return board().edges.find(item => item.kind === 'branch' && item.to === owner.id) || null;
    };
    const target = styleTarget(cards, 'branchStyle', inherited, () => branchDefaultValues(board().settings), {
      readOverride: (owner, key) => incomingEdge(owner)?.style?.[key],
      hasOverride: key => branchEdges().some(edge => edge.style && (key ? edge.style[key] !== undefined : Object.keys(edge.style).length > 0)),
      onWrite: key => clearEdgeOverride(key),
      onReset: () => clearEdgeOverride(null),
    });
    const block = styleSection('分支线条样式', target, lineStyleFields, false, 'branch');
    body.append(block, rainbowSection('branch'));
  }

  function showLink(settings) {
    const edge = chosenEdge();
    if (!edge || edge.kind !== 'link') {
      body.append(el('p', 'inspector-feedback inspector-empty', '选中一条普通关系线后，可调整这条线的样式。'));
      return;
    }
    const target = styleTarget([edge], 'style', settings.appearance.link, () => linkDefaultValues(board().settings));
    body.append(styleSection('关系线样式', target, lineStyleFields, false, 'link'));
  }

  function commonValue(cards, valueOf, mixed = '') {
    const value = valueOf(cards[0]);
    return cards.every(card => valueOf(card) === value) ? value : mixed;
  }

  function showAssigned(settings) {
    const cards = noteSelection();
    if (!cards.length) return null;
    const block = section('设置已选卡片');
    const choices = [['', '无状态'], ...settings.statuses.map(state => [state.id, [state.icon, state.name].filter(Boolean).join(' ')])];
    const statusId = commonValue(cards, card => card.status || '', '__mixed__');
    if (statusId === '__mixed__') choices.unshift(['__mixed__', '混合状态']);
    const state = selectField('卡片状态', statusId, choices, event => {
      const value = event.target.value;
      if (value === '__mixed__') return;
      if (cards.every(card => (card.status || '') === value)) return;
      applyChange(() => {
        for (const card of cards) {
          if (value) card.status = value;
          else delete card.status;
        }
      });
    });
    state.dataset.focusKey = 'state:status';
    const priorityValue = commonValue(cards, card => card.priority || 'none', '__mixed__');
    const choicesPriority = priorityValue === '__mixed__' ? [['__mixed__', '混合优先级'], ...priorities] : priorities;
    const priority = selectField('卡片优先级', priorityValue, choicesPriority, event => {
      const value = event.target.value;
      if (value === '__mixed__') return;
      applyChange(() => {
        for (const card of cards) {
          if (value === 'none') delete card.priority;
          else card.priority = value;
        }
      });
    });
    priority.dataset.focusKey = 'state:priority';
    const tagIcons = [];
    livePatches.push(() => {
      const liveSettings = board().settings;
      const labelsById = new Map([
        ['', '无状态'],
        ['__mixed__', '混合状态'],
        ...liveSettings.statuses.map(item => [item.id, [item.icon, item.name].filter(Boolean).join(' ')]),
      ]);
      for (const opt of state.children) {
        if (labelsById.has(opt.value)) opt.textContent = labelsById.get(opt.value);
      }
      const curCards = noteSelection();
      const curStatus = curCards.length ? commonValue(curCards, card => card.status || '', '__mixed__') : '';
      if (document.activeElement !== state && (curStatus === '__mixed__' || labelsById.has(curStatus))) {
        state.value = curStatus;
      }
      const liveTags = new Map(liveSettings.tags.map(tag => [tag.id, tag]));
      for (const { id, icon, label } of tagIcons) {
        const liveTag = liveTags.get(id);
        if (!liveTag) continue;
        icon.style.color = liveTag.color;
        icon.textContent = liveTag.icon || '●';
        label.textContent = liveTag.name;
      }
    });
    const fields = el('div', 'inspector-fields');
    fields.append(field('状态', state), field('优先级', priority));
    block.append(fields);
    if (settings.tags.length) {
      const tags = el('div', 'inspector-tag-list');
      for (const tag of settings.tags) {
        const assigned = cards.filter(card => card.tags?.includes(tag.id)).length;
        const control = button('', () => {
          applyChange(() => {
            for (const card of cards) {
              const ids = new Set(card.tags || []);
              if (assigned === cards.length) ids.delete(tag.id);
              else ids.add(tag.id);
              if (ids.size) card.tags = [...ids];
              else delete card.tags;
            }
          });
        }, { className: 'inspector-tag', label: '标签 ' + tag.name, focusKey: 'state:tag:' + tag.id });
        const icon = el('span', 'inspector-tag-marker', tag.icon || '●');
        icon.style.color = tag.color;
        icon.setAttribute('aria-hidden', 'true');
        const label = el('span', '', tag.name);
        tagIcons.push({ id: tag.id, icon, label });
        control.append(icon, label);
        control.setAttribute('aria-pressed', assigned ? assigned === cards.length ? 'true' : 'mixed' : 'false');
        tags.append(control);
      }
      const group = el('div', 'inspector-assigned');
      group.append(el('p', 'inspector-feedback', '标签'), tags);
      block.append(group);
    }
    return block;
  }

  function changeDefinition(items, item, kind, property, value, control) {
    if (property === 'name' && (!value || sameName(items.filter(other => other.id !== item.id), value))) {
      control.value = item.name;
      if (value) toast('已有同名' + kind, 'error');
      return;
    }
    changeProperty(item, property, value);
  }

  function relayoutStatusMatrix() {
    const current = board();
    const { layout, guides, folded, statuses } = current.settings;
    if (layout.mode !== 'matrix' || (layout.rows !== 'status' && layout.columns !== 'status') || !guides.length) return;
    const hidden = folded.length ? CanvasLayout.foldedDescendants(hierarchy, folded) : null;
    const visible = (hidden ? current.nodes.filter(node => !hidden.has(node.id)) : current.nodes).map(cardRect);
    if (!visible.length || visible.every(node => node.pinned)) return;
    const result = CanvasLayout.compute(visible, current.edges, {
      ...layout, scope: 'board', hierarchy: null, statuses, obstacles: [],
    });
    if ([...result.positions.values(), ...result.guides].some(({ x, y, x2 = x, y2 = y }) =>
      [x, y, x2, y2].some(value => coordinate(value) !== value))) return;
    const movedDeltas = new Map();
    for (const node of visible) {
      const nextPos = result.positions.get(node.id);
      const live = nodeBy(node.id);
      if (!nextPos || !live || (nextPos.x === live.x && nextPos.y === live.y)) continue;
      movedDeltas.set(live.id, { dx: nextPos.x - live.x, dy: nextPos.y - live.y });
      Object.assign(live, nextPos);
    }
    if (movedDeltas.size) {
      shiftFoldedDescendants(movedDeltas);
      CanvasViews.resetFrameBoxesForMoved([...movedDeltas.keys()]);
    }
    if (result.guides.length) current.settings.guides = result.guides;
  }

  function definitionEditor(kind, settings, folded = false) {
    const status = kind === '状态';
    const items = status ? settings.statuses : settings.tags;
    const block = section('管理' + kind, folded);
    const table = el('div', 'inspector-table');
    for (const [index, item] of items.entries()) {
      const definition = el('div', 'inspector-definition');
      const description = kind + '「' + item.name + '」';
      const keyPrefix = (status ? 'status:' : 'tag:') + item.id + ':';
      const colorInput = inputField('color', item.color, description + '颜色', event => {
        changeDefinition(items, item, kind, 'color', event.target.value, event.target);
      });
      colorInput.dataset.focusKey = keyPrefix + 'color';
      const mark = nameField(description + '图标', '●', 8);
      mark.className = 'inspector-marker-input';
      mark.dataset.focusKey = keyPrefix + 'icon';
      mark.value = item.icon || '';
      mark.addEventListener('change', () => changeDefinition(items, item, kind, 'icon', [...mark.value.trim()].slice(0, 4).join(''), mark));
      commitOnEnter(mark, () => mark.blur());
      const name = nameField(description + '名称', kind + '名称', 24);
      name.dataset.focusKey = keyPrefix + 'name';
      name.value = item.name;
      name.addEventListener('change', () => changeDefinition(items, item, kind, 'name', name.value.trim(), name));
      commitOnEnter(name, () => name.blur());
      const move = direction => applyChange(() => {
        items.splice(index + direction, 0, items.splice(index, 1)[0]);
        if (status) relayoutStatusMatrix();
      });
      const up = button('↑', () => move(-1), {
        className: 'inspector-icon', label: '上移' + description, disabled: index === 0, focusKey: keyPrefix + 'up',
      });
      const down = button('↓', () => move(1), {
        className: 'inspector-icon', label: '下移' + description, disabled: index === items.length - 1, focusKey: keyPrefix + 'down',
      });
      const remove = button('×', () => {
        applyChange(() => {
          items.splice(index, 1);
          for (const card of board().nodes) {
            if (status && card.status === item.id) delete card.status;
            if (!status && card.tags?.includes(item.id)) {
              card.tags = card.tags.filter(id => id !== item.id);
              if (!card.tags.length) delete card.tags;
            }
          }
          if (status) relayoutStatusMatrix();
        });
      }, { className: 'inspector-icon inspector-delete', label: '删除' + description, focusKey: keyPrefix + 'del' });
      livePatches.push(() => {
        if (document.activeElement !== colorInput) colorInput.value = item.color;
        if (document.activeElement !== mark) mark.value = item.icon || '';
        if (document.activeElement !== name) name.value = item.name;
      });
      definition.append(colorInput, mark, name, up, down, remove);
      table.append(definition);
    }

    const input = nameField('新' + kind + '名称', status ? '如「待验证」' : '如「案例」', 24);
    input.dataset.focusKey = status ? 'status:new' : 'tag:new';
    const add = () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      if (sameName(items, name)) {
        toast('已有同名' + kind, 'error');
        return;
      }
      input.value = '';
      input.blur();
      applyChange(() => {
        items.push({ id: CanvasData.uid(), name, color: colors[items.length % colors.length], icon: '●' });
        if (status) relayoutStatusMatrix();
      });
    };
    commitOnEnter(input, add);
    block.append(table, row(input, button('添加' + kind, add, { focusKey: status ? 'status:add' : 'tag:add' })));
    return block;
  }

  function showState(settings) {
    const assignment = showAssigned(settings);
    if (assignment) body.append(assignment);
    body.append(definitionEditor('状态', settings), definitionEditor('标签', settings, true));
  }

  function scopeLabel() {
    const edge = chosenEdge();
    const nodes = tab === 'branch' ? branchSelection() : noteSelection();
    if (tab === 'link' && edge) return edge.label || '已选连线';
    if (tab !== 'board' && nodes.length === 1) return nodes[0].title || '未命名卡片';
    if (tab !== 'board' && nodes.length > 1) return '已选 ' + nodes.length + ' 张卡片';
    return board().name;
  }

  const painters = { board: showBoard, card: showCard, branch: showBranch, link: showLink, state: showState };

  function isFocusedFormControl() {
    const active = document.activeElement;
    return !!active && !!panel && panel.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
  }

  function isFocusableControl() {
    const active = document.activeElement;
    return !!active && !!panel && panel.contains(active) && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(active.tagName);
  }

  function isColorInput(active = document.activeElement) {
    return !!active && !!panel && panel.contains(active) && active.tagName === 'INPUT' && active.type === 'color';
  }

  function isPopupControl(active = document.activeElement) {
    return !!active && !!panel && panel.contains(active) && (active.tagName === 'SELECT' || isColorInput(active));
  }

  function clearPendingTab() {
    pendingTab = null;
    if (pendingTabTimer) {
      clearTimeout(pendingTabTimer);
      pendingTabTimer = 0;
    }
  }

  function controlKey(node) {
    if (!node || !panel?.contains(node)) return '';
    if (node.dataset?.focusKey) return 'k:' + node.dataset.focusKey;
    const label = node.getAttribute?.('aria-label') || '';
    if (label) return 'a:' + node.tagName + ':' + label;
    if (node.tagName === 'SUMMARY') return 's:' + node.textContent;
    return '';
  }

  function findControlByKey(key, pool) {
    if (!key) return null;
    if (key.startsWith('k:')) {
      const fk = key.slice(2);
      return pool.find(item => item.dataset?.focusKey === fk) || null;
    }
    if (key.startsWith('a:')) {
      const rest = key.slice(2);
      const sep = rest.indexOf(':');
      const tag = rest.slice(0, sep);
      const label = rest.slice(sep + 1);
      return pool.find(item => item.tagName === tag && (item.getAttribute?.('aria-label') || '') === label) || null;
    }
    if (key.startsWith('s:')) {
      const text = key.slice(2);
      return pool.find(item => item.tagName === 'SUMMARY' && item.textContent === text) || null;
    }
    return null;
  }

  function isVisibleTabbable(node) {
    if (!node || node.disabled || node.type === 'hidden' || node.tabIndex === -1) return false;
    if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return false;
    let cur = node;
    let prev = null;
    while (cur && cur !== panel) {
      if (cur.hidden) return false;
      if (cur.tagName === 'DETAILS' && !cur.open && prev?.tagName !== 'SUMMARY') return false;
      prev = cur;
      cur = cur.parentNode;
    }
    return cur === panel;
  }

  function visibleTabbables() {
    if (!panel) return [];
    return [...panel.querySelectorAll('button, input, select, textarea, summary')].filter(isVisibleTabbable);
  }

  function bindingFor(force = false) {
    const nextSelection = selectionKey();
    const nextTab = !force && selection !== nextSelection && followSelection ? contextTab() : tab;
    return { nextSelection, nextTab, nextBinding: nextTab + ':' + nextSelection };
  }

  function patchDeferredInspector() {
    $('#inspector-scope').textContent = scopeLabel();
    for (const patch of livePatches) patch();
  }

  function refresh(force = false, preserveFocused = false) {
    if (!panel || panel.hidden) return;
    const { nextSelection, nextTab, nextBinding } = bindingFor(force);
    if (!force && activePointer !== null) {
      refreshPending = true;
      if (nextBinding === renderedBinding) patchDeferredInspector();
      return;
    }
    const keepPopup = isColorInput() || (preserveFocused && isPopupControl());
    const keepInline = preserveFocused && isFocusedFormControl();
    if (!force && (keepPopup || keepInline) && nextBinding === renderedBinding) {
      refreshPending = true;
      if (keepInline && !isPopupControl()) deferredInlineFocus = true;
      patchDeferredInspector();
      return;
    }
    const activeControl = !force && nextBinding === renderedBinding && isFocusableControl() && body.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusKey = activeControl?.dataset?.focusKey || '';
    const focusLabel = !focusKey ? activeControl?.getAttribute?.('aria-label') || '' : '';
    const focusTag = activeControl?.tagName || '';
    const tabTarget = !force && nextBinding === renderedBinding && !activeControl &&
      (!document.activeElement || document.activeElement === document.body || !panel.contains(document.activeElement))
      ? pendingTab
      : null;
    clearPendingTab();
    const savedDrafts = nextBinding === renderedBinding
      ? draftInputKeys.map(fk => {
          const input = [...body.querySelectorAll('input')].find(item => item.dataset?.focusKey === fk);
          return input && input.value ? [fk, input.value] : null;
        }).filter(Boolean)
      : [];

    refreshPending = false;
    deferredInlineFocus = false;
    livePatches = [];
    tab = nextTab;
    selection = nextSelection;
    renderedBinding = nextBinding;

    const openSections = new Set([...body.querySelectorAll('details[open]')].map(item => item.dataset.inspectorSection));
    const scroll = body.scrollTop;
    for (const control of panel.querySelectorAll('[data-inspector-tab]')) {
      const current = control.dataset.inspectorTab === tab;
      control.tabIndex = current ? 0 : -1;
      control.setAttribute('aria-selected', String(current));
    }
    $('#inspector-scope').textContent = scopeLabel();
    body.setAttribute('aria-labelledby', 'inspector-tab-' + tab);
    body.replaceChildren();
    painters[tab](board().settings);
    for (const block of body.querySelectorAll('details[data-inspector-section]')) {
      if (openSections.has(block.dataset.inspectorSection)) block.open = true;
    }
    if (savedDrafts.length) {
      const inputs = [...body.querySelectorAll('input')];
      for (const [fk, val] of savedDrafts) {
        const rebuiltInput = inputs.find(item => item.dataset?.focusKey === fk);
        if (rebuiltInput) rebuiltInput.value = val;
      }
    }
    body.scrollTop = force ? 0 : scroll;
    if (tabTarget) {
      const rebuilt = visibleTabbables();
      const fromIdx = tabTarget.fromKey
        ? rebuilt.findIndex(item => controlKey(item) === tabTarget.fromKey)
        : -1;
      const neighbor = fromIdx >= 0 ? rebuilt[fromIdx + (tabTarget.shift ? -1 : 1)] || null : null;
      const restored = neighbor || findControlByKey(tabTarget.targetKey, rebuilt);
      restored?.focus?.({ preventScroll: true });
    } else if ((focusKey || focusLabel) && (!document.activeElement || document.activeElement === document.body || document.activeElement === activeControl)) {
      let restored = null;
      if (focusKey) {
        restored = [...body.querySelectorAll('input, textarea, select, button')].find(item => item.dataset?.focusKey === focusKey) || null;
      } else if (focusTag) {
        restored = [...body.querySelectorAll(focusTag.toLowerCase())].find(item => item.getAttribute?.('aria-label') === focusLabel) || null;
      }
      restored?.focus?.({ preventScroll: true });
    }
  }

  function setExpanded(expanded) {
    for (const control of document.querySelectorAll('[aria-controls="inspector-panel"]')) {
      control.setAttribute('aria-expanded', String(expanded));
    }
  }

  function open(nextTab) {
    if (!panel) return;
    const resolved = aliases[nextTab] || nextTab;
    followSelection = !labels.includes(resolved);
    tab = followSelection ? contextTab() : resolved;
    panel.hidden = false;
    setExpanded(true);
    refresh(true);
  }

  function close() {
    if (!panel) return;
    activePointer = null;
    inlineDeferredPointer = false;
    deferredInlineFocus = false;
    refreshPending = false;
    clearPendingTab();
    livePatches = [];
    renderedBinding = '';
    panel.hidden = true;
    setExpanded(false);
    scheduleMap();
  }

  function toggle() {
    if (!panel) return;
    if (panel.hidden) open();
    else close();
  }

  function clearActivePointer() {
    if (activePointer === null) return;
    const wasInlineDeferred = inlineDeferredPointer;
    activePointer = null;
    inlineDeferredPointer = false;
    if (refreshPending) {
      setTimeout(() => {
        if (refreshPending) refresh(false, wasInlineDeferred || isPopupControl());
      }, 0);
    }
  }

  function finishPointer(event) {
    if (event.pointerId !== activePointer) return;
    clearActivePointer();
  }

  function mount() {
    panel = $('#inspector-panel');
    body = $('#inspector-body');
    if (!panel) return;
    // Register on window before document capture finishes inline editing and refreshes the panel.
    window.addEventListener('pointerdown', event => {
      if (event.button === 0 && !panel.hidden && panel.contains(event.target)) {
        activePointer = event.pointerId;
        inlineDeferredPointer = !!inlineEdit;
      }
    }, true);
    panel.addEventListener('pointerdown', () => {
      if (inlineEdit) finishInline({ keepFocus: true });
    }, true);
    panel.addEventListener('focusin', () => {
      clearPendingTab();
    });
    panel.addEventListener('focusout', () => {
      if (!refreshPending) return;
      setTimeout(() => {
        if (!refreshPending || panel.hidden || activePointer !== null) return;
        const blocked = deferredInlineFocus && bindingFor(false).nextBinding === renderedBinding
          ? isFocusableControl()
          : isPopupControl();
        if (!blocked) refresh();
      }, 0);
    });
    window.addEventListener('pointerup', finishPointer, true);
    window.addEventListener('pointercancel', finishPointer, true);
    window.addEventListener('contextmenu', clearActivePointer, true);
    window.addEventListener('blur', clearActivePointer);
    panel.addEventListener('click', event => {
      const control = event.target.closest('[data-inspector-tab]');
      if (control) open(control.dataset.inspectorTab);
      if (event.target.closest('[data-inspector-close]')) close();
    });
    panel.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Tab') {
        const active = document.activeElement;
        const fromKey = controlKey(active);
        if (fromKey) {
          const tabbables = visibleTabbables();
          const idx = tabbables.indexOf(active);
          const nextNode = idx >= 0 ? tabbables[idx + (event.shiftKey ? -1 : 1)] || null : null;
          clearPendingTab();
          pendingTab = { fromKey, targetKey: controlKey(nextNode), shift: event.shiftKey };
          pendingTabTimer = setTimeout(clearPendingTab, 0);
        }
      }
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === 'k') return;
      if (mod && ['z', 'y', 's'].includes(key) && !event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      event.stopPropagation();
      if (event.key === 'Escape') {
        close();
        document.querySelector('[aria-controls="inspector-panel"]')?.focus();
        return;
      }
      if (!event.target.closest('[data-inspector-tab]')) return;
      const current = labels.indexOf(tab);
      const next = event.key === 'ArrowRight' ? (current + 1) % labels.length :
        event.key === 'ArrowLeft' ? (current + labels.length - 1) % labels.length :
        event.key === 'Home' ? 0 : event.key === 'End' ? labels.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      open(labels[next]);
      $('#inspector-tab-' + tab).focus();
    });
  }

  return { mount, refresh, open, close, toggle };
})();

