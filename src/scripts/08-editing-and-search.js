function freePosition(x, y, width, height) {
  const nodes = board().nodes;
  const rectangles = nodes.map(node => cardRect(positionedNode(node)));
  const step = height + 34;
  const overlaps = candidate => rectangles.some(node =>
    x < node.x + node.w + 16 && x + width + 16 > node.x &&
    candidate < node.y + node.h + 16 && candidate + height + 16 > node.y
  );
  for (let index = 0; index <= nodes.length * 2 + 2; index++) {
    const offset = Math.ceil(index / 2) * (index % 2 ? 1 : -1);
    const candidate = y + offset * step;
    if (!overlaps(candidate)) return { x: coordinate(x), y: coordinate(candidate) };
  }
  return { x: coordinate(x), y: coordinate((boundsOf(nodes)?.bottom || 0) + 34) };
}

function blankCard(location = null, parent = null, sibling = null) {
  const w = 264;
  const h = 154;
  let position = location ? { x: location.x - w / 2, y: location.y - h / 2 } : { x: camera.x - w / 2, y: camera.y - h / 2 };
  if (!location && parent) {
    const rect = cardRect(positionedNode(parent));
    position = { x: rect.x + rect.w + 76, y: rect.y + (rect.h - h) / 2 };
  }
  if (!location && sibling) {
    const rect = cardRect(positionedNode(sibling));
    position = { x: rect.x, y: rect.y + rect.h + 24 };
  }
  return {
    id: CanvasData.uid(), ...freePosition(position.x, position.y, w, h), w, h,
    tone: sibling && sibling.tone !== 'topic' ? sibling.tone : 'idea', title: '', body: '',
  };
}

function addEdge(from, to, kind = 'link') {
  const id = CanvasData.uid();
  board().edges.push({ id, from, to, label: '', kind });
  return id;
}

function connect(from, to) {
  if (from === to) return;
  const existing = board().edges.find(edge =>
    (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from)
  );
  setMode('select');
  if (existing) {
    setSelected([], existing.id);
    toast('两张卡片已有连线');
    return;
  }
  checkpoint();
  const id = addEdge(from, to);
  selection = { kind: 'edge', id };
  render();
  save();
}

function paintToneChoices() {
  for (const element of $('#tone-options').children) element.setAttribute('aria-pressed', element.dataset.tone === modalNote.tone);
}

function editorSelection() {
  const selected = window.getSelection();
  if (!selected?.rangeCount) return null;
  const range = selected.getRangeAt(0);
  return noteBody.contains(range.startContainer) && noteBody.contains(range.endContainer) ? range : null;
}

function focusEditor() {
  noteBody.focus({ preventScroll: true });
  const selected = window.getSelection();
  let range = editorRange;
  if (!range || !noteBody.contains(range.startContainer) || !noteBody.contains(range.endContainer)) {
    range = document.createRange();
    range.selectNodeContents(noteBody);
    range.collapse(false);
  }
  selected.removeAllRanges();
  selected.addRange(range);
  return range;
}

function paintFormat() {
  const range = editorSelection();
  const inBody = !!range;
  const anchorEl = range ? (range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer) : null;
  for (const button of formatButtons) {
    const command = button.dataset.format;
    const active = inBody && (command === 'checklist'
      ? !!anchorEl?.closest?.('li[data-done]')
      : command === 'formatBlock'
        ? document.queryCommandValue(command).toLowerCase() === 'h3'
        : document.queryCommandState(command));
    button.setAttribute('aria-pressed', String(active));
  }
}

function selectImage(image) {
  pickedImage?.classList.remove('is-picked');
  pickedImage = image;
  pickedImage?.classList.add('is-picked');
  $('#note-image-remove').hidden = !image;
}

function imageMessage(text = '') {
  const status = $('#note-image-status');
  status.textContent = text;
  status.hidden = !text;
}

function updateNoteProvenanceSummary() {
  const count = noteSourcesRows.children.length;
  const hasExtra = !!noteExtra.value.trim();
  noteProvenanceSummary.textContent = count && hasExtra ? `（${count} 条 · 有备注）`
    : count ? `（${count} 条）`
    : hasExtra ? '（有备注）' : '';
}

function appendNoteSourceRow(label = '', url = '') {
  const row = document.createElement('div');
  row.className = 'note-source-row';
  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'field';
  labelInput.placeholder = '来源标题（如：家长原帖）';
  labelInput.value = label;
  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.className = 'field';
  urlInput.placeholder = 'https://… 或文档路径';
  urlInput.value = url;
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'icon-btn btn-danger';
  removeBtn.title = '移除此来源';
  removeBtn.setAttribute('aria-label', '移除此来源');
  removeBtn.innerHTML = icon('close');
  labelInput.addEventListener('input', () => { updateNoteProvenanceSummary(); syncNote(); });
  urlInput.addEventListener('input', () => { syncNote(); });
  removeBtn.addEventListener('click', () => {
    row.remove();
    updateNoteProvenanceSummary();
    syncNote();
  });
  row.append(labelInput, urlInput, removeBtn);
  noteSourcesRows.append(row);
  updateNoteProvenanceSummary();
}

function readNoteSourcesFromForm() {
  const items = [];
  for (const row of noteSourcesRows.children) {
    const [labelInput, urlInput] = row.querySelectorAll('input');
    const label = utf8Slice(trimUnicode(labelInput.value), 600);
    if (!label) continue;
    const url = cleanSourceUrl(urlInput.value);
    items.push(url ? { label, url } : { label });
    if (items.length >= 64) break;
  }
  return items;
}

function openNote(node, isNew = false, parent = null) {
  if (!node || (!isNew && !board().nodes.includes(node))) return;
  if (inlineEdit) finishInline({ keepFocus: true });
  dismissIdleTip();
  closePopover();
  closeSelectionSubPopovers();
  closeSourcePopover();
  closeContextMenu();
  hideGlancePreview();
  if (modalNote) {
    syncNote();
    save();
  }
  noteDialog._resetImeGuard?.();
  modalNote = { node, isNew, parent, tone: node.tone, checkpointed: false, bodyChanged: false, imageJob: null };
  $('#note-heading').textContent = isNew ? (parent ? '新建分支' : '新建卡片') : '编辑卡片';
  noteTitle.value = node.title;
  noteBody.replaceChildren(node.richBody ? richFragment(node.richBody) : plainFragment(node.body));
  noteBody.dataset.empty = String(!node.richBody && !node.body.trim());
  noteExtra.value = node.note || '';
  noteSourcesRows.replaceChildren();
  for (const src of node.sources || []) appendNoteSourceRow(src.label, src.url || '');
  updateNoteProvenanceSummary();
  noteProvenance.open = !!(node.note?.trim() || node.sources?.length);
  editorRange = null;
  selectImage(null);
  imageMessage();
  paintFormat();
  paintToneChoices();
  noteDialog.showModal();
  noteTitle.focus();
  if (!isNew) noteTitle.setSelectionRange(0, node.title.length);
}

function syncNote() {
  if (!modalNote) return;
  const { node, isNew, parent, tone, bodyChanged } = modalNote;
  const title = noteTitle.value;
  const { text: body, html: richBody } = bodyChanged
    ? richContent(noteBody.innerHTML)
    : { text: node.body, html: node.richBody };
  const note = utf8Slice(noteExtra.value.trim(), 16_000);
  const sources = readNoteSourcesFromForm();
  modalNote.bodyChanged = false;
  noteBody.dataset.empty = String(!richBody && !body.trim());
  if (isNew && !title.trim() && !body.trim() && !richBody && !note && !sources.length) return;
  const sameNote = (node.note || '') === note;
  const sameSources = JSON.stringify(node.sources || []) === JSON.stringify(sources);
  if (node.title === title && node.body === body && node.richBody === richBody && node.tone === tone && sameNote && sameSources) return;
  if (!modalNote.checkpointed) {
    checkpoint();
    modalNote.checkpointed = true;
  }
  Object.assign(node, { title, body, tone });
  if (richBody) node.richBody = richBody;
  else delete node.richBody;
  if (note) node.note = note;
  else delete node.note;
  if (sources.length) node.sources = sources;
  else delete node.sources;
  if (isNew) {
    board().nodes.push(node);
    if (parent && nodeBy(parent.id)) {
      addEdge(parent.id, node.id, 'branch');
      if (!CanvasViews.isFocused()) board().settings.folded = board().settings.folded.filter(id => id !== parent.id);
    }
    CanvasViews.ensureVisible([node.id]);
    modalNote.isNew = false;
    selection = { kind: 'cards', ids: new Set([node.id]) };
  }
  render();
  if (isNew) reveal(node);
  queueSave();
}

function editNoteBody() {
  if (!modalNote) return;
  modalNote.bodyChanged = true;
  if (pickedImage && !noteBody.contains(pickedImage)) selectImage(null);
  syncNote();
  paintFormat();
}

function insertBodyHtml(html) {
  if (!html) return;
  const range = focusEditor();
  if (!document.execCommand('insertHTML', false, html)) {
    const fragment = richFragment(html);
    const last = fragment.lastChild;
    if (!last) return;
    range.deleteContents();
    range.insertNode(fragment);
    range.setStartAfter(last);
    range.collapse(true);
  }
  editorRange = editorSelection()?.cloneRange() ?? null;
  editNoteBody();
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function pictureData(file) {
  if ((file.type && !imageType.test(file.type)) || file.size > 20_000_000) {
    throw new Error('请选择 20 MB 以内的 PNG、JPG、WebP 或 GIF 图片。');
  }
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longest) throw new Error('无法读取这张图片。');
    if (file.type && file.size < 590_000 && longest <= 2000) {
      const original = await readDataUrl(file);
      if (original.length <= imageDataLimit && imageData.test(original)) return original;
    }
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let scale = Math.min(1, 1920 / longest);
    for (let attempt = 0; attempt < 5; attempt++, scale *= .74) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', .88);
      if (data.length <= imageDataLimit && imageData.test(data)) return data;
    }
    throw new Error('这张图片过大。请裁切后再插入。');
  } finally {
    URL.revokeObjectURL(source);
  }
}

