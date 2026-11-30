import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTool, validateWorkspace } from '../mcp/idea-canvas-mcp.mjs';

const projectDir = fileURLToPath(new URL('..', import.meta.url));
let harnessDir = '';
let swiftBin = '';
const PROXY_ENV_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];
const NO_PROXY_ENV_KEYS = ['NO_PROXY', 'no_proxy'];
const savedProxyEnv = {};

function loadFrontendHelpers() {
  const richSrc = fs.readFileSync(path.join(projectDir, 'src/scripts/01-rich-text.js'), 'utf8');
  const dataSrc = fs.readFileSync(path.join(projectDir, 'src/scripts/02-data.js'), 'utf8');
  const layoutSrc = fs.readFileSync(path.join(projectDir, 'src/scripts/04-layout.js'), 'utf8');
  const layoutEnd = layoutSrc.indexOf('const layoutOptions =');
  const layoutModuleSrc = layoutEnd >= 0 ? layoutSrc.slice(0, layoutEnd) : layoutSrc;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const richContent = (html) => ({ text: String(html || ''), html: String(html || '') });
  return new Function(
    'clamp',
    'richContent',
    `${richSrc}\n${dataSrc}\n${layoutModuleSrc}\nreturn { sanitizeUnicode, sliceChars, utf8Slice, CanvasData, CanvasLayout };`,
  )(clamp, richContent);
}

const { sanitizeUnicode, sliceChars, CanvasData, CanvasLayout } = loadFrontendHelpers();

beforeAll(() => {
  // Bun 1.3.x still honors host HTTP_PROXY on fetch(..., { proxy: '' }) and ignores NO_PROXY after deleting an unset key;
  // assign empty proxy vars and loopback NO_PROXY directly so loopback tests never route through a host proxy.
  for (const key of PROXY_ENV_KEYS) {
    savedProxyEnv[key] = process.env[key];
    process.env[key] = '';
  }
  for (const key of NO_PROXY_ENV_KEYS) {
    savedProxyEnv[key] = process.env[key];
    const existing = process.env[key];
    process.env[key] = existing ? `${existing},127.0.0.1,localhost,::1` : '127.0.0.1,localhost,::1';
  }
  harnessDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-canvas-swift-contract-'));
  const driverSwift = path.join(harnessDir, 'ContractDriver.swift');
  const canvasAppSwift = path.join(harnessDir, 'CanvasApp.swift');
  const rawCanvasApp = fs.readFileSync(path.join(projectDir, 'macos/CanvasApp.swift'), 'utf8');
  const patchedCanvasApp = rawCanvasApp.replace(/@main\s+@MainActor/, '@MainActor');
  if (patchedCanvasApp === rawCanvasApp) {
    throw new Error('Failed to strip @main from CanvasApp.swift for test harness');
  }
  fs.writeFileSync(canvasAppSwift, patchedCanvasApp);
  swiftBin = path.join(harnessDir, 'contract-driver');
  fs.writeFileSync(
    driverSwift,
    `import AppKit
import Foundation

@main
struct ContractDriver {
    static func main() {
        let args = CommandLine.arguments
        guard args.count >= 2 else {
            fputs("usage: contract-driver <validate|initial|loopback|export-guard|sanitize-filename|local-api-menu> ...\\n", stderr)
            exit(2)
        }
        switch args[1] {
        case "validate":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            let jsonPath = args[3]
            do {
                let store = try DiskWorkspace(root: root)
                _ = try store.initialJSON()
                let rawData = try Data(contentsOf: URL(fileURLWithPath: jsonPath))
                guard String(data: rawData, encoding: .utf8) != nil else {
                    throw CanvasValidationError("画布数据必须是 UTF-8 编码的 JSON。")
                }
                let json = String(decoding: rawData, as: UTF8.self)
                try store.save(json)
                print("OK")
            } catch let v as CanvasValidationError {
                print("VALIDATION_ERROR:\\(v.message)")
                exit(10)
            } catch {
                print("DISK_ERROR:\\(error.localizedDescription)")
                exit(11)
            }
        case "initial":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            do {
                let store = try DiskWorkspace(root: root)
                let initial = try store.initialJSON()
                print(initial == nil ? "EMPTY" : "LOADED")
            } catch {
                print("INIT_ERROR:\\(error.localizedDescription)")
                exit(12)
            }
        case "loopback":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            let port = UInt16(args[3])!
            do {
                let store = try DiskWorkspace(root: root)
                _ = try store.initialJSON()
                let server = try CanvasLoopback(
                    port: port,
                    page: Data("<html>ok</html>".utf8),
                    root: root,
                    read: { try store.snapshot(since: $0) },
                    write: { try store.saveSynced($1, expectedRevision: $0) }
                )
                server.start { ready in
                    print(ready ? "READY" : "FAILED")
                    fflush(stdout)
                    if !ready { exit(1) }
                }
                dispatchMain()
            } catch {
                fputs("LOOPBACK_ERROR:\\(error.localizedDescription)\\n", stderr)
                exit(1)
            }
        case "secret-key-init":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            let port = UInt16(args[3])!
            do {
                _ = try CanvasLoopback(
                    port: port,
                    page: Data(),
                    root: root,
                    read: { _ in nil },
                    write: { _, _ in CanvasSyncSnapshot(revision: "empty", json: nil) }
                )
                print("OK")
            } catch {
                fputs("KEY_INIT_ERROR:\\(error.localizedDescription)\\n", stderr)
                exit(1)
            }
        case "export-guard":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            let destination = URL(fileURLWithPath: args[3])
            print(CanvasApplication.isExportDestination(destination, insideRoot: root) ? "BLOCKED" : "ALLOWED")
        case "sanitize-filename":
            let kind = args[2]
            let rawData = Data(base64Encoded: args[3]) ?? Data()
            let rawName = String(decoding: rawData, as: UTF8.self)
            print(CanvasApplication.sanitizeExportFilename(rawName, kind: kind))
        case "sanitize-and-write":
            let dir = URL(fileURLWithPath: args[2], isDirectory: true)
            let kind = args[3]
            let rawData = Data(base64Encoded: args[4]) ?? Data()
            let rawName = String(decoding: rawData, as: UTF8.self)
            let safeName = CanvasApplication.sanitizeExportFilename(rawName, kind: kind)
            let outURL = dir.appendingPathComponent(safeName)
            do {
                try Data("ok".utf8).write(to: outURL, options: .atomic)
                print(safeName)
            } catch {
                fputs("WRITE_ERROR:\\(error.localizedDescription)\\n", stderr)
                exit(13)
            }
        case "local-api-menu":
            let root = URL(fileURLWithPath: args[2], isDirectory: true)
            Task { @MainActor in
                let app = CanvasApplication(dataRoot: root)
                let item = NSMenuItem(
                    title: "允许本机 AI / MCP 接入",
                    action: #selector(CanvasApplication.toggleLocalAPI(_:)),
                    keyEquivalent: ""
                )
                item.target = app
                item.state = .on // Deliberately stale before validateMenuItem
                let validBefore = app.validateMenuItem(item)
                let stateBefore = item.state == .on ? "on" : "off"
                app.toggleLocalAPI(item)
                let enabledAfterFirst = CanvasLoopback.isLocalAPIEnabled(in: root)
                let stateAfterFirst = item.state == .on ? "on" : "off"
                app.toggleLocalAPI(item)
                let enabledAfterSecond = CanvasLoopback.isLocalAPIEnabled(in: root)
                let stateAfterSecond = item.state == .on ? "on" : "off"
                try? FileManager.default.removeItem(at: root.appendingPathComponent("local-api.disabled"))
                _ = app.validateMenuItem(item)
                let stateAfterExternal = item.state == .on ? "on" : "off"
                print("\\(validBefore)|\\(stateBefore)|\\(enabledAfterFirst)|\\(stateAfterFirst)|\\(enabledAfterSecond)|\\(stateAfterSecond)|\\(stateAfterExternal)")
                exit(0)
            }
            dispatchMain()
        default:
            exit(2)
        }
    }
}
`,
  );
  const arch = os.arch() === 'arm64' ? 'arm64' : 'x86_64';
  execFileSync(
    '/usr/bin/xcrun',
    [
      '--sdk', 'macosx', 'swiftc',
      '-target', `${arch}-apple-macosx12.0`,
      canvasAppSwift,
      path.join(projectDir, 'macos/DiskWorkspace.swift'),
      path.join(projectDir, 'macos/CanvasLoopback.swift'),
      driverSwift,
      '-o', swiftBin,
    ],
    { stdio: 'pipe' },
  );
}, 30000);

