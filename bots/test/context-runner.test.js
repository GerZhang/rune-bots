const test = require("node:test");
const assert = require("node:assert/strict");
const { tick, status } = require("../context-runner");

// Doubles for the not-yet-written policy and ledger modules. They implement the contracted shapes with the
// simplest faithful rules: threshold is a percentage of the window (or an absolute cap when the limit is 0,
// which is the case the old loop never compacted), compaction needs 60 s of observed idleness, failures back
// off linearly, and a fresh chat is suggested at 90% of the window. The runner must not hard-code any of this.

const POLICY_DEFAULTS = { percent: 0.5, absolute: 400, minIdleS: 60, freshPercent: 0.9 };

function policyThreshold(limit, settings) {
	const merged = { ...POLICY_DEFAULTS, ...(settings || {}) };
	if (typeof limit === "number" && limit > 0) {
		return Math.floor(limit * merged.percent);
	}
	return merged.absolute;
}

function makePolicy(overrides) {
	const policy = {
		DEFAULTS: { ...POLICY_DEFAULTS },
		threshold(limit, settings) {
			return policyThreshold(limit, settings);
		},
		initialState() {
			return { failures: 0, lastError: undefined, nextTryAt: 0, lastOkAt: 0, compactions: 0 };
		},
		decide(input) {
			const threshold = policyThreshold(input.limit, input.settings);
			if (input.busy) {
				return { action: "wait", reason: "busy", threshold };
			}
			if (input.used < threshold) {
				return { action: "wait", reason: "below-threshold", threshold };
			}
			const state = input.state || {};
			if (typeof state.nextTryAt === "number" && input.now < state.nextTryAt) {
				return { action: "wait", reason: "backoff", threshold };
			}
			if (input.idleS < POLICY_DEFAULTS.minIdleS) {
				return { action: "wait", reason: "not-idle", threshold };
			}
			return { action: "compact", reason: "threshold", threshold };
		},
		recordFailure(state, { now, error }) {
			const failures = (state && typeof state.failures === "number" ? state.failures : 0) + 1;
			return { ...state, failures, lastError: error, nextTryAt: now + 60 * failures };
		},
		recordSuccess(state, { now }) {
			return {
				...state,
				failures: 0,
				lastError: undefined,
				nextTryAt: 0,
				lastOkAt: now,
				compactions: (state && typeof state.compactions === "number" ? state.compactions : 0) + 1,
			};
		},
		shouldSuggestFresh(state, { used, limit }) {
			const baseLimit = typeof limit === "number" && limit > 0 ? limit : Math.floor(policyThreshold(0, undefined) / POLICY_DEFAULTS.percent);
			return used >= Math.floor(baseLimit * POLICY_DEFAULTS.freshPercent);
		},
	};
	if (overrides) {
		Object.assign(policy, overrides);
	}
	return policy;
}

function makeLedger() {
	return {
		record(ledger, sessionId, entry) {
			const current = ledger || {};
			const previous = current[sessionId];
			let event;
			if (previous && typeof previous.used === "number" && previous.used > 0 && entry.used <= Math.floor(previous.used / 2)) {
				event = { kind: "compacted", from: previous.used, to: entry.used };
			}
			const nextEntry = {
				used: entry.used,
				limit: entry.limit,
				at: entry.at,
				compactions: previous && typeof previous.compactions === "number" ? previous.compactions : 0,
			};
			return { ledger: { ...current, [sessionId]: nextEntry }, event };
		},
		markCompacted(ledger, sessionId, { at, usedAfter }) {
			const current = ledger || {};
			const previous = current[sessionId] || {};
			return {
				...current,
				[sessionId]: {
					...previous,
					used: usedAfter,
					at,
					compactions: (typeof previous.compactions === "number" ? previous.compactions : 0) + 1,
				},
			};
		},
		stats(ledger, sessionId) {
			const found = ledger ? ledger[sessionId] : undefined;
			return {
				used: found ? found.used : 0,
				compactions: found && typeof found.compactions === "number" ? found.compactions : 0,
			};
		},
	};
}

