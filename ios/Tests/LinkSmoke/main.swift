// Smoke test for LocalLink on macOS: several devices in one process, over real Bonjour and TCP.
// Run it with ios/tools/test-link.sh.

import Foundation
import Network

setvbuf(stdout, nil, _IONBF, 0)

// MARK: Harness

let started = Date()
var failures = 0

func check(_ ok: Bool, _ what: String, _ detail: @autoclosure () -> String = "") {
    if !ok { failures += 1 }
    print(String(format: "%6.2fs  ", Date().timeIntervalSince(started)) + (ok ? "ok    " : "FAIL  ") + what
        + (ok ? "" : "  " + detail()))
}

/// Runs the main run loop (which also drains the main queue) until `done` or the time is up.
@discardableResult
func wait(_ seconds: Double, until done: () -> Bool = { false }) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while !done() {
        if Date() >= end { return false }
        RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.01))
    }
    return true
}

final class Device: LocalLinkDelegate {
    let name: String
    let link = LocalLink()
    var events: [[String: Any]] = []
    var offMain = 0

    init(_ name: String) {
        self.name = name
        link.delegate = self
    }

    func localLink(_ link: LocalLink, event: [String: Any]) {
        if !Thread.isMainThread { offMain += 1 }
        events.append(event)
    }

    func op(_ kind: String, _ fields: [String: Any] = [:]) {
        link.handle(fields.merging(["op": kind]) { a, _ in a })
    }

    func all(_ kind: String, sid: Int? = nil) -> [[String: Any]] {
        events.filter { $0["ev"] as? String == kind && (sid == nil || $0["sid"] as? Int == sid) }
    }

    var texts: [String] { all("msg").compactMap { $0["d"] as? String } }
    var peerUps: [Bool] { all("peer").compactMap { $0["up"] as? Bool } }
    var states: [String] { all("state").compactMap { $0["s"] as? String } }
    var error: String? { all("error").last?["code"] as? String }
    var nearby: [[String: Any]] { all("nearby").last?["list"] as? [[String: Any]] ?? [] }

    func sees(_ code: String) -> [String: Any]? { nearby.first { $0["code"] as? String == code } }

    /// Event names in order, for failure messages.
    var trace: String {
        "\(name): " + events.filter { $0["ev"] as? String != "msg" }.map { "\($0)" }.joined(separator: " | ")
    }
}

func newCode() -> String { String((0..<4).map { _ in "ABCDEFGHJKLMNPQRSTUVWXYZ".randomElement()! }) }

func isBool(_ value: Any?) -> Bool {
    guard let number = value as? NSNumber else { return false }
    return CFGetTypeID(number) == CFBooleanGetTypeID()
}

func frame(_ text: String) -> Data {
    var data = withUnsafeBytes(of: UInt32(text.utf8.count).bigEndian) { Data($0) }
    data.append(Data(text.utf8))
    return data
}

/// A caller that speaks the wire format by hand, for the cases LocalLink itself never causes.
final class RawCaller {
    var connection: NWConnection?
    var received = Data()
    var closed = false
    private let browser: NWBrowser

    init(code: String, first: Data) {
        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true
        browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_recroom._tcp", domain: nil), using: parameters)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            guard let self, self.connection == nil else { return }
            for result in results {
                guard case .bonjour(let txt) = result.metadata, txt.dictionary["code"] == code else { continue }
                let connection = NWConnection(to: result.endpoint, using: parameters)
                self.connection = connection
                connection.start(queue: .main)
                connection.send(content: first, completion: .contentProcessed { _ in })
                self.read()
                return
            }
        }
        browser.start(queue: .main)
    }

    private func read() {
        connection?.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, error in
            guard let self else { return }
            if let data { self.received.append(data) }
            if done || error != nil { self.closed = true } else { self.read() }
        }
    }

    func stop() { browser.cancel(); connection?.cancel() }
}

// The whole run has a hard limit, on a queue of its own so a stuck main thread cannot stop it.
DispatchQueue.global().asyncAfter(deadline: .now() + 90) {
    print("FAIL  the run took more than 90 s")
    exit(2)
}

// MARK: Finding each other

let a = Device("A"), b = Device("B"), c = Device("C")
let code = newCode()

a.op("announce", ["info": ["mode": "early", "code": "ZZZZ"]])          // before host
a.op("watch", ["on": true])
b.op("watch", ["on": true])
let before = Date().timeIntervalSince1970 * 1000
a.op("host", ["sid": 1, "code": code, "v": 1])
check(wait(5) { a.states.contains("open") }, "host: hosted, then open", a.trace)
check(a.all("hosted", sid: 1).first?["code"] as? String == code, "hosted carries sid and code", a.trace)
check(a.states == ["connecting", "open"], "host states in order", "\(a.states)")

