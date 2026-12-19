// The floating call window: ctx.AddWindow + Windows + Embeds (contract 1.22). Run with `node call/test/window.test.mjs`.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const plugin = require("../plugin.js");

const bot = { id: "b1", name: "Nyx", sessionId: "s1" };

function setup(parts) {
	const state = { dialogs: [], dialogOpen: null, dialogCloses: 0, windows: [], opens: [], closes: [], focus: 0, embeds: [], embedCloses: [], open: false, external: [] };
	const services = {
		System: { FreePort: (() => { let n = 4600; return () => n++; })(), OpenExternal: (url) => state.external.push(url) },
		Process: {
			Spawn: () => ({ Id: 1, Running: () => true, Write: () => false, Kill: () => {}, WaitAsync: async () => ({}), Exited: { Connect: () => {} } }),
		},
		Http: { FetchAsync: async () => ({ ok: true, status: 200, json: { ok: true } }) },
		Toast: { Show: () => {} },
		Windows: parts.windows === false ? null : {
			Open(id, opts) {
				if (parts.openThrows) {
					throw new Error("refused");
				}
				state.opens.push({ id, opts });
				state.open = true;
			},
			Close(id) {
				state.closes.push(id);
				state.open = false;
			},
			IsOpen: () => state.open,
			Focus: () => {
				state.focus += 1;
			},
			Displays: () => parts.displays ?? [{ x: 0, y: 0, width: 1920, height: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, primary: true }],
			ParentBounds: () => parts.parent ?? { x: 100, y: 100, width: 1200, height: 800 },
		},
		Dialog: parts.dialog === false ? null : {
			Open(id, data) {
				state.dialogOpen = { id, data };
			},
			Close() {
				state.dialogOpen = null;
				state.dialogCloses += 1;
			},
			IsOpen: (id) => state.dialogOpen != null && state.dialogOpen.id === id,
		},
		Embeds: {
			Available: () => parts.embedsAvailable !== false,
			async CreateAsync(opts) {
				state.embeds.push(opts);
				return "embed-" + state.embeds.length;
			},
			Close: (id) => state.embedCloses.push(id),
		},
	};
	const ctx = {
		Disposing: { Connect() {} },
		AddWindow(spec) {
			state.windows.push(spec);
		},
		AddDialog(spec) {
			state.dialogs.push(spec);
		},
		GetService(name) {
			if (services[name] != null) {
				return services[name];
			}
			throw new Error("no such service: " + name);
		},
	};
	const node = (kind) => (props, children) => ({ kind, props, children });
	const ui = parts.ui === false ? null : { embed: node("embed"), box: node("box"), col: node("col"), row: node("row"), text: node("text"), button: node("button") };
	const call = plugin.create(ctx, { t: (key) => key, ui, callDir: () => "D:/fake/call" });
	return { call, state };
}

// One contribution: the phone window with its normal title bar, always on top. No plugin Dialog (it can't host the page).
{
	const { call, state } = setup({});
	assert.deepEqual(state.windows.map((w) => w.id), ["call"]);
	assert.equal(state.windows[0].alwaysOnTop, true);
	assert.notEqual(state.windows[0].frameless, true);
	assert.equal(call.windowAvailable(), true);
	assert.equal(state.dialogs.length, 0);
}

