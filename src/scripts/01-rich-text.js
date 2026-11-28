const richTags = new Map(Object.entries({
  DIV: 'div', P: 'p', BR: 'br', B: 'strong', STRONG: 'strong', I: 'em', EM: 'em',
  U: 'u', STRIKE: 's', S: 's', H1: 'h3', H2: 'h3', H3: 'h3', H4: 'h3',
  UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote', CODE: 'code', PRE: 'pre',
}));
const blockTags = new Set(['DIV', 'P', 'H3', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
const ignoredTags = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'SVG', 'MATH']);
const imageDataLimit = 800_000;
const imageType = /^image\/(png|jpeg|webp|gif)$/i;
const imageData = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;

const utf8Encoder = new TextEncoder();

function sanitizeUnicode(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  if (!text) return '';
  if (typeof text.toWellFormed === 'function') return text.toWellFormed();
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

function sliceChars(value, maxChars) {
  const clean = sanitizeUnicode(value);
  const chars = [...clean];
  return chars.length > maxChars ? chars.slice(0, maxChars).join('') : clean;
}

function utf8Slice(value, maxBytes) {
  const text = sanitizeUnicode(value);
  if (!text || utf8Encoder.encode(text).length <= maxBytes) return text;
  let bytes = 0;
  let out = '';
  for (const char of text) {
    const len = utf8Encoder.encode(char).length;
    if (bytes + len > maxBytes) break;
    bytes += len;
    out += char;
  }
  return out;
}

const unicodeTrimRe = /^[\s\u0085\u200B\uFEFF]+|[\s\u0085\u200B\uFEFF]+$/g;
const asciiControlRe = /[\u0000-\u001f\u007f]/;
const unsafeExternalUrlCharRe = /[\s\u0000-\u001f\u007f\u0085\u200B\uFEFF\\]/;
const asciiSchemeRe = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function trimUnicode(value) {
  return typeof value === 'string' ? value.replace(unicodeTrimRe, '') : '';
}

function safeExternalUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = trimUnicode(value);
  if (!/^https?:\/\/(?![/?#])/i.test(trimmed) || unsafeExternalUrlCharRe.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

function cleanSourceUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const sanitized = sanitizeUnicode(rawUrl);
  if (utf8Encoder.encode(sanitized).length > 4096 || asciiControlRe.test(sanitized)) return '';
  const trimmed = trimUnicode(sanitized);
  if (!trimmed) return '';
  if (asciiSchemeRe.test(trimmed)) {
    return safeExternalUrl(trimmed) ? trimmed : '';
  }
  return trimmed;
}

function richFragment(html) {
  const source = document.createElement('template');
  source.innerHTML = html;
  const result = document.createDocumentFragment();
  function copy(input, output, depth) {
    for (const node of input.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        output.append(node.textContent);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
          ignoredTags.has(node.tagName) || depth === 48) continue;
      if (node.tagName === 'IMG') {
        const src = node.getAttribute('src');
        if (src && src.length <= imageDataLimit && imageData.test(src)) {
          const image = document.createElement('img');
          image.alt = sliceChars(node.getAttribute('alt') || '卡片图片', 140);
          image.src = src;
          output.append(image);
        }
        continue;
      }
      if (node.tagName === 'A') {
        const href = safeExternalUrl(node.getAttribute('href'));
        if (href) {
          const anchor = document.createElement('a');
          anchor.href = href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          output.append(anchor);
          copy(node, anchor, depth + 1);
          continue;
        }
      }
      const tag = richTags.get(node.tagName);
      let destination = output;
      if (tag) {
        destination = document.createElement(tag);
        if (tag === 'li' && node.hasAttribute('data-done')) {
          destination.setAttribute('data-done', node.getAttribute('data-done') === 'true' ? 'true' : 'false');
        }
        output.append(destination);
      } else if (node.tagName === 'SPAN') {
        if (/^(bold|[6-9]00)$/i.test(node.style.fontWeight)) {
          const strong = document.createElement('strong');
          destination.append(strong);
          destination = strong;
        }
        if (node.style.fontStyle === 'italic') {
          const emphasis = document.createElement('em');
          destination.append(emphasis);
          destination = emphasis;
        }
      }
      copy(node, destination, depth + 1);
    }
  }
  copy(source.content, result, 0);
  result.normalize?.();
  return result;
}

function stripLeadingChars(root, count) {
  let remaining = count;
  function walk(node) {
    if (remaining <= 0) return;
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent.length <= remaining) {
        remaining -= node.textContent.length;
        node.textContent = '';
      } else {
        node.textContent = node.textContent.slice(remaining);
        remaining = 0;
      }
      return;
    }
    for (const child of [...node.childNodes]) {
      walk(child);
      if (remaining <= 0) break;
    }
  }
  walk(root);
}