function canAddPictureBytes(length) {
  const budget = syncing ? 10_000_000 : 4_000_000;
  return new Blob([JSON.stringify(workspace)]).size + length < budget;
}

function transferNoteContent(transfer) {
  if (!transfer || !modalNote) return;
  const files = [...transfer.files];
  const html = transfer.getData('text/html');
  const text = transfer.getData('text/plain');
  const rich = richContent(html);
  if (files.length) {
    if (rich.text || (!html && text.trim() && !transfer.types.includes('text/uri-list'))) {
      const plain = document.createElement('div');
      plain.append(rich.text ? richFragment(rich.html) : plainFragment(text));
      for (const image of plain.querySelectorAll('img')) image.remove();
      insertBodyHtml(plain.innerHTML);
    }
    void addPictures(files);
    return;
  }
  if (rich.html && (!rich.html.includes('<img ') || canAddPictureBytes(rich.html.length))) {
    insertBodyHtml(rich.html);
    return;
  }
  const plain = document.createElement('div');
  plain.append(plainFragment(text));
  insertBodyHtml(plain.innerHTML);
  if (rich.html?.includes('<img ')) imageMessage('画布的图片存储空间已满。');
}

async function addPictures(files) {
  const editing = modalNote;
  if (!editing || editing.imageJob || !files.length) return;
  const insertion = editorRange?.cloneRange();
  insertion?.collapse(false);
  const addButton = $('#note-image-add');
  const finishButton = $('#note-form button[type="submit"]');
  addButton.disabled = true;
  finishButton.disabled = true;
  imageMessage('正在处理图片…');
  editing.imageJob = (async () => {
    const images = document.createElement('div');
    let message = '';
    let length = 0;
    for (const file of files) {
      try {
        const data = await pictureData(file);
        if (!canAddPictureBytes(length + data.length + 200)) {
          message = '画布的图片存储空间已满。可移除旧图片后再添加。';
          break;
        }
        const image = document.createElement('img');
        image.src = data;
        image.alt = sliceChars(file.name || '卡片图片', 140);
        images.append(image);
        length += data.length + 200;
      } catch (error) {
        message = error.message || '无法读取所选图片。';
      }
    }
    if (modalNote !== editing || !noteDialog.open) return;
    if (insertion) editorRange = insertion;
    insertBodyHtml(images.innerHTML);
    imageMessage(message);
  })();
  try {
    await editing.imageJob;
  } finally {
    editing.imageJob = null;
    addButton.disabled = false;
    finishButton.disabled = false;
  }
}

function finishNote() {
  if (modalNote?.imageJob) return;
  syncNote();
  noteDialog.close();
}

function isRangeAtStartOf(el, node, offset) {
  if (offset !== 0) return false;
  let cur = node;
  while (cur && cur !== el) {
    if (cur.previousSibling) return false;
    cur = cur.parentNode;
  }
  return cur === el;
}

function isRangeAtEndOf(el, node, offset) {
  const len = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
  if (offset !== len) return false;
  let cur = node;
  while (cur && cur !== el) {
    if (cur.nextSibling) return false;
    cur = cur.parentNode;
  }
  return cur === el;
}

function nodeIntersectsRange(node, range) {
  if (!range.collapsed && (isRangeAtStartOf(node, range.endContainer, range.endOffset) || isRangeAtEndOf(node, range.startContainer, range.startOffset))) {
    return false;
  }
  try { return range.intersectsNode(node); } catch { return false; }
}

function selectedListItems(container, range) {
  const items = [...container.querySelectorAll('li')].filter(li => nodeIntersectsRange(li, range));
  if (!items.length) {
    let node = range.startContainer;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    const li = node?.closest?.('li');
    if (li && container.contains(li)) items.push(li);
  }
  return items;
}

function hasNonListContentInRange(container, range, existingItems) {
  const liSet = new Set(existingItems);
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent.trim() || !nodeIntersectsRange(node, range)) continue;
      const li = node.parentElement?.closest('li');
      if (!li || !liSet.has(li)) return true;
    } else if (node.tagName === 'IMG') {
      if (!nodeIntersectsRange(node, range)) continue;
      const li = node.closest('li');
      if (!li || !liSet.has(li)) return true;
    }
  }
  return false;
}

function ensureUlParent(items) {
  const ols = new Set(items.map(li => li.parentElement).filter(parent => parent?.tagName === 'OL'));
  const selectedSet = new Set(items);
  for (const ol of ols) {
    const kids = [...ol.children];
    if (kids.every(kid => selectedSet.has(kid))) {
      const ul = document.createElement('ul');
      while (ol.firstChild) ul.append(ol.firstChild);
      ol.replaceWith(ul);
    } else {
      const frag = document.createDocumentFragment();
      let run = null;
      let runIsUl = false;
      for (const kid of kids) {
        const wantUl = selectedSet.has(kid);
        if (!run || runIsUl !== wantUl) {
          run = document.createElement(wantUl ? 'ul' : 'ol');
          runIsUl = wantUl;
          frag.append(run);
        }
        run.append(kid);
      }
      ol.replaceWith(frag);
    }
  }
}

function toggleChecklistCommand(container, editCallback) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return;
  if (!container.textContent.trim() && !container.querySelector('img, li')) {
    const ul = document.createElement('ul');
    const li = document.createElement('li');
    li.setAttribute('data-done', 'false');
    li.append(document.createElement('br'));
    ul.append(li);
    container.replaceChildren(ul);
    const nextRange = document.createRange();
    nextRange.setStart(li, 0);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    editCallback();
    return;
  }
  const range = sel.getRangeAt(0);
  const closestLi = node => {
    const el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const li = el?.closest?.('li');
    return li && container.contains(li) ? li : null;
  };
  const startLi = closestLi(range.startContainer);
  const endLi = closestLi(range.endContainer);
  const existingItems = selectedListItems(container, range);
  if (existingItems.length && startLi && endLi && !hasNonListContentInRange(container, range, existingItems)) {
    const allChecklist = existingItems.every(li => li.hasAttribute('data-done'));
    if (allChecklist) {
      for (const li of existingItems) li.removeAttribute('data-done');
    } else {
      ensureUlParent(existingItems);
      for (const li of existingItems) {
        if (!li.hasAttribute('data-done')) li.setAttribute('data-done', 'false');
      }
      const nextRange = document.createRange();
      nextRange.setStart(existingItems[0], 0);
      nextRange.setEnd(existingItems.at(-1), existingItems.at(-1).childNodes.length);
      if (range.collapsed) nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
    }
    editCallback();
    return;
  }
  if (existingItems.length) {
    const selectedSet = new Set(existingItems);
    const topNodes = [...container.childNodes].filter(child => nodeIntersectsRange(child, range));
    const ul = document.createElement('ul');
    const converted = [];
    const anchor = topNodes[0];
    let tailAnchor = ul;
    let inlineBuf = [];
    const hasMeaningfulParts = parts => parts.some(n => n.nodeType !== Node.TEXT_NODE || n.textContent.trim().length > 0);
    const flushInline = () => {
      if (!inlineBuf.length) return;
      const nonWs = inlineBuf.some(n => (n.nodeType === Node.TEXT_NODE ? n.textContent.trim() : n.nodeName !== 'BR'));
      if (nonWs) {
        const li = document.createElement('li');
        li.setAttribute('data-done', 'false');
        li.append(...inlineBuf);
        ul.append(li);
        converted.push(li);
      } else {
        for (const n of inlineBuf) n.remove();
      }
      inlineBuf = [];
    };
    const processNode = child => {
      if (child.nodeType === Node.ELEMENT_NODE && (child.tagName === 'UL' || child.tagName === 'OL')) {
        flushInline();
        const kids = [...child.children];
        if (!kids.some(kid => selectedSet.has(kid))) {
          if (converted.length) {
            tailAnchor.after(child);
            tailAnchor = child;
          } else {
            ul.before(child);
          }
          return;
        }
        const prefix = [];
        const suffix = [];
        let seenPicked = false;
        for (const kid of kids) {
          if (selectedSet.has(kid)) {
            seenPicked = true;
            if (!kid.hasAttribute('data-done')) kid.setAttribute('data-done', 'false');
            ul.append(kid);
            converted.push(kid);
          } else if (!seenPicked) prefix.push(kid);
          else suffix.push(kid);
        }
        if (prefix.length) {
          const beforeList = document.createElement(child.tagName.toLowerCase());
          beforeList.append(...prefix);
          ul.before(beforeList);
        }
        if (suffix.length) {
          const afterList = document.createElement(child.tagName.toLowerCase());
          afterList.append(...suffix);
          tailAnchor.after(afterList);
          tailAnchor = afterList;
        }
        child.remove();
      } else if (child.nodeType === Node.ELEMENT_NODE && child.querySelector('ul, ol')) {
        flushInline();
        const subNodes = [...child.childNodes];
        const beforeParts = [];
        const afterParts = [];
        const flushBefore = () => {
          if (!beforeParts.length) return;
          if (hasMeaningfulParts(beforeParts)) {
            const pre = document.createElement(child.tagName.toLowerCase());
            pre.append(...beforeParts);
            ul.before(pre);
          }
          beforeParts.length = 0;
        };
        let seenSelected = false;
        for (const sub of subNodes) {
          if (nodeIntersectsRange(sub, range)) {
            if (!seenSelected) {
              flushBefore();
              seenSelected = true;
            }
            processNode(sub);
          } else if (!seenSelected) {
            beforeParts.push(sub);
          } else {
            afterParts.push(sub);
          }
        }
        if (!seenSelected) {
          if (converted.length) {
            tailAnchor.after(child);
            tailAnchor = child;
          } else {
            ul.before(child);
          }
          return;
        }
        flushInline();
        if (hasMeaningfulParts(afterParts)) {
          const post = document.createElement(child.tagName.toLowerCase());
          post.append(...afterParts);
          tailAnchor.after(post);
          tailAnchor = post;
        }
        child.remove();
      } else if (child.nodeType === Node.ELEMENT_NODE && /^(DIV|P|H[1-6]|BLOCKQUOTE)$/.test(child.tagName)) {
        flushInline();
        const li = document.createElement('li');
        li.setAttribute('data-done', 'false');
        while (child.firstChild) li.append(child.firstChild);
        if (!li.childNodes.length) li.append(document.createElement('br'));
        ul.append(li);
        converted.push(li);
        child.remove();
      } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'BR') {
        flushInline();
        child.remove();
      } else {
        inlineBuf.push(child);
      }
    };
    if (anchor) {
      anchor.before(ul);
      for (const child of topNodes) processNode(child);
      flushInline();
      if (!ul.childNodes.length) ul.remove();
      else if (converted.length) {
        const nextRange = document.createRange();
        nextRange.setStart(converted[0], 0);
        nextRange.setEnd(converted.at(-1), converted.at(-1).childNodes.length);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      }
    }
    editCallback();
    return;
  }
  const prevLis = new Set(container.querySelectorAll('li'));
  document.execCommand('insertUnorderedList', false, null);
  const nextSel = window.getSelection();
  let nextItems = nextSel?.rangeCount ? selectedListItems(container, nextSel.getRangeAt(0)) : [];
  if (!nextItems.length) nextItems = [...container.querySelectorAll('li')].filter(li => !prevLis.has(li));
  for (const li of nextItems) {
    if (!li.hasAttribute('data-done')) li.setAttribute('data-done', 'false');
  }
  editCallback();
}