// A tiny fake host: sessions are mutable records, compact() simulates the host shrinking the session (or
// failing/throwing per compactBehavior), and nowSec is the clock the test advances between ticks.
function makeWorld(options) {
	const opts = options || {};
	const world = {
		sessions: new Map(),
		events: [],
		compactCalls: [],
		compactBehavior: opts.compactBehavior || {},
		nowSec: typeof opts.nowSec === "number" ? opts.nowSec : 1000,
	};
	const policy = opts.policy || makePolicy();
	const ledger = opts.ledger || makeLedger();
	world.io = {
		bots: [],
		getSession(id) {
			return world.sessions.get(id) ?? null;
		},
		contextOf(session) {
			if (session.throwOnRead) {
				throw new Error("read boom");
			}
			return [session.used, session.limit];
		},
		async compact(sessionId) {
			world.compactCalls.push(sessionId);
			const behavior = world.compactBehavior[sessionId];
			if (typeof behavior === "function") {
				return behavior(world.sessions.get(sessionId), sessionId);
			}
			if (behavior && behavior.throwError) {
				throw behavior.throwError instanceof Error ? behavior.throwError : new Error(behavior.throwError);
			}
			if (behavior && behavior.error) {
				return behavior.error;
			}
			const session = world.sessions.get(sessionId);
			if (session) {
				session.used = behavior && typeof behavior.usedAfter === "number" ? behavior.usedAfter : 200;
			}
			return undefined;
		},
		now() {
			return world.nowSec;
		},
		settings: opts.settings || {},
		policy,
		ledger,
		onEvent(evt) {
			world.events.push(evt);
		},
	};
	world.addBot = function addBot(botId, sessionId, props) {
		const session = { used: 600, limit: 1000, busy: false, ...(props || {}) };
		world.sessions.set(sessionId, session);
		world.io.bots.push({ id: botId, sessionId });
		return session;
	};
	return world;
}

function emptyState() {
	return { policyBySession: {}, ledger: {}, lastActivity: {} };
}

test("compacta al llegar al umbral", async () => {
	const policy = makePolicy();
	const recordSuccessCalls = [];
	const baseRecordSuccess = policy.recordSuccess;
	policy.recordSuccess = function recordSuccess(state, opts) {
		recordSuccessCalls.push({ state, opts });
		return baseRecordSuccess(state, opts);
	};
	const world = makeWorld({ policy });
	const session = world.addBot("b1", "s1", { used: 499, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1060;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, []);
	// Reaching the threshold with a changed used value resets idleness in this same tick, so still no compaction.
	session.used = 500;
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, []);
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	// The host only queues the fold: nothing counts as a success until a later reading shows it landed.
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 500, reason: "threshold" },
	]);
	assert.deepEqual(recordSuccessCalls, []);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1180, usedBefore: 500, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 0);
	assert.equal(st.policyBySession.s1.lastOkAt, 0);
	assert.equal(st.lastActivity.s1.lastUsed, 500);
	// Before the next model call the queued fold lands and the reading drops; only now is success recorded, once, with the real after-size.
	session.used = 200;
	world.nowSec = 1240;
	st = await tick(world.io, st);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 500, reason: "threshold" },
		{ kind: "compacted", botId: "b1", sessionId: "s1", usedBefore: 500, usedAfter: 200, reason: "threshold" },
	]);
	assert.equal(recordSuccessCalls.length, 1);
	assert.deepEqual(recordSuccessCalls[0].opts, { now: 1240, usedBefore: 500, usedAfter: 200 });
	assert.equal(recordSuccessCalls[0].state.pendingFold, undefined);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
	assert.equal(st.policyBySession.s1.compactions, 1);
	assert.equal(st.policyBySession.s1.lastOkAt, 1240);
	assert.equal(st.lastActivity.s1.lastUsed, 200);
});

test("en cola no vuelve a pedir compactar con el mismo used", async () => {
	const world = makeWorld({ compactBehavior: { s1: () => undefined } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
	]);
	// The queued fold has not landed yet (same reading): later ticks neither decide nor ask again.
	world.nowSec = 1180;
	st = await tick(world.io, st);
	world.nowSec = 1240;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.equal(world.events.length, 1);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1120, usedBefore: 600, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 0);
	assert.equal(st.lastActivity.s1.suggestFresh, false);
});

