// input.swift: native input and image checks for the herdr-qa app scripts. Built by lib.sh.
//   herdr-qa-input click|double|right|move X Y SW SH     X Y are pixels in a `herdr-app shot` image of size SW x SH
//   herdr-qa-input drag X1 Y1 X2 Y2 SW SH
//   herdr-qa-input scroll X Y DY SW SH                    DY lines, negative scrolls up
//   herdr-qa-input frame                                  prints the Herdr window frame "x y w h"
//   herdr-qa-input bright FILE.png                        prints "mean=<0..255> lit=<0..1>"
//   herdr-qa-input find FILE.png TEXT [NTH|last]          prints "X Y": center of the NTH (default 1, top to bottom) text line containing TEXT, in image pixels
//   herdr-qa-input region FILE.png X Y W H                prints "max=<0..255>" for that pixel box
// Pointer commands need Herdr frontmost and the Accessibility permission for the terminal.
import AppKit
import CoreGraphics
import Vision

let args = Array(CommandLine.arguments.dropFirst())
func die(_ message: String) -> Never { print("FAIL \(message)"); exit(1) }
func num(_ index: Int) -> Double {
    guard index < args.count, let value = Double(args[index]) else { die("bad or missing number at argument \(index + 1)") }
    return value
}

func herdrFrame() -> CGRect {
    guard let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] else { die("cannot list windows") }
    let mine = windows.filter { ($0["kCGWindowOwnerName"] as? String) == "Herdr" && ($0["kCGWindowLayer"] as? Int) == 0 }
    let frames = mine.compactMap { ($0["kCGWindowBounds"] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) } }
    guard let frame = frames.max(by: { $0.width * $0.height < $1.width * $1.height }) else { die("Herdr window not found") }
    return frame
}

if args.first == "bright" {
    guard args.count > 1, let image = NSImage(contentsOfFile: args[1]), let tiff = image.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff) else { die("cannot read image") }
    var total = 0.0, lit = 0, count = 0
    let stepX = max(1, rep.pixelsWide / 200), stepY = max(1, rep.pixelsHigh / 200)
    for y in stride(from: 0, to: rep.pixelsHigh, by: stepY) {
        for x in stride(from: 0, to: rep.pixelsWide, by: stepX) {
            guard let color = rep.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) else { continue }
            let value = (color.redComponent + color.greenComponent + color.blueComponent) / 3 * 255
            total += value
            if value > 40 { lit += 1 }
            count += 1
        }
    }
    guard count > 0 else { die("empty image") }
    print(String(format: "mean=%.1f lit=%.3f", total / Double(count), Double(lit) / Double(count)))
    exit(0)
}

if args.first == "find" {
    guard args.count > 2, let image = NSImage(contentsOfFile: args[1]), let tiff = image.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff), let cg = rep.cgImage else { die("usage: find FILE TEXT [NTH]") }
    let want = args[2].lowercased(), last = args.count > 3 && args[3] == "last", nth = (args.count > 3 && !last) ? max(1, Int(num(3))) : 1
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request]) } catch { die("OCR failed: \(error)") }
    var hits: [(Double, Double)] = [], exact: [(Double, Double)] = []
    for item in request.results ?? [] {
        guard let top = item.topCandidates(1).first, top.string.lowercased().contains(want) else { continue }
        let whole = top.string.lowercased().trimmingCharacters(in: .whitespaces).hasPrefix(want) && top.string.split(separator: " ").first.map { $0.lowercased() == want } == true
        let box = item.boundingBox
        var cx = (box.midX) * Double(rep.pixelsWide)
        if let range = top.string.lowercased().range(of: want), let part = try? top.boundingBox(for: range) {
            cx = part.boundingBox.midX * Double(rep.pixelsWide)
        }
        if whole { exact.append((cx, (1 - box.midY) * Double(rep.pixelsHigh))) }
        hits.append((cx, (1 - box.midY) * Double(rep.pixelsHigh)))
    }
    if !exact.isEmpty { hits = exact }
    hits.sort { $0.1 < $1.1 || ($0.1 == $1.1 && $0.0 < $1.0) }
    if last { guard let end = hits.last else { die("text '\(args[2])' not found in \(args[1])") }; print("\(Int(end.0)) \(Int(end.1))"); exit(0) }
    guard hits.count >= nth else { die("text '\(args[2])' not found (\(hits.count) match(es)) in \(args[1])") }
    print("\(Int(hits[nth - 1].0)) \(Int(hits[nth - 1].1))")
    exit(0)
}