function splitNodesAtBr(node) {
  const lines = [[]];
  for (const part of [...node.childNodes]) {
    if (part.nodeType === Node.TEXT_NODE && /[\r\n]/.test(part.textContent)) {
      part.textContent.split(/\r?\n/).forEach((segment, index) => {
        if (index > 0) lines.push([]);
        if (segment) lines.at(-1).push(document.createTextNode(segment));
      });
    } else if (part.nodeType === Node.ELEMENT_NODE && part.tagName === 'BR') {
      lines.push([]);
    } else if (part.nodeType === Node.ELEMENT_NODE && (part.querySelector('br') || /[\r\n]/.test(part.textContent))) {
      splitNodesAtBr(part).forEach((subNodes, index) => {
        if (index > 0) lines.push([]);
        if (subNodes.length) {
          const clone = part.cloneNode(false);
          clone.append(...subNodes);
          lines.at(-1).push(clone);
        }
      });
    } else {
      lines.at(-1).push(part);
    }
  }
  return lines;
}

function appendChecklistLi(list, sourceEl, match) {
  const li = document.createElement('li');
  li.setAttribute('data-done', match[2] === ' ' ? 'false' : 'true');
  const prefixLen = sourceEl.textContent.match(/^\s*(?:[-*]\s*)?\[[ xX✓]\]\s+/)?.[0].length || 0;
  if (prefixLen > 0) stripLeadingChars(sourceEl, prefixLen);
  while (sourceEl.firstChild) li.append(sourceEl.firstChild);
  list.append(li);
}

const inlineSplitTags = new Set(['STRONG', 'EM', 'B', 'I', 'U', 'S', 'CODE', 'SPAN', 'A']);

