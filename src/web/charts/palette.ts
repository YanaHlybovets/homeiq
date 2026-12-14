// Chart colours: the validated reference palette (dataviz skill), light mode,
// checked against this app's white surface with validate_palette.js:
// all adjacent pairs pass the colour-blindness and normal-vision checks.
// Slots 3 and 4 are below 3:1 contrast on white, so every chart also has a
// legend in text and a table view.
export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"] as const;

/** Colour follows the entity (a flat's position in the full, fixed list), never its rank in the current view. */
export const seriesColor = (index: number) => SERIES[index % SERIES.length]!;

export const CHART = {
  text: "#111111",
  muted: "#333333",
  grid: "#dfe3ea",
  axis: "#5a6372",
  surface: "#ffffff",
  fontSize: 16,
};
