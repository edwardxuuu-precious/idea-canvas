#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { domainToASCII, domainToUnicode, fileURLToPath, pathToFileURL } from 'node:url';

const SUPPORTED_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const VALID_TONES = new Set(['topic', 'idea', 'question', 'action', 'reference']);
const VALID_EDGE_KINDS = new Set(['branch', 'link']);
const VALID_PRIORITIES = new Set(['none', 'high', 'medium', 'low', 'star']);
const SIZE_LIMIT = 1_000_000;
const COORD_LIMIT = 1_000_000_000;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_LAST_OPENED_AT = 9_999_999_999_999;
const BOARD_ORG_KEYS = ['groupId', 'pinned', 'archived', 'lastOpenedAt'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export class CanvasToolError extends Error {
  constructor(message, code = 'canvas_error') {
    super(message);
    this.code = code;
  }
}

export function getConfig(overrides = {}) {
  const dataDir =
    overrides.dataDir ??
    process.env.IDEA_CANVAS_DATA_DIR ??
    path.join(os.homedir(), 'Library', 'Application Support', '想法画布');
  const port = Number(overrides.port ?? process.env.IDEA_CANVAS_PORT ?? 47471);
  return { dataDir, port };
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalJSON(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJSON(item))).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

export function boardDigest(board) {
  const { view: _view, ...rest } = board;
  return sha256Hex(canonicalJSON(rest));
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const ASCII_URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const FORBIDDEN_HTTP_URL_CHAR_RE = /[\s\u0000-\u001f\u007f\u0085\u200B\uFEFF\\]/;

function trimUnicode(value) {
  return String(value).replace(/^[\s\u0085\u200B\uFEFF]+|[\s\u0085\u200B\uFEFF]+$/g, '');
}

// Exact ICU Unicode Bidi_Class buckets for RFC 5893 §2 (1: R|AL, 2: AN, 3: EN, 4: ES|CS|ET|ON|BN, 5: NSM, 6: other; default 0: L).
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

function hasValidIdnaHost(asciiHost) {
  if (asciiHost.includes('%') || asciiHost.includes('*')) return false;
  if (!/xn--/i.test(asciiHost)) return true;
  const classified = [];
  let isBidi = false;
  for (const rawLabel of asciiHost.split('.')) {
    if (!rawLabel) continue;
    let label = rawLabel;
    if (/^xn--/i.test(rawLabel)) {
      const encoded = rawLabel.slice(4);
      if (!encoded || encoded.lastIndexOf('-') === 0 || encoded.endsWith('-')) return false;
      label = domainToUnicode(rawLabel);
      if (!label || !/[^\x00-\x7f]/.test(label)) return false;
      if (label.normalize('NFC') !== label) return false;
      if (domainToASCII(label) !== rawLabel.toLowerCase()) return false;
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

function safeLinkHref(url) {
  if (typeof url !== 'string') return null;
  const trimmed = trimUnicode(url);
  if (!/^https?:\/\/[^/?#]/i.test(trimmed) || FORBIDDEN_HTTP_URL_CHAR_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname || parsed.hostname.includes('%') || parsed.hostname.includes('*')) return null;
    if (parsed.hostname.startsWith('[')) {
      const auth = trimmed.slice(trimmed.indexOf('://') + 3).split(/[/?#]/, 1)[0];
      const hostPort = auth.slice(auth.lastIndexOf('@') + 1);
      const ipv6Match = hostPort.match(/^\[([^\]]+)\]/);
      if (!ipv6Match) return null;
      const ipv6 = ipv6Match[1];
      if (/[^0-9a-fA-F:.]/.test(ipv6) || /^:(?!:)/.test(ipv6) || /(?:^|[^:]):$/.test(ipv6)) return null;
      const tail = ipv6.slice(ipv6.lastIndexOf(':') + 1);
      if (tail.includes('.') && tail.split('.').some((octet) => !/^(?:0|[1-9]\d*)$/.test(octet))) return null;
    }
    if (!hasValidIdnaHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function cleanSourceUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  if (Buffer.byteLength(rawUrl, 'utf8') > 4096 || ASCII_CONTROL_RE.test(rawUrl)) return null;
  const trimmed = trimUnicode(rawUrl);
  if (!trimmed) return null;
  if (ASCII_URI_SCHEME_RE.test(trimmed)) {
    return safeLinkHref(trimmed) ? trimmed : null;
  }
  return trimmed;
}

function isValidSourceUrl(value) {
  return cleanSourceUrl(value) !== null;
}

function unescapeHtml(text) {
  return String(text || '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function extractBodyWithLinks(node) {
  const plain = typeof node?.body === 'string' ? node.body : '';
  const rich = typeof node?.richBody === 'string' ? node.richBody : '';
  if (!rich || !/<a\b/i.test(rich)) return plain;
  const anchorRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  const hrefs = [];
  for (const m of rich.matchAll(anchorRe)) {
    const href = safeLinkHref(unescapeHtml(m[1] ?? m[2] ?? ''));
    if (href) hrefs.push(href);
  }
  if (!hrefs.length || hrefs.every((href) => plain.includes(href) || plain.includes(href.replace(/\/$/, '')))) {
    return plain;
  }
  let sentinel = '\u0000IDL';
  while (rich.includes(sentinel)) sentinel += '_';
  const placeholders = [];
  const withPlaceholders = rich
    .replace(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi, '')
    .replace(anchorRe, (_, dHref, sHref, inner) => {
      const href = safeLinkHref(unescapeHtml(dHref ?? sHref ?? ''));
      const label = unescapeHtml(inner.replace(/<[^>]+>/g, '')).trim();
      const idx = placeholders.length;
      placeholders.push(href && label ? `[${label}](${href})` : label);
      return `${sentinel}${idx}\u0000`;
    })
    .replace(/<(?:p|div)\b[^>]*>\s*<br\s*\/?>\s*<\/(?:p|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<\/li>/gi, '</li>')
    .replace(/<\/li>\s*(?=<li\b)/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/([^\n])<(?:ul|ol)\b[^>]*>/gi, '$1\n')
    .replace(/<\/?(?:ul|ol)\b[^>]*>/gi, '')
    .replace(/([^\n])<li\b/gi, '$1\n<li')
    .replace(/<li\b[^>]*\bdata-done\s*=\s*(?:"true"|'true')[^>]*>/gi, '- [x] ')
    .replace(/<li\b[^>]*\bdata-done\s*=\s*(?:"false"|'false')[^>]*>/gi, '- [ ] ')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');
  const escapedSentinel = sentinel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const placeholderRe = new RegExp(`${escapedSentinel}(\\d+)\\u0000`, 'g');
  return unescapeHtml(withPlaceholders)
    .replace(placeholderRe, (_, idx) => placeholders[Number(idx)])
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
    .replace(/\n{3,}/g, '\n\n');
}

const INLINE_URL_TOKEN_RE =
  /（(https?:\/\/[^\s）<>"']+)）|(https?:\/\/[^\s<>"'，。；：！？、【】《》「」『』（）\[\]]+)/gi;
const CN_LABEL_BOUNDARY_RE = /[（）()\n；·，。：]/;
const MAX_LINK_NESTING = 32;

function scanMarkdownLink(text, start) {
  if (text[start] !== '[') return null;
  let bracketDepth = 1;
  let j = start + 1;
  while (j < text.length && bracketDepth > 0) {
    const ch = text[j];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '[') {
      bracketDepth += 1;
      if (bracketDepth > MAX_LINK_NESTING) return null;
    } else if (ch === ']') {
      bracketDepth -= 1;
    }
    if (bracketDepth > 0) j += 1;
  }
  if (bracketDepth !== 0) return null;
  const label = text.slice(start + 1, j);
  if (!label.trim() || text[j + 1] !== '(') return null;
  const urlStart = j + 2;
  if (!/^https?:\/\//i.test(text.slice(urlStart, urlStart + 8))) return null;
  let parenDepth = 1;
  let k = urlStart;
  while (k < text.length && parenDepth > 0) {
    const ch = text[k];
    if (/[\s\u0000-\u001f\u007f]/.test(ch)) return null;
    if (ch === '(') {
      parenDepth += 1;
      if (parenDepth > MAX_LINK_NESTING) return null;
    } else if (ch === ')') {
      parenDepth -= 1;
    }
    if (parenDepth > 0) k += 1;
  }
  if (parenDepth !== 0) return null;
  const rawUrl = text.slice(urlStart, k);
  const href = safeLinkHref(rawUrl);
  return href ? { start, end: k + 1, label, url: rawUrl, href } : null;
}

function findMarkdownLinks(text) {
  if (!text) return [];
  let closePos = text.indexOf('](');
  if (closePos === -1) return [];
  const matches = [];
  let idx = text.indexOf('[');
  while (idx !== -1 && closePos !== -1) {
    if (closePos < idx) {
      closePos = text.indexOf('](', idx);
      if (closePos === -1) break;
    }
    const md = scanMarkdownLink(text, idx);
    if (md) {
      matches.push(md);
      idx = text.indexOf('[', md.end);
    } else {
      idx = text.indexOf('[', idx + 1);
    }
  }
  return matches;
}

function findInlineLinks(text) {
  if (!text) return [];
  const mdLinks = findMarkdownLinks(text);
  if (!text.includes('（')) return mdLinks;
  const all = [];
  let cursor = 0;
  const scanCnGap = (from, to) => {
    if (to <= from) return;
    const slice = text.slice(from, to);
    if (!slice.includes('（') || !/https?:\/\//i.test(slice)) return;
    INLINE_URL_TOKEN_RE.lastIndex = 0;
    let lastIndex = 0;
    let m;
    while ((m = INLINE_URL_TOKEN_RE.exec(slice)) !== null) {
      if (!m[1]) {
        lastIndex = m.index + m[0].length;
        continue;
      }
      const gap = slice.slice(lastIndex, m.index);
      let cut = gap.length;
      while (cut > 0 && !CN_LABEL_BOUNDARY_RE.test(gap[cut - 1])) cut -= 1;
      let rawLabel = gap.slice(cut);
      if (/https?:\/\//i.test(rawLabel)) rawLabel = rawLabel.replace(/^[\s\S]*https?:\/\//i, '');
      const trimmedLead = rawLabel.replace(/^\s+/, '');
      if (!trimmedLead) {
        INLINE_URL_TOKEN_RE.lastIndex = m.index + 1;
        lastIndex = m.index + 1;
        continue;
      }
      const href = safeLinkHref(m[1]);
      if (href) {
        all.push({
          start: from + m.index - trimmedLead.length,
          end: from + m.index + m[0].length,
          label: trimmedLead,
          url: m[1],
          href,
        });
      }
      lastIndex = m.index + m[0].length;
    }
  };
  for (const link of mdLinks) {
    scanCnGap(cursor, link.start);
    all.push(link);
    cursor = link.end;
  }
  scanCnGap(cursor, text.length);
  return all;
}

function renderInlineLinksHtml(text) {
  const links = findInlineLinks(text);
  if (links.length === 0) return escapeHtml(text);
  let out = '';
  let last = 0;
  for (const link of links) {
    out += escapeHtml(text.slice(last, link.start));
    out += `<a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label.trim())}</a>`;
    last = link.end;
  }
  return out + escapeHtml(text.slice(last));
}

function bodyToRichHtml(body) {
  if (!body) return '';
  const lines = body.split(/\r?\n/);
  const checklistRe = /^(\s*[-*]\s*\[)([ xX✓])(\]\s+)(.*)$/;
  const out = [];
  let inList = false;
  for (const line of lines) {
    const cm = line.match(checklistRe);
    if (cm) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      const done = cm[2] === ' ' ? 'false' : 'true';
      out.push(`<li data-done="${done}">${renderInlineLinksHtml(cm[4])}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(line ? `<p>${renderInlineLinksHtml(line)}</p>` : '<p><br></p>');
    }
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

export function makeRichBody(body) {
  if (!body) return undefined;
  if (findInlineLinks(body).length === 0) return undefined;
  return bodyToRichHtml(body);
}

const CHECKLIST_LINE_RE = /^\s*[-*]\s*\[([ xX✓])\]\s+(.*)$/;

function stripInlineLinks(text) {
  const raw = String(text || '');
  const links = findInlineLinks(raw);
  if (links.length === 0) return raw;
  let out = '';
  let last = 0;
  for (const link of links) {
    out += raw.slice(last, link.start);
    out += link.label;
    last = link.end;
  }
  return out + raw.slice(last);
}

function visualCharUnits(text) {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp > 255) units += 1;
    else if (' .,:;!|ilI()/'.includes(ch)) units += 0.36;
    else units += 0.58;
  }
  return units;
}

function wrappedLineCount(text, maxPx, fontPx, slack = 0.95) {
  if (!text || !text.trim()) return 0;
  const usable = Math.max(fontPx * 2, maxPx * slack);
  let total = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      total += 1;
      continue;
    }
    total += Math.max(1, Math.ceil((visualCharUnits(line) * fontPx) / usable));
  }
  return total;
}

export function estimateCardHeight(cardOrTitle, bodyArg, hasMetaArg = false) {
  const card =
    cardOrTitle && typeof cardOrTitle === 'object'
      ? cardOrTitle
      : { title: cardOrTitle, body: bodyArg, note: hasMetaArg ? 'meta' : '' };
  const options = cardOrTitle && typeof cardOrTitle === 'object' && bodyArg && typeof bodyArg === 'object' ? bodyArg : {};

  const title = typeof card.title === 'string' ? card.title.trim() : '';
  const rawBody = typeof card.body === 'string' ? card.body.trim() : '';
  const tone = card.tone || 'reference';
  const w = Number.isFinite(card.w) && card.w > 0 ? card.w : 310;
  const depth = Number.isFinite(options.depth) ? options.depth : tone === 'topic' ? 1 : 3;
  const validTagIds = options.validTagIds instanceof Set ? options.validTagIds : null;

  const rawLines = rawBody ? rawBody.split(/\r?\n/) : [];
  let doneCount = 0;
  let openChecks = 0;
  const visibleBodyLines = [];
  for (const line of rawLines) {
    const match = line.match(CHECKLIST_LINE_RE);
    if (match) {
      if (match[1] !== ' ') {
        doneCount += 1;
      } else {
        openChecks += 1;
        visibleBodyLines.push({ text: stripInlineLinks(match[2]), indent: 22 });
      }
    } else {
      visibleBodyLines.push({ text: stripInlineLinks(line), indent: 0 });
    }
  }

  const tagCount = Array.isArray(card.tags)
    ? validTagIds
      ? card.tags.filter((id) => validTagIds.has(id)).length
      : card.tags.length
    : 0;
  const hasChecklist = doneCount + openChecks > 0;
  const hasSourceOrNote =
    (Array.isArray(card.sources) && card.sources.length > 0) ||
    (typeof card.note === 'string' && card.note.trim().length > 0);
  const chips =
    (card.subBoardId ? 1 : 0) +
    tagCount +
    (card.priority && card.priority !== 'none' ? 1 : 0) +
    (card.pinned ? 1 : 0) +
    (hasSourceOrNote ? 1 : 0) +
    (hasChecklist ? 1 : 0);

  const isHeroTopic = tone === 'topic' && depth < 3;

  if (!rawBody) {
    if (!title) return chips > 0 ? 76 : 38;
    const titleFont = isHeroTopic ? 17 : tone === 'topic' ? 15.5 : 14.5;
    if (chips > 0) {
      const innerW = Math.max(120, w - 30 - (card.status ? 16 : 0));
      const titleLineH = isHeroTopic ? titleFont * 1.3 : titleFont * 1.38;
      const titleLines = Math.min(2, wrappedLineCount(title, innerW, titleFont, 0.96));
      const titleH = titleLines * titleLineH;
      const metaInnerW = Math.max(120, w - 30);
      const metaRows = Math.max(1, Math.ceil((chips * 68) / metaInnerW));
      const metaH = 19 + metaRows * 22 + (metaRows - 1) * 5;
      return Math.min(SIZE_LIMIT, Math.max(38, Math.round(22 + titleH + metaH)));
    }
    const padX = card.status ? 66 : isHeroTopic ? 50 : 42;
    const wraps = visualCharUnits(title) * titleFont > 254 - padX;
    if (isHeroTopic) return wraps ? 66 : 52;
    if (tone === 'topic') return wraps ? 60 : 44;
    return wraps ? 58 : 42;
  }

  const padY = isHeroTopic ? 36 : 29;
  const padX = isHeroTopic ? 42 : 34;
  const innerW = Math.max(120, w - padX);
  const titleFont = isHeroTopic ? (depth === 0 ? 23 : depth === 2 ? 17 : 19) : 15.5;
  const titleLineH = isHeroTopic ? titleFont * 1.3 : 15.5 * 1.38;
  const titleW = innerW - (card.status ? 16 : 0);
  const titleLines = title ? wrappedLineCount(title, titleW, titleFont, 0.96) : 0;
  const titleH = titleLines > 0 ? titleLines * titleLineH + 6 : 0;

  let bodyH = 0;
  const bodyLineH = 13.5 * 1.66;
  const hasRichLinks = rawBody !== stripInlineLinks(rawBody);
  for (const item of visibleBodyLines) {
    const t = item.text.trim();
    if (!t) {
      bodyH += bodyLineH;
      continue;
    }
    const usable = Math.max(27, (innerW - item.indent) * 0.95);
    bodyH += Math.max(1, Math.ceil((visualCharUnits(t) * 13.5) / usable)) * bodyLineH + (hasRichLinks ? 6 : 0);
  }
  if (hasRichLinks && visibleBodyLines.length > 0) bodyH -= 6;
  if (doneCount > 0) bodyH += 26;

  let metaH = 0;
  if (chips > 0) {
    const metaRows = Math.max(1, Math.ceil((chips * 68) / innerW));
    metaH = 19 + metaRows * 22 + (metaRows - 1) * 5;
  }

  return Math.min(SIZE_LIMIT, Math.max(38, Math.round(padY + titleH + bodyH + metaH)));
}

export function isValidId(value) {
  return typeof value === 'string' && ID_RE.test(value);
}

const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function containsLoneSurrogate(value) {
  if (typeof value === 'string') return LONE_SURROGATE_RE.test(value);
  if (Array.isArray(value)) return value.some(containsLoneSurrogate);
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (LONE_SURROGATE_RE.test(k) || containsLoneSurrogate(v)) return true;
    }
  }
  return false;
}

function lstatOrNull(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

function resolveCanonicalDir(dir) {
  let cur = path.resolve(dir);
  const trailing = [];
  while (true) {
    try {
      const real = fs.realpathSync(cur);
      return trailing.length ? path.join(real, ...trailing.reverse()) : real;
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      const parent = path.dirname(cur);
      if (parent === cur) return cur;
      trailing.push(path.basename(cur));
      cur = parent;
    }
  }
}

function assertSafeGitDirPath(dirPath, allowedSymlinks) {
  const resolved = path.resolve(dirPath);
  const parts = resolved.split(path.sep).filter(Boolean);
  let cur = path.parse(resolved).root;
  for (const part of parts) {
    cur = path.join(cur, part);
    const st = lstatOrNull(cur);
    if (!st) {
      throw new CanvasToolError(`找不到 Git 基线目录：${resolved}`, 'invalid_mirror');
    }
    if (st.isSymbolicLink()) {
      if (!allowedSymlinks.has(cur)) {
        throw new CanvasToolError(`Git 基线路径不能包含符号链接：${cur}`, 'invalid_mirror');
      }
      continue;
    }
    if (!st.isDirectory()) {
      throw new CanvasToolError(`Git 基线目录必须是当前用户拥有的普通目录，且不能是符号链接：${cur}`, 'invalid_mirror');
    }
  }
  const leaf = lstatOrNull(resolved);
  if (!leaf || !leaf.isDirectory() || leaf.uid !== process.getuid()) {
    throw new CanvasToolError(`Git 基线目录必须是当前用户拥有的普通目录，且不能是符号链接：${resolved}`, 'invalid_mirror');
  }
  return resolved;
}

function assertSafeGitReferencePath(baseDir, rawTarget, allowedSymlinks) {
  if (typeof rawTarget !== 'string' || !rawTarget || rawTarget.includes('\0')) {
    throw new CanvasToolError(`Git 基线引用路径无效：${String(rawTarget)}`, 'invalid_mirror');
  }
  let cursor = rawTarget.startsWith('/') ? '/' : assertSafeGitDirPath(baseDir, allowedSymlinks);
  for (const seg of rawTarget.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      cursor = path.dirname(cursor);
      continue;
    }
    cursor = path.join(cursor, seg);
    const st = lstatOrNull(cursor);
    if (!st) {
      throw new CanvasToolError(`找不到 Git 基线目录：${cursor}`, 'invalid_mirror');
    }
    if (st.isSymbolicLink()) {
      if (!allowedSymlinks.has(cursor)) {
        throw new CanvasToolError(`Git 基线路径不能包含符号链接：${cursor}`, 'invalid_mirror');
      }
      try {
        cursor = fs.realpathSync(cursor);
      } catch {
        throw new CanvasToolError(`找不到 Git 基线目录：${cursor}`, 'invalid_mirror');
      }
      continue;
    }
    if (!st.isDirectory()) {
      throw new CanvasToolError(`Git 基线目录必须是当前用户拥有的普通目录，且不能是符号链接：${cursor}`, 'invalid_mirror');
    }
  }
  return assertSafeGitDirPath(cursor, allowedSymlinks);
}

function assertSafeRegularFile(filePath, label, { allowMissing = false } = {}) {
  const stat = lstatOrNull(filePath);
  if (!stat) {
    if (allowMissing) return null;
    throw new CanvasToolError(`找不到${label}：${filePath}`, 'mirror_not_found');
  }
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1) {
    throw new CanvasToolError(`${label}必须是当前用户拥有的普通文件，且不能是符号链接或硬链接：${filePath}`, 'invalid_mirror');
  }
  return stat;
}

function safeReadRegularFile(filePath, label, { allowMissing = false } = {}) {
  const stat = assertSafeRegularFile(filePath, label, { allowMissing });
  if (!stat) return null;
  let fd = -1;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile() || fstat.uid !== process.getuid() || fstat.nlink !== 1) {
      throw new CanvasToolError(`${label}必须是当前用户拥有的普通文件，且不能是符号链接或硬链接：${filePath}`, 'invalid_mirror');
    }
    return { text: fs.readFileSync(fd, 'utf8'), stat: fstat };
  } finally {
    if (fd >= 0) fs.closeSync(fd);
  }
}

function atomicWriteFile(targetPath, content, { mode = 0o644, label = '目标文件' } = {}) {
  assertSafeRegularFile(targetPath, label, { allowMissing: true });
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${randomUUID()}.tmp`);
  let fd = -1;
  try {
    fd = fs.openSync(
      tmpPath,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
      mode,
    );
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) throw new Error('short write');
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = -1;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd >= 0) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function validateGroups(groups, label) {
  if (groups === undefined || groups === null) return;
  if (!Array.isArray(groups)) {
    throw new CanvasToolError(`${label}画布分组列表格式无效。`, 'invalid_workspace');
  }
  const groupIds = new Set();
  for (const group of groups) {
    if (!isPlainObject(group)) {
      throw new CanvasToolError(`${label}画布分组项格式无效。`, 'invalid_workspace');
    }
    if (!isValidId(group.id) || groupIds.has(group.id)) {
      throw new CanvasToolError(`${label}画布分组 ID 无效或重复：${group.id}`, 'invalid_workspace');
    }
    groupIds.add(group.id);
    if (typeof group.name !== 'string') {
      throw new CanvasToolError(`${label}画布分组名称必须是字符串：${group.id}`, 'invalid_workspace');
    }
    const nameLen = [...trimUnicode(group.name)].length;
    if (nameLen < 1 || nameLen > 40) {
      throw new CanvasToolError(`${label}画布分组名称不能为空且不能超过 40 个字符：${group.id}`, 'invalid_workspace');
    }
    if (typeof group.color !== 'string' || !HEX_COLOR_RE.test(group.color)) {
      throw new CanvasToolError(`${label}画布分组颜色无效：${group.id}`, 'invalid_workspace');
    }
  }
}

function validateBoardOrgSettings(settings, boardId, label) {
  if (!isPlainObject(settings)) return;
  if (settings.groupId !== undefined && settings.groupId !== null && !isValidId(settings.groupId)) {
    throw new CanvasToolError(`${label}画布分组引用无效：${boardId}`, 'invalid_workspace');
  }
  if (settings.pinned !== undefined && settings.pinned !== null && typeof settings.pinned !== 'boolean') {
    throw new CanvasToolError(`${label}画布置顶字段类型无效：${boardId}`, 'invalid_workspace');
  }
  if (settings.archived !== undefined && settings.archived !== null && typeof settings.archived !== 'boolean') {
    throw new CanvasToolError(`${label}画布归档字段类型无效：${boardId}`, 'invalid_workspace');
  }
  if (
    settings.lastOpenedAt !== undefined &&
    settings.lastOpenedAt !== null &&
    (typeof settings.lastOpenedAt !== 'number' ||
      !Number.isFinite(settings.lastOpenedAt) ||
      settings.lastOpenedAt < 0 ||
      settings.lastOpenedAt > MAX_LAST_OPENED_AT)
  ) {
    throw new CanvasToolError(`${label}画布最近打开时间无效：${boardId}`, 'invalid_workspace');
  }
}

export function validateWorkspace(space, label = '画布工作区') {
  if (!space || typeof space !== 'object' || ![1, 2, 3].includes(space.version)) {
    throw new CanvasToolError(`${label}版本号无效。`, 'invalid_workspace');
  }
  if (containsLoneSurrogate(space)) {
    throw new CanvasToolError(`${label}包含无效的 Unicode 代理字符。`, 'invalid_workspace');
  }
  if (!Array.isArray(space.boards) || space.boards.length === 0) {
    throw new CanvasToolError(`${label}缺少画布列表。`, 'invalid_workspace');
  }
  validateGroups(space.groups, label);
  const boardIds = new Set();
  for (const board of space.boards) {
    if (!board || !isValidId(board.id) || boardIds.has(board.id)) {
      throw new CanvasToolError(`${label}画布 ID 无效或重复。`, 'invalid_workspace');
    }
    boardIds.add(board.id);
    if (typeof board.name !== 'string') {
      throw new CanvasToolError(`${label}画布名称无效。`, 'invalid_workspace');
    }
    validateBoardOrgSettings(board.settings, board.id, label);
    if (board.view !== null) {
      if (!board.view || typeof board.view !== 'object' || Array.isArray(board.view)) {
        throw new CanvasToolError(`${label}画布视图格式无效。`, 'invalid_workspace');
      }
      const { x, y, scale } = board.view;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(scale) ||
        x < -COORD_LIMIT ||
        x > COORD_LIMIT ||
        y < -COORD_LIMIT ||
        y > COORD_LIMIT ||
        scale < 0.08 ||
        scale > 3
      ) {
        throw new CanvasToolError(`${label}画布视图位置或缩放无效。`, 'invalid_workspace');
      }
    }
    if (!Array.isArray(board.nodes) || !Array.isArray(board.edges)) {
      throw new CanvasToolError(`${label}缺少节点或连线数组。`, 'invalid_workspace');
    }
    const cardIds = new Set();
    for (const card of board.nodes) {
      if (!card || !isValidId(card.id) || cardIds.has(card.id)) {
        throw new CanvasToolError(`${label}卡片 ID 无效或重复：${card?.id}`, 'invalid_workspace');
      }
      cardIds.add(card.id);
      if (
        !Number.isFinite(card.x) ||
        !Number.isFinite(card.y) ||
        !Number.isFinite(card.w) ||
        !Number.isFinite(card.h) ||
        card.x < -COORD_LIMIT ||
        card.x > COORD_LIMIT ||
        card.y < -COORD_LIMIT ||
        card.y > COORD_LIMIT ||
        card.w < 64 ||
        card.w > SIZE_LIMIT ||
        card.h < 36 ||
        card.h > SIZE_LIMIT
      ) {
        throw new CanvasToolError(`${label}卡片坐标或尺寸无效：${card.id}`, 'invalid_workspace');
      }
      if (!VALID_TONES.has(card.tone) || typeof card.title !== 'string' || typeof card.body !== 'string') {
        throw new CanvasToolError(`${label}卡片类型或文本无效：${card.id}`, 'invalid_workspace');
      }
      if (card.richBody !== undefined && card.richBody !== null && typeof card.richBody !== 'string') {
        throw new CanvasToolError(`${label}卡片富文本无效：${card.id}`, 'invalid_workspace');
      }
      if (card.subBoardId !== undefined && card.subBoardId !== null && !isValidId(card.subBoardId)) {
        throw new CanvasToolError(`${label}子画布 ID 无效：${card.id}`, 'invalid_workspace');
      }
      if (card.status !== undefined && card.status !== null && typeof card.status !== 'string') {
        throw new CanvasToolError(`${label}卡片状态字段类型无效：${card.id}`, 'invalid_workspace');
      }
      if (card.priority !== undefined && card.priority !== null && (typeof card.priority !== 'string' || !VALID_PRIORITIES.has(card.priority))) {
        throw new CanvasToolError(`${label}卡片优先级字段无效：${card.id}`, 'invalid_workspace');
      }
      if (card.tags !== undefined && card.tags !== null && (!Array.isArray(card.tags) || !card.tags.every((t) => typeof t === 'string'))) {
        throw new CanvasToolError(`${label}卡片标签字段类型无效：${card.id}`, 'invalid_workspace');
      }
      if (card.pinned !== undefined && card.pinned !== null && typeof card.pinned !== 'boolean') {
        throw new CanvasToolError(`${label}卡片固定字段类型无效：${card.id}`, 'invalid_workspace');
      }
      if (card.order !== undefined && card.order !== null && (typeof card.order !== 'number' || !Number.isFinite(card.order))) {
        throw new CanvasToolError(`${label}卡片排序字段类型无效：${card.id}`, 'invalid_workspace');
      }
      if (card.note !== undefined && card.note !== null) {
        if (typeof card.note !== 'string') {
          throw new CanvasToolError(`${label}卡片备注无效：${card.id}`, 'invalid_workspace');
        }
        if (Buffer.byteLength(card.note, 'utf8') > 16_000) {
          throw new CanvasToolError(`${label}卡片备注超出 16KB 限制：${card.id}`, 'note_too_long');
        }
      }
      if (card.sources !== undefined && card.sources !== null) {
        if (!Array.isArray(card.sources)) {
          throw new CanvasToolError(`${label}卡片来源列表无效：${card.id}`, 'invalid_workspace');
        }
        if (card.sources.length > 64) {
          throw new CanvasToolError(`${label}卡片来源数量超出 64 条限制：${card.id}`, 'too_many_sources');
        }
        for (const src of card.sources) {
          const trimmedLabel = typeof src?.label === 'string' ? trimUnicode(src.label) : '';
          if (
            !src ||
            typeof src !== 'object' ||
            !trimmedLabel ||
            Buffer.byteLength(trimmedLabel, 'utf8') > 600 ||
            (src.url !== undefined && src.url !== null && !isValidSourceUrl(src.url))
          ) {
            throw new CanvasToolError(`${label}卡片来源项无效或超出长度限制：${card.id}`, 'invalid_workspace');
          }
        }
      }
    }
    const edgeIds = new Set();
    const pairs = new Set();
    for (const edge of board.edges) {
      if (!edge || !isValidId(edge.id) || edgeIds.has(edge.id)) {
        throw new CanvasToolError(`${label}连线 ID 无效或重复：${edge?.id}`, 'invalid_workspace');
      }
      edgeIds.add(edge.id);
      if (!VALID_EDGE_KINDS.has(edge.kind) || typeof edge.label !== 'string') {
        throw new CanvasToolError(`${label}连线类型或标签无效：${edge.id}`, 'invalid_workspace');
      }
      if (!cardIds.has(edge.from) || !cardIds.has(edge.to) || edge.from === edge.to) {
        throw new CanvasToolError(`${label}连线端点无效：${edge.id}`, 'invalid_workspace');
      }
      const pair = edge.from < edge.to ? `${edge.from}:${edge.to}` : `${edge.to}:${edge.from}`;
      if (pairs.has(pair)) {
        throw new CanvasToolError(`${label}存在重复连线：${pair}`, 'invalid_workspace');
      }
      pairs.add(pair);
    }
  }
  if (!boardIds.has(space.activeId)) {
    throw new CanvasToolError(`${label}找不到当前激活画布。`, 'invalid_workspace');
  }
  return space;
}

export function readLocalApiToken(dataDir) {
  const disabledMarker = path.join(dataDir, 'local-api.disabled');
  if (lstatOrNull(disabledMarker)) {
    return { enabled: false, token: null };
  }
  const keyPath = path.join(dataDir, 'local-api.key');
  const stat = lstatOrNull(keyPath);
  if (!stat) {
    return { enabled: true, token: null };
  }
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 || stat.size !== 32) {
    throw new CanvasToolError('local-api.key 权限或格式无效（需为当前用户 0600 权限的 32 字节密钥）。', 'invalid_key');
  }
  const buf = fs.readFileSync(keyPath);
  if (buf.length !== 32) {
    throw new CanvasToolError('local-api.key 长度无效。', 'invalid_key');
  }
  return { enabled: true, token: buf.toString('hex') };
}

function parseHttpResponse(chunks, expectedStatuses, eof = false) {
  const buf = Buffer.concat(chunks);
  const sep = buf.indexOf('\r\n\r\n');
  if (sep === -1) return { incomplete: true };
  const headText = buf.subarray(0, sep).toString('utf8');
  const [statusLine, ...rawHeaders] = headText.split('\r\n');
  const m = statusLine.match(/^HTTP\/1\.[01]\s+(\d{3})/);
  if (!m) {
    return { error: new CanvasToolError(`无法解析 HTTP 状态行：${statusLine}`, 'http_error') };
  }
  const statusCode = Number(m[1]);
  let isChunked = false;
  let contentLength = null;
  for (const h of rawHeaders) {
    const idx = h.indexOf(':');
    if (idx <= 0) continue;
    const name = h.slice(0, idx).trim().toLowerCase();
    const val = h.slice(idx + 1).trim();
    if (name === 'transfer-encoding' && val.toLowerCase().includes('chunked')) isChunked = true;
    if (name === 'content-length' && /^\d+$/.test(val)) contentLength = Number(val);
  }
  let bodyBuf = buf.subarray(sep + 4);
  if (isChunked) {
    const parts = [];
    let pos = 0;
    let sawZero = false;
    while (pos < bodyBuf.length) {
      const nl = bodyBuf.indexOf('\r\n', pos);
      if (nl === -1) return { incomplete: true };
      const sizeHex = bodyBuf.subarray(pos, nl).toString('ascii').split(';')[0].trim();
      if (!/^[0-9a-fA-F]+$/.test(sizeHex)) {
        return { error: new CanvasToolError('本机服务分块响应格式无效。', 'http_error') };
      }
      const size = parseInt(sizeHex, 16);
      if (size === 0) {
        sawZero = true;
        break;
      }
      const chunkEnd = nl + 2 + size;
      if (chunkEnd + 2 > bodyBuf.length) return { incomplete: true };
      parts.push(bodyBuf.subarray(nl + 2, chunkEnd));
      pos = chunkEnd + 2;
    }
    if (!sawZero) return { incomplete: true };
    bodyBuf = Buffer.concat(parts);
  } else if (contentLength !== null) {
    if (bodyBuf.length < contentLength) return { incomplete: true };
    if (bodyBuf.length > contentLength) bodyBuf = bodyBuf.subarray(0, contentLength);
  } else if (!eof && statusCode !== 204 && statusCode !== 304) {
    return { incomplete: true };
  }
  const text = bodyBuf.toString('utf8');
  if (!expectedStatuses.includes(statusCode)) {
    return {
      error: new CanvasToolError(
        `想法画布本机服务返回 HTTP ${statusCode}: ${text}`,
        statusCode === 401 ? 'unauthorized' : statusCode === 409 ? 'conflict' : 'http_error',
      ),
    };
  }
  return { result: { status: statusCode, body: text } };
}

function httpCall(port, method, reqPath, { bearer, body, expectedStatuses }) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const host = port === 80 ? '127.0.0.1' : `127.0.0.1:${port}`;
  const headerLines = [`${method} ${reqPath} HTTP/1.1`, `Host: ${host}`, 'Connection: close'];
  if (bearer) headerLines.push(`Authorization: Bearer ${bearer}`);
  if (payload !== undefined) {
    headerLines.push('Content-Type: application/json', `Content-Length: ${Buffer.byteLength(payload, 'utf8')}`);
  }
  const rawRequest = `${headerLines.join('\r\n')}\r\n\r\n${payload ?? ''}`;

  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    const chunks = [];
    let totalBytes = 0;
    let headerMeta = null;
    let settled = false;
    const settleOk = (res) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(res);
    };
    const settleErr = (err) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(err);
    };
    const inspectHeaders = () => {
      const buf = Buffer.concat(chunks, totalBytes);
      const sep = buf.indexOf('\r\n\r\n');
      if (sep === -1) return null;
      const headText = buf.subarray(0, sep).toString('utf8');
      const [statusLine, ...rawHeaders] = headText.split('\r\n');
      const m = statusLine.match(/^HTTP\/1\.[01]\s+(\d{3})/);
      if (!m) {
        return { error: new CanvasToolError(`无法解析 HTTP 状态行：${statusLine}`, 'http_error') };
      }
      let isChunked = false;
      let contentLength = null;
      for (const h of rawHeaders) {
        const idx = h.indexOf(':');
        if (idx <= 0) continue;
        const name = h.slice(0, idx).trim().toLowerCase();
        const val = h.slice(idx + 1).trim();
        if (name === 'transfer-encoding' && val.toLowerCase().includes('chunked')) isChunked = true;
        if (name === 'content-length' && /^\d+$/.test(val)) contentLength = Number(val);
      }
      return { headerBytes: sep + 4, statusCode: Number(m[1]), isChunked, contentLength };
    };
    sock.setTimeout(10_000, () => {
      settleErr(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }));
    });
    sock.on('error', (err) => {
      const parsed = chunks.length ? parseHttpResponse(chunks, expectedStatuses, false) : null;
      if (parsed?.error) return settleErr(parsed.error);
      if (parsed?.result) return settleOk(parsed.result);
      settleErr(err);
    });
    sock.on('connect', () => {
      sock.write(rawRequest);
    });
    sock.on('data', (chunk) => {
      chunks.push(chunk);
      totalBytes += chunk.length;
      if (!headerMeta) {
        const inspected = inspectHeaders();
        if (!inspected) return;
        if (inspected.error) return settleErr(inspected.error);
        headerMeta = inspected;
      }
      if (!headerMeta.isChunked) {
        if (headerMeta.contentLength !== null) {
          if (totalBytes - headerMeta.headerBytes < headerMeta.contentLength) return;
        } else if (headerMeta.statusCode !== 204 && headerMeta.statusCode !== 304) {
          return;
        }
      }
      const parsed = parseHttpResponse(chunks, expectedStatuses, false);
      if (parsed.error) return settleErr(parsed.error);
      if (parsed.result) return settleOk(parsed.result);
    });
    sock.on('end', () => {
      if (settled) return;
      const parsed = parseHttpResponse(chunks, expectedStatuses, true);
      if (parsed.error) return settleErr(parsed.error);
      if (parsed.result) return settleOk(parsed.result);
      settleErr(new CanvasToolError('本机服务 HTTP 响应不完整。', 'http_error'));
    });
  });
}

function checkDirectoryLock(dataDir) {
  if (!fs.existsSync(dataDir)) return false;
  const stat = fs.lstatSync(dataDir);
  if (!stat.isDirectory()) {
    throw new CanvasToolError(`画布数据路径不是有效目录（或为符号链接）：${dataDir}`, 'invalid_data_dir');
  }
  const py = [
    'import fcntl, os, sys',
    'fd = os.open(sys.argv[1], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)',
    'try:',
    '    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
    '    fcntl.flock(fd, fcntl.LOCK_UN)',
    '    print("UNLOCKED")',
    'except BlockingIOError:',
    '    print("LOCKED")',
    'finally:',
    '    os.close(fd)',
  ].join('\n');
  const out = execFileSync('python3', ['-c', py, dataDir], { encoding: 'utf8' }).trim();
  return out === 'LOCKED';
}

export function sameWorkspaceContent(a, b) {
  if (!a || !b) return false;
  if (canonicalJSON(a.themes ?? []) !== canonicalJSON(b.themes ?? [])) return false;
  if (canonicalJSON(a.groups ?? []) !== canonicalJSON(b.groups ?? [])) return false;
  if (a.boards.length !== b.boards.length) return false;
  return a.boards.every((ba, i) => {
    const bb = b.boards[i];
    return (
      ba.id === bb.id &&
      ba.name === bb.name &&
      canonicalJSON(ba.nodes) === canonicalJSON(bb.nodes) &&
      canonicalJSON(ba.edges) === canonicalJSON(bb.edges) &&
      canonicalJSON(ba.settings ?? null) === canonicalJSON(bb.settings ?? null)
    );
  });
}

function deletesContent(nextSpace, prevSpace) {
  if (!prevSpace) return false;
  const nextBoards = new Map(nextSpace.boards.map((b) => [b.id, b]));
  return prevSpace.boards.some((oldBoard) => {
    const nb = nextBoards.get(oldBoard.id);
    if (!nb) return true;
    const nodeIds = new Set(nb.nodes.map((n) => n.id));
    const edgeIds = new Set(nb.edges.map((e) => e.id));
    return oldBoard.nodes.some((n) => !nodeIds.has(n.id)) || oldBoard.edges.some((e) => !edgeIds.has(e.id));
  });
}

function hasJsonBackups(dataDir) {
  const backupDir = path.join(dataDir, '历史备份');
  const bStat = lstatOrNull(backupDir);
  if (!bStat || !bStat.isDirectory()) return false;
  return fs.readdirSync(backupDir).some((name) => name.endsWith('.json'));
}

function offlineRead(dataDir) {
  const filePath = path.join(dataDir, '画布数据.json');
  const stat = lstatOrNull(filePath);
  if (!stat) {
    if (hasJsonBackups(dataDir)) {
      throw new CanvasToolError('主数据文件缺失。可通过「文件」打开历史备份。', 'missing_main_file');
    }
    return { mode: 'offline', revision: 'empty', space: null };
  }
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1) {
    throw new CanvasToolError('画布数据.json 必须是当前用户拥有的普通文件，且不能是链接。', 'invalid_workspace');
  }
  const bytes = fs.readFileSync(filePath);
  const space = validateWorkspace(JSON.parse(bytes.toString('utf8')), '离线画布数据');
  return { mode: 'offline', revision: `sha256-${sha256Hex(bytes)}`, space };
}

function offlineWrite(dataDir, nextJson, expectedRevision) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const nextSpace = validateWorkspace(JSON.parse(nextJson), '待写入画布数据');

  const py = [
    'import errno, fcntl, hashlib, json, os, stat, sys, uuid',
    'data_dir, expected_rev, next_file, day, del_suffix = sys.argv[1:6]',
    'def write_all(fd, payload):',
    '    mv = memoryview(payload)',
    '    written = 0',
    '    while written < len(mv):',
    '        n = os.write(fd, mv[written:])',
    '        if n <= 0: raise OSError(errno.EIO, "short write")',
    '        written += n',
    'def safe_stage_fd(dir_fd, filename, payload, excl=False):',
    '    tmp = ".写入-" + str(uuid.uuid4()) + ".tmp"',
    '    sfd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dir_fd)',
    '    try:',
    '        write_all(sfd, payload); os.fsync(sfd)',
    '        os.close(sfd); sfd = -1',
    '        if excl:',
    '            try:',
    '                os.stat(filename, dir_fd=dir_fd, follow_symlinks=False)',
    '                os.unlink(tmp, dir_fd=dir_fd)',
    '                return',
    '            except FileNotFoundError:',
    '                pass',
    '        os.rename(tmp, filename, src_dir_fd=dir_fd, dst_dir_fd=dir_fd)',
    '    except:',
    '        if sfd >= 0: os.close(sfd)',
    '        try: os.unlink(tmp, dir_fd=dir_fd)',
    '        except OSError: pass',
    '        raise',
    'def board_content(b):',
    '    return (b.get("id"), b.get("name"), b.get("nodes"), b.get("edges"), b.get("settings"))',
    'def _norm_list(obj, key):',
    '    val = obj.get(key)',
    '    return [] if val is None else val',
    'def same_content(a, b):',
    '    ab, bb = a.get("boards", []), b.get("boards", [])',
    '    if _norm_list(a, "themes") != _norm_list(b, "themes") or _norm_list(a, "groups") != _norm_list(b, "groups") or len(ab) != len(bb): return False',
    '    return all(board_content(x) == board_content(y) for x, y in zip(ab, bb))',
    'def deletes_content(nxt, old):',
    '    cur = {b.get("id"): b for b in nxt.get("boards", [])}',
    '    for ob in old.get("boards", []):',
    '        nb = cur.get(ob.get("id"))',
    '        if nb is None: return True',
    '        nids = {n.get("id") for n in nb.get("nodes", [])}',
    '        eids = {e.get("id") for e in nb.get("edges", [])}',
    '        if any(n.get("id") not in nids for n in ob.get("nodes", [])): return True',
    '        if any(e.get("id") not in eids for e in ob.get("edges", [])): return True',
    '    return False',
    'with open(next_file, "rb") as f: next_bytes = f.read()',
    'next_obj = json.loads(next_bytes.decode("utf-8"))',
    'fd = os.open(data_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)',
    'backup_fd = -1',
    'try:',
    '    st_dir = os.fstat(fd)',
    '    if st_dir.st_uid != os.geteuid():',
    '        raise RuntimeError("画布文件夹必须归当前用户所有。")',
    '    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
    '    try:',
    '        os.mkdir("历史备份", 0o700, dir_fd=fd)',
    '    except FileExistsError:',
    '        pass',
    '    backup_fd = os.open("历史备份", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)',
    '    st_bak = os.fstat(backup_fd)',
    '    if st_bak.st_uid != os.geteuid():',
    '        raise RuntimeError("历史备份文件夹必须归当前用户所有。")',
    '    prev_bytes = None',
    '    try:',
    '        rfd = os.open("画布数据.json", os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)',
    '        try:',
    '            st = os.fstat(rfd)',
    '            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.geteuid() or st.st_nlink != 1:',
    '                raise RuntimeError("画布数据.json 必须是当前用户拥有的普通文件，且不能是链接。")',
    '            chunks = []',
    '            while True:',
    '                part = os.read(rfd, 1048576)',
    '                if not part: break',
    '                chunks.append(part)',
    '            prev_bytes = b"".join(chunks)',
    '        finally: os.close(rfd)',
    '    except FileNotFoundError:',
    '        prev_bytes = None',
    '    if prev_bytes is None:',
    '        if any(name.endswith(".json") for name in os.listdir(backup_fd)):',
    '            print("MISSING_MAIN")',
    '            sys.exit(3)',
    '    cur_rev = "empty" if prev_bytes is None else "sha256-" + hashlib.sha256(prev_bytes).hexdigest()',
    '    if expected_rev and cur_rev != expected_rev:',
    '        print("CONFLICT:" + cur_rev)',
    '        sys.exit(2)',
    '    if prev_bytes is not None:',
    '        prev_obj = json.loads(prev_bytes.decode("utf-8"))',
    '        if not same_content(next_obj, prev_obj):',
    '            safe_stage_fd(backup_fd, "每日-" + day + ".json", prev_bytes, excl=True)',
    '            if deletes_content(next_obj, prev_obj):',
    '                safe_stage_fd(backup_fd, "删除前-" + day + "-" + del_suffix + ".json", prev_bytes, excl=True)',
    '            os.fsync(backup_fd)',
    '    safe_stage_fd(fd, "画布数据.json", next_bytes, excl=False)',
    '    os.fsync(fd)',
    '    print("sha256-" + hashlib.sha256(next_bytes).hexdigest())',
    'finally:',
    '    if backup_fd >= 0: os.close(backup_fd)',
    '    os.close(fd)',
  ].join('\n');

  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const day = `${yyyy}-${mm}-${dd}`;

  const stageFile = path.join(os.tmpdir(), `idea-canvas-stage-${randomUUID()}.json`);
  fs.writeFileSync(stageFile, nextJson, { mode: 0o600 });
  try {
    const rev = execFileSync(
      'python3',
      ['-c', py, dataDir, expectedRevision ?? '', stageFile, day, randomUUID()],
      { encoding: 'utf8' },
    ).trim();
    return { mode: 'offline', revision: rev, space: nextSpace };
  } catch (err) {
    const stdout = String(err?.stdout ?? '');
    if (stdout.startsWith('CONFLICT:')) {
      throw new CanvasToolError('离线画布数据在读取后已变化，请重试。', 'conflict');
    }
    if (stdout.startsWith('MISSING_MAIN')) {
      throw new CanvasToolError('主数据文件缺失。可通过「文件」打开历史备份。', 'missing_main_file');
    }
    if (String(err?.stderr ?? '').includes('BlockingIOError')) {
      throw new CanvasToolError('画布数据目录正被运行中的「想法画布」锁定，无法直接写磁盘。', 'locked');
    }
    throw err;
  } finally {
    fs.rmSync(stageFile, { force: true });
  }
}

export async function loadWorkspace(cfg) {
  const { enabled, token } = readLocalApiToken(cfg.dataDir);
  if (!enabled) {
    throw new CanvasToolError(
      '已在「想法画布 → 文件 → 允许本机 AI / MCP 接入」关闭接入，请重新勾选后再操作。',
      'api_disabled',
    );
  }
  if (token) {
    try {
      const res = await httpCall(cfg.port, 'GET', '/api/state', {
        bearer: token,
        expectedStatuses: [200],
      });
      const parsed = JSON.parse(res.body);
      const space = parsed.json ? validateWorkspace(JSON.parse(parsed.json), '运行中画布') : null;
      return { mode: 'live', revision: parsed.revision, space, token };
    } catch (err) {
      if (err instanceof CanvasToolError) throw err;
      if (!['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(err?.code)) {
        throw err;
      }
    }
  }
  if (checkDirectoryLock(cfg.dataDir)) {
    throw new CanvasToolError(
      '「想法画布」正在运行但无法通过本机 API 连接。请确认应用已升级到支持本机 AI / MCP 接入的版本并已开启该选项。',
      'locked',
    );
  }
  return offlineRead(cfg.dataDir);
}

export async function saveWorkspace(cfg, expectedRevision, nextSpace, stateContext = null) {
  validateWorkspace(nextSpace, '待保存画布');
  const nextJson = JSON.stringify(nextSpace);
  const { enabled, token } = readLocalApiToken(cfg.dataDir);
  if (!enabled) {
    throw new CanvasToolError(
      '已在「想法画布 → 文件 → 允许本机 AI / MCP 接入」关闭接入，请重新勾选后再操作。',
      'api_disabled',
    );
  }
  const activeToken = token ?? stateContext?.token ?? null;
  if (stateContext?.mode === 'live' || (activeToken && stateContext?.mode !== 'offline')) {
    try {
      const res = await httpCall(cfg.port, 'PUT', '/api/state', {
        bearer: activeToken,
        body: { expectedRevision, json: nextJson },
        expectedStatuses: [200],
      });
      const parsed = JSON.parse(res.body);
      return {
        mode: 'live',
        revision: parsed.revision,
        space: validateWorkspace(JSON.parse(parsed.json), '保存后画布'),
      };
    } catch (err) {
      if (err instanceof CanvasToolError) throw err;
      if (!['ECONNREFUSED', 'ECONNRESET'].includes(err?.code)) throw err;
    }
  }
  if (checkDirectoryLock(cfg.dataDir)) {
    throw new CanvasToolError('「想法画布」正在锁定数据目录，拒绝绕过应用写入磁盘。', 'locked');
  }
  return offlineWrite(cfg.dataDir, nextJson, expectedRevision);
}

async function mutateWorkspace(cfg, mutator) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await loadWorkspace(cfg);
    if (!state.space) {
      throw new CanvasToolError('当前尚无画布工作区，请先用 canvas_create_board 创建画布。', 'empty_workspace');
    }
    const working = structuredClone(state.space);
    const result = mutator(working);
    if (result?.unchanged) {
      return { mode: state.mode, revision: state.revision, space: state.space, result };
    }
    try {
      const saved = await saveWorkspace(cfg, state.revision, working, state);
      return { ...saved, result };
    } catch (err) {
      if (err instanceof CanvasToolError && err.code === 'conflict' && attempt === 0) continue;
      throw err;
    }
  }
}

export function resolveBoard(space, { boardId, boardName } = {}) {
  if (!space || !space.boards.length) {
    throw new CanvasToolError('工作区没有任何画布。', 'no_boards');
  }
  if (boardId) {
    const found = space.boards.find((b) => b.id === boardId);
    if (!found) throw new CanvasToolError(`找不到画布 ID：${boardId}`, 'board_not_found');
    return found;
  }
  if (boardName) {
    const exact = space.boards.filter((b) => b.name === boardName);
    if (exact.length === 1) return exact[0];
    const matches = exact.length > 1 ? exact : space.boards.filter((b) => b.name.includes(boardName));
    if (matches.length === 0) throw new CanvasToolError(`找不到名称匹配「${boardName}」的画布。`, 'board_not_found');
    if (matches.length > 1) {
      throw new CanvasToolError(
        `名称「${boardName}」匹配多张画布：${matches.map((b) => `${b.name}(${b.id})`).join(', ')}，请改传 boardId。`,
        'ambiguous_board',
      );
    }
    return matches[0];
  }
  return space.boards.find((b) => b.id === space.activeId) ?? space.boards[0];
}

function compareNodeOrder(a, b) {
  const oa = Number.isFinite(a?.order) ? a.order : Infinity;
  const ob = Number.isFinite(b?.order) ? b.order : Infinity;
  return oa - ob || (a?.y ?? 0) - (b?.y ?? 0) || (a?.x ?? 0) - (b?.x ?? 0) || String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

function findRootIds(board, parentOf) {
  const rootNodes = board.nodes.filter((n) => !parentOf.has(n.id));
  if (rootNodes.length === 0) {
    return board.nodes.length > 0 ? [[...board.nodes].sort(compareNodeOrder)[0].id] : [];
  }
  const sorted = [...rootNodes].sort(compareNodeOrder);
  const configuredRoot = board.settings?.layout?.rootId;
  const configuredNode = configuredRoot ? rootNodes.find((n) => n.id === configuredRoot) : null;
  if (configuredNode) {
    const configuredOrder = Number.isFinite(configuredNode.order) ? configuredNode.order : Infinity;
    const hasEarlierExplicitOrder = rootNodes.some(
      (n) => n.id !== configuredNode.id && Number.isFinite(n.order) && n.order < configuredOrder,
    );
    if (!hasEarlierExplicitOrder) {
      return [configuredNode.id, ...sorted.filter((n) => n.id !== configuredNode.id).map((n) => n.id)];
    }
  }
  return sorted.map((n) => n.id);
}

function buildOutlineTree(board) {
  const nodeMap = new Map(board.nodes.map((n) => [n.id, n]));
  const children = new Map(board.nodes.map((n) => [n.id, []]));
  const parentOf = new Map();
  const groups = new Map(board.nodes.map((n) => [n.id, n.id]));
  const groupOf = (id) => {
    while (groups.get(id) !== id) {
      groups.set(id, groups.get(groups.get(id)));
      id = groups.get(id);
    }
    return id;
  };
  for (const kind of ['branch', 'link']) {
    for (const e of board.edges) {
      if (e.kind !== kind || !children.has(e.from) || !children.has(e.to) || parentOf.has(e.to)) continue;
      const gFrom = groupOf(e.from);
      const gTo = groupOf(e.to);
      if (gFrom === gTo) continue;
      groups.set(gTo, gFrom);
      parentOf.set(e.to, e.from);
      children.get(e.from).push(e.to);
    }
  }
  for (const [, list] of children) {
    list.sort((a, b) => compareNodeOrder(nodeMap.get(a), nodeMap.get(b)));
  }
  const roots = findRootIds(board, parentOf);
  return { nodeMap, children, parentOf, roots };
}

function recomputeBoardOrder(board) {
  const { nodeMap, children, roots } = buildOutlineTree(board);
  let nextOrder = 0;
  const visited = new Set();
  function walk(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const n = nodeMap.get(id);
    if (!n) return;
    n.order = nextOrder++;
    for (const c of children.get(id) || []) walk(c);
  }
  for (const r of roots) walk(r);
  for (const n of [...board.nodes].sort(compareNodeOrder)) {
    if (!visited.has(n.id)) n.order = nextOrder++;
  }
}

function boxesOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function placeSiblingAlongAxis({ node, parent, refSib, isBefore, sameSideSibs, allSibs, axis, nodeGap, getW, getH }) {
  const stepGap = Math.max(1, nodeGap);
  const nodeW = getW(node);
  const nodeH = getH(node);
  const getPrimarySize = axis === 'x' ? getW : getH;
  const nodePrimarySize = getPrimarySize(node);

  function overlapsNodeAt(pos, target) {
    const nx = axis === 'x' ? pos : node.x;
    const ny = axis === 'y' ? pos : node.y;
    return boxesOverlap(nx, ny, nodeW, nodeH, target.x, target.y, getW(target), getH(target));
  }

  function overlapsAny(pos, candidates) {
    return candidates.some((s) => overlapsNodeAt(pos, s));
  }

  function tryMiddleInsert(insertPos, excludeId) {
    const minRefPos = refSib ? refSib[axis] : insertPos;
    const toShift = sameSideSibs.filter(
      (s) =>
        s.id !== excludeId &&
        !s.pinned &&
        (s[axis] >= insertPos || (s[axis] >= minRefPos && overlapsNodeAt(insertPos, s))),
    );
    if (toShift.length === 0) return false;
    const minStart = Math.min(...toShift.map((s) => s[axis]));
    const shift = Math.max(nodePrimarySize + stepGap, insertPos + nodePrimarySize + stepGap - minStart);
    const toShiftIds = new Set(toShift.map((s) => s.id));
    const fixedSibs = allSibs.filter((s) => !toShiftIds.has(s.id));
    if (overlapsAny(insertPos, fixedSibs)) return false;
    for (const s of toShift) {
      const sx = axis === 'x' ? s.x + shift : s.x;
      const sy = axis === 'y' ? s.y + shift : s.y;
      if (fixedSibs.some((f) => boxesOverlap(sx, sy, getW(s), getH(s), f.x, f.y, getW(f), getH(f)))) {
        return false;
      }
    }
    for (const s of toShift) s[axis] += shift;
    node[axis] = insertPos;
    return true;
  }

  let candidate;
  if (refSib && isBefore) {
    const beforePos = refSib[axis] - nodePrimarySize - nodeGap;
    if (!overlapsAny(beforePos, allSibs)) {
      node[axis] = beforePos;
      return;
    }
    if (tryMiddleInsert(refSib[axis], null)) return;
    candidate = refSib[axis];
  } else if (refSib && !isBefore) {
    const afterPos = refSib[axis] + getPrimarySize(refSib) + nodeGap;
    if (!overlapsAny(afterPos, allSibs)) {
      node[axis] = afterPos;
      return;
    }
    if (tryMiddleInsert(afterPos, refSib.id)) return;
    candidate = afterPos;
  } else if (sameSideSibs.length > 0) {
    const last = sameSideSibs[sameSideSibs.length - 1];
    candidate = last[axis] + getPrimarySize(last) + nodeGap;
  } else {
    candidate = parent[axis];
  }

  let pos = candidate;
  while (true) {
    const blocker = allSibs.find((s) => overlapsNodeAt(pos, s));
    if (!blocker) break;
    pos = blocker[axis] + getPrimarySize(blocker) + stepGap;
  }
  node[axis] = pos;
}

const TREE_MODES = new Set(['right', 'double', 'down']);

function roundCoord(value) {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, Math.round(value * 100) / 100));
  return clamped === 0 ? 0 : clamped;
}

function validateFoldDepth(value) {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < 0 || value > 20) {
    throw new CanvasToolError('foldDepth 必须是 0 到 20 的整数，或为 null。', 'invalid_args');
  }
}

export function computeNodeDepths(tree, rootId = null) {
  const depths = new Map();
  let starts;
  if (rootId && tree.children.has(rootId)) {
    starts = tree.parentOf.has(rootId)
      ? [rootId]
      : [rootId, ...tree.roots.filter((id) => id !== rootId)];
  } else {
    starts = tree.roots;
  }
  const queue = [];
  for (const id of starts) {
    if (depths.has(id) || !tree.children.has(id)) continue;
    depths.set(id, 0);
    queue.push(id);
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const nextDepth = depths.get(id) + 1;
    for (const cid of tree.children.get(id) || []) {
      if (!depths.has(cid)) {
        depths.set(cid, nextDepth);
        queue.push(cid);
      }
    }
  }
  return depths;
}

export function foldedForDepth(tree, maxDepth, rootId = null) {
  if (!Number.isFinite(maxDepth) || maxDepth <= 0) return [];
  const depths = computeNodeDepths(tree, rootId);
  const folded = [];
  for (const [id, depth] of depths) {
    if (depth === maxDepth && (tree.children.get(id)?.length || 0) > 0) {
      folded.push(id);
    }
  }
  return folded;
}

export function foldedDescendants(tree, foldedIds) {
  const hidden = new Set();
  if (!Array.isArray(foldedIds) || foldedIds.length === 0) return hidden;
  const pending = [];
  for (const id of foldedIds) {
    for (const cid of tree.children.get(id) || []) pending.push(cid);
  }
  while (pending.length) {
    const id = pending.pop();
    if (hidden.has(id)) continue;
    hidden.add(id);
    for (const cid of tree.children.get(id) || []) pending.push(cid);
  }
  return hidden;
}

export function hasOverlappingCards(nodes, clearance = 0) {
  const pad = Number.isFinite(clearance) ? clearance : 0;
  const rects = nodes
    .map((n) => ({
      x: Number.isFinite(n.x) ? n.x : 0,
      y: Number.isFinite(n.y) ? n.y : 0,
      w: Number.isFinite(n.w) ? n.w : 310,
      h: Number.isFinite(n.h) ? n.h : 120,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length && rects[j].y < a.y + a.h + pad; j++) {
      const b = rects[j];
      if (a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y) {
        return true;
      }
    }
  }
  return false;
}

function trackStarts(sizes, start = 0, gap = 0) {
  let cursor = start;
  return sizes.map((size) => {
    const pos = cursor;
    cursor += size + gap;
    return pos;
  });
}

function layoutBounds(positions, byId) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [id, pt] of positions) {
    const { w, h } = byId.get(id);
    left = Math.min(left, pt.x);
    top = Math.min(top, pt.y);
    right = Math.max(right, pt.x + w);
    bottom = Math.max(bottom, pt.y + h);
  }
  return positions.size ? { left, top, right, bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
}

function appendPositions(target, source, dx = 0, dy = 0) {
  for (const [id, pt] of source) {
    target.set(id, { x: pt.x + dx, y: pt.y + dy });
  }
}

function leafGrid(childIds, children) {
  const count = childIds?.length || 0;
  if (count < 5 || childIds.some((id) => (children.get(id)?.length || 0) > 0)) return null;
  const columns = count >= 10 ? 3 : 2;
  return { columns, rows: Math.ceil(count / columns) };
}

function gridMetrics(childItems, grid, byId, spec) {
  const rowHeights = Array(grid.rows).fill(0);
  const colWidths = Array(grid.columns).fill(0);
  for (let i = 0; i < childItems.length; i++) {
    const { w, h } = byId.get(childItems[i].id);
    const col = Math.floor(i / grid.rows);
    const row = i % grid.rows;
    rowHeights[row] = Math.max(rowHeights[row], h);
    colWidths[col] = Math.max(colWidths[col], w);
  }
  const hasInnerFoldBadge = childItems.some(
    (item, idx) =>
      Math.floor(idx / grid.rows) < grid.columns - 1 && (spec.fullChildren?.get(item.id)?.length || 0) > 0,
  );
  const colGap = hasInnerFoldBadge ? Math.max(88, spec.levelGap) : Math.max(40, Math.round(spec.levelGap * 0.5));
  const rowOffsets = trackStarts(rowHeights, 0, spec.nodeGap);
  const colOffsets = trackStarts(colWidths, 0, colGap);
  return {
    rowOffsets,
    colOffsets,
    height: rowOffsets[rowOffsets.length - 1] + rowHeights[rowHeights.length - 1],
  };
}

function layoutLayers(roots, children, byId, spec, vertical = false) {
  const depthSize = (node) => (vertical ? node.h : node.w);
  const laneSize = (node) => (vertical ? node.w : node.h);
  const rootGrid = !vertical ? leafGrid(roots, children) : null;
  const items = roots.map((id, index) => ({
    id,
    depth: 0,
    children: [],
    gridCol: rootGrid ? Math.floor(index / rootGrid.rows) : 0,
  }));
  const widths = [];
  for (const item of items) {
    if (!item.gridCol) {
      widths[item.depth] = Math.max(widths[item.depth] || 0, depthSize(byId.get(item.id)));
    }
    const childIds = children.get(item.id) || [];
    item.grid = !vertical ? leafGrid(childIds, children) : null;
    for (let index = 0; index < childIds.length; index++) {
      const child = {
        id: childIds[index],
        depth: item.depth + 1,
        children: [],
        gridCol: item.grid ? Math.floor(index / item.grid.rows) : 0,
      };
      item.children.push(child);
      items.push(child);
    }
  }
  const levels = widths.map(() => 0);
  for (let i = 1; i < widths.length; i++) {
    levels[i] = levels[i - 1] + widths[i - 1] + spec.levelGap;
  }

  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.grid) {
      item.gridLayout = gridMetrics(item.children, item.grid, byId, spec);
      item.childSpan = item.gridLayout.height;
    } else {
      item.childSpan = item.children.reduce(
        (sum, child, idx) => sum + child.span + (idx ? spec.nodeGap : 0),
        0,
      );
    }
    item.span = Math.max(item.childSpan, laneSize(byId.get(item.id)));
  }

  const rootItems = items.slice(0, roots.length);
  if (rootGrid) {
    const rootLayout = gridMetrics(rootItems, rootGrid, byId, spec);
    rootItems.forEach((item, index) => {
      item.start = rootLayout.rowOffsets[index % rootGrid.rows];
      item.xOffset = rootLayout.colOffsets[Math.floor(index / rootGrid.rows)];
    });
  } else {
    let cursor = 0;
    for (const item of rootItems) {
      item.start = cursor;
      cursor += item.span + spec.nodeGap;
    }
  }

  const isTopAligned = (item) =>
    !vertical &&
    item.children.length > 0 &&
    (item.children.length >= 3 || item.childSpan > laneSize(byId.get(item.id)) * 1.8);

  for (const item of items) {
    const childStart = item.start + (isTopAligned(item) ? 0 : (item.span - item.childSpan) / 2);
    if (item.grid) {
      item.children.forEach((child, index) => {
        child.start = childStart + item.gridLayout.rowOffsets[index % item.grid.rows];
        child.xOffset = item.gridLayout.colOffsets[Math.floor(index / item.grid.rows)];
      });
    } else {
      let cursor = childStart;
      for (const child of item.children) {
        child.start = cursor;
        cursor += child.span + spec.nodeGap;
      }
    }
  }

  const positions = new Map();
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const size = laneSize(byId.get(item.id));
    if (!item.children.length) {
      item.across = item.start + (item.span - size) / 2;
    } else if (isTopAligned(item)) {
      const firstAcross = item.children[0].across;
      item.across = Math.max(item.start, Math.min(item.start + item.span - size, firstAcross));
    } else {
      item.across = item.start + (item.span - size) / 2;
    }
    const level = levels[item.depth] + (item.xOffset || 0);
    positions.set(item.id, vertical ? { x: item.across, y: level } : { x: level, y: item.across });
  }
  return positions;
}