function hasInlineBeforeOnLine(target, stopAt) {
  for (let cur = target; cur && cur !== stopAt; cur = cur.parentElement) {
    for (let prev = cur.previousSibling; prev; prev = prev.previousSibling) {
      if (prev.nodeType === Node.ELEMENT_NODE) {
        if (prev.tagName === 'BR' || blockTags.has(prev.tagName)) return false;
        if (prev.tagName === 'IMG') return true;
        if (prev.querySelector('br')) {
          let walk = prev.lastChild;
          while (walk) {
            if (walk.nodeType === Node.ELEMENT_NODE) {
              if (walk.tagName === 'BR' || blockTags.has(walk.tagName)) return false;
              if (walk.tagName === 'IMG') return true;
              if (walk.lastChild) { walk = walk.lastChild; continue; }
            } else if (walk.nodeType === Node.TEXT_NODE && walk.textContent) {
              const nl = walk.textContent.lastIndexOf('\n');
              if (nl >= 0) return walk.textContent.slice(nl + 1).trim().length > 0;
              if (walk.textContent.trim().length > 0) return true;
            }
            while (walk && walk !== prev && !walk.previousSibling) walk = walk.parentNode;
            walk = walk && walk !== prev ? walk.previousSibling : null;
          }
          continue;
        }
        if (prev.textContent.trim().length > 0 || prev.querySelector('img')) return true;
      } else if (prev.nodeType === Node.TEXT_NODE && prev.textContent) {
        const nl = prev.textContent.lastIndexOf('\n');
        if (nl >= 0) return prev.textContent.slice(nl + 1).trim().length > 0;
        if (prev.textContent.trim().length > 0) return true;
      }
    }
  }
  return false;
}

function splitSiblingsAtBreak(firstSibling) {
  const sameLine = [];
  const afterBreak = [];
  let broken = false;
  for (let sib = firstSibling; sib; ) {
    const next = sib.nextSibling;
    if (!broken && sib.nodeType === Node.ELEMENT_NODE && sib.tagName === 'BR') {
      sib.remove();
      broken = true;
    } else if (!broken && sib.nodeType === Node.ELEMENT_NODE && blockTags.has(sib.tagName)) {
      broken = true;
      afterBreak.push(sib);
    } else if (broken) {
      afterBreak.push(sib);
    } else {
      sameLine.push(sib);
    }
    sib = next;
  }
  return { sameLine, afterBreak, broken };
}

function appendTrailingBlock(anchor, tagName, nodes) {
  if (!nodes.some(n => n.nodeType !== Node.TEXT_NODE || n.textContent.length > 0)) return;
  const afterBlock = document.createElement(tagName.toLowerCase());
  afterBlock.append(...nodes);
  anchor.after(afterBlock);
}

function maybeConvertChecklistShortcut(container, editCallback) {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE || !container.contains(node)) return;
  const before = node.textContent.slice(0, range.startOffset);
  const match = before.match(/^(?:[-*]\s*)?\[([ xX]?)\]\s$/);
  if (!match) return;
  const rest = node.textContent.slice(range.startOffset);
  const done = match[1] && match[1] !== ' ' ? 'true' : 'false';
  const li = node.parentElement?.closest?.('li');
  if (li && container.contains(li)) {
    if (hasInlineBeforeOnLine(node, li)) return;
    ensureUlParent([li]);
    li.setAttribute('data-done', done);
    node.textContent = rest;
    if (!rest && !li.textContent.length && !li.querySelector('br,img')) node.after(document.createElement('br'));
    const newRange = document.createRange();
    newRange.setStart(node, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
  } else {
    const hasContentBefore = (target, stopAt) => {
      for (let cur = target; cur && cur !== stopAt; cur = cur.parentElement) {
        for (let prev = cur.previousSibling; prev; prev = prev.previousSibling) {
          if (prev.nodeType === Node.TEXT_NODE && prev.textContent.trim()) return true;
          if (prev.nodeType === Node.ELEMENT_NODE && prev.tagName !== 'BR') return true;
        }
      }
      return false;
    };
    let topBlock = node.parentElement;
    while (topBlock && topBlock !== container && topBlock.parentElement !== container) {
      topBlock = topBlock.parentElement;
    }
    const directBlock = topBlock && topBlock.parentElement === container && /^(DIV|P)$/.test(topBlock.tagName) ? topBlock : null;
    if (hasInlineBeforeOnLine(node, directBlock || container)) return;
    const ul = document.createElement('ul');
    const item = document.createElement('li');
    item.setAttribute('data-done', done);
    ul.append(item);
    if (directBlock) {
      let branch = node;
      while (branch.parentElement !== directBlock) branch = branch.parentElement;
      const hasPreceding = hasContentBefore(node, directBlock);
      node.textContent = rest;
      if (!hasPreceding) {
        const { sameLine, afterBreak } = splitSiblingsAtBreak(directBlock.firstChild);
        item.append(...sameLine);
        if (!rest && !item.textContent.length && !item.querySelector('br,img')) node.after(document.createElement('br'));
        directBlock.replaceWith(ul);
        appendTrailingBlock(ul, directBlock.tagName, afterBreak);
      } else if (!hasContentBefore(node, branch)) {
        const prevBr = branch.previousSibling?.nodeName === 'BR' ? branch.previousSibling : null;
        const { sameLine, afterBreak } = splitSiblingsAtBreak(branch.nextSibling);
        if (prevBr) prevBr.remove();
        item.append(branch, ...sameLine);
        if (!rest && !item.textContent.length && !item.querySelector('br,img')) node.after(document.createElement('br'));
        directBlock.after(ul);
        appendTrailingBlock(ul, directBlock.tagName, afterBreak);
      } else {
        const prevBr = node.previousSibling?.nodeName === 'BR' ? node.previousSibling : null;
        if (prevBr) prevBr.remove();
        let { sameLine, afterBreak, broken } = splitSiblingsAtBreak(node.nextSibling);
        let hitBreak = broken;
        let wrapped = node;
        let afterNodes = [];
        let cur = node.parentElement;
        while (cur && cur !== directBlock) {
          const clone = cur.cloneNode(false);
          clone.append(wrapped, ...sameLine);
          wrapped = clone;
          if (afterNodes.length || afterBreak.length) {
            const afterClone = cur.cloneNode(false);
            afterClone.append(...afterNodes, ...afterBreak);
            afterNodes = [afterClone];
          }
          if (hitBreak) {
            sameLine = [];
            afterBreak = [];
            for (let sib = cur.nextSibling; sib; ) {
              const next = sib.nextSibling;
              afterBreak.push(sib);
              sib = next;
            }
          } else {
            ({ sameLine, afterBreak, broken } = splitSiblingsAtBreak(cur.nextSibling));
            if (broken) hitBreak = true;
          }
          cur = cur.parentElement;
        }
        item.append(wrapped, ...sameLine);
        if (!rest && !item.textContent.length && !item.querySelector('br,img')) node.after(document.createElement('br'));
        directBlock.after(ul);
        appendTrailingBlock(ul, directBlock.tagName, [...afterNodes, ...afterBreak]);
      }
    } else {
      let branch = node;
      while (branch.parentElement && branch.parentElement !== container) branch = branch.parentElement;
      const prevBr = branch.previousSibling?.nodeName === 'BR' ? branch.previousSibling : null;
      if (prevBr) prevBr.remove();
      node.textContent = rest;
      const inlineTail = [];
      let trailingBr = null;
      for (let sib = branch.nextSibling; sib; sib = sib.nextSibling) {
        if (sib.nodeType === Node.ELEMENT_NODE && sib.tagName === 'BR') {
          trailingBr = sib;
          break;
        }
        if (sib.nodeType === Node.ELEMENT_NODE && blockTags.has(sib.tagName)) break;
        inlineTail.push(sib);
      }
      if (trailingBr?.nextSibling) trailingBr.remove();
      branch.before(ul);
      item.append(branch, ...inlineTail);
      if (!rest && !item.textContent.length && !item.querySelector('br,img')) node.after(document.createElement('br'));
    }
    const newRange = document.createRange();
    newRange.setStart(item.contains(node) ? node : item, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
  }
  editCallback();
}

function resolveChecklistLi(container, sel) {
  if (!sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) {
    const start = range.startContainer;
    const direct = (start?.nodeType === Node.TEXT_NODE ? start.parentElement : start)?.closest?.('li[data-done]');
    return direct && container.contains(direct) ? direct : null;
  }
  const candidates = [range.startContainer, sel.anchorNode, sel.focusNode].filter(Boolean);
  for (const node of candidates) {
    const direct = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('li[data-done]');
    if (direct && container.contains(direct)) return direct;
  }
  const anchor = range.startContainer;
  const offset = range.startOffset;
  if (anchor.nodeName === 'UL' && container.contains(anchor)) {
    const candidate = anchor.childNodes[Math.max(0, offset - 1)] || anchor.lastElementChild;
    if (candidate?.matches?.('li[data-done]')) return candidate;
  }
  if (anchor === container && offset > 0) {
    const prev = container.childNodes[offset - 1];
    if (prev?.nodeName === 'UL' && prev.lastElementChild?.matches?.('li[data-done]')) {
      return prev.lastElementChild;
    }
  }
  return null;
}

function repairSplitChecklist(container, inputEvent) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return;
  const anchor = sel.getRangeAt(0).startContainer;
  const anchorEl = anchor.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
  if (anchorEl?.hasAttribute?.('data-exit-check') && anchorEl.textContent.trim()) {
    anchorEl.removeAttribute('data-exit-check');
  }
  const block = anchorEl?.closest?.('div, p');
  if (!block || block.parentElement !== container || block.hasAttribute('data-exit-check')) return;
  const prev = block.previousElementSibling;
  if (prev?.nodeName !== 'UL' || !prev.lastElementChild?.matches?.('li[data-done]')) return;
  if (inputEvent?.inputType !== 'insertParagraph') return;
  const nextLi = document.createElement('li');
  nextLi.setAttribute('data-done', 'false');
  while (block.firstChild) nextLi.append(block.firstChild);
  if (!nextLi.firstChild) nextLi.append(document.createElement('br'));
  prev.append(nextLi);
  block.remove();
  const nextRange = document.createRange();
  nextRange.setStart(nextLi, 0);
  nextRange.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nextRange);
}

