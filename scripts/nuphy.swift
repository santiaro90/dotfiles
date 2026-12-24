#!/usr/bin/swift
// Reads and writes the NuPhy Air75 V2 keymap with the VIA protocol, USB only.
// Usage: nuphy.swift dump | load. With DRY_RUN set, load only prints the changes.
import Foundation
import IOKit.hid

let rows = 6, cols = 17
let keymap = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("nuphy.keymap")

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("nuphy: \(message)\n".utf8))
    exit(1)
}
func hex(_ code: Int) -> String { String(format: "%04x", code) }

let command = CommandLine.arguments.dropFirst().joined(separator: " ")
guard ["dump", "load"].contains(command) else { fail("usage: nuphy.swift dump | load") }

let manager = IOHIDManagerCreate(kCFAllocatorDefault, 0)
IOHIDManagerSetDeviceMatching(manager, [
    kIOHIDVendorIDKey: 0x19f5, kIOHIDProductIDKey: 0x3246,
    kIOHIDDeviceUsagePageKey: 0xff60, kIOHIDDeviceUsageKey: 0x61,
] as CFDictionary)
guard let device = (IOHIDManagerCopyDevices(manager) as? Set<IOHIDDevice>)?.first else {
    fail("keyboard not found, plug it in by USB")
}
guard IOHIDDeviceOpen(device, 0) == kIOReturnSuccess else { fail("can't open the keyboard") }

let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: 32)
var replied = false
IOHIDDeviceScheduleWithRunLoop(device, CFRunLoopGetCurrent(), CFRunLoopMode.defaultMode.rawValue)
IOHIDDeviceRegisterInputReportCallback(device, buffer, 32, { _, _, _, _, _, _, _ in replied = true }, nil)

func send(_ bytes: [Int]) -> [Int] {
    let report = bytes.map(UInt8.init) + [UInt8](repeating: 0, count: 32 - bytes.count)
    replied = false
    guard IOHIDDeviceSetReport(device, kIOHIDReportTypeOutput, 0, report, 32) == kIOReturnSuccess else {
        fail("write failed")
    }
    let deadline = Date() + 1
    while !replied && Date() < deadline { CFRunLoopRunInMode(.defaultMode, 0.05, true) }
    guard replied, buffer[0] == report[0] else { fail("no answer from the keyboard") }
    return (0..<32).map { Int(buffer[$0]) }
}
func read(_ layer: Int, _ row: Int, _ col: Int) -> Int {
    let reply = send([0x04, layer, row, col])
    return reply[4] << 8 | reply[5]
}

let layers = send([0x11])[1]

if command == "dump" {
    print("# QMK keycodes in hex, one line per matrix row: layer row: columns")
    print("# Layers: 0 Mac, 1 Mac Fn, 2 Windows, 3 Windows Fn, 4 side lights")
    for layer in 0..<layers {
        for row in 0..<rows {
            print("\(layer) \(row):", (0..<cols).map { hex(read(layer, row, $0)) }.joined(separator: " "))
        }
    }
    exit(0)
}

// Check the whole file before writing any of it
guard let text = try? String(contentsOf: keymap, encoding: .utf8) else { fail("can't read \(keymap.path)") }
var wanted: [[Int]: [Int]] = [:]
for line in text.split(separator: "\n") where !line.hasPrefix("#") {
    let parts = line.split(separator: ":")
    let place = parts[0].split(separator: " ").compactMap { Int($0) }
    let codes = parts.count == 2 ? parts[1].split(separator: " ").compactMap { UInt16($0, radix: 16).map(Int.init) } : []
    guard place.count == 2, (0..<layers).contains(place[0]), (0..<rows).contains(place[1]),
        codes.count == cols, wanted[place] == nil
    else { fail("bad line: \(line)") }
    wanted[place] = codes
}
guard wanted.count == layers * rows else { fail("expected \(layers * rows) rows, found \(wanted.count)") }

let dryRun = !(ProcessInfo.processInfo.environment["DRY_RUN"] ?? "").isEmpty
var changes = 0
for (place, codes) in wanted.sorted(by: { $0.key.lexicographicallyPrecedes($1.key) }) {
    for (col, code) in codes.enumerated() {
        let old = read(place[0], place[1], col)
        if old == code { continue }
        changes += 1
        print("layer \(place[0]) row \(place[1]) col \(col): \(hex(old)) to \(hex(code))")
        if dryRun { continue }
        _ = send([0x05, place[0], place[1], col, code >> 8, code & 0xff])
        guard read(place[0], place[1], col) == code else { fail("the keyboard did not keep the change") }
    }
}
print(dryRun ? "\(changes) keys would change" : "\(changes) keys changed")