test("aterrizaje por evento del ledger emite compacted sin llamar markCompacted", async () => {
	const ledger = makeLedger();
	const markCompactedCalls = [];
	const baseMarkCompacted = ledger.markCompacted;
	ledger.markCompacted = function markCompacted(ledgerState, sessionId, opts) {
		markCompactedCalls.push({ sessionId, opts });
		return baseMarkCompacted(ledgerState, sessionId, opts);
	};
	const policy = makePolicy();
	const recordSuccessCalls = [];
	const baseRecordSuccess = policy.recordSuccess;
	policy.recordSuccess = function recordSuccess(state, opts) {
		recordSuccessCalls.push({ state, opts });
		return baseRecordSuccess(state, opts);
	};
	const world = makeWorld({ policy, ledger, compactBehavior: { s1: () => undefined } });
	const session = world.addBot("b1", "s1", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
	]);
	// The ledger sees the drop (600 -> 200, at most half) and reports the fold itself.
	session.used = 200;
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(markCompactedCalls, []);
	assert.equal(recordSuccessCalls.length, 1);
	assert.deepEqual(recordSuccessCalls[0].opts, { now: 1180, usedBefore: 600, usedAfter: 200 });
	assert.equal(recordSuccessCalls[0].state.pendingFold, undefined);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
		{ kind: "compacted", botId: "b1", sessionId: "s1", usedBefore: 600, usedAfter: 200, reason: "threshold" },
	]);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
	assert.equal(st.policyBySession.s1.compactions, 1);
});

test("pendingFold caducado pasadas las 6 h se olvida", async () => {
	const world = makeWorld({ compactBehavior: { s1: () => undefined } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1120, usedBefore: 600, reason: "threshold" });
	// Exactly 6 h later it is still held (the limit is strictly past 6 h).
	world.nowSec = 1120 + 6 * 3600;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1120, usedBefore: 600, reason: "threshold" });
	// One second past that the request is forgotten, without asking again on that same tick.
	world.nowSec = 1120 + 6 * 3600 + 1;
	st = await tick(world.io, st);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.equal(world.events.length, 1);
	// From then on a later tick may ask again.
	world.nowSec = 1120 + 6 * 3600 + 61;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1", "s1"]);
	assert.deepEqual(world.events[1], { kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" });
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1120 + 6 * 3600 + 61, usedBefore: 600, reason: "threshold" });
});

test("fallo con backoff: el error queda registrado y no reintenta antes de nextTryAt", async () => {
	const world = makeWorld({ compactBehavior: { s1: { error: "404 compact not served" } } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-failed", botId: "b1", sessionId: "s1", error: "404 compact not served", failures: 1 },
	]);
	assert.equal(st.policyBySession.s1.failures, 1);
	assert.equal(st.policyBySession.s1.lastError, "404 compact not served");
	assert.equal(st.policyBySession.s1.nextTryAt, 1180);
	// Inside the backoff window the policy waits, so the (still failing) endpoint is not hammered every tick.
	world.nowSec = 1150;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.equal(world.events.length, 1);
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1", "s1"]);
	assert.equal(st.policyBySession.s1.failures, 2);
	assert.equal(st.policyBySession.s1.nextTryAt, 1300);
	assert.deepEqual(world.events[1], { kind: "compact-failed", botId: "b1", sessionId: "s1", error: "404 compact not served", failures: 2 });
});

test("una excepción de compact cuenta como fallo y no rompe el tick", async () => {
	const world = makeWorld({ compactBehavior: { s1: { throwError: new Error("network down") } } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-failed", botId: "b1", sessionId: "s1", error: "network down", failures: 1 },
	]);
	assert.equal(st.policyBySession.s1.failures, 1);
	assert.equal(st.policyBySession.s1.lastError, "network down");
});