function layoutDoubles(roots, children, byId, spec) {
  const positions = new Map();
  let y = 0;
  for (const root of roots) {
    const node = byId.get(root);
    const items = (children.get(root) || []).map((id) => {
      const leg = layoutLayers([id], children, byId, spec, false);
      const area = layoutBounds(leg, byId);
      return { id, span: area.bottom - area.top };
    });
    const lanes = [[], []];
    const heights = [0, 0];
    const partition = new Map();
    const unassigned = [];
    for (const item of items) {
      const pref = spec.preferredSides?.get(item.id);
      if (pref === 'right' || pref === 'left') {
        const side = pref === 'left' ? 1 : 0;
        partition.set(item.id, side);
        heights[side] += item.span + spec.nodeGap;
      } else {
        unassigned.push(item);
      }
    }
    for (const { id, span } of unassigned.sort((a, b) => b.span - a.span)) {
      const side = heights[0] <= heights[1] ? 0 : 1;
      partition.set(id, side);
      heights[side] += span + spec.nodeGap;
    }
    for (const { id } of items) lanes[partition.get(id)].push(id);

    const right = layoutLayers(lanes[0], children, byId, spec, false);
    const left = layoutLayers(lanes[1], children, byId, spec, false);
    const boxRight = layoutBounds(right, byId);
    const boxLeft = layoutBounds(left, byId);
    const half = Math.max(node.h, boxRight.bottom, boxLeft.bottom) / 2;
    const center = y + half;
    positions.set(root, { x: 0, y: center - node.h / 2 });
    appendPositions(positions, right, node.w + spec.levelGap, center - boxRight.bottom / 2);
    for (const [id, pt] of left) {
      positions.set(id, {
        x: -pt.x - byId.get(id).w - spec.levelGap,
        y: pt.y + center - boxLeft.bottom / 2,
      });
    }
    y = center + half + spec.levelGap;
  }
  return positions;
}

