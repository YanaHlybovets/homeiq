// Renders public/icons/icon.svg into the PNG sizes the web app manifest and iOS need,
// with headless Chrome. Run after changing the SVG: node scripts/make-icons.mjs
// (set CHROME to the browser's path if it isn't the default macOS location).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = new URL("../public/icons/", import.meta.url).pathname;
const svg = readFileSync(join(dir, "icon.svg"), "utf8");
// Maskable: full-bleed background, artwork inside the central 80 % safe zone.
const maskable = svg
  .replace('rx="96"', 'rx="0"')
  .replace(/<g fill/, '<g transform="translate(51.2 51.2) scale(0.8)"><g fill')
  .replace("</svg>", "</g></svg>");
const out = [
  ["icon-192.png", svg, 192],
  ["icon-512.png", svg, 512],
  ["icon-maskable-512.png", maskable, 512],
  ["apple-touch-icon.png", maskable, 180],
];
const tmp = mkdtempSync(join(tmpdir(), "homeiq-icons-"));
for (const [name, source, size] of out) {
  const html = join(tmp, `${name}.html`);
  writeFileSync(html, `<style>html,body{margin:0;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
  execFileSync(chrome, [
    "--headless",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--default-background-color=00000000",
    `--window-size=${size},${size}`,
    `--screenshot=${join(dir, name)}`,
    `file://${html}`,
  ], { stdio: "ignore" });
}
console.log("icons written to", dir);
