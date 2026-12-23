const exportMime = {
  html: 'text/html;charset=utf-8', json: 'application/json;charset=utf-8', md: 'text/markdown;charset=utf-8',
  svg: 'image/svg+xml;charset=utf-8', png: 'image/png',
};
const exportNames = { png: 'PNG 图片', svg: 'SVG 矢量图', md: 'Markdown' };

function dateStamp() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('');
}

const graphemeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function sliceGraphemes(value, maxClusters) {
  const raw = String(value ?? '');
  const clean = typeof raw.toWellFormed === 'function'
    ? raw.toWellFormed()
    : raw.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  if (!graphemeSegmenter) return sliceChars(clean, maxClusters);
  let count = 0;
  let end = 0;
  for (const { segment } of graphemeSegmenter.segment(clean)) {
    if (count >= maxClusters) break;
    end += segment.length;
    count++;
  }
  return clean.slice(0, end);
}

function fileSafe(name) {
  const cleaned = trimUnicode(String(name ?? '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/[\u0000-\u001f\u007f]+/g, ''));
  return trimUnicode(sliceGraphemes(cleaned, 60)) || '想法画布';
}

async function saveFile(kind, filename, contents) {
  if (desktop) return !!await desktop.postMessage({ operation: 'export', kind, filename, contents });
  const blob = kind === 'png'
    ? new Blob([Uint8Array.from(atob(contents), char => char.charCodeAt(0))], { type: exportMime.png })
    : new Blob([contents], { type: exportMime[kind] });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  return true;
}

async function download(kind) {
  closePopover();
  const isHtml = kind === 'html';
  try {
    const contents = isHtml ? CanvasData.exportHtml(sourceHtml, workspace) : JSON.stringify(workspace, null, 2);
    if (!await saveFile(kind, '想法画布-' + dateStamp() + '.' + kind, contents)) return;
    if (desktop) toast(isHtml ? '已导出可编辑 HTML' : '已导出 JSON');
    else toast(isHtml ? '已导出包含所有画布的可编辑 HTML' : '已导出全部画布的 JSON');
  } catch {
    toast('导出失败，请重试。', 'error');
  }
}

function exportScopeIds() {
  const ids = noteIds();
  if (!ids.length) return null;
  if (ids.length === 1) return CanvasLayout.subtree(hierarchy, ids[0]).filter(id => !visibility.hidden.has(id));
  const visible = ids.filter(id => !visibility.hidden.has(id) && nodeBy(id));
  return visible.length ? visible : null;
}

function boardToMarkdown() {
  const current = board();
  return formatNodesAsMarkdown(new Map(current.nodes.map(node => [node.id, node])), hierarchy,
    current.settings.statuses, current.settings.tags);
}

async function exportBoard(kind) {
  closePopover();
  closeSelectionSubPopovers();
  const ids = exportScopeIds();
  const firstNode = ids?.map(nodeBy).find(Boolean);
  const scope = firstNode ? '-' + fileSafe(titleOf(firstNode)) : '';
  try {
    let contents = '';
    if (kind === 'md') {
      contents = ids ? selectionToMarkdown(noteIds()) : boardToMarkdown();
    } else {
      const scene = CanvasExport.scene(ids);
      if (scene) contents = kind === 'svg' ? CanvasExport.toSVG(scene) : await CanvasExport.toPNG(scene);
    }
    if (!contents) return toast('没有可导出的卡片');
    if (!await saveFile(kind, fileSafe(board().name) + scope + '-' + dateStamp() + '.' + kind, contents)) return;
    toast((ids ? '已导出所选分支的 ' : '已导出当前画布的 ') + exportNames[kind]);
  } catch (error) {
    toast('导出失败：' + (error.message || '请重试'), 'error');
  }
}

const CanvasExport = (() => {
  const measure = document.createElement('canvas').getContext('2d');
  const padding = 48;
  const cjk = '\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F';
  const tokenPattern = new RegExp(`[${cjk}]|[^\\s${cjk}]+\\s*|\\s+`, 'g');

  function srgbToRgb(text) {
    const srgb = text.match(/^color\(\s*srgb\s+([\d.eE+-]+%?)\s+([\d.eE+-]+%?)\s+([\d.eE+-]+%?)(?:\s*\/\s*([\d.eE+-]+%?))?\s*\)$/i);
    if (!srgb) return null;
    const ch = raw => {
      const num = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
      return Math.round(clamp(num, 0, 1) * 255);
    };
    const r = ch(srgb[1]);
    const g = ch(srgb[2]);
    const b = ch(srgb[3]);
    if (srgb[4] !== undefined) {
      const aRaw = srgb[4];
      const a = clamp(aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw), 0, 1);
      if (a < 0.999) return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
    }
    return `rgb(${r}, ${g}, ${b})`;
  }

  function color(value, fallback = 'rgba(0, 0, 0, 0)') {
    const text = (value || '').trim();
    if (!text) return fallback;
    const converted = srgbToRgb(text);
    if (converted) return converted;
    if (/^(#|rgb)/i.test(text)) return text;
    measure.fillStyle = '#010203';
    measure.fillStyle = text;
    if (measure.fillStyle === '#010203') return fallback;
    return srgbToRgb(measure.fillStyle) || measure.fillStyle;
  }

  const isTransparent = value => !value || value === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(value);

  function hexAlpha(hex, alpha) {
    const value = parseInt(hex.slice(1), 16);
    return `rgba(${value >> 16 & 255}, ${value >> 8 & 255}, ${value & 255}, ${alpha})`;
  }

  function fontOf(element) {
    const style = getComputedStyle(element);
    const size = parseFloat(style.fontSize) || 14;
    return {
      css: `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight} ${size}px ${style.fontFamily}`,
      size, weight: style.fontWeight, family: style.fontFamily,
      letterSpacing: parseFloat(style.letterSpacing) || 0,
      lineHeight: parseFloat(style.lineHeight) || size * 1.4, color: color(style.color, '#0f172a'),
    };
  }

  function wrap(text, font, width, maxLines = Infinity) {
    measure.font = font.css;
    const spacing = font.letterSpacing || 0;
    const textWidth = line => {
      const base = measure.measureText(line).width;
      if (!spacing) return base;
      const count = [...line].length;
      return count > 1 ? Math.max(0, base + spacing * (count - 1)) : base;
    };
    const segmenter = typeof graphemeSegmenter !== 'undefined'
      ? graphemeSegmenter
      : (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null);
    const graphemesOf = value => (segmenter
      ? [...segmenter.segment(value)].map(seg => seg.segment)
      : [...value]);
    const fits = line => textWidth(line) <= width;
    const lines = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = '';
      for (const token of paragraph.match(tokenPattern) || []) {
        if (line && !fits((line + token).trimEnd())) {
          lines.push(line.trimEnd());
          line = token.trimStart();
        } else {
          line += token;
        }
        let chars = graphemesOf(line);
        while (chars.length > 1 && !fits(line)) {
          let cut = chars.length - 1;
          while (cut > 1 && !fits(chars.slice(0, cut).join(''))) cut--;
          lines.push(chars.slice(0, cut).join(''));
          chars = chars.slice(cut);
          line = chars.join('');
        }
      }
      lines.push(line.trimEnd());
    }
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    const lastChars = graphemesOf(kept.at(-1));
    while (lastChars.length && !fits(lastChars.join('') + '…')) lastChars.pop();
    kept[kept.length - 1] = lastChars.join('') + '…';
    return kept;
  }

  function boxIn(element, card) {
    let x = 0;
    let y = 0;
    let current = element;
    while (current && current !== card) {
      x += current.offsetLeft;
      y += current.offsetTop;
      current = current.offsetParent;
    }
    return current === card ? { x, y, w: element.offsetWidth, h: element.offsetHeight } : null;
  }

  function textShape(x, y, box, element, text, maxLines, font = fontOf(element)) {
    const lines = wrap(text, font, box.w + 2, maxLines);
    const centered = getComputedStyle(element).textAlign === 'center';
    return {
      type: 'text', x: x + box.x, y: y + box.y, lines, font, lineHeight: font.lineHeight,
      ...(centered ? { align: 'center', w: box.w } : {}),
    };
  }

  function exportBodyText(root) {
    if (root.nodeType === Node.ELEMENT_NODE && getComputedStyle(root).display === 'none') return '';
    const blocks = new Set(['DIV', 'P', 'H2', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE']);
    let out = root.classList?.contains('checklist-item')
      ? (root.dataset?.done === 'true' ? '☑ ' : '☐ ')
      : '';
    function walk(el) {
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          out += child.textContent;
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (getComputedStyle(child).display === 'none') continue;
        if (child.tagName === 'BR') {
          out += '\n';
          continue;
        }
        if (blocks.has(child.tagName) && out && !out.endsWith('\n')) out += '\n';
        if (child.classList?.contains('checklist-item')) {
          out += child.dataset?.done === 'true' ? '☑ ' : '☐ ';
        }
        walk(child);
        if (blocks.has(child.tagName) && out && !out.endsWith('\n')) out += '\n';
      }
    }
    walk(root);
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  function cardShapes(node, view, shapes) {
    const card = view.element;
    if (card.hidden || !card.offsetWidth) return;
    const style = getComputedStyle(card);
    const { w, h } = cardRect(node);
    const { x, y } = node;
    let fill = color(style.backgroundColor);
    let fill2 = null;
    const gradient = style.backgroundImage.match(/rgba?\([^)]*\)/g);
    if (isTransparent(fill) && card.dataset.tone === 'topic' && gradient?.length >= 2) {
      fill = color(gradient[0]);
      fill2 = color(gradient.at(-1));
    }
    const rawStroke = parseFloat(style.borderTopWidth) || 0;
    shapes.push({
      type: 'rect', x, y, w, h, r: Math.min(parseFloat(style.borderTopLeftRadius) || 0, w / 2, h / 2),
      fill, fill2, stroke: color(style.borderTopColor), strokeWidth: rawStroke > 0 ? Math.max(1, rawStroke) : 0,
      shadow: !isTransparent(fill),
    });
    const before = getComputedStyle(card, '::before');
    if (before.content && before.content !== 'none' && before.display !== 'none') {
      const bw = parseFloat(before.width) || 0;
      const bFill = color(before.backgroundColor);
      if (bw > 0 && !isTransparent(bFill)) {
        const bTop = Number.isFinite(parseFloat(before.top)) ? parseFloat(before.top) : 12;
        const bBottom = Number.isFinite(parseFloat(before.bottom)) ? parseFloat(before.bottom) : 12;
        const bh = Math.max(0, h - bTop - bBottom);
        if (bh > 0) shapes.push({ type: 'rect', x, y: y + bTop, w: bw, h: bh, r: 1.5, fill: bFill });
      }
    }
    const titleBox = !view.title.hidden && boxIn(view.title, card);
    if (titleBox) {
      const titleStyle = getComputedStyle(view.title);
      const padL = parseFloat(titleStyle.paddingLeft) || 0;
      const padR = parseFloat(titleStyle.paddingRight) || 0;
      const contentBox = { ...titleBox, x: titleBox.x + padL, w: Math.max(1, titleBox.w - padL - padR) };
      const font = fontOf(view.title);
      shapes.push(textShape(x, y, contentBox, view.title, view.title.textContent, Math.max(1, Math.round(contentBox.h / font.lineHeight)), font));
    }
    const image = !view.cover.hidden && view.cover.querySelector('img');
    const imageBox = image && boxIn(image, card);
    if (imageBox?.w && imageBox.h) shapes.push({ type: 'image', x: x + imageBox.x, y: y + imageBox.y, w: imageBox.w, h: imageBox.h, r: 8, src: image.src });
    const bodyBox = !view.body.hidden && boxIn(view.body, card);
    const isClippedSummary = card.dataset?.detail === 'summary' && !card.hasAttribute('data-show-done');
    if (bodyBox) {
      const hasBodyImages = view.body.querySelectorAll('img').length > 0;
      if (!hasBodyImages) {
        const bodyText = exportBodyText(view.body);
        if (bodyText) {
          const font = fontOf(view.body);
          const bottomPad = parseFloat(getComputedStyle(card.querySelector('.card-copy')).paddingBottom) || 12;
          const room = Math.min(bodyBox.h, h - bodyBox.y - bottomPad);
          const maxLines = isClippedSummary
            ? (bodyBox.h > 0 ? Math.max(1, Math.floor(room / font.lineHeight + 0.25)) : 0)
            : Infinity;
          if (maxLines > 0) shapes.push(textShape(x, y, bodyBox, view.body, bodyText, maxLines, font));
        }
      } else {
        const bottomPad = parseFloat(getComputedStyle(card.querySelector('.card-copy')).paddingBottom) || 12;
        const maxBottom = Math.min(bodyBox.y + bodyBox.h, h - bottomPad);
        const cardRectBox = card.getBoundingClientRect();
        const domScale = cardRectBox.width && card.offsetWidth ? cardRectBox.width / card.offsetWidth : 1;
        const bodyBlockTags = new Set(['DIV', 'P', 'H3', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
        const collectTextSegments = nodes => {
          const segs = [[]];
          const walk = item => {
            if (item.nodeType === Node.TEXT_NODE) {
              if (item.textContent) segs.at(-1).push(item);
            } else if (item.nodeType === Node.ELEMENT_NODE) {
              if (getComputedStyle(item).display === 'none' || item.tagName === 'IMG' || item.classList?.contains('check-box')) return;
              if (item.tagName === 'BR') segs.push([]);
              else for (const sub of item.childNodes) walk(sub);
            }
          };
          for (const node of nodes) walk(node);
          return segs.filter(seg => seg.length);
        };
        const emitInlineSegment = (textNodes, styleSource, blockBox, maxRight) => {
          const fullText = textNodes.map(n => n.textContent).join('');
          if (!fullText.trim()) return;
          const font = fontOf(styleSource);
          const probe = document.createRange();
          if (typeof probe.getClientRects !== 'function') {
            probe.setStartBefore(textNodes[0]);
            probe.setEndAfter(textNodes.at(-1));
            const r = probe.getBoundingClientRect();
            if (!r.width && !r.height) return;
            const relX = Math.max(blockBox.x, Math.min((r.left - cardRectBox.left) / domScale, maxRight - 1));
            const relY = (r.top - cardRectBox.top) / domScale;
            const availW = Math.max(1, maxRight - relX);
            const room = Math.min(Math.max(font.lineHeight, r.height / domScale), maxBottom - relY);
            if (relY < maxBottom - 2 && room >= font.lineHeight * 0.5) {
              const maxLines = Math.max(1, Math.round((room + font.lineHeight * 0.35) / font.lineHeight));
              shapes.push(textShape(x, y, { x: relX, y: relY, w: availW, h: room }, styleSource, fullText.trim(), maxLines, font));
            }
            return;
          }
          const offsets = [];
          let totalLen = 0;
          for (const tn of textNodes) {
            offsets.push({ node: tn, start: totalLen, len: tn.textContent.length });
            totalLen += tn.textContent.length;
          }
          const posAt = idx => {
            for (let i = 0; i < offsets.length; i++) {
              const entry = offsets[i];
              if (idx <= entry.start + entry.len) return [entry.node, idx - entry.start];
            }
            const last = offsets.at(-1);
            return [last.node, last.len];
          };
          const visibleRects = (from, to) => {
            const [sn, so] = posAt(from);
            const [en, eo] = posAt(to);
            const r = document.createRange();
            r.setStart(sn, so);
            r.setEnd(en, eo);
            return [...r.getClientRects()].filter(rect => rect.width > 0.1 && rect.height > 0.1);
          };
          const rowThreshold = font.lineHeight * 0.5 * domScale;
          const isSingleVisualRow = rects => {
            if (rects.length <= 1) return true;
            const baseMid = rects[0].top + rects[0].height / 2;
            return rects.every(rect => Math.abs((rect.top + rect.height / 2) - baseMid) <= rowThreshold);
          };
          const graphemeEnds = (() => {
            const segmenter = typeof graphemeSegmenter !== 'undefined'
              ? graphemeSegmenter
              : (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null);
            if (segmenter) {
              const ends = [];
              for (const seg of segmenter.segment(fullText)) ends.push(seg.index + seg.segment.length);
              return ends;
            }
            const ends = [];
            for (let idx = 0; idx < totalLen; ) {
              const cc = fullText.charCodeAt(idx);
              idx += (cc >= 0xd800 && cc <= 0xdbff && idx + 1 < totalLen) ? 2 : 1;
              ends.push(idx);
            }
            return ends;
          })();
          let cursor = 0;
          while (cursor < totalLen) {
            while (cursor < totalLen && /\s/.test(fullText[cursor])) cursor++;
            if (cursor >= totalLen) break;
            const restRects = visibleRects(cursor, totalLen);
            if (!restRects.length) break;
            let lineEnd = totalLen;
            if (!isSingleVisualRow(restRects)) {
              let firstIdx = graphemeEnds.findIndex(end => end > cursor);
              if (firstIdx < 0) firstIdx = graphemeEnds.length - 1;
              let lo = firstIdx;
              let hi = graphemeEnds.length - 1;
              lineEnd = graphemeEnds[firstIdx];
              while (lo <= hi) {
                const midIdx = (lo + hi) >> 1;
                const mid = graphemeEnds[midIdx];
                const midRects = visibleRects(cursor, mid);
                if (!midRects.length || isSingleVisualRow(midRects)) {
                  lineEnd = mid;
                  lo = midIdx + 1;
                } else {
                  hi = midIdx - 1;
                }
              }
            }
            const lineRects = visibleRects(cursor, lineEnd);
            const lineText = fullText.slice(cursor, lineEnd).trim();
            if (lineText && lineRects.length) {
              const lineLeft = Math.min(...lineRects.map(rect => rect.left));
              const lineTop = Math.min(...lineRects.map(rect => rect.top));
              const relX = Math.max(blockBox.x, Math.min((lineLeft - cardRectBox.left) / domScale, maxRight - 1));
              const relY = (lineTop - cardRectBox.top) / domScale;
              if (relY < maxBottom - 2 && maxBottom - relY >= font.lineHeight * 0.5) {
                shapes.push({
                  type: 'text',
                  x: x + relX,
                  y: y + relY,
                  lines: [lineText],
                  font,
                  lineHeight: font.lineHeight,
                });
              }
            }
            cursor = Math.max(lineEnd, cursor + 1);
          }
        };
        const emitChildren = (container, blockBox) => {
          const maxRight = Math.min(bodyBox.x + bodyBox.w, blockBox.x + blockBox.w);
          let inlineRun = [];
          const flushInlineRun = () => {
            if (!inlineRun.length) return;
            const run = inlineRun;
            inlineRun = [];
            const styleSource = run.length === 1 && run[0].nodeType === Node.ELEMENT_NODE ? run[0] : container;
            for (const seg of collectTextSegments(run)) {
              emitInlineSegment(seg, styleSource, blockBox, maxRight);
            }
          };
          for (const item of container.childNodes) {
            if (item.nodeType === Node.ELEMENT_NODE && (getComputedStyle(item).display === 'none' || item.classList?.contains('check-box'))) continue;
            if (item.nodeType === Node.ELEMENT_NODE && item.tagName === 'IMG') {
              flushInlineRun();
              const bImgBox = boxIn(item, card);
              if (bImgBox?.w && bImgBox.h && bImgBox.y < maxBottom - 1) {
                const availH = Math.min(bImgBox.h, maxBottom - bImgBox.y);
                if (availH >= 8) {
                  shapes.push({ type: 'image', x: x + bImgBox.x, y: y + bImgBox.y, w: bImgBox.w, h: availH, fullH: bImgBox.h, r: 7, src: item.src });
                }
              }
              continue;
            }
            if (item.nodeType === Node.ELEMENT_NODE && item.querySelector('img')) {
              flushInlineRun();
              if (item.classList?.contains('checklist-item')) {
                const mark = item.dataset?.done === 'true' ? '☑ ' : '☐ ';
                const checkEl = item.querySelector('.check-box');
                const markBox = boxIn(checkEl || item, card);
                const itemBox = checkEl ? boxIn(item, card) : null;
                if (markBox && markBox.y < maxBottom - 1) {
                  const font = fontOf(item);
                  const yPos = itemBox ? itemBox.y : markBox.y;
                  const room = Math.min(Math.max(markBox.h, font.lineHeight), maxBottom - yPos);
                  if (room >= font.lineHeight * 0.5) {
                    shapes.push(textShape(x, y, { ...markBox, y: yPos, w: Math.max(markBox.w, font.size * 1.6) }, item, mark, 1, font));
                  }
                }
              }
              const childDisplay = getComputedStyle(item).display;
              const nextBlockBox = childDisplay === 'inline' ? blockBox : (boxIn(item, card) || blockBox);
              emitChildren(item, nextBlockBox);
              continue;
            }
            if (item.nodeType === Node.ELEMENT_NODE && bodyBlockTags.has(item.tagName)) {
              flushInlineRun();
              const subBox = boxIn(item, card);
              const subText = exportBodyText(item);
              if (subBox && subText && subBox.y < maxBottom - 2) {
                const clampedBox = { ...subBox, w: Math.max(1, Math.min(subBox.w, maxRight - subBox.x)) };
                const font = fontOf(item);
                const room = Math.min(clampedBox.h, maxBottom - clampedBox.y);
                if (room >= font.lineHeight * 0.5) {
                  const maxLines = isClippedSummary ? Math.max(1, Math.floor(room / font.lineHeight + 0.25)) : Infinity;
                  shapes.push(textShape(x, y, clampedBox, item, subText, maxLines, font));
                }
              }
              continue;
            }
            if (item.nodeType === Node.TEXT_NODE || item.nodeType === Node.ELEMENT_NODE) {
              inlineRun.push(item);
            }
          }
          flushInlineRun();
        };
        emitChildren(view.body, bodyBox);
      }
    }
    const doneBox = !view.doneToggle.hidden && getComputedStyle(view.doneToggle).display !== 'none' && boxIn(view.doneToggle, card);
    if (doneBox && doneBox.w && doneBox.h) {
      const doneStyle = getComputedStyle(view.doneToggle);
      const font = fontOf(view.doneToggle);
      const glyph = card.hasAttribute('data-show-done') ? '▾ ' : '▸ ';
      const opacity = parseFloat(doneStyle.opacity);
      shapes.push({
        ...textShape(x, y, { ...doneBox, w: Math.max(doneBox.w + 12, w - doneBox.x - 12) }, view.doneToggle, glyph + view.doneToggle.textContent.trim(), 1, font),
        opacity: Number.isFinite(opacity) && opacity < 1 ? opacity : undefined,
      });
    }
    if (!view.status.hidden) {
      const dot = view.status.querySelector('i');
      const dotBox = dot && boxIn(dot, card);
      if (dotBox) shapes.push({ type: 'rect', x: x + dotBox.x, y: y + dotBox.y, w: dotBox.w, h: dotBox.h, r: dotBox.h / 2, fill: color(getComputedStyle(dot).backgroundColor) });
    }
    if (view.meta.hidden) return;
    for (const chip of view.meta.children) {
      const box = boxIn(chip, card);
      if (!box) continue;
      const chipStyle = getComputedStyle(chip);
      shapes.push({
        type: 'rect', x: x + box.x, y: y + box.y, w: box.w, h: box.h, r: box.h / 2,
        fill: color(chipStyle.backgroundColor), stroke: color(chipStyle.borderTopColor), strokeWidth: 1,
      });
      const label = chip.textContent.trim();
      if (label) {
        const inset = parseFloat(chipStyle.paddingLeft) || 7;
        shapes.push({ ...textShape(x, y, { ...box, x: box.x + inset, w: box.w - inset * 2 }, chip, label, 1), lineHeight: box.h });
      } else if (!chip.querySelector || chip.querySelector('use[href="#i-pin"]') || chip.getAttribute?.('aria-label') === '已固定') {
        const iconSize = Math.min(12, Math.max(8, Math.min(box.w, box.h) - 4));
        const s = iconSize / 24;
        const ox = x + box.x + (box.w - iconSize) / 2;
        const oy = y + box.y + (box.h - iconSize) / 2;
        const p = (px, py) => `${round(ox + px * s)} ${round(oy + py * s)}`;
        shapes.push({
          type: 'path',
          d: `M ${p(9, 4)} L ${p(15, 4)} M ${p(10, 4)} L ${p(10, 10)} L ${p(7, 14)} L ${p(7, 16)} L ${p(17, 16)} L ${p(17, 14)} L ${p(14, 10)} L ${p(14, 4)} M ${p(12, 16)} L ${p(12, 21)}`,
          color: color(chipStyle.color, '#475569'),
          width: Math.max(0.8, round(1.7 * s)),
          round: true,
        });
      }
    }
  }

  function scene(ids = null) {
    const current = board();
    const wanted = ids && new Set(ids);
    const nodes = current.nodes.filter(node => !visibility.hidden.has(node.id) && (!wanted || wanted.has(node.id)));
    if (!nodes.length) return null;
    const hadOverview = viewport.classList.contains('is-overview');
    const hadZoomedOut = viewport.classList.contains('is-zoomed-out');
    const hadFar = viewport.classList.contains('is-far');
    const worldEl = typeof world !== 'undefined' && world?.style ? world : null;
    const savedZoom = worldEl ? worldEl.style.zoom : '';
    const savedSizes = [];
    viewport.classList.remove('is-overview', 'is-zoomed-out', 'is-far');
    if (worldEl && savedZoom) worldEl.style.zoom = '';
    const positions = typeof activePositions === 'function' ? activePositions() : null;
    for (const view of cardIndex.values()) {
      savedSizes.push([view, view.size]);
      view.size = null;
    }
    try {
    const rects = new Map(nodes.map(node => [node.id, cardRect(positions?.has(node.id) ? { ...node, ...positions.get(node.id) } : node)]));
    const rootStyle = getComputedStyle(document.documentElement);
    const ink = color(rootStyle.getPropertyValue('--ink'), '#0f172a');
    const inkSoft = color(rootStyle.getPropertyValue('--ink-soft'), '#475569');
    const paper = color(rootStyle.getPropertyValue('--paper'), '#ffffff');
    const line = color(rootStyle.getPropertyValue('--line'), '#e2e8f0');
    const family = rootStyle.fontFamily;
    const shapes = [];
    const boxes = [...rects.values()].map(({ x, y, w, h }) => ({ x, y, w, h }));

    const metrics = CanvasViews.frameMetrics;
    const darkChrome = document.documentElement.dataset.chrome === 'dark';
    const frameEntries = [];
    for (const frame of current.settings.frames) {
      const members = frame.members.filter(id => rects.has(id));
      if (wanted && !members.length) continue;
      const box = wanted
        ? CanvasViews.paddedBounds(members.map(id => rects.get(id)))
        : CanvasViews.frameRect(frame, positions, visibility.hidden);
      if (box) frameEntries.push({ frame, box });
    }
    for (const { frame, box } of CanvasViews.orderedFrames(frameEntries)) {
      const labelInk = CanvasViews.frameLabelInk(frame.color);
      const font = { css: `600 11.5px ${family}`, size: 11.5, weight: '600', family, lineHeight: metrics.labelHeight, color: labelInk };
      measure.font = font.css;
      const labelWidth = Math.max(40, Math.min(box.w, measure.measureText(frame.name).width + 18));
      const labelBox = { x: box.x, y: box.y - metrics.labelGap - metrics.labelHeight, w: labelWidth, h: metrics.labelHeight };
      shapes.push({
        type: 'rect', ...box, r: metrics.radius, fill: darkChrome ? '#151921' : '#f0f1f4',
        stroke: darkChrome ? '#ffffff' : '#0f172a', strokeOpacity: .09, strokeWidth: 1,
      });
      shapes.push({ type: 'rect', ...labelBox, r: metrics.labelRadius, fill: frame.color });
      shapes.push({ type: 'text', x: labelBox.x + 9, y: labelBox.y, lines: wrap(frame.name, font, labelWidth - 18, 1), font, lineHeight: metrics.labelHeight });
      boxes.push(box, labelBox);
    }

    const layout = displayedLayout();
    const layoutGuides = layout.guides || [];
    const includeGuides = !CanvasViews.isFocused() && !(CanvasViews.isAutoDepthActive?.()) && layoutGuides.length > 0 && (!wanted || current.nodes.every(node => visibility.hidden.has(node.id) || wanted.has(node.id)));
    const matrix = includeGuides && layout.options.mode === 'matrix';
    const canvasBg = color(current.settings.appearance.background, '#f5f6f8');
    if (includeGuides) {
      const guideColor = color(rootStyle.getPropertyValue('--board-accent'), current.settings.appearance.accent || '#0f766e');
      const guideInk = color(rootStyle.getPropertyValue('--guide-ink'), guideColor);
      const tracks = matrix ? CanvasLayout.matrixTracks(layout.options, layoutGuides, current.settings.statuses) : null;
      const columns = matrix ? layoutGuides.filter(guide => guide.kind === 'line' && guide.x === guide.x2) : [];
      const matrixLeft = columns.length ? Math.min(...columns.map(guide => guide.x)) : 0;
      if (columns.length >= 2) {
        const rowLines = layoutGuides.filter(guide => guide.kind === 'line' && guide.y === guide.y2).sort((a, b) => a.y - b.y);
        const right = Math.max(...columns.map(guide => guide.x));
        for (let index = 0; index < rowLines.length - 1; index += 2) {
          const y = rowLines[index].y;
          const h = rowLines[index + 1].y - y;
          shapes.push({ type: 'rect', x: matrixLeft, y, w: right - matrixLeft, h, r: 0, fill: guideColor, fillOpacity: 0.045 });
          boxes.push({ x: matrixLeft, y, w: right - matrixLeft, h });
        }
      }
      const fontSize = matrix ? 16 : 14;
      const lineHeight = Math.round(fontSize * 1.25);
      const guideFont = { css: `650 ${fontSize}px ${family}`, size: fontSize, weight: '650', family, lineHeight, color: guideInk };
      const guideLabels = [];
      for (const guide of layoutGuides) {
        if (guide.kind === 'line') {
          shapes.push({
            type: 'path', d: `M ${guide.x} ${guide.y} L ${guide.x2} ${guide.y2}`,
            color: guideColor, width: 1.4, opacity: 0.42,
          });
          boxes.push({
            x: Math.min(guide.x, guide.x2), y: Math.min(guide.y, guide.y2),
            w: Math.max(1, Math.abs(guide.x2 - guide.x)), h: Math.max(1, Math.abs(guide.y2 - guide.y)),
          });
          continue;
        }
        const rowLabel = matrix && columns.length && guide.x < matrixLeft;
        const track = tracks && (rowLabel ? matrixTrackAt(tracks.rows, guide.y) : matrixTrackAt(tracks.columns, guide.x));
        const text = track?.name ?? guide.text ?? '';
        if (!text) continue;
        measure.font = guideFont.css;
        const textWidth = Math.ceil(measure.measureText(text).width);
        const textX = rowLabel ? matrixLeft - 12 - textWidth : guide.x;
        const textY = rowLabel ? guide.y - lineHeight / 2 : guide.y - fontSize * 0.35 - lineHeight / 2;
        guideLabels.push({
          type: 'text', x: textX, y: textY, lines: [text], font: guideFont, lineHeight,
          halo: matrix ? canvasBg : null,
        });
        boxes.push({ x: textX, y: textY, w: Math.max(1, textWidth), h: lineHeight });
      }
      shapes.push(...guideLabels);
    }

    const orientedTree = layout.options.rootId && hierarchy.parent.has(layout.options.rootId)
      ? CanvasLayout.orient(current.nodes, hierarchy, layout.options.rootId)
      : hierarchy;
    const labels = [];
    for (const edge of current.edges) {
      const from = rects.get(edge.from);
      const to = rects.get(edge.to);
      if (!from || !to) continue;
      const style = edgeStyle(edge);
      const curve = branchEdgeCurve(edge, from, to, rects, orientedTree, layout.options, style.shape);
      shapes.push({
        type: 'path', d: curve.path, color: color(style.color, '#64748b'), width: style.width,
        dash: lineDashes[style.dash] || null, round: style.dash === 'dotted',
        opacity: matrix ? 0.28 : undefined,
        start: style.arrow === 'start' || style.arrow === 'both' ? curve.start : null,
        end: style.arrow === 'end' || style.arrow === 'both' ? curve.end : null,
      });
      if (!edge.label) continue;
      const text = [...edge.label].length > 20 ? [...edge.label].slice(0, 20).join('') + '…' : edge.label;
      const width = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 12 : 7), 16);
      const font = { css: `550 11.5px ${family}`, size: 11.5, weight: '550', family, lineHeight: 20, color: inkSoft };
      const box = { x: curve.label.x - width / 2, y: curve.label.y - 10, w: width, h: 20 };
      const edgeOpacity = matrix ? 0.28 : undefined;
      labels.push({ type: 'rect', ...box, r: 10, fill: paper, stroke: line, strokeWidth: 1, opacity: edgeOpacity });
      measure.font = font.css;
      const textWidth = measure.measureText(text).width;
      labels.push({ type: 'text', x: curve.label.x - textWidth / 2, y: box.y, lines: [text], font, lineHeight: 20, opacity: edgeOpacity });
      boxes.push(box);
    }
    shapes.push(...labels);
    for (const node of nodes) {
      const placed = positions?.has(node.id) ? { ...node, ...positions.get(node.id) } : node;
      cardShapes(placed, cardIndex.get(node.id), shapes);
    }

    const left = Math.min(...boxes.map(box => box.x)) - padding;
    const top = Math.min(...boxes.map(box => box.y)) - padding;
    const right = Math.max(...boxes.map(box => box.x + box.w)) + padding;
    const bottom = Math.max(...boxes.map(box => box.y + box.h)) + padding;
    return {
      x: left, y: top, width: Math.ceil(right - left), height: Math.ceil(bottom - top),
      background: color(current.settings.appearance.background, '#f5f6f8'), shapes,
    };
    } finally {
      if (worldEl && savedZoom) worldEl.style.zoom = savedZoom;
      viewport.classList.toggle('is-overview', hadOverview);
      viewport.classList.toggle('is-zoomed-out', hadZoomedOut);
      viewport.classList.toggle('is-far', hadFar);
      for (const [view, size] of savedSizes) view.size = size;
    }
  }

  const wellFormedText = value => {
    const str = String(value ?? '');
    if (typeof sanitizeUnicode === 'function') return sanitizeUnicode(str);
    return typeof str.toWellFormed === 'function'
      ? str.toWellFormed()
      : str.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  };
  const escapeXml = text => wellFormedText(text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const round = value => Math.round(value * 10) / 10;

  function toSVG(view) {
    const defs = ['<filter id="card-shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0f172a" flood-opacity="0.08"/></filter>'];
    const markers = new Map();
    const body = [];
    let serial = 0;
    const marker = stroke => {
      if (!markers.has(stroke)) {
        const id = 'arrow-' + markers.size;
        markers.set(stroke, id);
        defs.push(`<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M2 1.8L8.2 5L2 8.2" fill="none" stroke="${escapeXml(stroke)}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></marker>`);
      }
      return markers.get(stroke);
    };
    for (const shape of view.shapes) {
      if (shape.type === 'rect') {
        let fill = isTransparent(shape.fill) ? 'none' : escapeXml(shape.fill);
        if (shape.fill2) {
          const id = 'fill-' + serial++;
          defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${escapeXml(shape.fill)}"/><stop offset="1" stop-color="${escapeXml(shape.fill2)}"/></linearGradient>`);
          fill = `url(#${id})`;
        }
        const strokeOpacity = shape.strokeOpacity != null ? ` stroke-opacity="${shape.strokeOpacity}"` : '';
        const stroke = shape.strokeWidth && !isTransparent(shape.stroke) ? ` stroke="${escapeXml(shape.stroke)}" stroke-width="${shape.strokeWidth}"${strokeOpacity}` : '';
        if (fill === 'none' && !stroke) continue;
        const fillOpacity = shape.fillOpacity != null ? ` fill-opacity="${shape.fillOpacity}"` : '';
        const opacity = shape.opacity != null ? ` opacity="${shape.opacity}"` : '';
        const shadow = shape.shadow ? ' filter="url(#card-shadow)"' : '';
        body.push(`<rect x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.w)}" height="${round(shape.h)}" rx="${round(shape.r || 0)}" fill="${fill}"${fillOpacity}${opacity}${stroke}${shadow}/>`);
      } else if (shape.type === 'text') {
        const centered = shape.align === 'center';
        const tx = round(centered ? shape.x + (shape.w || 0) / 2 : shape.x);
        const anchor = centered ? ' text-anchor="middle"' : '';
        const spans = shape.lines.map((text, index) =>
          `<tspan x="${tx}" y="${round(shape.y + shape.lineHeight * (index + .5))}">${escapeXml(text)}</tspan>`).join('');
        const halo = shape.halo ? ` stroke="${escapeXml(shape.halo)}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : '';
        const opacity = shape.opacity != null ? ` opacity="${shape.opacity}"` : '';
        body.push(`<text font-family="${escapeXml(shape.font.family)}" font-size="${shape.font.size}" font-weight="${shape.font.weight}" fill="${escapeXml(shape.font.color)}"${anchor}${halo}${opacity} dominant-baseline="central">${spans}</text>`);
      } else if (shape.type === 'image') {
        const id = 'clip-' + serial++;
        defs.push(`<clipPath id="${id}"><rect x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.w)}" height="${round(shape.h)}" rx="${shape.r}"/></clipPath>`);
        body.push(`<image href="${escapeXml(shape.src)}" x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.w)}" height="${round(shape.fullH || shape.h)}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${id})"/>`);
      } else if (shape.type === 'path') {
        const dash = shape.dash ? ` stroke-dasharray="${shape.dash}"` : '';
        const cap = shape.round ? ' stroke-linecap="round" stroke-linejoin="round"' : '';
        const opacity = shape.opacity != null ? ` opacity="${shape.opacity}"` : '';
        const start = shape.start ? ` marker-start="url(#${marker(shape.color)})"` : '';
        const end = shape.end ? ` marker-end="url(#${marker(shape.color)})"` : '';
        body.push(`<path d="${shape.d}" fill="none" stroke="${escapeXml(shape.color)}" stroke-width="${shape.width}"${opacity}${dash}${cap}${start}${end}/>`);
      }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${view.width}" height="${view.height}" viewBox="${round(view.x)} ${round(view.y)} ${view.width} ${view.height}">` +
      `<defs>${defs.join('')}</defs><rect x="${round(view.x)}" y="${round(view.y)}" width="${view.width}" height="${view.height}" fill="${escapeXml(view.background)}"/>${body.join('')}</svg>\n`;
  }

  function roundedPath(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function arrowHead(ctx, tip, width) {
    const length = 4.3 * width + 1.5;
    const half = 2.2 * width + 1;
    const backX = tip.x - tip.dx * length;
    const backY = tip.y - tip.dy * length;
    ctx.beginPath();
    ctx.moveTo(backX - tip.dy * half, backY + tip.dx * half);
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(backX + tip.dy * half, backY - tip.dx * half);
    ctx.stroke();
  }

  async function toPNG(view) {
    const scale = Math.min(2, Math.sqrt(16e6 / (view.width * view.height)), 16384 / view.width, 16384 / view.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(view.width * scale));
    canvas.height = Math.max(1, Math.round(view.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.translate(-view.x, -view.y);
    ctx.fillStyle = view.background;
    ctx.fillRect(view.x, view.y, view.width, view.height);
    const images = new Map();
    await Promise.all(view.shapes.filter(shape => shape.type === 'image').map(async shape => {
      const image = new Image();
      image.src = shape.src;
      try {
        await image.decode();
        images.set(shape, image);
      } catch {
        // A broken image leaves its card readable without the picture.
      }
    }));
    for (const shape of view.shapes) {
      ctx.save();
      if (shape.type === 'rect') {
        const baseAlpha = shape.opacity != null ? shape.opacity : 1;
        roundedPath(ctx, shape.x, shape.y, shape.w, shape.h, shape.r || 0);
        if (!isTransparent(shape.fill)) {
          if (shape.fill2) {
            const gradient = ctx.createLinearGradient(shape.x, shape.y, shape.x + shape.w, shape.y + shape.h);
            gradient.addColorStop(0, shape.fill);
            gradient.addColorStop(1, shape.fill2);
            ctx.fillStyle = gradient;
          } else {
            ctx.fillStyle = shape.fill;
          }
          if (shape.shadow) {
            ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
            ctx.shadowBlur = 12;
            ctx.shadowOffsetY = 4;
          }
          ctx.globalAlpha = baseAlpha * (shape.fillOpacity != null ? shape.fillOpacity : 1);
          ctx.fill();
          ctx.shadowColor = 'transparent';
        }
        if (shape.strokeWidth && !isTransparent(shape.stroke)) {
          ctx.globalAlpha = baseAlpha * (shape.strokeOpacity != null ? shape.strokeOpacity : 1);
          ctx.lineWidth = shape.strokeWidth;
          ctx.strokeStyle = shape.stroke;
          ctx.stroke();
        }
      } else if (shape.type === 'text') {
        if (shape.opacity != null) ctx.globalAlpha = shape.opacity;
        ctx.font = shape.font.css;
        ctx.fillStyle = shape.font.color;
        ctx.textBaseline = 'middle';
        const centered = shape.align === 'center';
        ctx.textAlign = centered ? 'center' : 'left';
        const tx = centered ? shape.x + (shape.w || 0) / 2 : shape.x;
        if (shape.halo) {
          ctx.strokeStyle = shape.halo;
          ctx.lineWidth = 3;
          ctx.lineJoin = 'round';
        }
        shape.lines.forEach((text, index) => {
          const ty = shape.y + shape.lineHeight * (index + .5);
          if (shape.halo) ctx.strokeText(text, tx, ty);
          ctx.fillText(text, tx, ty);
        });
      } else if (shape.type === 'image' && images.has(shape)) {
        roundedPath(ctx, shape.x, shape.y, shape.w, shape.h, shape.r);
        ctx.clip();
        ctx.drawImage(images.get(shape), shape.x, shape.y, shape.w, shape.fullH || shape.h);
      } else if (shape.type === 'path') {
        if (shape.opacity != null) ctx.globalAlpha = shape.opacity;
        ctx.strokeStyle = shape.color;
        ctx.lineWidth = shape.width;
        ctx.lineJoin = 'round';
        ctx.lineCap = shape.round ? 'round' : 'butt';
        if (shape.dash) ctx.setLineDash(shape.dash.split(' ').map(Number));
        ctx.stroke(new Path2D(shape.d));
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        for (const tip of [shape.start, shape.end]) if (tip) arrowHead(ctx, tip, shape.width);
      }
      ctx.restore();
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }

  return { scene, toSVG, toPNG };
})();

