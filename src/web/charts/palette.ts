// Chart colours, taken from the app's own palette (DESIGN.md): deep green, ochre,
// slate, plum, moss, clay. No red-orange: terracotta means "unpaid" in this app.
// Every chart also has a text legend and a table view, so colour is never the only cue.
export const SERIES = ["#0d5546", "#c08a2e", "#5b6f86", "#8f6a9c", "#6f8f4e", "#a8674a", "#3f8f8a", "#7a6a55"] as const;

/** Colour follows the entity (a flat's position in the full, fixed list), never its rank in the current view. */
export const seriesColor = (index: number) => SERIES[index % SERIES.length]!;

/** Axis, grid and label colours: the app's text tokens (see base.css). */
export const CHART = {
  text: "#1c1b19",
  muted: "#4f4c46",
  grid: "#ebe7df",
  axis: "#8a857b",
  surface: "#ffffff",
  cursor: "rgba(28, 27, 25, 0.06)",
  fontSize: 14,
};