if args.first == "region" {
    guard args.count > 5, let image = NSImage(contentsOfFile: args[1]), let tiff = image.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff) else { die("usage: region FILE X Y W H") }
    let x0 = Int(num(2)), y0 = Int(num(3)), w = Int(num(4)), h = Int(num(5))
    var top = 0.0
    for y in max(0, y0)..<min(rep.pixelsHigh, y0 + h) {
        for x in max(0, x0)..<min(rep.pixelsWide, x0 + w) {
            guard let color = rep.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) else { continue }
            top = max(top, (color.redComponent + color.greenComponent + color.blueComponent) / 3 * 255)
        }
    }
    print(String(format: "max=%.0f", top))
    exit(0)
}

let frame = herdrFrame()
if args.first == "frame" {
    print("\(Int(frame.minX)) \(Int(frame.minY)) \(Int(frame.width)) \(Int(frame.height))")
    exit(0)
}
guard NSWorkspace.shared.frontmostApplication?.localizedName == "Herdr" else { die("Herdr is not frontmost") }
guard CGPreflightPostEventAccess() else { die("no Accessibility permission to post events") }

let source = CGEventSource(stateID: .hidSystemState)
func point(_ x: Double, _ y: Double, _ sw: Double, _ sh: Double) -> CGPoint {
    CGPoint(x: frame.minX + x * frame.width / sw, y: frame.minY + y * frame.height / sh)
}
// A screen point is valid when it lies inside the Herdr window. Negative values are normal: the window can sit on a display left of the main one.
func inside(_ at: CGPoint) -> Bool { at.x >= frame.minX && at.x <= frame.maxX && at.y >= frame.minY && at.y <= frame.maxY }
func framed(_ at: CGPoint) -> String {
    if !inside(at) { die("screen point \(Int(at.x)),\(Int(at.y)) is outside the Herdr window \(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))x\(Int(frame.height)): the window moved since the last app-shot.sh, take a new shot") }
    return "\(Int(at.x)),\(Int(at.y))"
}
func post(_ type: CGEventType, _ at: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 1) {
    let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: button)!
    event.setIntegerValueField(.mouseEventClickState, value: clicks)
    event.post(tap: .cghidEventTap)
    usleep(55_000)
}

switch args.first ?? "" {
case "click", "double", "right", "move":
    let at = point(num(1), num(2), num(3), num(4))
    let shown = framed(at)
    post(.mouseMoved, at)
    if args[0] == "click" { post(.leftMouseDown, at); post(.leftMouseUp, at) }
    if args[0] == "right" { post(.rightMouseDown, at, .right); post(.rightMouseUp, at, .right) }
    if args[0] == "double" {
        post(.leftMouseDown, at); post(.leftMouseUp, at)
        post(.leftMouseDown, at, clicks: 2); post(.leftMouseUp, at, clicks: 2)
    }
    print("OK \(args[0]) screen \(shown) = image \(Int(num(1))),\(Int(num(2))) in window \(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))x\(Int(frame.height))")
case "drag":
    let start = point(num(1), num(2), num(5), num(6)), end = point(num(3), num(4), num(5), num(6))
    let shownStart = framed(start), shownEnd = framed(end)
    post(.mouseMoved, start)
    post(.leftMouseDown, start)
    for step in 1...15 {
        let ratio = Double(step) / 15
        post(.leftMouseDragged, CGPoint(x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio))
    }
    usleep(210_000)
    post(.leftMouseUp, end)
    print("OK drag screen \(shownStart) -> \(shownEnd) = image \(Int(num(1))),\(Int(num(2))) -> \(Int(num(3))),\(Int(num(4))) in window \(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))x\(Int(frame.height))")
case "scroll":
    let at = point(num(1), num(2), num(4), num(5))
    post(.mouseMoved, at)
    let event = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 1, wheel1: Int32(-num(3)), wheel2: 0, wheel3: 0)!
    event.location = at
    event.post(tap: .cghidEventTap)
    print("OK scroll \(Int(num(3))) at \(Int(at.x)),\(Int(at.y))")
default:
    die("usage: click|double|right|move X Y SW SH, drag X1 Y1 X2 Y2 SW SH, scroll X Y DY SW SH, frame, bright FILE")
}
