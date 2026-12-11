import AppKit
import Foundation
import Observation

/// The app's whole state. The server owns timer truth: the readout ticks
/// locally from `startedAt`, and `GET /summary` decides every 60s whether a
/// timer is actually running.
@MainActor
@Observable
final class TimerModel: Optimistic {
    private(set) var summary: Summary?
    /// Nil until the first fetch; the row omits the number rather than
    /// showing a zero that would read as "earned nothing".
    private(set) var stats: Stats?
    /// The last fifteen names worked on, newest first, so a task from last
    /// week is still one click away. The running one is the
    /// readout, not a row, and is dropped here rather than at fetch time,
    /// since the readout reconciles more often than the list.
    var recent: [TaskName] {
        let running = running?.taskName.lowercased()
        return Array(taskNames.filter { $0.id != running }.prefix(Self.recentCount))
    }
    private static let recentCount = 15
    private var taskNames: [TaskName] = []
    private(set) var clients: [Client] = []
    private(set) var projects: [Project] = []
    private(set) var email: String?
    private(set) var isSignedIn = false
    private(set) var errorMessage: String?
    /// Why a preview build's launch sign-in failed; shown on the sign-in panel.
    private(set) var previewSignInError: String?
    /// Ticks once a second so the readout redraws.
    private(set) var now = Date()

    var draftTaskName = ""
    var draftProjectID: String?

    private let api: API
    private let auth: Auth
    private let tokens: TokenStore
    private let snapshots: SnapshotStore

    /// Device clock minus server clock, from the last reconcile. Applied to
    /// every calculation rather than to the stored dates, so a later poll
    /// can move it.
    private var skew: TimeInterval = 0
    private var ticker: Task<Void, Never>?
    private var poller: Task<Void, Never>?
    private var started = false
    @ObservationIgnored var inFlight: [String: Int] = [:]
    @ObservationIgnored var lanes: [String: Task<Void, Never>] = [:]
    /// Bumped by every prediction, so a fetch that began before one knows
    /// its answer is older than the screen.
    @ObservationIgnored private var predictions = 0

    init(api: API, auth: Auth, tokens: TokenStore, snapshots: SnapshotStore) {
        self.api = api
        self.auth = auth
        self.tokens = tokens
        self.snapshots = snapshots
    }

    // MARK: Derived

    var running: TimeEntry? { summary?.running }
    var isRunning: Bool { summary?.running != nil }

    var elapsedSeconds: Int {
        guard let running = summary?.running else { return 0 }
        return max(0, Int(now.addingTimeInterval(-skew).timeIntervalSince(running.startedAt)))
    }

    /// `/summary` already folded the running entry in as of the fetch, so
    /// the live count is added from `serverTime`, not from `startedAt`.
    var todaySeconds: Int {
        guard let summary else { return 0 }
        guard summary.running != nil else { return summary.todaySeconds }
        let sinceFetch = max(0, Int(now.addingTimeInterval(-skew).timeIntervalSince(summary.serverTime)))
        return summary.todaySeconds + sinceFetch
    }

    /// Text only. Whether a timer is running is the pip's to say, in both
    /// modes, which is why running-ness is not folded in here. Whole
    /// minutes, so the bar changes once a minute rather than every second.
    var menuBarTitle: String {
        let seconds = Prefs.shared.barReadout == .runningTimer && isRunning ? elapsedSeconds : todaySeconds
        return seconds < 60 ? "0m" : compact(seconds)
    }

    /// The running entry's project, or the draft's. Setting it reassigns the
    /// running entry or updates the draft.
    var projectID: String? {
        get { isRunning ? running?.projectId : draftProjectID }
        set {
            if isRunning {
                Task { await patch(.init(taskName: nil, projectId: newValue)) }
            } else {
                draftProjectID = newValue
            }
        }
    }

