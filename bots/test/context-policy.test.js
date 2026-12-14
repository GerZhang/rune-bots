const { test } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../context-policy");

function stateWith(patch) {
	return { ...P.initialState(), ...patch };
}

// A decide() call with quiet defaults, so each test only states what it varies.
function check(patch) {
	return P.decide({
		used: 0,
		limit: 400000,
		busy: false,
		idleS: 0,
		now: 0,
		state: P.initialState(),
		settings: undefined,
		...patch,
	});
}

test("exports exactly the documented API", () => {
	assert.deepEqual(Object.keys(P).sort(), [
		"DEFAULTS",
		"decide",
		"initialState",
		"recordFailure",
		"recordSuccess",
		"shouldSuggestFresh",
		"threshold",
	]);
});

test("DEFAULTS match the documented values", () => {
	assert.deepEqual(P.DEFAULTS, {
		compactAt: 200000,
		ratio: 0.5,
		idleCompactAt: 100000,
		idleAfterS: 3000,
		fallbackLimit: 128000,
		backoffS: [60, 300, 900],
		refoldGrowth: 20000,
		minDropRatio: 0.9,
	});
});

test("initialState is the documented shape and a fresh object each time", () => {
	const expected = {
		lastOkAt: 0,
		lastTryAt: 0,
		failures: 0,
		nextTryAt: 0,
		lastError: "",
		refoldFloor: 0,
		compactions: 0,
	};
	assert.deepEqual(P.initialState(), expected);
	const a = P.initialState();
	const b = P.initialState();
	assert.notStrictEqual(a, b);
	a.failures = 9;
	assert.deepEqual(b, expected);
});

test("threshold with a known window is the lower of the fixed cap and half the window", () => {
	assert.equal(P.threshold(400000), 200000);
	assert.equal(P.threshold(1000000), 200000);
	assert.equal(P.threshold(200000), 100000);
	assert.equal(P.threshold(300000), 150000);
});

test("threshold with an unknown window lets the fixed cap rule", () => {
	assert.equal(P.threshold(0), 200000);
	assert.equal(P.threshold(0, undefined), 200000);
	assert.equal(P.threshold(NaN), 200000);
	assert.equal(P.threshold(-1000), 200000);
	assert.equal(P.threshold("400000"), 200000);
	assert.equal(P.threshold(undefined), 200000);
	assert.equal(P.threshold(0, { fallbackLimit: 100000 }), 200000);
});

test("threshold with compactAt model always uses the ratio", () => {
	assert.equal(P.threshold(400000, { compactAt: "model" }), 200000);
	assert.equal(P.threshold(1000000, { compactAt: "model" }), 500000);
	assert.equal(P.threshold(0, { compactAt: "model" }), 64000);
	assert.equal(P.threshold(Infinity, { compactAt: "model" }), 64000);
	assert.equal(P.threshold(0, { compactAt: "model", fallbackLimit: 100000 }), 50000);
	assert.equal(P.threshold(100001, { compactAt: "model" }), 50000);
});

test("threshold honours custom compactAt and ratio", () => {
	assert.equal(P.threshold(1000000, { compactAt: 50000 }), 50000);
	assert.equal(P.threshold(80000, { compactAt: 50000 }), 40000);
	assert.equal(P.threshold(200000, { ratio: 0.25 }), 50000);
	assert.equal(P.threshold(200000, { compactAt: "model", ratio: 0.25 }), 50000);
});

test("threshold treats invalid numeric settings as 0", () => {
	assert.equal(P.threshold(400000, { ratio: NaN }), 0);
	assert.equal(P.threshold(400000, { compactAt: -5 }), 0);
});

test("decide: busy wins over unknown, backoff, refold and threshold", () => {
	const state = stateWith({ nextTryAt: 999999, refoldFloor: 9999999 });
	assert.deepEqual(check({ busy: true, used: 999999, idleS: 99999, now: 0, state: state }), {
		action: "wait",
		reason: "busy",
		threshold: 200000,
	});
	assert.equal(check({ busy: true, used: 0 }).reason, "busy");
});

