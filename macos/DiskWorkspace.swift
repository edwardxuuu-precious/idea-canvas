import CryptoKit
import Darwin
import Foundation

struct CanvasSyncSnapshot: Codable, Sendable {
    let revision: String
    let json: String?

    private enum CodingKeys: String, CodingKey { case revision, json }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(revision, forKey: .revision)
        try fields.encode(json, forKey: .json)
    }

    fileprivate static let empty = CanvasSyncSnapshot(revision: "empty", json: nil)
}

struct CanvasSyncConflict: LocalizedError, Sendable {
    let snapshot: CanvasSyncSnapshot

    var errorDescription: String? { "画布已在其他窗口更新。" }
}

struct CanvasValidationError: LocalizedError, Sendable {
    let message: String

    init(_ message: String) {
        self.message = message
    }

    var errorDescription: String? { message }
}

private struct DiskWorkspaceError: LocalizedError {
    let message: String

    init(_ message: String) {
        self.message = message
    }

    var errorDescription: String? { message }
}

private func diskError(_ operation: String, _ code: Int32 = errno) -> DiskWorkspaceError {
    DiskWorkspaceError("\(operation)（\(String(cString: strerror(code)))）。")
}

private enum CanvasJSON: Decodable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([CanvasJSON])
    case object([String: CanvasJSON])

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let item = try? value.decode(Bool.self) { self = .bool(item) }
        else if let item = try? value.decode(Double.self) { self = .number(item) }
        else if let item = try? value.decode(String.self) { self = .string(item) }
        else if let item = try? value.decode([CanvasJSON].self) { self = .array(item) }
        else { self = .object(try value.decode([String: CanvasJSON].self)) }
    }
}

private struct DiskSnapshot {
    enum Tone: String, Decodable { case topic, idea, question, action, reference }
    enum EdgeKind: String, Decodable { case branch, link }
    enum Priority: String, Decodable { case none, low, medium, high, star }

    private static let sourceLabelTrimCharacters = CharacterSet.whitespacesAndNewlines
        .union(CharacterSet(charactersIn: "\u{feff}\u{200b}"))

    struct CardSource: Decodable, Equatable {
        let label: String
        let url: String?
    }

    struct Card: Decodable, Equatable {
        let id: String
        let x, y, w, h: Double
        let tone: Tone
        let title, body: String
        let richBody: String?
        let note: String?
        let sources: [CardSource]?
        let style, branchStyle: CanvasJSON?
        let status: String?
        let priority: Priority?
        let tags: [String]?
        let pinned: Bool?
        let order: Double?
        let subBoardId: String?
    }

    struct Edge: Decodable, Equatable {
        let id, from, to, label: String
        let kind: EdgeKind
        let style: CanvasJSON?
    }

    struct View: Decodable {
        let x, y, scale: Double
    }

    struct Board: Decodable {
        let id, name: String
        let nodes: [Card]
        let edges: [Edge]
        let view: View?
        let settings: CanvasJSON?

        private enum CodingKeys: String, CodingKey { case id, name, nodes, edges, view, settings }

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            id = try fields.decode(String.self, forKey: .id)
            name = try fields.decode(String.self, forKey: .name)
            nodes = try fields.decode([Card].self, forKey: .nodes)
            edges = try fields.decode([Edge].self, forKey: .edges)
            view = try fields.decode(View?.self, forKey: .view)
            settings = try fields.decodeIfPresent(CanvasJSON.self, forKey: .settings)
        }