    var projectName: String {
        guard let id = projectID, let project = projects.first(where: { $0.id == id })
        else { return "No project" }
        return project.name
    }

    /// Project id → its client's color, the resolution `useProjectColors()`
    /// does on the web: its sub-client's when it sits under one, which has
    /// the client's when it has none. A project with no client has none.
    var projectColors: [String: String] {
        let byClient = Dictionary(
            clients.compactMap { c in c.color.map { (c.id, $0) } },
            uniquingKeysWith: { a, _ in a }
        )
        let bySubClient = Dictionary(
            clients.flatMap { c in
                c.subClients.compactMap { s in (s.color ?? c.color).map { (s.id, $0) } }
            },
            uniquingKeysWith: { a, _ in a }
        )
        return Dictionary(
            projects.compactMap { p in
                guard let hex = p.subClientId.flatMap({ bySubClient[$0] })
                    ?? p.clientId.flatMap({ byClient[$0] })
                else { return nil }
                return (p.id, hex)
            },
            uniquingKeysWith: { a, _ in a }
        )
    }

    // MARK: Lifecycle

    /// Idempotent: called from the label at launch and from the panel's
    /// content. Opening the panel refreshes through `panel(open:)`.
    func start() {
        guard !started else { return }
        started = true

        let snapshots = snapshots
        Task {
            await tokens.setOnChange { [weak self] session in
                // Here rather than in `signOut()`, so the sign-out a 401
                // makes takes the lists with it too. At once, not after the
                // hop: the next account must never paint them.
                if session == nil { snapshots.delete() }
                CrashReporting.setUser(id: session?.userID)
                Task { @MainActor in
                    self?.isSignedIn = session != nil
                    if session == nil { self?.forgetAccount() }
                    if session != nil { self?.previewSignInError = nil }
                    self?.email = session?.email
                }
            }
            if let account = Config.previewAccount {
                do {
                    try await auth.signIn(email: account.email, password: account.password)
                } catch {
                    previewSignInError = "Couldn’t sign in as \(account.email): \(error.localizedDescription) "
                        + "Re-run the PR's preview-db check, which seeds it; a PR with a migration "
                        + "only once it is ready-for-qa."
                }
            }
            if await tokens.isSignedIn {
                if let snapshot = snapshots.read() {
                    projects = snapshot.projects
                    clients = snapshot.clients
                    stats = snapshot.stats
                    taskNames = snapshot.taskNames
                }
                await refresh()
            }
        }

        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                await MainActor.run { self?.now = Date() }
            }
        }
        poller = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                guard let self, self.isSignedIn else { continue }
                await self.poll()
            }
        }
        // A laptop shut overnight would otherwise show a stale readout for up
        // to a minute at the moment it is most likely to be looked at.
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in await self?.poll() }
        }
    }

    /// Whether the panel is on screen, from `WindowObserver.panelWatch`.
    @ObservationIgnored private(set) var panelOpen = false

    /// Opening refreshes at once; closing stops the poll fetching what only
    /// the panel shows. `recent: false` on an open: the readout reconciles
    /// then, but a list of past names can wait for the poll or the next start
    /// or stop.
    func panel(open: Bool) {
        guard open != panelOpen else { return }
        panelOpen = open
        if open { Task { await refresh(recent: false) } }
    }

    /// The minute's reconcile. Closed, the panel shows nothing, so only the
    /// timer is fetched: the menu bar title is the timer, and one started on
    /// the web must still reach it. Open, everything the panel shows, so
    /// Earned moves with a running timer.
    func poll() async {
        await fetch(full: panelOpen, recent: true)
    }

    func message(for error: Error) -> String { userMessage(for: error) }

    /// `Optimistic` requires a bare `refresh()`.
    func refresh() async {
        await refresh(recent: true)
    }

    func refresh(recent: Bool) async {
        await fetch(full: true, recent: recent)
    }

    /// Every request at once, then one assignment, so the panel changes in
    /// one step and waits on the slowest request rather than their sum.
    private func fetch(full: Bool, recent: Bool, answered: Summary? = nil) async {
        guard await tokens.isSignedIn else { return }
        do {
            let fetchedAt = Date()
            let generation = predictions
            let api = api
            async let summaryResult = answered == nil ? api.summary() : answered!
            guard full else {
                let summary = try await summaryResult
                guard generation == predictions, inFlight["timer", default: 0] == 0 else { return }
                accept(summary, fetchedAt: fetchedAt)
                return
            }
            // `try?`: a secondary failing keeps the value it had, hiding one
            // number or list rather than surfacing an error over a working
            // timer. Every refresh, so a project added, renamed or archived
            // on the web reaches the panel on its next open.
            async let projectsResult = try? api.projects()
            async let clientsResult = try? api.clients()
            async let statsResult = try? api.stats()
            // One more than is shown, so dropping the running name still
            // leaves five.
            async let taskNamesResult = recent ? try? api.taskNames(limit: Self.recentCount + 1) : nil
            let (summary, projects, clients, stats, taskNames) = try await (
                summaryResult, projectsResult, clientsResult, statsResult, taskNamesResult
            )
            // A sign-out while this was in flight: its lists are no one's now.
            guard await tokens.isSignedIn,
                  generation == predictions, inFlight["timer", default: 0] == 0
            else { return }
            accept(summary, fetchedAt: fetchedAt)
            if let projects {
                self.projects = projects
                // A draft project archived on the web would read "No project"
                // yet still be sent on start, so the draft drops it too.
                if let id = draftProjectID, !projects.contains(where: { $0.id == id }) {
                    draftProjectID = nil
                }
            }
            if let clients { self.clients = clients }
            if let stats { self.stats = stats }
            if let taskNames { self.taskNames = taskNames }
            snapshots.write(Snapshot(
                version: snapshots.version,
                projects: self.projects,
                clients: self.clients,
                stats: self.stats,
                taskNames: self.taskNames
            ))
        } catch let error as APIError where error.isUnauthorized {
            await tokens.signOut()
        } catch let error as URLError where error.code == .cancelled {
            // A request we abandoned throws `URLError(.cancelled)`, not
            // `CancellationError`, and its description is the bare word
            // "cancelled" — never the user's business.
        } catch is CancellationError {
        } catch {
            errorMessage = userMessage(for: error)
        }
    }

    /// The server's timer. A press that landed while the fetch was in
    /// flight is guarded against by the caller; its own refresh follows.
    private func accept(_ summary: Summary, fetchedAt: Date) {
        skew = fetchedAt.timeIntervalSince(summary.serverTime)
        self.summary = summary
        errorMessage = nil
    }

    // MARK: Actions

    func toggle() async {
        errorMessage = nil
        if isRunning {
            await stop()
        } else {
            let name = draftTaskName.trimmingCharacters(in: .whitespacesAndNewlines)
            let draft = draftTaskName
            await begin(taskName: name, projectId: draftProjectID) {
                self.draftTaskName = ""
                return { self.draftTaskName = draft }
            }
        }
    }

    /// Start fresh work under a name used before, on the project it was last
    /// used on — the same start the Start button makes.
    ///
    /// **Says so rather than doing nothing while a timer runs.** One running
    /// timer is the database's invariant, and a row that highlights and takes
    /// focus but silently ignores a click reads as broken. The message is the
    /// same fact the 409 carries.
    func resume(_ name: TaskName) async {
        guard !isRunning else {
            errorMessage = "A timer is already running. Stop it before starting another."
            return
        }
        errorMessage = nil
        await begin(taskName: name.taskName, projectId: name.projectId)
    }

    func rename(to name: String) async {
        guard isRunning else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed != running?.taskName else { return }
        await patch(.init(taskName: trimmed, projectId: nil))
    }

    /// Every timer press shares the `timer` scope: they all change the one
    /// running entry, so the latest of them wins.
    private func begin(
        taskName: String,
        projectId: String?,
        alongside: () -> (() -> Void) = { {} }
    ) async {
        let id = uuidv7()
        let api = api
        // Shown from the press; the server's own `startedAt` replaces it on
        // the refresh that follows.
        let entry = TimeEntry(
            id: id,
            projectId: projectId,
            taskName: taskName,
            startedAt: Date().addingTimeInterval(-skew),
            endedAt: nil,
            isBillable: projects.first { $0.id == projectId }?.isBillableDefault ?? true,
            rateOverride: nil,
            durationSeconds: nil,
            durationOk: true,
            invoiceId: nil
        )
        await press("timer") {
            let undoSummary = show(running: entry)
            let undoAlongside = alongside()
            return {
                undoSummary()
                undoAlongside()
            }
        } perform: {
            try await api.startTimer(id: id, taskName: taskName, projectId: projectId)
        } settle: { await self.settle($0) }
    }

    private func stop() async {
        let api = api
        await press("timer") {
            show(running: nil)
        } perform: {
            try await api.stopTimer()
        } settle: { await self.settle($0) }
    }

    /// The refetch after a start or stop, less the summary it answered with.
    private func settle(_ pressed: API.Pressed) async {
        await fetch(full: true, recent: true, answered: pressed.included.summary)
    }

    private func patch(_ update: API.UpdateTimer) async {
        guard let current = running else { return }
        let api = api
        var changed = current
        changed.projectId = update.projectId ?? current.projectId
        changed.taskName = update.taskName ?? current.taskName
        await press("timer") {
            show(running: changed)
        } perform: {
            try await api.updateTimer(update)
        }
    }

    /// Replaces the running entry in the summary and returns how to put it
    /// back. Today's total freezes at its live value, so the readout neither
    /// jumps nor double counts.
    private func show(running: TimeEntry?) -> () -> Void {
        let before = summary
        predictions += 1
        summary = Summary(
            running: running,
            todaySeconds: todaySeconds,
            weekSeconds: summary?.weekSeconds ?? 0,
            serverTime: Date().addingTimeInterval(-skew)
        )
        return { self.summary = before }
    }

    func report(_ reason: String) {
        errorMessage = reason
    }

    // MARK: Auth

    func requestLink(email: String) async throws {
        try await api.requestCode(email: email)
    }

    func signIn(withCode code: String, email: String) async throws {
        try await auth.signIn(withCode: code, email: email)
        await refresh()
    }

    func signOut() async {
        await tokens.signOut()
        forgetAccount()
    }

    /// Drops what the signed-out account showed, on every way out: a 401 as
    /// well as the button, so the next account never paints it (FR-009).
    private func forgetAccount() {
        summary = nil
        stats = nil
        taskNames = []
        projects = []
        clients = []
    }
}

/// `H:MM:SS`, matching `formatClock` in `@stint/core`.
func format(_ seconds: Int) -> String {
    let s = max(0, seconds)
    return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
}

/// `3h 12m`, matching `formatCompact` in `@stint/core`.
func compact(_ seconds: Int) -> String {
    let s = max(0, seconds)
    let h = s / 3600, m = (s % 3600) / 60
    if h == 0 && m == 0 { return "\(s)s" }
    if h == 0 { return "\(m)m" }
    return m == 0 ? "\(h)h" : "\(h)h \(m)m"
}

/// `$1,462.50`, matching `money()` on the web — `en_US` regardless of the
/// device locale, so the same figure never reads `1.462,50 $` in one app.
func money(_ amount: Double, code: String) -> String {
    let f = NumberFormatter()
    f.numberStyle = .currency
    f.locale = Locale(identifier: "en_US")
    f.currencyCode = code
    return f.string(from: NSNumber(value: amount)) ?? "\(amount)"
}