test("decide: unknown usage waits, and wins over backoff", () => {
	assert.deepEqual(check({ used: 0 }), { action: "wait", reason: "unknown", threshold: 200000 });
	assert.equal(check({ used: NaN }).reason, "unknown");
	assert.equal(check({ used: -10 }).reason, "unknown");
	assert.equal(check({ used: "lots" }).reason, "unknown");
	assert.equal(check({ used: Infinity }).reason, "unknown");
	assert.equal(check({ used: 0, now: 100, state: stateWith({ nextTryAt: 500 }) }).reason, "unknown");
});

test("decide: backoff waits until nextTryAt, then releases", () => {
	const state = stateWith({ nextTryAt: 500 });
	assert.deepEqual(check({ used: 999999, now: 100, state: state }), {
		action: "wait",
		reason: "backoff",
		threshold: 200000,
	});
	assert.equal(check({ used: 999999, now: NaN, state: state }).reason, "backoff");
	assert.deepEqual(check({ used: 250000, now: 500, state: state }), {
		action: "compact",
		reason: "threshold",
		threshold: 200000,
	});
});

test("decide: backoff wins over refold", () => {
	const state = stateWith({ nextTryAt: 500, refoldFloor: 9999999 });
	assert.equal(check({ used: 100000, now: 100, state: state }).reason, "backoff");
});

test("decide: refold floor blocks the fold until usage reaches it", () => {
	const state = stateWith({ refoldFloor: 250000 });
	assert.deepEqual(check({ used: 240000, state: state }), {
		action: "wait",
		reason: "refold",
		threshold: 200000,
	});
	assert.equal(check({ used: 249999, state: state }).reason, "refold");
	assert.deepEqual(check({ used: 250000, state: state }), {
		action: "compact",
		reason: "threshold",
		threshold: 200000,
	});
});

test("decide: refold wins over idle", () => {
	const state = stateWith({ refoldFloor: 160000 });
	assert.equal(check({ used: 150000, idleS: 10000, state: state }).reason, "refold");
});

test("decide: reaching the threshold compacts, just below it waits", () => {
	assert.deepEqual(check({ used: 200000 }), { action: "compact", reason: "threshold", threshold: 200000 });
	assert.deepEqual(check({ used: 200001 }), { action: "compact", reason: "threshold", threshold: 200000 });
	assert.deepEqual(check({ used: 199999 }), { action: "wait", reason: "below", threshold: 200000 });
	assert.deepEqual(check({ used: 1 }), { action: "wait", reason: "below", threshold: 200000 });
});

test("decide: threshold wins over idle when both apply", () => {
	assert.equal(check({ used: 250000, idleS: 10000 }).reason, "threshold");
});

test("decide: idle fold needs both the idle time and the idle size", () => {
	assert.deepEqual(check({ used: 100000, idleS: 3000 }), { action: "compact", reason: "idle", threshold: 200000 });
	assert.equal(check({ used: 100000, idleS: 2999 }).reason, "below");
	assert.equal(check({ used: 99999, idleS: 3000 }).reason, "below");
	assert.equal(check({ used: 150000, idleS: NaN }).reason, "below");
});

test("decide: idleCompact false disables the idle fold", () => {
	assert.equal(check({ used: 150000, idleS: 10000, settings: { idleCompact: false } }).reason, "below");
});

test("decide: custom idle settings are honoured", () => {
	const settings = { idleCompactAt: 50000, idleAfterS: 60 };
	assert.deepEqual(check({ used: 60000, idleS: 60, settings: settings }), {
		action: "compact",
		reason: "idle",
		threshold: 200000,
	});
	assert.equal(check({ used: 60000, idleS: 59, settings: settings }).reason, "below");
	assert.equal(check({ used: 49999, idleS: 60, settings: settings }).reason, "below");
});

test("decide: unknown window uses the fixed cap, or the ratio in model mode", () => {
	assert.deepEqual(check({ used: 200000, limit: 0 }), { action: "compact", reason: "threshold", threshold: 200000 });
	assert.deepEqual(check({ used: 199999, limit: 0 }), { action: "wait", reason: "below", threshold: 200000 });
	assert.deepEqual(check({ used: 64000, limit: 0, settings: { compactAt: "model" } }), {
		action: "compact",
		reason: "threshold",
		threshold: 64000,
	});
	assert.equal(check({ used: 63999, limit: 0, settings: { compactAt: "model" } }).reason, "below");
});

