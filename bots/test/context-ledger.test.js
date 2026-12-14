const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const Ledger = require("../context-ledger");
const { MAX_SAMPLES, DROP_RATIO, MIN_PEAK, empty, record, stats, prune, markCompacted } = Ledger;

const ZEROS = { peak: 0, last: 0, limit: 0, compactions: 0, lastCompactionAt: 0, samples: 0 };

// The ledger after a mere recording, for the many tests that only need the resulting state.
function apply(ledger, sessionId, reading) {
	return record(ledger, sessionId, reading).ledger;
}

function deepFreeze(value) {
	if (value !== null && typeof value === "object") {
		for (const child of Object.values(value)) {
			deepFreeze(child);
		}
		Object.freeze(value);
	}
	return value;
}

describe("exports", () => {
	test("exports exactly the documented surface", () => {
		assert.deepEqual(Object.keys(Ledger).sort(), [
			"DROP_RATIO",
			"MAX_SAMPLES",
			"MIN_PEAK",
			"empty",
			"markCompacted",
			"prune",
			"record",
			"stats",
		]);
	});

	test("constants match the spec", () => {
		assert.equal(MAX_SAMPLES, 48);
		assert.equal(DROP_RATIO, 0.6);
		assert.equal(MIN_PEAK, 20000);
	});
});

describe("empty", () => {
	test("is an empty object, fresh on every call", () => {
		assert.deepEqual(empty(), {});
		assert.notStrictEqual(empty(), empty());
		const ledger = empty();
		ledger.s1 = { peak: 1 };
		assert.deepEqual(empty(), {});
	});
});

describe("record basics", () => {
	test("the first reading creates the entry and no event", () => {
		const result = record(empty(), "s1", { used: 50000, limit: 200000, at: 1000 });
		assert.equal(result.event, null);
		assert.deepEqual(result.ledger.s1, {
			peak: 50000,
			last: 50000,
			at: 1000,
			samples: [[1000, 50000]],
			compactions: [],
			limit: 200000,
		});
		assert.deepEqual(stats(result.ledger, "s1"), {
			peak: 50000,
			last: 50000,
			limit: 200000,
			compactions: 0,
			lastCompactionAt: 0,
			samples: 1,
		});
	});

	test("without a positive limit the entry carries no limit and stats reads 0", () => {
		const result = record(empty(), "s1", { used: 50000, at: 1000 });
		assert.equal("limit" in result.ledger.s1, false);
		assert.equal(stats(result.ledger, "s1").limit, 0);
	});

	test("non-positive used is ignored and returns the same ledger", () => {
		const ledger = apply(empty(), "s1", { used: 50000, at: 0 });
		for (const used of [0, -1, -100000]) {
			const result = record(ledger, "s1", { used, at: 1000 });
			assert.equal(result.event, null);
			assert.strictEqual(result.ledger, ledger);
		}
		const untouched = empty();
		const result = record(untouched, "s1", { used: 0, at: 0 });
		assert.equal(result.event, null);
		assert.strictEqual(result.ledger, untouched);
		assert.deepEqual(untouched, {});
	});

	test("peak is the maximum seen and last follows the latest reading", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		let result = record(ledger, "s1", { used: 90000, at: 61 });
		assert.equal(result.event, null);
		ledger = result.ledger;
		assert.deepEqual(stats(ledger, "s1"), {
			peak: 100000,
			last: 90000,
			limit: 0,
			compactions: 0,
			lastCompactionAt: 0,
			samples: 2,
		});
		result = record(ledger, "s1", { used: 120000, at: 122 });
		assert.equal(result.event, null);
		ledger = result.ledger;
		assert.equal(stats(ledger, "s1").peak, 120000);
		result = record(ledger, "s1", { used: 100000, at: 183 });
		assert.equal(result.event, null);
		ledger = result.ledger;
		assert.equal(stats(ledger, "s1").peak, 120000);
		assert.equal(stats(ledger, "s1").last, 100000);
	});

	test("sessions are recorded independently", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = apply(ledger, "s2", { used: 100000, at: 0 });
		const result = record(ledger, "s1", { used: 50000, at: 10 });
		assert.notEqual(result.event, null);
		assert.equal(stats(result.ledger, "s2").peak, 100000);
		assert.equal(stats(result.ledger, "s2").compactions, 0);
		assert.equal(stats(result.ledger, "s1").compactions, 1);
	});

	test("a positive limit replaces the known one and a missing one keeps it", () => {
		let ledger = apply(empty(), "s1", { used: 10000, limit: 200000, at: 0 });
		assert.equal(stats(ledger, "s1").limit, 200000);
		ledger = apply(ledger, "s1", { used: 11000, at: 61 });
		assert.equal(stats(ledger, "s1").limit, 200000);
		ledger = apply(ledger, "s1", { used: 12000, limit: 0, at: 122 });
		assert.equal(stats(ledger, "s1").limit, 200000);
		ledger = apply(ledger, "s1", { used: 13000, limit: 300000, at: 183 });
		assert.equal(stats(ledger, "s1").limit, 300000);
		ledger = apply(ledger, "s1", { used: 14000, limit: -5, at: 244 });
		assert.equal(stats(ledger, "s1").limit, 300000);
	});
});