function handleChecklistEnter(event, container, editCallback) {
  if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey || event.isComposing || event.keyCode === 229) return false;
  const sel = window.getSelection();
  if (!sel?.rangeCount) return false;
  const range = sel.getRangeAt(0);
  const anchor = range.startContainer;
  let li = resolveChecklistLi(container, sel);
  if (!li && container.contains(anchor)) {
    const anchorEl = anchor.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
    const forbidden = anchorEl?.closest?.('li,pre,blockquote');
    if (!forbidden || !container.contains(forbidden)) {
      let topBlock = anchorEl;
      while (topBlock && topBlock !== container && topBlock.parentElement !== container) {
        topBlock = topBlock.parentElement;
      }
      const directBlock = topBlock && topBlock.parentElement === container && /^(DIV|P)$/.test(topBlock.tagName) ? topBlock : null;
      const scope = directBlock || container;
      if (range.collapsed || scope.contains(range.endContainer)) {
        let branch = anchor === scope
          ? (scope.childNodes[range.startOffset] || scope.childNodes[range.startOffset - 1] || null)
          : anchor;
        while (branch && branch.parentNode !== scope) branch = branch.parentNode;
        const isLineBreak = n => n?.nodeType === Node.ELEMENT_NODE && (n.tagName === 'BR' || blockTags.has(n.tagName));
        if (branch && !isLineBreak(branch)) {
          let lineFirst = branch;
          while (lineFirst.previousSibling && !isLineBreak(lineFirst.previousSibling)) {
            lineFirst = lineFirst.previousSibling;
          }
          const lineNodes = [];
          for (let cur = lineFirst; cur && !isLineBreak(cur); cur = cur.nextSibling) {
            lineNodes.push(cur);
          }
          const endInLine = range.collapsed || lineNodes.some(n => n === range.endContainer || n.contains?.(range.endContainer));
          const lineText = lineNodes.map(n => n.textContent).join('');
          const lineMatch = endInLine ? lineText.match(checklistLineRe) : null;
          if (lineMatch) {
            event.preventDefault();
            event.stopImmediatePropagation?.();
            const prefixLen = lineText.match(/^\s*[-*]\s*\[[ xX✓]\]\s+/)?.[0].length || 0;
            const prevBr = lineFirst.previousSibling?.nodeName === 'BR' ? lineFirst.previousSibling : null;
            const lastLineNode = lineNodes.at(-1);
            const afterBreak = directBlock ? splitSiblingsAtBreak(lastLineNode.nextSibling).afterBreak : [];
            const trailingBr = !directBlock && lastLineNode.nextSibling?.nodeName === 'BR' ? lastLineNode.nextSibling : null;
            const ul = document.createElement('ul');
            li = document.createElement('li');
            li.setAttribute('data-done', lineMatch[2] === ' ' ? 'false' : 'true');
            const nextLi = document.createElement('li');
            nextLi.setAttribute('data-done', 'false');
            const preCursorRange = document.createRange();
            preCursorRange.setStartBefore(lineFirst);
            preCursorRange.setEnd(range.startContainer, range.startOffset);
            const cursorOffset = preCursorRange.toString().length;
            if (cursorOffset >= prefixLen) {
              if (!range.collapsed) range.deleteContents();
              const tailRange = document.createRange();
              tailRange.setStart(range.startContainer, range.startOffset);
              tailRange.setEndAfter(lastLineNode);
              const tailFrag = tailRange.extractContents();
              if (tailFrag.textContent.length || tailFrag.querySelector?.('img')) nextLi.append(tailFrag);
            }
            if (!directBlock) lineFirst.before(ul);
            for (const part of lineNodes) {
              if (part.parentNode === scope) li.append(part);
            }
            if (prefixLen > 0) stripLeadingChars(li, prefixLen);
            while (li.firstChild?.nodeType === Node.ELEMENT_NODE && !li.firstChild.textContent && !li.firstChild.querySelector('img,br')) {
              li.firstChild.remove();
            }
            if (!li.textContent.length && !li.querySelector('img')) li.append(document.createElement('br'));
            if (!nextLi.firstChild) nextLi.append(document.createElement('br'));
            ul.append(li, nextLi);
            if (directBlock) {
              if (prevBr) prevBr.remove();
              const hasBefore = [...directBlock.childNodes].some(n => n.nodeType !== Node.TEXT_NODE || n.textContent.length > 0);
              if (hasBefore) directBlock.after(ul);
              else directBlock.replaceWith(ul);
              appendTrailingBlock(ul, directBlock.tagName, afterBreak);
            } else {
              if (prevBr) prevBr.remove();
              if (trailingBr?.nextSibling) trailingBr.remove();
            }
            const nextRange = document.createRange();
            nextRange.setStart(nextLi, 0);
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            editCallback();
            return true;
          }
        }
      }
    }
  }
  if (!li || !container.contains(li)) return false;
  event.preventDefault();
  event.stopImmediatePropagation?.();
  const isEmpty = !li.textContent.trim() && !li.querySelector('img');
  if (range.collapsed && isEmpty) {
    const ul = li.parentElement;
    const div = document.createElement('div');
    div.dataset.exitCheck = '1';
    div.append(document.createElement('br'));
    const trailing = [];
    for (let sib = li.nextElementSibling; sib; sib = sib.nextElementSibling) trailing.push(sib);
    li.remove();
    if (!ul.children.length) {
      ul.replaceWith(div);
    } else if (trailing.length) {
      const restUl = document.createElement('ul');
      for (const item of trailing) restUl.append(item);
      if (!ul.children.length) ul.replaceWith(div, restUl);
      else ul.after(div, restUl);
    } else {
      ul.after(div);
    }
    const nextRange = document.createRange();
    nextRange.setStart(div, 0);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    editCallback();
    return true;
  }
  const nextLi = document.createElement('li');
  nextLi.setAttribute('data-done', 'false');
  if (li.contains(range.endContainer)) {
    if (!range.collapsed) range.deleteContents();
    const tailRange = document.createRange();
    tailRange.setStart(range.endContainer, range.endOffset);
    tailRange.setEnd(li, li.childNodes.length);
    const tailFrag = tailRange.extractContents();
    if (tailFrag.textContent.length || tailFrag.querySelector?.('img')) nextLi.append(tailFrag);
  } else if (!range.collapsed) {
    const endEl = range.endContainer.nodeType === Node.TEXT_NODE ? range.endContainer.parentElement : range.endContainer;
    let endBlock = endEl?.closest?.('li') || null;
    if (!endBlock || !container.contains(endBlock)) {
      let cur = endEl;
      while (cur && cur !== container && cur.parentElement !== container) cur = cur.parentElement;
      endBlock = cur && cur.parentElement === container && /^(DIV|P)$/.test(cur.tagName) ? cur : null;
    }
    if (!li.contains(range.startContainer)) range.setStart(li, 0);
    range.deleteContents();
    if (endBlock && endBlock !== li && container.contains(endBlock)) {
      if (endBlock.textContent.length || endBlock.querySelector?.('img')) {
        while (endBlock.firstChild) nextLi.append(endBlock.firstChild);
      }
      const endParent = endBlock.parentElement;
      endBlock.remove();
      if (endParent && endParent !== container && /^(UL|OL|DIV|P)$/.test(endParent.tagName) && !endParent.childNodes.length) {
        endParent.remove();
      }
    }
  }
  if (!li.textContent.length && !li.querySelector('img')) li.append(document.createElement('br'));
  if (!nextLi.firstChild) nextLi.append(document.createElement('br'));
  li.after(nextLi);
  const nextRange = document.createRange();
  nextRange.setStart(nextLi, 0);
  nextRange.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nextRange);
  editCallback();
  return true;
}

function handleChecklistClickInEditor(event, container, editCallback) {
  const li = event.target.closest?.('li[data-done]');
  if (!li || !container.contains(li)) return;
  const rect = li.getBoundingClientRect();
  const scale = container.closest('#world') ? camera.scale : 1;
  if (event.clientX - rect.left <= 22 * scale) {
    event.preventDefault();
    li.setAttribute('data-done', li.getAttribute('data-done') === 'true' ? 'false' : 'true');
    editCallback();
  }
}