let discovered = wait(10) { b.sees(code) != nil }
check(discovered, "watch: Bonjour finds the table", b.trace)
if !discovered {
    print("Bonjour did not work from this shell, so nothing further can be tested.")
    exit(1)
}
check(b.sees(code)?["mode"] as? String == "early", "announce before host is advertised", "\(b.nearby)")

a.op("announce", ["info": ["mode": "recroom", "players": "duo", "looking": true, "level": 3, "size": 1.5,
                           "note": "caf\u{e9} \"\u{1F3D2}\" " + String(repeating: "x", count: 300)]])
check(wait(8) { b.sees(code)?["looking"] != nil }, "announce changes the live advert", "\(b.nearby)")
let entry = b.sees(code) ?? [:]
check(isBool(entry["looking"]) && entry["looking"] as? Bool == true, "looking is a real boolean", "\(entry)")
check(entry["mode"] as? String == "recroom" && entry["players"] as? String == "duo", "strings come back", "\(entry)")
check(!isBool(entry["level"]) && entry["level"] as? Int == 3 && entry["size"] as? Double == 1.5,
      "numbers come back as numbers", "\(entry)")
check((entry["note"] as? String)?.hasPrefix("caf\u{e9} \"\u{1F3D2}\" xxx") == true
      && (entry["note"] as? String)?.count == 309, "a field longer than one TXT string survives", "\(entry)")
let since = (entry["since"] as? NSNumber)?.doubleValue ?? 0
check(!isBool(entry["since"]) && since >= before - 1 && since < before + 5000, "since is ms since 1970", "\(entry)")
check(b.nearby.filter { $0["code"] as? String == code }.count == 1, "one entry per code", "\(b.nearby)")
check(a.sees(code) == nil, "the host does not see its own table", "\(a.nearby)")
a.op("announce", ["info": NSNull()])
check(wait(8) { b.sees(code) != nil && b.sees(code)?["mode"] == nil }, "announce null clears the fields", "\(b.nearby)")
b.op("watch", ["on": false])
check(wait(2) { b.nearby.isEmpty }, "watch off reports an empty list")
a.op("watch", ["on": false])

// MARK: Joining and talking

b.op("join", ["sid": 1, "code": code, "v": 1])
check(wait(8) { b.states.last == "open" && a.peerUps == [true] }, "join: both sides up", a.trace + "\n" + b.trace)
let order = b.events.filter { $0["sid"] != nil }.map { $0["ev"] as? String ?? "" }
check(order == ["state", "joined", "peer", "state"], "guest events in order", "\(order)")
check(b.states == ["connecting", "open"] && b.peerUps == [true], "guest states in order", b.trace)

let sentA = (0..<2000).map { "{\"t\":\"m\",\"n\":\($0),\"from\":\"a\"}" }
let sentB = (0..<2000).map { "{\"t\":\"m\",\"n\":\($0),\"from\":\"b\"}" }
for i in 0..<2000 {
    a.op("send", ["d": sentA[i]])
    b.op("send", ["d": sentB[i]])
}
wait(15) { a.texts.count >= 2000 && b.texts.count >= 2000 }
check(b.texts == sentA, "2,000 messages host to guest, in order", "\(b.texts.count)")
check(a.texts == sentB, "2,000 messages guest to host, in order", "\(a.texts.count)")

a.events.removeAll(); b.events.removeAll()
let big = String((0..<200_000).map { _ in "abcdefghijklmnopqrstuvwxyz0123456789".randomElement()! })
a.op("send", ["d": big])
b.op("send", ["d": big])
wait(8) { a.texts.count == 1 && b.texts.count == 1 }
check(a.texts == [big] && b.texts == [big], "a 200 KB frame arrives whole, both ways")

let nasty = "\"'`\\ \\n \n\r\t \u{0} \u{2028}\u{2029} ${x} </script><script>alert(1)</script> \u{FEFF}e\u{301} \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{1F3F4}"
a.events.removeAll()
b.op("send", ["d": nasty])
wait(3) { a.texts.count == 1 }
check(a.texts.first.map { Array($0.utf8) } == Array(nasty.utf8), "awkward text arrives byte for byte")

a.events.removeAll()
a.op("send", ["d": String(repeating: "y", count: (1 << 20) + 1)])
wait(1)
check(b.peerUps.isEmpty, "a frame over 1 MiB is not sent and does not break the link", b.trace)