test("decide: missing state and settings fall back to defaults", () => {
	assert.deepEqual(P.decide({ used: 250000, limit: 400000, busy: false, idleS: 0, now: 0 }), {
		action: "compact",
		reason: "threshold",
		threshold: 200000,
	});
	assert.deepEqual(P.decide({}), { action: "wait", reason: "unknown", threshold: 200000 });
});

test("decide does not mutate state or settings", () => {
	const state = stateWith({ nextTryAt: 0, refoldFloor: 10 });
	const settings = { compactAt: 200000 };
	P.decide({ used: 250000, limit: 400000, busy: false, idleS: 0, now: 0, state: state, settings: settings });
	assert.deepEqual(state, stateWith({ nextTryAt: 0, refoldFloor: 10 }));
	assert.deepEqual(settings, { compactAt: 200000 });
});

test("recordFailure climbs the 60/300/900/900 backoff ladder", () => {
	let s = P.initialState();
	s = P.recordFailure(s, { now: 1000, error: "boom" });
	assert.deepEqual(s, {
		lastOkAt: 0,
		lastTryAt: 1000,
		failures: 1,
		nextTryAt: 1060,
		lastError: "boom",
		refoldFloor: 0,
		compactions: 0,
	});
	s = P.recordFailure(s, { now: 2000, error: new Error("bad") });
	assert.equal(s.failures, 2);
	assert.equal(s.lastTryAt, 2000);
	assert.equal(s.lastError, "Error: bad");
	assert.equal(s.nextTryAt, 2300);
	s = P.recordFailure(s, { now: 10000, error: "x" });
	assert.equal(s.failures, 3);
	assert.equal(s.nextTryAt, 10900);
	s = P.recordFailure(s, { now: 20000, error: "x" });
	assert.equal(s.failures, 4);
	assert.equal(s.nextTryAt, 20900);
	s = P.recordFailure(s, { now: 30000, error: "x" });
	assert.equal(s.failures, 5);
	assert.equal(s.nextTryAt, 30900);
});

test("recordFailure preserves the other state fields", () => {
	const before = stateWith({ lastOkAt: 42, refoldFloor: 123, compactions: 7 });
	const after = P.recordFailure(before, { now: 100, error: "e" });
	assert.equal(after.lastOkAt, 42);
	assert.equal(after.refoldFloor, 123);
	assert.equal(after.compactions, 7);
	assert.equal(after.failures, 1);
	assert.equal(after.lastTryAt, 100);
	assert.equal(after.nextTryAt, 160);
});

test("recordFailure truncates the error to 300 characters and stringifies it", () => {
	const long = P.recordFailure(P.initialState(), { now: 0, error: "x".repeat(400) });
	assert.equal(long.lastError.length, 300);
	assert.equal(long.lastError, "x".repeat(300));
	const numeric = P.recordFailure(P.initialState(), { now: 10, error: 42 });
	assert.equal(numeric.lastError, "42");
	assert.equal(numeric.nextTryAt, 70);
});

test("recordFailure treats invalid numbers as 0", () => {
	const after = P.recordFailure(stateWith({ failures: NaN }), { now: NaN, error: "e" });
	assert.equal(after.failures, 1);
	assert.equal(after.lastTryAt, 0);
	assert.equal(after.nextTryAt, 60);
	const fresh = P.recordFailure(undefined, { now: 10, error: "e" });
	assert.equal(fresh.failures, 1);
	assert.equal(fresh.nextTryAt, 70);
	assert.equal(fresh.compactions, 0);
});

test("recordFailure returns a new state and leaves the input untouched", () => {
	const before = stateWith({ failures: 2, lastError: "old" });
	const after = P.recordFailure(before, { now: 500, error: "new" });
	assert.notStrictEqual(after, before);
	assert.deepEqual(before, stateWith({ failures: 2, lastError: "old" }));
	assert.equal(after.failures, 3);
	assert.equal(after.nextTryAt, 1400);
});

