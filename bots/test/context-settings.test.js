const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const Settings = require("../context-settings");
const { DEFAULTS, COMPACT_AT_OPTIONS, normalize, set, optionLabel, fromSelect } = Settings;

const FALLBACK = { compactAt: 200000, idleCompact: true, deferPrompt: true, teamReplyMax: 4000 };
const CUSTOM = { compactAt: 100000, idleCompact: false, deferPrompt: false, teamReplyMax: 6000 };

// Records each call, then answers the way the real locale strings do: "model" for the model option
// and "<k>k tokens" for a number.
function fakeTranslator(calls) {
	return (key, params) => {
		calls.push([key, params]);
		if (key === "context.compactAt.model") {
			return "model";
		}
		return params.k + "k tokens";
	};
}

describe("exports", () => {
	test("exports exactly the documented surface", () => {
		assert.deepEqual(
			Object.keys(Settings).sort(),
			["COMPACT_AT_OPTIONS", "DEFAULTS", "fromSelect", "normalize", "optionLabel", "set"],
		);
	});

	test("DEFAULTS and COMPACT_AT_OPTIONS match the spec", () => {
		assert.deepEqual(DEFAULTS, FALLBACK);
		assert.deepEqual(COMPACT_AT_OPTIONS, [100000, 150000, 200000, 300000, "model"]);
	});
});

describe("normalize fallbacks", () => {
	test("missing or non-object raw reads as the defaults", () => {
		for (const raw of [null, undefined, "prefs", 42, true, () => {}]) {
			assert.deepEqual(normalize(raw), FALLBACK);
		}
		assert.deepEqual(normalize({}), FALLBACK);
		assert.deepEqual(normalize([]), FALLBACK);
	});

	test("a partial raw fills the rest from the defaults", () => {
		assert.deepEqual(normalize({ compactAt: 100000 }), { ...FALLBACK, compactAt: 100000 });
		assert.deepEqual(normalize({ idleCompact: false }), { ...FALLBACK, idleCompact: false });
	});

	test("valid custom values are kept as they are", () => {
		assert.deepEqual(normalize({ ...CUSTOM }), CUSTOM);
	});

	test("unknown keys are dropped", () => {
		const result = normalize({ ...CUSTOM, extra: 1, other: "x" });
		assert.deepEqual(result, CUSTOM);
		assert.deepEqual(Object.keys(result).sort(), ["compactAt", "deferPrompt", "idleCompact", "teamReplyMax"]);
	});

	test("normalize does not mutate its input and returns a fresh object", () => {
		const raw = { compactAt: "model", idleCompact: false, teamReplyMax: 6000 };
		const result = normalize(raw);
		assert.deepEqual(raw, { compactAt: "model", idleCompact: false, teamReplyMax: 6000 });
		assert.notStrictEqual(result, raw);
		assert.notStrictEqual(normalize(null), DEFAULTS);
	});

	test("mutating a result does not change the defaults or later results", () => {
		const result = normalize(null);
		result.compactAt = 1;
		result.teamReplyMax = 1;
		assert.equal(DEFAULTS.compactAt, 200000);
		assert.equal(DEFAULTS.teamReplyMax, 4000);
		assert.deepEqual(normalize(null), FALLBACK);
	});
});

describe("normalize compactAt", () => {
	test('"model" is kept', () => {
		assert.equal(normalize({ compactAt: "model" }).compactAt, "model");
	});

	test("decimals are rounded", () => {
		assert.equal(normalize({ compactAt: 150000.4 }).compactAt, 150000);
		assert.equal(normalize({ compactAt: 150000.5 }).compactAt, 150001);
		assert.equal(normalize({ compactAt: 150000.6 }).compactAt, 150001);
	});

	test("the range ends are kept and out-of-range numbers are clipped to them", () => {
		const cases = [
			[50000, 50000],
			[2000000, 2000000],
			[49999, 50000],
			[0, 50000],
			[-100000, 50000],
			[2000001, 2000000],
			[99999999, 2000000],
		];
		for (const [input, expected] of cases) {
			assert.equal(normalize({ compactAt: input }).compactAt, expected);
		}
	});

	test("infinities clip to the range ends like any out-of-range number", () => {
		assert.equal(normalize({ compactAt: Infinity }).compactAt, 2000000);
		assert.equal(normalize({ compactAt: -Infinity }).compactAt, 50000);
	});

	test("anything else falls back to the default", () => {
		for (const value of [NaN, "100000", "200k", "model ", "Model", null, undefined, true, {}, []]) {
			assert.equal(normalize({ compactAt: value }).compactAt, 200000);
		}
	});
});

describe("normalize booleans", () => {
	test("true and false are kept for both flags", () => {
		assert.equal(normalize({ idleCompact: true }).idleCompact, true);
		assert.equal(normalize({ idleCompact: false }).idleCompact, false);
		assert.equal(normalize({ deferPrompt: true }).deferPrompt, true);
		assert.equal(normalize({ deferPrompt: false }).deferPrompt, false);
	});

	test("non-booleans fall back to the default for both flags", () => {
		for (const value of ["true", "false", 1, 0, null, undefined, {}, []]) {
			const result = normalize({ idleCompact: value, deferPrompt: value });
			assert.equal(result.idleCompact, true);
			assert.equal(result.deferPrompt, true);
		}
	});
});