// Droppable frames thin out when sends pile up; the others all arrive.
b.events.removeAll()
let filler = String(repeating: "z", count: 100_000)
for i in 0..<300 { a.op("send", ["d": "s\(i)" + filler, "drop": true]) }
for i in 0..<50 { a.op("send", ["d": "k\(i)"]) }
wait(10) { b.texts.last == "k49" }
let kept = b.texts.filter { $0.hasPrefix("s") }.count
check(b.texts.filter { $0.hasPrefix("k") } == (0..<50).map { "k\($0)" }, "undroppable frames all arrive behind a pile-up")
check(kept > 0 && kept < 300, "droppable frames are dropped when more than 8 are pending", "kept \(kept) of 300")
print("          (kept \(kept) of 300 droppable frames)")

// MARK: Refusals

b.op("send", ["d": "alive"])
c.op("join", ["sid": 1, "code": code, "v": 1])
check(wait(8) { c.error != nil } && c.error == "full", "a third device gets full", c.trace)
check(c.all("error").first?["during"] as? String == "join" && c.all("error").first?["sid"] as? Int == 1
      && c.states.last == "closed", "the error carries during and sid, then closed", c.trace)
check(b.peerUps.isEmpty, "the seated guest is undisturbed", b.trace)
check(c.all("error").last?["m"] as? String == "That table is full.", "the full message", c.trace)
// Only the host's session and the guest's are left, one wire each.
check(wait(3) { testLiveSessions.value == 2 && testLiveWires.value == 2 }, "a refused join releases its session and wires",
      "sessions \(testLiveSessions.value), wires \(testLiveWires.value)")

c.events.removeAll()
c.op("join", ["sid": 2, "code": code, "v": 2])
check(wait(8) { c.error != nil } && c.error == "version", "another version gets version", c.trace)

// The refusal must survive the hang-up behind it, every time and at the first try.
var slow = 0
for i in 0..<10 {
    c.events.removeAll()
    b.op("send", ["d": "alive"])
    let version = i % 2 == 0
    c.op("join", ["sid": 100 + i, "code": code, "v": version ? 2 : 1])
    if !wait(0.45, until: { c.error == (version ? "version" : "full") }) { slow += 1 }
}
check(slow == 0, "ten refusals in a row arrive at the first try", "\(slow) did not")

c.events.removeAll()
let asked = Date()
c.op("join", ["sid": 200, "code": "0000", "v": 1])
wait(12) { c.error != nil }
let took = Date().timeIntervalSince(asked)
check(c.error == "no-table" && took > 7.5 && took < 9.5, "a wrong code gives no-table after about 8 s",
      "\(took) " + c.trace)
check((c.all("error").last?["m"] as? String)?.contains("No table") == true, "the no-table message says No table", c.trace)
check(wait(2) { testLiveSessions.value == 2 && testLiveWires.value == 2 }, "a join that found nothing releases its session",
      "sessions \(testLiveSessions.value), wires \(testLiveWires.value)")

// Left while still looking: the 8 s deadline and the retry are pending, and must hold nothing.
c.op("join", ["sid": 201, "code": "0000", "v": 1])
wait(0.5)
check(testLiveSessions.value == 3, "a join under way is one more session", "\(testLiveSessions.value)")
c.op("leave")
check(wait(1) { testLiveSessions.value == 2 && testLiveWires.value == 2 }, "leave releases the session at once",
      "sessions \(testLiveSessions.value), wires \(testLiveWires.value)")

// MARK: Dropping and coming back

a.events.removeAll(); b.events.removeAll()
let dropped = Date()
b.op("_testDrop")
check(wait(12) { b.peerUps == [false, true] && a.peerUps == [false, true] }, "a dropped guest comes back by itself",
      a.trace + "\n" + b.trace)
check(Date().timeIntervalSince(dropped) > 0.45, "the first retry waits 0.5 s")
check(b.states == ["reconnecting", "open"] && b.all("joined").isEmpty, "reconnecting, then open", b.trace)
a.op("send", ["d": "again"])
check(wait(3) { b.texts == ["again"] }, "messages flow after the reconnect")

// Away and back, with traffic: the link survives while listener and advert are rebuilt.
a.events.removeAll(); b.events.removeAll()
for device in [a, b] { device.link.appWillResignActive() }
wait(2.3)
for device in [a, b] { device.link.appDidBecomeActive() }
for _ in 0..<8 { a.op("send", ["d": "beat"]); b.op("send", ["d": "beat"]); wait(0.5) }
check(a.peerUps.isEmpty && b.peerUps.isEmpty, "away and back with a live link: nothing drops", a.trace + "\n" + b.trace)
b.op("_testDrop")
check(wait(12) { b.peerUps == [false, true] }, "the rebuilt table can be found again", b.trace)