describe("compaction detection", () => {
	test("a fall below 0.6 of the peak is a compaction and resets the peak", () => {
		const ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		const result = record(ledger, "s1", { used: 50000, at: 10 });
		assert.deepEqual(result.event, { kind: "compacted", from: 100000, to: 50000, at: 10 });
		assert.equal(result.ledger.s1.peak, 50000);
		assert.equal(result.ledger.s1.last, 50000);
		assert.deepEqual(result.ledger.s1.compactions, [[10, 100000, 50000]]);
		assert.deepEqual(stats(result.ledger, "s1"), {
			peak: 50000,
			last: 50000,
			limit: 0,
			compactions: 1,
			lastCompactionAt: 10,
			samples: 2,
		});
	});

	test("a small fall is not a compaction and the peak stands", () => {
		const ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		const result = record(ledger, "s1", { used: 90000, at: 61 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 100000);
		assert.deepEqual(result.ledger.s1.compactions, []);
	});

	test("landing exactly on 0.6 of the peak is not a compaction, one token below is", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		let result = record(ledger, "s1", { used: 60000, at: 61 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 100000);
		ledger = result.ledger;
		result = record(ledger, "s1", { used: 59999, at: 122 });
		assert.deepEqual(result.event, { kind: "compacted", from: 100000, to: 59999, at: 122 });
		assert.equal(result.ledger.s1.peak, 59999);
	});

	test("a peak below MIN_PEAK never counts, however far it falls", () => {
		const ledger = apply(empty(), "s1", { used: 19999, at: 0 });
		const result = record(ledger, "s1", { used: 1000, at: 61 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 19999);
		assert.equal(result.ledger.s1.last, 1000);
		assert.deepEqual(result.ledger.s1.compactions, []);
	});

	test("a peak of exactly MIN_PEAK does count", () => {
		const ledger = apply(empty(), "s1", { used: 20000, at: 0 });
		const result = record(ledger, "s1", { used: 11999, at: 61 });
		assert.deepEqual(result.event, { kind: "compacted", from: 20000, to: 11999, at: 61 });
		assert.equal(result.ledger.s1.peak, 11999);
	});

	test("after rebuilding the peak, a second fall is a second compaction", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = apply(ledger, "s1", { used: 50000, at: 10 });
		ledger = apply(ledger, "s1", { used: 90000, at: 71 });
		const result = record(ledger, "s1", { used: 50000, at: 132 });
		assert.deepEqual(result.event, { kind: "compacted", from: 90000, to: 50000, at: 132 });
		assert.deepEqual(result.ledger.s1.compactions, [
			[10, 100000, 50000],
			[132, 90000, 50000],
		]);
	});

	test("compactions are capped at 20 and the oldest are discarded", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		for (let i = 1; i <= 21; i++) {
			const at = i * 1000;
			const drop = record(ledger, "s1", { used: 50000, at });
			assert.deepEqual(drop.event, { kind: "compacted", from: 100000, to: 50000, at });
			ledger = drop.ledger;
			if (i < 21) {
				ledger = apply(ledger, "s1", { used: 100000, at: at + 1 });
			}
		}
		assert.equal(ledger.s1.compactions.length, 20);
		assert.deepEqual(ledger.s1.compactions[0], [2000, 100000, 50000]);
		assert.deepEqual(ledger.s1.compactions[19], [21000, 100000, 50000]);
		const summary = stats(ledger, "s1");
		assert.equal(summary.peak, 50000);
		assert.equal(summary.compactions, 20);
		assert.equal(summary.lastCompactionAt, 21000);
	});

	test("an entry loaded from the store without optional fields still records", () => {
		const ledger = { s1: { peak: 100000, last: 100000, at: 0 } };
		const result = record(ledger, "s1", { used: 50000, at: 10 });
		assert.deepEqual(result.event, { kind: "compacted", from: 100000, to: 50000, at: 10 });
		assert.deepEqual(result.ledger.s1.samples, [[10, 50000]]);
		assert.deepEqual(result.ledger.s1.compactions, [[10, 100000, 50000]]);
		assert.deepEqual(ledger, { s1: { peak: 100000, last: 100000, at: 0 } });
	});
});

