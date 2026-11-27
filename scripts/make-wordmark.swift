// Builds the in-app wordmark from the logo artwork (white "Tablo" + yellow "k" on black):
//  assets/logo-wordmark.webp -> src/assets/wordmark-dark.png  (transparent, white text, for the dark theme)
//                            -> src/assets/wordmark-light.png (transparent, dark text and a black outline
//                               around the yellow shapes, for the light theme)
// Usage: swift scripts/make-wordmark.swift
import AppKit

let source = URL(fileURLWithPath: "assets/logo-wordmark.webp")
guard let image = NSImage(contentsOf: source), let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
else { fatalError("Could not read \(source.path)") }

let (w, h) = (cg.width, cg.height)

/// RGBA pixels (premultiplied) of `cg`
func pixels(of cg: CGImage) -> [UInt8] {
    var data = [UInt8](repeating: 0, count: w * h * 4)
    let context = CGContext(
        data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    return data
}
let original = pixels(of: cg)

struct Options {
    /// Color for the neutral (white) pixels; nil keeps them white
    var neutral: (Double, Double, Double)?
    /// Width (source pixels) of the black outline around the yellow shapes; 0 = none
    var outline: Double
}

func render(_ options: Options, to file: String, width: Int) {
    var out = [Double](repeating: 0, count: w * h * 4)  // straight RGBA, 0…1
    var yellow = [Bool](repeating: false, count: w * h)
    for i in 0..<(w * h) {
        let r = Double(original[i * 4]) / 255, g = Double(original[i * 4 + 1]) / 255, b = Double(original[i * 4 + 2]) / 255
        // Drawn over black: brightness is the coverage, color / brightness the original color
        let brightness = max(r, g, b)
        let alpha = min(1, max(0, (brightness - 0.06) / 0.94))
        guard alpha > 0.02 else { continue }
        let saturation = (brightness - min(r, g, b)) / brightness
        var color = (r / brightness, g / brightness, b / brightness)
        if saturation < 0.35 {
            if let neutral = options.neutral { color = neutral }
        } else if alpha > 0.5 {
            yellow[i] = true
        }
        out[i * 4] = color.0; out[i * 4 + 1] = color.1; out[i * 4 + 2] = color.2; out[i * 4 + 3] = alpha
    }

    if options.outline > 0 {
        // Distance (in pixels) to the nearest yellow pixel: two-pass chamfer transform (3-4 weights)
        let far = Double.greatestFiniteMagnitude / 4
        var dist = yellow.map { $0 ? 0 : far }
        let straight = 1.0, diagonal = 1.4142
        for y in 0..<h {
            for x in 0..<w {
                let i = y * w + x
                if x > 0 { dist[i] = min(dist[i], dist[i - 1] + straight) }
                if y > 0 {
                    dist[i] = min(dist[i], dist[i - w] + straight)
                    if x > 0 { dist[i] = min(dist[i], dist[i - w - 1] + diagonal) }
                    if x < w - 1 { dist[i] = min(dist[i], dist[i - w + 1] + diagonal) }
                }
            }
        }
        for y in stride(from: h - 1, through: 0, by: -1) {
            for x in stride(from: w - 1, through: 0, by: -1) {
                let i = y * w + x
                if x < w - 1 { dist[i] = min(dist[i], dist[i + 1] + straight) }
                if y < h - 1 {
                    dist[i] = min(dist[i], dist[i + w] + straight)
                    if x < w - 1 { dist[i] = min(dist[i], dist[i + w + 1] + diagonal) }
                    if x > 0 { dist[i] = min(dist[i], dist[i + w - 1] + diagonal) }
                }
            }
        }
        // Black ring under the artwork: only shows where the artwork is transparent (where it meets the background)
        for i in 0..<(w * h) where !yellow[i] {
            let ring = min(1, max(0, options.outline + 0.5 - dist[i]))
            guard ring > 0 else { continue }
            let a = out[i * 4 + 3]
            let alpha = a + ring * (1 - a)
            for c in 0..<3 { out[i * 4 + c] = (out[i * 4 + c] * a) / alpha }  // over black: color * a + 0 * ring * (1 - a)
            out[i * 4 + 3] = alpha
        }
    }

    // Crop to the artwork and scale down
    var minX = w, minY = h, maxX = 0, maxY = 0
    for y in 0..<h { for x in 0..<w where out[(y * w + x) * 4 + 3] > 0.02 {
        minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
    } }
    var bytes = [UInt8](repeating: 0, count: w * h * 4)
    for i in 0..<(w * h) {
        let a = out[i * 4 + 3]
        for c in 0..<3 { bytes[i * 4 + c] = UInt8(min(255, max(0, (out[i * 4 + c] * a * 255).rounded()))) }
        bytes[i * 4 + 3] = UInt8((a * 255).rounded())
    }
    let full = CGContext(
        data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!.makeImage()!
    // CGImage rows start at the top; the bounds above are in that same orientation
    let cropped = full.cropping(to: CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1))!
    let height = Int((Double(width) * Double(cropped.height) / Double(cropped.width)).rounded())
    let target = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    target.interpolationQuality = .high
    target.draw(cropped, in: CGRect(x: 0, y: 0, width: width, height: height))
    let rep = NSBitmapImageRep(cgImage: target.makeImage()!)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: file))
    print("✓ \(file) \(width)x\(height)")
}

render(Options(neutral: nil, outline: 0), to: "src/assets/wordmark-dark.png", width: 720)
render(Options(neutral: (0x1b / 255, 0x1f / 255, 0x26 / 255), outline: 9), to: "src/assets/wordmark-light.png", width: 720)