        func sameContent(as other: Board) -> Bool {
            id == other.id && name == other.name && nodes == other.nodes && edges == other.edges && settings == other.settings
        }
    }

    struct Workspace: Decodable {
        let version: Int
        let activeId: String
        let boards: [Board]
        let themes: CanvasJSON?
        let groups: CanvasJSON?
    }

    let bytes: Data
    let json: String
    let workspace: Workspace
    let syncSnapshot: CanvasSyncSnapshot

    init(_ bytes: Data) throws {
        guard !bytes.starts(with: [0xEF, 0xBB, 0xBF]),
              let json = String(data: bytes, encoding: .utf8),
              json.unicodeScalars.first != "\u{feff}" else {
            throw CanvasValidationError("画布数据必须是 UTF-8 编码的 JSON。")
        }
        let workspace: Workspace
        do {
            workspace = try JSONDecoder().decode(Workspace.self, from: bytes)
        } catch {
            throw CanvasValidationError("画布 JSON 损坏或缺少必要字段。")
        }
        guard (1...3).contains(workspace.version) else {
            throw CanvasValidationError("无法读取此版本的画布数据。")
        }
        try Self.validateGroups(workspace.groups)
        var boardIDs = Set<String>()
        for board in workspace.boards {
            guard Self.validID(board.id), boardIDs.insert(board.id).inserted else {
                throw CanvasValidationError("画布标识无效或重复。")
            }
            try Self.validateBoardOrgSettings(board.settings)
            if let view = board.view {
                guard Self.validCoordinate(view.x), Self.validCoordinate(view.y), (0.08...3).contains(view.scale) else {
                    throw CanvasValidationError("画布视图的位置或缩放比例无效。")
                }
            }
            var cardIDs = Set<String>()
            for card in board.nodes {
                guard Self.validID(card.id), cardIDs.insert(card.id).inserted else {
                    throw CanvasValidationError("卡片标识无效或重复。")
                }
                guard Self.validCoordinate(card.x), Self.validCoordinate(card.y),
                      (64...1_000_000).contains(card.w), (36...1_000_000).contains(card.h) else {
                    throw CanvasValidationError("卡片位置或尺寸无效。")
                }
                if let subBoardId = card.subBoardId {
                    guard Self.validID(subBoardId) else {
                        throw CanvasValidationError("子画布标识无效。")
                    }
                }
                if let note = card.note {
                    guard note.utf8.count <= 16_000 else {
                        throw CanvasValidationError("卡片备注长度超出限制。")
                    }
                }
                if let sources = card.sources {
                    guard sources.count <= 64 else {
                        throw CanvasValidationError("卡片来源数量超出限制。")
                    }
                    for source in sources {
                        let trimmedLabel = source.label.trimmingCharacters(in: Self.sourceLabelTrimCharacters)
                        guard !trimmedLabel.isEmpty, trimmedLabel.utf8.count <= 600 else {
                            throw CanvasValidationError("卡片来源名称无效。")
                        }
                        if let url = source.url {
                            guard Self.validSourceURL(url) else {
                                throw CanvasValidationError("卡片来源链接无效或超出限制。")
                            }
                        }
                    }
                }
            }
            var edgeIDs = Set<String>()
            var pairs = Set<String>()
            for edge in board.edges {
                guard Self.validID(edge.id), edgeIDs.insert(edge.id).inserted else {
                    throw CanvasValidationError("连线标识无效或重复。")
                }
                guard cardIDs.contains(edge.from), cardIDs.contains(edge.to), edge.from != edge.to else {
                    throw CanvasValidationError("连线必须连接两张不同的卡片。")
                }
                let pair = edge.from < edge.to ? "\(edge.from):\(edge.to)" : "\(edge.to):\(edge.from)"
                guard pairs.insert(pair).inserted else { throw CanvasValidationError("两张卡片间的连线重复。") }
            }
        }
        guard boardIDs.contains(workspace.activeId) else { throw CanvasValidationError("找不到当前画布。") }
        self.bytes = bytes
        self.json = json
        self.workspace = workspace
        let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        syncSnapshot = CanvasSyncSnapshot(revision: "sha256-\(digest)", json: json)
    }

    private static func validID(_ id: String) -> Bool {
        (1...128).contains(id.utf8.count) && id.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95
        }
    }

    private static func validHexColor(_ color: String) -> Bool {
        let bytes = Array(color.utf8)
        return bytes.count == 7 && bytes[0] == 0x23 && bytes.dropFirst().allSatisfy { hexDigitValue($0) != nil }
    }

    private static func validateGroups(_ groups: CanvasJSON?) throws {
        guard let groups, groups != .null else { return }
        guard case .array(let items) = groups else {
            throw CanvasValidationError("画布分组列表格式无效。")
        }
        var groupIDs = Set<String>()
        for item in items {
            guard case .object(let group) = item else {
                throw CanvasValidationError("画布分组项格式无效。")
            }
            guard case .string(let groupID) = group["id"],
                  validID(groupID),
                  groupIDs.insert(groupID).inserted else {
                throw CanvasValidationError("画布分组标识无效或重复。")
            }
            guard case .string(let name) = group["name"] else {
                throw CanvasValidationError("画布分组名称必须是字符串。")
            }
            let trimmedName = name.trimmingCharacters(in: sourceLabelTrimCharacters)
            guard (1...40).contains(trimmedName.unicodeScalars.count) else {
                throw CanvasValidationError("画布分组名称不能为空且不能超过 40 个字符。")
            }
            guard case .string(let color) = group["color"],
                  validHexColor(color) else {
                throw CanvasValidationError("画布分组颜色必须是有效的 #rrggbb 十六进制颜色。")
            }
        }
    }

    private static func validateBoardOrgSettings(_ settings: CanvasJSON?) throws {
        guard case .object(let dict) = settings else { return }
        if let groupId = dict["groupId"], groupId != .null {
            guard case .string(let gid) = groupId, validID(gid) else {
                throw CanvasValidationError("画布分组标识无效。")
            }
        }
        if let pinned = dict["pinned"], pinned != .null {
            guard case .bool = pinned else {
                throw CanvasValidationError("画布置顶状态必须是布尔值。")
            }
        }
        if let archived = dict["archived"], archived != .null {
            guard case .bool = archived else {
                throw CanvasValidationError("画布归档状态必须是布尔值。")
            }
        }
        if let lastOpenedAt = dict["lastOpenedAt"], lastOpenedAt != .null {
            guard case .number(let ts) = lastOpenedAt,
                  ts.isFinite,
                  (0...9_999_999_999_999).contains(ts) else {
                throw CanvasValidationError("画布最近打开时间无效。")
            }
        }
    }

    private static func validCoordinate(_ value: Double) -> Bool {
        (-1_000_000_000...1_000_000_000).contains(value)
    }

    private enum ICUHostIDNA {
        private typealias OpenUTS46Fn = @convention(c) (UInt32, UnsafeMutablePointer<Int32>) -> OpaquePointer?
        private typealias NameToASCIIUTF8Fn = @convention(c) (
            OpaquePointer,
            UnsafePointer<CChar>, Int32,
            UnsafeMutablePointer<CChar>, Int32,
            UnsafeMutableRawPointer,
            UnsafeMutablePointer<Int32>
        ) -> Int32

        private struct Handle {
            let idna: OpaquePointer
            let nameToASCII: NameToASCIIUTF8Fn
        }

        private static let checkBidi: UInt32 = 4
        private static let checkContextJ: UInt32 = 8
        private static let nonTransitionalToASCII: UInt32 = 0x10
        private static let nonStrictIgnoredErrors: UInt32 = 0x3F
        private static let bufferOverflowError: Int32 = 15

        private static let shared: Handle? = {
            guard let lib = dlopen("/usr/lib/libicucore.A.dylib", RTLD_LAZY),
                  let openSym = dlsym(lib, "uidna_openUTS46"),
                  let asciiSym = dlsym(lib, "uidna_nameToASCII_UTF8") else {
                return nil
            }
            let openFn = unsafeBitCast(openSym, to: OpenUTS46Fn.self)
            let asciiFn = unsafeBitCast(asciiSym, to: NameToASCIIUTF8Fn.self)
            var status: Int32 = 0
            guard let idna = openFn(checkBidi | checkContextJ | nonTransitionalToASCII, &status),
                  status <= 0 else {
                return nil
            }
            return Handle(idna: idna, nameToASCII: asciiFn)
        }()

        static func toASCII(_ domain: String) -> String? {
            let bytes = Array(domain.utf8)
            guard !bytes.isEmpty, let handle = shared else { return nil }
            var capacity = max(256, bytes.count * 4 + 16)
            for _ in 0..<2 {
                var out = [CChar](repeating: 0, count: capacity)
                var infoBytes = [UInt8](repeating: 0, count: 16)
                infoBytes.withUnsafeMutableBytes { raw in
                    raw.storeBytes(of: Int16(16), toByteOffset: 0, as: Int16.self)
                }
                var err: Int32 = 0
                let len = bytes.withUnsafeBufferPointer { buf -> Int32 in
                    guard let srcBase = buf.baseAddress else { return -1 }
                    return srcBase.withMemoryRebound(to: CChar.self, capacity: bytes.count) { ptr in
                        infoBytes.withUnsafeMutableBytes { infoRaw in
                            guard let infoBase = infoRaw.baseAddress else { return -1 }
                            return handle.nameToASCII(
                                handle.idna,
                                ptr,
                                Int32(bytes.count),
                                &out,
                                Int32(capacity),
                                infoBase,
                                &err
                            )
                        }
                    }
                }
                if err == bufferOverflowError, len > 0, len <= 32_768 {
                    capacity = Int(len) + 1
                    continue
                }
                guard err <= 0, len >= 0 else { return nil }
                let errors = infoBytes.withUnsafeBytes { raw in
                    raw.load(fromByteOffset: 4, as: UInt32.self)
                }
                guard (errors & ~nonStrictIgnoredErrors) == 0 else { return nil }
                return String(decoding: out.prefix(Int(len)).map { UInt8(bitPattern: $0) }, as: UTF8.self)
            }
            return nil
        }
    }

    private static func validSourceURL(_ url: String) -> Bool {
        guard url.utf8.count <= 4096,
              !url.unicodeScalars.contains(where: { $0.value <= 0x1F || $0.value == 0x7F }) else {
            return false
        }
        let trimmed = url.trimmingCharacters(in: sourceLabelTrimCharacters)
        guard !trimmed.isEmpty else { return false }
        let bytes = Array(trimmed.utf8)[...]
        if let scheme = asciiScheme(of: bytes) {
            let lowerScheme = String(decoding: scheme, as: UTF8.self).lowercased()
            let afterScheme = bytes.dropFirst(scheme.count)
            guard (lowerScheme == "http" || lowerScheme == "https"),
                  afterScheme.starts(with: [0x3A, 0x2F, 0x2F]) else {
                return false
            }
            let rest = afterScheme.dropFirst(3)
            guard let firstAfterSlashes = rest.first,
                  firstAfterSlashes != 0x2F, firstAfterSlashes != 0x3F, firstAfterSlashes != 0x23,
                  !trimmed.unicodeScalars.contains(where: { sourceLabelTrimCharacters.contains($0) || $0 == "\\" }) else {
                return false
            }
            return validWHATWGAuthority(in: rest)
        }
        return true
    }

    private static func hexDigitValue(_ byte: UInt8) -> UInt8? {
        switch byte {
        case 48...57: return byte - 48
        case 65...70: return byte - 55
        case 97...102: return byte - 87
        default: return nil
        }
    }

    private static func isForbiddenDomainByte(_ byte: UInt8) -> Bool {
        if byte <= 0x20 || byte == 0x7F { return true }
        switch byte {
        case 0x23, 0x25, 0x2A, 0x2F, 0x3A, 0x3C, 0x3E, 0x3F, 0x40, 0x5B, 0x5C, 0x5D, 0x5E, 0x7C:
            return true
        default:
            return false
        }
    }

    private static func percentDecodeHost(_ host: ArraySlice<UInt8>) -> String? {
        let bytes = Array(host)
        var out: [UInt8] = []
        out.reserveCapacity(bytes.count)
        var index = 0
        while index < bytes.count {
            if bytes[index] == 0x25, index + 2 < bytes.count,
               let hi = hexDigitValue(bytes[index + 1]),
               let lo = hexDigitValue(bytes[index + 2]) {
                out.append((hi << 4) | lo)
                index += 3
            } else {
                out.append(bytes[index])
                index += 1
            }
        }
        return String(bytes: out, encoding: .utf8)
    }

    private static func hasASCIIPunycodePrefix(_ label: ArraySlice<UInt8>) -> Bool {
        guard label.count >= 4 else { return false }
        let i0 = label.startIndex
        let i1 = label.index(after: i0)
        let i2 = label.index(after: i1)
        let i3 = label.index(after: i2)
        return (label[i0] == 0x78 || label[i0] == 0x58)
            && (label[i1] == 0x6E || label[i1] == 0x4E)
            && label[i2] == 0x2D
            && label[i3] == 0x2D
    }

    private static func validWHATWGAuthority(in afterSchemeSlashes: ArraySlice<UInt8>) -> Bool {
        let authorityEnd = afterSchemeSlashes.firstIndex(where: { $0 == 0x2F || $0 == 0x3F || $0 == 0x23 })
            ?? afterSchemeSlashes.endIndex
        let authority = afterSchemeSlashes[..<authorityEnd]
        let hostPort = authority.lastIndex(of: 0x40)
            .map { authority[authority.index(after: $0)...] } ?? authority
        guard !hostPort.isEmpty else { return false }
        if hostPort.first == 0x5B {
            guard let closeBracket = hostPort.firstIndex(of: 0x5D) else { return false }
            let afterBracket = hostPort[hostPort.index(after: closeBracket)...]
            if !afterBracket.isEmpty {
                guard afterBracket.first == 0x3A, validPort(afterBracket.dropFirst()) else {
                    return false
                }
            }
            let ipv6 = hostPort[hostPort.index(after: hostPort.startIndex)..<closeBracket]
            return validWHATWGIPv6(ipv6)
        }
        let host: ArraySlice<UInt8>
        if let colon = hostPort.firstIndex(of: 0x3A) {
            guard colon > hostPort.startIndex,
                  validPort(hostPort[hostPort.index(after: colon)...]) else {
                return false
            }
            host = hostPort[..<colon]
        } else {
            host = hostPort
        }
        guard !host.isEmpty,
              let decodedHost = percentDecodeHost(host),
              !decodedHost.isEmpty else {
            return false
        }
        let decodedBytes = Array(decodedHost.utf8)[...]
        guard !decodedBytes.contains(where: isForbiddenDomainByte) else {
            return false
        }
        let asciiDomain: String
        let isPureASCII = decodedBytes.allSatisfy { $0 < 0x80 }
        let hasPunycode = decodedBytes.split(separator: 0x2E, omittingEmptySubsequences: false)
            .contains(where: hasASCIIPunycodePrefix)
        if isPureASCII && !hasPunycode {
            asciiDomain = decodedHost.lowercased()
        } else {
            guard let converted = ICUHostIDNA.toASCII(decodedHost) else { return false }
            asciiDomain = converted
        }
        return validWHATWGDomainOrIPv4(asciiDomain)
    }

    private static func validWHATWGIPv6(_ input: ArraySlice<UInt8>) -> Bool {
        let bytes = Array(input)
        var pieceIndex = 0
        var compress: Int?
        var index = 0

        if index < bytes.count && bytes[index] == 0x3A {
            guard index + 1 < bytes.count && bytes[index + 1] == 0x3A else { return false }
            index += 2
            pieceIndex += 1
            compress = pieceIndex
        }

        while index < bytes.count {
            if pieceIndex == 8 { return false }
            if bytes[index] == 0x3A {
                if compress != nil { return false }
                index += 1
                pieceIndex += 1
                compress = pieceIndex
                continue
            }
            var length = 0
            while length < 4 && index < bytes.count && hexDigitValue(bytes[index]) != nil {
                index += 1
                length += 1
            }
            if index < bytes.count && bytes[index] == 0x2E {
                if length == 0 { return false }
                index -= length
                if pieceIndex > 6 { return false }
                var numbersSeen = 0
                while index < bytes.count {
                    var ipv4Piece: Int?
                    if numbersSeen > 0 {
                        if bytes[index] == 0x2E && numbersSeen < 4 {
                            index += 1
                        } else {
                            return false
                        }
                    }
                    guard index < bytes.count && (48...57).contains(bytes[index]) else { return false }
                    while index < bytes.count && (48...57).contains(bytes[index]) {
                        let digit = Int(bytes[index] - 48)
                        let nextValue: Int
                        if let current = ipv4Piece {
                            if current == 0 { return false }
                            nextValue = current * 10 + digit
                        } else {
                            nextValue = digit
                        }
                        if nextValue > 255 { return false }
                        ipv4Piece = nextValue
                        index += 1
                    }
                    numbersSeen += 1
                    if numbersSeen == 2 || numbersSeen == 4 {
                        pieceIndex += 1
                    }
                }
                if numbersSeen != 4 { return false }
                break
            } else if index < bytes.count && bytes[index] == 0x3A {
                index += 1
                if index == bytes.count { return false }
            } else if index < bytes.count {
                return false
            }
            pieceIndex += 1
        }

        return compress != nil || pieceIndex == 8
    }

    private static func parseWHATWGIPv4Number(_ part: ArraySlice<UInt8>) -> UInt64? {
        if part.isEmpty { return nil }
        let bytes = Array(part)
        var radix: UInt64 = 10
        var start = 0
        if bytes.count >= 2 && bytes[0] == 0x30 && (bytes[1] == 0x78 || bytes[1] == 0x58) {
            radix = 16
            start = 2
        } else if bytes.count >= 2 && bytes[0] == 0x30 {
            radix = 8
            start = 1
        }
        if start == bytes.count { return 0 }
        let overflowSentinel: UInt64 = 0x1_0000_0000
        var value: UInt64 = 0
        for byte in bytes[start...] {
            let digit: UInt64
            switch radix {
            case 8:
                guard (48...55).contains(byte) else { return nil }
                digit = UInt64(byte - 48)
            case 10:
                guard (48...57).contains(byte) else { return nil }
                digit = UInt64(byte - 48)
            default:
                guard let hex = hexDigitValue(byte) else { return nil }
                digit = UInt64(hex)
            }
            if value < overflowSentinel {
                value = value * radix + digit
                if value > overflowSentinel { value = overflowSentinel }
            }
        }
        return value
    }

    private static func validWHATWGDomainOrIPv4(_ asciiDomain: String) -> Bool {
        let bytes = Array(asciiDomain.utf8)[...]
        guard !bytes.isEmpty,
              !bytes.contains(where: isForbiddenDomainByte) else {
            return false
        }
        var parts = bytes.split(separator: 0x2E, omittingEmptySubsequences: false)
        if let lastPart = parts.last, lastPart.isEmpty {
            if parts.count == 1 { return true }
            parts.removeLast()
        }
        guard let last = parts.last else { return true }
        let allDigits = !last.isEmpty && last.allSatisfy { (48...57).contains($0) }
        guard allDigits || parseWHATWGIPv4Number(last) != nil else { return true }

        guard parts.count <= 4 else { return false }
        var numbers: [UInt64] = []
        numbers.reserveCapacity(parts.count)
        for part in parts {
            guard let num = parseWHATWGIPv4Number(part) else { return false }
            numbers.append(num)
        }
        for num in numbers.dropLast() {
            if num > 255 { return false }
        }
        let lastLimit: UInt64 = 1 << (8 * (5 - numbers.count))
        guard let lastNumber = numbers.last else { return false }
        return lastNumber < lastLimit
    }

    private static func validPort(_ port: ArraySlice<UInt8>) -> Bool {
        if port.isEmpty { return true }
        var value = 0
        for byte in port {
            guard (48...57).contains(byte) else { return false }
            value = value * 10 + Int(byte - 48)
            if value > 65_535 { return false }
        }
        return true
    }

    private static func asciiScheme(of bytes: ArraySlice<UInt8>) -> ArraySlice<UInt8>? {
        guard let colon = bytes.firstIndex(of: 0x3A) else { return nil }
        let prefix = bytes[..<colon]
        guard let first = prefix.first,
              (65...90).contains(first) || (97...122).contains(first) else {
            return nil
        }
        let valid = prefix.dropFirst().allSatisfy { byte in
            (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte)
                || byte == 43 || byte == 45 || byte == 46
        }
        return valid ? prefix : nil
    }

    private static func normalizedList(_ value: CanvasJSON?) -> CanvasJSON {
        switch value {
        case .none, .some(.null):
            return .array([])
        case .some(let json):
            return json
        }
    }

    func sameContent(as other: DiskSnapshot) -> Bool {
        let boards = workspace.boards
        let previous = other.workspace.boards
        return Self.normalizedList(workspace.themes) == Self.normalizedList(other.workspace.themes) &&
            Self.normalizedList(workspace.groups) == Self.normalizedList(other.workspace.groups) &&
            boards.count == previous.count &&
            zip(boards, previous).allSatisfy { $0.sameContent(as: $1) }
    }

    func deletesContent(from earlier: DiskSnapshot) -> Bool {
        let current = Dictionary(uniqueKeysWithValues: workspace.boards.map { ($0.id, $0) })
        return earlier.workspace.boards.contains { oldBoard in
            guard let newBoard = current[oldBoard.id] else { return true }
            let cardIDs = Set(newBoard.nodes.map(\.id))
            let edgeIDs = Set(newBoard.edges.map(\.id))
            return oldBoard.nodes.contains { !cardIDs.contains($0.id) } || oldBoard.edges.contains { !edgeIDs.contains($0.id) }
        }
    }
}