describe("sampling", () => {
	test("a sample is added only once 60 seconds have passed since the last one", () => {
		let ledger = apply(empty(), "s1", { used: 10000, at: 0 });
		assert.deepEqual(ledger.s1.samples, [[0, 10000]]);
		ledger = apply(ledger, "s1", { used: 11000, at: 59 });
		assert.deepEqual(ledger.s1.samples, [[0, 10000]]);
		assert.equal(ledger.s1.at, 59);
		assert.equal(ledger.s1.last, 11000);
		ledger = apply(ledger, "s1", { used: 12000, at: 60 });
		assert.deepEqual(ledger.s1.samples, [
			[0, 10000],
			[60, 12000],
		]);
		ledger = apply(ledger, "s1", { used: 13000, at: 119 });
		assert.equal(ledger.s1.samples.length, 2);
		ledger = apply(ledger, "s1", { used: 14000, at: 120 });
		assert.equal(ledger.s1.samples.length, 3);
		assert.deepEqual(ledger.s1.samples[2], [120, 14000]);
	});

	test("a compaction forces a sample inside the 60 second interval", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = apply(ledger, "s1", { used: 50000, at: 10 });
		assert.deepEqual(ledger.s1.samples, [
			[0, 100000],
			[10, 50000],
		]);
	});

	test("samples are capped at MAX_SAMPLES and the oldest are discarded", () => {
		let ledger = empty();
		for (let i = 0; i <= 60; i++) {
			ledger = apply(ledger, "s1", { used: 1000 + i, at: i * 60 });
		}
		assert.equal(ledger.s1.samples.length, MAX_SAMPLES);
		assert.deepEqual(ledger.s1.samples[0], [780, 1013]);
		assert.deepEqual(ledger.s1.samples[MAX_SAMPLES - 1], [3600, 1060]);
		assert.equal(stats(ledger, "s1").samples, MAX_SAMPLES);
		assert.equal(stats(ledger, "s1").peak, 1060);
	});
});

describe("stats", () => {
	test("a missing session reads as all zeros", () => {
		assert.deepEqual(stats(empty(), "nope"), ZEROS);
		const ledger = apply(empty(), "s1", { used: 50000, at: 0 });
		assert.deepEqual(stats(ledger, "nope"), ZEROS);
	});

	test("prototype-lookalike ids have no entry", () => {
		assert.deepEqual(stats(empty(), "constructor"), ZEROS);
		assert.deepEqual(stats(empty(), "__proto__"), ZEROS);
	});
});

describe("prune", () => {
	test("keeps only the listed sessions and leaves the input untouched", () => {
		let ledger = empty();
		ledger = apply(ledger, "s1", { used: 10000, at: 0 });
		ledger = apply(ledger, "s2", { used: 20000, at: 0 });
		ledger = apply(ledger, "s3", { used: 30000, at: 0 });
		const kept = prune(ledger, ["s2", "nope"]);
		assert.notStrictEqual(kept, ledger);
		assert.deepEqual(Object.keys(kept), ["s2"]);
		assert.deepEqual(stats(kept, "s2"), stats(ledger, "s2"));
		assert.deepEqual(stats(kept, "s1"), ZEROS);
		assert.deepEqual(Object.keys(ledger), ["s1", "s2", "s3"]);
		assert.deepEqual(Object.keys(prune(ledger, ["s3", "s1"])), ["s1", "s3"]);
		assert.deepEqual(prune(ledger, []), {});
		assert.deepEqual(ledger.s3.peak, 30000);
	});

	test("an id that looks like a prototype key is kept as a plain key", () => {
		const ledger = JSON.parse("{\"__proto__\":{\"peak\":12345,\"last\":12345,\"at\":3,\"samples\":[],\"compactions\":[]}}");
		const kept = prune(ledger, ["__proto__"]);
		assert.deepEqual(Object.keys(kept), ["__proto__"]);
		assert.equal(stats(kept, "__proto__").peak, 12345);
		assert.equal({}.peak, undefined);
	});
});