describe("normalize teamReplyMax", () => {
	test("in-range integers are kept, boundaries included", () => {
		for (const value of [500, 4000, 6000, 20000]) {
			assert.equal(normalize({ teamReplyMax: value }).teamReplyMax, value);
		}
	});

	test("out-of-range values fall back instead of clipping", () => {
		for (const value of [499, 20001, 0, -500]) {
			// 499 must not clip up to 500 and 20001 must not clip down to 20000.
			assert.equal(normalize({ teamReplyMax: value }).teamReplyMax, 4000);
		}
	});

	test("decimals fall back instead of rounding", () => {
		assert.equal(normalize({ teamReplyMax: 6000.5 }).teamReplyMax, 4000);
		assert.equal(normalize({ teamReplyMax: 499.5 }).teamReplyMax, 4000);
	});

	test("anything else falls back to the default", () => {
		for (const value of [NaN, Infinity, -Infinity, "6000", null, undefined, true, {}, []]) {
			assert.equal(normalize({ teamReplyMax: value }).teamReplyMax, 4000);
		}
	});
});

describe("set", () => {
	test("changes a known key and leaves the input untouched", () => {
		const raw = { ...CUSTOM };
		const result = set(raw, "compactAt", "model");
		assert.deepEqual(result, { ...CUSTOM, compactAt: "model" });
		assert.deepEqual(raw, CUSTOM);
		assert.notStrictEqual(result, raw);
	});

	test("each key can be changed on its own", () => {
		assert.equal(set(CUSTOM, "compactAt", 300000).compactAt, 300000);
		assert.equal(set(CUSTOM, "idleCompact", true).idleCompact, true);
		assert.equal(set(CUSTOM, "deferPrompt", true).deferPrompt, true);
		assert.equal(set(CUSTOM, "teamReplyMax", 8000).teamReplyMax, 8000);
	});

	test("set on a missing or invalid raw starts from the defaults", () => {
		assert.deepEqual(set(null, "teamReplyMax", 9000), { ...FALLBACK, teamReplyMax: 9000 });
		assert.deepEqual(set("junk", "compactAt", 150000), { ...FALLBACK, compactAt: 150000 });
	});

	test("the new value is normalized exactly like a loaded one", () => {
		assert.equal(set(CUSTOM, "compactAt", 10).compactAt, 50000);
		assert.equal(set(CUSTOM, "compactAt", 9999999).compactAt, 2000000);
		assert.equal(set(CUSTOM, "compactAt", 150000.6).compactAt, 150001);
		assert.equal(set(CUSTOM, "compactAt", NaN).compactAt, 200000);
		assert.equal(set(CUSTOM, "compactAt", "100000").compactAt, 200000);
		assert.equal(set(CUSTOM, "idleCompact", "no").idleCompact, true);
		assert.equal(set(CUSTOM, "deferPrompt", 0).deferPrompt, true);
		assert.equal(set(CUSTOM, "teamReplyMax", 10).teamReplyMax, 4000);
		assert.equal(set(CUSTOM, "teamReplyMax", 6000.5).teamReplyMax, 4000);
		assert.equal(set(CUSTOM, "teamReplyMax", "8000").teamReplyMax, 4000);
	});

	test("an unknown key returns the normalized raw, unchanged, as a new object", () => {
		const raw = { compactAt: 10, teamReplyMax: 10 };
		const result = set(raw, "unknown", 123);
		assert.deepEqual(result, { ...FALLBACK, compactAt: 50000 });
		assert.notStrictEqual(result, raw);
		assert.equal("unknown" in result, false);
		assert.deepEqual(raw, { compactAt: 10, teamReplyMax: 10 });
	});

	test("prototype-lookalike keys are unknown keys and pollute nothing", () => {
		for (const key of ["__proto__", "constructor", "prototype"]) {
			const result = set(CUSTOM, key, { polluted: true });
			assert.deepEqual(result, CUSTOM);
		}
		assert.equal({}.polluted, undefined);
	});

	test("a non-string key is unknown", () => {
		assert.deepEqual(set(CUSTOM, undefined, false), CUSTOM);
		assert.deepEqual(set(CUSTOM, null, false), CUSTOM);
	});

	test("set works on a frozen input", () => {
		const raw = Object.freeze({ ...CUSTOM });
		assert.deepEqual(set(raw, "deferPrompt", true), { ...CUSTOM, deferPrompt: true });
		assert.deepEqual(raw, CUSTOM);
	});
});

describe("optionLabel", () => {
	test('"model" asks for its own string, with no params', () => {
		const calls = [];
		assert.equal(optionLabel("model", fakeTranslator(calls)), "model");
		assert.deepEqual(calls, [["context.compactAt.model", undefined]]);
	});

	test("a number is shown as k tokens from a string k", () => {
		const calls = [];
		assert.equal(optionLabel(200000, fakeTranslator(calls)), "200k tokens");
		assert.deepEqual(calls, [["context.compactAt.tokens", { k: "200" }]]);
	});

	test("every numeric option labels with its own k", () => {
		for (const option of COMPACT_AT_OPTIONS) {
			if (typeof option !== "number") {
				continue;
			}
			const calls = [];
			assert.equal(optionLabel(option, fakeTranslator(calls)), String(option / 1000) + "k tokens");
			assert.deepEqual(calls, [["context.compactAt.tokens", { k: String(option / 1000) }]]);
		}
	});
});

describe("fromSelect", () => {
	test("every option round-trips through its String form", () => {
		for (const option of COMPACT_AT_OPTIONS) {
			assert.strictEqual(fromSelect(String(option)), option);
		}
	});

	test("numbers come back as numbers and 'model' as the string", () => {
		assert.strictEqual(fromSelect("100000"), 100000);
		assert.strictEqual(fromSelect("model"), "model");
	});

	test("text that no option is written with is undefined", () => {
		for (const text of ["", "200k", "200000 tokens", " 200000", "200000 ", "0200000", "Model", "MODEL", null, undefined, 200000, NaN]) {
			assert.strictEqual(fromSelect(text), undefined);
		}
	});
});
