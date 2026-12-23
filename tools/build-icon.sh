#!/bin/bash
# Generate macos/CanvasIcon.icns from macos/CanvasIconSource.jpg using native macOS squircle masking.
set -euo pipefail

project_dir="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)"
source_img="$project_dir/macos/CanvasIconSource.jpg"
output_icns="$project_dir/macos/CanvasIcon.icns"

if [[ ! -f "$source_img" ]]; then
    printf '找不到图标原图: %s\n' "$source_img" >&2
    exit 1
fi

stage_dir="$(mktemp -d "${TMPDIR:-/tmp}/idea-canvas-icon.XXXXXXXX")"
staged_icns=""
cleanup() {
    if [[ -n "$staged_icns" ]]; then
        rm -f -- "$staged_icns"
    fi
    rm -rf -- "$stage_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

swift_src="$stage_dir/render_iconset.swift"
render_bin="$stage_dir/render_iconset"
iconset_dir="$stage_dir/CanvasIcon.iconset"
mkdir -p "$iconset_dir"

cat > "$swift_src" <<'SWIFT'
import AppKit
import CoreGraphics
import Foundation
import SwiftUI

let args = CommandLine.arguments
guard args.count == 3 else {
    fputs("Usage: render_iconset <source_image> <iconset_dir>\n", stderr)
    exit(1)
}

let sourcePath = args[1]
let iconsetDir = args[2]

guard let srcImage = NSImage(contentsOfFile: sourcePath),
      let srcCG = srcImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed to load source image: \(sourcePath)\n", stderr)
    exit(1)
}

let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!

func makeSquirclePath(in rect: CGRect, cornerRatio: CGFloat = 0.225) -> CGPath {
    let radius = min(rect.width, rect.height) * cornerRatio
    return RoundedRectangle(cornerRadius: radius, style: .continuous)
        .path(in: rect)
        .cgPath
}

func renderMaster1024() -> CGImage {
    let canvasSize: CGFloat = 1024
    let iconSize: CGFloat = 824
    let inset: CGFloat = (canvasSize - iconSize) / 2.0
    let iconRect = CGRect(x: inset, y: inset, width: iconSize, height: iconSize)

    guard let ctx = CGContext(
        data: nil,
        width: Int(canvasSize),
        height: Int(canvasSize),
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        fputs("Failed to create master CGContext\n", stderr)
        exit(1)
    }

    ctx.interpolationQuality = .high
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)

    let squirclePath = makeSquirclePath(in: iconRect)

    // Apple macOS HIG ambient + tight contact shadows
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -14),
        blur: 28,
        color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0.24)
    )
    ctx.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
    ctx.addPath(squirclePath)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -3),
        blur: 8,
        color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0.14)
    )
    ctx.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
    ctx.addPath(squirclePath)
    ctx.fillPath()
    ctx.restoreGState()

    // Clip to continuous squircle and draw full-bleed master artwork
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.clip()

    let bleed: CGFloat = 16
    ctx.draw(srcCG, in: iconRect.insetBy(dx: -bleed, dy: -bleed))

    // Subtle top studio key-light sheen
    let sheenColors = [
        CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.12),
        CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.0),
    ] as CFArray
    if let sheen = CGGradient(colorsSpace: colorSpace, colors: sheenColors, locations: [0.0, 0.34]) {
        ctx.drawLinearGradient(
            sheen,
            start: CGPoint(x: canvasSize / 2, y: iconRect.maxY),
            end: CGPoint(x: canvasSize / 2, y: iconRect.minY),
            options: []
        )
    }

    // Inner specular rim highlight for light ceramic surface
    let innerPath = makeSquirclePath(in: iconRect.insetBy(dx: 1.5, dy: 1.5))
    ctx.saveGState()
    ctx.addPath(innerPath)
    ctx.setLineWidth(3.0)
    ctx.replacePathWithStrokedPath()
    ctx.clip()
    let rimColors = [
        CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.88),
        CGColor(srgbRed: 0.06, green: 0.09, blue: 0.16, alpha: 0.06),
        CGColor(srgbRed: 0.06, green: 0.09, blue: 0.16, alpha: 0.13),
    ] as CFArray
    if let rimGrad = CGGradient(colorsSpace: colorSpace, colors: rimColors, locations: [0.0, 0.45, 1.0]) {
        ctx.drawLinearGradient(
            rimGrad,
            start: CGPoint(x: canvasSize / 2, y: iconRect.maxY),
            end: CGPoint(x: canvasSize / 2, y: iconRect.minY),
            options: []
        )
    }
    ctx.restoreGState()

    // Crisp hairline contour so light icon stays distinct on white Finder windows
    ctx.addPath(makeSquirclePath(in: iconRect.insetBy(dx: 0.75, dy: 0.75)))
    ctx.setStrokeColor(CGColor(srgbRed: 0.06, green: 0.09, blue: 0.16, alpha: 0.09))
    ctx.setLineWidth(1.5)
    ctx.strokePath()
    ctx.restoreGState()

    guard let image = ctx.makeImage() else {
        fputs("Failed to make master CGImage\n", stderr)
        exit(1)
    }
    return image
}

func writePNG(_ image: CGImage, size: Int, to path: String) throws {
    let targetCG: CGImage
    if image.width == size && image.height == size {
        targetCG = image
    } else {
        guard let ctx = CGContext(
            data: nil,
            width: size,
            height: size,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            fputs("Failed to create scaled CGContext for \(size)\n", stderr)
            exit(1)
        }
        ctx.interpolationQuality = .high
        ctx.setAllowsAntialiasing(true)
        ctx.setShouldAntialias(true)
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
        guard let scaled = ctx.makeImage() else {
            fputs("Failed to scale CGImage for \(size)\n", stderr)
            exit(1)
        }
        targetCG = scaled
    }

    let rep = NSBitmapImageRep(cgImage: targetCG)
    guard let pngData = rep.representation(using: .png, properties: [:]) else {
        fputs("Failed to encode PNG for \(path)\n", stderr)
        exit(1)
    }
    try pngData.write(to: URL(fileURLWithPath: path))
}

let master = renderMaster1024()
let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for (filename, px) in specs {
    try writePNG(master, size: px, to: "\(iconsetDir)/\(filename)")
}
SWIFT

/usr/bin/xcrun --sdk macosx swiftc -O "$swift_src" -o "$render_bin"
"$render_bin" "$source_img" "$iconset_dir"

staged_icns="$(mktemp "$project_dir/macos/.CanvasIcon.XXXXXXXX.icns")"
/usr/bin/iconutil -c icns "$iconset_dir" -o "$staged_icns"
chmod 0644 "$staged_icns"
mv -f -- "$staged_icns" "$output_icns"
staged_icns=""

printf '%s\n' "$output_icns"