describe("markCompacted", () => {
	test("records the plugin's own compaction and resets the peak to usedAfter", () => {
		let ledger = apply(empty(), "s1", { used: 100000, limit: 200000, at: 0 });
		ledger = markCompacted(ledger, "s1", { at: 10, usedAfter: 30000 });
		assert.deepEqual(ledger.s1, {
			peak: 30000,
			last: 30000,
			at: 10,
			samples: [[0, 100000]],
			compactions: [[10, 100000, 30000]],
			limit: 200000,
		});
		assert.deepEqual(stats(ledger, "s1"), {
			peak: 30000,
			last: 30000,
			limit: 200000,
			compactions: 1,
			lastCompactionAt: 10,
			samples: 1,
		});
	});

	test("the low reading after a marked compaction is not a second event", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = markCompacted(ledger, "s1", { at: 10, usedAfter: 30000 });
		let result = record(ledger, "s1", { used: 30000, at: 20 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 30000);
		assert.equal(result.ledger.s1.compactions.length, 1);
		ledger = result.ledger;
		result = record(ledger, "s1", { used: 20000, at: 100 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 30000);
		assert.equal(result.ledger.s1.compactions.length, 1);
	});

	test("without usedAfter the peak resets to 0 and the next reading re-baselines", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = markCompacted(ledger, "s1", { at: 10 });
		assert.equal(ledger.s1.peak, 0);
		assert.equal(ledger.s1.last, 100000);
		assert.deepEqual(ledger.s1.compactions, [[10, 100000, 0]]);
		const result = record(ledger, "s1", { used: 40000, at: 20 });
		assert.equal(result.event, null);
		assert.equal(result.ledger.s1.peak, 40000);
		assert.equal(result.ledger.s1.last, 40000);
	});

	test("marking an unknown session creates its entry", () => {
		const ledger = markCompacted(empty(), "ghost", { at: 5, usedAfter: 12345 });
		assert.deepEqual(ledger.ghost, {
			peak: 12345,
			last: 12345,
			at: 5,
			samples: [],
			compactions: [[5, 0, 12345]],
		});
		assert.equal(stats(ledger, "ghost").compactions, 1);
		assert.equal(stats(ledger, "ghost").lastCompactionAt, 5);
		const unknown = markCompacted(empty(), "ghost", { at: 7 });
		assert.equal(stats(unknown, "ghost").peak, 0);
		assert.equal(stats(unknown, "ghost").compactions, 1);
		assert.equal(stats(unknown, "ghost").lastCompactionAt, 7);
	});
});

describe("immutability and serialization", () => {
	test("record, markCompacted and prune never mutate their input, even frozen", () => {
		let ledger = apply(empty(), "s1", { used: 100000, at: 0 });
		ledger = apply(ledger, "s1", { used: 90000, at: 61 });
		const snapshot = JSON.stringify(ledger);
		const frozen = deepFreeze(JSON.parse(snapshot));

		const dropped = record(frozen, "s1", { used: 50000, at: 100 });
		assert.deepEqual(dropped.event, { kind: "compacted", from: 100000, to: 50000, at: 100 });
		assert.notStrictEqual(dropped.ledger, frozen);
		assert.notStrictEqual(dropped.ledger.s1, frozen.s1);
		assert.notStrictEqual(dropped.ledger.s1.samples, frozen.s1.samples);
		assert.notStrictEqual(dropped.ledger.s1.compactions, frozen.s1.compactions);

		const marked = markCompacted(frozen, "s1", { at: 101, usedAfter: 50000 });
		assert.notStrictEqual(marked.s1, frozen.s1);
		const pruned = prune(frozen, ["s1"]);
		assert.notStrictEqual(pruned, frozen);

		assert.equal(JSON.stringify(frozen), snapshot);
	});

	test("untouched sessions keep their entry object", () => {
		let ledger = apply(empty(), "s1", { used: 10000, at: 0 });
		ledger = apply(ledger, "s2", { used: 20000, at: 0 });
		const next = apply(ledger, "s2", { used: 21000, at: 61 });
		assert.strictEqual(next.s1, ledger.s1);
		assert.notStrictEqual(next.s2, ledger.s2);
	});

	test("the ledger survives a JSON round trip unchanged", () => {
		let ledger = apply(empty(), "s1", { used: 100000, limit: 200000, at: 0 });
		ledger = apply(ledger, "s1", { used: 50000, at: 10 });
		ledger = apply(ledger, "s2", { used: 12345, at: 3 });
		assert.deepEqual(JSON.parse(JSON.stringify(ledger)), ledger);
	});
});