afterAll(() => {
  for (const key of [...PROXY_ENV_KEYS, ...NO_PROXY_ENV_KEYS]) {
    if (savedProxyEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedProxyEnv[key];
  }
  if (harnessDir) fs.rmSync(harnessDir, { recursive: true, force: true });
});

function runSwiftValidate(jsonString) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-sw-val-'));
  const jsonFile = path.join(dir, 'candidate.json');
  const rootDir = path.join(dir, 'root');
  fs.mkdirSync(rootDir, { mode: 0o700 });
  fs.writeFileSync(jsonFile, jsonString, 'utf8');
  try {
    const out = execFileSync(swiftBin, ['validate', rootDir, jsonFile], { encoding: 'utf8' }).trim();
    return { ok: true, out };
  } catch (err) {
    return { ok: false, code: err.status, out: String(err.stdout || '').trim() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function sendRawHttp(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    const chunks = [];
    sock.setTimeout(5000, () => sock.destroy(new Error('ETIMEDOUT')));
    sock.on('error', reject);
    sock.on('connect', () => sock.write(rawRequest));
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const sep = text.indexOf('\r\n\r\n');
      const head = text.slice(0, sep);
      const body = text.slice(sep + 4);
      const status = Number(head.match(/^HTTP\/1\.[01]\s+(\d{3})/)?.[1] || 0);
      resolve({ status, head, body });
    });
  });
}

function makeBaseWorkspace() {
  return {
    version: 3,
    activeId: 'b1',
    boards: [
      {
        id: 'b1',
        name: '主画布',
        view: { x: 0, y: 0, scale: 1 },
        nodes: [
          {
            id: 'n1', x: 0, y: 0, w: 240, h: 120, tone: 'topic',
            title: '核心主题 🚀', body: '带链接 https://example.com',
            note: '边界备注', sources: [{ label: '调研文档', url: 'docs/调研/访谈.md' }],
            status: 'pending', priority: 'star', tags: ['t1'], pinned: false, order: 0,
          },
        ],
        edges: [],
        settings: {
          ...CanvasData.newSettings(),
          tags: [{ id: 't1', name: '重点', color: '#0f766e', icon: '★' }],
        },
      },
    ],
    themes: [],
  };
}