function normalizeChecklistBlocks(root) {
  root.normalize?.();
  const hasImg = node => node.nodeType === Node.ELEMENT_NODE && (node.tagName === 'IMG' || !!node.querySelector('img'));

  function splitChildrenAtImg(container) {
    const kids = [...container.childNodes];
    const imgIdx = kids.findIndex(hasImg);
    if (imgIdx < 0) return null;
    const beforeNodes = kids.slice(0, imgIdx).map(node => node.cloneNode(true));
    const target = kids[imgIdx];
    const trailing = kids.slice(imgIdx + 1).map(node => node.cloneNode(true));
    if (target.nodeType === Node.ELEMENT_NODE && target.tagName === 'IMG') {
      return { beforeNodes, afterNodes: [target.cloneNode(true), ...trailing] };
    }
    if (target.nodeType === Node.ELEMENT_NODE && inlineSplitTags.has(target.tagName)) {
      const inner = splitChildrenAtImg(target);
      if (!inner) return null;
      if (inner.beforeNodes.length) {
        const beforeWrap = target.cloneNode(false);
        beforeWrap.append(...inner.beforeNodes);
        beforeNodes.push(beforeWrap);
      }
      const afterNodes = [inner.afterNodes[0]];
      const innerTail = inner.afterNodes.slice(1);
      if (innerTail.length) {
        const afterWrap = target.cloneNode(false);
        afterWrap.append(...innerTail);
        afterNodes.push(afterWrap);
      }
      afterNodes.push(...trailing);
      return { beforeNodes, afterNodes };
    }
    return null;
  }

  function splitChecklistAtImg(el) {
    const split = splitChildrenAtImg(el);
    if (!split) return null;
    const prefixText = split.beforeNodes.map(node => node.textContent).join('').replace(/\r?\n+$/g, '');
    const match = prefixText.match(checklistLineRe);
    if (!match) return null;
    const taskText = prefixText.replace(/^\s*(?:[-*]\s*)?\[[ xX✓]\]\s+/, '');
    if (!taskText.trim()) return null;
    const holder = document.createElement('div');
    holder.append(...split.beforeNodes);
    const rest = document.createElement(el.tagName.toLowerCase());
    rest.append(...split.afterNodes);
    const onlyImages = !rest.textContent.trim() && [...rest.childNodes].every(node =>
      node.nodeType === Node.ELEMENT_NODE && node.tagName === 'IMG'
    );
    return {
      match,
      holder,
      tailNodes: onlyImages ? [...rest.childNodes] : [rest],
    };
  }

  let activeList = null;

  function normalizeRun(replaceNodes, sourceNodes, lineTag, hasPrevBlock, hasNextBlock, isBlockWrapper) {
    const box = document.createElement('div');
    for (const node of sourceNodes) box.append(node.cloneNode(true));
    const lines = splitNodesAtBr(box).map(nodes => {
      const seg = document.createElement(lineTag);
      seg.append(...nodes);
      const hasImage = Boolean(seg.querySelector('img'));
      const blank = !hasImage && !seg.textContent.trim();
      return { seg, hasImage, blank };
    });
    if (isBlockWrapper) {
      while (lines.length > 1 && lines.at(-1).blank) lines.pop();
    } else {
      if (hasPrevBlock) {
        if (lines.length > 1 && lines[0].blank) lines.shift();
      } else {
        while (lines.length > 1 && lines[0].blank) lines.shift();
      }
      if (hasNextBlock) {
        if (lines.length > 1 && lines.at(-1).blank) lines.pop();
      } else {
        while (lines.length > 1 && lines.at(-1).blank) lines.pop();
      }
    }
    for (const line of lines) {
      line.imgSplit = line.hasImage ? splitChecklistAtImg(line.seg) : null;
      line.match = !line.hasImage ? line.seg.textContent.replace(/\r?\n+$/g, '').match(checklistLineRe) : null;
    }
    if (!lines.some(line => line.match || line.imgSplit)) {
      const isInterBlockWhitespace = !isBlockWrapper &&
        hasPrevBlock &&
        hasNextBlock &&
        replaceNodes.every(node => node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) &&
        replaceNodes.map(node => node.textContent).join('').split(/\r?\n/).length <= 2;
      if (!isInterBlockWhitespace) activeList = null;
      return;
    }
    const frag = document.createDocumentFragment();
    let list = activeList;
    for (const line of lines) {
      if (line.match) {
        if (!list) {
          list = document.createElement('ul');
          frag.append(list);
        }
        appendChecklistLi(list, line.seg, line.match);
      } else if (line.imgSplit) {
        if (!list) {
          list = document.createElement('ul');
          frag.append(list);
        }
        appendChecklistLi(list, line.imgSplit.holder, line.imgSplit.match);
        list = null;
        frag.append(...line.imgSplit.tailNodes);
      } else if (line.blank) {
        list = null;
        const blank = document.createElement(lineTag);
        blank.append(document.createElement('br'));
        frag.append(blank);
      } else {
        list = null;
        frag.append(line.seg);
      }
    }
    for (let i = 1; i < replaceNodes.length; i++) replaceNodes[i].remove();
    replaceNodes[0].replaceWith(frag);
    activeList = list;
  }

  let child = root.firstChild;
  while (child) {
    if (child.nodeType === Node.ELEMENT_NODE && blockTags.has(child.tagName)) {
      const nextChild = child.nextSibling;
      if (child.tagName === 'DIV' || child.tagName === 'P') {
        if (child.querySelector('div,p')) {
          activeList = null;
          normalizeChecklistBlocks(child);
        } else if (!child.querySelector('div,p,ul,ol,h3,blockquote,pre')) {
          normalizeRun([child], [...child.childNodes], child.tagName.toLowerCase(), false, false, true);
        } else {
          activeList = null;
        }
      } else {
        activeList = null;
      }
      child = nextChild;
      continue;
    }
    const run = [];
    const hasPrevBlock = Boolean(child.previousSibling);
    while (child && !(child.nodeType === Node.ELEMENT_NODE && blockTags.has(child.tagName))) {
      run.push(child);
      child = child.nextSibling;
    }
    const hasNextBlock = Boolean(child);
    normalizeRun(run, run, 'div', hasPrevBlock, hasNextBlock, false);
  }
}