function addLooseGrid(positions, loose, byId, spec) {
  if (!loose.length) return;
  const cols = Math.ceil(Math.sqrt(loose.length));
  const colWidths = Array(cols).fill(0);
  const rowHeights = Array(Math.ceil(loose.length / cols)).fill(0);
  for (let i = 0; i < loose.length; i++) {
    const { w, h } = byId.get(loose[i]);
    colWidths[i % cols] = Math.max(colWidths[i % cols], w);
    rowHeights[Math.floor(i / cols)] = Math.max(rowHeights[Math.floor(i / cols)], h);
  }
  const { left, bottom } = layoutBounds(positions, byId);
  const xs = trackStarts(colWidths, left, spec.levelGap);
  const ys = trackStarts(rowHeights, positions.size ? bottom + spec.levelGap : 0, spec.nodeGap);
  for (let i = 0; i < loose.length; i++) {
    positions.set(loose[i], { x: xs[i % cols], y: ys[Math.floor(i / cols)] });
  }
}

function orientVisibleTree(fullTree, visibleById, activeRootId) {
  const children = new Map();
  const parentOf = new Map();
  const roots = [];
  for (const [id] of visibleById) {
    children.set(id, (fullTree.children.get(id) || []).filter((cid) => visibleById.has(cid)));
  }
  for (const [id] of visibleById) {
    const p = fullTree.parentOf.get(id);
    if (p && visibleById.has(p)) parentOf.set(id, p);
    else roots.push(id);
  }
  if (activeRootId && visibleById.has(activeRootId) && parentOf.has(activeRootId)) {
    let cur = activeRootId;
    while (parentOf.has(cur)) {
      const prevParent = parentOf.get(cur);
      const sibs = children.get(prevParent);
      const idx = sibs.indexOf(cur);
      if (idx >= 0) sibs.splice(idx, 1);
      children.get(cur).push(prevParent);
      cur = prevParent;
    }
    const nextParentOf = new Map();
    for (const [pid, kids] of children) {
      for (const cid of kids) nextParentOf.set(cid, pid);
    }
    const nextRoots = roots.map((id) => (id === cur ? activeRootId : id));
    const cmp = (a, b) => compareNodeOrder(visibleById.get(a), visibleById.get(b));
    for (const [, kids] of children) kids.sort(cmp);
    nextRoots.sort(cmp);
    return { children, parentOf: nextParentOf, roots: nextRoots };
  }
  const cmp = (a, b) => compareNodeOrder(visibleById.get(a), visibleById.get(b));
  for (const [, kids] of children) kids.sort(cmp);
  roots.sort(cmp);
  if (activeRootId && roots.includes(activeRootId)) {
    return {
      children,
      parentOf,
      roots: [activeRootId, ...roots.filter((id) => id !== activeRootId)],
    };
  }
  return { children, parentOf, roots };
}