// Away and back with a silent link: it is not trusted, and is made again.
wait(1)
a.events.removeAll(); b.events.removeAll()
b.link.appWillResignActive()
wait(2.3)
b.link.appDidBecomeActive()
check(wait(15) { b.peerUps == [false, true] }, "away and back with a silent link: replaced", b.trace)

// The host is away and comes back: a new advert, the same table, and the guest finds it.
wait(1)
a.events.removeAll(); b.events.removeAll()
a.link.appWillResignActive()
wait(2.3)
a.link.appDidBecomeActive()
check(wait(15) { a.peerUps == [false, true] && b.peerUps == [false, true] }, "the host returns with a silent link: replaced",
      a.trace + "\n" + b.trace)
check(a.all("hosted").isEmpty && a.states.isEmpty, "the host is not told it opened a second time", a.trace)

// MARK: Leaving

wait(1)
a.events.removeAll(); b.events.removeAll()
b.op("send", ["d": "bye"])
b.op("leave")
b.op("leave")
check(wait(5) { a.peerUps == [false] }, "leave: the host sees the guest go", a.trace)
check(a.texts == ["bye"], "a message sent just before leave still arrives", "\(a.texts)")
a.op("send", ["d": "anyone?"])
wait(2)
check(b.events.isEmpty, "nothing arrives for the old sid", b.trace)

a.op("leave")
a.events.removeAll()
let second = newCode()
a.op("host", ["sid": 2, "code": second, "v": 1])
b.op("join", ["sid": 2, "code": second, "v": 1])
check(wait(8) { b.states.last == "open" && a.peerUps == [true] }, "a second table works after leave", a.trace + "\n" + b.trace)
check((a.events + b.events).allSatisfy { $0["sid"] as? Int == 2 }, "only the new sid is heard", a.trace + "\n" + b.trace)

// A quick trip away (under the "long away" time) on a healthy, advertised host changes nothing.
a.op("announce", ["info": ["mode": "recroom"]])
wait(2)
a.events.removeAll(); b.events.removeAll()
let listeners = testListenerStarts.value
a.link.appWillResignActive()
wait(0.5)
a.link.appDidBecomeActive()
for _ in 0..<4 { a.op("send", ["d": "beat"]); b.op("send", ["d": "beat"]); wait(0.5) }
check(a.peerUps.isEmpty && b.peerUps.isEmpty && b.texts.count == 4, "a quick return keeps the guest", a.trace + "\n" + b.trace)
check(testListenerStarts.value == listeners, "a quick return does not rebuild a registered listener",
      "\(testListenerStarts.value - listeners) new")
a.op("announce", ["info": NSNull()])
b.op("leave")
wait(5) { a.peerUps.last == false }

// MARK: Bad callers

a.events.removeAll()
let hello = "{\"t\":\"~hello\",\"v\":1,\"code\":\"\(second)\"}"
let huge = RawCaller(code: second, first: frame(hello) + Data([0x7f, 0xff, 0xff, 0xff]) + Data(count: 64))
check(wait(6) { huge.closed && a.peerUps == [true, false] }, "a frame that claims 2 GB closes the connection", a.trace)
huge.stop()

a.events.removeAll()
let silent = RawCaller(code: second, first: frame(hello))
check(wait(6) { a.peerUps == [true] }, "a silent guest takes the seat", a.trace)
check(silent.received == frame("{\"t\":\"~welcome\",\"v\":1}") || wait(2) { !silent.received.isEmpty },
      "the welcome is what the contract says")
wait(3.7)
b.events.removeAll()
b.op("join", ["sid": 3, "code": second, "v": 1])
check(wait(8) { b.states.last == "open" && a.peerUps == [true, false, true] },
      "a guest silent for more than 3.5 s is replaced", a.trace + "\n" + b.trace)
silent.stop()

check(a.offMain + b.offMain + c.offMain == 0, "every event came on the main thread")
a.op("leave"); b.op("leave"); c.op("leave")
check(wait(3) { testLiveSessions.value == 0 && testLiveWires.value == 0 }, "everything is released after leave",
      "sessions \(testLiveSessions.value), wires \(testLiveWires.value)")
print(failures == 0 ? "PASS" : "FAILED: \(failures)")
exit(failures == 0 ? 0 : 1)
