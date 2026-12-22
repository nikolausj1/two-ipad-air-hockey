// Two devices, no router, no internet: the native half of two-device play.
// The ops, the events and the rules are in docs/rec-room/CONTRACT-ios.md, section 3.
//
// Foundation and Network only, so tools/test-link.sh can build it for macOS.
//
// Threads: `handle` and the app hooks are called on the main queue and only hand work over.
// Everything else (state, sockets, timers) lives on one private serial queue. Events go back
// to the delegate on the main queue.

import Foundation
import Network

public protocol LocalLinkDelegate: AnyObject {
    /// One event of section 3.2, ready to hand to the page. Called on the main queue.
    func localLink(_ link: LocalLink, event: [String: Any])
}

// MARK: - Constants and small helpers

private enum K {
    static let serviceType = "_recroom._tcp"
    static let maxFrame = 1 << 20
    static let joinWindow = 8.0          // no-table after this long
    static let attemptTimeout = 4.0      // connect and handshake with one advert
    static let helloTimeout = 5.0        // a caller that never says hello
    static let silentGuest = 3.5         // a newcomer may replace a guest silent for longer
    static let coolOff = 10.0            // leave a failed advert alone
    static let backoff = [0.5, 1.0, 2.0, 3.0]
    static let dropAbove = 8             // sends pending before droppable frames are dropped
    static let maxCallers = 8            // connections that have not said hello yet
    static let longAway = 2.0            // away longer than this: rebuild even what looks healthy
    static let proofAfterReturn = 3.0    // a link must carry something within this after a return
    static let denialWait = 2.5          // time for the permission question to take the app inactive
    static let policyDenied: Int32 = -65570  // kDNSServiceErr_PolicyDenied
}

/// Seconds on a clock that keeps counting while the device sleeps.
private func now() -> Double {
    Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9
}

/// Carries a plain dictionary from one queue to another. It is never changed after that.
private struct Box: @unchecked Sendable { let value: [String: Any] }

private func isPolicyDenied(_ error: NWError) -> Bool {
    if case .dns(let code) = error { return Int32(code) == K.policyDenied }
    return false
}

private func makeParameters() -> NWParameters {
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    tcp.enableKeepalive = true
    tcp.keepaliveIdle = 2
    tcp.keepaliveInterval = 1
    tcp.keepaliveCount = 3
    // Keepalive only probes an idle link. With unacknowledged data waiting (the page's heartbeat
    // sees to that) TCP would retry for minutes, so cap that too.
    tcp.connectionDropTime = 5
    // TLS GOES HERE. Version 1 is not encrypted (game moves only). To add it, build
    // NWProtocolTLS.Options with a pre-shared key derived from the table code, pass it as
    // `tls:` below, and raise the link protocol version.
    let parameters = NWParameters(tls: nil, tcp: tcp)
    parameters.includePeerToPeer = true
    parameters.prohibitedInterfaceTypes = [.cellular]
    return parameters
}

// MARK: - The advertised record

private enum Record {
    static let reserved: Set<String> = ["code", "since", "v"]

    /// Only flat, plain values travel: strings, numbers, booleans.
    static func clean(_ info: [String: Any]) -> [String: Any] {
        info.filter { key, value in
            guard !reserved.contains(key), !key.hasPrefix("__") else { return false }
            if let number = value as? NSNumber { return number.doubleValue.isFinite }
            return value is String
        }
    }

    /// `code`, `v` and `since` are plain keys. The announced fields are one JSON object, which
    /// keeps booleans and numbers what they were, cut into i0, i1, ... because a TXT string
    /// holds at most 255 bytes. `n` counts re-advertisements of the same table.
    static func encode(code: String, v: Int, since: Int64, n: Int, info: [String: Any]) -> NWTXTRecord {
        var fields = ["code": code, "v": String(v), "since": String(since), "n": String(n)]
        if !info.isEmpty,
           let data = try? JSONSerialization.data(withJSONObject: info, options: [.sortedKeys]),
           data.count <= 800 {   // the whole record should fit one network packet
            var chunk = "", index = 0
            for scalar in String(decoding: data, as: UTF8.self).unicodeScalars {
                if chunk.utf8.count + 4 > 240 {
                    fields["i\(index)"] = chunk
                    index += 1
                    chunk = ""
                }
                chunk.unicodeScalars.append(scalar)
            }
            fields["i\(index)"] = chunk
        }
        return NWTXTRecord(fields)
    }
}