test('3-way data contract: JS CanvasData, Swift DiskWorkspace, and MCP validateWorkspace agree on boundary & malformed cases', () => {
  // 1. Valid complex workspace passes all three runtimes
  const valid = makeBaseWorkspace();
  const validJson = JSON.stringify(valid);
  expect(() => CanvasData.parse(validJson)).not.toThrow();
  expect(() => validateWorkspace(valid)).not.toThrow();
  expect(runSwiftValidate(validJson).ok).toBe(true);

  // 2. Emoji truncation via sliceChars produces Swift-valid JSON (never lone surrogate)
  const emojiLong = 'a'.repeat(79) + '🚀🔥';
  const safeSliced = sliceChars(emojiLong, 80);
  expect(safeSliced).toBe('a'.repeat(79) + '🚀');
  const wsEmoji = makeBaseWorkspace();
  wsEmoji.boards[0].nodes[0].title = safeSliced;
  expect(runSwiftValidate(JSON.stringify(wsEmoji)).ok).toBe(true);

  // 3. Raw lone surrogate is rejected by Swift AND MCP, and sanitized by JS CanvasData.parse into Swift-valid JSON
  const wsLone = makeBaseWorkspace();
  wsLone.boards[0].nodes[0].title = 'bad-' + '\uD83D';
  const loneJson = JSON.stringify(wsLone);
  expect(() => validateWorkspace(wsLone)).toThrow(/代理字符/);
  expect(runSwiftValidate(loneJson).ok).toBe(false);
  const parsedClean = CanvasData.parse(loneJson);
  expect(runSwiftValidate(JSON.stringify(parsedClean)).ok).toBe(true);

  // 4. Mistyped Swift strictly-typed Card fields are rejected by both Swift and MCP, and cleaned by JS into Swift-valid JSON
  const badFieldMutations = [
    (n) => { n.pinned = 1; },
    (n) => { n.order = '2'; },
    (n) => { n.tags = [123]; },
    (n) => { n.status = 42; },
    (n) => { n.priority = 99; },
  ];
  for (const mutate of badFieldMutations) {
    const wsBad = makeBaseWorkspace();
    mutate(wsBad.boards[0].nodes[0]);
    const raw = JSON.stringify(wsBad);
    expect(() => validateWorkspace(wsBad)).toThrow();
    const swiftRes = runSwiftValidate(raw);
    expect(swiftRes.ok).toBe(false);
    expect(swiftRes.code).toBe(10); // CanvasValidationError -> 400
    const cleanedByJs = CanvasData.parse(raw);
    expect(runSwiftValidate(JSON.stringify(cleanedByJs)).ok).toBe(true);
    expect(() => validateWorkspace(cleanedByJs)).not.toThrow();
  }
  const wsBadPriorityEnum = makeBaseWorkspace();
  wsBadPriorityEnum.boards[0].nodes[0].priority = 'urgent';
  expect(() => validateWorkspace(wsBadPriorityEnum)).toThrow();
  expect(CanvasData.parse(JSON.stringify(wsBadPriorityEnum)).boards[0].nodes[0].priority).toBeUndefined();
  const swiftBadPriority = runSwiftValidate(JSON.stringify(wsBadPriorityEnum));
  expect(swiftBadPriority.ok).toBe(false);
  expect(swiftBadPriority.code).toBe(10);

  for (const validPriority of ['none', 'low', 'medium', 'high', 'star']) {
    const wsValidPriority = makeBaseWorkspace();
    wsValidPriority.boards[0].nodes[0].priority = validPriority;
    const rawValidPriority = JSON.stringify(wsValidPriority);
    expect(() => validateWorkspace(wsValidPriority)).not.toThrow();
    expect(CanvasData.parse(rawValidPriority).boards[0].nodes[0].priority).toBe(validPriority);
    expect(runSwiftValidate(rawValidPriority).ok).toBe(true);
  }

  // 4b. UTF-8 BOM-prefixed JSON is rejected by Swift DiskWorkspace on both save and initial load
  const bomPayload = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(validJson, 'utf8')]);
  const swiftBomSave = runSwiftValidate(bomPayload);
  expect(swiftBomSave.ok).toBe(false);
  expect(swiftBomSave.code).toBe(10);
  const bomDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-bom-init-'));
  try {
    fs.writeFileSync(path.join(bomDir, '画布数据.json'), bomPayload, { mode: 0o600 });
    let swiftBomInitFailed = false;
    try {
      execFileSync(swiftBin, ['initial', bomDir], { encoding: 'utf8' });
    } catch (err) {
      swiftBomInitFailed = err.status === 12 && String(err.stdout || '').includes('UTF-8');
    }
    expect(swiftBomInitFailed).toBe(true);
  } finally {
    fs.rmSync(bomDir, { recursive: true, force: true });
  }

  // 4c. sources[].label with \uFEFF-only or \u0085-only whitespace is rejected by Swift DiskWorkspace,
  // and sources[].url lone surrogates / ASCII control characters are rejected by Swift DiskWorkspace
  const wsBomLabel = makeBaseWorkspace();
  wsBomLabel.boards[0].nodes[0].sources = [{ label: '\uFEFF' }];
  const swiftBomLabel = runSwiftValidate(JSON.stringify(wsBomLabel));
  expect(swiftBomLabel.ok).toBe(false);
  expect(swiftBomLabel.code).toBe(10);
  expect(() => validateWorkspace(wsBomLabel)).toThrow();
  expect(CanvasData.parse(JSON.stringify(wsBomLabel)).boards[0].nodes[0].sources).toBeUndefined();

  const wsNelLabel = makeBaseWorkspace();
  wsNelLabel.boards[0].nodes[0].sources = [{ label: '\u0085' }];
  const swiftNelLabel = runSwiftValidate(JSON.stringify(wsNelLabel));
  expect(swiftNelLabel.ok).toBe(false);
  expect(swiftNelLabel.code).toBe(10);

  const wsLoneUrl = makeBaseWorkspace();
  wsLoneUrl.boards[0].nodes[0].sources = [{ label: '来源', url: 'docs/' + '\uD83D' + '.md' }];
  expect(() => validateWorkspace(wsLoneUrl)).toThrow(/代理字符/);
  expect(runSwiftValidate(JSON.stringify(wsLoneUrl)).ok).toBe(false);

  const wsControlUrl = makeBaseWorkspace();
  wsControlUrl.boards[0].nodes[0].sources = [{ label: '来源', url: 'docs/a\nb.md' }];
  const swiftControlUrl = runSwiftValidate(JSON.stringify(wsControlUrl));
  expect(swiftControlUrl.ok).toBe(false);
  expect(swiftControlUrl.code).toBe(10);
  expect(CanvasData.parse(JSON.stringify(wsControlUrl)).boards[0].nodes[0].sources[0].url).toBeUndefined();

  // 4d. source.url validation parity: raw UTF-8 <= 4096 and exact WHATWG HTTP(S) host/port rules (0 divergences vs new URL)
  for (const badUrl of [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    '',
    '   ',
    '\u200b',
    '\u0085',
    '\ufeff',
    '\u200bjavascript:alert(1)',
    '\u0085javascript:alert(1)',
    'https://example.com/a b',
    'https://example.com/\u200bfoo',
    'https://example.com/\u0085foo',
    'https://example.com/\ufefffoo',
    'http://',
    'https:///path',
    'https://?query',
    'https://#frag',
    'https:example.com',
    'http://example.com\\path',
    'http://example.com:99999',
    'http://example.com:999999999999999999999999/x',
    'http://example.com:abc/x',
    'https://[::1]:99999/x',
    'https://example.com/' + '中'.repeat(1359),
    'https://example.com/' + 'a'.repeat(4077),
    // WHATWG IPv6 / zone ID / malformed bracket rejections
    'https://[fe80::1%25en0]/',
    'https://[fe80::1%en0]/',
    'https://[not-ipv6]/',
    'https://[::1::1]/',
    'https://[::00001]/',
    'https://[::ffff:01.2.3.4]/',
    'https://[::ffff:127.1]/',
    'https://[]/',
    // WHATWG forbidden host bytes (raw & percent-decoded) + invalid UTF-8 / Punycode
    'https://bad%20host.com/',
    'https://bad%2fhost.com/',
    'https://bad%25host.com/',
    'https://a%ZZb.com/',
    'https://a%ff.com/',
    'https://ａ％６１ｂ.com/',
    'https://xn--invalid---/',
    'https://xn--a/',
    'https://%78%6e%2d%2d%69%6e%76%61%6c%69%64%2d%2d%2d/',
    // WHATWG IPv4 ends-in-number rejections
    'https://1.2.3.4.5/',
    'https://999.999.999.999/',
    'https://1.2.3.256/',
    'https://1.2.3.08/',
    'https://1.2.3.0x100/',
    'https://foo.123/',
    'https://foo.0x1a/',
    'https://foo.0x/',
    'https://1..2/',
    'https://1%2e2%2e3%2e4%2e5/',
    'https://①。②。③。④。⑤/',
    'https://4294967296/',
    'https://127.16777216/',
    // R5-S1: Unicode combining marks adjacent to ASCII URL delimiters must not mask scheme/authority boundaries
    'javascript:\u0301alert(1)',
    'data:\u0301text/html,<script>alert(1)</script>',
    'vbscript:\u0301msgbox(1)',
    'file:\u0301///etc/passwd',
    'http:\u0301//[invalid]',
    'https://[invalid_ipv6]/\u0301@example.com',
    'https://bad:99999/\u0301@example.com',
    'https://a%FFb.com?\u0301@example.com',
    'https://xn--invalid---#\u0301@example.com',
    'https://[::1]\u0301/foo',
    'https://[::1]:\u0301/foo',
    'https://example.com:80\u0301/foo',
    'http://\u034F/',
    'https://example.com\\\u0301foo',
  ]) {
    const wsBadUrl = makeBaseWorkspace();
    wsBadUrl.boards[0].nodes[0].sources = [{ label: '来源', url: badUrl }];
    const swiftBadUrl = runSwiftValidate(JSON.stringify(wsBadUrl));
    expect(swiftBadUrl.ok).toBe(false);
    expect(swiftBadUrl.code).toBe(10);
    if (/^https?:\/\/[^/?#]/i.test(badUrl)
        && !/[\s\u0000-\u001f\u007f\u0085\u200B\uFEFF\\]/.test(badUrl)
        && Buffer.byteLength(badUrl, 'utf8') <= 4096) {
      expect(() => new URL(badUrl)).toThrow();
    }
  }
  expect(() => new URL('http:\u0301//[invalid]')).toThrow();
  for (const goodUrl of [
    'https://example.com/path?q=1#frag',
    'http://127.0.0.1:47471/api/agent/health',
    'https://example.com/中文',
    'https://example.com/' + '中'.repeat(452),
    'https://example.com/' + '中'.repeat(453),
    'https://example.com/' + '中'.repeat(1358),
    'https://example.com/' + 'a'.repeat(4076),
    // All 9 former Foundation vs WHATWG length-inflation divergences (now valid raw <= 4096)
    'https://example.com?q=' + 'a'.repeat(4074),
    'https://example.com#h=' + 'a'.repeat(4074),
    "https://example.com/?q='" + 'a'.repeat(4069) + "'",
    'https://example.com/' + 'a|'.repeat(2038),
    'https://example.com/?a=' + '[1]'.repeat(1357),
    'https://example.com/' + '[1]'.repeat(1358),
    'https://example.com/100%real/' + 'a'.repeat(4067),
    'https://example.com:443/' + '中'.repeat(1357),
    'https://example.com/a/../' + '中'.repeat(1356),
    // Valid WHATWG IPv6 / IPv4 / IDN / percent-host / path cases
    'https://[::1]:8080/x',
    'https://[::ffff:192.0.2.1]/x',
    'https://1.2.3.4./ok',
    'https://1.2.3.4../ok',
    'https://127.1/ok',
    'https://1.2.3.010/ok',
    'https://1.2.3.0x10/ok',
    'https://1.2.3.0x/ok',
    'https://1.2.3.0xGG/ok',
    'https://a%61b.com/ok',
    'https://a%c3%a9.com/ok',
    'https://中文.com/ok',
    'https://xn--bcher-kva.example/ok',
    'https://a.xn--bcher-kva./ok',
    'https://example.com:65535/ok',
    'https://example.com:0/ok',
    'https://example.com:/ok',
    'https://user:99999@example.com/ok',
    // R5-S1: Combining marks after ASCII delimiters in path/query/hash/authority remain valid per WHATWG
    'https://example.com/\u0301foo',
    'https://example.com?\u0301foo',
    'https://example.com#\u0301foo',
    'https://[::1]/\u0301foo',
    'https://[::1]?\u0301foo',
    'https://[::1]#\u0301foo',
    'http://\u034F.com',
    'https://user@\u034Fexample.com',
    'https://user*pass@example.com/a*b?q=*#s*',
    'https://[:1]@example.com/',
    'https://[1:]@example.com/',
    'https://[01.2]@example.com/',
    'https://x@[::1:]@example.com/',
    'https://[::ffff:192.0.2.01]@example.com/',
    'https://[:1]@[::1]/',
    'docs/调研/访谈.md',
    'docs/foo:bar.md',
  ]) {
    const wsGoodUrl = makeBaseWorkspace();
    wsGoodUrl.boards[0].nodes[0].sources = [{ label: '来源', url: goodUrl }];
    const rawGood = JSON.stringify(wsGoodUrl);
    expect(() => validateWorkspace(wsGoodUrl)).not.toThrow();
    expect(CanvasData.parse(rawGood).boards[0].nodes[0].sources[0].url).toBe(goodUrl);
    expect(runSwiftValidate(rawGood).ok).toBe(true);
    if (/^https?:\/\//i.test(goodUrl)) {
      expect(Buffer.byteLength(goodUrl, 'utf8')).toBeLessThanOrEqual(4096);
      expect(() => new URL(goodUrl)).not.toThrow();
    }
  }

  // 4d. R14/R15 3-way host '*' / '%2A' / U+FF0A & bracketed-userinfo IPv6 parity across JS, MCP, and Swift
  for (const badHostStarUrl of [
    'https://a*b.example/',
    'https://a%2Ab.example/',
    'https://a\uFF0Ab.example/',
    'https://*bücher.example/',
    'https://foo*bücher.example/',
    'https://bücher*foo.example/',
    'https://xn--%2Abcher-95a.example/',
    'https://xn--*bcher-4ya.example/',
    'https://مثال*مثال.example/',
    'https://xn--*-ymcbnc2mdbe.example/',
    'https://[:1]@[::1:]/',
    'https://[:1]@[::ffff:192.0.2.01]/',
    'https://[::ffff:0x7f.0.0.1]/',
    'https://[::ffff:0X7F.0.0.1]/',
    'https://[::ffff:127.0.0.0x1]/',
    'https://[1:2:3:4:5:6:0x7f.0.0.1]/',
    'https://[:1]@[::ffff:0x7f.0.0.1]/',
    'https://[%3a%3a1]/',
    'https://[::ffff:192.0.2.%31]/',
  ]) {
    const wsStar = makeBaseWorkspace();
    wsStar.boards[0].nodes[0].sources = [{ label: '来源', url: badHostStarUrl }];
    const rawStar = JSON.stringify(wsStar);
    expect(() => validateWorkspace(wsStar)).toThrow();
    const swiftStar = runSwiftValidate(rawStar);
    expect(swiftStar.ok).toBe(false);
    expect(swiftStar.code).toBe(10);
    expect(CanvasData.parse(rawStar).boards[0].nodes[0].sources[0].url).toBeUndefined();
  }

  // 5. Missing main file while backup JSON exists is rejected by BOTH Swift DiskWorkspace and MCP
  const bakDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-missing-main-'));
  try {
    fs.mkdirSync(path.join(bakDir, '历史备份'), { mode: 0o700 });
    fs.writeFileSync(path.join(bakDir, '历史备份', '每日-2026-11-26.json'), validJson);
    let swiftInitFailed = false;
    try {
      execFileSync(swiftBin, ['initial', bakDir], { encoding: 'utf8' });
    } catch (err) {
      swiftInitFailed = err.status === 12 && String(err.stdout || '').includes('主数据文件缺失');
    }
    expect(swiftInitFailed).toBe(true);
  } finally {
    fs.rmSync(bakDir, { recursive: true, force: true });
  }
}, 30000);

