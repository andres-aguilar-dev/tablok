// Builds the app icon from the logo artwork:
//  assets/logo-source.png -> src-tauri/icons/app-icon.png (1024x1024 macOS-style rounded square),
//  the base for `tauri icon`.
// Usage: swift scripts/make-icons.swift
import AppKit

let source = URL(fileURLWithPath: "assets/logo-source.png")
let output = URL(fileURLWithPath: "src-tauri/icons/app-icon.png")

guard let data = try? Data(contentsOf: source), let logo = NSBitmapImageRep(data: data) else {
    fatalError("Could not read \(source.path)")
}

// The artwork sits on a near-black background that isn't perfectly uniform. Rebuild the logo on a
// transparent canvas (dark pixels fade out), and use the average of those dark pixels as the tile color.
let width = logo.pixelsWide, height = logo.pixelsHigh
let cutout = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
var dark = (r: 0.0, g: 0.0, b: 0.0, n: 0.0)
var minX = width, minY = height, maxX = 0, maxY = 0
for y in 0..<height {
    for x in 0..<width {
        let c = logo.colorAt(x: x, y: y)!.usingColorSpace(.deviceRGB)!
        let brightness = max(c.redComponent, c.greenComponent, c.blueComponent)
        // Smooth ramp between "background" and "artwork" keeps anti-aliased edges soft
        let alpha = min(1, max(0, (brightness - 0.16) / 0.24))
        if alpha == 0 {
            dark.r += c.redComponent; dark.g += c.greenComponent; dark.b += c.blueComponent; dark.n += 1
        } else {
            minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
        }
        cutout.setColor(NSColor(deviceRed: c.redComponent, green: c.greenComponent, blue: c.blueComponent, alpha: alpha), atX: x, y: y)
    }
}
let background = NSColor(deviceRed: dark.r / dark.n, green: dark.g / dark.n, blue: dark.b / dark.n, alpha: 1)
let bounds = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
guard let cropped = cutout.cgImage?.cropping(to: bounds) else { fatalError("Could not crop the logo") }

let size = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
rep.size = NSSize(width: size, height: size)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// macOS icon grid: 824x824 rounded square centered on a 1024 canvas
let tile = CGRect(x: 0, y: 0, width: size, height: size).insetBy(dx: 100, dy: 100)
let shape = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
background.setFill()
shape.fill()
NSColor(white: 1, alpha: 0.08).setStroke()
shape.lineWidth = 6
shape.stroke()

// Logo centered, using ~68% of the tile
let maxSide = tile.width * 0.68
let ratio = min(maxSide / bounds.width, maxSide / bounds.height)
let drawn = CGSize(width: bounds.width * ratio, height: bounds.height * ratio)
let target = CGRect(x: tile.midX - drawn.width / 2, y: tile.midY - drawn.height / 2, width: drawn.width, height: drawn.height)
NSGraphicsContext.current!.imageInterpolation = .high
NSImage(cgImage: cropped, size: bounds.size).draw(in: target)

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: output)
print("✓ \(output.path)")
