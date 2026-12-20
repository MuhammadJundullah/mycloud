// Run from the project root on macOS with swift tests/shortcut-chunks.swift.
import Foundation

let plist = try Data(contentsOf: URL(fileURLWithPath: "shortcuts/Backup MyCloud.plist"))
let workflow = try PropertyListSerialization.propertyList(from: plist, format: nil) as! [String: Any]
let actions = workflow["WFWorkflowActions"] as! [[String: Any]]
let patterns = actions.compactMap { action -> String? in
    let params = action["WFWorkflowActionParameters"] as? [String: Any]
    return params?["WFMatchTextPattern"] as? String
}.filter { $0.contains("2097152") }
precondition(patterns.count == 1)
let regex = try NSRegularExpression(pattern: patterns[0])
let block = 2097152
let bytes = block / 4 * 3
for size in [1, bytes - 3, bytes, bytes + 1, 5_000_000, 12 * bytes, 12 * bytes + 1] {
    let data = Data(repeating: 0xfb, count: size)
    let text = data.base64EncodedString() as NSString
    let matches = regex.matches(in: text as String, range: NSRange(location: 0, length: text.length))
    precondition(matches.count == (text.length + block - 1) / block)
    var restored = Data()
    for (index, match) in matches.enumerated() {
        let start = index * block
        precondition(match.range == NSRange(location: start, length: min(block, text.length - start)))
        restored.append(Data(base64Encoded: text.substring(with: match.range))!)
    }
    precondition(restored == data)
    print(size, "bytes ->", matches.count, "parts OK")
}
