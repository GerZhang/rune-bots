const assert = require("node:assert/strict");
const { test } = require("node:test");

// This trimmed copy does not ship the generated prompt bundle that model.js requires at load time; trimReply does
// not use those prompts, so stub the missing file only when the real one is absent.
let Team;
try {
	Team = require("../team");
} catch (err) {
	if (!err || err.code !== "MODULE_NOT_FOUND" || !String(err.message).includes("base_prompts")) {
		throw err;
	}
	const Module = require("node:module");
	const load = Module._load;
	Module._load = function (request, parent, isMain) {
		if (request === "./base_prompts") {
			return { anthropic: "", beast: "", codex: "", default: "", gemini: "", gpt: "", kimi: "", meta: "", trinity: "" };
		}
		return load.apply(this, arguments);
	};
	try {
		Team = require("../team");
	} finally {
		Module._load = load;
	}
}

const { REPLY_MAX, trimReply } = Team;

function suffix(omitted) {
	return "\n\n[… " + String(omitted) + " more characters trimmed by Bots. Ask this bot for the rest if you need it.]";
}

test("REPLY_MAX defaults to 4000", () => {
	assert.equal(REPLY_MAX, 4000);
	assert.equal(typeof trimReply, "function");
});

test("returns the text unchanged when it fits", () => {
	assert.equal(trimReply("short reply", 100), "short reply");
	assert.equal(trimReply("x".repeat(100), 100), "x".repeat(100));
	assert.equal(trimReply("hello"), "hello");
});

test("returns empty text unchanged", () => {
	assert.equal(trimReply(""), "");
	assert.equal(trimReply("", 100), "");
});

test("cuts at the last paragraph break before the limit", () => {
	const first = "a".repeat(60);
	const text = first + "\n\n" + "b".repeat(60);
	assert.equal(trimReply(text, 100), first + suffix(62));
});

test("cuts at the last line break before the limit", () => {
	const first = "a".repeat(60);
	const text = first + "\n" + "b".repeat(60);
	assert.equal(trimReply(text, 100), first + suffix(61));
});

test("cuts at a later line break rather than an earlier paragraph break", () => {
	const first = "a".repeat(40) + "\n\n" + "b".repeat(30);
	const text = first + "\n" + "c".repeat(60);
	assert.equal(trimReply(text, 100), first + suffix(61));
});

test("cuts hard at the limit when there is no break", () => {
	assert.equal(trimReply("a".repeat(200), 100), "a".repeat(100) + suffix(100));
});

test("cuts hard at the limit when the only break is in the first half", () => {
	const text = "a".repeat(10) + "\n\n" + "b".repeat(200);
	const kept = "a".repeat(10) + "\n\n" + "b".repeat(88);
	assert.equal(trimReply(text, 100), kept + suffix(112));
});

test("reports the exact number of omitted characters", () => {
	assert.equal(trimReply("z".repeat(150), 100), "z".repeat(100) + suffix(50));
	const first = "x".repeat(90);
	const text = first + "\n\n" + "y".repeat(30);
	assert.equal(trimReply(text, 100), first + suffix(32));
});

test("uses REPLY_MAX when no max is given", () => {
	assert.equal(trimReply("a".repeat(4001)), "a".repeat(4000) + suffix(1));
});

test("a hard cut never leaves half an emoji", () => {
	const text = "a" + "\u{1F600}".repeat(3000);
	const out = Team.trimReply(text, 4000);
	const kept = out.slice(0, out.indexOf("\n\n[…"));
	const last = kept.charCodeAt(kept.length - 1);
	assert.ok(!(last >= 0xd800 && last <= 0xdbff), "no lone high surrogate at the cut");
	assert.equal(Array.from(kept).join(""), kept);
});