function syncInline() {
  if (!inlineEdit) return;
  const { node, isNew, parent, titleInput, bodyEditor } = inlineEdit;
  const title = titleInput.value;
  const { text: body, html: richBody } = inlineEdit.bodyChanged
    ? richContent(bodyEditor.innerHTML)
    : { text: node.body, html: node.richBody };
  inlineEdit.bodyChanged = false;
  bodyEditor.dataset.empty = String(!richBody && !body.trim());
  if (isNew && !title.trim() && !body.trim() && !richBody) return;
  if (node.title === title && node.body === body && node.richBody === richBody && node.tone === inlineEdit.tone) return;
  if (!inlineEdit.checkpointed) {
    checkpoint();
    inlineEdit.checkpointed = true;
    const { past, future } = selectedBoardHistory();
    controls.undo.disabled = !past.length;
    controls.redo.disabled = !future.length;
  }
  Object.assign(node, { title, body, tone: inlineEdit.tone });
  if (richBody) node.richBody = richBody;
  else delete node.richBody;
  if (isNew) {
    board().nodes.push(node);
    if (parent && nodeBy(parent.id)) {
      addEdge(parent.id, node.id, 'branch');
      if (!CanvasViews.isFocused()) board().settings.folded = board().settings.folded.filter(id => id !== parent.id);
    }
    inlineEdit.isNew = false;
    selection = { kind: 'cards', ids: new Set([node.id]) };
    if (CanvasViews.ensureVisible([node.id])) render();
    else {
      hierarchy = CanvasLayout.tree(board().nodes, board().edges);
      renderEdges();
      renderSelection();
      CanvasInspector?.refresh?.();
      if (!CanvasViews?.isDragging?.()) CanvasViews?.refresh?.();
    }
  } else {
    CanvasInspector?.refresh?.();
  }
  queueSave();
}

function finishInline(options = {}) {
  const active = inlineEdit;
  if (!active) return;
  active.clearSuppress?.();
  active.cleanupTonePopover?.();
  syncInline();
  inlineEdit = null;
  active.element.classList.remove('is-editing');
  active.element.style.width = '';
  active.element.style.minWidth = '';
  active.element.style.maxWidth = '';
  active.toolbar.remove();
  active.titleInput.remove();
  active.bodyEditor.remove();
  active.hint.remove();
  const view = cardIndex.get(active.node.id);
  if (view) view.size = null;
  if (active.isNew) {
    cardSizes.unobserve(active.element);
    active.element.remove();
    cardIndex.delete(active.node.id);
    if (!options.keepFocus) focusCanvas();
    render();
    return;
  }
  if (!options.keepFocus) focusCanvas();
  render();
  save();
}

function cancelInline() {
  const active = inlineEdit;
  if (!active) return;
  active.clearSuppress?.();
  if (active.isNew) {
    active.cleanupTonePopover?.();
    inlineEdit = null;
    cardSizes.unobserve(active.element);
    active.element.remove();
    cardIndex.delete(active.node.id);
    render();
    focusCanvas();
    return;
  }
  finishInline();
}

function openInline(node, { isNew = false, parent = null, focusBody = false, triggerKey = null } = {}) {
  if (!node || (!isNew && !board().nodes.includes(node))) return;
  if (inlineEdit?.node.id === node.id) {
    (focusBody ? inlineEdit.bodyEditor : inlineEdit.titleInput).focus({ preventScroll: true });
    return;
  }
  if (inlineEdit) finishInline({ keepFocus: true });
  dismissIdleTip();
  closePopover();
  closeSelectionSubPopovers();
  closeSourcePopover();
  closeContextMenu();
  hideGlancePreview();
  if (isNew) {
    selection = noSelection();
    if (!board().nodes.includes(node) && !cardIndex.has(node.id)) {
      const createdView = createCardView(node.id);
      createdView.element.dataset.tone = node.tone;
      createdView.element.dataset.depth = parent ? String(Math.min((nodeDepths.get(parent.id) ?? 0) + 1, 3)) : '0';
      createdView.element.dataset.profile = 'note';
      placeCard(createdView.element, node);
    }
  } else {
    selection = { kind: 'cards', ids: new Set([node.id]) };
  }
  const view = cardIndex.get(node.id);
  if (!view) return openNote(node, isNew, parent);
  const placed = positionedNode(node);
  if (camera.scale < 0.68) animateCamera({ x: placed.x + placed.w / 2, y: placed.y + placed.h / 2, scale: 0.85 }, { duration: 240 });
  else reveal(node);

  if (isNew) {
    view.element.style.width = node.w + 'px';
    view.element.style.maxWidth = 'none';
  } else {
    const rect = cardRect(node);
    const prof = view.element.dataset.profile;
    if (prof === 'title' || prof === 'empty') {
      view.element.style.width = '';
      view.element.style.minWidth = Math.max(rect.w, 220) + 'px';
    } else {
      view.element.style.width = rect.w + 'px';
      view.element.style.maxWidth = 'none';
    }
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'inline-toolbar';
  const toneWrap = document.createElement('div');
  toneWrap.className = 'inline-tone-wrap';
  const toneBtn = document.createElement('button');
  toneBtn.type = 'button';
  toneBtn.className = 'tone-trigger';
  toneBtn.title = '切换卡片类型';
  toneBtn.setAttribute('aria-haspopup', 'menu');
  toneBtn.setAttribute('aria-expanded', 'false');
  const toneSwatch = createToneSwatch(node.tone);
  const toneLabel = document.createElement('span');
  toneLabel.className = 'tone-trigger-label';
  const toneChevron = document.createElement('span');
  toneChevron.innerHTML = '<svg class="icon chevron" aria-hidden="true"><use href="#i-chevron"/></svg>';
  toneBtn.append(toneSwatch, toneLabel, toneChevron.firstElementChild);

  const inlineTonePopover = document.createElement('div');
  inlineTonePopover.className = 'inline-tone-popover';
  inlineTonePopover.setAttribute('role', 'menu');
  inlineTonePopover.setAttribute('aria-label', '切换卡片类型');
  inlineTonePopover.hidden = true;
  const inlineToneTitle = document.createElement('div');
  inlineToneTitle.className = 'menu-title';
  inlineToneTitle.textContent = '卡片类型';

  const paintInlineTone = toneId => {
    const label = toneSpecBy.get(toneId)?.label || '想法';
    toneSwatch.dataset.tone = toneId;
    toneLabel.textContent = label;
    toneBtn.dataset.tone = toneId;
    toneBtn.setAttribute('aria-label', '切换卡片类型 · 当前：' + label);
    for (const opt of inlineTonePopover.querySelectorAll('[data-tone-option]')) {
      opt.setAttribute('aria-checked', String(opt.dataset.toneOption === toneId));
    }
  };

  const closeTonePopover = () => {
    if (inlineTonePopover.hidden) return;
    const hadFocus = inlineTonePopover.contains(document.activeElement);
    inlineTonePopover.hidden = true;
    inlineTonePopover.classList.remove('is-below');
    toneBtn.setAttribute('aria-expanded', 'false');
    if (hadFocus) toneBtn.focus({ preventScroll: true });
  };

  const inlineToneOptions = toneSpecs.map(spec => {
    const opt = createToneOption(spec, { showShortcut: false, checked: spec.id === node.tone });
    opt.addEventListener('click', () => {
      if (!inlineEdit) return;
      inlineEdit.tone = spec.id;
      view.element.dataset.tone = spec.id;
      paintInlineTone(spec.id);
      closeTonePopover();
      syncInline();
    });
    return opt;
  });
  inlineTonePopover.append(inlineToneTitle, ...inlineToneOptions);
  paintInlineTone(node.tone);

  const positionInlineTonePopover = () => {
    if (inlineTonePopover.hidden) return;
    const anchorRect = toneBtn.getBoundingClientRect();
    const topMin = chromeTopLimit();
    const maxH = Math.max(80, Math.floor(window.innerHeight - topMin - 16));
    inlineTonePopover.style.maxHeight = maxH + 'px';
    const popW = inlineTonePopover.offsetWidth || 236;
    const popH = inlineTonePopover.offsetHeight || Math.min(220, maxH);
    const left = clamp(anchorRect.left + anchorRect.width / 2 - popW / 2, 16, Math.max(16, window.innerWidth - popW - 16));
    const above = anchorRect.top - popH - 8;
    const below = anchorRect.bottom + 8;
    const preferAbove = above >= topMin;
    const top = preferAbove ? above : clamp(below, topMin, Math.max(topMin, window.innerHeight - popH - 16));
    inlineTonePopover.classList.toggle('is-below', !preferAbove);
    inlineTonePopover.style.left = Math.round(left) + 'px';
    inlineTonePopover.style.top = Math.round(top) + 'px';
  };

  toneBtn.addEventListener('mousedown', e => e.preventDefault());
  inlineTonePopover.addEventListener('mousedown', e => e.preventDefault());
  toneBtn.addEventListener('click', () => {
    if (!inlineTonePopover.hidden) {
      closeTonePopover();
      return;
    }
    inlineTonePopover.hidden = false;
    toneBtn.setAttribute('aria-expanded', 'true');
    positionInlineTonePopover();
  });
  toneWrap.append(toneBtn);
  ($('.stage') || document.body).append(inlineTonePopover);

  const onElementInteract = e => {
    if (!toneWrap.contains(e.target) && !inlineTonePopover.contains(e.target)) closeTonePopover();
  };
  view.element.addEventListener('pointerdown', onElementInteract);
  view.element.addEventListener('click', onElementInteract);

  const mkFmtBtn = (label, title, onClick, inner) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-btn';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = inner || label;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', onClick);
    return b;
  };
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.className = 'inline-title';
  titleInput.placeholder = parent ? '子分支标题（Tab 继续建子卡，Enter 确认）' : '输入标题…';
  titleInput.value = node.title;
  const bodyEditor = document.createElement('div');
  bodyEditor.className = 'inline-body flow-text';
  bodyEditor.contentEditable = 'true';
  bodyEditor.setAttribute('role', 'textbox');
  bodyEditor.setAttribute('aria-multiline', 'true');
  bodyEditor.dataset.placeholder = '补充细节，输入 - [ ] 自动变待办…';
  bodyEditor.replaceChildren(node.richBody ? richFragment(node.richBody) : plainFragment(node.body));
  bodyEditor.dataset.empty = String(!node.richBody && !node.body.trim());
  const hint = document.createElement('div');
  hint.className = 'inline-hint';
  hint.innerHTML = '<span><kbd>Tab</kbd> 下一级 · <kbd>⇧Enter</kbd> 正文</span><span><kbd>Esc</kbd> 完成</span>';

  const editInlineBody = () => {
    if (!inlineEdit) return;
    inlineEdit.bodyChanged = true;
    syncInline();
  };

  toolbar.append(
    toneWrap,
    Object.assign(document.createElement('span'), { className: 'separator' }),
    mkFmtBtn('B', '加粗', () => { bodyEditor.focus(); document.execCommand('bold'); editInlineBody(); }, '<strong>B</strong>'),
    mkFmtBtn('列表', '项目符号', () => { bodyEditor.focus(); document.execCommand('insertUnorderedList'); editInlineBody(); }, icon('bullets')),
    mkFmtBtn('待办', '待办清单 (- [ ])', () => { bodyEditor.focus(); toggleChecklistCommand(bodyEditor, editInlineBody); }, icon('checklist')),
    Object.assign(document.createElement('span'), { className: 'separator' }),
    mkFmtBtn('大窗', '打开大窗富文本 / 插图编辑', () => {
      syncInline();
      const targetNode = inlineEdit.node;
      const wasNew = inlineEdit.isNew;
      const targetParent = inlineEdit.parent;
      targetNode.tone = inlineEdit.tone;
      finishInline({ keepFocus: true });
      openNote(targetNode, wasNew, targetParent);
    }, icon('expand'))
  );

  view.element.classList.add('is-editing');
  view.title.after(titleInput);
  view.body.after(bodyEditor);
  view.element.append(toolbar, hint);

  inlineEdit = {
    node, isNew, parent, tone: node.tone, element: view.element,
    toolbar, titleInput, bodyEditor, hint, tonePopover: inlineTonePopover,
    checkpointed: false, bodyChanged: false,
    clearSuppress: null,
    toneMenuOpen: () => !inlineTonePopover.hidden,
    closeTonePopover,
    positionTonePopover: positionInlineTonePopover,
    cleanupTonePopover: () => {
      closeTonePopover();
      inlineTonePopover.remove();
      view.element.removeEventListener('pointerdown', onElementInteract);
      view.element.removeEventListener('click', onElementInteract);
    },
  };
  renderSelection();
  CanvasInspector?.refresh?.();
  if (!CanvasViews?.isDragging?.()) CanvasViews?.refresh?.();

  let suppressKey = triggerKey ? triggerKey.toLowerCase() : null;
  const initialTitleValue = node.title;
  let clearSuppress = () => { suppressKey = null; };
  if (suppressKey) {
    let timer = 0;
    clearSuppress = () => {
      suppressKey = null;
      clearTimeout(timer);
      window.removeEventListener('keyup', clearSuppress, true);
    };
    inlineEdit.clearSuppress = clearSuppress;
    window.addEventListener('keyup', clearSuppress, true);
    timer = setTimeout(clearSuppress, 300);
    titleInput.addEventListener('beforeinput', e => {
      if (suppressKey && e.inputType === 'insertText' && e.data?.toLowerCase() === suppressKey) {
        clearSuppress();
        e.preventDefault();
      }
    });
  }

  titleInput.addEventListener('input', e => {
    if (suppressKey && (titleInput.value.toLowerCase() === suppressKey ||
        titleInput.value.toLowerCase() === (initialTitleValue + suppressKey).toLowerCase())) {
      clearSuppress();
      titleInput.value = initialTitleValue;
      if (!isNew) titleInput.select();
      return;
    }
    if (!e.isComposing) syncInline();
  });
  titleInput.addEventListener('compositionend', syncInline);
  titleInput.addEventListener('keydown', e => {
    if (suppressKey && !e.repeat) clearSuppress();
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') return;
    e.stopPropagation();
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      if (inlineEdit?.isNew && !titleInput.value.trim() && !bodyEditor.textContent.trim() && !bodyEditor.querySelector('img')) return;
      const currentNode = node;
      finishInline({ keepFocus: true });
      if (!nodeBy(currentNode.id)) return;
      openInline(blankCard(null, currentNode), { isNew: true, parent: currentNode });
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      bodyEditor.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      bodyEditor.focus();
    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      finishInline();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!inlineTonePopover.hidden) {
        closeTonePopover();
        return;
      }
      cancelInline();
    }
  });

  bodyEditor.addEventListener('input', e => {
    if (e.isComposing) return;
    repairSplitChecklist(bodyEditor, e);
    maybeConvertChecklistShortcut(bodyEditor, editInlineBody);
    editInlineBody();
  });
  bodyEditor.addEventListener('compositionend', editInlineBody);
  bodyEditor.addEventListener('click', e => handleChecklistClickInEditor(e, bodyEditor, editInlineBody));
  bodyEditor.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') return;
    e.stopPropagation();
    if (handleChecklistEnter(e, bodyEditor, editInlineBody)) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      finishInline();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!inlineTonePopover.hidden) {
        closeTonePopover();
        return;
      }
      cancelInline();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      if (inlineEdit?.isNew && !titleInput.value.trim() && !bodyEditor.textContent.trim() && !bodyEditor.querySelector('img')) return;
      const currentNode = node;
      finishInline({ keepFocus: true });
      if (!nodeBy(currentNode.id)) return;
      openInline(blankCard(null, currentNode), { isNew: true, parent: currentNode });
    }
  });
  bodyEditor.addEventListener('paste', e => {
    const transfer = e.clipboardData;
    if (!transfer) return;
    const files = [...transfer.files];
    if (files.length) {
      e.preventDefault();
      const targetNode = node;
      const wasNew = inlineEdit.isNew;
      const targetParent = inlineEdit.parent;
      targetNode.tone = inlineEdit.tone;
      finishInline({ keepFocus: true });
      openNote(targetNode, wasNew, targetParent);
      void addPictures(files);
      return;
    }
    e.preventDefault();
    const text = transfer.getData('text/plain');
    if (text) {
      const lines = text.split(/\r?\n/);
      const sel = window.getSelection();
      const anchorEl = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
      const activeLi = anchorEl?.closest?.('li');
      const inList = activeLi && bodyEditor.contains(activeLi);
      if (lines.length === 1 && !checklistLineRe.test(lines[0])) {
        document.execCommand('insertText', false, lines[0]);
      } else if (inList) {
        const isChecklist = activeLi.hasAttribute('data-done');
        const stripCheck = line => {
          const match = line.match(checklistLineRe);
          return {
            done: match ? match[2] !== ' ' : false,
            content: match ? line.replace(/^\s*[-*]\s*\[[ xX✓]\]\s+/, '') : line,
          };
        };
        const first = stripCheck(lines[0]);
        if (first.content) document.execCommand('insertText', false, first.content);
        let cursorLi = activeLi;
        for (let i = 1; i < lines.length; i++) {
          const parsed = stripCheck(lines[i]);
          const nextLi = document.createElement('li');
          if (isChecklist) nextLi.setAttribute('data-done', String(parsed.done));
          if (parsed.content) nextLi.textContent = parsed.content;
          else nextLi.append(document.createElement('br'));
          cursorLi.after(nextLi);
          cursorLi = nextLi;
        }
        if (sel && cursorLi !== activeLi) {
          const range = document.createRange();
          range.selectNodeContents(cursorLi);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } else {
        const fragment = plainFragment(text);
        const temp = document.createElement('div');
        temp.append(fragment);
        document.execCommand('insertHTML', false, temp.innerHTML);
      }
      editInlineBody();
    }
  });

  if (focusBody) bodyEditor.focus({ preventScroll: true });
  else {
    titleInput.focus({ preventScroll: true });
    if (!isNew) titleInput.select();
  }
}

