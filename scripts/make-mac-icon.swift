import Foundation
import CoreGraphics
import ImageIO

// Usage: swift scripts/make-mac-icon.swift <source.png> <output-1024.png>
// Places the artwork on the macOS icon grid: 1024 canvas, 824 rounded tile,
// artwork centered at ~62% of the tile so Dock size matches other apps.

guard CommandLine.arguments.count >= 3 else {
  print("usage: swift scripts/make-mac-icon.swift <source.png> <output.png>")
  exit(1)
}

let input = CommandLine.arguments[1]
let output = CommandLine.arguments[2]

guard
  let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: input) as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else {
  print("cannot read \(input)")
  exit(2)
}

let width = image.width
let height = image.height
let probe = CGContext(
  data: nil,
  width: width,
  height: height,
  bitsPerComponent: 8,
  bytesPerRow: width * 4,
  space: CGColorSpaceCreateDeviceRGB(),
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
)!
probe.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
let pixels = probe.data!.assumingMemoryBound(to: UInt8.self)

var minX = width, minY = height, maxX = 0, maxY = 0
for y in 0..<height {
  for x in 0..<width {
    let alpha = pixels[(y * width + x) * 4 + 3]
    if alpha <= 16 { continue }
    minX = min(minX, x); maxX = max(maxX, x)
    minY = min(minY, y); maxY = max(maxY, y)
  }
}

guard maxX >= minX, maxY >= minY, maxX - minX > 64, maxY - minY > 64 else {
  print("could not detect artwork in \(input)")
  exit(3)
}

let cropRect = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
guard let artwork = image.cropping(to: cropRect) else {
  print("crop failed")
  exit(4)
}

let size = 1024
let tile = 824
let margin = CGFloat((size - tile) / 2)
let radius = CGFloat(tile) * 0.225
let canvas = CGContext(
  data: nil,
  width: size,
  height: size,
  bitsPerComponent: 8,
  bytesPerRow: size * 4,
  space: CGColorSpaceCreateDeviceRGB(),
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
)!
canvas.interpolationQuality = .high

let tileRect = CGRect(x: margin, y: margin, width: CGFloat(tile), height: CGFloat(tile))
let tilePath = CGPath(
  roundedRect: tileRect,
  cornerWidth: radius,
  cornerHeight: radius,
  transform: nil
)
canvas.addPath(tilePath)
canvas.setFillColor(CGColor(red: 0.957, green: 0.969, blue: 0.984, alpha: 1))
canvas.fillPath()

let artSide = CGFloat(tile) * 0.62
let artRect = CGRect(
  x: (CGFloat(size) - artSide) / 2,
  y: (CGFloat(size) - artSide) / 2,
  width: artSide,
  height: artSide
)
canvas.draw(artwork, in: artRect)

let outImage = canvas.makeImage()!
let destination = CGImageDestinationCreateWithURL(
  URL(fileURLWithPath: output) as CFURL,
  "public.png" as CFString,
  1,
  nil
)!
CGImageDestinationAddImage(destination, outImage, nil)
CGImageDestinationFinalize(destination)
print("wrote \(output)")
