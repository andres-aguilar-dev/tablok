// Genera el ícono de la app con SF Symbols:
//  - src-tauri/icons/app-icon.png -> ícono de la app (1024x1024), base para `tauri icon`
// Uso: swift scripts/make-icons.swift
import AppKit

let iconsDir = URL(fileURLWithPath: "src-tauri/icons", isDirectory: true)
try? FileManager.default.createDirectory(at: iconsDir, withIntermediateDirectories: true)

func symbol(_ name: String, pointSize: CGFloat, weight: NSFont.Weight, colors: [NSColor]) -> NSImage {
    let config = NSImage.SymbolConfiguration(pointSize: pointSize, weight: weight)
        .applying(NSImage.SymbolConfiguration(paletteColors: colors))
    guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else {
        fatalError("No existe el símbolo \(name)")
    }
    return image
}

func render(size: Int, to file: String, draw: (CGRect) -> Void) {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    rep.size = NSSize(width: size, height: size)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    draw(CGRect(x: 0, y: 0, width: size, height: size))
    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using: .png, properties: [:])!.write(to: iconsDir.appendingPathComponent(file))
    print("✓ \(file)")
}

func drawCentered(_ image: NSImage, in rect: CGRect, maxSide: CGFloat) {
    let ratio = min(maxSide / image.size.width, maxSide / image.size.height)
    let size = CGSize(width: image.size.width * ratio, height: image.size.height * ratio)
    image.draw(in: CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width, height: size.height))
}

// Ícono de la app: fondo oscuro azulado con la tabla en azul y blanco
render(size: 1024, to: "app-icon.png") { rect in
    let inset = rect.insetBy(dx: 100, dy: 100)
    let background = NSBezierPath(roundedRect: inset, xRadius: 185, yRadius: 185)
    NSGradient(starting: NSColor(red: 0.13, green: 0.17, blue: 0.26, alpha: 1), ending: NSColor(red: 0.05, green: 0.07, blue: 0.11, alpha: 1))!
        .draw(in: background, angle: -90)
    NSColor(white: 1, alpha: 0.08).setStroke()
    background.lineWidth = 6
    background.stroke()
    drawCentered(symbol("tablecells.fill", pointSize: 420, weight: .regular, colors: [NSColor(red: 0.30, green: 0.56, blue: 1.0, alpha: 1)]), in: inset, maxSide: 500)
}