function avoidFixedWithRigid(positions, rigidMembers, visibleById, gap, vertical) {
  const eps = 1e-6;
  const [depth, lane, depthSize, laneSize] = vertical ? ['y', 'x', 'h', 'w'] : ['x', 'y', 'w', 'h'];
  const active = [];
  const result = new Map();
  const collides = (x, y, w, h, groupId) =>
    active.some((other) => {
      const pad = groupId !== null && other.groupId === groupId ? 0 : gap;
      return (
        x < other.x + other.w + pad - eps &&
        x + w + pad - eps > other.x &&
        y < other.y + other.h + pad - eps &&
        y + h + pad - eps > other.y
      );
    });

  for (const [id, node] of visibleById) {
    if (!node.pinned) continue;
    const pt = { x: node.x, y: node.y };
    result.set(id, pt);
    active.push({ x: pt.x, y: pt.y, w: node.w, h: node.h, groupId: id });
  }

  const orderedRigid = [...rigidMembers].sort((a, b) => {
    return (
      a.depth - b.depth ||
      a.point[lane] - b.point[lane] ||
      a.point[depth] - b.point[depth] ||
      a.id.localeCompare(b.id)
    );
  });
  for (const member of orderedRigid) {
    const node = visibleById.get(member.id);
    if (!node || result.has(member.id)) continue;
    if (!collides(member.point.x, member.point.y, node.w, node.h, member.groupId)) {
      result.set(member.id, member.point);
      active.push({
        x: member.point.x,
        y: member.point.y,
        w: node.w,
        h: node.h,
        groupId: member.groupId,
      });
    }
  }

  const movable = [...positions.entries()]
    .filter(([id]) => !result.has(id))
    .sort(([idA, a], [idB, b]) => a[lane] - b[lane] || a[depth] - b[depth] || idA.localeCompare(idB));

  for (const [id, point] of movable) {
    const node = visibleById.get(id);
    const along = point[depth];
    const intervals = active
      .filter((other) => along < other[depth] + other[depthSize] + gap - eps && along + node[depthSize] + gap - eps > other[depth])
      .map((other) => [other[lane] - node[laneSize] - gap, other[lane] + other[laneSize] + gap])
      .sort((a, b) => a[0] - b[0]);
    let across = point[lane];
    let pushed = false;
    for (const [start, end] of intervals) {
      if (across <= start + eps) break;
      if (end > across) {
        across = end;
        pushed = true;
      }
    }
    const snappedAcross = pushed && gap < 0.02 ? Math.ceil(across * 100) / 100 : roundCoord(across);
    const placed = { ...point, [lane]: roundCoord(snappedAcross) };
    result.set(id, placed);
    active.push({ x: placed.x, y: placed.y, w: node.w, h: node.h, groupId: null });
  }
  return result;
}

