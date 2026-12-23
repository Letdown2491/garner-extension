// Store screenshots, 1280x800, of the real popup showing a made-up wallet. A stand-in for the
// background script answers the popup, so no wallet or server is involved. Run ./build.sh first,
// then: node tools/screenshots.mjs, which writes docs/screenshots/*.png.
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const ext = path.join(root, "extension");
const out = path.join(root, "docs/screenshots");
const ORIGIN = "http://garner.test";
const GRAINS = 100_000_000;

// Made-up but well-formed: bech32 characters and 64 hex digits, from a fixed seed.
let seed = 2491;
const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pick = (chars, n) => Array.from({ length: n }, () => chars[Math.floor(next() * chars.length)]).join("");
const address = () => `xsl1${pick("qpzry9x8gf2tvdw0s3jn54khce6mua7l", 58)}`;
const txid = () => pick("0123456789abcdef", 64);

const tip = 3412;
const day = (d, h, m) => Date.UTC(2026, 11, d, h, m) / 1000;
const xsl = (n) => Math.round(n * GRAINS);
const sent = { txid: txid(), net: -xsl(2.5000034), fee: xsl(0.0000034), height: 3404, time: day(15, 18, 42), coinbase: false, paid: [{ address: address(), amount: xsl(2.5) }] };
const history = [
  sent,
  { txid: txid(), net: xsl(5), fee: null, height: 3391, time: day(15, 9, 3), coinbase: false, paid: [] },
  { txid: txid(), net: xsl(0.75), fee: null, height: 3355, time: day(14, 16, 20), coinbase: false, paid: [] },
  { txid: txid(), net: -xsl(1.2000041), fee: xsl(0.0000041), height: 3302, time: day(13, 11, 47), coinbase: false, paid: [{ address: address(), amount: xsl(1.2) }] },
  { txid: txid(), net: xsl(8.4), fee: null, height: 3240, time: day(12, 20, 5), coinbase: false, paid: [] },
  { txid: txid(), net: xsl(1), fee: null, height: 3170, time: day(10, 7, 31), coinbase: true, paid: [] },
];
const held = history.reduce((sum, e) => sum + e.net, 0);
const servers = ["https://node1.electuary.xyz", "https://electuary.ruxit.tech"];
const state = {
  hasWallet: true,
  network: "mainnet",
  version: JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")).version,
  servers,
  hidden: false,
  unit: "xsl",
  every: 30,
  smallest: 5_000,
  checks: Object.fromEntries(servers.map((url) => [url, { tipHeight: tip, agrees: true }])),
  locked: true,
  balance: { spendable: held, held, change: 0, incoming: 0, outgoing: 0, immature: 0 },
  address: address(),
  history,
  tip,
  syncing: false,
  progress: null,
  agreed: servers,
  problem: null,
  warnings: [],
  payment: null,
  bump: null,
  pending: [],
  unsure: [],
};

// Stands in for the background script.
function fakeBrowser(state) {
  globalThis.chrome = {
    runtime: {
      connect() {},
      sendMessage: async () => ({ ok: true, value: null, state }),
      onMessage: { addListener() {} },
    },
  };
}

const browser = await chromium.launch({ channel: "chromium" });
const context = await browser.newContext({ deviceScaleFactor: 2, locale: "en-US", timezoneId: "America/Denver", viewport: { width: 400, height: 900 } });
await context.route(`${ORIGIN}/**`, async (route) => {
  const file = path.join(ext, new URL(route.request().url()).pathname);
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };
  route.fulfill({ body: await readFile(file), contentType: types[path.extname(file)] ?? "application/octet-stream" });
});
await context.addInitScript(fakeBrowser, state);
const popup = await context.newPage();
await popup.goto(`${ORIGIN}/popup.html`);
await popup.waitForSelector("#home:not([hidden])");
await popup.evaluate(() => document.fonts.ready);

const frame = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await mkdir(out, { recursive: true });

// The popup on a plain backdrop in Garner's colours, as large as fits.
async function shoot(name) {
  await popup.mouse.move(0, 0);
  const png = await popup.locator("body").screenshot();
  const picture = png.toString("base64");
  // Its size in CSS pixels, from the PNG's header, at the 2x it was taken at.
  const [width, height] = [png.readUInt32BE(16) / 2, png.readUInt32BE(20) / 2];
  const scale = Math.min(1.5, 720 / height);
  await frame.setContent(`<!DOCTYPE html>
    <body style="margin:0;width:1280px;height:800px;display:grid;place-items:center;background:radial-gradient(circle at 50% 35%, #2a2418, #0d0b07 70%)">
      <img src="data:image/png;base64,${picture}" style="width:${width * scale}px;border:1px solid #463f30;box-shadow:0 24px 80px rgba(0,0,0,.6)">
    </body>`);
  await frame.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(`made docs/screenshots/${name}.png`);
}

await shoot("garner-1-home");
await popup.click("#history li:first-child button");
await shoot("garner-2-payment");
await popup.click("#back");
await popup.click("#to-settings");
await shoot("garner-3-settings");
await browser.close();
