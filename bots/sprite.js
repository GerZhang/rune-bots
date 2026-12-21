// An animated avatar as a native node: one ui.image whose source is the frame the JS port of Open Bot Avatar draws
// for the bot's state at this moment (avatar.js / frame.js). Icon-only: no text beside it.

const ui = require("@opencode/ui");
const Avatar = require("./avatar");

const S = {};

// Geometry and pose input shared by the node and the still-state probe.
function frameArgs(args, time) {
  const draw = args.zoom !== undefined && args.zoom !== null ? Math.max(1, Math.floor(args.size * args.zoom + 0.5)) : args.size;
  const gaze = args.gaze ?? (args.hover ? { x: 0, y: 0.1, weight: 1 } : undefined);
  return {
    draw,
    px: Math.ceil(draw * 2),
    input: {
      seed: 0,
      time,
      state: args.state,
      age: args.age,
      gaze,
      blend: args.blend,
    },
  };
}

// The still frame for a sprite, probed through Images.Load/State so the render stays subscribed to the decode.
function stillInfo(args) {
  const parts = frameArgs(args, 0);
  return Avatar.still(args.avatar, args.material, args.color, parts.input, parts.px);
}

// `args` (see the Luau Args type): key, avatar, material, color, state, size, t, age, blend, gaze, hover, selected,
// onPress, onHover, label, help, pad, still, zoom. `zoom` draws the avatar larger than its box and lets the frame
// clip the transparent margin around it: keep it at or under 1.2 so no pose or mark is cut.
function node(args) {
  const pad = args.pad ?? 3;
  const box = args.size + pad * 2;
  const parts = frameArgs(args, args.still ? 0 : args.t);
  const draw = parts.draw;
  const input = parts.input;
  // Stills go through Avatar.frame as a data URL, loaded by source-keyed id via Images.Load and tracked through
  // Images.State: the host stores data URLs outside the per-plugin VM image cap, and State keeps the render
  // subscribed so the picture lands without waiting for an unrelated redraw.
  // Animated sprites keep the decoded-id stream, where a shown frame can serve while the next one decodes.
  const still = args.still ? Avatar.still(args.avatar, args.material, args.color, input, parts.px) : null;
  const image = args.still ? undefined : Avatar.stream(args.avatar, args.material, args.color, input, parts.px, false);
  const body = still !== null
    ? still.status === "loaded" && still.image !== null && still.image !== undefined
      ? ui.image({ key: "body", image: still.image, w: draw, h: draw, label: args.label })
      : still.fallback !== null && still.fallback !== undefined
        ? ui.image({ key: "body", image: still.fallback, w: draw, h: draw, label: args.label })
        : still.status === "unavailable"
          ? ui.image({ key: "body", src: still.url, w: draw, h: draw, label: args.label })
          : ui.box({ key: "body", w: draw, h: draw })
    : image !== undefined && image !== null
      ? ui.image({ key: "body", image, w: draw, h: draw, label: args.label })
      : ui.box({ key: "body", w: draw, h: draw });
  return ui.frame({
    key: args.key,
    w: box,
    h: box,
    center: true,
    clip: args.zoom !== undefined && args.zoom !== null,
    radius: 8,
    fill: args.selected ? "surface-3" : undefined,
    selected: args.selected ? true : undefined,
    border: args.selected ? "border-strong" : undefined,
    borderWidth: args.selected ? 2 : undefined,
    hover: args.onPress ? "surface-hover" : undefined,
    press: args.onPress ? "surface-press" : undefined,
    onPress: args.onPress,
    onHover: args.onHover,
    label: args.label,
    help: args.help,
  }, [body]);
}

// A compact version token for a still sprite: the render that draws it can memoize on this while still probing
// Images.State outside the memo, so the memo rebuilds when the decode lands or fails.
function stillVersion(args) {
  const info = stillInfo(args);
  return info.status + ":" + (info.image == null ? "" : String(info.image));
}

S.node = node;
S.stillVersion = stillVersion;

module.exports = S;
