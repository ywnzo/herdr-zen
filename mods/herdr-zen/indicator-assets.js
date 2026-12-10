export function indicatorAsset(status, t, compact = false) {
  const motion = status === "working" ? "working" : status === "done" || status === "ready" ? "ready" : null;
  if (!motion) return null;
  // theme() exposes colors rather than the theme name. Read the chrome for
  // light/dark and keep the original Zen Mode fallback for other dark themes.
  const chrome = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(t.chrome ?? "");
  const light = chrome && [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => sum + weight * parseInt(chrome[i + 1], 16), 0) > 128;
  const tone = motion === "working" ? t.working : t.done;
  const palette = (t.dark === undefined ? light : !t.dark) ? "paper"
    : /^#(?:e5c07b|76a8ff)$/i.test(tone) ? "graphite" : "kiln";
  return `mods/herdr-zen-mode/icons/${compact ? "compact/" : ""}${motion}-${palette}.webp`;
}
