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

const inlineFormatTags = new Set(['STRONG', 'EM', 'B', 'I', 'U', 'S']);
const inlineSplitTags = new Set(['STRONG', 'EM', 'B', 'I', 'U', 'S', 'CODE', 'SPAN', 'A']);

function normalizeChecklistBlocks(root) {
  root.normalize?.();
  const hasImg = node => node.nodeType === Node.ELEMENT_NODE && (node.tagName === 'IMG' || !!node.querySelector('img'));
  const startsOnLine = node => {
    const prev = node.previousSibling;
    return !prev || (prev.nodeType === Node.ELEMENT_NODE && (prev.tagName === 'BR' || blockTags.has(prev.tagName)));
  };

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
    if (inlineFormatTags.has(el.tagName)) {
      const styled = el.cloneNode(false);
      styled.append(...split.beforeNodes);
      holder.append(styled);
    } else {
      holder.append(...split.beforeNodes);
    }
    const rest = document.createElement(el.tagName.toLowerCase());
    rest.append(...split.afterNodes);
    const onlyImages = !rest.textContent.trim() && [...rest.childNodes].every(node =>
      node.nodeType === Node.ELEMENT_NODE && node.tagName === 'IMG'
    );
    return {
      match,
      holder,
      beforeNodes: split.beforeNodes,
      afterNodes: split.afterNodes,
      tailNodes: onlyImages ? [...rest.childNodes] : [rest],
    };
  }

  function collectTrailingInline(startNode, targetEl) {
    let sib = startNode;
    while (sib) {
      const sibAfter = sib.nextSibling;
      if (sib.nodeType === Node.ELEMENT_NODE && sib.tagName === 'BR') {
        if (targetEl.childNodes.length) sib.remove();
        break;
      }
      if (sib.nodeType === Node.ELEMENT_NODE && blockTags.has(sib.tagName)) break;
      if (sib.nodeType === Node.TEXT_NODE && /[\r\n]/.test(sib.textContent)) {
        const nlIdx = sib.textContent.search(/\r?\n/);
        const head = sib.textContent.slice(0, nlIdx);
        const tail = sib.textContent.slice(nlIdx).replace(/^\r?\n/, '');
        if (head) targetEl.append(head);
        if (tail) sib.textContent = tail;
        else sib.remove();
        break;
      }
      targetEl.append(sib);
      sib = sibAfter;
    }
  }

  function finishLineWithSplit(targetLi, next) {
    const parts = splitNodesAtBr(next);
    const headNodes = parts[0] || [];
    const headHasImg = headNodes.some(hasImg);
    const segs = [];
    for (let j = 1; j < parts.length; j++) {
      const seg = document.createElement('div');
      if (parts[j].length) {
        const tailClone = next.cloneNode(false);
        tailClone.append(...parts[j]);
        seg.append(tailClone);
      } else if (j < parts.length - 1) {
        seg.append(document.createElement('br'));
      }
      segs.push(seg);
    }
    if (segs.length) {
      const tailSeg = segs.at(-1);
      collectTrailingInline(next.nextSibling, tailSeg);
      if (!tailSeg.childNodes.length) segs.pop();
    }
    if (headHasImg) {
      const headClone = next.cloneNode(false);
      headClone.append(...headNodes);
      next.replaceWith(headClone, ...segs);
      return true;
    }
    if (headNodes.length) {
      const headClone = next.cloneNode(false);
      headClone.append(...headNodes);
      targetLi.append(headClone);
    }
    if (segs.length) next.replaceWith(...segs);
    else next.remove();
    return false;
  }

  function absorbTrailingSiblings(targetLi, startNode) {
    let next = startNode;
    while (next) {
      const after = next.nextSibling;
      if (next.nodeType === Node.ELEMENT_NODE && next.tagName === 'BR') {
        if (after) next.remove();
        break;
      }
      if (next.nodeType === Node.ELEMENT_NODE && blockTags.has(next.tagName)) break;
      if (next.nodeType === Node.ELEMENT_NODE && next.tagName === 'IMG') return true;
      if (next.nodeType === Node.ELEMENT_NODE && (next.querySelector('br') || /[\r\n]/.test(next.textContent))) {
        return finishLineWithSplit(targetLi, next);
      }
      if (hasImg(next)) return true;
      if (next.nodeType === Node.TEXT_NODE && /[\r\n]/.test(next.textContent)) {
        const nlIdx = next.textContent.search(/\r?\n/);
        const head = next.textContent.slice(0, nlIdx);
        const tail = next.textContent.slice(nlIdx).replace(/^\r?\n/, '');
        if (head) targetLi.append(head);
        if (tail) next.textContent = tail;
        else next.remove();
        break;
      }
      targetLi.append(next);
      next = after;
    }
    return false;
  }

  let activeList = null;
  let child = root.firstChild;
  while (child) {
    let nextChild = child.nextSibling;
    if (child.nodeType === Node.TEXT_NODE) {
      const startsLine = startsOnLine(child);
      const lines = child.textContent.split(/\r?\n/);
      if (lines.some((line, idx) => (idx > 0 || startsLine) && checklistLineRe.test(line))) {
        const frag = document.createDocumentFragment();
        let list = activeList;
        let lastLi = null;
        let lastLine = '';
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const m = (i > 0 || startsLine) ? line.match(checklistLineRe) : null;
          if (m) {
            if (!list) { list = document.createElement('ul'); frag.append(list); }
            const li = document.createElement('li');
            li.setAttribute('data-done', m[2] === ' ' ? 'false' : 'true');
            const text = line.replace(/^\s*[-*]\s*\[[ xX✓]\]\s+/, '');
            if (text) li.append(text);
            list.append(li);
            lastLi = li;
            lastLine = line;
          } else {
            lastLi = null;
            lastLine = '';
            if (line.trim()) {
              list = null;
              if (!startsLine && i === 0) {
                frag.append(document.createTextNode(line));
              } else {
                const div = document.createElement('div');
                div.textContent = line;
                frag.append(div);
              }
            } else if (i > 0 && i < lines.length - 1) {
              list = null;
              const blank = document.createElement('div');
              blank.append(document.createElement('br'));
              frag.append(blank);
            }
          }
        }
        if (lastLi) {
          const stoppedAtImg = absorbTrailingSiblings(lastLi, child.nextSibling);
          if (stoppedAtImg && !lastLi.textContent.trim()) {
            lastLi.remove();
            if (list && !list.children.length) list.remove();
            frag.append(document.createTextNode(lastLine));
            list = null;
          }
        }
        nextChild = child.nextSibling;
        child.replaceWith(frag);
        activeList = list;
        child = nextChild;
        continue;
      }
    }
    if (child.nodeType === Node.ELEMENT_NODE && inlineFormatTags.has(child.tagName)) {
      const startsLine = startsOnLine(child);
      const parts = splitNodesAtBr(child.cloneNode(true));
      const lineItems = parts.map((nodes, idx) => {
        const wrapper = child.cloneNode(false);
        wrapper.append(...nodes);
        const allow = idx > 0 || startsLine;
        const hasImage = !!wrapper.querySelector('img');
        const imgSplit = allow && hasImage ? splitChecklistAtImg(wrapper) : null;
        const match = allow && !hasImage
          ? wrapper.textContent.replace(/\r?\n+$/g, '').match(checklistLineRe)
          : null;
        return { nodes, wrapper, allow, imgSplit, match };
      });
      if (lineItems.some(item => item.match || item.imgSplit)) {
        const frag = document.createDocumentFragment();
        let list = activeList;
        let lastLi = null;
        let lastOrig = null;
        let tailDiv = null;
        for (let i = 0; i < lineItems.length; i++) {
          const item = lineItems[i];
          if (item.match) {
            if (!list) { list = document.createElement('ul'); frag.append(list); }
            lastOrig = item.wrapper.cloneNode(true);
            const holder = document.createElement('div');
            holder.append(item.wrapper);
            appendChecklistLi(list, holder, item.match);
            lastLi = list.lastElementChild;
          } else if (item.imgSplit) {
            if (!list) { list = document.createElement('ul'); frag.append(list); }
            appendChecklistLi(list, item.imgSplit.holder, item.imgSplit.match);
            list = null;
            lastLi = null;
            lastOrig = null;
            frag.append(...item.imgSplit.tailNodes);
          } else {
            lastLi = null;
            lastOrig = null;
            if (item.nodes.length) {
              list = null;
              if (!startsLine && i === 0) {
                frag.append(item.wrapper);
              } else {
                const div = document.createElement('div');
                div.append(item.wrapper);
                frag.append(div);
                if (i === lineItems.length - 1) tailDiv = div;
              }
            } else if (i < lineItems.length - 1) {
              list = null;
              const div = document.createElement('div');
              div.append(document.createElement('br'));
              frag.append(div);
            }
          }
        }
        if (lastLi) {
          const stoppedAtImg = absorbTrailingSiblings(lastLi, child.nextSibling);
          if (stoppedAtImg && !lastLi.textContent.trim()) {
            lastLi.remove();
            if (list && !list.children.length) list.remove();
            frag.append(lastOrig);
            list = null;
          }
        } else if (tailDiv) {
          collectTrailingInline(child.nextSibling, tailDiv);
        } else if (lineItems.length > 1 && !lineItems.at(-1).nodes.length) {
          const collected = document.createElement('div');
          collectTrailingInline(child.nextSibling, collected);
          if (collected.childNodes.length) {
            frag.append(collected);
            tailDiv = collected;
          }
        }
        nextChild = tailDiv || child.nextSibling;
        child.replaceWith(frag);
        activeList = list;
        child = nextChild;
        continue;
      }
    }
    if (child.nodeType === Node.ELEMENT_NODE && (child.tagName === 'DIV' || child.tagName === 'P')) {
      if (child.querySelector('div,p')) {
        activeList = null;
        normalizeChecklistBlocks(child);
        child = nextChild;
        continue;
      }
      if (!child.querySelector('div,p,ul,ol,h3,blockquote,pre')) {
        if (child.querySelector('br') || /[\r\n]/.test(child.textContent)) {
          const tag = child.tagName.toLowerCase();
          const segments = splitNodesAtBr(child.cloneNode(true)).map(nodes => {
            const seg = document.createElement(tag);
            seg.append(...nodes);
            return seg;
          });
          while (segments.length > 1 && !segments.at(-1).textContent && !segments.at(-1).querySelector('*')) {
            segments.pop();
          }
          const hasCheckSeg = segments.some(seg => (seg.querySelector('img')
            ? !!splitChecklistAtImg(seg)
            : checklistLineRe.test(seg.textContent.replace(/\r?\n+$/g, ''))));
          if (hasCheckSeg) {
            for (const seg of segments) {
              const imgSplit = seg.querySelector('img') ? splitChecklistAtImg(seg) : null;
              const m = !seg.querySelector('img') ? seg.textContent.replace(/\r?\n+$/g, '').match(checklistLineRe) : null;
              if (m) {
                if (!activeList) {
                  activeList = document.createElement('ul');
                  child.before(activeList);
                }
                appendChecklistLi(activeList, seg, m);
              } else if (imgSplit) {
                if (!activeList) {
                  activeList = document.createElement('ul');
                  child.before(activeList);
                }
                appendChecklistLi(activeList, imgSplit.holder, imgSplit.match);
                activeList = null;
                for (const node of imgSplit.tailNodes) child.before(node);
              } else {
                activeList = null;
                if (!seg.textContent && !seg.querySelector('*')) seg.append(document.createElement('br'));
                child.before(seg);
              }
            }
            child.remove();
            child = nextChild;
            continue;
          }
        }
        const imgSplit = child.querySelector('img') ? splitChecklistAtImg(child) : null;
        if (imgSplit) {
          if (!activeList) {
            activeList = document.createElement('ul');
            child.before(activeList);
          }
          appendChecklistLi(activeList, imgSplit.holder, imgSplit.match);
          activeList = null;
          for (const node of imgSplit.tailNodes) child.before(node);
          child.remove();
          child = nextChild;
          continue;
        }
        if (!child.querySelector('img')) {
          const raw = child.textContent;
          const m = raw.replace(/\r?\n+$/g, '').match(checklistLineRe);
          if (m) {
            if (!activeList) {
              activeList = document.createElement('ul');
              child.before(activeList);
            }
            appendChecklistLi(activeList, child, m);
            child.remove();
            child = nextChild;
            continue;
          }
        }
      }
    }
    activeList = null;
    child = nextChild;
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