export function layoutTreeBoard(board, options = {}) {
  const layout = isPlainObject(board?.settings?.layout) ? board.settings.layout : {};
  const mode = layout.mode;
  if (!TREE_MODES.has(mode)) return false;
  if (!Array.isArray(board.nodes) || board.nodes.length === 0) return false;

  const fullTree = buildOutlineTree(board);
  const foldedIds = Array.isArray(board.settings?.folded)
    ? board.settings.folded.filter((id) => typeof id === 'string')
    : [];
  const foldedOut = foldedDescendants(fullTree, foldedIds);

  const visibleById = new Map();
  const origVisible = new Map();
  for (const node of board.nodes) {
    if (foldedOut.has(node.id)) continue;
    const x = roundCoord(node.x);
    const y = roundCoord(node.y);
    const w = Number.isFinite(node.w) ? node.w : 310;
    const h = Number.isFinite(node.h) ? node.h : 120;
    visibleById.set(node.id, { id: node.id, x, y, w, h, pinned: Boolean(node.pinned), order: node.order });
    origVisible.set(node.id, { x, y });
  }
  if (visibleById.size === 0 || [...visibleById.values()].every((n) => n.pinned)) return false;

  const configuredRoot = typeof layout.rootId === 'string' && visibleById.has(layout.rootId) ? layout.rootId : null;
  const fallbackRoot = fullTree.roots.find((id) => visibleById.has(id)) ?? [...visibleById.keys()][0];
  const activeRootId = configuredRoot ?? fallbackRoot;

  const oriented = orientVisibleTree(fullTree, visibleById, activeRootId);
  const roots = oriented.roots.filter((id) => (oriented.children.get(id)?.length || 0) > 0 || id === activeRootId);
  const loose = oriented.roots.filter((id) => !roots.includes(id));

  const nodeGap = Number.isFinite(layout.nodeGap) ? Math.max(0, layout.nodeGap) : 24;
  const levelGap = Number.isFinite(layout.levelGap) ? Math.max(0, layout.levelGap) : 76;
  const preferUnassigned = options.preferUnassigned instanceof Set ? options.preferUnassigned : null;
  const preferredSides = mode === 'double' ? new Map() : null;
  if (preferredSides && activeRootId && origVisible.has(activeRootId)) {
    const rootX = origVisible.get(activeRootId).x;
    for (const cid of oriented.children.get(activeRootId) || []) {
      const cNode = visibleById.get(cid);
      if (!cNode) continue;
      if (preferUnassigned?.has(cid) && !cNode.pinned) continue;
      if (cNode.x < rootX) preferredSides.set(cid, 'left');
      else if (cNode.x > rootX) preferredSides.set(cid, 'right');
    }
  }

  const spec = { nodeGap, levelGap, preferredSides, fullChildren: fullTree.children };
  const rawPositions =
    mode === 'double'
      ? layoutDoubles(roots, oriented.children, visibleById, spec)
      : layoutLayers(roots, oriented.children, visibleById, spec, mode === 'down');
  addLooseGrid(rawPositions, loose, visibleById, spec);

  const anchorId = activeRootId && rawPositions.has(activeRootId) ? activeRootId : null;
  const before = layoutBounds(origVisible, visibleById);
  const after = layoutBounds(rawPositions, visibleById);
  const rawAnchorDx = anchorId ? origVisible.get(anchorId).x - rawPositions.get(anchorId).x : before.left - after.left;
  const rawAnchorDy = anchorId ? origVisible.get(anchorId).y - rawPositions.get(anchorId).y : before.top - after.top;
  const minDx = -COORD_LIMIT - after.left;
  const maxDx = COORD_LIMIT - after.right;
  const minDy = -COORD_LIMIT - after.top;
  const maxDy = COORD_LIMIT - after.bottom;
  const anchorDx = minDx <= maxDx ? Math.max(minDx, Math.min(maxDx, rawAnchorDx)) : (minDx + maxDx) / 2;
  const anchorDy = minDy <= maxDy ? Math.max(minDy, Math.min(maxDy, rawAnchorDy)) : (minDy + maxDy) / 2;

  const translated = new Map();
  for (const [id, pt] of rawPositions) {
    translated.set(id, { x: roundCoord(pt.x + anchorDx), y: roundCoord(pt.y + anchorDy) });
  }

  const rigidMembers = [];
  const collectPinnedSubtree = (anchorNodeId) => {
    const orig = origVisible.get(anchorNodeId);
    const comp = translated.get(anchorNodeId);
    if (!orig || !comp) return;
    const dx = roundCoord(orig.x - comp.x);
    const dy = roundCoord(orig.y - comp.y);
    const stack = (oriented.children.get(anchorNodeId) || []).map((cid) => ({ id: cid, depth: 1 }));
    while (stack.length) {
      const { id, depth } = stack.pop();
      const child = visibleById.get(id);
      if (!child || child.pinned) continue;
      const basePt = translated.get(id);
      if (basePt) {
        const shifted = { x: roundCoord(basePt.x + dx), y: roundCoord(basePt.y + dy) };
        translated.set(id, shifted);
        rigidMembers.push({ id, groupId: anchorNodeId, depth, point: shifted });
      }
      for (const nextId of oriented.children.get(id) || []) {
        stack.push({ id: nextId, depth: depth + 1 });
      }
    }
  };
  for (const [id, node] of visibleById) {
    if (node.pinned && id !== activeRootId) collectPinnedSubtree(id);
  }

  const hasFixed = rigidMembers.length > 0 || [...visibleById.values()].some((n) => n.pinned);
  const clearance = Math.min(nodeGap, 12);
  const finalPositions = hasFixed
    ? avoidFixedWithRigid(translated, rigidMembers, visibleById, clearance, mode === 'down')
    : translated;

  const nodeMap = new Map(board.nodes.map((n) => [n.id, n]));
  for (const [id, pt] of finalPositions) {
    const node = nodeMap.get(id);
    if (!node) continue;
    node.x = roundCoord(pt.x);
    node.y = roundCoord(pt.y);
  }

  if (foldedOut.size > 0) {
    const origHidden = new Map();
    for (const id of foldedOut) {
      const n = nodeMap.get(id);
      if (n) origHidden.set(id, { x: roundCoord(n.x), y: roundCoord(n.y) });
    }
    for (const id of foldedOut) {
      const node = nodeMap.get(id);
      if (!node) continue;
      let cur = fullTree.parentOf.get(id);
      const seen = new Set([id]);
      let visibleAnc = null;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (!foldedOut.has(cur)) {
          visibleAnc = cur;
          break;
        }
        cur = fullTree.parentOf.get(cur);
      }
      if (!visibleAnc || !finalPositions.has(visibleAnc) || !origVisible.has(visibleAnc)) continue;
      const dx = finalPositions.get(visibleAnc).x - origVisible.get(visibleAnc).x;
      const dy = finalPositions.get(visibleAnc).y - origVisible.get(visibleAnc).y;
      const base = origHidden.get(id);
      node.x = roundCoord(base.x + dx);
      node.y = roundCoord(base.y + dy);
    }
  }

  return true;
}

function defaultSettings(rootId = 'home') {
  return {
    layout: { mode: 'double', nodeGap: 24, levelGap: 76, rootId, rows: 'status', columns: 'tone' },
    guides: [],
    appearance: {
      background: '#f8f9fb',
      grid: 'none',
      gridColor: '#94a3b8',
      gridSize: 24,
      accent: '#0f766e',
      card: {},
      branch: {},
      link: {},
    },
    statuses: [
      { id: 'pending', name: '待验证', color: '#ad7429', icon: '○' },
      { id: 'watching', name: '观察中', color: '#397aa8', icon: '◐' },
      { id: 'reviewed', name: '已复盘', color: '#3d7c61', icon: '✓' },
    ],
    tags: [],
    folded: [],
    singleBranch: false,
    detail: 'full',
    frames: [],
    groupId: null,
    pinned: false,
    archived: false,
    lastOpenedAt: Date.now(),
  };
}

