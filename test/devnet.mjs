// Real payments on a private test chain, in headless Chromium: two wallets, one mined to, paying
// the other at a chosen fee, a payment showing up live, raising that fee, sending again after the
// connection drops, the details of each payment, and a notification for one that arrives while
// the popup is closed. Start Electuary's test chain first, then:
//
//   ../electuary/tools/phone-devnet.sh            # leave it running
//   GARNER_DEVNET_COOKIE=../electuary/target/phone-devnet/node/.cookie npm run test:devnet
//
// The cookie lets the test mine. Chromium only lets the test cut a service worker's connections
// with PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1, which the npm script sets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ext = path.resolve(fileURLToPath(import.meta.url), "../../extension");
const SERVER = "http://127.0.0.1:8750";
const RPC = "http://127.0.0.1:38332/";
const cookie = (await readFile(process.env.GARNER_DEVNET_COOKIE ?? "../electuary/target/phone-devnet/node/.cookie", "utf8")).trim();
const shown = (id) => `#${id}:not([hidden])`;
const done = (what) => console.log(`ok - ${what}`);
// SHOTS=folder saves a picture of each screen on the way.
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
const errors = [];

async function mine(address, blocks) {
  const answer = await fetch(RPC, {
    method: "POST",
    headers: { "X-Scruple-Cookie": cookie },
    body: JSON.stringify({ method: "mine", params: { address, blocks, threads: 4 } }),
  }).then((r) => r.json());
  assert.ok(answer.ok, JSON.stringify(answer));
}

/** A browser with Garner in it, and a wallet made on the test chain. */
async function garner(name) {
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"));
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
  await page.waitForSelector(shown("setup"));
  await page.click("details summary");
  await page.selectOption("#network-choice", "devnet");
  await page.fill("#new-password", "hunter2");
  await page.click("#set-up");
  await page.waitForSelector(shown("backup"), { timeout: 60_000 });
  await page.click("#backed-up");
  await page.waitForSelector(shown("home"));
  await page.click("#to-receive");
  const address = await page.textContent("#address");
  await page.click("#back");
  return { browser, worker, page, address };
}

async function synced(page) {
  await page.click("#sync");
  await page.waitForFunction(() => /^Block \d/.test(document.getElementById("status").textContent), null, { timeout: 120_000 });
}

/** Sync until `test` holds for the home screen's text. */
async function until(page, test, what) {
  for (let i = 0; i < 30; i++) {
    await synced(page);
    if (test(await page.textContent("#home"))) return;
    await page.waitForTimeout(1_000);
  }
  throw new Error(`never saw ${what}`);
}