function addBranch(sibling = false) {
  const node = chosenCard();
  if (!node) return;
  const parentId = sibling ? hierarchy?.parent.get(node.id) : node.id;
  const parent = parentId ? nodeBy(parentId) : null;
  openInline(blankCard(null, parent, sibling ? node : null), { isNew: true, parent });
}

function editSelection({ triggerKey = null } = {}) {
  const note = chosenCard();
  const edge = chosenEdge();
  if (note) openInline(note, { triggerKey });
  if (edge) openText('edge', edge.label, edge.id, triggerKey);
}

function duplicateSelected() {
  const selected = new Set(noteIds());
  const originals = board().nodes.filter(node => selected.has(node.id));
  if (!originals.length) return;
  checkpoint();
  const box = boundsOf(originals, CanvasViews.isFocused() ? null : activePositions());
  const place = freePosition(box.right + 44, box.top, box.w, box.h);
  const ids = new Map(originals.map(node => [node.id, CanvasData.uid()]));
  const copied = originals.map(node => {
    const clone = structuredClone(node);
    delete clone.subBoardId;
    return {
      ...clone, id: ids.get(node.id), x: coordinate(node.x + place.x - box.left), y: coordinate(node.y + place.y - box.top),
    };
  });
  const links = board().edges
    .filter(edge => ids.has(edge.from) && ids.has(edge.to))
    .map(edge => ({ ...structuredClone(edge), id: CanvasData.uid(), from: ids.get(edge.from), to: ids.get(edge.to) }));
  board().nodes.push(...copied);
  board().edges.push(...links);
  CanvasViews.ensureVisible([...ids.values()]);
  selection = { kind: 'cards', ids: new Set(ids.values()) };
  reveal(copied[0]);
  render();
  save();
  focusCanvas();
}

function removeSelected() {
  const ids = new Set(noteIds());
  const edge = chosenEdge();
  if (!ids.size && !edge) return;
  closeContextMenu();
  hoveredCardId = null;
  hideGlancePreview();
  checkpoint();
  board().nodes = board().nodes.filter(node => !ids.has(node.id));
  board().edges = board().edges.filter(link => link.id !== edge?.id && !ids.has(link.from) && !ids.has(link.to));
  const settings = board().settings;
  settings.folded = settings.folded.filter(id => !ids.has(id));
  for (const frame of settings.frames) frame.members = frame.members.filter(id => !ids.has(id));
  settings.frames = settings.frames.filter(frame => frame.members.length || frame.box);
  if (ids.has(settings.layout.rootId)) settings.layout.rootId = null;
  setSelected([]);
  if (!board().nodes.length) fitView();
  render();
  save();
  focusCanvas();
}