/// One advert the browser can see.
private struct Advert {
    let name: String
    let endpoint: NWEndpoint
    let code: String
    let since: Int64
    let n: Int
    let info: [String: Any]

    init?(_ result: NWBrowser.Result) {
        guard case .service(let name, _, _, _) = result.endpoint,
              case .bonjour(let txt) = result.metadata else { return nil }
        let fields = txt.dictionary
        guard let code = fields["code"], !code.isEmpty, code.count <= 16,
              let since = fields["since"].flatMap({ Int64($0) }) else { return nil }
        self.name = name
        self.endpoint = result.endpoint
        self.code = code
        self.since = since
        self.n = fields["n"].flatMap { Int($0) } ?? 0
        var json = "", index = 0
        while let chunk = fields["i\(index)"] { json += chunk; index += 1 }
        let object = json.isEmpty ? nil : try? JSONSerialization.jsonObject(with: Data(json.utf8))
        self.info = Record.clean(object as? [String: Any] ?? [:])
    }

    func isNewer(than other: Advert) -> Bool {
        (since, n, name) > (other.since, other.n, other.name)
    }
}

// MARK: - TEST ONLY

/// TEST ONLY (Tests/LinkSmoke): counts objects, so the test can see that they are released.
final class TestCount: @unchecked Sendable {
    private let lock = NSLock()
    private var n = 0
    var value: Int { lock.lock(); defer { lock.unlock() }; return n }
    func add(_ delta: Int) { lock.lock(); n += delta; lock.unlock() }
}

let testLiveSessions = TestCount()
let testLiveWires = TestCount()
let testListenerStarts = TestCount()

// MARK: - One connection

/// Frames over one NWConnection: a 4-byte big-endian length, then UTF-8 text.
/// Used only on the link's queue.
private final class Wire: @unchecked Sendable {
    var onReady: (() -> Void)?
    var onFrame: ((String) -> Void)?
    var onDenied: (() -> Void)?
    /// The connection is gone. Called once, and never after `finish` or `kill`.
    var onEnd: (() -> Void)?

    private(set) var lastReceived = now()
    private(set) var isReady = false
    private let connection: NWConnection
    private let queue: DispatchQueue
    private var buffer = Data()
    private var pendingSends = 0
    private var closed = false
    private var draining: Wire?   // self, while `finish` waits for the other side

    init(_ connection: NWConnection, queue: DispatchQueue) {
        self.connection = connection
        self.queue = queue
        testLiveWires.add(1)
    }

    deinit {
        connection.cancel()
        testLiveWires.add(-1)
    }