function preserveAppBoardOrg(nextBoard, appBoard) {
  const appSettings = isPlainObject(appBoard?.settings) ? appBoard.settings : null;
  if (!appSettings) return;
  const keysToCopy = BOARD_ORG_KEYS.filter((key) => appSettings[key] !== undefined);
  if (keysToCopy.length === 0) return;

  if (nextBoard.settings === undefined || nextBoard.settings === null) {
    nextBoard.settings = {};
  }
  if (!isPlainObject(nextBoard.settings)) return;

  for (const key of keysToCopy) {
    if (nextBoard.settings[key] === undefined) {
      nextBoard.settings[key] = appSettings[key];
    }
  }
}

export async function runTool(name, args = {}, cfgOverrides = {}) {
  const cfg = getConfig(cfgOverrides);

  switch (name) {
    case 'canvas_status': {
      const { enabled, token } = readLocalApiToken(cfg.dataDir);
      let mode = 'offline';
      let health = null;
      if (!enabled) {
        mode = 'disabled';
      } else if (token) {
        try {
          const h = await httpCall(cfg.port, 'GET', '/api/agent/health', {
            bearer: token,
            expectedStatuses: [200],
          });
          health = JSON.parse(h.body);
          mode = 'live';
        } catch (err) {
          const isMissingHealth = err instanceof CanvasToolError && err.code === 'http_error' && /\b404\b/.test(err.message);
          if (err instanceof CanvasToolError && err.code !== 'unauthorized' && !isMissingHealth) throw err;
          mode = checkDirectoryLock(cfg.dataDir) ? 'locked_or_unauthorized' : 'offline';
        }
      } else if (checkDirectoryLock(cfg.dataDir)) {
        mode = 'locked_or_unauthorized';
      }
      let state = null;
      if (mode === 'live') {
        state = await loadWorkspace(cfg);
      } else if (mode === 'offline') {
        state = offlineRead(cfg.dataDir);
      }
      return {
        mode,
        dataDir: cfg.dataDir,
        port: cfg.port,
        apiEnabled: enabled,
        health,
        revision: state?.revision ?? null,
        activeId: state?.space?.activeId ?? null,
        boards: (state?.space?.boards ?? []).map((b) => ({
          id: b.id,
          name: b.name,
          isActive: b.id === state?.space?.activeId,
          nodeCount: b.nodes.length,
          edgeCount: b.edges.length,
        })),
      };
    }

    case 'canvas_list_boards': {
      const state = await loadWorkspace(cfg);
      if (!state.space) return { mode: state.mode, activeId: null, groups: [], boards: [] };
      return {
        mode: state.mode,
        revision: state.revision,
        activeId: state.space.activeId,
        groups: Array.isArray(state.space.groups) ? state.space.groups : [],
        boards: state.space.boards.map((b) => {
          const { roots: rootIds } = buildOutlineTree(b);
          const roots = rootIds
            .map((id) => b.nodes.find((n) => n.id === id))
            .filter(Boolean);
          return {
            id: b.id,
            name: b.name,
            isActive: b.id === state.space.activeId,
            groupId: typeof b.settings?.groupId === 'string' && b.settings.groupId ? b.settings.groupId : null,
            pinned: b.settings?.pinned === true,
            archived: b.settings?.archived === true,
            parentId: typeof b.settings?.parentId === 'string' && b.settings.parentId ? b.settings.parentId : null,
            nodeCount: b.nodes.length,
            edgeCount: b.edges.length,
            roots: roots.map((r) => ({ id: r.id, title: r.title })),
          };
        }),
      };
    }

    case 'canvas_get_outline': {
      const state = await loadWorkspace(cfg);
      const board = resolveBoard(state.space, args);
      const { nodeMap, children, roots } = buildOutlineTree(board);
      const maxDepth = Number.isInteger(args.maxDepth) ? args.maxDepth : 3;
      const startIds = args.rootNodeId ? [args.rootNodeId] : roots;
      for (const id of startIds) {
        if (!nodeMap.has(id)) throw new CanvasToolError(`找不到根节点：${id}`, 'node_not_found');
      }
      const seen = new Set();
      function visit(id, depth) {
        if (seen.has(id)) return null;
        seen.add(id);
        const n = nodeMap.get(id);
        const kids = children.get(id) || [];
        const firstLine = [...((n.body || '').split(/\r?\n/)[0] || '')].slice(0, 120).join('');
        const item = {
          id: n.id,
          title: n.title,
          tone: n.tone,
          ...(n.status ? { status: n.status } : {}),
          ...(n.tags?.length ? { tags: n.tags } : {}),
          childCount: kids.length,
          ...(firstLine ? { preview: firstLine } : {}),
        };
        if (depth < maxDepth && kids.length > 0) {
          item.children = kids.map((cid) => visit(cid, depth + 1)).filter(Boolean);
        }
        return item;
      }
      return {
        mode: state.mode,
        boardId: board.id,
        boardName: board.name,
        maxDepth,
        outline: startIds.map((id) => visit(id, 0)).filter(Boolean),
      };
    }

    case 'canvas_get_cards': {
      const state = await loadWorkspace(cfg);
      const board = resolveBoard(state.space, args);
      const { nodeMap, children, parentOf } = buildOutlineTree(board);
      const limit = Number.isInteger(args.limit) ? Math.max(0, Math.min(args.limit, 200)) : 50;
      let candidateIds = null;

      if (Array.isArray(args.cardIds) && args.cardIds.length > 0) {
        candidateIds = args.cardIds;
      } else if (args.branchRootId) {
        if (!nodeMap.has(args.branchRootId)) {
          throw new CanvasToolError(`找不到分支起点：${args.branchRootId}`, 'node_not_found');
        }
        const maxDepth = Number.isInteger(args.maxDepth) ? args.maxDepth : 10;
        const collected = [];
        const seen = new Set();
        function collect(id, depth) {
          if (seen.has(id) || depth > maxDepth) return;
          seen.add(id);
          collected.push(id);
          for (const cid of children.get(id) || []) collect(cid, depth + 1);
        }
        collect(args.branchRootId, 0);
        candidateIds = collected;
      } else {
        candidateIds = [...board.nodes].sort(compareNodeOrder).map((n) => n.id);
      }

      const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const matched = [];
      for (const id of candidateIds) {
        if (matched.length >= limit) break;
        const n = nodeMap.get(id);
        if (!n) continue;
        if (args.status && n.status !== args.status) continue;
        if (args.tone && n.tone !== args.tone) continue;
        const bodyText = extractBodyWithLinks(n);
        if (q) {
          const sourceText = (n.sources || []).map((s) => `${s.label} ${s.url || ''}`).join(' ');
          const hay = `${n.id}\n${n.title}\n${bodyText}\n${n.note || ''}\n${sourceText}\n${(n.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        matched.push({
          id: n.id,
          title: n.title,
          body: bodyText,
          tone: n.tone,
          parentId: parentOf.get(n.id) ?? null,
          childIds: children.get(n.id) || [],
          ...(n.note ? { note: n.note } : {}),
          ...(n.sources?.length ? { sources: n.sources } : {}),
          ...(n.status ? { status: n.status } : {}),
          ...(n.priority ? { priority: n.priority } : {}),
          ...(n.tags?.length ? { tags: n.tags } : {}),
          x: n.x,
          y: n.y,
          w: n.w,
          h: n.h,
          order: n.order ?? null,
        });
        if (matched.length >= limit) break;
      }
      return {
        mode: state.mode,
        boardId: board.id,
        boardName: board.name,
        count: matched.length,
        cards: matched,
      };
    }

    case 'canvas_upsert_cards': {
      if (!Array.isArray(args.cards) || args.cards.length === 0) {
        throw new CanvasToolError('cards 必须是非空数组。', 'invalid_args');
      }
      if (args.autoLayout !== undefined && typeof args.autoLayout !== 'boolean') {
        throw new CanvasToolError('autoLayout 必须是布尔值。', 'invalid_args');
      }
      validateFoldDepth(args.foldDepth);
      const outcome = await mutateWorkspace(cfg, (space) => {
        const board = resolveBoard(space, args);
        const nodeMap = new Map(board.nodes.map((n) => [n.id, n]));
        const created = [];
        const updated = [];
        const explicitCoordIds = new Set();
        let touchedLayout = false;

        function getChildrenIds(parentId) {
          return buildOutlineTree(board).children.get(parentId) ?? [];
        }

        function currentParentOf(cardId) {
          return buildOutlineTree(board).parentOf.get(cardId) ?? null;
        }

        function wouldCreateCycle(parentId, childId) {
          if (parentId === childId) return true;
          const { parentOf } = buildOutlineTree(board);
          let cur = parentId;
          const seen = new Set();
          while (cur && !seen.has(cur)) {
            if (cur === childId) return true;
            seen.add(cur);
            cur = parentOf.get(cur) ?? null;
          }
          return false;
        }

        function ensureBranchEdge(parentId, childId) {
          if (!nodeMap.has(parentId)) {
            throw new CanvasToolError(`找不到父卡片 parentId：${parentId}`, 'node_not_found');
          }
          if (wouldCreateCycle(parentId, childId)) {
            throw new CanvasToolError(`连线 ${parentId} -> ${childId} 会形成环。`, 'cycle_detected');
          }
          const oldTreeParent = buildOutlineTree(board).parentOf.get(childId) ?? null;
          board.edges = board.edges.filter(
            (e) => !(e.to === childId && e.from !== parentId && (e.kind === 'branch' || (e.kind === 'link' && e.from === oldTreeParent))),
          );
          const existsSame = board.edges.some((e) => e.kind === 'branch' && e.from === parentId && e.to === childId);
          if (!existsSame) {
            const existingPair = board.edges.find(
              (e) => (e.from === parentId && e.to === childId) || (e.from === childId && e.to === parentId),
            );
            if (existingPair) {
              existingPair.from = parentId;
              existingPair.to = childId;
              existingPair.kind = 'branch';
            } else {
              let eid = `edge-${childId}`;
              if (eid.length > 128 || board.edges.some((e) => e.id === eid)) {
                eid = `edge-${childId.slice(0, 110)}-${randomUUID().slice(0, 8)}`;
              }
              board.edges.push({ id: eid, from: parentId, to: childId, label: '', kind: 'branch' });
            }
          }
        }

        const rawBoardTags = Array.isArray(board.settings?.tags) ? board.settings.tags : [];
        const validTagIds = new Set(rawBoardTags.filter((t) => t && typeof t.id === 'string').map((t) => t.id));
        const layout =
          board.settings?.layout && typeof board.settings.layout === 'object' && !Array.isArray(board.settings.layout)
            ? board.settings.layout
            : {};
        const levelGap = Number.isFinite(layout.levelGap) ? layout.levelGap : 76;
        const nodeGap = Number.isFinite(layout.nodeGap) ? layout.nodeGap : 24;

        function depthOf(id) {
          const { parentOf } = buildOutlineTree(board);
          let depth = 0;
          let cur = id;
          const seen = new Set([id]);
          while (depth < 3) {
            const parentId = parentOf.get(cur);
            if (!parentId || seen.has(parentId)) break;
            seen.add(parentId);
            cur = parentId;
            depth += 1;
          }
          return depth;
        }

        if (board.nodes.some((n) => typeof n.order !== 'number' || !Number.isFinite(n.order))) {
          recomputeBoardOrder(board);
        }

        for (const spec of args.cards) {
          if (!spec || !isValidId(spec.id)) {
            throw new CanvasToolError(`无效卡片 ID：${spec?.id}`, 'invalid_id');
          }
          for (const numField of ['x', 'y', 'w', 'h']) {
            if (spec[numField] !== undefined && !Number.isFinite(spec[numField])) {
              throw new CanvasToolError(`卡片 ${numField} 坐标或尺寸数值无效：${spec.id}`, 'invalid_args');
            }
          }
          if (spec.x !== undefined || spec.y !== undefined) {
            explicitCoordIds.add(spec.id);
          }
          let node = nodeMap.get(spec.id);
          const isNew = !node;
          const prevW = isNew ? null : node.w;
          const prevH = isNew ? null : node.h;
          const heightFieldsChanged =
            spec.title !== undefined ||
            spec.body !== undefined ||
            spec.tone !== undefined ||
            spec.w !== undefined ||
            spec.note !== undefined ||
            spec.sources !== undefined ||
            spec.status !== undefined ||
            spec.priority !== undefined ||
            spec.tags !== undefined ||
            spec.pinned !== undefined;

          if (isNew) {
            if (spec.parentId && !nodeMap.has(spec.parentId)) {
              throw new CanvasToolError(`找不到父卡片：${spec.parentId}`, 'node_not_found');
            }
            const body = typeof spec.body === 'string' ? spec.body : '';
            const title = typeof spec.title === 'string' ? spec.title : spec.id;
            const tone = spec.tone ?? 'reference';
            if (!VALID_TONES.has(tone)) {
              throw new CanvasToolError(`无效卡片 tone：${tone}`, 'invalid_tone');
            }
            node = {
              id: spec.id,
              x: Number.isFinite(spec.x) ? spec.x : 0,
              y: Number.isFinite(spec.y) ? spec.y : 0,
              w: Number.isFinite(spec.w) ? spec.w : 310,
              h: Number.isFinite(spec.h) ? spec.h : 120,
              tone,
              title,
              body,
              order: board.nodes.length,
            };
            const rb = makeRichBody(body);
            if (rb !== undefined) node.richBody = rb;
            board.nodes.push(node);
            nodeMap.set(node.id, node);
            created.push(node.id);
          } else {
            if (spec.title !== undefined) node.title = String(spec.title);
            if (spec.body !== undefined) {
              const nextBody = String(spec.body);
              if (nextBody !== node.body && nextBody !== extractBodyWithLinks(node)) {
                node.body = nextBody;
                const imgs = (node.richBody || '').match(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) || [];
                if (imgs.length) {
                  node.richBody = imgs.join('') + (nextBody ? bodyToRichHtml(nextBody) : '');
                } else {
                  const rb = makeRichBody(nextBody);
                  if (rb === undefined) delete node.richBody;
                  else node.richBody = rb;
                }
              }
            }
            if (spec.tone !== undefined) {
              if (!VALID_TONES.has(spec.tone)) throw new CanvasToolError(`无效卡片 tone：${spec.tone}`, 'invalid_tone');
              node.tone = spec.tone;
            }
            if (Number.isFinite(spec.x)) node.x = spec.x;
            if (Number.isFinite(spec.y)) node.y = spec.y;
            if (Number.isFinite(spec.w)) node.w = spec.w;
            if (Number.isFinite(spec.h)) node.h = spec.h;
            updated.push(node.id);
          }

          if (spec.note !== undefined) {
            if (spec.note === null || !String(spec.note).trim()) delete node.note;
            else node.note = String(spec.note).trim();
          }
          if (spec.sources !== undefined) {
            if (spec.sources === null) {
              delete node.sources;
            } else {
              if (!Array.isArray(spec.sources)) throw new CanvasToolError('sources 必须是数组。', 'invalid_args');
              const cleaned = [];
              for (const s of spec.sources) {
                const trimmedLabel = typeof s?.label === 'string' ? trimUnicode(s.label) : '';
                if (!s || !trimmedLabel) continue;
                const entry = { label: trimmedLabel };
                if (typeof s.url === 'string' && trimUnicode(s.url)) {
                  const safeUrl = cleanSourceUrl(s.url);
                  if (!safeUrl) throw new CanvasToolError(`来源链接无效或不安全：${s.url}`, 'invalid_args');
                  entry.url = safeUrl;
                }
                cleaned.push(entry);
              }
              if (cleaned.length === 0) delete node.sources;
              else node.sources = cleaned;
            }
          }

          if (spec.status !== undefined) {
            if (spec.status === null || spec.status === '') {
              delete node.status;
            } else {
              if (typeof spec.status !== 'string' || !isValidId(spec.status)) {
                throw new CanvasToolError(`无效卡片状态 status：${spec.status}`, 'invalid_args');
              }
              if (Array.isArray(board.settings?.statuses)) {
                const validStatusIds = board.settings.statuses
                  .filter((st) => st && typeof st.id === 'string' && isValidId(st.id))
                  .map((st) => st.id);
                if (!validStatusIds.includes(spec.status)) {
                  const hint = validStatusIds.length ? `可选值：${validStatusIds.join(', ')}` : '当前画布未定义任何状态';
                  throw new CanvasToolError(`卡片状态 status「${spec.status}」不在当前画布状态列表中（${hint}）。`, 'invalid_args');
                }
              }
              node.status = spec.status;
            }
          }
          if (spec.priority !== undefined) {
            if (spec.priority === null || spec.priority === '' || spec.priority === 'none') delete node.priority;
            else if (VALID_PRIORITIES.has(spec.priority)) node.priority = spec.priority;
            else throw new CanvasToolError(`无效 priority：${spec.priority}`, 'invalid_priority');
          }
          if (spec.tags !== undefined) {
            if (!Array.isArray(spec.tags)) throw new CanvasToolError('tags 必须是数组。', 'invalid_args');
            const cleanTags = spec.tags.filter(isValidId);
            if (cleanTags.length === 0) delete node.tags;
            else node.tags = cleanTags;
          }
          if (spec.pinned !== undefined) {
            if (spec.pinned) node.pinned = true;
            else delete node.pinned;
          }
          if (spec.style !== undefined) {
            if (spec.style === null) delete node.style;
            else if (typeof spec.style === 'object' && !Array.isArray(spec.style)) node.style = spec.style;
            else throw new CanvasToolError(`卡片 style 必须是对象：${spec.id}`, 'invalid_args');
          }
          if (spec.branchStyle !== undefined) {
            if (spec.branchStyle === null) delete node.branchStyle;
            else if (typeof spec.branchStyle === 'object' && !Array.isArray(spec.branchStyle)) node.branchStyle = spec.branchStyle;
            else throw new CanvasToolError(`卡片 branchStyle 必须是对象：${spec.id}`, 'invalid_args');
          }

          const prevParentId = isNew ? null : currentParentOf(node.id);
          const targetParentId =
            spec.parentId === null || spec.parentId === ''
              ? null
              : spec.parentId !== undefined
                ? spec.parentId
                : prevParentId;

          if (spec.beforeSiblingId !== undefined && spec.beforeSiblingId !== null) {
            if (spec.beforeSiblingId === node.id) {
              throw new CanvasToolError(`beforeSiblingId 不能指向卡片自身：${spec.beforeSiblingId}`, 'invalid_args');
            }
            if (!nodeMap.has(spec.beforeSiblingId)) {
              throw new CanvasToolError(`找不到参照同级卡片 beforeSiblingId：${spec.beforeSiblingId}`, 'node_not_found');
            }
            if (currentParentOf(spec.beforeSiblingId) !== targetParentId) {
              throw new CanvasToolError(`beforeSiblingId 不在目标父卡片下：${spec.beforeSiblingId}`, 'invalid_args');
            }
          }
          if (spec.afterSiblingId !== undefined && spec.afterSiblingId !== null) {
            if (spec.afterSiblingId === node.id) {
              throw new CanvasToolError(`afterSiblingId 不能指向卡片自身：${spec.afterSiblingId}`, 'invalid_args');
            }
            if (!nodeMap.has(spec.afterSiblingId)) {
              throw new CanvasToolError(`找不到参照同级卡片 afterSiblingId：${spec.afterSiblingId}`, 'node_not_found');
            }
            if (currentParentOf(spec.afterSiblingId) !== targetParentId) {
              throw new CanvasToolError(`afterSiblingId 不在目标父卡片下：${spec.afterSiblingId}`, 'invalid_args');
            }
          }

          const prevDepth = isNew ? -1 : depthOf(node.id);
          const existingSibs = isNew && spec.parentId ? getChildrenIds(spec.parentId).filter((cid) => cid !== node.id) : [];

          if (spec.parentId === null || spec.parentId === '') {
            board.edges = board.edges.filter((e) => !(e.to === node.id && (e.kind === 'branch' || e.kind === 'link')));
          } else if (spec.parentId) {
            ensureBranchEdge(spec.parentId, node.id);
          }

          const parentChanged = !isNew && prevParentId !== currentParentOf(node.id);
          const depthChanged = !isNew && node.tone === 'topic' && depthOf(node.id) !== prevDepth;
          if (!Number.isFinite(spec.h) && (isNew || ((heightFieldsChanged || depthChanged) && !node.richBody?.includes('<img ')))) {
            node.h = estimateCardHeight(node, { depth: depthOf(node.id), validTagIds });
          }

          if (isNew && spec.parentId && (!Number.isFinite(spec.x) || !Number.isFinite(spec.y))) {
            const parent = nodeMap.get(spec.parentId);
            const getW = (n) => (Number.isFinite(n.w) ? n.w : 310);
            const getH = (n) => (Number.isFinite(n.h) ? n.h : estimateCardHeight(n, { depth: depthOf(n.id), validTagIds }));
            const allSibs = existingSibs.map((cid) => nodeMap.get(cid)).filter(Boolean);
            const refSib =
              spec.beforeSiblingId && nodeMap.has(spec.beforeSiblingId)
                ? nodeMap.get(spec.beforeSiblingId)
                : spec.afterSiblingId && nodeMap.has(spec.afterSiblingId)
                  ? nodeMap.get(spec.afterSiblingId)
                  : null;
            const isBefore = Boolean(spec.beforeSiblingId && refSib?.id === spec.beforeSiblingId);

            if (layout.mode === 'down') {
              if (!Number.isFinite(spec.y)) {
                node.y = parent.y + getH(parent) + levelGap;
              }
              if (!Number.isFinite(spec.x)) {
                placeSiblingAlongAxis({
                  node,
                  parent,
                  refSib,
                  isBefore,
                  sameSideSibs: allSibs,
                  allSibs,
                  axis: 'x',
                  nodeGap,
                  getW,
                  getH,
                });
              }
            } else {
              const tree = buildOutlineTree(board);
              const activeRootId = layout.rootId && nodeMap.has(layout.rootId) ? layout.rootId : tree.roots[0];
              const root = layout.mode === 'double' && activeRootId ? nodeMap.get(activeRootId) : null;
              const parentCenterX = parent.x + getW(parent) / 2;
              if (!Number.isFinite(spec.x)) {
                const rootCenterX = root ? root.x + getW(root) / 2 : 0;
                const parentOnLeft = Boolean(root && parent.id !== root.id && parentCenterX < rootCenterX);
                const refOnLeft = Boolean(
                  root && parent.id === root.id && refSib && refSib.x + getW(refSib) / 2 < rootCenterX,
                );
                const growLeft = parentOnLeft || refOnLeft;
                node.x = growLeft ? parent.x - getW(node) - levelGap : parent.x + getW(parent) + levelGap;
              }
              if (!Number.isFinite(spec.y)) {
                const nodeOnLeft = node.x + getW(node) / 2 < parentCenterX;
                const sameSideSibs =
                  layout.mode === 'double'
                    ? allSibs.filter((s) => (s.x + getW(s) / 2 < parentCenterX) === nodeOnLeft)
                    : allSibs;
                placeSiblingAlongAxis({
                  node,
                  parent,
                  refSib,
                  isBefore,
                  sameSideSibs,
                  allSibs,
                  axis: 'y',
                  nodeGap,
                  getW,
                  getH,
                });
              }
            }
          }
          if (spec.beforeSiblingId) {
            node.order = (nodeMap.get(spec.beforeSiblingId).order ?? 0) - 0.5;
          } else if (spec.afterSiblingId) {
            node.order = (nodeMap.get(spec.afterSiblingId).order ?? 0) + 0.5;
          } else if (spec.parentId && (isNew || parentChanged)) {
            const sibOrders = getChildrenIds(spec.parentId)
              .filter((cid) => cid !== node.id)
              .map((cid) => nodeMap.get(cid)?.order ?? 0);
            node.order = sibOrders.length ? Math.max(...sibOrders) + 1 : 0;
          }
          recomputeBoardOrder(board);
          if (
            isNew ||
            parentChanged ||
            Boolean(spec.beforeSiblingId) ||
            Boolean(spec.afterSiblingId) ||
            node.h !== prevH ||
            node.w !== prevW
          ) {
            touchedLayout = true;
          }
        }
        if (args.foldDepth !== undefined) {
          if (!isPlainObject(board.settings)) board.settings = {};
          const tree = buildOutlineTree(board);
          board.settings.folded =
            args.foldDepth === null || args.foldDepth === 0 ? [] : foldedForDepth(tree, args.foldDepth);
        }
        const finalLayout = isPlainObject(board.settings?.layout) ? board.settings.layout : {};
        const isTreeMode = TREE_MODES.has(finalLayout.mode);
        const foldedIds = Array.isArray(board.settings?.folded) ? board.settings.folded : [];
        const hiddenAfterFold = foldedIds.length ? foldedDescendants(buildOutlineTree(board), foldedIds) : new Set();
        const visibleNodes = board.nodes.filter((n) => !hiddenAfterFold.has(n.id));
        const anyExplicitCoord = explicitCoordIds.size > 0;
        let relayoutApplied = false;
        if (
          isTreeMode &&
          args.autoLayout !== false &&
          (args.autoLayout === true ||
            args.foldDepth !== undefined ||
            (!anyExplicitCoord && touchedLayout && hasOverlappingCards(visibleNodes)))
        ) {
          const unassignedCreated = created.filter((id) => !explicitCoordIds.has(id));
          const preferUnassigned = unassignedCreated.length ? new Set(unassignedCreated) : null;
          relayoutApplied = layoutTreeBoard(board, { preferUnassigned });
        }
        return {
          boardId: board.id,
          boardName: board.name,
          created,
          updated,
          nodeCount: board.nodes.length,
          edgeCount: board.edges.length,
          relayoutApplied,
        };
      });
      return { mode: outcome.mode, revision: outcome.revision, ...outcome.result };
    }

    case 'canvas_delete_cards': {
      if (!Array.isArray(args.cardIds) || args.cardIds.length === 0) {
        throw new CanvasToolError('cardIds 必须是非空数组。', 'invalid_args');
      }
      const deleteSubtree = args.deleteSubtree === true;
      const outcome = await mutateWorkspace(cfg, (space) => {
        const board = resolveBoard(space, args);
        const { nodeMap, children } = buildOutlineTree(board);
        const toDelete = new Set();
        for (const id of args.cardIds) {
          if (!nodeMap.has(id)) throw new CanvasToolError(`找不到卡片：${id}`, 'node_not_found');
          if (!deleteSubtree) {
            const kids = (children.get(id) || []).filter((cid) => !args.cardIds.includes(cid));
            if (kids.length > 0) {
              throw new CanvasToolError(
                `卡片 ${id} 下仍有子卡片（${kids.join(', ')}）。请先处理子卡片，或显式传 deleteSubtree: true。`,
                'has_children',
              );
            }
            toDelete.add(id);
          } else {
            const stack = [id];
            while (stack.length) {
              const cur = stack.pop();
              if (toDelete.has(cur)) continue;
              toDelete.add(cur);
              for (const cid of children.get(cur) || []) stack.push(cid);
            }
          }
        }
        if (toDelete.size >= board.nodes.length) {
          throw new CanvasToolError('不能删除画布中的全部卡片。', 'cannot_empty_board');
        }
        board.nodes = board.nodes.filter((n) => !toDelete.has(n.id));
        board.edges = board.edges.filter((e) => !toDelete.has(e.from) && !toDelete.has(e.to));
        if (board.settings) {
          if (Array.isArray(board.settings.folded)) {
            board.settings.folded = board.settings.folded.filter((id) => !toDelete.has(id));
          }
          if (Array.isArray(board.settings.frames)) {
            board.settings.frames = board.settings.frames.filter((frame) => {
              if (!frame || typeof frame !== 'object') return false;
              if (Array.isArray(frame.members)) {
                frame.members = frame.members.filter((id) => !toDelete.has(id));
              }
              return Boolean(frame.members?.length || frame.box);
            });
          }
          if (board.settings.layout && toDelete.has(board.settings.layout.rootId)) {
            board.settings.layout.rootId = null;
          }
        }
        recomputeBoardOrder(board);
        return {
          boardId: board.id,
          boardName: board.name,
          deleted: [...toDelete],
          nodeCount: board.nodes.length,
          edgeCount: board.edges.length,
        };
      });
      return { mode: outcome.mode, revision: outcome.revision, ...outcome.result };
    }

    case 'canvas_create_board': {
      if (typeof args.name !== 'string' || !args.name.trim()) {
        throw new CanvasToolError('name 不能为空。', 'invalid_args');
      }
      const boardId = args.boardId ? String(args.boardId) : randomUUID();
      if (!isValidId(boardId)) throw new CanvasToolError(`无效 boardId：${boardId}`, 'invalid_id');
      let groupId = null;
      if (args.groupId !== undefined && args.groupId !== null && args.groupId !== '') {
        if (typeof args.groupId !== 'string' || !isValidId(args.groupId)) {
          throw new CanvasToolError(`无效 groupId：${args.groupId}`, 'invalid_id');
        }
        groupId = args.groupId;
      }
      if (args.pinned !== undefined && typeof args.pinned !== 'boolean') {
        throw new CanvasToolError('pinned 必须是布尔值。', 'invalid_args');
      }
      const pinned = args.pinned === true;
      const rootId = 'home';
      const rootTitle = args.rootTitle ? String(args.rootTitle) : args.name.trim();
      const rootBody = typeof args.rootBody === 'string' ? args.rootBody : '';
      const makeActive = args.makeActive !== false;

      const state = await loadWorkspace(cfg);
      const nextSpace = state.space
        ? structuredClone(state.space)
        : { version: 3, activeId: boardId, boards: [], themes: [], groups: [] };
      if (groupId !== null) {
        const existingGroups = Array.isArray(nextSpace.groups) ? nextSpace.groups : [];
        if (!existingGroups.some((g) => g && g.id === groupId)) {
          throw new CanvasToolError(`找不到指定分组：${groupId}`, 'group_not_found');
        }
      }
      if (nextSpace.boards.some((b) => b.id === boardId)) {
        throw new CanvasToolError(`画布 ID 已存在：${boardId}`, 'duplicate_board');
      }
      const rootH = estimateCardHeight({ title: rootTitle, body: rootBody, tone: 'topic', w: 275 }, { depth: 0 });
      const rootNode = {
        id: rootId,
        x: 0,
        y: -Math.round(rootH / 2),
        w: 275,
        h: rootH,
        tone: 'topic',
        title: rootTitle,
        body: rootBody,
        order: 0,
      };
      const rb = makeRichBody(rootBody);
      if (rb !== undefined) rootNode.richBody = rb;
      nextSpace.boards.push({
        id: boardId,
        name: args.name.trim(),
        nodes: [rootNode],
        edges: [],
        view: null,
        settings: {
          ...defaultSettings(rootId),
          groupId,
          pinned,
          archived: false,
        },
      });
      if (makeActive) nextSpace.activeId = boardId;
      const saved = await saveWorkspace(cfg, state.revision, nextSpace, state);
      return {
        mode: saved.mode,
        revision: saved.revision,
        boardId,
        name: args.name.trim(),
        activeId: saved.space.activeId,
        groupId,
        pinned,
      };
    }

    case 'canvas_sync_mirror': {
      if (typeof args.mirrorPath !== 'string' || !args.mirrorPath.trim()) {
        throw new CanvasToolError('mirrorPath 不能为空。', 'invalid_args');
      }
      const direction = args.direction ?? 'check';
      if (!['check', 'pull', 'push'].includes(direction)) {
        throw new CanvasToolError('direction 必须是 check、pull 或 push。', 'invalid_args');
      }
      const mirrorAbs = path.resolve(args.mirrorPath);
      const mirrorFile = safeReadRegularFile(mirrorAbs, '项目镜像文件');
      const mirrorMode = (mirrorFile.stat.mode & 0o777) || 0o644;
      let mirrorJson;
      try {
        mirrorJson = JSON.parse(mirrorFile.text);
      } catch {
        throw new CanvasToolError(`项目镜像 JSON 无法解析：${mirrorAbs}`, 'invalid_mirror');
      }
      const mirrorSpace = validateWorkspace(mirrorJson, '项目镜像');
      if (mirrorSpace.boards.length !== 1) {
        throw new CanvasToolError('项目镜像文件必须只包含 1 张画布。', 'invalid_mirror');
      }
      const mirrorBoard = mirrorSpace.boards[0];
      const gitWorkDir = resolveCanonicalDir(path.dirname(mirrorAbs));
      const runGit = (gitArgs) => {
        try {
          return execFileSync('git', gitArgs, {
            cwd: gitWorkDir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).replace(/[\r\n]+$/, '');
        } catch {
          return null;
        }
      };
      const collectAncestorDotGits = (startDir) => {
        const list = [];
        let cur = startDir;
        while (true) {
          const candidate = path.join(cur, '.git');
          if (lstatOrNull(candidate)) list.push(candidate);
          const parent = path.dirname(cur);
          if (parent === cur) break;
          cur = parent;
        }
        return list;
      };
      let baselinePath = null;
      const rawLegacyGitPath = runGit(['rev-parse', '--git-path', `benebox-canvas-sync-${mirrorBoard.id}.sha256`]);
      const legacyGitPath = rawLegacyGitPath ? path.resolve(gitWorkDir, rawLegacyGitPath) : null;
      if (legacyGitPath) {
        const ancestorDotGits = collectAncestorDotGits(gitWorkDir);
        const allowedSymlinks = new Set();
        let anc = gitWorkDir;
        while (true) {
          allowedSymlinks.add(anc);
          const parent = path.dirname(anc);
          if (parent === anc) break;
          anc = parent;
        }
        const assertSafeCommonDirFile = (gitDir) => {
          const commondirFile = safeReadRegularFile(
            path.join(gitDir, 'commondir'),
            'Git 公共目录指针文件',
            { allowMissing: true },
          );
          if (commondirFile) {
            assertSafeGitReferencePath(gitDir, commondirFile.text.trim(), allowedSymlinks);
          }
        };
        const rawCommonDir = runGit(['rev-parse', '--git-common-dir']);
        if (rawCommonDir) {
          assertSafeGitReferencePath(gitWorkDir, rawCommonDir, allowedSymlinks);
          assertSafeGitDirPath(path.resolve(gitWorkDir, rawCommonDir), allowedSymlinks);
        }
        const legacyGitDir = assertSafeGitReferencePath(gitWorkDir, path.dirname(rawLegacyGitPath), allowedSymlinks);
        assertSafeGitDirPath(path.dirname(legacyGitPath), allowedSymlinks);
        assertSafeCommonDirFile(legacyGitDir);
        const canonicalLegacyGitDir = fs.realpathSync(legacyGitDir);
        let matchedGitDir = false;
        if (process.env.GIT_DIR) {
          const envGitDir = assertSafeGitReferencePath(gitWorkDir, process.env.GIT_DIR, allowedSymlinks);
          assertSafeCommonDirFile(envGitDir);
          if (fs.realpathSync(envGitDir) === canonicalLegacyGitDir) {
            matchedGitDir = true;
          }
        }
        for (const dotGitPath of ancestorDotGits) {
          const dotGitStat = lstatOrNull(dotGitPath);
          let resolvedGitDir = null;
          if (dotGitStat?.isDirectory()) {
            resolvedGitDir = assertSafeGitDirPath(dotGitPath, allowedSymlinks);
          } else if (dotGitStat?.isFile()) {
            const dotGitFile = safeReadRegularFile(dotGitPath, 'Git 指针文件');
            const match = dotGitFile.text.match(/^gitdir:\s*([^\r\n]+)/);
            if (!match) {
              throw new CanvasToolError(`Git 指针文件格式无效：${dotGitPath}`, 'invalid_mirror');
            }
            resolvedGitDir = assertSafeGitReferencePath(path.dirname(dotGitPath), match[1].trim(), allowedSymlinks);
          } else {
            throw new CanvasToolError(`Git 基线入口不能是符号链接：${dotGitPath}`, 'invalid_mirror');
          }
          assertSafeCommonDirFile(resolvedGitDir);
          if (fs.realpathSync(resolvedGitDir) === canonicalLegacyGitDir) {
            matchedGitDir = true;
            break;
          }
        }
        if (!matchedGitDir) {
          const insideBareGitDir =
            gitWorkDir === canonicalLegacyGitDir ||
            gitWorkDir.startsWith(`${canonicalLegacyGitDir}${path.sep}`);
          if (!insideBareGitDir) {
            throw new CanvasToolError(`找不到受信任的 Git 基线入口：${legacyGitDir}`, 'invalid_mirror');
          }
        }
        if (lstatOrNull(legacyGitPath)) {
          baselinePath = legacyGitPath;
        } else {
          const rawIdeaGitPath = runGit(['rev-parse', '--git-path', `idea-canvas-sync-${mirrorBoard.id}.sha256`]);
          if (rawIdeaGitPath) {
            assertSafeGitReferencePath(gitWorkDir, path.dirname(rawIdeaGitPath), allowedSymlinks);
            baselinePath = path.resolve(gitWorkDir, rawIdeaGitPath);
            assertSafeGitDirPath(path.dirname(baselinePath), allowedSymlinks);
          }
        }
      }
      if (!baselinePath) {
        const legacyLocal = `${mirrorAbs}.${mirrorBoard.id}.sha256`;
        baselinePath = lstatOrNull(legacyLocal) ? legacyLocal : `${mirrorAbs}.${mirrorBoard.id}.idea.sha256`;
      }

      const baselineFile = safeReadRegularFile(baselinePath, '同步基线文件', { allowMissing: true });
      const baseline = baselineFile ? baselineFile.text.trim() : null;
      const projectDigest = boardDigest(mirrorBoard);
      const state = await loadWorkspace(cfg);
      const appBoard = state.space?.boards.find((b) => b.id === mirrorBoard.id);
      if (!appBoard) {
        throw new CanvasToolError(`想法画布中找不到 ID 为 ${mirrorBoard.id} 的画布。`, 'board_not_found');
      }
      const appDigest = boardDigest(appBoard);
      let alignment = 'conflict';
      if (projectDigest === appDigest) alignment = 'same';
      else if (!baseline) alignment = 'noBaseline';
      else if (baseline === projectDigest) alignment = 'pull';
      else if (baseline === appDigest) alignment = 'push';

      if (direction === 'check') {
        return {
          mode: state.mode,
          boardId: mirrorBoard.id,
          alignment,
          projectCounts: { nodes: mirrorBoard.nodes.length, edges: mirrorBoard.edges.length },
          appCounts: { nodes: appBoard.nodes.length, edges: appBoard.edges.length },
        };
      }
      if (alignment !== 'same' && alignment !== direction) {
        throw new CanvasToolError(`同步中止：当前状态为 ${alignment}，无法直接 ${direction}。`, 'sync_conflict');
      }
      if (alignment === 'same') {
        if (baseline !== projectDigest) {
          atomicWriteFile(baselinePath, `${projectDigest}\n`, { mode: 0o600, label: '同步基线文件' });
        }
        return { mode: state.mode, boardId: mirrorBoard.id, alignment: 'same', synced: false };
      }
      if (direction === 'pull') {
        const portable = {
          version: state.space.version,
          activeId: appBoard.id,
          boards: [appBoard],
          themes: mirrorSpace.themes ?? [],
        };
        atomicWriteFile(mirrorAbs, `${JSON.stringify(portable, null, 2)}\n`, { mode: mirrorMode, label: '项目镜像文件' });
        atomicWriteFile(baselinePath, `${appDigest}\n`, { mode: 0o600, label: '同步基线文件' });
        return {
          mode: state.mode,
          boardId: mirrorBoard.id,
          direction: 'pull',
          synced: true,
          counts: { nodes: appBoard.nodes.length, edges: appBoard.edges.length },
        };
      }
      const nextSpace = structuredClone(state.space);
      nextSpace.boards = nextSpace.boards.map((b) => {
        if (b.id !== mirrorBoard.id) return b;
        const nextBoard = structuredClone(mirrorBoard);
        nextBoard.view = b.view;
        preserveAppBoardOrg(nextBoard, b);
        return nextBoard;
      });
      const saved = await saveWorkspace(cfg, state.revision, nextSpace, state);
      const updatedAppBoard = saved.space.boards.find((b) => b.id === mirrorBoard.id);
      const newDigest = boardDigest(updatedAppBoard);
      const portable = {
        version: saved.space.version,
        activeId: updatedAppBoard.id,
        boards: [updatedAppBoard],
        themes: mirrorSpace.themes ?? [],
      };
      atomicWriteFile(mirrorAbs, `${JSON.stringify(portable, null, 2)}\n`, { mode: mirrorMode, label: '项目镜像文件' });
      atomicWriteFile(baselinePath, `${newDigest}\n`, { mode: 0o600, label: '同步基线文件' });
      return {
        mode: saved.mode,
        revision: saved.revision,
        boardId: mirrorBoard.id,
        direction: 'push',
        synced: true,
        counts: { nodes: updatedAppBoard.nodes.length, edges: updatedAppBoard.edges.length },
      };
    }

    default:
      throw new CanvasToolError(`未知工具：${name}`, 'unknown_tool');
  }
}

export const TOOLS = [
  {
    name: 'canvas_status',
    description: '检查「想法画布」本机 API 连接模式（live/offline/disabled）、当前版本修订号及所有画布概要。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_list_boards',
    description: '列出「想法画布」中的所有画布（ID、名称、是否激活、卡片数与根卡片）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_get_outline',
    description: '按层级返回画布或指定分支的大纲树（仅含 ID、标题、类型、状态和首行摘要），避免一次读取整张大画布。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: '画布 ID（省略则用当前激活画布）' },
        boardName: { type: 'string', description: '画布名称或关键词（可选）' },
        rootNodeId: { type: 'string', description: '从指定卡片 ID 向下展开大纲（可选）' },
        maxDepth: { type: 'integer', description: '最大展开层数，默认 3' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_get_cards',
    description: '按卡片 ID 列表、分支起点或关键词检索完整卡片内容（标题、正文、父子关系、状态、坐标）。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        boardName: { type: 'string' },
        cardIds: { type: 'array', items: { type: 'string' }, description: '精确读取的卡片 ID 列表' },
        branchRootId: { type: 'string', description: '读取此分支下的子树卡片' },
        maxDepth: { type: 'integer', description: '配合 branchRootId 的最大深度，默认 10' },
        query: { type: 'string', description: '在 ID/标题/正文/标签中不区分大小写检索' },
        status: { type: 'string' },
        tone: { type: 'string', enum: ['topic', 'idea', 'question', 'action', 'reference'] },
        limit: { type: 'integer', description: '最多返回条数，默认 50，上限 200' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_upsert_cards',
    description: '在「想法画布」原位新增或更新卡片，自动维护分支连线、链接保真 richBody、坐标与 DFS order。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        boardName: { type: 'string' },
        autoLayout: {
          type: 'boolean',
          description: '树形布局下写入后是否自动整理坐标。默认自动检测：若本次写入产生卡片重叠则自动整图重排；传 true 强制重排，传 false 关闭。',
        },
        foldDepth: {
          type: ['integer', 'null'],
          description: '可选：设置默认展开层数（1/2/3 将更深分支折叠，0 或 null 展开全部）。',
        },
        cards: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['id'],
            properties: {
              id: { type: 'string', description: '卡片唯一 ID（1-128 位字母数字_-）' },
              title: { type: 'string' },
              body: { type: 'string' },
              note: { type: ['string', 'null'], description: '默认隐藏的补充说明或边界备注（点卡片底部胶囊展开）' },
              sources: {
                type: ['array', 'null'],
                description: '默认隐藏的内容来源列表（点卡片底部胶囊展开）',
                items: {
                  type: 'object',
                  required: ['label'],
                  properties: { label: { type: 'string' }, url: { type: 'string' } },
                  additionalProperties: false,
                },
              },
              tone: { type: 'string', enum: ['topic', 'idea', 'question', 'action', 'reference'] },
              parentId: { type: ['string', 'null'], description: '挂载到此父卡片下；传 null 可解除父子连线升为顶层卡片' },
              afterSiblingId: { type: 'string', description: '排在同级某张卡片之后' },
              beforeSiblingId: { type: 'string', description: '排在同级某张卡片之前' },
              status: { type: ['string', 'null'] },
              priority: { type: ['string', 'null'], enum: ['none', 'high', 'medium', 'low', 'star', null] },
              tags: { type: 'array', items: { type: 'string' } },
              pinned: { type: 'boolean' },
              x: { type: 'number' },
              y: { type: 'number' },
              w: { type: 'number' },
              h: { type: 'number' },
              style: { type: ['object', 'null'] },
              branchStyle: { type: ['object', 'null'] },
            },
          },
        },
      },
      required: ['cards'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_delete_cards',
    description: '删除指定卡片及其连线（默认拒绝删除仍有子卡片的节点，除非传 deleteSubtree: true）。离线写入自动生成删除前备份。',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string' },
        boardName: { type: 'string' },
        cardIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
        deleteSubtree: { type: 'boolean', description: '是否连同子孙卡片整棵删除，默认 false' },
      },
      required: ['cardIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_create_board',
    description: '在「想法画布」中创建一张带默认主题与根卡片的新画布。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        boardId: { type: 'string' },
        rootTitle: { type: 'string' },
        rootBody: { type: 'string' },
        makeActive: { type: 'boolean', description: '创建后是否切换为当前画布，默认 true' },
        groupId: { type: ['string', 'null'], description: '所属分组 ID（需已存在于工作区 groups 中，可选）' },
        pinned: { type: 'boolean', description: '是否置顶该画布，默认 false' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_sync_mirror',
    description: '免复制配对链接，将项目内的单画布 JSON 镜像（如 docs/project.canvas.json）与「想法画布」进行 check / pull / push 双向同步。',
    inputSchema: {
      type: 'object',
      properties: {
        mirrorPath: { type: 'string', description: '项目内单画布 JSON 文件绝对路径' },
        direction: { type: 'string', enum: ['check', 'pull', 'push'], description: '默认 check' },
      },
      required: ['mirrorPath'],
      additionalProperties: false,
    },
  },
];

export async function handleRpcMessage(msg, cfgOverrides = {}) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  const reply = (result) => (hasId ? { jsonrpc: '2.0', id, result } : null);
  const replyErr = (code, message) => (hasId ? { jsonrpc: '2.0', id, error: { code, message } } : null);

  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.has(requested) ? requested : '2025-03-26';
        return reply({
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'idea-canvas-mcp', version: '1.0.0' },
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'resources/list':
        return reply({ resources: [] });
      case 'prompts/list':
        return reply({ prompts: [] });
      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments ?? {};
        try {
          const result = await runTool(toolName, toolArgs, cfgOverrides);
          return reply({
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
          });
        } catch (err) {
          return reply({
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          });
        }
      }
      default:
        return replyErr(-32601, `Method not found: ${method}`);
    }
  } catch (err) {
    return replyErr(-32603, err instanceof Error ? err.message : String(err));
  }
}

function startStdioServer() {
  let buffer = Buffer.alloc(0);
  let framing = null; // 'lsp' | 'line'

  function sendResponse(obj) {
    if (!obj) return;
    const json = JSON.stringify(obj);
    if (framing === 'lsp') {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }

  async function processMessage(rawText) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    const resp = await handleRpcMessage(parsed);
    sendResponse(resp);
  }

  let chain = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length > 0) {
      if (framing === null) {
        let wsEnd = 0;
        while (
          wsEnd < buffer.length &&
          (buffer[wsEnd] === 0x20 || buffer[wsEnd] === 0x09 || buffer[wsEnd] === 0x0d || buffer[wsEnd] === 0x0a)
        ) {
          wsEnd += 1;
        }
        if (wsEnd > 0) {
          buffer = buffer.subarray(wsEnd);
          if (buffer.length === 0) break;
        }
        const probe = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
        if (probe.startsWith('{')) {
          framing = 'line';
        } else if (
          /^Content-(?:Length|Type):/i.test(probe) ||
          (buffer.includes('\r\n\r\n') && /^Content-Length:/im.test(buffer.subarray(0, buffer.indexOf('\r\n\r\n')).toString('utf8')))
        ) {
          framing = 'lsp';
        } else if (/^[A-Za-z0-9-]+:/.test(probe)) {
          if (!buffer.includes('\r\n\r\n')) break;
          framing = /^Content-Length:/im.test(buffer.subarray(0, buffer.indexOf('\r\n\r\n')).toString('utf8')) ? 'lsp' : 'line';
        } else if (probe.includes('\n')) {
          framing = 'line';
        } else {
          break;
        }
      }
      if (framing === 'lsp') {
        const sepIdx = buffer.indexOf('\r\n\r\n');
        if (sepIdx === -1) break;
        const header = buffer.subarray(0, sepIdx).toString('utf8');
        const m = /^Content-Length:\s*(\d+)\s*$/im.exec(header);
        if (!m) {
          buffer = buffer.subarray(sepIdx + 4);
          continue;
        }
        const len = Number(m[1]);
        const end = sepIdx + 4 + len;
        if (buffer.length < end) break;
        const body = buffer.subarray(sepIdx + 4, end).toString('utf8');
        buffer = buffer.subarray(end);
        chain = chain.then(() => processMessage(body)).catch(() => {});
      } else {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString('utf8');
        buffer = buffer.subarray(nlIdx + 1);
        chain = chain.then(() => processMessage(line)).catch(() => {});
      }
    }
  });
  process.stdin.on('end', () => {
    const tail = buffer.toString('utf8').trim();
    if (tail && (framing === 'line' || (framing === null && tail.startsWith('{')))) {
      buffer = Buffer.alloc(0);
      chain = chain.then(() => processMessage(tail)).catch(() => {});
    }
  });
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      pathToFileURL(fs.realpathSync(process.argv[1])).href ===
      pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}

if (isMain) {
  startStdioServer();
}