function openText(kind, initial = '', id = null, triggerKey = null) {
  closePopover();
  hideGlancePreview();
  textDialog._resetImeGuard?.();
  modalText = { kind, id };
  const wording = {
    'board-new': ['新建空白画布', '画布名称', '给这张画布起个名字'],
    'board-rename': ['重命名画布', '画布名称', '给这张画布起个名字'],
    edge: ['编辑连线', '连线说明', '如「支持」「下一步」「待验证」'],
  };
  const [heading, label, placeholder] = wording[kind];
  $('#text-heading').textContent = heading;
  $('#text-label').textContent = label;
  textField.placeholder = placeholder;
  textField.required = kind !== 'edge';
  textField.setCustomValidity('');
  textField.value = initial;
  textDialog.showModal();
  textField.select();
  if (triggerKey) {
    const target = triggerKey.toLowerCase();
    let timer = 0;
    const onBeforeInput = e => {
      if (e.inputType === 'insertText' && e.data?.toLowerCase() === target) {
        cleanup();
        e.preventDefault();
      }
    };
    const onKeyDown = e => { if (!e.repeat) cleanup(); };
    const cleanup = () => {
      clearTimeout(timer);
      textField.removeEventListener('beforeinput', onBeforeInput);
      textField.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', cleanup, true);
      textDialog.removeEventListener('close', cleanup);
    };
    textField.addEventListener('beforeinput', onBeforeInput);
    textField.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', cleanup, true);
    textDialog.addEventListener('close', cleanup);
    timer = setTimeout(cleanup, 300);
  }
}

function activateBoardInPlace(id) {
  if (inlineEdit) finishInline({ keepFocus: true });
  cancelCameraAnimation();
  cancelPositionAnimation();
  closeContextMenu();
  closeSelectionSubPopovers();
  hoveredCardId = null;
  hideGlancePreview();
  if (gesture) cancelGesture();
  if (layoutDraft) cancelLayout();
  CanvasViews.reset();
  CanvasViews.close();
  CanvasInspector.close();
  closePopover();
  closeSourcePopover();
  workspace.activeId = id;
  if (typeof CanvasOrg !== 'undefined') CanvasOrg.recordRecent(id);
  selection = noSelection();
  worldZoom = 1;
  world.style.zoom = '';
  render();
  setMode('select');
  showBoardView();
  save();
}

function switchBoard(id) {
  if (typeof CanvasLibrary !== 'undefined' && CanvasLibrary.isOpen()) CanvasLibrary.close();
  activateBoardInPlace(id);
  focusCanvas();
}

function commitText() {
  if (!modalText) return;
  const { kind, id } = modalText;
  const text = textField.value.trim();
  if (kind !== 'edge' && !text) {
    textField.setCustomValidity('请输入画布名称');
    textField.reportValidity();
    return;
  }
  textDialog.close();
  if (kind === 'board-new') {
    const next = CanvasData.makeBoard(text);
    if (id) next.settings.groupId = id;
    next.settings.lastOpenedAt = Date.now();
    workspace.boards.push(next);
    invalidateCrossBoardUndo();
    switchBoard(next.id);
    return;
  }
  if (kind === 'board-rename') {
    const target = (id ? workspace.boards.find(item => item.id === id) : null) || board();
    if (target && target.name !== text) {
      if (target.id === workspace.activeId) checkpoint();
      else invalidateCrossBoardUndo();
      target.name = text;
      if (target.settings) target.settings.lastOpenedAt = Date.now();
      render();
      save();
    }
    if (typeof CanvasLibrary !== 'undefined' && CanvasLibrary.isOpen()) CanvasLibrary.restoreFocus();
    else focusCanvas();
    return;
  }
  if (kind === 'edge' && edgeBy(id)?.label !== text) {
    checkpoint();
    edgeBy(id).label = text;
  }
  render();
  save();
  focusCanvas();
}

function deleteBoard(targetId = null) {
  if (workspace.boards.length <= 1) return;
  const id = typeof targetId === 'string' ? targetId : board().id;
  const target = workspace.boards.find(item => item.id === id);
  if (!target) return;
  closePopover();
  if (!confirm('删除「' + target.name + '」及其中的卡片和连线？')) return;
  const deletedId = target.id;
  const wasActive = deletedId === workspace.activeId;
  const fallbackParent = target.settings?.parentId || null;
  const index = workspace.boards.indexOf(target);
  workspace.boards.splice(index, 1);
  for (const item of workspace.boards) {
    if (item.settings.parentId === deletedId) item.settings.parentId = fallbackParent === item.id ? null : fallbackParent;
    for (const node of item.nodes) {
      if (node.subBoardId === deletedId) delete node.subBoardId;
    }
  }
  history.delete(deletedId);
  scrubDeletedBoardFromHistory(deletedId, fallbackParent);
  invalidateCrossBoardUndo();
  if (typeof CanvasOrg !== 'undefined') CanvasOrg.forgetBoard(deletedId);
  if (typeof CanvasLibrary !== 'undefined') CanvasLibrary.forgetBoard(deletedId);
  const remainingActive = workspace.boards.filter(item => !item.settings?.archived);
  if (wasActive) {
    const fallback = remainingActive[0] || workspace.boards[Math.min(index, workspace.boards.length - 1)];
    if (fallback.settings?.archived) fallback.settings.archived = false;
    if (typeof CanvasLibrary !== 'undefined' && CanvasLibrary.isOpen()) {
      activateBoardInPlace(fallback.id);
    } else {
      switchBoard(fallback.id);
    }
  } else {
    if (!remainingActive.length && workspace.boards[0]?.settings) {
      workspace.boards[0].settings.archived = false;
    }
    render();
    save();
  }
  toast('已删除画布');
}

const popovers = {
  boards: { panel: $('#board-menu'), toggle: $('#board-toggle') },
  files: { panel: $('#file-menu'), toggle: $('#file-toggle') },
  search: { panel: $('#search-panel'), toggle: $('#search-toggle') },
};

function closePopover() {
  closeSourcePopover();
  $('#palette-backdrop').hidden = true;
  if (!openPopover) return;
  const closingKey = openPopover;
  const { panel, toggle } = popovers[closingKey];
  if (panel.contains(document.activeElement)) document.activeElement.blur?.();
  panel.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  openPopover = null;
  if (closingKey === 'boards' && typeof CanvasBoardMenu !== 'undefined') CanvasBoardMenu.close();
}

function togglePopover(key, forceOpen = false) {
  const previous = openPopover;
  closePopover();
  hideGlancePreview();
  if (previous === key && !forceOpen) return;
  const { panel, toggle } = popovers[key];
  openPopover = key;
  $('#palette-backdrop').hidden = key !== 'search';
  panel.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  if (key === 'boards') CanvasBoardMenu.open();
  if (key === 'search') {
    activeMatch = 0;
    renderResults();
    searchResults.scrollTop = 0;
    searchInput.focus();
    searchInput.select();
  }
}

function selectMatch(index, scroll = false) {
  activeMatch = index;
  [...searchResults.querySelectorAll('[role="option"]')].forEach((option, row) =>
    option.setAttribute('aria-selected', row === index)
  );
  if (index >= 0 && matches[index]) {
    const option = document.getElementById('match-' + index);
    searchInput.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  } else {
    searchInput.removeAttribute('aria-activedescendant');
  }
}

function paletteCommands() {
  const current = board();
  const hasCards = noteIds().length > 0;
  const nonEmpty = current.nodes.length > 0;
  const dark = isDarkHex(current.settings.appearance.background);
  const focusedNow = CanvasViews.isFocused();
  const effectiveFolded = hierarchy ? CanvasViews.effectiveFolded(hierarchy) : new Set(current.settings.folded);
  const currentDetail = CanvasViews.effectiveDetail ? CanvasViews.effectiveDetail() : current.settings.detail;
  return [
    { id: 'exit-focus-all', label: '返回总图', icon: 'back', keys: 'Esc', when: focusedNow, words: 'back exit master overview 总图 返回', run: () => CanvasViews.exitFocus(true) },
    { id: 'new-card', label: '新建卡片', icon: 'plus', keys: 'N', words: 'add create card' },
    { id: 'board-library', label: '打开画布库', icon: 'grid', keys: modKey + '⇧O', words: 'library spaces groups manage 画布库 分组 空间 归档' },
    { id: 'board-new', label: '新建空白画布', icon: 'board', words: 'board canvas new' },
    { id: 'board-pin', label: current.settings?.pinned ? '取消置顶当前画布' : '置顶当前画布', icon: 'star', words: 'pin star favorite 置顶 星标' },
    { id: 'board-archive', label: current.settings?.archived ? '取消归档当前画布' : '归档当前画布', icon: 'archive', when: current.settings?.archived || workspace.boards.filter(item => !item.settings?.archived).length > 1, words: 'archive restore 归档 恢复' },
    { id: 'board-rename', label: '重命名当前画布', icon: 'edit', words: 'rename board 重命名 画布' },
    { id: 'board-delete', label: '删除当前画布', icon: 'trash', when: workspace.boards.length > 1, words: 'delete board 删除 画布' },
    { id: 'auto-arrange', label: '自动整理画布', icon: 'arrange', when: nonEmpty, words: 'auto layout arrange tidy' },
    { id: 'arrange', label: '打开布局面板', icon: 'arrange', when: nonEmpty, words: 'layout' },
    { id: 'fit', label: '查看全图', icon: 'fit', keys: 'F', words: 'fit zoom overview' },
    { id: 'toggle-dark', label: dark ? '切换为浅色外观' : '切换为深色外观', icon: 'theme', words: 'dark light theme 主题 深色 浅色' },
    { id: 'depth-1', label: '展开到 1 层', icon: 'outline', when: nonEmpty, words: 'depth level 1 层级 展开' },
    { id: 'depth-2', label: '展开到 2 层', icon: 'outline', when: nonEmpty, words: 'depth level 2 层级 展开' },
    { id: 'depth-3', label: '展开到 3 层', icon: 'outline', when: nonEmpty, words: 'depth level 3 层级 展开' },
    { id: 'expand-all', label: '展开全部分支', icon: 'expand', keys: modKey + '⇧E', when: nonEmpty && (effectiveFolded.size > 0 || CanvasViews.isAutoDepthActive()), words: 'expand unfold all depth 全展 展开', run: () => CanvasViews.setDepth(Infinity) },
    { id: 'collapse-all', label: '折叠全部分支', icon: 'outline', keys: modKey + '⇧E', when: nonEmpty && Boolean(CanvasViews.canCollapseAll?.()), words: 'collapse fold all depth 全收 折叠 收起', run: () => CanvasViews.collapseAll() },
    { id: 'detail-title', label: '卡片仅显示标题', icon: 'list', when: nonEmpty && currentDetail !== 'title', words: 'detail title compact 标题 紧凑', run: () => CanvasViews.setDetail('title') },
    { id: 'detail-summary', label: '卡片显示摘要', icon: 'view', when: nonEmpty && currentDetail !== 'summary', words: 'detail summary 摘要', run: () => CanvasViews.setDetail('summary') },
    { id: 'detail-full', label: '卡片显示完整正文', icon: 'file', when: nonEmpty && currentDetail !== 'full', words: 'detail full 完整 正文', run: () => CanvasViews.setDetail('full') },
    { id: 'focus-branch', label: '只看选中分支', icon: 'target', when: !!chosenCard(), words: 'focus submap 子脑图 子图' },
    { id: 'outline', label: '打开大纲', icon: 'outline', words: 'outline tree' },
    { id: 'view-options', label: '打开视图与筛选', icon: 'view', words: 'filter view 筛选' },
    { id: 'inspector', label: '打开样式面板', icon: 'style', words: 'style color 颜色' },
    { id: 'toggle-map', label: '显示或隐藏小地图', icon: 'map', keys: 'M', words: 'minimap' },
    { id: 'copy-markdown', label: '复制所选为 Markdown', icon: 'markdown', when: hasCards, words: 'copy markdown ai' },
    { id: 'export-png', label: hasCards ? '导出所选分支为 PNG 图片' : '导出 PNG 图片', icon: 'image', when: nonEmpty, words: 'export png image 图片' },
    { id: 'export-svg', label: hasCards ? '导出所选分支为 SVG 矢量图' : '导出 SVG 矢量图', icon: 'image', when: nonEmpty, words: 'export svg vector 矢量' },
    { id: 'export-markdown', label: hasCards ? '导出所选分支为 Markdown' : '导出 Markdown', icon: 'markdown', when: nonEmpty, words: 'export markdown md' },
    { id: 'export-html', label: '导出可编辑 HTML', icon: 'download', keys: modKey + 'S', words: 'export html save' },
    { id: 'export-json', label: '导出 JSON', icon: 'download', words: 'export json' },
    { id: 'help', label: '打开操作指南', icon: 'help', words: 'help shortcut 快捷键' },
  ].map(cmd => cmd.id.startsWith('depth-') ? { ...cmd, run: () => CanvasViews.setDepth(Number(cmd.id.slice(6))) } : cmd).filter(command => command.when !== false);
}

