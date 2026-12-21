const Utf8 = require("./utf8");
// Bots: persistent bots built on OpenCode agents, after Rakazo and OpenBot. A bot is an agent with a face, one
// continuous session (opened in the main view), a memory, skills and routines (OpenCode automations). The plugin adds
// an icon-only left-sidebar section, a settings-style panel per bot, a new-bot dialog and a settings page.

const plugin = require("@opencode/plugin");
const Model = require("./model");
const Routines = require("./routines");
const Chat = require("./chat");
const View = require("./view");
const Avatar = require("./avatar");
const AgentFile = require("./agentfile");
const Workspace = require("./workspace");
const Team = require("./team");
const ContextPolicy = require("./context-policy");
const ContextLedger = require("./context-ledger");
const ContextRunner = require("./context-runner");
const ContextSettings = require("./context-settings");
const PromptSync = require("./prompt-sync");
const Handoff = require("./handoff");

const PANEL = "bots";

// Seconds on a monotonic clock for animation and burst timing (the Luau code used os.clock).
function clock() {
	return Utf8.clock();
}

/**
 * @typedef {{ state: string, since: number, prev: string | null, prevAge: number, changed: number, busySince: number, wasBusy: boolean }} Live
 */

module.exports = plugin.defineWindow((ctx) => {
	const i18n = ctx.GetService("I18n");
	const server = ctx.GetService("Server");
	const layout = ctx.GetService("Layout");
	const store = ctx.GetService("Store");
	const toast = ctx.GetService("Toast");
	const sessions = ctx.GetService("Sessions");
	const process = ctx.GetService("Process");
	const models = ctx.GetService("Models");
	const system = ctx.GetService("System");

	// Pin the file and path backends from the host's OS before any bot write. "App" is absent on older hosts, so guard
	// the read: each backend then keeps its own PowerShell-first probe as the fallback. setPlatform ignores values it
	// does not know ("macos", "web"), so those also fall back to the probe.
	let appService = null;
	let value;
	try {
		appService = ctx.GetService("App");
		value = appService != null ? appService.Platform : undefined;
	} catch (e) {
		// No App service: the existing probe decides the backend. setPlatform below ignores undefined.
		appService = null;
	}
	const pathExample = value === "windows" ? "C:\\Users\\you\\OpenCode Bots" : "/Users/you/OpenCode Bots";
	AgentFile.setPlatform(value);
	Workspace.setPlatform(value);
	try {
		AgentFile.setHttp(ctx.GetService("Http"));
	} catch (e) {
		// No Http service: remote bots mode stays unavailable; local files still work.
	}
	// Host-native file picker (no privileged capability); macOS falls back to osascript in agentfile.js
	// when an older host does not expose it.
	try {
		const workspace = ctx.GetService("Workspace");
		if (workspace != null && typeof workspace.PickFileAsync === "function") {
			AgentFile.setPicker({
				pickFiles: (opts) => {
					const options = { multiple: !(opts && opts.multi === false) };
					if (opts && typeof opts.title === "string" && opts.title !== "") {
						options.title = opts.title;
					}
					if (opts && Array.isArray(opts.extensions) && opts.extensions.length > 0) {
						options.extensions = opts.extensions;
					}
					return workspace.PickFileAsync(options);
				},
			});
		} else {
			AgentFile.setPicker(null);
		}
	} catch (e) {
		AgentFile.setPicker(null);
	}

	Avatar.setImages(ctx.GetService("Images"));

	function t(key, args) {
		return i18n.T(key, args);
	}

	const deps = { server, toast, t, models, remoteChat: (method, path, body, timeout) => AgentFile.remoteOpenCodeCall(method, path, body, timeout) };
	const bots = store.Value("bots", {});
	const prefs = store.Value("prefs", { sidebarSize: "medium", followPointer: true, defaultMaterial: "solid", recent: [] });
	AgentFile.setRemote({ url: getPrefs().botsRemoteUrl, token: getPrefs().botsRemoteToken });
	const changed = ctx.CreateSignal();
	let agentsVersion = 0;
	const anim = ctx.CreateSignal();
	let disposed = false;
	ctx.Disposing.Connect(() => {
		disposed = true;
	});

	// The store hands records back as data objects: their lists (memories, archive, open work, skills, history) are
	// index-keyed, not arrays, so for...of, spread and .length fail on them. Every reader downstream gets plain arrays
	// from here instead. The result is cached while the store keeps returning the same value, so identity stays stable
	// and writeFiles can still tell "compaction changed nothing" by comparing references.
	let botsCache = { source: null, value: {} };
	function getBots() {
		const value = bots.Get();
		const source = typeof value === "object" && value !== null ? value : {};
		if (botsCache.source === source) {
			return botsCache.value;
		}
		const normalized = {};
		for (const [id, bot] of Object.entries(source)) {
			normalized[id] = typeof bot === "object" && bot !== null ? Model.withLists(bot) : bot;
		}
		botsCache = { source, value: normalized };
		return normalized;
	}

	function setBots(nextBots) {
		bots.Set(nextBots);
		changed.Fire();
	}

	// A record written by an older build or hand-edited may miss fields; fill them once on load so render never indexes
	// undefined. The store is written back only when something actually changed.
	function normalizeBots() {
		const all = getBots();
		const nextBots = {};
		let dirty = false;
		for (const [id, value] of Object.entries(all)) {
			if (typeof value !== "object" || value === null) {
				dirty = true;
				continue;
			}
			const bot = { ...value };
			if (typeof bot.name !== "string") {
				bot.name = id;
				dirty = true;
			}
			if (typeof bot.avatarId !== "string" || !Model.AVATARS.includes(bot.avatarId)) {
				bot.avatarId = "cat";
				dirty = true;
			}
			if (typeof bot.color !== "string") {
				bot.color = Avatar.defaultColor(bot.avatarId);
				dirty = true;
			}
			if (typeof bot.createdAt !== "number") {
				bot.createdAt = Model.now();
				dirty = true;
			}
			if (typeof bot.memories !== "object" || bot.memories === null) {
				bot.memories = [];
				dirty = true;
			}
			// Bots created before bases existed keep base undefined; they inherit Build like new bots.
			if (bot.owned === true && bot.base !== "build" && bot.base !== "plan") {
				bot.base = "build";
				dirty = true;
			}
			nextBots[id] = bot;
		}
		if (dirty) {
			setBots(nextBots);
		}
	}
	normalizeBots();

	function getPrefs() {
		const value = prefs.Get();
		return typeof value === "object" && value !== null ? value : {};
	}

	function setPref(key, value) {
		const nextPrefs = { ...getPrefs() };
		nextPrefs[key] = value;
		prefs.Set(nextPrefs);
		changed.Fire();
	}

	function selectedBot() {
		const all = getBots();
		const id = getPrefs().selected;
		if (typeof id === "string" && all[id] != null) {
			return all[id];
		}
		const first = Object.values(all)[0];
		return first ?? null;
	}

	function updateBot(id, patch) {
		const all = getBots();
		const current = all[id];
		if (current == null) {
			return;
		}
		const nextBot = { ...current };
		for (const [key, value] of Object.entries(patch)) {
			nextBot[key] = value;
		}
		const nextBots = { ...all };
		nextBots[id] = nextBot;
		setBots(nextBots);
	}

	// Layout.OpenSession is fork-only: the official Rune 1.15 reports the same contract but has no such method. Probe
	// the call so the plugin stays natural to both hosts.
	function openSession(id) {
		try {
			layout.OpenSession(id);
			return true;
		} catch (e) {
			return false;
		}
	}

	// The official host exposes Tabs.Open, which opens/focuses a session tab and closes Settings; Layout.OpenSession is
	// fork-only. Prefer Tabs so clicking a bot always lands in its chat.
	function openTab(id) {
		let tabs;
		try {
			tabs = ctx.GetService("Tabs");
		} catch (e) {
			return false;
		}
		if (tabs == null || typeof tabs.Open !== "function") {
			return false;
		}
		let opened = true;
		let tabId;
		try {
			tabId = tabs.Open({ sessionId: id, focus: true });
		} catch (e) {
			opened = false;
		}
		return opened && tabId != null;
	}

	// A press on a bot that has no chat yet is "talk to it", not "open its settings": the chat is made first and
	// opened, exactly as the panel's Start chat button does. A second press while the first is still creating (the
	// host has to register the folder and the session) joins the one in flight instead of making a second chat.
	const starting = {};

	// Opening a chat is also what tells the sidebar which bots matter: the grid is capped, so the ones in view are the
	// main bot and the last ones used. One prefs write carries both, as before (recent list first, the newest on top,
	// never longer than a few screens' worth).
	function rememberBot(id) {
		const current = getPrefs();
		const recent = [id];
		for (const entry of Model.toList(current.recent)) {
			if (entry !== id && recent.length < 40) {
				recent.push(entry);
			}
		}
		prefs.Set({ ...current, selected: id, recent });
		changed.Fire();
	}

	// The key of the listed server that hosts remote bots: exact endpoint match
	// with the companion's reported OpenCode URL when possible, else the port,
	// else the only non-local server listed. Null when ambiguous or unavailable.
	async function remoteServerKey() {
		let servers;
		try {
			servers = ctx.GetService("Servers");
		} catch (e) {
			return null;
		}
		if (!servers || typeof servers.List !== "function") {
			return null;
		}
		const entries = servers.List() || [];
		const info = typeof AgentFile.remoteInfo === "function" ? await AgentFile.remoteInfo() : null;
		const wanted = info != null && typeof info.openCodeUrl === "string" ? info.openCodeUrl.replace(/\/+$/, "") : "";
		if (wanted !== "" && typeof servers.Endpoint === "function") {
			const endpointOf = (key) => {
				try {
					const ep = servers.Endpoint(key);
					return ep != null && typeof ep.url === "string" ? ep.url.replace(/\/+$/, "") : "";
				} catch (e) {
					return "";
				}
			};
			const byUrl = entries.filter((e) => endpointOf(e.key) === wanted);
			if (byUrl.length === 1) {
				return byUrl[0].key;
			}
			const port = (wanted.match(/:(\d+)\/?$/) || [])[1];
			if (port) {
				const byPort = entries.filter((e) => endpointOf(e.key).endsWith(":" + port));
				if (byPort.length === 1) {
					return byPort[0].key;
				}
			}
		}
		const remotes = entries.filter((e) => e != null && e.isLocal !== true);
		return remotes.length === 1 ? remotes[0].key : null;
	}

	// A bot's chat lives on its own server: switching the window to that server
	// before opening the tab is what makes the click land in the chat instead of
	// on a "session not found on this server" tab. No-op without a known key.
	async function connectBotServer(bot) {
		let servers;
		try {
			servers = ctx.GetService("Servers");
		} catch (e) {
			return;
		}
		if (!servers || typeof servers.Connect !== "function" || typeof servers.Current !== "function") {
			return;
		}
		let key = typeof bot.serverKey === "string" && bot.serverKey !== "" ? bot.serverKey : null;
		if (key == null) {
			if (!(typeof AgentFile.isRemote === "function" && AgentFile.isRemote())) {
				return;
			}
			key = await remoteServerKey();
			if (key != null && getBots()[bot.id] != null) {
				updateBot(bot.id, { serverKey: key });
			}
		}
		if (key == null || servers.Current() === key) {
			return;
		}
		try {
			servers.Connect(key);
		} catch (e) {}
	}

	async function openChat(bot) {
		await connectBotServer(bot);
		if (typeof bot.directory === "string" && Workspace.trim(bot.directory) !== "") {
			try {
				await Workspace.ensure(process, Workspace.trim(bot.directory));
			} catch (e) {
				// A missing folder must not stop the chat from opening; the reveal/move actions recreate it.
			}
		}
		rememberBot(bot.id);
		if (bot.sessionId != null) {
			markBotOwner(bot, bot.sessionId);
		}
		if (bot.sessionId == null) {
			if (starting[bot.id] === true) {
				return;
			}
			starting[bot.id] = true;
			try {
				await startChat(bot);
			} catch (e) {
				fail(errorText(e));
			} finally {
				delete starting[bot.id];
			}
			return;
		}
		if (openTab(bot.sessionId)) {
			// The bot's settings tab is listed beside its chat without taking the view (Rakazo's right-hand panel).
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId, background: true });
			} catch (e) {
				// Panel listing is cosmetic; the chat is already open.
			}
		} else if (openSession(bot.sessionId)) {
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId, background: true });
			} catch (e) {
				// Same as above.
			}
		} else {
			let openedPanel = false;
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId });
				openedPanel = true;
			} catch (e) {
				openedPanel = false;
			}
			if (!openedPanel) {
				try {
					layout.OpenPanel(PANEL);
				} catch (e) {
					// The chat itself is what matters; without a panel the bot still opens from its tab.
				}
			}
		}
	}

	// Background compaction state (context-runner.js): per-session policy state, the usage ledger and activity.
	let contextState = { policyBySession: {}, ledger: ContextLedger.empty(), lastActivity: {} };
	// Agent-file rewrites held back so the session's prompt cache survives (prompt-sync.js).
	let promptPending = {};
	// Bots whose session the host just folded: their held-back rewrite is free now.
	const foldedBots = {};
	// When a bot's session this window does not hold last showed new messages (reviewMemories reads those by HTTP).
	const externalActivity = {};

	async function writeFiles(bot) {
		const started = Math.floor(Date.now() / 1000);
		const err = await writeFilesNow(bot);
		if (err == null) {
			// Whatever this write carried is on disk now: a rewrite held back before it started has nothing left to do.
			const held = PromptSync.pending(promptPending, bot.id);
			if (held != null && (typeof held.since !== "number" || held.since < started)) {
				promptPending = PromptSync.clear(promptPending, bot.id);
				delete foldedBots[bot.id];
			}
		}
		return err;
	}

	async function writeFilesNow(bot) {
		const memories = bot.memories;
		if (memories != null) {
			const compacted = Model.compact(memories);
			if (compacted !== memories) {
				const copy = { ...bot };
				copy.memories = compacted;
				updateBot(bot.id, { memories: compacted });
				bot = copy;
			}
		}
		return await AgentFile.write(process, bot, getPrefs().mainBot === bot.id);
	}

	// Serializes writes per bot: never two at once for the same id. A request that arrives while one runs marks the id
	// dirty; when it finishes, the latest record (re-read from the store) is written again. `fallback` covers a bot
	// created but not stored yet.
	const writing = {};
	const pendingWriteBots = {};
	async function writeBot(id, fallback) {
		if (writing[id]) {
			pendingWriteBots[id] = true;
			return null;
		}
		writing[id] = true;
		let err = null;
		let explicit = fallback;
		do {
			pendingWriteBots[id] = false;
			let bot = getBots()[id];
			if (bot == null && explicit != null) {
				bot = explicit;
				explicit = null;
			}
			if (bot == null) {
				break;
			}
			err = await writeFiles(bot);
		} while (pendingWriteBots[id]);
		delete writing[id];
		return err;
	}

	function refreshAgents() {
		agentsVersion += 1;
		changed.Fire();
	}

	// The parent folder from Settings, or <home>/OpenCode Bots the first time a bot needs one.
	// Returns [root, err].
	async function botsRoot() {
		// App is optional: resolve the shared platform before trim/isAbsolute below, which cannot yield.
		Workspace.setPlatform(await AgentFile.platform(process));
		const saved = getPrefs().botsRoot;
		let root = typeof saved === "string" ? Workspace.trim(saved) : "";
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote() && root !== "" && !Workspace.isAbsolute(root)) {
			// A bots folder saved by local mode (e.g. a Windows path) is not a server
			// path: fall through to the companion default root instead of failing.
			root = "";
		}
		if (root === "") {
			root = await Workspace.defaultRoot(process);
			if (root === "") {
				return [null, t("workspace.noHome")];
			}
			const err = await Workspace.ensure(process, root);
			if (err != null) {
				return [null, err];
			}
			setPref("botsRoot", root);
		}
		if (!Workspace.isAbsolute(root)) {
			return [null, t("workspace.badRoot", { example: pathExample })];
		}
		return [root, null];
	}

	// Makes <root>\<agentId>, registers it, and refuses it when OpenCode still calls a parent the project.
	// `existing` keeps a bot in the folder it already has when the parent setting changes.
	// Returns [directory, err].
	async function prepareFolder(agentId, name, existing) {
		// Same reason as botsRoot: trim/join/same run before the first async refresh when a root is already saved.
		Workspace.setPlatform(await AgentFile.platform(process));
		if (!Workspace.safeChild(agentId)) {
			return [null, t("workspace.badRoot", { example: pathExample })];
		}
		let directory = typeof existing === "string" ? Workspace.trim(existing) : "";
		if (directory === "") {
			const [root, rootErr] = await botsRoot();
			if (rootErr != null || root == null) {
				return [null, rootErr];
			}
			directory = Workspace.join(root, agentId);
		}
		const made = await Workspace.ensure(process, directory);
		if (made != null) {
			return [null, made];
		}
		const [loc, locErr] = await Chat.location(deps, directory);
		if (locErr != null || loc == null) {
			return [null, locErr ?? t("workspace.notRegistered")];
		}
		const own = Workspace.same(loc.projectDirectory, directory) || Workspace.same(loc.canonical, directory);
		if (!own) {
			const parent = loc.projectDirectory !== "" ? loc.projectDirectory : loc.canonical;
			if (parent === "") {
				return [null, t("workspace.notRegistered")];
			}
			return [null, t("workspace.notOwn", { parent })];
		}
		if (loc.projectId !== "") {
			await Chat.renameProject(deps, loc.projectId, name);
		}
		return [directory, null];
	}

	function fail(message) {
		toast.Show({ title: t("toast.error"), description: message, variant: "error" });
	}

	// Sessions.SetOwner (contract 1.22) marks a bot's own chat with its short name so it stands out in session lists.
	// Older hosts without SetOwner keep working without a badge; bot chats never set hideFromList.
	function setSessionOwner(sessionId, spec) {
		if (typeof sessionId !== "string" || sessionId === "") {
			return;
		}
		try {
			if (sessions == null || typeof sessions.SetOwner !== "function") {
				return;
			}
			sessions.SetOwner(sessionId, spec);
		} catch (e) {
			// Host rejected the ownership annotation: the chat still works, only the badge is absent.
		}
	}

	function markBotOwner(bot, sessionId) {
		if (bot == null) {
			return;
		}
		const id = typeof sessionId === "string" && sessionId !== "" ? sessionId : bot.sessionId;
		if (typeof id !== "string" || id === "") {
			return;
		}
		setSessionOwner(id, { badge: Model.badgeName(bot.name) });
	}

	function clearBotOwner(sessionId) {
		if (typeof sessionId !== "string" || sessionId === "") {
			return;
		}
		for (const bot of Object.values(getBots())) {
			if (bot != null && bot.sessionId === sessionId) {
				return;
			}
		}
		setSessionOwner(sessionId, null);
	}

	async function startChat(bot) {
		await connectBotServer(bot);
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			toast.Show({ title: t("toast.error"), description: folderErr ?? t("workspace.notRegistered"), variant: "error" });
			return;
		}
		const [sessionId, err] = await Chat.createSession(deps, bot.agentId, directory);
		if (err != null || sessionId == null) {
			toast.Show({ title: t("toast.error"), description: err ?? t("toast.noSession"), variant: "error" });
			return;
		}
		await Chat.renameSession(deps, sessionId, bot.name);
		markBotOwner(bot, sessionId);
		const all = getBots();
		const nextBots = { ...all };
		const updated = { ...bot };
		updated.sessionId = sessionId;
		updated.directory = directory;
		nextBots[bot.id] = updated;
		setBots(nextBots);
		openChat(updated);
	}

	/** @type {Record<string, Live>} */
	const live = {};
	let hovered = null;

	function liveOf(bot) {
		let entry = live[bot.id];
		if (entry == null) {
			const now = clock();
			entry = { state: "idle", since: now, prev: null, prevAge: 0, changed: now - 10, busySince: 0, wasBusy: false };
			live[bot.id] = entry;
		}
		return entry;
	}

	function setState(entry, state, now) {
		if (entry.state !== state) {
			entry.prev = entry.state;
			entry.prevAge = now - entry.since;
			entry.state = state;
			entry.since = now;
			entry.changed = now;
		}
	}

	// The bot's state from its session: waiting while it needs the user, thinking then working while a turn runs,
	// done for a while after it, blocked when the turn failed, idle otherwise. "waiting" needs the detailed status
	// (1.15+); on 1.13 the busy and lastErrorStatus pair drives the rest as before.
	function tickLive() {
		const now = clock();
		let changed = false;
		let busyAny = false;
		for (const bot of Object.values(getBots())) {
			const entry = liveOf(bot);
			const before = entry.state;
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
			const status = session != null && typeof session.status === "string" ? session.status : null;
			const waiting = status === "waiting-permission" || status === "waiting-question";
			const busy = session != null && (session.busy === true || status === "busy");
			if (waiting) {
				if (!entry.wasBusy) {
					entry.busySince = now;
				}
				setState(entry, "waiting", now);
			} else if (busy) {
				// A turn resuming after a permission or a question starts its thinking beat again.
				if (!entry.wasBusy || entry.state === "waiting") {
					entry.busySince = now;
				}
				setState(entry, now - entry.busySince < 2.2 ? "thinking" : "working", now);
			} else if (entry.wasBusy) {
				const failed = status === "error" || (session != null && session.lastErrorStatus != null);
				setState(entry, failed ? "blocked" : "done", now);
			} else if (status === "error") {
				setState(entry, "blocked", now);
			} else if (entry.state === "waiting") {
				setState(entry, "idle", now);
			} else if (entry.state === "done" && now - entry.since > 8) {
				setState(entry, "idle", now);
			}
			if (entry.wasBusy !== (busy || waiting)) {
				changed = true;
			}
			entry.wasBusy = busy || waiting;
			if (entry.state !== before) {
				changed = true;
			}
			if (entry.wasBusy) {
				busyAny = true;
			}
		}
		if (Avatar.pending()) {
			// A requested frame is still decoding (or was just re-requested after the host evicted
			// its id): keep repainting until it settles, even with an idle fleet.
			busyAny = true;
		}
		return { changed: changed, busy: busyAny };
	}

	function statusOf(bot) {
		return liveOf(bot).state;
	}

	// Five clicks inside 1.2 s celebrate with the avatar's own `done` pose (spin, lift, ribbons).
	const bursts = {};
	function bumpBot(id) {
		const now = clock();
		let burst = bursts[id];
		if (burst == null || now - burst.last > 2.0) {
			burst = { count: 0, last: now, untilAt: 0 };
		}
		burst.count += 1;
		burst.last = now;
		if (burst.count >= 4 && burst.untilAt <= now) {
			burst.count = 0;
			burst.untilAt = now + 2.5;
		}
		bursts[id] = burst;
		anim.Fire();
	}

	// A press opens the chat; a second press on the same bot within DOUBLE_PRESS seconds also brings the bot's panel
	// (its settings tab beside the chat) to the front. Rune reports presses only, so the double click is timed here.
	const DOUBLE_PRESS = 0.4;
	const lastPress = {};
	function pressBot(bot) {
		const now = clock();
		const previous = lastPress[bot.id];
		const double = previous != null && now - previous <= DOUBLE_PRESS;
		if (double) {
			delete lastPress[bot.id];
		} else {
			lastPress[bot.id] = now;
		}
		bumpBot(bot.id);
		openChat(bot);
		if (double) {
			const sessionId = (getBots()[bot.id] ?? bot).sessionId;
			if (sessionId != null) {
				try {
					layout.OpenPanel(PANEL, { sessionId });
				} catch (e) {
					// The chat is already open; the panel is the extra.
				}
			}
		}
	}

	// Returns [state, age, blend]: the view reads it as `const [state, age, blend] = deps.animation(bot)`.
	function animation(bot) {
		const now = clock();
		const burst = bursts[bot.id];
		if (burst != null && burst.untilAt > now) {
			return ["done", now - (burst.untilAt - 2.5), null];
		}
		const entry = liveOf(bot);
		let blend = null;
		if (entry.prev != null && now - entry.changed < 0.4) {
			blend = { state: entry.prev, mood: "neutral", age: entry.prevAge, t: (now - entry.changed) / 0.4 };
		}
		return [entry.state, now - entry.since, blend];
	}

	// Where the pointer is over the bots row: which bot and which of its 3x3 cells. Rune reports only enter and leave,
	// so each tile is split into cells and the eyes follow the cell the pointer is in; the other bots look toward it.
	let pointer = null;
	function setHover(id, x, y) {
		if (id == null) {
			if (pointer != null) {
				pointer = null;
				hovered = null;
				anim.Fire();
			}
			return;
		}
		pointer = { id, x: x ?? 0, y: y ?? 0 };
		hovered = id;
		anim.Fire();
	}

	// The pointer over the bots section but not on a tile (the space around and between the bots, the heading). The
	// section-wide grid calls this; kept apart from `pointer` so a tile's leave and a band cell's enter, which can
	// arrive in either order, never cancel each other. The key identifies the cell, so a stale leave cannot clear a
	// newer enter.
	let band = null;
	function setBand(x, y, key) {
		if (x == null) {
			if (key == null || (band != null && band.key === key)) {
				band = null;
				anim.Fire();
			}
			return;
		}
		band = { key: key ?? "", x, y: y ?? 0 };
		anim.Fire();
	}

	// Only the tile that owns the pointer may clear it: moving between two cells fires leave and enter, and the leave
	// of the old cell must not undo the enter of the new one.
	function clearHover(id) {
		if (pointer != null && pointer.id === id) {
			pointer = null;
			hovered = null;
			anim.Fire();
		}
	}

	// `order` is the list of bot ids in the row, left to right.
	function gazeFor(bot, order) {
		if (getPrefs().followPointer === false) {
			return null;
		}
		const at = pointer;
		if (at == null) {
			const over = band;
			if (over == null) {
				return null;
			}
			// The tiles are one horizontal line: a bot looks toward the band cell from its own place on that line,
			// so the eyes reach the pointer in the empty space instead of only on the bot itself.
			// Positions are 1-based, as in the Luau source, so `index === 0` means "not in the row".
			let index = 0;
			for (let position = 0; position < order.length; position++) {
				if (order[position] === bot.id) {
					index = position + 1;
				}
			}
			if (index === 0 || order.length === 0) {
				return null;
			}
			const centre = ((index - 0.5) / order.length) * 2 - 1;
			const dx = (over.x - centre * 0.8) * 0.9;
			return {
				x: Math.max(-1, Math.min(1, dx)),
				y: over.y * 0.7,
				weight: 0.7,
			};
		}
		if (at.id === bot.id) {
			return { x: at.x, y: at.y, weight: 1 };
		}
		let mine = 0;
		let theirs = 0;
		for (let position = 0; position < order.length; position++) {
			const id = order[position];
			if (id === bot.id) {
				mine = position + 1;
			} else if (id === at.id) {
				theirs = position + 1;
			}
		}
		if (mine === 0 || theirs === 0) {
			return null;
		}
		return { x: theirs > mine ? 0.9 : -0.9, y: at.y * 0.5, weight: 0.8 };
	}

	// Waits until the server lists an agent whose file was just written (OpenCode watches its agents folder).
	async function waitAgent(id) {
		for (let attempt = 0; attempt < 20; attempt++) {
			server.Invalidate("/api/agent");
			const [json] = await Chat.request(deps, "GET", "/api/agent");
			for (const agent of Model.listOf(json)) {
				if (typeof agent === "object" && agent !== null && agent.id === id) {
					return true;
				}
			}
			await task.wait(0.5);
		}
		return false;
	}

	// Creates an owned bot: writes its files, waits for OpenCode to load the agent, then opens its session (or moves
	// spec.sessionId, an existing chat, onto the new agent). Async: it waits for the agent to load.
	async function createBot(spec) {
		const all = getBots();
		// An agent that already answers on /api/agent (made by hand, or a bot file from another install) is taken too:
		// its file must not be overwritten.
		const taken = {};
		for (const key of Object.keys(all)) {
			taken[key] = true;
		}
		server.Invalidate("/api/agent");
		const [json] = await Chat.request(deps, "GET", "/api/agent");
		for (const agent of Model.listOf(json)) {
			if (typeof agent === "object" && agent !== null && typeof agent.id === "string") {
				taken[agent.id] = true;
			}
		}
		// Adoption: an existing server agent (made by hand, or a bot file written by a
		// previous attempt whose record was never saved) becomes a bot as-is: its file
		// is left untouched and no wait for it to load is needed, because it already did.
		const adoptId = typeof spec.agentId === "string" ? spec.agentId.trim() : "";
		const adopting = adoptId !== "";
		let existingAgent = null;
		let canonicalId = adoptId;
		if (adopting) {
			if (adoptId.length > 64 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(adoptId)) {
				fail(t("new.adoptInvalid"));
				return null;
			}
			if (all[adoptId] != null) {
				fail(t("new.adoptAlreadyBot"));
				return null;
			}
			// Resolved from the list already fetched above: the single-agent endpoint
			// is not supported by every server version, and some servers list agents
			// by name rather than id (match either, any case).
			const wanted = adoptId.toLowerCase();
			const listed = Model.listOf(json);
			existingAgent =
				(Array.isArray(listed) ? listed : []).find(
					(a) =>
						a != null &&
						typeof a === "object" &&
						((typeof a.id === "string" && a.id.toLowerCase() === wanted) ||
							(typeof a.name === "string" && a.name.toLowerCase() === wanted)),
				) ?? null;
			if (existingAgent == null) {
				fail(t("new.adoptNotFound"));
				return null;
			}
			// The record must point at the id the server uses, not at what was typed.
			const listedId = typeof existingAgent.id === "string" && existingAgent.id !== "" ? existingAgent.id : "";
			const listedName = typeof existingAgent.name === "string" && existingAgent.name !== "" ? existingAgent.name : "";
			canonicalId = listedId !== "" ? listedId : listedName !== "" ? listedName : adoptId;
		}
		const id = adopting ? canonicalId : Model.slug(spec.name, taken);
		const base = spec.base ?? "build";
		const bot = {
			id,
			agentId: id,
			base,
			sessionId: null,
			name: spec.name,
			avatarId: spec.avatarId,
			color: spec.color,
			material: spec.material,
			owned: true,
			description: spec.description ? spec.description : spec.name,
			instructions: spec.instructions,
			model: spec.model,
			permission: spec.permission ?? (base === "plan" ? "readonly" : "ask"),
			skillsMode: spec.skillsMode === "selected" ? "selected" : "all",
			skills: Array.isArray(spec.skills) ? spec.skills : [],
			ownSkills: Array.isArray(spec.ownSkills) ? spec.ownSkills : [],
			knowledge: Array.isArray(spec.knowledge) ? spec.knowledge : [],
			memories: spec.memories ?? [],
			history: [],
			routineMeta: spec.routineMeta ?? {},
			createdAt: spec.createdAt ?? Model.now(),
		};
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote()) {
			const key = await remoteServerKey();
			if (key != null) {
				bot.serverKey = key;
			}
		}
		if (adopting) {
			bot.owned = false;
			bot.instructions = "";
			bot.model = Model.agentModel(existingAgent);
			if (!spec.avatarId) {
				bot.avatarId = "cat";
				bot.color = Avatar.defaultColor("cat");
			}
			if (!spec.name) {
				bot.name = canonicalId;
			}
			if (!spec.description) {
				bot.description = Model.agentDescription(existingAgent) || bot.name;
			}
		}
		const writeErr = await writeBot(id, bot);
		if (writeErr != null) {
			fail(writeErr);
			return null;
		}
		if (!adopting && !(await waitAgent(id))) {
			fail(t("toast.agentNotLoaded"));
			return null;
		}
		if (typeof spec.sessionId === "string") {
			const moveErr = await Chat.setAgent(deps, spec.sessionId, id);
			if (moveErr != null) {
				fail(moveErr);
				return null;
			}
			bot.sessionId = spec.sessionId;
		} else {
			const [directory, folderErr] = await prepareFolder(id, spec.name, null);
			if (folderErr != null || directory == null) {
				fail(folderErr ?? t("workspace.notRegistered"));
				const saved = { ...getBots() };
				saved[id] = bot;
				setBots(saved);
				refreshAgents();
				if (!spec.quiet) {
					setPref("selected", id);
				}
				return bot;
			}
			bot.directory = directory;
			const [sessionId, err] = await Chat.createSession(deps, id, directory);
			if (err != null || sessionId == null) {
				fail(err ?? t("toast.noSession"));
				return null;
			}
			await Chat.renameSession(deps, sessionId, spec.name);
			bot.sessionId = sessionId;
		}
		markBotOwner(bot, bot.sessionId);
		const nextBots = { ...getBots() };
		nextBots[id] = bot;
		setBots(nextBots);
		refreshAgents();
		if (!spec.quiet) {
			setPref("selected", id);
		}
		return bot;
	}

	// A bot adopted before adoption made copies: turn it into an owned one, keeping its chat, memory and routines.
	async function makeEditable(bot) {
		const [agentFound] = await Chat.agent(deps, bot.agentId);
		const agent = agentFound ?? {};
		const made = await createBot({
			name: bot.name,
			description: Model.agentDescription(agent),
			instructions: Model.agentInstructions(agent),
			model: Model.agentModel(agent),
			avatarId: bot.avatarId,
			color: bot.color,
			material: bot.material,
			memories: bot.memories,
			routineMeta: bot.routineMeta,
			sessionId: bot.sessionId,
			createdAt: bot.createdAt,
		});
		if (made != null) {
			const nextBots = { ...getBots() };
			delete nextBots[bot.id];
			setBots(nextBots);
			setPref("selected", made.id);
		}
		return made;
	}

	// The context preferences (compaction threshold, idle compaction, deferred prompt updates, teammate reply cap),
	// always read normalized so a hand-edited or older store never reaches the policy as garbage.
	function contextSettings() {
		return ContextSettings.normalize(getPrefs().context);
	}

	// Seconds since a bot's session last changed, as the compaction runner measured it; 0 when unknown, so an unseen
	// session counts as active and keeps its cache.
	function idleOf(bot) {
		const entry = bot != null && bot.sessionId != null ? contextState.lastActivity[bot.sessionId] : undefined;
		const at = entry != null && typeof entry.at === "number" ? entry.at : null;
		return at == null ? 0 : Math.max(0, Math.floor(Date.now() / 1000) - at);
	}

	// The busy rule tickLive uses: a turn running, or one waiting on the user (permission or question).
	function sessionBusy(session) {
		if (session == null) {
			return false;
		}
		const status = typeof session.status === "string" ? session.status : null;
		return session.busy === true || status === "busy" || status === "waiting-permission" || status === "waiting-question";
	}

	// Saves a bot and rewrites its files shortly after, once for a burst of edits. `reason` says why (prompt-sync.js):
	// what the bot learns on its own is held back while its session is warm; anything else is written at once.
	const pendingWrite = {};
	const pendingRename = {};
	const pendingReasons = {};
	function saveBot(id, patch, quiet, reason) {
		const before = getBots()[id];
		if (before == null) {
			return;
		}
		if (patch.instructions != null && patch.instructions !== before.instructions && (before.instructions ?? "") !== "") {
			const history = [...(before.history ?? [])];
			history.unshift({ text: before.instructions ?? "", at: Model.now() });
			while (history.length > 10) {
				history.pop();
			}
			patch.history = history;
		}
		updateBot(id, patch);
		if (patch.name != null && patch.name !== before.name) {
			pendingRename[id] = true;
		}
		const reasons = pendingReasons[id] ?? [];
		reasons.push(typeof reason === "string" ? reason : "user");
		pendingReasons[id] = reasons;
		if (pendingWrite[id]) {
			return;
		}
		pendingWrite[id] = true;
		task.spawn(async () => {
			await task.wait(0.6);
			delete pendingWrite[id];
			const burst = pendingReasons[id] ?? [];
			delete pendingReasons[id];
			const bot = getBots()[id];
			if (bot == null) {
				return;
			}
			if (contextSettings().deferPrompt && !pendingRename[id]) {
				// One immediate reason in the burst makes the whole write immediate.
				const deferred = burst.length > 0 && burst.every((r) => PromptSync.DEFERRED.includes(r));
				const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
				const planned = PromptSync.plan(promptPending, {
					botId: id,
					reason: deferred ? burst[0] : "user",
					now: Math.floor(Date.now() / 1000),
					idleS: idleOf(bot),
					busy: sessionBusy(session),
					hasSession: bot.sessionId != null,
				});
				promptPending = planned.state;
				if (!planned.write) {
					// The record is saved; only the agent file waits. The fact is already in this session's context.
					return;
				}
			}
			if (pendingRename[id]) {
				delete pendingRename[id];
				const directory = bot.directory;
				const loc = typeof directory === "string" && directory !== "" ? (await Chat.location(deps, directory))[0] : null;
				if (
					loc != null &&
					typeof directory === "string" &&
					(Workspace.same(loc.projectDirectory, directory) || Workspace.same(loc.canonical, directory))
				) {
					await Chat.renameProject(deps, loc.projectId, bot.name);
				}
				if (bot.sessionId != null) {
					await Chat.renameSession(deps, bot.sessionId, bot.name);
				}
			}
			const err = await writeBot(id);
			server.Invalidate("/api/agent");
			refreshAgents();
			if (err != null) {
				fail(err);
			} else if (!quiet) {
				toast.Show({ title: t("toast.saved"), variant: "success" });
			}
		});
	}

	// Memory (Rakazo's MEMORY.md, OpenBot's agent memories). A topic key rewrites that fact and archives the old
	// line. Origin "manual" is the user's; automatic review and other bots do not replace or delete it.
	// Returns [saved, reason] with reason "secret" | "empty" | "protected".
	function addMemory(id, text, origin, by, topic) {
		const bot = getBots()[id];
		if (bot == null) {
			return [false, "empty"];
		}
		const [memories, archive, reason] = Model.remember(bot.memories ?? [], bot.archive ?? [], text, origin, topic, by);
		if (memories == null) {
			return [false, reason];
		}
		saveBot(id, { memories, archive }, origin !== "manual", origin === "automatic" ? "memory-auto" : "user");
		return [true, null];
	}

	// Returns [saved, reason] with reason "empty" | "protected" | null.
	function editMemory(id, memoryId, patch, actor) {
		const bot = getBots()[id];
		if (bot == null) {
			return [false, "empty"];
		}
		const memories = [];
		let found = false;
		for (const memory of bot.memories ?? []) {
			if (memory.id === memoryId) {
				found = true;
				if (actor === "bot" && memory.origin === "manual") {
					return [false, "protected"];
				}
				if (patch != null) {
					const copy = { ...memory };
					for (const [key, value] of Object.entries(patch)) {
						copy[key] = value;
					}
					if (patch.essential != null && actor !== "bot") {
						copy.pinned = patch.essential === true;
					}
					memories.push(copy);
				}
			} else {
				memories.push(memory);
			}
		}
		if (!found) {
			return [false, null];
		}
		saveBot(id, { memories }, true);
		return [true, null];
	}

	// A turn is the user talking only when they wrote it: messages another bot sends, replies between bots and routine
	// runs are not the user and must never teach memories.
	function isUserTurn(message) {
		const text = Model.textOf(message);
		return !text.startsWith("[Message from bot ") && !text.startsWith("[Reply from bot ") && !text.startsWith("[Routine");
	}

	// Learns the facts a bot writes at the end of a reply: the hidden <!-- remember topic: fact --> comment new replies
	// use, or the old <remember topic="..."> tag. Only a reply to the user's own message teaches; a reply to another bot
	// or to a routine does not. A session this window holds is read when its messages change; any other bot's session
	// (one a teammate or a routine talks to) every 15 s. The cursor only passes completed messages, so a reply still
	// streaming is read again once it is done.
	const reviewed = {};
	let reviewTick = 0;
	async function reviewMemories() {
		reviewTick += 1;
		for (const bot of Object.values(getBots())) {
			if (bot.sessionId != null) {
				const session = sessions.Get(bot.sessionId);
				let due = false;
				if (session != null) {
					due = !session.busy && reviewed[bot.id] !== session.messagesVersion;
					if (due) {
						reviewed[bot.id] = session.messagesVersion;
					}
				} else {
					due = reviewTick % 5 === 0;
				}
				if (due) {
					// 100, not 20: a long turn (many tool steps) can push the user message that started it out of a
					// smaller window, and then its final reply would not teach.
					const [messages] = await Chat.recent(deps, bot.sessionId, 100);
					const cursor = bot.memoryCursor ?? "";
					let newest = cursor;
					let userTurn = false;
					for (const message of messages) {
						const messageId = typeof message === "object" && message !== null ? String(message.id ?? "") : "";
						const role = Model.roleOf(message);
						// Only an assistant reply still streaming stops the scan, so the cursor does not pass it.
						const completed = typeof message.time === "object" && message.time !== null && message.time.completed != null;
						if (role === "assistant" && !completed) {
							break;
						}
						if (role === "user") {
							userTurn = isUserTurn(message);
						} else if (messageId > cursor && role === "assistant" && userTurn) {
							for (const fact of Model.rememberTags(Model.textOf(message))) {
								addMemory(bot.id, fact.text, "automatic", null, fact.topic);
							}
						}
						if (messageId > newest) {
							newest = messageId;
						}
					}
					if (newest !== cursor) {
						updateBot(bot.id, { memoryCursor: newest });
						if (session == null) {
							// Not held here, yet it moved: a held-back prompt rewrite must wait for this chat to rest.
							externalActivity[bot.id] = Math.floor(Date.now() / 1000);
						}
					}
				}
			}
		}
	}

	// The main bot (Rakazo's fleetManagement) may read and change the others; there is one at most. Both agent files
	// change: the main bot's prompt tells it so.
	function setMain(id) {
		const before = getPrefs().mainBot;
		setPref("mainBot", id);
		for (const botId of [before, id]) {
			const bot = typeof botId === "string" ? getBots()[botId] : null;
			if (bot != null) {
				task.spawn(async () => {
					await writeBot(bot.id);
					server.Invalidate("/api/agent");
				});
			}
		}
	}

	// What a new session must be told so a fresh chat does not start blind: the open work and the facts learned lately.
	// It lives in the record, not only in topics/handoff.md, so the agent file carries it; memory itself is only read.
	// Returns false when there is nothing to hand off.
	async function writeHandoff(bot) {
		// The user's own last requests travel word for word (handoff.js): a fresh chat must not lose what was asked.
		let lastUser = [];
		if (bot.sessionId != null) {
			// 100, as reviewMemories reads: a long tool turn can push the user's message out of a smaller window. A
			// failed read only loses the quotes; it must never block the new conversation.
			try {
				const [messages] = await Chat.recent(deps, bot.sessionId, 100);
				lastUser = Handoff.lastUserTexts(messages, Model, 3);
			} catch (e) {
				lastUser = [];
			}
		}
		// Model.HANDOFF_LIMIT is a byte budget, the same the memory gets: a brief, not a document.
		const text = Handoff.build(bot, { now: Model.now(), limitBytes: Model.HANDOFF_LIMIT, lastUserMessages: lastUser, Model });
		if (text === "") {
			return false;
		}
		updateBot(bot.id, { handoff: text, handoffAt: Model.now() });
		// Written before the session exists: the agent file the new session loads already carries the brief. A write
		// already in flight for this bot re-reads the record when it finishes, so wait for it before going on.
		const err = await writeBot(bot.id);
		for (let attempt = 0; attempt < 50 && writing[bot.id]; attempt++) {
			await task.wait(0.1);
		}
		if (err != null) {
			fail(err);
		}
		return true;
	}

	// Shared loader for OpenCode automations: Resource answers from cache and fetches in the background,
	// so handlers wait briefly for the read to land instead of mistaking "loading" for "no routines".
	async function loadAutomations(directory) {
		const version = changed.Version();
		let path = "/api/experimental/automation";
		if (typeof directory === "string" && directory !== "") {
			path = path + "?directory=" + server.EncodeUri(directory);
		}
		server.Invalidate("/api/experimental/automation");
		for (let attempt = 0; attempt < 30; attempt++) {
			if (server.Resource(path, version).status !== "loading") {
				break;
			}
			await task.wait(0.1);
		}
		return Chat.automations(deps, directory, version);
	}

	// Recreates a bot's active/paused routines on its new session (same schedule, prompt and paused state)
	// before removing the old ones, so routines keep landing in the bot's current chat.
	async function migrateAutomations(bot, oldSessionId, newSessionId, directory) {
		const meta = { ...(bot.routineMeta ?? {}) };
		if (oldSessionId == null || newSessionId == null || oldSessionId === newSessionId) {
			return meta;
		}
		const [automations, listErr] = await loadAutomations(directory);
		if (listErr != null) {
			const lower = listErr.toLowerCase();
			if (!(lower.includes("disabled") || lower.includes("403") || lower.includes("404"))) {
				fail(listErr);
			}
			return meta;
		}
		let changedMeta = false;
		for (const automation of automations) {
			if (typeof automation !== "object" || automation === null || typeof automation.id !== "string") {
				continue;
			}
			const owned = automation.sessionID === oldSessionId || meta[automation.id] != null;
			if (!owned || automation.status === "done") {
				continue;
			}
			const stored = meta[automation.id];
			const trigger = automation.trigger && typeof automation.trigger === "object" && typeof automation.trigger.type === "string"
				? automation.trigger
				: stored != null ? Routines.trigger(stored)[0] : null;
			const prompt = typeof automation.action === "object" && automation.action !== null && typeof automation.action.prompt === "string"
				? automation.action.prompt
				: "";
			if (trigger == null || prompt === "") {
				continue;
			}
			const runIn = Routines.runInOf(
				stored != null && stored.runIn != null
					? stored.runIn
					: (typeof automation.action === "object" && automation.action !== null && automation.action.to && automation.action.to.subagent != null ? "subagent" : "chat"),
			);
			const name = String(automation.name ?? automation.id);
			const [createErr, newId] = await Chat.createAutomation(
				deps,
				name,
				prompt,
				trigger,
				newSessionId,
				runIn,
				bot.agentId,
				directory,
			);
			if (createErr != null || typeof newId !== "string" || newId === "") {
				if (createErr != null) {
					fail(createErr);
				}
				continue;
			}
			const deleteErr = await Chat.deleteAutomation(deps, automation.id);
			if (deleteErr != null) {
				await Chat.deleteAutomation(deps, newId);
				fail(deleteErr);
				continue;
			}
			if (automation.status === "paused") {
				await Chat.automationAction(deps, "pause", newId);
			}
			const schedule = stored ?? Routines.fromTrigger(trigger);
			delete meta[automation.id];
			meta[newId] = {
				kind: schedule.kind,
				time: schedule.time,
				weekday: schedule.weekday,
				value: schedule.value,
				runIn,
			};
			changedMeta = true;
		}
		return changedMeta ? meta : (bot.routineMeta ?? {});
	}

	async function newConversation(bot) {
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			fail(folderErr ?? t("workspace.notRegistered"));
			return;
		}
		const oldSessionId = bot.sessionId;
		await writeHandoff(bot);
		const [sessionId, err] = await Chat.createSession(deps, bot.agentId, directory);
		if (err != null || sessionId == null) {
			fail(err ?? t("toast.noSession"));
			return;
		}
		await Chat.renameSession(deps, sessionId, bot.name);
		markBotOwner(bot, sessionId);
		let routineMeta = bot.routineMeta;
		try {
			routineMeta = await migrateAutomations(bot, oldSessionId, sessionId, directory);
		} catch (e) {
			fail(errorText(e));
		}
		updateBot(bot.id, { sessionId, directory, routineMeta });
		if (typeof oldSessionId === "string" && oldSessionId !== "" && oldSessionId !== sessionId) {
			clearBotOwner(oldSessionId);
		}
		const fresh = getBots()[bot.id];
		if (fresh != null) {
			openChat(fresh);
		}
	}

	// Existing chats stay where they were until this runs. A bot that already has a folder keeps it.
	async function moveChat(bot) {
		if (bot.sessionId == null) {
			await startChat(bot);
			return;
		}
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			fail(folderErr ?? t("workspace.notRegistered"));
			return;
		}
		const err = await Chat.moveSession(deps, bot.sessionId, directory);
		if (err != null) {
			fail(err);
			return;
		}
		await Chat.renameSession(deps, bot.sessionId, bot.name);
		updateBot(bot.id, { directory });
		toast.Show({ title: t("workspace.moved"), variant: "success" });
	}

	async function setRemoteBots(url, token) {
		const cleanUrl = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
		const cleanToken = typeof token === "string" ? token.trim() : "";
		AgentFile.setRemote({ url: cleanUrl, token: cleanToken });
		setPref("botsRemoteUrl", cleanUrl === "" ? undefined : cleanUrl);
		setPref("botsRemoteToken", cleanToken === "" || cleanUrl === "" ? undefined : cleanToken);
		toast.Show({ title: t("toast.saved"), variant: "success" });
		return true;
	}

	async function setBotsRoot(path) {
		const backend = await AgentFile.platform(process);
		Workspace.setPlatform(backend);
		const root = Workspace.trim(path);
		if (root === "") {
			setPref("botsRoot", undefined);
			toast.Show({ title: t("toast.saved"), variant: "success" });
			return true;
		}
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote() && backend === "linux" && !root.startsWith("/")) {
			fail(t("workspace.badRoot", { example: pathExample }));
			return false;
		}
		if (!Workspace.isAbsolute(root)) {
			fail(t("workspace.badRoot", { example: pathExample }));
			return false;
		}
		const err = await Workspace.ensure(process, root);
		if (err != null) {
			fail(err);
			return false;
		}
		setPref("botsRoot", root);
		toast.Show({ title: t("toast.saved"), variant: "success" });
		return true;
	}

	// Async: the host's folder picker is a Promise. Resolves to the picked path, or null.
	async function pickDirectory() {
		Workspace.setPlatform(await AgentFile.platform(process));
		let workspace = null;
		try {
			workspace = ctx.GetService("Workspace");
		} catch (e) {
			workspace = null;
		}
		if (workspace != null && typeof workspace.PickDirectoryAsync === "function") {
			let path = null;
			let pickedOk = true;
			try {
				path = await workspace.PickDirectoryAsync({ title: t("workspace.pick") });
			} catch (e) {
				pickedOk = false;
			}
			if (pickedOk) {
				return typeof path === "string" && Workspace.trim(path) !== "" ? Workspace.trim(path) : null;
			}
		}
		const [fallback, err] = await AgentFile.pickDirectory(process, t("workspace.pick"));
		if (err != null) {
			fail(err);
			return null;
		}
		return typeof fallback === "string" && Workspace.trim(fallback) !== "" ? Workspace.trim(fallback) : null;
	}

	// Makes sure a bot's folder exists before revealing it, then opens it in the system file manager.
	async function revealFolder(bot) {
		Workspace.setPlatform(await AgentFile.platform(process));
		const folder = bot != null && typeof bot.directory === "string" ? Workspace.trim(bot.directory) : "";
		if (folder === "") {
			return;
		}
		const err = await Workspace.ensure(process, folder);
		if (err != null) {
			fail(err);
			return;
		}
		try {
			if (typeof system.Reveal !== "function") {
				throw new Error("system reveal unavailable");
			}
			system.Reveal(folder);
		} catch (e) {
			if (value !== "macos") {
				fail(errorText(e));
				return;
			}
			try {
				const out = await process.RunAsync({ program: "open", args: ["-R", folder], timeout: 20 });
				if (out == null || out.ok !== true) {
					const reason = out != null && typeof out.error === "string" && out.error !== ""
						? out.error
						: out != null && typeof out.stderr === "string" && out.stderr !== ""
							? out.stderr
							: errorText(e);
					fail(String(reason).slice(0, 200));
				}
			} catch (openErr) {
				fail(errorText(openErr));
			}
		}
	}

	async function runRoutine(bot, name, prompt) {
		if (bot.sessionId == null) {
			return;
		}
		// A routine run is not the user talking: the prefix keeps that turn from teaching memories.
		const body = prompt.startsWith("[Routine") ? prompt : "[Routine: " + name + "] " + prompt;
		const err = await Chat.send(deps, bot.sessionId, body);
		if (err != null) {
			fail(err);
		} else {
			toast.Show({ title: t("routines.ran", { name }), variant: "success" });
		}
	}

	function applyBehavior(bot) {
		saveBot(bot.id, {});
	}

	// Async: waits for the automation list to load before it deletes the bot's routines.
	async function removeBot(bot) {
		// Routines outlive the record: delete the bot's automations first so they stop firing. Errors are shown but do
		// not keep the bot from being removed.
		let directory = bot.directory;
		const sessionId = bot.sessionId;
		if ((typeof directory !== "string" || directory === "") && sessionId != null) {
			const session = sessions.Get(sessionId);
			directory = session != null && typeof session.directory === "string" ? session.directory : null;
		}
		const cleanupAutomations = async () => {
			const [automations, listErr] = await loadAutomations(directory);
			if (listErr != null) {
				// Automations off (403/404) means there is nothing to clean up; anything else is worth showing.
				const lower = listErr.toLowerCase();
				if (!(lower.includes("disabled") || lower.includes("403") || lower.includes("404"))) {
					fail(listErr);
				}
				return;
			}
			const meta = bot.routineMeta ?? {};
			for (const automation of automations) {
				if (typeof automation === "object" && automation !== null) {
					let owned = bot.sessionId != null && automation.sessionID === bot.sessionId;
					if (!owned && typeof automation.id === "string") {
						owned = meta[automation.id] != null;
					}
					if (owned && typeof automation.id === "string") {
						let deleted = true;
						let deleteErr = null;
						try {
							deleteErr = await Chat.deleteAutomation(deps, automation.id);
						} catch (e) {
							deleted = false;
							deleteErr = e;
						}
						if (!deleted) {
							fail(errorText(deleteErr));
						} else if (deleteErr != null) {
							fail(deleteErr);
						}
					}
				}
			}
		};
		try {
			await cleanupAutomations();
		} catch (e) {
			fail(errorText(e));
		}
		if (bot.owned === true) {
			const err = await AgentFile.remove(process, bot.agentId);
			if (err != null) {
				fail(err);
			}
		}
		const nextBots = { ...getBots() };
		delete nextBots[bot.id];
		delete live[bot.id];
		// Per-bot bookkeeping of the context work: a bot made later with the same id must start clean.
		promptPending = PromptSync.clear(promptPending, bot.id);
		delete foldedBots[bot.id];
		delete externalActivity[bot.id];
		delete pendingRename[bot.id];
		delete pendingReasons[bot.id];
		setBots(nextBots);
		// Clear the deleted bot's session ownership after the record is gone (other bots sharing it keep theirs).
		clearBotOwner(sessionId);
		setPref("selected", undefined);
		if (getPrefs().mainBot === bot.id) {
			setPref("mainBot", undefined);
		}
		server.Invalidate("/api/agent");
		refreshAgents();
	}

	// The message of a thrown error, or the value itself when it is not an Error.
	function errorText(e) {
		return e instanceof Error ? e.message : String(e);
	}

	// The BotRecord is the source of truth: rewrite every bot's files once on load, so a deleted or stale agent file
	// or MEMORY.md comes back.
	task.spawn(async () => {
		await AgentFile.home(process);
		for (const id of Object.keys(getBots())) {
			await writeBot(id);
		}
		server.Invalidate("/api/agent");
		refreshAgents();
	});

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(3);
			try {
				await reviewMemories();
			} catch (e) {
				// Pcall-style: one bad session must not stop the review loop.
			}
		}
	});

	// Proactive compaction (context-runner.js, context-policy.js): every turn resends the whole session, so a bot's chat
	// is folded once it reaches the smaller of a fixed cap (200k by default) and half the model window, or earlier when
	// it sits idle with 100k+ before the prompt cache expires. One request per check, never while a turn runs; a failure
	// backs off 60 s, 5 min, 15 min and shows in the panel instead of retrying silently forever.
	function onContextEvent(evt) {
		const bot = evt.botId != null ? getBots()[evt.botId] : null;
		const name = bot != null ? bot.name : "";
		if (evt.kind === "compact-failed") {
			// One toast per failure streak; the panel keeps the error and the next retry in view.
			if (evt.failures === 1) {
				toast.Show({ title: t("toast.compact.failed"), description: name + ": " + String(evt.error ?? ""), variant: "error" });
			}
		} else if (evt.kind === "host-compacted" || evt.kind === "compacted") {
			// A fold landed (ours, "compacted", or the host's own): a held-back prompt rewrite costs nothing extra now.
			if (evt.botId != null) {
				foldedBots[evt.botId] = true;
			}
		} else if (evt.kind === "compact-queued") {
			// Accepted; it lands with the bot's next turn. Nothing to say yet.
			return;
		} else if (evt.kind === "suggest-fresh") {
			toast.Show({ title: t("toast.fresh.suggest"), description: name, variant: "default" });
		}
		changed.Fire();
	}

	// Writes the agent files whose rewrite was held back, once it no longer costs a warm cache.
	async function flushPrompts() {
		for (const id of Object.keys(promptPending)) {
			const bot = getBots()[id];
			if (bot == null) {
				promptPending = PromptSync.clear(promptPending, id);
				continue;
			}
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
			const busy = sessionBusy(session);
			if (busy) {
				// Never mid-turn: the next step would pay for the whole prompt again. A fold stays noted for later.
				continue;
			}
			const now = Math.floor(Date.now() / 1000);
			// A session this window does not hold has no measured activity: count from the later of when the change was
			// held back and when that chat last moved, so a busy chat elsewhere keeps its cache too.
			const held = PromptSync.pending(promptPending, id);
			let idleS = idleOf(bot);
			if (session == null) {
				const since = held != null && typeof held.since === "number" ? held.since : now;
				idleS = now - Math.max(since, externalActivity[id] ?? 0);
			}
			const due = PromptSync.due(promptPending, { botId: id, now, idleS, busy, compacted: foldedBots[id] === true });
			if (due || !contextSettings().deferPrompt) {
				// writeFiles clears the pending entry once the write lands; a failed write keeps it for the next check.
				const err = await writeBot(id);
				server.Invalidate("/api/agent");
				if (err != null) {
					fail(err);
				}
			}
		}
		for (const id of Object.keys(foldedBots)) {
			if (promptPending[id] == null) {
				delete foldedBots[id];
			}
		}
	}

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(30);
			try {
				const all = getBots();
				contextState = await ContextRunner.tick(
					{
						bots: all,
						getSession: (id) => sessions.Get(id),
						contextOf: (session) => Chat.contextOf(deps, session),
						compact: (id) => Chat.compact(deps, id),
						// When the session's last step ran (ms): idleness that survives reloads and other windows.
						activityAt: (session) =>
							typeof session.usageCreated === "number" && session.usageCreated > 0 ? Math.floor(session.usageCreated / 1000) : undefined,
						// Wall-clock seconds: the CPU clock barely moves while the app waits between turns.
						now: () => Math.floor(Date.now() / 1000),
						settings: contextSettings(),
						policy: ContextPolicy,
						ledger: ContextLedger,
						onEvent: onContextEvent,
					},
					contextState,
				);
				const liveSessions = [];
				for (const bot of Object.values(all)) {
					if (bot.sessionId != null) {
						liveSessions.push(bot.sessionId);
					}
				}
				// Sessions no bot owns any more (deleted bot, new conversation) leave all three maps.
				const keep = new Set(liveSessions);
				const only = (map) => {
					const out = {};
					for (const [key, value] of Object.entries(map ?? {})) {
						if (keep.has(key)) {
							out[key] = value;
						}
					}
					return out;
				};
				contextState = {
					...contextState,
					ledger: ContextLedger.prune(contextState.ledger, liveSessions),
					policyBySession: only(contextState.policyBySession),
					lastActivity: only(contextState.lastActivity),
				};
			} catch (e) {
				// One bad pass must not stop the loop; the next check reads everything again.
			}
			try {
				await flushPrompts();
			} catch (e) {
				// Same: a failed write is retried on the next check.
			}
		}
	});

	// The 12 Hz animation clock only runs while the window has focus. The host reports focus changes; probe the signal
	// so the plugin also loads on a host without it.
	let focused = true;
	const focusSignal = ctx.FocusChanged;
	if (focusSignal != null && typeof focusSignal.Connect === "function") {
		try {
			focusSignal.Connect((hasFocus) => {
				focused = hasFocus;
				if (hasFocus) {
					const now = tickLive();
					if (now.changed || now.busy) {
						anim.Fire();
					}
				}
			});
		} catch (e) {
			// A host without focus reports: the clock simply keeps running.
		}
	}

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(1 / 12);
			if (focused) {
				const now = tickLive();
				// An idle fleet has nothing to animate: firing here rebuilt every tile at 12 Hz for
				// a still picture (6-9 ms a tick). Fire only on a change, or while one is busy.
				// `busy` also covers a dialog preview still decoding when the fleet is empty.
				if (now.changed || now.busy) {
					anim.Fire();
				}
			}
		}
	});

	// Which slot the bot strip gets decides its shape: a wrapped grid in the sidebar, a single sideways row at the
	// window's bottom. 1.14 added sidebar sections; older builds keep the bottom slot.
	const contractMatch = /^(\d+)\.(\d+)/.exec(ctx.contract);
	const has114 = contractMatch != null && Number(contractMatch[1]) === 1 && Number(contractMatch[2]) >= 14;

	// --- Per-bot knowledge docs, bot-owned skills, and shareable templates ---
	async function uploadKnowledge(botId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const [paths, pickErr] = await AgentFile.pickFiles(process, {
			title: t("knowledge.upload"),
			extensions: ["md", "txt", "json", "csv"],
		});
		if (pickErr != null) {
			fail(pickErr);
			return false;
		}
		if (!Array.isArray(paths) || paths.length === 0) {
			return false;
		}
		const existing = Array.isArray(bot.knowledge) ? bot.knowledge.slice() : [];
		const room = Math.max(0, Model.KNOWLEDGE_MAX_FILES - existing.length);
		if (room === 0) {
			fail(t("knowledge.limit", { max: Model.KNOWLEDGE_MAX_FILES }));
			return false;
		}
		const [added, impErr] = await AgentFile.importKnowledgeFiles(process, bot.agentId, paths.slice(0, room));
		if (impErr != null) {
			fail(impErr);
			return false;
		}
		if (added.length === 0) {
			return false;
		}
		const byName = new Map();
		for (const d of existing) {
			if (d && typeof d.name === "string") {
				byName.set(d.name, d);
			}
		}
		for (const d of added) {
			byName.set(d.name, d);
		}
		const next = Array.from(byName.values()).slice(0, Model.KNOWLEDGE_MAX_FILES);
		const idxErr = await AgentFile.writeKnowledgeDocs(process, bot.agentId, [], next);
		if (idxErr != null) {
			fail(idxErr);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.uploaded", { n: added.length }), variant: "success" });
		return true;
	}

	async function addKnowledgeNote(botId, rawName, content) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const fname = Model.knowledgeFileName(rawName);
		const body = String(content ?? "").trim();
		if (fname === "" || body === "") {
			fail(t("knowledge.noteInvalid"));
			return false;
		}
		if (body.length > Model.KNOWLEDGE_MAX_BYTES) {
			fail(t("knowledge.tooLarge"));
			return false;
		}
		const existing = Array.isArray(bot.knowledge) ? bot.knowledge.slice() : [];
		const entry = { name: fname, size: body.length, summary: Model.knowledgeSummary(body), addedAt: Date.now() };
		const next = existing.filter((d) => d && d.name !== fname);
		if (next.length >= Model.KNOWLEDGE_MAX_FILES) {
			fail(t("knowledge.limit", { max: Model.KNOWLEDGE_MAX_FILES }));
			return false;
		}
		next.push(entry);
		const err = await AgentFile.writeKnowledgeDocs(process, bot.agentId, [{ name: fname, content: body }], next);
		if (err != null) {
			fail(err);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.saved", { name: fname }), variant: "success" });
		return true;
	}

	async function removeKnowledge(botId, name) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const next = (Array.isArray(bot.knowledge) ? bot.knowledge : []).filter((d) => d && d.name !== name);
		const err = await AgentFile.removeKnowledgeDoc(process, bot.agentId, name, next);
		if (err != null) {
			fail(err);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		return true;
	}

	async function createBotSkill(botId, spec) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const name = Model.trim(spec && spec.name ? spec.name : "");
		const description = Model.trim(spec && spec.description ? spec.description : "");
		const body = Model.trim(spec && spec.body ? spec.body : "");
		if (name === "" || body === "") {
			fail(t("skills.own.invalid"));
			return false;
		}
		const skillId = Model.skillSlug(bot.id, name);
		const md = Model.skillMarkdown(skillId, name, description || name, body);
		const err = await AgentFile.writeBotSkill(process, skillId, md);
		if (err != null) {
			fail(err);
			return false;
		}
		const own = (Array.isArray(bot.ownSkills) ? bot.ownSkills : []).filter((s) => s && s.id !== skillId);
		own.push({ id: skillId, name, description: description || name, body });
		const skills = (Array.isArray(bot.skills) ? bot.skills : []).filter((s) => s !== skillId);
		skills.push(skillId);
		server.Invalidate("/api/skill");
		await saveBot(botId, { ownSkills: own, skillsMode: "selected", skills }, true);
		toast.Show({ title: t("skills.title"), description: t("skills.own.created", { name }), variant: "success" });
		return true;
	}

	async function removeBotSkill(botId, skillId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const err = await AgentFile.removeBotSkill(process, skillId);
		if (err != null) {
			fail(err);
			return false;
		}
		const own = (Array.isArray(bot.ownSkills) ? bot.ownSkills : []).filter((s) => s && s.id !== skillId);
		const skills = (Array.isArray(bot.skills) ? bot.skills : []).filter((s) => s !== skillId);
		server.Invalidate("/api/skill");
		await saveBot(botId, { ownSkills: own, skills }, true);
		return true;
	}

	async function exportTemplate(botId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const [docs, readErr] = await AgentFile.readKnowledgePack(process, bot.agentId);
		if (readErr != null) {
			fail(readErr);
			return false;
		}
		const tpl = Model.buildTemplate(bot, docs, Array.isArray(bot.ownSkills) ? bot.ownSkills : []);
		const [dest, pickErr] = await AgentFile.pickSaveFile(process, bot.id + ".bot.json", t("template.export"));
		if (pickErr != null) {
			fail(pickErr);
			return false;
		}
		if (!dest) {
			return false;
		}
		const writeErr = await AgentFile.writeTextFile(process, dest, JSON.stringify(tpl, null, 2));
		if (writeErr != null) {
			fail(writeErr);
			return false;
		}
		toast.Show({ title: t("template.export"), description: t("template.exported", { name: bot.name }), variant: "success" });
		return true;
	}

	async function importTemplate() {
		const [paths, pickErr] = await AgentFile.pickFiles(process, {
			title: t("template.import"),
			filter: "Rune Bot Template (*.bot.json;*.json)|*.bot.json;*.json|All files (*.*)|*.*",
			extensions: ["json"],
			multi: false,
		});
		if (pickErr != null) {
			fail(pickErr);
			return null;
		}
		if (!Array.isArray(paths) || paths.length === 0) {
			return null;
		}
		const [raw, readErr] = await AgentFile.readTextFile(process, paths[0]);
		if (readErr != null) {
			fail(readErr);
			return null;
		}
		const [tpl, parseErr] = Model.parseTemplate(raw);
		if (parseErr != null || tpl == null) {
			fail(parseErr ?? t("template.invalid"));
			return null;
		}
		const created = await createBot({
			name: tpl.name,
			description: tpl.description,
			instructions: tpl.instructions,
			avatarId: tpl.avatarId,
			material: tpl.material,
			color: tpl.color || Avatar.defaultColor(tpl.avatarId),
			base: tpl.base,
			permission: tpl.permission,
			skillsMode: tpl.skillsMode,
			skills: tpl.skills,
		});
		if (created == null) {
			return null;
		}
		const ownSkills = [];
		const skillIds = (Array.isArray(tpl.skills) ? tpl.skills : []).slice();
		for (const s of tpl.ownSkills ?? []) {
			const sid = Model.skillSlug(created.id, s.name);
			const md = Model.skillMarkdown(sid, s.name, s.description || s.name, s.body);
			const sErr = await AgentFile.writeBotSkill(process, sid, md);
			if (sErr == null) {
				ownSkills.push({ id: sid, name: s.name, description: s.description || s.name, body: s.body });
				if (!skillIds.includes(sid)) {
					skillIds.push(sid);
				}
			}
		}
		const knowledgeMeta = [];
		if ((tpl.knowledge ?? []).length > 0) {
			const now = Date.now();
			for (const d of tpl.knowledge) {
				knowledgeMeta.push({ name: d.name, size: d.content.length, summary: d.summary, addedAt: now });
			}
			await AgentFile.writeKnowledgeDocs(process, created.agentId, tpl.knowledge, knowledgeMeta);
		}
		if (ownSkills.length > 0 || knowledgeMeta.length > 0) {
			server.Invalidate("/api/skill");
			await saveBot(created.id, {
				ownSkills,
				skillsMode: ownSkills.length > 0 ? "selected" : tpl.skillsMode,
				skills: skillIds,
				knowledge: knowledgeMeta,
			}, true);
		}
		toast.Show({ title: t("template.import"), description: t("template.imported", { name: created.name }), variant: "success" });
		return created;
	}

	const viewDeps = {
		ctx,
		server,
		toast,
		sessions,
		panelId: PANEL,
		t,
		changed,
		getBots,
		getPrefs,
		setPref,
		selectedBot,
		refreshAgents,
		agentsVersion: () => agentsVersion,
		startChat,
		statusOf,
		animVersion: () => anim.Version(),
		openChat,
		updateBot,
		models,
		animation,
		bumpBot,
		pressBot,
		setHover,
		setBand,
		clearHover,
		hovered: () => hovered,
		createBot,
		applyBehavior,
		// Writes a bot's files now, without the debounced save's wait: the routine editor needs the agent file on
		// disk before it asks the host for a subagent automation.
		writeAgent: writeFiles,
		removeBot,
		gazeFor,
		saveBot,
		makeEditable,
		addMemory,
		editMemory,
		newConversation,
		// Context section of the panel: read-only status in render, settings through the prefs store.
		contextStatus: (bot) => {
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : undefined;
			const [used, limit] = Chat.contextOf(deps, session);
			return ContextRunner.status(contextState, bot.sessionId, ContextPolicy, contextSettings(), used, limit);
		},
		contextSettings,
		setContextSetting: (key, value) => {
			setPref("context", ContextSettings.set(getPrefs().context, key, value));
		},
		ContextSettings,
		moveChat,
		setBotsRoot,
		workspaceExample: pathExample,
		setRemoteBots,
		pickDirectory,
		revealFolder,
		system,
		runRoutine,
		i18n,
		process,
		memoryPath: (bot) => {
			// memoryDir already uses the platform's separator ("\" on Windows, "/" on Linux).
			const dir = AgentFile.memoryDir(process, bot.agentId);
			return dir + (dir.includes("\\") ? "\\" : "/") + "MEMORY.md";
		},
		setMain,
		isMain: Team.isMain,
		activity: Team.activity,
		uploadKnowledge,
		addKnowledgeNote,
		removeKnowledge,
		createBotSkill,
		removeBotSkill,
		exportTemplate,
		importTemplate,
		// Composer strip action: opens this bot's settings panel beside its chat, the same call the menu and sidebar make.
		openBotPanel: (bot) => {
			const sessionId = bot != null && typeof bot.sessionId === "string" ? bot.sessionId : null;
			try {
				if (sessionId != null) {
					layout.OpenPanel(PANEL, { sessionId });
				} else {
					layout.OpenPanel(PANEL);
				}
			} catch (e) {
				// The bot's chat stays usable even if the host refuses to open the panel.
			}
		},
	};
	if (value === "windows" && process && typeof process.Spawn === "function") {
		viewDeps.dock = require("./edgedock")(ctx, process, deps, getBots, selectedBot, fail, changed, getPrefs, setPref, tickLive, statusOf);
	}
	const view = View.new(viewDeps);

	Team.init({
		chat: deps,
		getBots,
		getPrefs,
		saveBot,
		addMemory,
		editMemory,
		createBot,
		changed,
		models,
		colorFor: Avatar.defaultColor,
		notify: (title, description) => {
			toast.Show({ title, description, variant: "default" });
		},
	});

	// The bots' tools on the app's client MCP server. Every call checks who is calling (the bot whose session it is), so
	// a tool another agent sees cannot reach further than the rules below allow.
	function addTool(spec) {
		if (typeof ctx.AddMcpTool === "function") {
			ctx.AddMcpTool(spec);
		}
	}
	// Team functions return [text, err]; a non-null err is thrown so the MCP call fails with it.
	function result(text, err) {
		if (err != null) {
			throw new Error(err);
		}
		return text;
	}
	addTool({
		name: "bots_list",
		description:
			"List the user's bots (persistent agents with their own chat): id, name, what each does, whether it is busy, which one is the main bot, and which one you are.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		call: (_args, context) => {
			return Team.list(context.sessionId, statusOf);
		},
	});
	addTool({
		name: "bots_ask",
		description:
			"Send a message to another bot and get its reply. The bot answers in its own chat with its own memory and skills. Give it the context it needs. If it takes long, its reply is delivered to your chat later.",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name, from bots_list." },
				message: { type: "string", description: "What you need from it, with enough context to act alone." },
				wait: {
					type: "boolean",
					description:
						"Wait up to 24 s for the reply (default true). False only sends it; the reply comes to your chat later.",
				},
			},
			required: ["bot", "message"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			return result(...(await Team.ask(context.sessionId, args.bot, args.message, args.wait !== false)));
		},
	});
	addTool({
		name: "bots_get",
		description:
			"Read a bot's settings: description, instructions, model, permission, skills and memories. The main bot may read any bot; others only themselves.",
		inputSchema: {
			type: "object",
			properties: { bot: { type: "string", description: "The bot's id or name." } },
			required: ["bot"],
			additionalProperties: false,
		},
		call: (args, context) => {
			const [value, err] = Team.get(context.sessionId, args.bot);
			if (err != null) {
				throw new Error(err);
			}
			return value;
		},
	});
	addTool({
		name: "bots_update",
		description:
			"Main bot only: change another bot. Pass only the fields to change. permission may be 'ask' or 'readonly' (full access is the user's decision). skills is a list of skill ids, or \"all\".",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name." },
				name: { type: "string" },
				description: { type: "string" },
				instructions: { type: "string", description: "Its whole new system prompt." },
				model: { type: "string", description: "provider/model, or empty for the agent's default." },
				permission: { type: "string", enum: ["ask", "readonly"] },
				skills: { description: 'Skill ids it may use, or "all".' },
				addMemory: {
					type: "string",
					description:
						"A fact to add. Start with a topic key (editor: ...) to replace the previous fact with that key. A memory the user wrote is kept.",
				},
				removeMemory: {
					type: "string",
					description: "The id of a memory to remove, from bots_get. A memory the user wrote is kept.",
				},
			},
			required: ["bot"],
			additionalProperties: false,
		},
		call: (args, context) => {
			return result(...Team.update(context.sessionId, args));
		},
	});
	addTool({
		name: "bots_create",
		description:
			"Main bot only: create a new bot with its own chat. It inherits Build or Plan and starts with permission 'ask' (readonly for Plan).",
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string" },
				description: { type: "string", description: "What it does, one line." },
				instructions: { type: "string", description: "Its system prompt." },
				base: {
					type: "string",
					enum: ["build", "plan"],
					description: "Base prompt it inherits: Build or Plan (default build).",
				},
				avatar: { type: "string", description: "Optional Open Bot Avatar id, such as cat, ghost, rocket." },
			},
			required: ["name"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			return result(...(await Team.create(context.sessionId, args)));
		},
	});

	if (has114) {
		ctx.AddSlot({ id: "bots", at: "sidebar.section", order: 10, render: view.sidebar });
	} else {
		ctx.AddSlot({ id: "bots", at: "window.bottom", render: view.sidebar });
	}

	// Compact bot strip above the composer when the active session is a bot's chat (slot composer.before, contract
	// 1.22). Guarded: a host that rejects the slot still loads the rest of the plugin.
	if (typeof ctx.AddSlot === "function") {
		try {
			ctx.AddSlot({ id: "composerBot", at: "composer.before", order: 10, render: view.composerBefore });
		} catch (e) {
			// Slot rejected: the composer keeps its normal layout.
		}
	}

	// @bot: mentions (contract 1.22), synchronous from the in-memory bot records and capped by Model.mentionItems.
	if (typeof ctx.AddMentionProvider === "function") {
		try {
			ctx.AddMentionProvider({
				id: "bot",
				label: t("mention.bots"),
				icon: "brain",
				prefix: Model.MENTION_PREFIX,
				query: (text, _context) => {
					try {
						return Model.mentionItems(Object.values(getBots()), text);
					} catch (e) {
						// A broken record must never break the composer's mention lookup.
						return [];
					}
				},
			});
		} catch (e) {
			// Host rejected the provider: mentions keep their usual behavior.
		}
	}

	ctx.AddPanel({
		id: PANEL,
		title: t("panel.title"),
		description: t("panel.description"),
		// Not "speech-bubble": that is the chat/session icon, and this tab is a roster of bots.
		icon: "brain",
		// The New tab card is the menu item below: the title alone, as Terminal and Open file.
		launcher: false,
		order: 20,
		width: 440,
		mobile: { title: t("panel.title"), order: 20, kind: "tab" },
		render: view.panel,
	});

	ctx.AddDialog({
		id: "new",
		title: t("new.title"),
		size: "medium",
		render: view.newDialog,
	});

	ctx.AddDialog({
		id: "fleet",
		title: t("fleet.title"),
		size: "medium",
		render: view.fleet,
	});

	ctx.AddSettingsPage({
		id: "bots",
		title: t("settings.title"),
		description: t("settings.description"),
		icon: "brain",
		entries: [
			...(viewDeps.dock ? [{ id: "edgeDock", title: t("dock.title") }] : []),
			{ id: "bots", title: t("settings.bots") },
			{ id: "gallery", title: t("settings.avatars") },
		],
		render: view.settings,
	});

	ctx.AddCommand({
		id: "new",
		title: t("command.new"),
		description: t("new.description"),
		keywords: "bots new create agent",
		run: () => {
			ctx.GetService("Dialog").Open("new");
		},
	});

	ctx.AddCommand({
		id: "switch",
		title: t("command.switch"),
		description: t("command.switch.description"),
		keywords: "bots switch fleet list all search",
		run: () => {
			ctx.GetService("Dialog").Open("fleet");
		},
	});

	ctx.AddCommand({
		id: "open",
		title: t("command.open"),
		description: t("command.open.description"),
		keywords: "bots agents adopt",
		bind: "mod+alt+b",
		requiresSession: true,
		run: () => {
			layout.OpenPanel(PANEL);
		},
	});

	ctx.AddMenuItem({
		menu: "session.panel",
		id: "open",
		order: 20,
		title: t("panel.title"),
		icon: "brain",
		keybind: `${ctx.id}.open`,
		opened: (sessionId) => {
			return layout.PanelState(PANEL, sessionId) !== "closed";
		},
		run: () => {
			layout.OpenPanel(PANEL);
		},
	});

	// The composer's + menu (contract 1.22). run() receives no session id, so this entry only opens the fleet dialog.
	if (typeof ctx.AddMenuItem === "function") {
		try {
			ctx.AddMenuItem({
				menu: "composer.add",
				id: "talk",
				order: 20,
				title: t("composer.add.talk"),
				icon: "brain",
				run: () => {
					try {
						ctx.GetService("Dialog").Open("fleet");
					} catch (e) {
						// Dialog unavailable: nothing opened.
					}
				},
			});
		} catch (e) {
			// Host rejected the menu item: the rest of the plugin still loads.
		}
	}

});