final class DiskWorkspace: @unchecked Sendable {
    let root: URL
    let file: URL
    let backups: URL

    private enum Baseline {
        case unread
        case loaded(DiskSnapshot?)
    }

    private let directory: Int32
    private let backupDirectory: Int32
    private let stateLock = NSLock()
    private var baseline = Baseline.unread
    private var lastDailyBackup: String?

    init(root: URL) throws {
        let root = root.standardizedFileURL
        let backups = root.appendingPathComponent("历史备份", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
        } catch {
            throw DiskWorkspaceError("无法创建画布数据文件夹（\(error.localizedDescription)）。")
        }
        let directory = open(root.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else { throw diskError("无法打开画布数据文件夹") }
        let backupDirectory: Int32
        do {
            guard flock(directory, LOCK_EX | LOCK_NB) == 0 else {
                if errno == EWOULDBLOCK { throw DiskWorkspaceError("画布数据已由另一窗口打开。请关闭该窗口后重试。") }
                throw diskError("无法锁定画布数据文件夹")
            }
            try Self.secureDirectory(directory)
            if mkdirat(directory, backups.lastPathComponent, 0o700) != 0 && errno != EEXIST {
                throw diskError("无法创建历史备份文件夹")
            }
            backupDirectory = openat(directory, backups.lastPathComponent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard backupDirectory >= 0 else { throw diskError("无法打开历史备份文件夹") }
            do {
                try Self.secureDirectory(backupDirectory)
                try Self.sync(directory)
            } catch {
                close(backupDirectory)
                throw error
            }
        } catch {
            close(directory)
            throw error
        }
        self.root = root
        file = root.appendingPathComponent("画布数据.json")
        self.backups = backups
        self.directory = directory
        self.backupDirectory = backupDirectory
    }

    deinit {
        close(backupDirectory)
        close(directory)
    }

    func initialJSON() throws -> String? {
        stateLock.lock()
        defer { stateLock.unlock() }
        if case let .loaded(snapshot) = baseline { return snapshot?.json }
        let snapshot: DiskSnapshot?
        if let bytes = try Self.read(file.lastPathComponent, from: directory) {
            do {
                snapshot = try DiskSnapshot(bytes)
            } catch {
                throw DiskWorkspaceError("现有画布数据无法加载。\(error.localizedDescription)")
            }
        } else {
            let files = try FileManager.default.contentsOfDirectory(atPath: backups.path)
            guard !files.contains(where: { $0.hasSuffix(".json") }) else {
                throw DiskWorkspaceError("主数据文件缺失。可通过「文件」打开历史备份。")
            }
            snapshot = nil
        }
        baseline = .loaded(snapshot)
        return snapshot?.json
    }

    func save(_ json: String) throws {
        _ = try write(json, expectedRevision: nil)
    }

    func snapshot(since revision: String? = nil) throws -> CanvasSyncSnapshot? {
        stateLock.lock()
        defer { stateLock.unlock() }
        let previous = try checkedBaseline()
        let current = previous?.syncSnapshot ?? .empty
        return current.revision == revision ? nil : current
    }

    func saveSynced(_ json: String, expectedRevision: String) throws -> CanvasSyncSnapshot {
        try write(json, expectedRevision: expectedRevision)
    }

    private func checkedBaseline() throws -> DiskSnapshot? {
        guard case let .loaded(previous) = baseline else { throw DiskWorkspaceError("请先读取现有画布数据。") }
        try requireUnchanged(previous)
        return previous
    }

    private func write(_ json: String, expectedRevision: String?) throws -> CanvasSyncSnapshot {
        stateLock.lock()
        defer { stateLock.unlock() }
        let previous = try checkedBaseline()
        let current = previous?.syncSnapshot ?? .empty
        let bytes = Data(json.utf8)
        if bytes == previous?.bytes {
            try Self.sync(directory)
            return current
        }
        if let expectedRevision, current.revision != expectedRevision {
            throw CanvasSyncConflict(snapshot: current)
        }
        let next = try DiskSnapshot(bytes)
        if let version = previous?.workspace.version, next.workspace.version < version {
            throw CanvasValidationError("请刷新浏览器页面，再同步这份画布。")
        }
        if let previous, !next.sameContent(as: previous) {
            try preserveHistory(previous, beforeDeletion: next.deletesContent(from: previous))
        }
        let name = file.lastPathComponent
        try Self.withStagedFile(next.bytes, in: directory) { temp in
            try requireUnchanged(previous)
            if previous == nil {
                guard renameatx_np(directory, temp, directory, name, UInt32(RENAME_EXCL)) == 0 else {
                    throw diskError("无法创建画布数据文件")
                }
            } else if renameat(directory, temp, directory, name) != 0 {
                throw diskError("无法更新画布数据文件")
            }
            baseline = .loaded(next)
            try Self.sync(directory)
        }
        return next.syncSnapshot
    }

    private func requireUnchanged(_ previous: DiskSnapshot?) throws {
        let current = try Self.read(file.lastPathComponent, from: directory)
        guard current == previous?.bytes else {
            throw DiskWorkspaceError("磁盘上的画布数据已在应用外修改。请保留两份内容并重新打开画布。")
        }
    }

    private func preserveHistory(_ previous: DiskSnapshot, beforeDeletion: Bool) throws {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .autoupdatingCurrent
        formatter.dateFormat = "yyyy-MM-dd"
        let day = formatter.string(from: Date())
        if lastDailyBackup != day {
            let name = "每日-\(day).json"
            if let existing = try Self.read(name, from: backupDirectory) {
                do { _ = try DiskSnapshot(existing) }
                catch { throw DiskWorkspaceError("今日的历史备份无法验证。\(error.localizedDescription)") }
                try Self.sync(backupDirectory)
            } else {
                try addBackup(previous.bytes, name: name)
            }
            lastDailyBackup = day
        }
        if beforeDeletion {
            try addBackup(previous.bytes, name: "删除前-\(day)-\(UUID().uuidString).json")
        }
    }

    private func addBackup(_ bytes: Data, name: String) throws {
        try Self.withStagedFile(bytes, in: backupDirectory) { temp in
            guard renameatx_np(backupDirectory, temp, backupDirectory, name, UInt32(RENAME_EXCL)) == 0 else {
                throw diskError("无法保留历史备份")
            }
            try Self.sync(backupDirectory)
        }
    }

    private static func secureDirectory(_ descriptor: Int32) throws {
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0 else { throw diskError("无法检查文件夹权限") }
        guard metadata.st_uid == geteuid() else { throw DiskWorkspaceError("画布文件夹必须归当前用户所有。") }
        guard fchmod(descriptor, 0o700) == 0 else { throw diskError("无法限制画布文件夹权限") }
    }

    private static func read(_ name: String, from directory: Int32) throws -> Data? {
        let descriptor = openat(directory, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        if descriptor < 0 {
            if errno == ENOENT { return nil }
            throw diskError("无法安全读取\(name)")
        }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0 else { throw diskError("无法检查\(name)") }
        guard (metadata.st_mode & S_IFMT) == S_IFREG, metadata.st_uid == geteuid(), metadata.st_nlink == 1 else {
            throw DiskWorkspaceError("\(name)必须是当前用户拥有的普通文件，且不能是链接。")
        }
        do { return try handle.readToEnd() ?? Data() }
        catch { throw DiskWorkspaceError("读取\(name)失败（\(error.localizedDescription)）。") }
    }

    private static func withStagedFile(_ bytes: Data, in directory: Int32, publish: (String) throws -> Void) throws {
        let temp = ".写入-\(UUID().uuidString).tmp"
        let descriptor = openat(directory, temp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw diskError("无法创建临时数据文件") }
        defer {
            close(descriptor)
            unlinkat(directory, temp, 0)
        }
        try bytes.withUnsafeBytes { buffer in
            guard var address = buffer.baseAddress else { return }
            var left = buffer.count
            while left > 0 {
                let count = Darwin.write(descriptor, address, left)
                if count < 0 && errno == EINTR { continue }
                guard count > 0 else { throw diskError("无法写入画布数据", count == 0 ? EIO : errno) }
                address = address.advanced(by: count)
                left -= count
            }
        }
        try sync(descriptor)
        try publish(temp)
    }

    private static func sync(_ descriptor: Int32) throws {
        while fsync(descriptor) != 0 {
            if errno != EINTR { throw diskError("无法同步画布数据到磁盘") }
        }
    }
}