const a = await garner("A");
const b = await garner("B");
try {
  assert.match(a.address, /^dxsl1/);
  done("two wallets on the test chain");

  // Coinbase coins wait 2 blocks on the test chain.
  await mine(a.address, 4);
  await mine(b.address, 2);
  await until(a.page, (text) => /^\s*4 XSL/.test(text), "A's 4 XSL");
  assert.match(await a.page.textContent("#history"), /Mined/);
  done("A is mined to, and sees its 4 XSL");

  // Pay B 1 XSL at the low fee, and check the review shows what was signed. Sending from a
  // locked wallet asks for the password first.
  await a.page.click("#lock");
  await a.page.click("#to-send");
  await a.page.waitForSelector(shown("unlock-form"));
  await a.page.fill("#password", "hunter2");
  await a.page.click("#unlock");
  await a.page.waitForSelector(shown("send"));
  assert.match(await a.page.textContent("#to-spend"), /4 XSL to spend/);
  await shot(a.page, "1-send");
  await a.page.fill("#to", b.address);
  await a.page.fill("#amount", "1");
  await a.page.check('input[name="fee"][value="low"]');
  await a.page.click("#prepare");
  await a.page.waitForSelector(shown("review"), { timeout: 60_000 });
  assert.equal(await a.page.textContent("#review-amount"), "1 XSL");
  assert.equal(await a.page.textContent("#review-to"), b.address);
  const lowFee = await a.page.textContent("#review-fee");
  await shot(a.page, "2-review");
  done(`the review shows 1 XSL to B, with a fee of ${lowFee}`);
  await a.page.click("#send-it");
  await a.page.waitForSelector(shown("notice"));
  assert.equal(await a.page.textContent("#notice"), "Sent.");
  // The balance drops by the payment and its fee, not by every coin that was spent.
  const steady = await a.page.textContent("#spendable-figure");
  assert.match(steady, /^2\.99\d+$/);
  assert.match(await a.page.textContent("#other"), /of it is change, back once your payment is in a block/);
  await shot(a.page, "2b-home-change");
  done(`it sends, and the balance reads ${steady} XSL while it waits`);

  // B's popup is open, so it follows the live stream and sees the payment without syncing.
  await b.page.waitForFunction(() => /\+1 XSL on its way to you/.test(document.getElementById("other").textContent), null, { timeout: 60_000 });
  done("B sees the payment coming, live");

  // Speed it up.
  await a.page.click("#history li:first-child button");
  await a.page.waitForSelector(shown("details"));
  assert.equal(await a.page.textContent("#title"), "Sent");
  assert.match(await a.page.textContent("#details-lines"), /Waiting for a block/);
  await shot(a.page, "3-details-waiting");
  await a.page.click("#speed-up");
  await a.page.waitForSelector(shown("bump"), { timeout: 60_000 });
  assert.equal(await a.page.textContent("#bump-old"), lowFee);
  const newFee = await a.page.textContent("#bump-new");
  await shot(a.page, "4-bump");
  assert.notEqual(newFee, lowFee);
  await a.page.click("#send-bump");
  await a.page.waitForSelector(shown("notice"), { timeout: 60_000 });
  assert.match(await a.page.textContent("#notice"), /higher fee/);
  done(`a waiting payment's fee goes from ${lowFee} to ${newFee}`);

  // Confirm it, and check the details.
  await mine(b.address, 1);
  await until(a.page, (text) => !/Waiting for a block/.test(text), "the payment confirm");
  await a.page.click("#history li:first-child button");
  const details = await a.page.textContent("#details-lines");
  assert.match(details, /Fee/);
  assert.match(details, /Block/);
  assert.match(details, /Confirmations1/);
  assert.match(await a.page.textContent("#details-to"), new RegExp(b.address));
  assert.match(await a.page.textContent("#details-amount"), /^1 XSL$/);
  await shot(a.page, "5-details-confirmed");
  await a.page.click("#back");
  done("its details show the amount, recipient, fee, block and confirmations");

  await until(b.page, (text) => /Received/.test(text), "B receive it");
  assert.match(await b.page.textContent("#history"), /\+1 XSL/);
  done("B receives 1 XSL");

  // The connection drops while sending: the payment may have gone out, and Send again is safe.
  await a.page.click("#to-send");
  await a.page.waitForSelector(shown("send"));
  await a.page.fill("#to", b.address);
  await a.page.fill("#amount", "0.5");
  await a.page.click("#prepare");
  await a.page.waitForSelector(shown("review"), { timeout: 60_000 });
  await a.browser.route(`${SERVER}/v1/tx`, (route) => route.abort("connectionreset"));
  await a.page.click("#send-it");
  await a.page.waitForSelector(shown("error"), { timeout: 60_000 });
  assert.match(await a.page.textContent("#error"), /may or may not have been sent/);
  assert.match(await a.page.textContent("#history"), /May not have gone out/);
  await shot(a.page, "6-home-unsure");
  await a.browser.unroute(`${SERVER}/v1/tx`);
  await a.page.click("#history li:first-child button");
  await a.page.waitForSelector(shown("send-again"));
  await a.page.click("#send-again");
  await a.page.waitForSelector(shown("notice"), { timeout: 60_000 });
  assert.equal(await a.page.textContent("#notice"), "Sent again.");
  await a.page.click("#back");
  assert.doesNotMatch(await a.page.textContent("#history"), /May not have gone out/);
  await mine(b.address, 1);
  await until(b.page, (text) => /\+0\.5 XSL/.test(text), "B receive the 0.5");
  assert.equal((await b.page.textContent("#history")).match(/\+0\.5 XSL/g).length, 1);
  done("a payment cut off while sending is marked, sent again, and arrives once");

  // With the popup closed, the background sync finds a payment and says so. The test starts the
  // alarm early.
  await b.page.close();
  await mine(b.address, 1);
  // A look can come just before the server has the block, so there are a few, as there would be on
  // the real schedule.
  let shown_ = {};
  for (let i = 0; i < 30 && !shown_.payment; i++) {
    if (i % 5 === 0) await b.worker.evaluate(() => chrome.alarms.create("sync", { when: Date.now() }));
    await new Promise((r) => setTimeout(r, 1_000));
    shown_ = await b.worker.evaluate(() => chrome.notifications.getAll());
  }
  assert.ok(shown_.payment, "a notification");
  done("a payment found while the popup is closed brings a notification");

  assert.deepEqual(errors, []);
  console.log("# all passed");
} finally {
  await a.browser.close();
  await b.browser.close();
}