test("una sola compactación por tick", async () => {
	const world = makeWorld({ compactBehavior: { s1: { usedAfter: 200 }, s2: { usedAfter: 250 } } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	world.addBot("b2", "s2", { used: 700, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	// Both sessions are due, but only the first expensive request goes out in this tick; it is only queued.
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
	]);
	assert.equal(st.policyBySession.s2.compactions, 0);
	assert.equal(st.policyBySession.s2.pendingFold, undefined);
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1", "s2"]);
	// s1 lands on this tick (its reading dropped), and that landing does not spend the one request: s2 only queues now, so it is not a success yet.
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
		{ kind: "compacted", botId: "b1", sessionId: "s1", usedBefore: 600, usedAfter: 200, reason: "threshold" },
		{ kind: "compact-queued", botId: "b2", sessionId: "s2", usedBefore: 700, reason: "threshold" },
	]);
	assert.equal(st.policyBySession.s1.compactions, 1);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
	assert.equal(st.policyBySession.s2.compactions, 0);
	assert.deepEqual(st.policyBySession.s2.pendingFold, { at: 1180, usedBefore: 700, reason: "threshold" });
	world.nowSec = 1240;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1", "s2"]);
	assert.deepEqual(world.events[3], { kind: "compacted", botId: "b2", sessionId: "s2", usedBefore: 700, usedAfter: 250, reason: "threshold" });
	assert.equal(st.policyBySession.s2.compactions, 1);
	assert.equal(st.policyBySession.s2.pendingFold, undefined);
});

test("suggest-fresh una vez hasta que vuelve a false", async () => {
	const policy = makePolicy({
		decide() {
			return { action: "wait", reason: "test-wait", threshold: 500 };
		},
		shouldSuggestFresh(state, input) {
			return input.limit > 0 && input.used >= Math.floor(input.limit * 0.9);
		},
	});
	const world = makeWorld({ policy });
	const session = world.addBot("b1", "s1", { used: 950, limit: 1000 });
	const suggests = () => world.events.filter((evt) => evt.kind === "suggest-fresh");
	let st = emptyState();
	st = await tick(world.io, st);
	assert.equal(suggests().length, 1);
	world.nowSec = 1030;
	st = await tick(world.io, st);
	assert.equal(suggests().length, 1);
	// Dropping below the fresh line resets the latch (the host-compacted event this also causes is ignored here).
	session.used = 100;
	world.nowSec = 1060;
	st = await tick(world.io, st);
	assert.equal(suggests().length, 1);
	session.used = 950;
	world.nowSec = 1090;
	st = await tick(world.io, st);
	assert.equal(suggests().length, 2);
	assert.deepEqual(suggests(), [
		{ kind: "suggest-fresh", botId: "b1", sessionId: "s1" },
		{ kind: "suggest-fresh", botId: "b1", sessionId: "s1" },
	]);
	assert.deepEqual(world.compactCalls, []);
});

test("sesión busy no compacta", async () => {
	const world = makeWorld();
	world.addBot("b1", "s1", { used: 600, limit: 1000, busy: true });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, []);
	// Busy ticks keep refreshing the activity stamp, so compaction waits for real idleness after the turn ends.
	world.sessions.get("s1").busy = false;
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
	]);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1180, usedBefore: 600, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 0);
	// The queued fold lands once the reading drops; only then is it counted.
	world.sessions.get("s1").used = 200;
	world.nowSec = 1240;
	st = await tick(world.io, st);
	assert.deepEqual(world.events[1], { kind: "compacted", botId: "b1", sessionId: "s1", usedBefore: 600, usedAfter: 200, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 1);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
});

test("io.activityAt manda sobre el reloj propio para idleS", async () => {
	const policy = makePolicy();
	const idleValues = [];
	const baseDecide = policy.decide;
	policy.decide = function decide(input) {
		idleValues.push(input.idleS);
		return baseDecide(input);
	};
	const world = makeWorld({ policy, compactBehavior: { s1: () => undefined } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	world.io.activityAt = () => 990;
	world.nowSec = 1000;
	// The runner's own stamp alone (seeded at 100) would look long-idle...
	let st = {
		policyBySession: {},
		ledger: {},
		lastActivity: { s1: { at: 100, lastUsed: 600, suggestFresh: false } },
	};
	st = await tick(world.io, st);
	// ...but the host says the session ran 10 s ago, so the policy waits instead of compacting.
	assert.deepEqual(idleValues, [10]);
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, []);
	assert.equal(st.lastActivity.s1.at, 990);
	world.nowSec = 1060;
	st = await tick(world.io, st);
	assert.deepEqual(idleValues, [10, 70]);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 600, reason: "threshold" },
	]);
});

