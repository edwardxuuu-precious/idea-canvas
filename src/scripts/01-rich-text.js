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

const BIDI_L = 0;
const BIDI_R = 1;
const BIDI_AN = 2;
const BIDI_EN = 3;
const BIDI_W = 4;
const BIDI_NSM = 5;
const BIDI_X = 6;
const BIDI_PACKED_RANGES = [
  [BIDI_R, '13k,19,1,2,2,1:1j,8,2,1,d:1b,y:2,1:2s,f:1,7:1,a:m,1:t,r:2i,b:1l,9:1,4:2,1:n,4,9,3,5:16,3:1f,2:4,9:15,4lh,16r6:1,m:4,hq,1:9,1:48,g:a2,i:1r,2:1h,14:c,37:3y,1s1:7y,1:68,3,2:4,4:13,3:3,1:4k,2:29,7:df,4:7,a:5,a:u,6:6o,v:17,2:y,9:w,6:1x,b:1c,4:3d,16o0:5r,7:30,7:144,2:7h'],
  [BIDI_AN, '16o:5,2i:9,1:1,34,c2:1,28,1ff1:9,6:9,7q:u'],
  [BIDI_EN, '1c:9,3c:1,5,186:9,512,3:5,6:9,se:j,15vp,19q:9,qv:q,13w4:9,250:1d,4xs:a,25h:9'],
  [BIDI_W, '0:8,5:d,5:e,a:6,q:5,q:9,1:z,1:6,2,1:2,2:4,n,v,ch:1,7:d,2:d,5:8,1:g,38:1,8,5:1,1,32,b7,2:2,3a:1,1:1,1,1:1,2i,37,a,7g:3,e0:1,7,6t,75:7,3h:6,cg,6y:3,uq:9,2u,ii:1,8u,k:9,6:a,3,8h,3:1,48:x,14t,1:2,b:2,d:2,d:2,d:1,c:2,2:n,7:1b,1:5,4:5,a:4,b:4,h:1b,1c:1,1:3,1:1,a,1:2,5:5,1,1,1,4,b:1,4:4,5:3,2:f,15:2,4:bp,1x:p,1:43,m:a,l:13,2q:ch,1:9e,74:hf,2:3t,6d:5,e:6,74:2l,y:p,1:2g,c:5x,q:f,1:3,3:o,f,5:1,5:2,2j:1,3,2i,5g:11,9,19:1,1d:f,s:2,1e:e,c:3,4n:3,2r:1,v,534:1r,h3k:1i,92:2,2r,a:1,3k:x,2u,4f:3,c:1,1m:3,ky:1,f44:3j,1c,c:4,2:3,1:7,m:14,fd,49:f,a3:h,1s:1,1i:13,d:2,g:9,m:y,1:i,1:3,43,1:e,a:6,q:5,q:a,3e:6,1:6,1:f,75,1q:24,3:c,3,1ha,ex:6,fi,9t:8,ah:j,16i:c,1uw:s,fsg,f5p:3,318:5x,10:2,3:c3,6:m,f:g,hu:7,32:1,l:1t,3,56:2e,oa,p,v,p,v,p,v,p,v,p,27v,2cw:1,7i:17,4:2r,c:e,2:e,1:e,1:10,l:4,v,1m:5,1p,4y:5,4a:rc,3:g,3:c,3:61,6:b,4,f:b,4:1j,8:9,6:13,8:t,2:b,4:1,e:8,13:9j,8:d,2:c,3:a,3:1k,1,4:f,2:b,4:9,7:42,1:2j,a,sj:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:1,1eke:75,6o:2rz,1bem:1,1eke:1,1eke:1'],
  [BIDI_NSM, 'lc:33,7n:6,7b:18,1,1:1,1:1,1,20:a,1c:k,g,2t:6,2:5,2:1,1:3,z,u:q,2j:a,1m:8,9,o:3,1:8,1:2,1:4,17:2,1n:8,16:n,1:v,1j,1,4:7,4,3:6,a:1,t,1m,4:3,8,k:1,q,2:1,1l,4:1,4:1,2:2,3,u:1,3,b:1,1l,4:4,1:1,4,k:1,m:5,1,1m,2,1:3,8,7:1,b:1,u,1p,c,1e,3,1j,1:2,5:2,1:3,7:1,b:1,t,1m,f:1,k:1,s:1,1l:1,4:3,8,k:1,t,20,7:2,1,2i,2:6,c:7,2q,2:8,b:6,21:1,r,1,1,1j:d,1:4,1:1,5:a,1:z,9,2u:3,1:5,1:1,2:1,p:1,4:2,g:3,d,2:1,6,f,jj:2,qa:2,t:1,u:1,u:1,1s:1,1:6,8,2:a,9,19:2,1,39:1,y,3a:2,4:1,9,6:2,63:1,2,1m,1:6,1,1,2:7,6:9,2,1c:19,2:b,k:3,1c,1:4,1,5,14:8,c:1,w:3,2:1,1:2,1k,1:1,3,1:2,1m:7,2:1,48:2,1:c,1:6,4,6,3:1,5i:1r,k0:w,2da:2,3x,2o:v,fe:3,2z:1,n9w:3,1:9,w:1,28:1,7k,3,4,p:1,5,47:1,q:h,d,12:7,p:a,1a:2,1c,2:3,2:1,13,1v:5,2:1,2:1,c,8,1b,1f,1:2,2:1,5:1,1,16:1,8,6m,2,4,f42:f,4:l,5,hq,kh:f,g:f,r1,6a,45:4,1ae:2,1:1,5:3,14:2,4,4l:1,fx:3,1t:4,8t:1,25:5,1y:a,1d:3,3f,1i:e,15,2:1,a:2,1d:3,2:1,7,1p:2,10:4,1:7,1q,c:1,1g:8,a:3,2,2n:2,2,1:1,6,2,4d,3:7,l:1,1l:1,3,11:6,3:4,1y:5,d,1,1,e:1,2d:7,2:2,1,n,2c:5,1,4:1,1:1,6m:3,6:1,1:1,r:1,2d:7,2,1:1,2y,1,2:5,1,2t,1,2:3,1:4,77:8,1:1,74:1,1,4,40:3,2:1,4,w:5,2:1,14:5,2:3,8,9:5,2:2,1a:c,1:1,5i,1:2,1,5l:6,1:5,2c:l,2:6,1:1,1:1,3e:5,3,1:1,1:6,1,20:1,3,1,9n:1,b:1,1g:4,5,1,n,44l,6:e,8ug:b,3:2,1xc:4,1n:6,t4,1r:3,29,f5k:1,3mp:19,2:m,f4:2,h:7,2:6,u:3,44:2,1iz:1i,4:1d,8,e,m:4,1:e,11s:6,1:g,2:6,1:1,1:4,2s,4g:6,af,1p:3,e4:3,72:1,6r,2,7:1,5,d6:6,31:6,gzhx:6n'],
  [BIDI_X, '9:4,e:4,2s,4ca,1vj:a,t:6,1c,6:3,32u'],
];
let bidiRangeIndex = null;