function richContent(html) {
  const view = document.createElement('div');
  view.append(richFragment(html));
  normalizeChecklistBlocks(view);
  const parts = [];
  function separate() {
    if (parts.length && !parts.at(-1).endsWith('\n')) parts.push('\n');
  }
  function collect(element) {
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.textContent);
      } else if (node.tagName === 'BR') {
        parts.push('\n');
      } else {
        const block = blockTags.has(node.tagName);
        if (block) separate();
        if (node.tagName === 'LI' && node.hasAttribute('data-done')) {
          parts.push(node.getAttribute('data-done') === 'true' ? '- [x] ' : '- [ ] ');
        }
        collect(node);
        if (block) separate();
      }
    }
  }
  collect(view);
  const text = parts.join('').trim();
  return { text, html: text || view.querySelector('img') ? view.innerHTML : undefined };
}

const checklistLineRe = /^(\s*[-*]\s*\[)([ xX✓])(\]\s+.*)$/;

function checklistStats(node) {
  if (node.richBody) {
    const view = document.createElement('div');
    view.append(richFragment(node.richBody));
    const items = [...view.querySelectorAll('li[data-done]')];
    if (!items.length) return null;
    const done = items.filter(item => item.getAttribute('data-done') === 'true').length;
    return { total: items.length, done };
  }
  const lines = (node.body || '').split(/\r?\n/);
  let total = 0;
  let done = 0;
  for (const line of lines) {
    const match = line.match(checklistLineRe);
    if (!match) continue;
    total++;
    if (match[2] !== ' ') done++;
  }
  return total ? { total, done } : null;
}

function toggleChecklistItem(node, ref) {
  const [kind, rawIndex] = String(ref).split(':');
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) return false;
  if (kind === 'rich' && node.richBody) {
    const view = document.createElement('div');
    view.append(richFragment(node.richBody));
    const item = view.querySelectorAll('li[data-done]')[index];
    if (!item) return false;
    const next = item.getAttribute('data-done') === 'true' ? 'false' : 'true';
    item.setAttribute('data-done', next);
    const clean = richContent(view.innerHTML);
    node.body = clean.text;
    if (clean.html) node.richBody = clean.html;
    return true;
  }
  if (kind === 'line') {
    const lines = (node.body || '').split(/\r?\n/);
    const match = lines[index]?.match(checklistLineRe);
    if (!match) return false;
    lines[index] = match[1] + (match[2] === ' ' ? 'x' : ' ') + match[3];
    node.body = lines.join('\n');
    if (node.richBody) {
      const view = document.createElement('div');
      view.append(richFragment(node.richBody));
      if (!view.querySelector('img') && !view.querySelector('strong,em,u,s,h3,ul,ol,blockquote,a,code,pre')) {
        delete node.richBody;
      }
    }
    return true;
  }
  return false;
}

function plainFragment(text) {
  const fragment = document.createDocumentFragment();
  if (text) {
    let list = null;
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(checklistLineRe);
      if (match) {
        if (!list) {
          list = document.createElement('ul');
          fragment.append(list);
        }
        const item = document.createElement('li');
        item.setAttribute('data-done', match[2] === ' ' ? 'false' : 'true');
        item.textContent = line.replace(/^\s*[-*]\s*\[[ xX✓]\]\s+/, '');
        list.append(item);
        continue;
      }
      list = null;
      const paragraph = document.createElement('div');
      paragraph.append(line || document.createElement('br'));
      fragment.append(paragraph);
    }
  }
  return fragment;
}