test("host-compacted se reenvía desde el ledger sin lanzar compact", async () => {
	const world = makeWorld();
	const session = world.addBot("b1", "s1", { used: 800, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	// The host folded the session on its own between ticks; the ledger notices the drop.
	session.used = 300;
	world.nowSec = 1030;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, [
		{ kind: "host-compacted", botId: "b1", sessionId: "s1", from: 800, to: 300 },
	]);
});

test("host-compacted sin pending limpia failures, lastError, nextTryAt y refoldFloor", async () => {
	const world = makeWorld();
	world.addBot("b1", "s1", { used: 300, limit: 1000 });
	const st = {
		policyBySession: { s1: { failures: 3, lastError: "boom", nextTryAt: 9999, lastOkAt: 900, compactions: 2, refoldFloor: 950 } },
		ledger: { s1: { used: 800, limit: 1000, at: 1000, compactions: 0 } },
		lastActivity: { s1: { at: 1000, lastUsed: 800, suggestFresh: false } },
	};
	world.nowSec = 1030;
	const next = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, [
		{ kind: "host-compacted", botId: "b1", sessionId: "s1", from: 800, to: 300 },
	]);
	assert.equal(next.policyBySession.s1.refoldFloor, 0);
	assert.equal(next.policyBySession.s1.failures, 0);
	assert.equal(next.policyBySession.s1.lastError, "");
	assert.equal(next.policyBySession.s1.nextTryAt, 0);
	assert.equal(next.policyBySession.s1.compactions, 2);
	assert.equal(next.policyBySession.s1.lastOkAt, 900);
});

test("una sesión que lanza al leer no para el resto", async () => {
	const world = makeWorld();
	world.addBot("b1", "s1", { used: 600, limit: 1000, throwOnRead: true });
	world.addBot("b2", "s2", { used: 600, limit: 1000 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s2"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b2", sessionId: "s2", usedBefore: 600, reason: "threshold" },
	]);
	assert.equal(st.policyBySession.s1, undefined);
	assert.equal(st.lastActivity.s1, undefined);
	// The rest of the fleet not only queues but also lands, while the unreadable session stays skipped.
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.events[1], { kind: "compacted", botId: "b2", sessionId: "s2", usedBefore: 600, usedAfter: 200, reason: "threshold" });
	assert.equal(st.policyBySession.s2.compactions, 1);
	assert.equal(st.policyBySession.s2.pendingFold, undefined);
	assert.equal(st.policyBySession.s1, undefined);
	assert.equal(st.lastActivity.s1, undefined);
});