    func start() {
        connection.stateUpdateHandler = { [weak self] state in
            guard let self, !self.closed else { return }
            switch state {
            case .ready:
                guard !self.isReady else { return }
                self.isReady = true
                self.lastReceived = now()
                self.receive()
                self.onReady?()
            case .waiting(let error):
                if isPolicyDenied(error) {
                    self.onDenied?()
                } else if case .posix(let code) = error, code == .ECONNREFUSED || code == .ECONNRESET {
                    self.end()   // a dead advert: no point in waiting for the network to change
                }
            case .failed, .cancelled:
                self.end()
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    func send(_ text: String, droppable: Bool = false) {
        guard isReady, !closed else { return }
        if droppable && pendingSends > K.dropAbove { return }
        let body = Data(text.utf8)
        guard body.count <= K.maxFrame else { return }   // the other side would hang up on it
        var frame = Data(capacity: body.count + 4)
        withUnsafeBytes(of: UInt32(body.count).bigEndian) { frame.append(contentsOf: $0) }
        frame.append(body)
        pendingSends += 1
        connection.send(content: frame, completion: .contentProcessed { [weak self] _ in
            self?.pendingSends -= 1   // an error also ends the receive loop, which reports it
        })
    }

    /// Hang up politely: what was already sent still arrives. Closing at once can throw away
    /// text the other side has not read yet (seen with `~no`), so say "no more", then let the
    /// other side close first, for a second at most.
    func finish() {
        guard !closed else { return }
        release()
        guard isReady else { connection.cancel(); return }
        draining = self
        connection.send(content: nil, contentContext: .finalMessage, isComplete: true,
                        completion: .contentProcessed { _ in })
        queue.asyncAfter(deadline: .now() + 1) { self.drained() }
    }

    private func drained() {
        guard draining != nil else { return }
        connection.forceCancel()
        draining = nil
    }

    /// Hang up at once.
    func kill() {
        guard !closed else { return }
        release()
        connection.forceCancel()
    }

    private func end() {
        guard !closed else { return }
        let report = onEnd
        release()
        connection.forceCancel()
        report?()
    }

    private func release() {
        closed = true
        onReady = nil
        onFrame = nil
        onDenied = nil
        onEnd = nil
        buffer = Data()
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, complete, error in
            guard let self else { return }
            if self.closed {
                guard self.draining != nil else { return }
                if complete || error != nil { self.drained() } else { self.receive() }
                return
            }
            if let data, !data.isEmpty {
                self.buffer.append(data)
                self.parse()
                if self.closed {
                    if self.draining != nil { self.receive() }
                    return
                }
            }
            if complete || error != nil { self.end() } else { self.receive() }
        }
    }

    private func parse() {
        var rest = buffer[...]
        while rest.count >= 4 {
            let length = rest.prefix(4).reduce(0) { $0 << 8 | Int($1) }
            guard length <= K.maxFrame else { end(); return }
            guard rest.count >= 4 + length else { break }
            let text = String(decoding: rest.dropFirst(4).prefix(length), as: UTF8.self)
            rest = rest.dropFirst(4 + length)
            lastReceived = now()
            onFrame?(text)
            if closed { return }
        }
        buffer = Data(rest)
    }
}

// MARK: - One session

/// What one `host` or `join` started. Replaced, never reused.
private final class Session: @unchecked Sendable {
    let sid: Int
    let code: String
    let v: Int
    let isHost: Bool
    /// The other device, handshake passed.
    var peer: Wire?

    // Host
    let since = Int64(Date().timeIntervalSince1970 * 1000)
    var adverts = 0
    var opened = false
    var callers: [ObjectIdentifier: Wire] = [:]

    // Guest
    var joined = false
    var attempt: Wire?
    var attemptName = ""         // after joining: the advert that led to the table
    var stage = 0
    var cooling: [String: Double] = [:]
    var retry: DispatchWorkItem?
    var deadline: DispatchWorkItem?
    var fullSince: Double?

    init(sid: Int, code: String, v: Int, isHost: Bool) {
        self.sid = sid
        self.code = code
        self.v = v
        self.isHost = isHost
        testLiveSessions.add(1)
    }

    deinit { testLiveSessions.add(-1) }

    var isLooking: Bool { !isHost && peer == nil }
}

// MARK: - The link

public final class LocalLink: @unchecked Sendable {
    public weak var delegate: LocalLinkDelegate?

    /// Main queue only: the session whose events may still be delivered.
    private var liveSid: Int?

    // Everything below belongs to `queue`.
    private let queue = DispatchQueue(label: "recroom.link", qos: .userInteractive)
    private var session: Session?
    private var announced: [String: Any] = [:]

    private var listener: NWListener?
    private var listenerReady = false
    private var listenerRegistered = false   // Bonjour has accepted the advert
    private var listenerDenied = false
    private var listenerFailures = 0

    private var browser: NWBrowser?
    private var browserReady = false
    private var browserHeard = false
    private var browserDenied = false
    private var browserFailures = 0
    private var adverts: [String: Advert] = [:]
    private var ownNames: Set<String> = []

    private var watching = false
    private var watchDenialReported = false
    private var lastNearby: [[String: Any]]?

    private var attemptDenied = false
    private var denialCheckPending = false
    private var inactiveSince: Double?

    public init() {}

    deinit {
        listener?.cancel()
        browser?.cancel()
    }

    // MARK: Ops

    /// One op of section 3.1. Call on the main queue. Unknown ops are ignored.
    public func handle(_ op: [String: Any]) {
        guard let kind = op["op"] as? String else { return }
        switch kind {
        case "host", "join": liveSid = (op["sid"] as? NSNumber)?.intValue
        case "leave": liveSid = nil
        default: break
        }
        let box = Box(value: op)
        queue.async { self.run(kind, box.value) }
    }

    public func appDidBecomeActive() {
        queue.async { self.cameBack() }
    }

    public func appWillResignActive() {
        queue.async { if self.inactiveSince == nil { self.inactiveSince = now() } }
    }

    private func run(_ kind: String, _ op: [String: Any]) {
        switch kind {
        case "host", "join":
            endSession()
            guard let sid = (op["sid"] as? NSNumber)?.intValue else { return }
            let next = Session(sid: sid, code: op["code"] as? String ?? "",
                               v: (op["v"] as? NSNumber)?.intValue ?? 1, isHost: kind == "host")
            session = next
            guard !next.code.isEmpty, next.code.count <= 16 else {
                fail(next, "failed", "That table code does not work.")
                return
            }
            emit(next, "state", ["s": "connecting"])
            if next.isHost { startListener(next) } else { startLooking(next) }
        case "leave":
            endSession()
        case "send":
            guard let text = op["d"] as? String else { return }
            session?.peer?.send(text, droppable: (op["drop"] as? NSNumber)?.boolValue ?? false)
        case "announce":
            announced = Record.clean(op["info"] as? [String: Any] ?? [:])
            updateAdvert()
        case "watch":
            setWatching((op["on"] as? NSNumber)?.boolValue ?? false)
        case "_testDrop":
            // TEST ONLY (Tests/LinkSmoke): the link dies as if the other device had vanished.
            // Harmless in the app, where nothing sends it: the guest simply reconnects.
            if let session, let peer = session.peer {
                peer.kill()
                peerLost(session)
            }
        default:
            break
        }
    }

    // MARK: Events

    /// Hands an event to the page, unless its session has ended by the time it gets there.
    private func deliver(_ event: [String: Any], sid: Int?) {
        let box = Box(value: event)
        DispatchQueue.main.async { [weak self] in
            guard let self, sid == nil || sid == self.liveSid else { return }
            self.delegate?.localLink(self, event: box.value)
        }
    }

    private func emit(_ session: Session, _ kind: String, _ fields: [String: Any] = [:]) {
        guard session === self.session else { return }
        var event = fields
        event["ev"] = kind
        event["sid"] = session.sid
        deliver(event, sid: session.sid)
    }

    /// A session error: say so, and the session is over.
    private func fail(_ session: Session, _ code: String, _ message: String) {
        guard session === self.session else { return }
        emit(session, "error", ["during": session.isHost ? "host" : "join", "code": code, "m": message])
        emit(session, "state", ["s": "closed"])
        endSession()
    }

    private func endSession() {
        guard let old = session else { return }
        session = nil
        // Let go of everything: a cancelled work item or a dead wire must not keep the session alive.
        old.retry?.cancel()
        old.retry = nil
        old.deadline?.cancel()
        old.deadline = nil
        old.attempt?.kill()
        old.attempt = nil
        old.callers.values.forEach { $0.kill() }
        old.callers = [:]
        old.peer?.finish()
        old.peer = nil
        stopListener()
        settleBrowser()
    }

    /// Runs later on the queue, if the session is still the current one. The work is handed the
    /// session: it must not capture it, because a cancelled item stays queued until its time.
    @discardableResult
    private func after(_ seconds: Double, _ session: Session, _ work: @escaping (Session) -> Void) -> DispatchWorkItem {
        let item = DispatchWorkItem { [weak self, weak session] in
            guard let self, let session, session === self.session else { return }
            work(session)
        }
        queue.asyncAfter(deadline: .now() + seconds, execute: item)
        return item
    }

    private func pause(_ failures: Int) -> Double {
        K.backoff[min(max(failures, 1), K.backoff.count) - 1]
    }

    // MARK: Hosting

    private func service(_ session: Session) -> NWListener.Service {
        // A new name for every start: a dead advert with the old name can linger for minutes.
        let name = "RR-\(session.code)-\(String(session.since, radix: 36))"
            + (session.adverts > 1 ? "-\(session.adverts)" : "")
        ownNames.insert(name)
        return NWListener.Service(
            name: name, type: K.serviceType,
            txtRecord: Record.encode(code: session.code, v: session.v, since: session.since,
                                     n: session.adverts, info: announced))
    }

    private func updateAdvert() {
        guard let session, session.isHost, let listener else { return }
        listener.service = service(session)   // same name: only the record changes
    }

    private func startListener(_ session: Session) {
        stopListener()
        session.adverts += 1
        guard let fresh = try? NWListener(using: makeParameters()) else {
            listenerFailed(session)
            return
        }
        listener = fresh
        testListenerStarts.add(1)
        fresh.service = service(session)
        fresh.serviceRegistrationUpdateHandler = { [weak self, weak fresh] change in
            guard let self, let fresh, fresh === self.listener else { return }
            switch change {
            case .add(let endpoint):
                self.listenerRegistered = true
                // Bonjour may have renamed the service.
                if case .service(let name, _, _, _) = endpoint, self.ownNames.insert(name).inserted {
                    self.reportNearby()
                }
            case .remove:
                self.listenerRegistered = false
            @unknown default:
                break
            }
        }
        fresh.newConnectionHandler = { [weak self, weak session] connection in
            guard let self, let session, session === self.session,
                  session.callers.count < K.maxCallers else { connection.cancel(); return }
            self.answer(connection, session)
        }
        fresh.stateUpdateHandler = { [weak self, weak session, weak fresh] state in
            guard let self, let session, session === self.session,
                  let fresh, fresh === self.listener else { return }
            switch state {
            case .ready:
                self.listenerReady = true
                self.listenerDenied = false
                self.listenerFailures = 0
                if !session.opened {
                    session.opened = true
                    self.emit(session, "hosted", ["code": session.code])
                    self.emit(session, "state", ["s": "open"])
                }
            case .waiting(let error):
                self.listenerReady = false
                if isPolicyDenied(error) { self.listenerDenied = true; self.checkDenial() }
            case .failed(let error):
                self.stopListener()
                if isPolicyDenied(error) {
                    self.listenerDenied = true
                    self.checkDenial()
                } else {
                    self.listenerFailed(session)
                }
            default:
                break
            }
        }
        fresh.start(queue: queue)
    }

    private func listenerFailed(_ session: Session) {
        listenerFailures += 1
        if !session.opened && listenerFailures > 3 {
            fail(session, "failed", "Rec Room could not open a table. Try again.")
            return
        }
        after(pause(listenerFailures), session) { [weak self] session in
            guard let self, self.listener == nil else { return }
            self.startListener(session)
        }
    }

    private func stopListener() {
        listenerReady = false
        listenerRegistered = false
        listenerDenied = false
        guard let old = listener else { return }
        listener = nil
        old.stateUpdateHandler = nil
        old.newConnectionHandler = nil
        old.serviceRegistrationUpdateHandler = nil
        old.cancel()   // connections already accepted stay up
    }

    /// Someone connected: the first frame must be a good hello.
    private func answer(_ connection: NWConnection, _ session: Session) {
        let wire = Wire(connection, queue: queue)
        let id = ObjectIdentifier(wire)
        session.callers[id] = wire
        wire.onEnd = { [weak session] in session?.callers[id] = nil }
        wire.onFrame = { [weak self, weak session, weak wire] text in
            guard let self, let session, let wire else { return }
            session.callers[id] = nil
            self.greet(wire, session, text)
        }
        wire.start()
        after(K.helloTimeout, session) { [weak wire] session in
            guard let wire, session.callers[id] === wire else { return }
            session.callers[id] = nil
            wire.kill()
        }
    }

    private func greet(_ wire: Wire, _ session: Session, _ text: String) {
        guard let hello = control(text), hello["t"] as? String == "~hello" else { wire.kill(); return }
        var no: String?
        if (hello["v"] as? NSNumber)?.intValue != session.v {
            no = "version"
        } else if hello["code"] as? String != session.code {
            no = "code"
        } else if let peer = session.peer, now() - peer.lastReceived <= K.silentGuest {
            no = "full"
        }
        if let no {
            wire.send("{\"t\":\"~no\",\"why\":\"\(no)\"}")
            wire.finish()
            return
        }
        if let old = session.peer {   // silent for too long: the newcomer gets the seat
            session.peer = nil
            old.kill()
            emit(session, "peer", ["up": false])
        }
        wire.send("{\"t\":\"~welcome\",\"v\":\(session.v)}")
        seat(wire, session)
        emit(session, "peer", ["up": true])
    }

    // MARK: Both sides, once the handshake has passed

    private func control(_ text: String) -> [String: Any]? {
        guard text.utf8.count <= 1024 else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
    }

    private func seat(_ wire: Wire, _ session: Session) {
        session.peer = wire
        wire.onReady = nil
        wire.onDenied = nil
        wire.onFrame = { [weak self, weak session] text in
            guard let self, let session, !text.hasPrefix("{\"t\":\"~") else { return }
            self.emit(session, "msg", ["d": text])
        }
        wire.onEnd = { [weak self, weak session] in
            guard let self, let session else { return }
            self.peerLost(session)
        }
    }

    private func peerLost(_ session: Session) {
        guard session === self.session, session.peer != nil else { return }
        session.peer = nil
        if session.isHost {
            emit(session, "peer", ["up": false])   // the listener is still open
            return
        }
        emit(session, "state", ["s": "reconnecting"])
        emit(session, "peer", ["up": false])
        session.stage = 0
        session.cooling = [:]
        session.fullSince = nil
        if browser == nil { startBrowser() }
        scheduleRetry(session)
    }

    // MARK: Joining

    private func startLooking(_ session: Session) {
        if browser == nil { startBrowser() }
        startDeadline(session)
        tryNext(session)
    }

    private func startDeadline(_ session: Session) {
        session.deadline?.cancel()
        session.deadline = after(K.joinWindow, session) { [weak self] session in
            guard let self, !session.joined else { return }
            session.deadline = nil
            // Behind a system alert (the permission question) the clock starts again on return.
            // An attempt under way may finish: it has its own time limit.
            if self.inactiveSince == nil && session.attempt == nil { self.noTable(session) }
        }
    }

    private func noTable(_ session: Session) {
        fail(session, "no-table", "No table with that code was found nearby.")
    }

    /// Connects to the best advert for the code. Adverts that failed lately are skipped, except
    /// on a timed retry when there is nothing else to try.
    private func tryNext(_ session: Session, timed: Bool = false) {
        guard session === self.session, session.isLooking, session.attempt == nil else { return }
        let matches = adverts.values.filter { $0.code == session.code && !ownNames.contains($0.name) }
            .sorted { $0.isNewer(than: $1) }
        let time = now()
        var pick = matches.first { time - (session.cooling[$0.name] ?? -.infinity) > K.coolOff }
        if pick == nil && timed {
            pick = matches.min { session.cooling[$0.name] ?? 0 < session.cooling[$1.name] ?? 0 }
        }
        guard let pick else {
            if session.joined || !matches.isEmpty { scheduleRetry(session) }
            return
        }
        session.retry?.cancel()
        session.retry = nil

        let wire = Wire(NWConnection(to: pick.endpoint, using: makeParameters()), queue: queue)
        session.attempt = wire
        session.attemptName = pick.name
        let hello = "{\"t\":\"~hello\",\"v\":\(session.v),\"code\":\"\(session.code)\"}"
        wire.onReady = { [weak wire] in
            wire?.send(hello)
        }
        wire.onDenied = { [weak self] in self?.attemptDenied = true; self?.checkDenial() }
        wire.onEnd = { [weak self, weak session] in
            guard let self, let session else { return }
            self.attemptFailed(session)
        }
        wire.onFrame = { [weak self, weak session, weak wire] text in
            guard let self, let session, let wire else { return }
            self.answered(wire, session, text)
        }
        wire.start()
        after(K.attemptTimeout, session) { [weak self, weak wire] session in
            guard let self, let wire, session.attempt === wire else { return }
            wire.kill()
            self.attemptFailed(session)
        }
    }

    private func attemptFailed(_ session: Session) {
        guard session === self.session, session.attempt != nil else { return }
        session.attempt = nil
        attemptDenied = false
        session.cooling[session.attemptName] = now()
        if !session.joined && session.deadline == nil && inactiveSince == nil {
            noTable(session)
        } else {
            tryNext(session)
        }
    }

    private func answered(_ wire: Wire, _ session: Session, _ text: String) {
        let reply = control(text)
        if reply?["t"] as? String == "~welcome" {
            guard (reply?["v"] as? NSNumber)?.intValue == session.v else { wrongVersion(session); return }
            session.attempt = nil
            attemptDenied = false
            session.deadline?.cancel()
            session.deadline = nil
            seat(wire, session)
            if !session.joined {
                session.joined = true
                emit(session, "joined", ["code": session.code])
            }
            emit(session, "peer", ["up": true])
            emit(session, "state", ["s": "open"])
            settleBrowser()   // looking around costs radio time: stop while playing
            return
        }
        switch reply?["t"] as? String == "~no" ? reply?["why"] as? String : nil {
        case "version":
            wrongVersion(session)
        case "full":
            // On a reconnect the seat may still be held by our own dead link, which the host gives
            // up after 3.5 s of silence. Only a seat that stays taken is someone else's.
            let first = session.fullSince ?? now()
            session.fullSince = first
            if !session.joined || now() - first > 12 {
                fail(session, "full", "That table is full.")
            } else {
                wire.kill()
                attemptFailed(session)
            }
        default:
            wire.kill()
            attemptFailed(session)
        }
    }

    private func wrongVersion(_ session: Session) {
        fail(session, "version", "The two devices have different versions of Rec Room. Update both.")
    }

    private func scheduleRetry(_ session: Session) {
        guard session.retry == nil else { return }
        let wait = K.backoff[min(session.stage, K.backoff.count - 1)]
        session.stage += 1
        session.retry = after(wait, session) { [weak self] session in
            guard let self else { return }
            session.retry = nil
            guard session.isLooking, session.attempt == nil else { return }
            // A browser can go deaf without saying so: start a new one now and then.
            if session.joined && session.stage % 5 == 0 { self.startBrowser() }
            self.tryNext(session, timed: true)
        }
    }

    // MARK: Looking around

    private var browserWanted: Bool { watching || session?.isLooking == true }

    private func setWatching(_ on: Bool) {
        let was = watching
        watching = on
        watchDenialReported = false
        if on {
            lastNearby = nil
            if browser == nil || browserDenied { startBrowser() }
            reportNearby()
        } else if was {
            lastNearby = nil
            deliver(["ev": "nearby", "list": [Any]()], sid: nil)
            settleBrowser()
        }
    }

    /// Stops the browser when nobody needs it.
    private func settleBrowser() {
        if !browserWanted {
            stopBrowser()
            adverts = [:]
        }
    }

    private func startBrowser() {
        stopBrowser()
        let fresh = NWBrowser(for: .bonjourWithTXTRecord(type: K.serviceType, domain: nil), using: makeParameters())
        browser = fresh
        browserHeard = false
        fresh.browseResultsChangedHandler = { [weak self, weak fresh] results, _ in
            guard let self, let fresh, fresh === self.browser else { return }
            self.browserHeard = true
            self.saw(results)
        }
        fresh.stateUpdateHandler = { [weak self, weak fresh] state in
            guard let self, let fresh, fresh === self.browser else { return }
            switch state {
            case .ready:
                self.browserReady = true
                self.browserDenied = false
                self.browserFailures = 0
            case .waiting(let error):
                self.browserReady = false
                if isPolicyDenied(error) { self.browserDenied = true; self.checkDenial() }
            case .failed(let error):
                self.stopBrowser()
                if isPolicyDenied(error) {
                    self.browserDenied = true
                    self.checkDenial()
                } else {
                    self.browserFailures += 1
                    self.queue.asyncAfter(deadline: .now() + self.pause(self.browserFailures)) { [weak self] in
                        guard let self, self.browser == nil, self.browserWanted else { return }
                        self.startBrowser()
                    }
                }
            default:
                break
            }
        }
        fresh.start(queue: queue)
        // What the old browser saw stays until the new one speaks, so the list does not blink.
        // A new browser that sees nothing never speaks.
        queue.asyncAfter(deadline: .now() + 2) { [weak self, weak fresh] in
            guard let self, let fresh, fresh === self.browser, !self.browserHeard else { return }
            self.saw([])
        }
    }

    private func stopBrowser() {
        browserReady = false
        browserDenied = false
        guard let old = browser else { return }
        browser = nil
        old.stateUpdateHandler = nil
        old.browseResultsChangedHandler = nil
        old.cancel()
    }

    private func saw(_ results: Set<NWBrowser.Result>) {
        adverts = [:]
        for advert in results.compactMap(Advert.init) { adverts[advert.name] = advert }
        reportNearby()
        guard let session else { return }
        // On a reconnect the advert we used before waits for the backoff. A new one means the
        // host has just come back, so go at once.
        if !session.joined || adverts.values.contains(where: {
            $0.code == session.code && $0.name != session.attemptName && session.cooling[$0.name] == nil
        }) { tryNext(session) }
    }

    private func reportNearby() {
        guard watching else { return }
        var newest: [String: Advert] = [:]
        for advert in adverts.values where !ownNames.contains(advert.name) {
            if let other = newest[advert.code], other.isNewer(than: advert) { continue }
            newest[advert.code] = advert
        }
        let list = newest.values.sorted { $0.isNewer(than: $1) }.map { advert -> [String: Any] in
            var entry = advert.info
            entry["code"] = advert.code
            entry["since"] = NSNumber(value: advert.since)
            return entry
        }
        if let lastNearby, (lastNearby as NSArray).isEqual(to: list) { return }
        lastNearby = list
        deliver(["ev": "nearby", "list": list], sid: nil)
    }

    // MARK: Local Network permission

    /// The system also says "denied" while its own question is still on screen. That question
    /// takes the app out of the active state, so wait a moment, and stay quiet while inactive:
    /// the rebuild on return raises the matter again if the answer was no.
    private func checkDenial() {
        guard !denialCheckPending else { return }
        denialCheckPending = true
        queue.asyncAfter(deadline: .now() + K.denialWait) { [weak self] in
            guard let self else { return }
            self.denialCheckPending = false
            guard self.inactiveSince == nil else { return }
            let message = "Rec Room needs Local Network access. Turn it on in Settings."
            let browserDenied = self.browserDenied
            if let session = self.session,
               session.isHost ? self.listenerDenied : session.isLooking && (browserDenied || self.attemptDenied) {
                self.fail(session, "denied", message)
            }
            if browserDenied && self.watching && !self.watchDenialReported {
                self.watchDenialReported = true
                self.deliver(["ev": "error", "during": "watch", "code": "denied", "m": message], sid: nil)
            }
        }
    }

    // MARK: Leaving the front and coming back

    private func cameBack() {
        guard let left = inactiveSince else { return }   // the call right after launch
        inactiveSince = nil
        let returned = now()
        // After a lock, objects still say "ready" with nothing behind them. Do not ask them.
        let long = returned - left > K.longAway
        attemptDenied = false

        if browserWanted && (long || !browserReady) { startBrowser() }
        guard let session else { return }

        // A quick answer to the permission question leaves a listener that is "ready" but whose
        // advert was refused. This runs once per return, so a slow registration cannot loop.
        if session.isHost && (long || !listenerReady || !listenerRegistered) {
            listenerFailures = 0
            startListener(session)
        }
        if long, let peer = session.peer {
            // The page's heartbeat crosses every 2 s. A link that stays silent now is dead.
            after(K.proofAfterReturn, session) { [weak self, weak peer] session in
                guard let self, let peer, session.peer === peer, peer.lastReceived < returned else { return }
                peer.kill()
                self.peerLost(session)
            }
        }
        if session.isLooking {
            session.stage = 0
            session.cooling = [:]
            session.retry?.cancel()
            session.retry = nil
            if long, let attempt = session.attempt {
                session.attempt = nil
                attempt.kill()
            }
            if !session.joined { startDeadline(session) }
            tryNext(session)
        }
    }
}