function getBidiRangeIndex() {
  if (bidiRangeIndex) return bidiRangeIndex;
  const ranges = [];
  for (const [cls, packed] of BIDI_PACKED_RANGES) {
    let prev = 0;
    for (const tok of packed.split(',')) {
      const colon = tok.indexOf(':');
      const gap = parseInt(colon < 0 ? tok : tok.slice(0, colon), 36);
      const span = colon < 0 ? 0 : parseInt(tok.slice(colon + 1), 36);
      const start = prev + gap;
      const end = start + span;
      ranges.push([start, end, cls]);
      prev = end + 1;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  bidiRangeIndex = ranges;
  return ranges;
}

function rfc5893BidiClass(cp) {
  const ranges = getBidiRangeIndex();
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (cp < range[0]) hi = mid - 1;
    else if (cp > range[1]) lo = mid + 1;
    else return range[2];
  }
  return BIDI_L;
}

function decodePunycodeLabel(encoded) {
  const output = [];
  const delim = encoded.lastIndexOf('-');
  if (delim > 0) {
    for (let j = 0; j < delim; j++) {
      const cp = encoded.charCodeAt(j);
      if (cp >= 0x80) return null;
      output.push(cp);
    }
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  let idx = delim > 0 ? delim + 1 : 0;
  while (idx < encoded.length) {
    const oldi = i;
    let w = 1;
    for (let k = 36; ; k += 36) {
      if (idx >= encoded.length) return null;
      const code = encoded.charCodeAt(idx++);
      const digit = code >= 0x30 && code <= 0x39 ? code - 0x30 + 26
        : code >= 0x41 && code <= 0x5a ? code - 0x41
        : code >= 0x61 && code <= 0x7a ? code - 0x61 : -1;
      if (digit < 0 || digit > Math.floor((0x7fffffff - i) / w)) return null;
      i += digit * w;
      const t = k <= bias ? 1 : (k >= bias + 26 ? 26 : k - bias);
      if (digit < t) break;
      if (w > Math.floor(0x7fffffff / (36 - t))) return null;
      w *= 36 - t;
    }
    const len = output.length + 1;
    let delta = oldi === 0 ? Math.floor(i / 700) : (i - oldi) >> 1;
    delta += Math.floor(delta / len);
    let k = 0;
    while (delta > 455) {
      delta = Math.floor(delta / 35);
      k += 36;
    }
    bias = k + Math.floor((36 * delta) / (delta + 38));
    if (Math.floor(i / len) > 0x10ffff - n) return null;
    n += Math.floor(i / len);
    i %= len;
    if (n >= 0xd800 && n <= 0xdfff) return null;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

function encodePunycodeLabel(input) {
  const cps = [...input].map(ch => ch.codePointAt(0));
  const out = [];
  for (const cp of cps) {
    if (cp < 0x80) out.push(String.fromCharCode(cp));
  }
  const basicLen = out.length;
  let handled = basicLen;
  if (basicLen > 0) out.push('-');
  let n = 128;
  let delta = 0;
  let bias = 72;
  const encodeDigit = d => String.fromCharCode(d < 26 ? d + 97 : d + 22);
  while (handled < cps.length) {
    let m = 0x110000;
    for (const cp of cps) if (cp >= n && cp < m) m = cp;
    delta += (m - n) * (handled + 1);
    n = m;
    for (const cp of cps) {
      if (cp < n) delta++;
      else if (cp === n) {
        let q = delta;
        for (let k = 36; ; k += 36) {
          const t = k <= bias ? 1 : (k >= bias + 26 ? 26 : k - bias);
          if (q < t) break;
          out.push(encodeDigit(t + ((q - t) % (36 - t))));
          q = Math.floor((q - t) / (36 - t));
        }
        out.push(encodeDigit(q));
        let d = handled === basicLen ? Math.floor(delta / 700) : delta >> 1;
        d += Math.floor(d / (handled + 1));
        let k = 0;
        while (d > 455) { d = Math.floor(d / 35); k += 36; }
        bias = k + Math.floor((36 * d) / (d + 38));
        delta = 0;
        handled++;
      }
    }
    delta++;
    n++;
  }
  return out.join('');
}

function hasValidIdnaHost(asciiHost) {
  if (!/xn--/i.test(asciiHost)) return true;
  const classified = [];
  let isBidi = false;
  for (const rawLabel of asciiHost.split('.')) {
    if (!rawLabel) continue;
    let label = rawLabel.replace(/%2a/gi, '*');
    if (/^xn--/i.test(rawLabel)) {
      const hasEscapedStar = /%2a/i.test(rawLabel);
      const unescapedRaw = label;
      const tryDecode = candidate => {
        const encoded = candidate.slice(4);
        if (!encoded || encoded.lastIndexOf('-') === 0 || encoded.endsWith('-')) return null;
        return decodePunycodeLabel(encoded);
      };
      const validateLabel = (cand, blinkEscaped) => {
        if (!cand || !/[^\x00-\x7f]/.test(cand) || cand.normalize('NFC') !== cand) return false;
        if (/[\u0000-\u0020\u007f-\u009f#%/:<>?@[\\\]^|.\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(cand)) return false;
        try {
          const rt = new URL(`https://${cand}.example/`).hostname.toLowerCase();
          if (rt === `${rawLabel.toLowerCase()}.example`) return true;
          return !blinkEscaped && cand.includes('*') &&
            encodePunycodeLabel(cand) === unescapedRaw.slice(4).toLowerCase() &&
            rt === `xn--${encodePunycodeLabel(cand.replaceAll('*', '%2A'))}.example`.toLowerCase();
        } catch {
          return false;
        }
      };
      const blinkCand = hasEscapedStar ? tryDecode(rawLabel) : null;
      const blinkUnescaped = blinkCand && /%2a/i.test(blinkCand) ? blinkCand.replace(/%2a/gi, '*') : null;
      const plainCand = tryDecode(unescapedRaw);
      if (blinkUnescaped && validateLabel(blinkUnescaped, true)) {
        label = blinkUnescaped;
      } else if (plainCand && validateLabel(plainCand, false)) {
        label = plainCand;
      } else {
        return false;
      }
    }
    if (/^\p{M}/u.test(label) || /\u0674\u200c/.test(label)) return false;
    const classes = [];
    for (const ch of label) {
      const cls = rfc5893BidiClass(ch.codePointAt(0));
      if (cls === BIDI_R || cls === BIDI_AN) isBidi = true;
      classes.push(cls);
    }
    classified.push(classes);
  }
  if (!isBidi) return true;
  for (const classes of classified) {
    const first = classes[0];
    if (first !== BIDI_L && first !== BIDI_R) return false;
    let lastIdx = classes.length - 1;
    while (lastIdx >= 0 && classes[lastIdx] === BIDI_NSM) lastIdx--;
    const last = classes[lastIdx];
    if (first === BIDI_R) {
      let hasEN = false;
      let hasAN = false;
      for (const cls of classes) {
        if (cls === BIDI_L || cls === BIDI_X) return false;
        if (cls === BIDI_EN) hasEN = true;
        else if (cls === BIDI_AN) hasAN = true;
      }
      if (hasEN && hasAN) return false;
      if (last !== BIDI_R && last !== BIDI_EN && last !== BIDI_AN) return false;
    } else {
      for (const cls of classes) {
        if (cls === BIDI_R || cls === BIDI_AN || cls === BIDI_X) return false;
      }
      if (last !== BIDI_L && last !== BIDI_EN) return false;
    }
  }
  return true;
}

function safeExternalUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = trimUnicode(value);
  if (!/^https?:\/\/(?![/?#])/i.test(trimmed) || unsafeExternalUrlCharRe.test(trimmed)) return null;
  const ipv6Match = trimmed.match(/^https?:\/\/(?:[^/?#]*@)?\[([^\]]+)\]/i);
  if (ipv6Match) {
    const ipv6 = ipv6Match[1];
    if (/^:(?!:)/.test(ipv6) || /(?:^|[^:]):$/.test(ipv6)) return null;
    const tail = ipv6.slice(ipv6.lastIndexOf(':') + 1);
    if (tail.includes('.') && tail.split('.').some(octet => /^0\d+/.test(octet))) return null;
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname || parsed.hostname.replace(/%2a/gi, '*').includes('%')) return null;
    if (!hasValidIdnaHost(parsed.hostname)) return null;
    return parsed.href;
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
        replaceNodes.every(node => node.nodeType === Node.TEXT_NODE && !node.textContent.trim());
      if (isInterBlockWhitespace && activeList) {
        const nlCount = (replaceNodes.map(node => node.textContent).join('').match(/\r?\n/g) || []).length;
        for (let i = 1; i < replaceNodes.length; i++) replaceNodes[i].remove();
        if (nlCount <= 1) {
          replaceNodes[0].remove();
        } else {
          const frag = document.createDocumentFragment();
          for (let i = 0; i < nlCount - 1; i++) {
            const blank = document.createElement('div');
            blank.append(document.createElement('br'));
            frag.append(blank);
          }
          replaceNodes[0].replaceWith(frag);
          activeList = null;
        }
        return;
      }
      activeList = null;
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

  const hasBlockDescendant = node => node.nodeType === Node.ELEMENT_NODE &&
    Boolean(node.querySelector('div,p,ul,ol,h3,blockquote,pre'));

  let child = root.firstChild;
  while (child) {
    if (child.nodeType === Node.ELEMENT_NODE && (blockTags.has(child.tagName) || hasBlockDescendant(child))) {
      const nextChild = child.nextSibling;
      if (child.tagName === 'DIV' || child.tagName === 'P') {
        if (hasBlockDescendant(child)) {
          activeList = null;
          normalizeChecklistBlocks(child);
        } else {
          normalizeRun([child], [...child.childNodes], child.tagName.toLowerCase(), false, false, true);
        }
      } else if (!blockTags.has(child.tagName)) {
        activeList = null;
        normalizeChecklistBlocks(child);
      } else {
        activeList = null;
      }
      child = nextChild;
      continue;
    }
    const run = [];
    const hasPrevBlock = Boolean(child.previousSibling);
    while (child && !(child.nodeType === Node.ELEMENT_NODE && (blockTags.has(child.tagName) || hasBlockDescendant(child)))) {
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
        const prevBlock = node.previousSibling?.nodeType === Node.ELEMENT_NODE && blockTags.has(node.previousSibling.tagName);
        const nextBlock = node.nextSibling?.nodeType === Node.ELEMENT_NODE && blockTags.has(node.nextSibling.tagName);
        if ((prevBlock || nextBlock) && !node.textContent.trim()) {
          const nls = (node.textContent.match(/\r?\n/g) || []).length;
          if (prevBlock) {
            if (nls > 1) parts.push('\n'.repeat(nls - 1));
          } else if (nls > 1) {
            parts.push('\n'.repeat(nls));
          }
        } else {
          parts.push(node.textContent);
        }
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