function appendHighlighted(container, text, query) {
  if (!query) {
    container.textContent = text;
    return;
  }
  const lower = text.toLocaleLowerCase();
  let pos = 0;
  let idx = lower.indexOf(query, pos);
  if (idx < 0) {
    container.textContent = text;
    return;
  }
  while (idx >= 0) {
    if (idx > pos) container.append(text.slice(pos, idx));
    const mark = document.createElement('mark');
    mark.className = 'search-mark';
    mark.textContent = text.slice(idx, idx + query.length);
    container.append(mark);
    pos = idx + query.length;
    idx = lower.indexOf(query, pos);
  }
  if (pos < text.length) container.append(text.slice(pos));
}

function commandRow(command, index, query = '') {
  const element = document.createElement('button');
  element.type = 'button';
  element.id = 'match-' + index;
  element.className = 'search-result is-command';
  element.dataset.match = index;
  element.setAttribute('role', 'option');
  element.innerHTML = icon(command.icon);
  const label = document.createElement('strong');
  appendHighlighted(label, command.label, query);
  element.append(label);
  if (command.keys) {
    const keys = document.createElement('kbd');
    keys.textContent = command.keys;
    element.append(keys);
  }
  return element;
}

function searchSection(text) {
  const heading = document.createElement('div');
  heading.className = 'search-section';
  heading.textContent = text;
  return heading;
}

function renderResults() {
  const raw = searchInput.value.trim();
  const commandOnly = raw.startsWith('>');
  const query = (commandOnly ? raw.slice(1).trim() : raw).toLocaleLowerCase();
  const activeBoard = board();
  const hasQuery = !!query;
  const entries = [];
  const commands = commandOnly || hasQuery ? paletteCommands().filter(command =>
    !query || (command.label + ' ' + (command.words || '')).toLocaleLowerCase().includes(query)) : [];
  if (hasQuery && !commandOnly) {
    for (const item of workspace.boards) {
      if (item.name.toLocaleLowerCase().includes(query)) {
        entries.push({ kind: 'board', board: item, score: item.id === activeBoard.id ? 4 : item.settings?.archived ? 1 : 3 });
      }
    }
  }
  const sourceBoards = commandOnly ? [] : hasQuery ? workspace.boards : [activeBoard];
  for (const item of sourceBoards) {
    const statusMap = new Map(item.settings.statuses.map(s => [s.id, s.name]));
    const tagMap = new Map(item.settings.tags.map(t => [t.id, t.name]));
    for (const node of item.nodes) {
      const statusText = statusMap.get(node.status) || '';
      const tagText = (node.tags || []).map(id => tagMap.get(id) || '').join(' ');
      const sourceText = (node.sources || []).map(s => s.label + ' ' + (s.url || '')).join(' ');
      const haystack = (node.title + '\n' + node.body + '\n' + (node.note || '') + '\n' + sourceText + '\n' + statusText + '\n' + tagText).toLocaleLowerCase();
      if (query && !haystack.includes(query)) continue;
      const inTitle = query && node.title.toLocaleLowerCase().includes(query) ? 2 : 0;
      const inActive = item.id === activeBoard.id ? 1 : 0;
      entries.push({ kind: 'node', board: item, node, score: inTitle + inActive });
    }
  }
  if (query) entries.sort((a, b) => b.score - a.score);
  const commandEntries = commands.slice(0, commandOnly ? 40 : 4).map(command => ({ kind: 'command', command }));
  const contentEntries = entries.slice(0, 60);
  matches = [...commandEntries, ...contentEntries];
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.className = 'search-empty';
    empty.textContent = commandOnly ? '没有匹配的命令' : hasQuery ? '没有找到匹配的画布、卡片或命令' : '当前画布还没有卡片';
    searchResults.replaceChildren(empty);
    searchResults.scrollTop = 0;
    selectMatch(-1);
    return;
  }
  const rows = matches.map((entry, index) => {
    if (entry.kind === 'command') return commandRow(entry.command, index, query);
    const element = document.createElement('button');
    element.type = 'button';
    element.id = 'match-' + index;
    element.className = 'search-result';
    element.dataset.match = index;
    element.setAttribute('role', 'option');
    const head = document.createElement('div');
    head.className = 'search-result-head';
    const title = document.createElement('strong');
    const excerpt = document.createElement('small');
    if (entry.kind === 'board') {
      const group = entry.board.settings?.groupId
        ? (workspace.groups || []).find(item => item.id === entry.board.settings.groupId)
        : null;
      const main = document.createElement('div');
      main.className = 'search-result-main';
      if (group) {
        const dot = document.createElement('span');
        dot.className = 'search-tone-dot';
        dot.style.background = group.color;
        main.append(dot);
      }
      appendHighlighted(title, entry.board.name, query);
      main.append(title);
      head.append(main);
      if (group) {
        const groupBadge = document.createElement('span');
        groupBadge.className = 'search-badge';
        groupBadge.textContent = group.name;
        head.append(groupBadge);
      }
      const badge = document.createElement('span');
      badge.className = 'search-badge' + (entry.board.settings?.archived ? '' : ' is-board');
      badge.textContent = entry.board.settings?.archived ? '已归档' : '画布';
      head.append(badge);
      excerpt.textContent = (entry.board.settings?.archived ? '已归档 · ' : '') + `${entry.board.nodes.length} 张卡片 · 切换到此画布`;
    } else {
      const { node, board: ownerBoard } = entry;
      const main = document.createElement('div');
      main.className = 'search-result-main';
      const dot = document.createElement('span');
      dot.className = 'search-tone-dot';
      dot.style.background = node.tone === 'topic' ? (ownerBoard.settings.appearance.accent || colors.topic) : (colors[node.tone] || colors.idea);
      appendHighlighted(title, titleOf(node), query);
      main.append(dot, title);
      head.append(main);
      if (ownerBoard.id !== activeBoard.id) {
        const badge = document.createElement('span');
        badge.className = 'search-badge';
        badge.textContent = ownerBoard.name;
        head.append(badge);
      }
      const flat = (node.body || node.note || (node.sources || []).map(s => s.label).join(' · ')).replace(/\s+/g, ' ');
      const start = hasQuery ? flat.toLocaleLowerCase().indexOf(query) : -1;
      const trim = Math.max(0, start - 18);
      if (flat) appendHighlighted(excerpt, (trim ? '…' : '') + flat.slice(trim, trim + 130), query);
      else excerpt.textContent = CanvasData.tone[node.tone].label;
    }
    element.append(head, excerpt);
    return element;
  });
  const grouped = commandEntries.length && contentEntries.length;
  const children = [];
  rows.forEach((row, index) => {
    if (grouped && index === 0) children.push(searchSection('命令'));
    if (grouped && index === commandEntries.length) children.push(searchSection('画布与卡片'));
    children.push(row);
  });
  searchResults.replaceChildren(...children);
  searchResults.scrollTop = 0;
  selectMatch(0);
}

function goToMatch(index) {
  const entry = matches[index];
  if (!entry) return;
  closePopover();
  if (entry.kind === 'command') {
    runAction(entry.command.id, entry.command.run);
    if (!modalOpen() && !inlineEdit && (document.activeElement === document.body || $('#search-panel')?.contains(document.activeElement))) focusCanvas();
    return;
  }
  if (layoutDraft) cancelLayout();
  setMode('select');
  if (entry.kind === 'board') {
    if (entry.board.id !== workspace.activeId) switchBoard(entry.board.id);
    focusCanvas();
    return;
  }
  if (entry.board.id !== workspace.activeId) switchBoard(entry.board.id);
  CanvasViews.revealFromOutline(entry.node.id);
  focusCanvas();
}