test('Real Swift CanvasLoopback handles UTF-8 cookies, returns 400 on validation error, and returns 401 on disabled local API', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-loopback-'));
  // Find an unused localhost port
  const probeSrv = net.createServer();
  await new Promise((resolve) => probeSrv.listen(0, '127.0.0.1', resolve));
  const port = probeSrv.address().port;
  await new Promise((resolve) => probeSrv.close(resolve));

  const child = spawn(swiftBin, ['loopback', rootDir, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('loopback start timeout')), 5000);
      child.stdout.on('data', (d) => {
        out += d.toString('utf8');
        if (out.includes('READY')) { clearTimeout(timer); resolve(); }
      });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`loopback exited ${code}`)); });
    });

    const token = fs.readFileSync(path.join(rootDir, 'local-api.key')).toString('hex');

    // 1. UTF-8 cookie from another localhost port must NOT cause 400 Bad Request
    const pageRes = await sendRawHttp(
      port,
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: other_app=中文测试; session=abc\r\nConnection: close\r\n\r\n`,
    );
    expect(pageRes.status).toBe(200);

    // 2. PUT /api/state with invalid snapshot returns 400 invalid_snapshot (NOT 500 storage_error)
    const badBody = JSON.stringify({ expectedRevision: 'empty', json: JSON.stringify({ version: 3, activeId: 'b1', boards: [{ id: 'b1', name: 'X', view: null, nodes: [{ id: 'n1', x: 0, y: 0, w: 10, h: 10, tone: 'idea', title: 'too small', body: '' }], edges: [] }] }) });
    const badRes = await sendRawHttp(
      port,
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(badBody)}\r\nConnection: close\r\n\r\n${badBody}`,
    );
    expect(badRes.status).toBe(400);
    expect(JSON.parse(badRes.body).error).toBe('invalid_snapshot');

    // 3. Valid PUT /api/state returns 200 OK
    const goodBody = JSON.stringify({ expectedRevision: 'empty', json: JSON.stringify(makeBaseWorkspace()) });
    const goodRes = await sendRawHttp(
      port,
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(goodBody)}\r\nConnection: close\r\n\r\n${goodBody}`,
    );
    expect(goodRes.status).toBe(200);

    // 4. With local-api.disabled, Bearer PUT /api/state returns 401 unauthorized (NOT 403 invalid_origin)
    const disabledPath = path.join(rootDir, 'local-api.disabled');
    fs.writeFileSync(disabledPath, 'disabled\n');
    const disabledRes = await sendRawHttp(
      port,
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(goodBody)}\r\nConnection: close\r\n\r\n${goodBody}`,
    );
    expect(disabledRes.status).toBe(401);
    expect(JSON.parse(disabledRes.body).error).toBe('unauthorized');

    // 5. Removing local-api.disabled re-enables API, and a dangling local-api.disabled symlink still disables it (401)
    fs.unlinkSync(disabledPath);
    const reenabledRes = await sendRawHttp(
      port,
      `GET /api/agent/health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nConnection: close\r\n\r\n`,
    );
    expect(reenabledRes.status).toBe(200);

    fs.symlinkSync(path.join(rootDir, 'nonexistent-target'), disabledPath);
    const symlinkDisabledRes = await sendRawHttp(
      port,
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(goodBody)}\r\nConnection: close\r\n\r\n${goodBody}`,
    );
    expect(symlinkDisabledRes.status).toBe(401);
    expect(JSON.parse(symlinkDisabledRes.body).error).toBe('unauthorized');

    // 6. Large 13MB PUT -> 413 delivers full JSON response 10/10 times without ECONNRESET/EPIPE
    fs.unlinkSync(disabledPath);
    const largeBody = Buffer.alloc(13 * 1024 * 1024, 0x61);
    const largeHeader = Buffer.from(
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${largeBody.length}\r\nConnection: close\r\n\r\n`,
      'utf8',
    );
    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
        method: 'PUT',
        proxy: '',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: largeBody,
        signal: AbortSignal.timeout(5000),
      });
      expect(res.status).toBe(413);
      expect((await res.json()).error).toBe('too_large');
    }

    // Raw TCP client sending 13MB body and unauthorized 1MB PUT also receive complete 413 / 401 responses
    const rawLargeRes = await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port });
      const chunks = [];
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        reject(err);
      };
      sock.setTimeout(5000, () => fail(new Error('raw 13MB ETIMEDOUT')));
      sock.on('error', fail);
      sock.on('connect', () => {
        sock.write(largeHeader);
        sock.write(largeBody);
      });
      sock.on('data', (c) => chunks.push(c));
      sock.on('end', () => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString('utf8');
        const sep = text.indexOf('\r\n\r\n');
        const status = Number(text.slice(0, sep).match(/^HTTP\/1\.[01]\s+(\d{3})/)?.[1] || 0);
        sock.destroy();
        resolve({ status, body: text.slice(sep + 4) });
      });
    });
    expect(rawLargeRes.status).toBe(413);
    expect(JSON.parse(rawLargeRes.body).error).toBe('too_large');

    const unauthBody = Buffer.alloc(1024 * 1024, 0x62);
    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/state`, {
      method: 'PUT',
      proxy: '',
      headers: {
        Authorization: 'Bearer invalid-token',
        'Content-Type': 'application/json',
      },
      body: unauthBody,
      signal: AbortSignal.timeout(5000),
    });
    expect(unauthRes.status).toBe(401);
    expect((await unauthRes.json()).error).toBe('unauthorized');

    // 6b. Oversized PUT (Content-Length: 10 with 2MB body) returns 400 bad_request 20/20 times without TCP RST / ECONNRESET
    const oversizedBody = Buffer.alloc(2 * 1024 * 1024, 0x63);
    const oversizedHeader = Buffer.from(
      `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: 10\r\nConnection: close\r\n\r\n`,
      'utf8',
    );
    for (let attempt = 0; attempt < 20; attempt++) {
      const oversizedRes = await new Promise((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port });
        const chunks = [];
        let settled = false;
        const fail = (err) => {
          if (settled) return;
          settled = true;
          sock.destroy();
          reject(err);
        };
        sock.setTimeout(5000, () => fail(new Error(`oversized PUT #${attempt} ETIMEDOUT`)));
        sock.on('error', fail);
        sock.on('connect', () => {
          sock.write(oversizedHeader);
          sock.write(oversizedBody);
        });
        sock.on('data', (c) => chunks.push(c));
        sock.on('end', () => {
          if (settled) return;
          settled = true;
          const text = Buffer.concat(chunks).toString('utf8');
          const sep = text.indexOf('\r\n\r\n');
          const status = Number(text.slice(0, sep).match(/^HTTP\/1\.[01]\s+(\d{3})/)?.[1] || 0);
          sock.destroy();
          resolve({ status, body: text.slice(sep + 4) });
        });
      });
      expect(oversizedRes.status).toBe(400);
      expect(JSON.parse(oversizedRes.body).error).toBe('bad_request');
    }

    // 7. Short requests close immediately on EOF without hitting the 1.5s linger timer
    const shortStart = Date.now();
    for (let i = 0; i < 10; i++) {
      const res = await sendRawHttp(
        port,
        `GET /api/agent/health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nConnection: close\r\n\r\n`,
      );
      expect(res.status).toBe(200);
    }
    expect(Date.now() - shortStart).toBeLessThan(1000);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const force = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1000);
        child.once('exit', () => { clearTimeout(force); resolve(); });
        child.kill('SIGTERM');
      });
    }
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('Real Swift CanvasApplication guards symlinked export paths, sanitizes filenames, and handles broken-symlink local-api toggle', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-app-guards-'));
  try {
    const rootDir = path.join(dir, '想法画布');
    const siblingDir = path.join(dir, '想法画布-导出');
    const outsideDir = path.join(dir, 'outside');
    const symlinkToRoot = path.join(dir, 'alias-to-data');
    fs.mkdirSync(rootDir, { mode: 0o700 });
    fs.mkdirSync(siblingDir, { mode: 0o700 });
    fs.mkdirSync(outsideDir, { mode: 0o700 });
    fs.writeFileSync(path.join(rootDir, '画布数据.json'), '{}');
    fs.symlinkSync(rootDir, symlinkToRoot);

    const checkGuard = (dest, root = rootDir) => execFileSync(swiftBin, ['export-guard', root, dest], { encoding: 'utf8' }).trim();
    expect(checkGuard(path.join(symlinkToRoot, 'newsub', 'nonexistent.html'))).toBe('BLOCKED');
    expect(checkGuard(path.join(symlinkToRoot, '画布数据.json'))).toBe('BLOCKED');
    expect(checkGuard(path.join(rootDir, 'nonexistent-sub', 'out.png'))).toBe('BLOCKED');
    expect(checkGuard(path.join(siblingDir, 'out.html'))).toBe('ALLOWED');
    expect(checkGuard(path.join(outsideDir, 'nested', 'out.md'))).toBe('ALLOWED');

    // Nonexistent root under a symlinked parent must canonicalize identically to its destination
    const realParent = path.join(dir, 'real-parent');
    const symParent = path.join(dir, 'sym-parent');
    fs.mkdirSync(realParent, { mode: 0o700 });
    fs.symlinkSync(realParent, symParent);
    const missingRootViaSym = path.join(symParent, 'new-root');
    const missingRootViaReal = path.join(realParent, 'new-root');
    expect(checkGuard(path.join(symParent, 'new-root', 'sub', 'out.html'), missingRootViaSym)).toBe('BLOCKED');
    expect(checkGuard(path.join(realParent, 'new-root', 'sub', 'out.html'), missingRootViaSym)).toBe('BLOCKED');
    expect(checkGuard(path.join(symParent, 'new-root', 'sub', 'out.html'), missingRootViaReal)).toBe('BLOCKED');
    expect(checkGuard(path.join(symParent, 'other-root', 'out.html'), missingRootViaSym)).toBe('ALLOWED');

    // <symlink>/.. must resolve the symlink BEFORE applying '..' (never lexical collapse)
    const otherDir = path.join(dir, 'other');
    const otherSub = path.join(otherDir, 'sub');
    const otherRoot = path.join(otherDir, 'root');
    fs.mkdirSync(otherSub, { recursive: true, mode: 0o700 });
    fs.mkdirSync(otherRoot, { recursive: true, mode: 0o700 });
    const aliasToOtherSub = path.join(outsideDir, 'alias-to-other-sub');
    const relAliasToOtherSub = path.join(outsideDir, 'rel-alias-to-other-sub');
    fs.symlinkSync(otherSub, aliasToOtherSub);
    fs.symlinkSync('../other/sub', relAliasToOtherSub);
    // Keep raw '/..' un-collapsed by avoiding path.join on '..'
    expect(checkGuard(`${aliasToOtherSub}/../root/out.html`, otherRoot)).toBe('BLOCKED');
    expect(checkGuard(`${relAliasToOtherSub}/../root/out.html`, otherRoot)).toBe('BLOCKED');
    expect(checkGuard(`${aliasToOtherSub}/../not-root/out.html`, otherRoot)).toBe('ALLOWED');

    // APFS firmlink bypass guard: /System/Volumes/Data/<realpath> and outside symlink to firmlinked root
    const realRootDir = fs.realpathSync(rootDir);
    const firmlinkedRoot = `/System/Volumes/Data${realRootDir}`;
    expect(fs.existsSync(firmlinkedRoot)).toBe(true);
    expect(checkGuard(path.join(firmlinkedRoot, '画布数据.json'))).toBe('BLOCKED');
    expect(checkGuard(path.join(firmlinkedRoot, 'newsub', 'out.html'))).toBe('BLOCKED');
    const outsideToFirmlink = path.join(outsideDir, 'alias-to-firmlink-root');
    fs.symlinkSync(firmlinkedRoot, outsideToFirmlink);
    expect(checkGuard(path.join(outsideToFirmlink, '画布数据.json'))).toBe('BLOCKED');
    expect(checkGuard(path.join(outsideToFirmlink, 'newsub', 'out.png'))).toBe('BLOCKED');
    expect(checkGuard(`/System/Volumes/Data${fs.realpathSync(siblingDir)}/out.html`)).toBe('ALLOWED');
    const missingUnderReal = path.join(realParent, 'firmlink-missing-root');
    const firmlinkedRealParent = `/System/Volumes/Data${fs.realpathSync(realParent)}`;
    expect(checkGuard(path.join(firmlinkedRealParent, 'firmlink-missing-root', 'out.html'), missingUnderReal)).toBe('BLOCKED');
    expect(checkGuard(path.join(firmlinkedRealParent, 'firmlink-other-root', 'out.html'), missingUnderReal)).toBe('ALLOWED');

    // R5-S3(a): Combining mark after '/' must not merge with '/' and let '..' pop root
    expect(checkGuard(`${rootDir}/\u0301sub/../escaped.html`)).toBe('BLOCKED');
    expect(checkGuard(`${rootDir}/\u0301file.html`)).toBe('BLOCKED');
    expect(checkGuard(`${missingRootViaReal}/\u0301file.html`, missingRootViaReal)).toBe('BLOCKED');
    const combiningSymlinkToRoot = path.join(outsideDir, 'combining-link-to-root');
    fs.symlinkSync(`${rootDir}/\u0301sub/../out.html`, combiningSymlinkToRoot);
    expect(checkGuard(combiningSymlinkToRoot)).toBe('BLOCKED');

    // R5-S3(b): Final-component symlinks inside root pointing outside (atomic write replaces link inside root)
    const outsideTarget = path.join(outsideDir, 'target.html');
    fs.writeFileSync(outsideTarget, 'outside');
    const linkInRootToOutside = path.join(rootDir, 'link_to_outside.html');
    fs.symlinkSync(outsideTarget, linkInRootToOutside);
    expect(checkGuard(linkInRootToOutside)).toBe('BLOCKED');
    expect(checkGuard(path.join(firmlinkedRoot, 'link_to_outside.html'))).toBe('BLOCKED');
    expect(checkGuard(path.join(symlinkToRoot, 'link_to_outside.html'))).toBe('BLOCKED');

    const brokenLinkInRoot = path.join(rootDir, 'broken_out.html');
    fs.symlinkSync(path.join(outsideDir, 'nonexistent.html'), brokenLinkInRoot);
    expect(checkGuard(brokenLinkInRoot)).toBe('BLOCKED');
    expect(checkGuard(path.join(firmlinkedRoot, 'broken_out.html'))).toBe('BLOCKED');

    // Symlink outside root pointing into root, root itself, and sibling directory
    const outsideLinkToRootFile = path.join(outsideDir, 'link_to_root_file.json');
    fs.symlinkSync(path.join(rootDir, '画布数据.json'), outsideLinkToRootFile);
    expect(checkGuard(outsideLinkToRootFile)).toBe('BLOCKED');
    const outsideBrokenLinkIntoRoot = path.join(outsideDir, 'broken_link_into_root.html');
    fs.symlinkSync(path.join(rootDir, 'not-yet.html'), outsideBrokenLinkIntoRoot);
    expect(checkGuard(outsideBrokenLinkIntoRoot)).toBe('BLOCKED');
    expect(checkGuard(rootDir)).toBe('BLOCKED');
    expect(checkGuard(symlinkToRoot)).toBe('BLOCKED');
    const rootSiblingDir = path.join(dir, '想法画布-sibling');
    fs.mkdirSync(rootSiblingDir, { mode: 0o700 });
    expect(checkGuard(path.join(rootSiblingDir, 'out.html'))).toBe('ALLOWED');

    const sanitize = (kind, raw) => execFileSync(
      swiftBin,
      ['sanitize-filename', kind, Buffer.from(raw, 'utf8').toString('base64')],
      { encoding: 'utf8' },
    ).trimEnd();
    expect(sanitize('html', '')).toBe('想法画布.html');
    expect(sanitize('png', '.')).toBe('想法画布.png');
    expect(sanitize('md', '..')).toBe('想法画布.md');
    expect(sanitize('svg', '/')).toBe('想法画布.svg');
    expect(sanitize('json', '   ')).toBe('想法画布.json');
    expect(sanitize('html', '../secret/.')).toBe('想法画布.html');
    expect(sanitize('html', 'foo/\0')).toBe('想法画布.html');
    expect(sanitize('html', 'a\0b.html')).toBe('ab.html');
    expect(sanitize('png', 'dir/sub\\my:chart\n.png')).toBe('mychart.png');
    expect(sanitize('md', '合法画布.md')).toBe('合法画布.md');
    expect(sanitize('html', '\uFEFF')).toBe('想法画布.html');
    expect(sanitize('html', ' \uFEFF ')).toBe('想法画布.html');
    expect(sanitize('html', '\u200B.html')).toBe('想法画布.html');
    expect(sanitize('html', '..html')).toBe('想法画布.html');
    expect(sanitize('html', '...')).toBe('想法画布.html');
    const longAscii = sanitize('html', 'a'.repeat(300) + '.html');
    expect(Buffer.byteLength(longAscii, 'utf8')).toBeLessThanOrEqual(255);
    expect(longAscii.endsWith('.html')).toBe(true);
    const longCjk = sanitize('png', '中'.repeat(120) + '.png');
    expect(Buffer.byteLength(longCjk, 'utf8')).toBeLessThanOrEqual(255);
    expect(longCjk.endsWith('.png')).toBe(true);
    expect(longCjk).toBe('中'.repeat(83) + '.png');
    const longZwj = sanitize('png', '👨‍👩‍👧‍👦'.repeat(20) + '.png');
    expect(Buffer.byteLength(longZwj, 'utf8')).toBeLessThanOrEqual(255);
    expect(longZwj.endsWith('.png')).toBe(true);
    expect(longZwj).toBe('👨‍👩‍👧‍👦'.repeat(10) + '.png');

    // R5-S2: Combining marks after '/' or '\' must still split on Unicode scalars and strip separators
    expect(sanitize('html', 'foo/\u0301bar.html')).toBe('\u0301bar.html');
    expect(sanitize('html', '../\u0301evil.html')).toBe('\u0301evil.html');
    expect(sanitize('html', 'foo\\\u0301bar.html')).toBe('\u0301bar.html');
    const tmpSanitizeParent = fs.mkdtempSync(path.join('/tmp', 'ic-r5-s2-'));
    const tmpSanitizeTarget = path.join(tmpSanitizeParent, 'child');
    fs.mkdirSync(tmpSanitizeTarget, { mode: 0o700 });
    try {
      for (const [raw, expected] of [
        ['foo/\u0301bar.html', '\u0301bar.html'],
        ['../\u0301evil.html', '\u0301evil.html'],
      ]) {
        const writtenName = execFileSync(
          swiftBin,
          ['sanitize-and-write', tmpSanitizeTarget, 'html', Buffer.from(raw, 'utf8').toString('base64')],
          { encoding: 'utf8' },
        ).trimEnd();
        expect(writtenName).toBe(expected);
        expect(writtenName.includes('/') || writtenName.includes('\\')).toBe(false);
        expect(fs.readFileSync(path.join(tmpSanitizeTarget, expected), 'utf8')).toBe('ok');
        expect(fs.existsSync(path.join(tmpSanitizeParent, expected))).toBe(false);
      }
    } finally {
      fs.rmSync(tmpSanitizeParent, { recursive: true, force: true });
    }

    const apiRoot = path.join(dir, 'api-root');
    fs.mkdirSync(apiRoot, { mode: 0o700 });
    fs.symlinkSync(path.join(dir, 'nonexistent-target'), path.join(apiRoot, 'local-api.disabled'));
    const menuOut = execFileSync(swiftBin, ['local-api-menu', apiRoot], { encoding: 'utf8' }).trim();
    expect(menuOut).toBe('true|off|true|on|false|off|on');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Real Swift CanvasLoopback rejects hard-linked, symlinked, or world-readable local-api.key', async () => {
  for (const kind of ['hardlink', 'symlink', 'badmode']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ic-key-${kind}-`));
    const rootDir = path.join(dir, 'root');
    fs.mkdirSync(rootDir, { mode: 0o700 });
    const keyPath = path.join(rootDir, 'local-api.key');
    const probeSrv = net.createServer();
    await new Promise((resolve) => probeSrv.listen(0, '127.0.0.1', resolve));
    const port = probeSrv.address().port;
    await new Promise((resolve) => probeSrv.close(resolve));
    try {
      if (kind === 'hardlink') {
        fs.writeFileSync(keyPath, Buffer.alloc(32, 0x42), { mode: 0o600 });
        fs.linkSync(keyPath, path.join(dir, 'extra-key-link'));
      } else if (kind === 'symlink') {
        const target = path.join(dir, 'real-key');
        fs.writeFileSync(target, Buffer.alloc(32, 0x42), { mode: 0o600 });
        fs.symlinkSync(target, keyPath);
      } else {
        fs.writeFileSync(keyPath, Buffer.alloc(32, 0x42), { mode: 0o644 });
      }
      const res = await new Promise((resolve) => {
        const child = spawn(swiftBin, ['loopback', rootDir, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => { child.kill('SIGTERM'); resolve({ code: -1, stdout, stderr }); }, 3000);
        child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
        child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
        child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
      });
      expect(res.code).not.toBe(0);
      expect(res.stderr).toContain('LOOPBACK_ERROR:');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Real Swift CanvasLoopback secretKey has no st_nlink==2 race across concurrent processes', async () => {
  const workers = 6;
  const rounds = 5;
  for (let round = 0; round < rounds; round++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ic-key-race-${round}-`));
    const rootDir = path.join(dir, 'root');
    try {
      const results = await Promise.all(
        Array.from({ length: workers }, (_, idx) =>
          new Promise((resolve) => {
            const child = spawn(swiftBin, ['secret-key-init', rootDir, String(48100 + round * 10 + idx)], {
              stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stdout = '';
            let stderr = '';
            const timer = setTimeout(() => {
              child.kill('SIGTERM');
              resolve({ code: -1, stdout, stderr: `${stderr}\nETIMEDOUT` });
            }, 8000);
            child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
            child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
            child.on('exit', (code) => {
              clearTimeout(timer);
              resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
            });
          }),
        ),
      );
      for (const res of results) {
        expect(res.stderr).toBe('');
        expect(res.code).toBe(0);
        expect(res.stdout).toBe('OK');
      }
      for (const name of ['browser-session.key', 'local-api.key']) {
        const st = fs.lstatSync(path.join(rootDir, name));
        expect(st.isFile()).toBe(true);
        expect(st.size).toBe(32);
        expect(st.nlink).toBe(1);
        expect(st.mode & 0o777).toBe(0o600);
      }
      const leftoverStaging = fs.readdirSync(rootDir).filter((entry) => entry.startsWith('.'));
      expect(leftoverStaging).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Stateful randomized fuzz suite (200 ops): every mutated workspace stays valid across JS, MCP, and Swift DiskWorkspace', () => {
  let seed = 20261126;
  const rand = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const tones = ['topic', 'idea', 'question', 'action', 'reference'];
  const modes = ['right', 'double', 'down', 'free', 'timeline', 'matrix', 'fishbone'];
  const rawStrings = [
    '普通标题',
    'a'.repeat(79) + '🚀🔥💡',
    '包含孤立代理' + '\uD83D' + '测试',
    '链接 https://example.com/a?x=1',
    '- [ ] 待办任务\n- [✓] 已完成',
    '报价 "v2" <tag> & 中文',
  ];

  const ws = makeBaseWorkspace();
  let seq = 2;

  for (let step = 0; step < 200; step++) {
    const board = ws.boards.find((b) => b.id === ws.activeId);
    const op = Math.floor(rand() * 8);
    if (op === 0 || board.nodes.length === 0) {
      // Add card with unicode-safe slicing
      const id = `c_${seq++}`;
      const node = {
        id,
        x: Math.round((rand() - 0.5) * 2000),
        y: Math.round((rand() - 0.5) * 2000),
        w: 64 + Math.floor(rand() * 260),
        h: 36 + Math.floor(rand() * 140),
        tone: pick(tones),
        title: sliceChars(pick(rawStrings), 80),
        body: sanitizeUnicode(pick(rawStrings)),
      };
      if (rand() < 0.4) node.status = pick(['pending', 'watching', 'reviewed']);
      if (rand() < 0.3) node.priority = pick(['low', 'medium', 'high', 'star']);
      if (rand() < 0.2) node.pinned = true;
      board.nodes.push(node);
      if (board.nodes.length > 1 && rand() < 0.75) {
        const parent = pick(board.nodes.filter((n) => n.id !== id));
        board.edges.push({ id: `e_${seq++}`, from: parent.id, to: id, label: sliceChars(pick(rawStrings), 20), kind: rand() < 0.8 ? 'branch' : 'link' });
      }
    } else if (op === 1 && board.nodes.length > 2) {
      // Fold or unfold a node with children
      const tree = CanvasLayout.tree(board.nodes, board.edges);
      const parents = board.nodes.filter((n) => (tree.children.get(n.id) || []).length > 0);
      if (parents.length) {
        const target = pick(parents).id;
        if (board.settings.folded.includes(target)) {
          board.settings.folded = board.settings.folded.filter((id) => id !== target);
        } else {
          board.settings.folded.push(target);
        }
      }
    } else if (op === 2) {
      // Run any of the 7 layouts excluding folded descendants
      const mode = pick(modes);
      const tree = CanvasLayout.tree(board.nodes, board.edges);
      const hidden = CanvasLayout.foldedDescendants(tree, board.settings.folded);
      const visible = board.nodes.filter((n) => !hidden.has(n.id));
      if (visible.length) {
        const res = CanvasLayout.compute(visible, board.edges, {
          mode, nodeGap: 24, levelGap: 76,
          hierarchy: CanvasLayout.isTreeMode(mode) ? tree : null,
          statuses: board.settings.statuses, rows: 'status', columns: 'tone',
        });
        for (const n of visible) {
          const p = res.positions.get(n.id);
          if (p) { n.x = p.x; n.y = p.y; }
        }
        board.settings.layout.mode = mode;
        board.settings.guides = res.guides;
      }
    } else if (op === 3 && board.nodes.length > 0) {
      // Create a frame with minimum 120x90 box invariant even on 64px cards
      const member = pick(board.nodes);
      board.settings.frames.push({
        id: `f_${seq++}`,
        name: `分区${seq}`,
        color: '#679077',
        members: [member.id],
        box: { x: member.x - 18, y: member.y - 45, w: Math.max(120, member.w + 36), h: Math.max(90, member.h + 64) },
      });
    } else if (op === 4 && ws.boards.length < 4) {
      // Create a new board and switch to it
      const nb = CanvasData.makeBoard(`画布 ${seq++}`);
      nb.nodes.push({ id: `r_${seq++}`, x: 0, y: 0, w: 220, h: 100, tone: 'topic', title: '起点', body: '' });
      ws.boards.push(nb);
      ws.activeId = nb.id;
    } else if (op === 5 && ws.boards.length > 1) {
      ws.activeId = pick(ws.boards).id;
    } else if (op === 6 && board.nodes.length > 3) {
      // Delete a leaf node and clean references
      const leaf = board.nodes[board.nodes.length - 1];
      board.nodes.pop();
      board.edges = board.edges.filter((e) => e.from !== leaf.id && e.to !== leaf.id);
      board.settings.folded = board.settings.folded.filter((id) => id !== leaf.id);
      for (const f of board.settings.frames) f.members = f.members.filter((id) => id !== leaf.id);
      if (board.settings.layout.rootId === leaf.id) board.settings.layout.rootId = null;
    } else if (op === 7 && board.nodes.length >= 2) {
      // Align a subset
      const subset = board.nodes.slice(0, Math.min(4, board.nodes.length));
      const aligned = CanvasLayout.align(subset, pick(['left', 'right', 'top', 'bottom', 'center-x', 'center-y', 'distribute-x', 'distribute-y']));
      for (const n of subset) {
        const p = aligned.get(n.id);
        if (p) { n.x = p.x; n.y = p.y; }
      }
    }

    // Validate JS + MCP every step, and real Swift DiskWorkspace every 25 steps + final step
    const serialized = JSON.stringify(ws);
    const reparsed = CanvasData.parse(serialized);
    expect(() => validateWorkspace(reparsed)).not.toThrow();
    // Every frame box survives reload
    for (const b of reparsed.boards) {
      for (const f of b.settings.frames) {
        if (f.box) {
          expect(f.box.w).toBeGreaterThanOrEqual(120);
          expect(f.box.h).toBeGreaterThanOrEqual(90);
        }
      }
    }
    if (step % 25 === 0 || step === 199) {
      const swiftCheck = runSwiftValidate(JSON.stringify(reparsed));
      expect(swiftCheck.ok).toBe(true);
    }
  }
});

test('3-way parity (JS CanvasData, Swift DiskWorkspace, MCP validateWorkspace) for groups and board organization metadata', () => {
  const makeOrgWorkspace = ({ groups, boardSettings } = {}) => {
    const ws = makeBaseWorkspace();
    if (groups !== undefined) ws.groups = groups;
    if (boardSettings !== undefined) {
      ws.boards[0].settings = { ...ws.boards[0].settings, ...boardSettings };
    }
    return ws;
  };

  // 1. Verbatim persistence & initial reload with groups + groupId/pinned/archived/lastOpenedAt
  const orgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-sw-org-'));
  try {
    const wsFull = makeOrgWorkspace({
      groups: [{ id: 'g1', name: '工作组', color: '#0f766e' }],
      boardSettings: { groupId: 'g1', pinned: true, archived: false, lastOpenedAt: 1732924800000 },
    });
    const fullJson = JSON.stringify(wsFull, null, 2);
    expect(() => validateWorkspace(wsFull)).not.toThrow();
    const parsedFull = CanvasData.parse(fullJson);
    expect(parsedFull.groups).toEqual([{ id: 'g1', name: '工作组', color: '#0f766e' }]);
    expect(parsedFull.boards[0].settings.groupId).toBe('g1');
    expect(parsedFull.boards[0].settings.pinned).toBe(true);
    expect(parsedFull.boards[0].settings.archived).toBe(false);
    expect(parsedFull.boards[0].settings.lastOpenedAt).toBe(1732924800000);

    const json1Path = path.join(orgRoot, 'step1.json');
    const dataRoot = path.join(orgRoot, 'data');
    fs.mkdirSync(dataRoot, { mode: 0o700 });
    fs.writeFileSync(json1Path, fullJson, 'utf8');
    expect(execFileSync(swiftBin, ['validate', dataRoot, json1Path], { encoding: 'utf8' }).trim()).toBe('OK');

    const diskPath = path.join(dataRoot, '画布数据.json');
    const backupDir = path.join(dataRoot, '历史备份');
    expect(fs.readFileSync(diskPath, 'utf8')).toBe(fullJson);
    expect(execFileSync(swiftBin, ['initial', dataRoot], { encoding: 'utf8' }).trim()).toBe('LOADED');
    expect(fs.readdirSync(backupDir)).toEqual([]);

    // 2. View-only change keeps sameContent == true (no daily backup created)
    const wsViewOnly = makeOrgWorkspace({
      groups: [{ id: 'g1', name: '工作组', color: '#0f766e' }],
      boardSettings: { groupId: 'g1', pinned: true, archived: false, lastOpenedAt: 1732924800000 },
    });
    wsViewOnly.boards[0].view = { x: 180, y: -90, scale: 1.5 };
    const viewOnlyJson = JSON.stringify(wsViewOnly, null, 2);
    const json2Path = path.join(orgRoot, 'step2.json');
    fs.writeFileSync(json2Path, viewOnlyJson, 'utf8');
    expect(execFileSync(swiftBin, ['validate', dataRoot, json2Path], { encoding: 'utf8' }).trim()).toBe('OK');
    expect(fs.readdirSync(backupDir)).toEqual([]);

    // 3. Mutating groups distinguishes sameContent == false (writes daily backup of previous snapshot)
    const wsGroupRenamed = makeOrgWorkspace({
      groups: [{ id: 'g1', name: '项目组', color: '#0f766e' }],
      boardSettings: { groupId: 'g1', pinned: true, archived: false, lastOpenedAt: 1732924800000 },
    });
    wsGroupRenamed.boards[0].view = { x: 180, y: -90, scale: 1.5 };
    const renamedJson = JSON.stringify(wsGroupRenamed, null, 2);
    const json3Path = path.join(orgRoot, 'step3.json');
    fs.writeFileSync(json3Path, renamedJson, 'utf8');
    expect(execFileSync(swiftBin, ['validate', dataRoot, json3Path], { encoding: 'utf8' }).trim()).toBe('OK');
    const backups = fs.readdirSync(backupDir);
    expect(backups.some((f) => f.startsWith('每日-'))).toBe(true);
    expect(fs.readFileSync(diskPath, 'utf8')).toBe(renamedJson);
  } finally {
    fs.rmSync(orgRoot, { recursive: true, force: true });
  }

  // 4. Adding a group from groups: [] triggers sameContent == false in Swift DiskWorkspace
  const addRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-sw-org-add-'));
  try {
    const dataRoot = path.join(addRoot, 'data');
    fs.mkdirSync(dataRoot, { mode: 0o700 });
    const p1 = path.join(addRoot, 'empty-groups.json');
    const p2 = path.join(addRoot, 'one-group.json');
    fs.writeFileSync(p1, JSON.stringify(makeOrgWorkspace({ groups: [] })), 'utf8');
    fs.writeFileSync(
      p2,
      JSON.stringify(makeOrgWorkspace({ groups: [{ id: 'g2', name: '新增组', color: '#397aa8' }] })),
      'utf8',
    );
    expect(execFileSync(swiftBin, ['validate', dataRoot, p1], { encoding: 'utf8' }).trim()).toBe('OK');
    expect(fs.readdirSync(path.join(dataRoot, '历史备份'))).toEqual([]);
    expect(execFileSync(swiftBin, ['validate', dataRoot, p2], { encoding: 'utf8' }).trim()).toBe('OK');
    expect(fs.readdirSync(path.join(dataRoot, '历史备份')).some((f) => f.startsWith('每日-'))).toBe(true);
  } finally {
    fs.rmSync(addRoot, { recursive: true, force: true });
  }

  // 5. Board settings org metadata (groupId / pinned / archived / lastOpenedAt) triggers sameContent == false
  const settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-sw-org-settings-'));
  try {
    const dataRoot = path.join(settingsRoot, 'data');
    fs.mkdirSync(dataRoot, { mode: 0o700 });
    const p1 = path.join(settingsRoot, 's1.json');
    const p2 = path.join(settingsRoot, 's2.json');
    fs.writeFileSync(
      p1,
      JSON.stringify(makeOrgWorkspace({ groups: [], boardSettings: { groupId: null, pinned: false, archived: false, lastOpenedAt: 100 } })),
      'utf8',
    );
    fs.writeFileSync(
      p2,
      JSON.stringify(makeOrgWorkspace({ groups: [], boardSettings: { groupId: null, pinned: true, archived: false, lastOpenedAt: 100 } })),
      'utf8',
    );
    expect(execFileSync(swiftBin, ['validate', dataRoot, p1], { encoding: 'utf8' }).trim()).toBe('OK');
    expect(fs.readdirSync(path.join(dataRoot, '历史备份'))).toEqual([]);
    expect(execFileSync(swiftBin, ['validate', dataRoot, p2], { encoding: 'utf8' }).trim()).toBe('OK');
    expect(fs.readdirSync(path.join(dataRoot, '历史备份')).some((f) => f.startsWith('每日-'))).toBe(true);
  } finally {
    fs.rmSync(settingsRoot, { recursive: true, force: true });
  }

  // 6. Legacy omitted groups, groups: null, dangling groupId, and lone-surrogate parity across JS, Swift, and MCP
  const wsLegacy = makeOrgWorkspace();
  delete wsLegacy.groups;
  expect(() => validateWorkspace(wsLegacy)).not.toThrow();
  expect(runSwiftValidate(JSON.stringify(wsLegacy)).ok).toBe(true);
  expect(CanvasData.parse(JSON.stringify(wsLegacy)).groups).toEqual([]);

  const wsNullGroups = makeOrgWorkspace({ groups: null, boardSettings: { groupId: 'missing-group' } });
  expect(() => validateWorkspace(wsNullGroups)).not.toThrow();
  expect(runSwiftValidate(JSON.stringify(wsNullGroups)).ok).toBe(true);
  const parsedNull = CanvasData.parse(JSON.stringify(wsNullGroups));
  expect(parsedNull.groups).toEqual([]);
  expect(parsedNull.boards[0].settings.groupId).toBeNull();

  const wsLoneGroup = makeOrgWorkspace({
    groups: [{ id: 'g1', name: 'bad-' + '\uD83D', color: '#0f766e' }],
  });
  expect(() => validateWorkspace(wsLoneGroup)).toThrow(/代理字符/);
  expect(runSwiftValidate(JSON.stringify(wsLoneGroup)).ok).toBe(false);
});

test('Real Swift DiskWorkspace normalizedList treats omitted, null, and [] groups/themes identically without spurious backups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-sw-normlist-'));
  try {
    const dataRoot = path.join(dir, 'data');
    const backupDir = path.join(dataRoot, '历史备份');
    fs.mkdirSync(dataRoot, { mode: 0o700 });

    const saveVariant = (name, mutate) => {
      const ws = makeBaseWorkspace();
      mutate(ws);
      const p = path.join(dir, `${name}.json`);
      fs.writeFileSync(p, JSON.stringify(ws, null, 2), 'utf8');
      expect(execFileSync(swiftBin, ['validate', dataRoot, p], { encoding: 'utf8' }).trim()).toBe('OK');
    };

    saveVariant('omitted', (ws) => {
      delete ws.themes;
      delete ws.groups;
    });
    expect(fs.readdirSync(backupDir)).toEqual([]);

    saveVariant('nulls', (ws) => {
      ws.themes = null;
      ws.groups = null;
    });
    expect(fs.readdirSync(backupDir)).toEqual([]);

    saveVariant('empties', (ws) => {
      ws.themes = [];
      ws.groups = [];
    });
    expect(fs.readdirSync(backupDir)).toEqual([]);

    saveVariant('back-to-omitted', (ws) => {
      delete ws.themes;
      delete ws.groups;
    });
    expect(fs.readdirSync(backupDir)).toEqual([]);

    saveVariant('add-group', (ws) => {
      ws.themes = [];
      ws.groups = [{ id: 'g1', name: '真实分组', color: '#0f766e' }];
    });
    expect(fs.readdirSync(backupDir).some((f) => f.startsWith('每日-'))).toBe(true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3-way validation parity: Swift DiskWorkspace and MCP validateWorkspace reject malformed groups and board org settings while JS CanvasData cleans them', () => {
  const validBoundaries = [
    (ws) => {
      ws.groups = [
        { id: 'g-ascii', name: 'a'.repeat(40), color: '#ABCDEF' },
        { id: 'g-cjk', name: '中'.repeat(40), color: '#0f766e' },
        { id: 'g-emoji', name: '🚀'.repeat(40), color: '#123456' },
        { id: 'g-padded', name: ` \u0085\u200B\uFEFF${'a'.repeat(40)}\uFEFF\u200B `, color: '#000000' },
        { id: 'g-combining', name: 'a\u0301'.repeat(20), color: '#ffffff' },
      ];
      ws.boards[0].settings = {
        ...ws.boards[0].settings,
        groupId: 'g-ascii',
        pinned: true,
        archived: false,
        lastOpenedAt: 9_999_999_999_999,
      };
    },
    (ws) => {
      ws.groups = null;
      ws.boards[0].settings = {
        ...ws.boards[0].settings,
        groupId: null,
        pinned: null,
        archived: null,
        lastOpenedAt: null,
      };
    },
    (ws) => {
      delete ws.groups;
      delete ws.boards[0].settings.groupId;
      delete ws.boards[0].settings.pinned;
      delete ws.boards[0].settings.archived;
      delete ws.boards[0].settings.lastOpenedAt;
    },
  ];
  for (const mutate of validBoundaries) {
    const wsOk = makeBaseWorkspace();
    mutate(wsOk);
    const rawOk = JSON.stringify(wsOk);
    expect(() => validateWorkspace(wsOk)).not.toThrow();
    expect(() => CanvasData.parse(rawOk)).not.toThrow();
    expect(runSwiftValidate(rawOk).ok).toBe(true);
  }

  const invalidMutations = [
    (ws) => { ws.groups = 'not-an-array'; },
    (ws) => { ws.groups = 123; },
    (ws) => { ws.groups = {}; },
    (ws) => { ws.groups = [null]; },
    (ws) => { ws.groups = ['str']; },
    (ws) => { ws.groups = [{ name: '缺ID', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: '', name: '空ID', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'bad id!', name: '非法ID', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g'.repeat(129), name: '超长ID', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'dup', name: '组1', color: '#0f766e' }, { id: 'dup', name: '组2', color: '#397aa8' }]; },
    (ws) => { ws.groups = [{ id: 'g1', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: 123, color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '   \u0085\u200B\uFEFF ', color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: 'a'.repeat(41), color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '中'.repeat(41), color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '🚀'.repeat(41), color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: 'a\u0301'.repeat(21), color: '#0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '缺颜色' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '空颜色', color: null }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '数字颜色', color: 123 }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '短颜色', color: '#fff' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '缺井号', color: '0f766e' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '空格颜色', color: ' #0f766e ' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '加号颜色', color: '#+12345' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '八位颜色', color: '#0f766e80' }]; },
    (ws) => { ws.groups = [{ id: 'g1', name: '非法十六进制', color: '#gggggg' }]; },
    (ws) => { ws.boards[0].settings.groupId = 123; },
    (ws) => { ws.boards[0].settings.groupId = true; },
    (ws) => { ws.boards[0].settings.groupId = ''; },
    (ws) => { ws.boards[0].settings.groupId = 'bad id!'; },
    (ws) => { ws.boards[0].settings.groupId = 'g'.repeat(129); },
    (ws) => { ws.boards[0].settings.pinned = 1; },
    (ws) => { ws.boards[0].settings.pinned = 'true'; },
    (ws) => { ws.boards[0].settings.pinned = {}; },
    (ws) => { ws.boards[0].settings.archived = 0; },
    (ws) => { ws.boards[0].settings.archived = 'false'; },
    (ws) => { ws.boards[0].settings.archived = []; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = -1; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = 10_000_000_000_000; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = '1732924800000'; },
    (ws) => { ws.boards[0].settings.lastOpenedAt = true; },
  ];

  for (const mutate of invalidMutations) {
    const wsBad = makeBaseWorkspace();
    mutate(wsBad);
    const rawBad = JSON.stringify(wsBad);
    expect(() => validateWorkspace(wsBad)).toThrow();
    const swiftRes = runSwiftValidate(rawBad);
    expect(swiftRes.ok).toBe(false);
    expect(swiftRes.code).toBe(10);
    const cleaned = CanvasData.parse(rawBad);
    expect(() => validateWorkspace(cleaned)).not.toThrow();
    expect(runSwiftValidate(JSON.stringify(cleaned)).ok).toBe(true);
  }
}, 30000);