test("recordSuccess clears failures and counts the compaction", () => {
	const before = stateWith({
		failures: 3,
		lastError: "boom",
		nextTryAt: 9999,
		lastOkAt: 11,
		lastTryAt: 22,
		compactions: 2,
		refoldFloor: 777,
	});
	const after = P.recordSuccess(before, { now: 5000, usedBefore: 300000, usedAfter: 100000 });
	assert.deepEqual(after, {
		lastOkAt: 5000,
		lastTryAt: 5000,
		failures: 0,
		nextTryAt: 0,
		lastError: "",
		refoldFloor: 0,
		compactions: 3,
	});
});

test("recordSuccess sets the refold floor when the context barely dropped", () => {
	const after = P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: 190000 });
	assert.equal(after.refoldFloor, 210000);
	assert.equal(after.compactions, 1);
	assert.equal(after.lastOkAt, 100);
	assert.equal(after.lastTryAt, 100);
});

test("recordSuccess refold boundary: exactly 90 percent kept still sets the floor", () => {
	const after = P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: 180000 });
	assert.equal(after.refoldFloor, 200000);
});

test("recordSuccess below 90 percent kept clears the refold floor", () => {
	const after = P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: 179999 });
	assert.equal(after.refoldFloor, 0);
});

test("recordSuccess with an unknown after-size sets no refold floor", () => {
	assert.equal(P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: 0 }).refoldFloor, 0);
	assert.equal(P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000 }).refoldFloor, 0);
	assert.equal(P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: "small" }).refoldFloor, 0);
});

test("recordSuccess treats invalid numbers as 0", () => {
	const after = P.recordSuccess(P.initialState(), { now: NaN, usedBefore: 200000, usedAfter: 100000 });
	assert.equal(after.lastOkAt, 0);
	assert.equal(after.lastTryAt, 0);
	assert.equal(after.compactions, 1);
	assert.equal(after.refoldFloor, 0);
});

test("recordSuccess returns a new state and leaves the input untouched", () => {
	const before = stateWith({ failures: 1, compactions: 4 });
	const after = P.recordSuccess(before, { now: 500, usedBefore: 200000, usedAfter: 190000 });
	assert.notStrictEqual(after, before);
	assert.deepEqual(before, stateWith({ failures: 1, compactions: 4 }));
	assert.equal(after.compactions, 5);
	assert.equal(after.refoldFloor, 210000);
});

test("a refold floor from recordSuccess blocks decide until usage reaches it", () => {
	const folded = P.recordSuccess(P.initialState(), { now: 100, usedBefore: 200000, usedAfter: 190000 });
	assert.equal(check({ used: 200000, state: folded }).reason, "refold");
	assert.equal(check({ used: 209999, state: folded }).reason, "refold");
	assert.equal(check({ used: 210000, state: folded }).reason, "threshold");
});

test("shouldSuggestFresh is true after three failures", () => {
	assert.equal(P.shouldSuggestFresh(stateWith({ failures: 3 }), { used: 0, limit: 0 }), true);
	assert.equal(P.shouldSuggestFresh(stateWith({ failures: 4 }), { used: 0, limit: 0 }), true);
	assert.equal(P.shouldSuggestFresh(stateWith({ failures: 2 }), { used: 0, limit: 0 }), false);
});

test("shouldSuggestFresh is true when a refold-floored context nears the limit", () => {
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 1 }), { used: 90000, limit: 100000 }), true);
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 1 }), { used: 95000, limit: 100000 }), true);
	assert.equal(P.shouldSuggestFresh(stateWith({ failures: 2, refoldFloor: 5 }), { used: 95000, limit: 100000 }), true);
});

test("shouldSuggestFresh is false below 90 percent of the limit or without a floor", () => {
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 1 }), { used: 89999, limit: 100000 }), false);
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 0 }), { used: 100000, limit: 100000 }), false);
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 10 }), { used: 999999, limit: 0 }), false);
	assert.equal(P.shouldSuggestFresh(stateWith({ refoldFloor: 10 }), { used: NaN, limit: 100000 }), false);
	assert.equal(P.shouldSuggestFresh(stateWith({ failures: 2 }), { used: 100000, limit: 100000 }), false);
	assert.equal(P.shouldSuggestFresh(undefined, { used: 999999, limit: 1 }), false);
});