// The page (with autocall and fill CSS) in the window, centered over Rune's window.
{
	const { call, state } = setup({});
	const [ok, why] = await call.openWindow(bot, "Call · Nyx");
	assert.equal(ok, true);
	assert.equal(why, null);
	assert.equal(state.embeds.length, 1);
	assert.match(state.embeds[0].url, /^http:\/\/127\.0\.0\.1:\d+\/\?bot=b1&autocall=1$/);
	assert.match(state.embeds[0].css, /\.phone\{width:100vw/);
	const { id, opts } = state.opens[0];
	assert.equal(id, "call");
	assert.equal(opts.title, "Call · Nyx");
	assert.equal(opts.alwaysOnTop, true);
	assert.equal(opts.width, 400);
	// Rune's window here: x 100, y 100, 1200 x 800 -> 400 x 752 (800 - 48) centered.
	assert.equal(opts.height, 752);
	assert.equal(opts.x, 100 + (1200 - 400) / 2);
	assert.equal(opts.y, 100 + (800 - 752) / 2);
	const node = state.windows[0].render(null, {});
	assert.equal(node.kind, "embed");
	assert.equal(node.props.embed, "embed-1");

	// The same bot again only brings the window forward; another bot replaces the page.
	await call.openWindow(bot, "Call · Nyx");
	assert.equal(state.embeds.length, 1);
	assert.equal(state.focus, 1);
	assert.equal(state.opens.length, 1, "not moved");
	await call.openWindow({ id: "b2", name: "Bonni", sessionId: "s2" }, "Call · Bonni");
	assert.deepEqual(state.embedCloses, ["embed-1"]);

	// closeWindow closes it and frees the page; the user's X (onClose) frees it too.
	assert.equal(call.closeWindow(), true);
	assert.deepEqual(state.embedCloses, ["embed-1", "embed-2"]);
	assert.equal(call.closeWindow(), false, "nothing left to close");
	await call.openWindow(bot, "Call · Nyx");
	state.windows[0].onClose();
	assert.deepEqual(state.embedCloses, ["embed-1", "embed-2", "embed-3"]);
}

// Scaled monitor (the user's 3440x1440 at 125 %): physical pixels turned into points, centered over Rune.
{
	const { call, state } = setup({
		displays: [{ x: 0, y: 0, width: 3440, height: 1440, workX: 0, workY: 0, workWidth: 3440, workHeight: 1380, primary: true, scale: 1.25 }],
		parent: { x: -8, y: 0, width: 1707, height: 1379, scale: 1.25 },
	});
	const [ok] = await call.openWindow(bot, "Call · Nyx");
	assert.equal(ok, true);
	const { opts } = state.opens[0];
	// Rune's window in points: x -6.4, width 1365.6, height 1103.2 -> 400 x 780 centered.
	assert.equal(opts.width, 400);
	assert.equal(opts.height, 780);
	assert.equal(opts.x, Math.round(-6.4 + (1365.6 - 400) / 2));
	assert.equal(opts.y, Math.round((1103.2 - 780) / 2));
}

// A phone frame: the page gets ?frame=<id> and keeps its own layout (no fill CSS); the window takes the device's
// proportions at the same height. An unknown frame is none.
{
	const { call, state } = setup({});
	const [ok] = await call.openWindow(bot, "Call · Nyx", { frame: "iphone-14-pro" });
	assert.equal(ok, true);
	assert.match(state.embeds[0].url, /&autocall=1&frame=iphone-14-pro$/);
	assert.equal(state.embeds[0].css, undefined, "no fill CSS under a frame");
	const { opts } = state.opens[0];
	assert.equal(opts.width, Math.round(((780 - 24) * 428) / 868) + 24);
	call.closeWindow();
	await call.openWindow(bot, "x", { frame: "nokia-3310" });
	assert.doesNotMatch(state.embeds[1].url, /frame=/);
	assert.match(state.embeds[1].css, /\.phone\{width:100vw/);
	assert.equal(state.opens[1].opts.width, 400);
}

// The page side: frame.mjs only accepts the four vendored devices, and each has its Devices.css rules.
{
	const { frameFromUrl } = await import("../public/frame.mjs");
	const fs = await import("node:fs");
	const css = fs.readFileSync(new URL("../public/devices/devices.css", import.meta.url), "utf8");
	assert.match(css, /MIT License/);
	assert.ok(fs.existsSync(new URL("../public/devices/LICENSE", import.meta.url)));
	for (const id of ["iphone-14-pro", "google-pixel-6-pro", "galaxy-s8", "iphone-8"]) {
		assert.match(css, new RegExp("\\.device-" + id + " \\.device-frame"), id);
	}
	assert.doesNotMatch(css, /^\.device \*,?$/m, "upstream's display:block on every descendant is scoped");
	assert.equal(frameFromUrl("?bot=b&frame=galaxy-s8"), "galaxy-s8");
	assert.equal(frameFromUrl("?frame=__proto__"), null);
	assert.equal(frameFromUrl("?bot=b"), null);
}

// Each missing piece reports "unavailable" so init.js falls back; a refused Open frees the embed.
{
	for (const parts of [{ ui: false }, { windows: false }, { embedsAvailable: false }]) {
		const { call, state } = setup(parts);
		assert.equal(call.windowAvailable(), false, JSON.stringify(parts));
		const [ok, why] = await call.openWindow(bot, "x");
		assert.equal(ok, false);
		assert.equal(why, "call.window.unavailable");
		assert.equal(state.embeds.length, 0);
	}
	const { call, state } = setup({ openThrows: true });
	const [ok, why] = await call.openWindow(bot, "x");
	assert.equal(ok, false);
	assert.equal(why, "call.window.failed");
	assert.deepEqual(state.embedCloses, ["embed-1"], "the page of a refused window is freed");
}

console.log("OK call/window: one always-on-top window, embed with autocall, one window centered over Rune, focus/replace/close, fallbacks");
process.exit(0);