test("con limit 0 compacta por el umbral absoluto del policy", async () => {
	// The old loop required limit > 0 and never compacted such sessions; the runner must delegate instead.
	const world = makeWorld({ compactBehavior: { s1: { usedAfter: 100 } } });
	world.addBot("b1", "s1", { used: 450, limit: 0 });
	let st = emptyState();
	st = await tick(world.io, st);
	world.nowSec = 1120;
	st = await tick(world.io, st);
	assert.deepEqual(world.compactCalls, ["s1"]);
	assert.deepEqual(world.events, [
		{ kind: "compact-queued", botId: "b1", sessionId: "s1", usedBefore: 450, reason: "threshold" },
	]);
	assert.deepEqual(st.policyBySession.s1.pendingFold, { at: 1120, usedBefore: 450, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 0);
	// It lands on the next tick, when the reading has dropped to the after-size.
	world.nowSec = 1180;
	st = await tick(world.io, st);
	assert.deepEqual(world.events[1], { kind: "compacted", botId: "b1", sessionId: "s1", usedBefore: 450, usedAfter: 100, reason: "threshold" });
	assert.equal(st.policyBySession.s1.compactions, 1);
	assert.equal(st.policyBySession.s1.pendingFold, undefined);
});

test("status refleja el estado del policy y deriva refold/suggestFresh", () => {
	const policy = makePolicy();
	const state = { failures: 2, lastError: "404 gone", nextTryAt: 1300, lastOkAt: 900, compactions: 3 };
	const st = { policyBySession: { s1: state }, ledger: {}, lastActivity: {} };
	assert.deepEqual(status(st, "s1", policy, { percent: 0.5 }, 950, 1000), {
		threshold: 500,
		failures: 2,
		lastError: "404 gone",
		nextTryAt: 1300,
		lastOkAt: 900,
		compactions: 3,
		refold: false,
		pending: false,
		suggestFresh: true,
	});
	// refold is true only while a refold floor holds the next fold back.
	const held = { policyBySession: { s1: { ...state, refoldFloor: 980 } }, ledger: {}, lastActivity: {} };
	assert.equal(status(held, "s1", policy, { percent: 0.5 }, 950, 1000).refold, true);
	assert.deepEqual(status(emptyState(), "missing", policy, {}, 0, 0), {
		threshold: 400,
		failures: 0,
		lastError: undefined,
		nextTryAt: 0,
		lastOkAt: 0,
		compactions: 0,
		refold: false,
		pending: false,
		suggestFresh: false,
	});
});

test("status marca pending y apaga suggestFresh mientras hay pendingFold", () => {
	const policy = makePolicy();
	const state = { failures: 1, lastError: "404 gone", nextTryAt: 1300, lastOkAt: 900, compactions: 3 };
	const sinPending = { policyBySession: { s1: state }, ledger: {}, lastActivity: {} };
	assert.equal(status(sinPending, "s1", policy, {}, 950, 1000).pending, false);
	assert.equal(status(sinPending, "s1", policy, {}, 950, 1000).suggestFresh, true);
	const conPending = { policyBySession: { s1: { ...state, pendingFold: { at: 1200, usedBefore: 950, reason: "threshold" } } }, ledger: {}, lastActivity: {} };
	assert.deepEqual(status(conPending, "s1", policy, {}, 950, 1000), {
		threshold: 500,
		failures: 1,
		lastError: "404 gone",
		nextTryAt: 1300,
		lastOkAt: 900,
		compactions: 3,
		refold: false,
		pending: true,
		suggestFresh: false,
	});
});

test("tick no muta el estado de entrada", async () => {
	const world = makeWorld({ nowSec: 1000, compactBehavior: { s1: { error: "boom" } } });
	world.addBot("b1", "s1", { used: 600, limit: 1000 });
	const policyState = { failures: 1, lastError: "previous", nextTryAt: 0, lastOkAt: 0, compactions: 0 };
	const st = {
		policyBySession: { s1: policyState },
		ledger: {},
		lastActivity: { s1: { at: 940, lastUsed: 600, suggestFresh: false } },
	};
	const next = await tick(world.io, st);
	assert.notEqual(next, st);
	assert.notEqual(next.policyBySession, st.policyBySession);
	assert.notEqual(next.lastActivity, st.lastActivity);
	assert.equal(st.policyBySession.s1, policyState);
	assert.deepEqual(st.policyBySession.s1, { failures: 1, lastError: "previous", nextTryAt: 0, lastOkAt: 0, compactions: 0 });
	assert.deepEqual(st.lastActivity.s1, { at: 940, lastUsed: 600, suggestFresh: false });
	assert.equal(next.policyBySession.s1.failures, 2);
});

test("ignora bots sin sessionId o con sesión inexistente", async () => {
	const world = makeWorld();
	world.io.bots.push({ id: "b0" });
	world.io.bots.push({ id: "b1", sessionId: "missing" });
	const st = await tick(world.io, emptyState());
	assert.deepEqual(world.compactCalls, []);
	assert.deepEqual(world.events, []);
	assert.deepEqual(st.policyBySession, {});
	assert.deepEqual(st.lastActivity, {});
});
