// Drives Garner in headless Chromium against the public mainnet servers: making a wallet, syncing,
// the address and its QR code, hiding amounts, XSL and grains, locking and unlocking, a payment it can't afford,
// payment links pasted into Send, relocking when the popup closes, coming back after Chrome stops the background script, the
// phrase shown again, how often it looks for payments, checking and changing servers, checking all blocks again, and removing the
// wallet. It needs the network. Run ./build.sh first, then: npm test
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ext = path.resolve(fileURLToPath(import.meta.url), "../../extension");
const shown = (id) => `#${id}:not([hidden])`;
const done = (what) => console.log(`ok - ${what}`);

const browser = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"));
const popupUrl = `chrome-extension://${new URL(worker.url()).host}/popup.html`;
const errors = [];

async function openPopup() {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(popupUrl);
  return page;
}

// Whether choosing Send asks for the password.
async function locked(page) {
  await page.click("#to-send");
  await page.waitForSelector(`${shown("unlock-form")}, ${shown("send")}`);
  const asks = await page.isVisible("#unlock-form");
  await page.click("#back");
  return asks;
}

async function synced(page) {
  await page.waitForFunction(() => /^Block \d/.test(document.getElementById("status").textContent), null, {
    timeout: 120_000,
  });
  return page.textContent("#trust");
}

try {
  let page = await openPopup();
  await page.waitForSelector(shown("setup"));
  await page.fill("#new-password", "hunter2");
  await page.click("#set-up");
  await page.waitForSelector(shown("backup"), { timeout: 60_000 });
  assert.equal((await page.textContent("#backup-words")).split(" ").length, 24);
  assert.match(await page.textContent("#backup-birthday"), /^\d+$/);
  await page.click("#backed-up");
  done("a new wallet shows its phrase and birthday once");

  const start = Date.now();
  assert.match(await synced(page), /^2 servers agree$/);
  assert.equal(await page.textContent("#spendable"), "0 XSL");
  await page.click("#to-receive");
  const address = await page.textContent("#address");
  assert.match(address, /^xsl1/);
  assert.ok(await page.isVisible("#qr svg path"), "the address has a QR code");
  await page.click("#back");
  done(`it syncs with both servers agreeing, in ${((Date.now() - start) / 1000).toFixed(1)} s`);

  await page.click("#hide-amounts");
  await page.waitForFunction(() => document.getElementById("spendable").textContent === "**.**** XSL");
  await page.click("#balance");
  await page.waitForFunction(() => document.getElementById("spendable").textContent === "***,*** grains");
  await page.click("#hide-amounts");
  await page.waitForFunction(() => document.getElementById("spendable").textContent === "0 grains");
  await page.click("#balance");
  await page.waitForFunction(() => document.getElementById("spendable").textContent === "0 XSL");
  done("the eye hides and shows amounts, and clicking the balance switches between XSL and grains");

  assert.ok(!(await locked(page)), "a new wallet starts unlocked");
  await page.click("#lock");
  assert.ok(await locked(page));
  await page.click("#to-send");
  await page.fill("#password", "wrong");
  await page.click("#unlock");
  await page.waitForSelector(shown("error"));
  assert.match(await page.textContent("#error"), /wrong password/);
  await page.fill("#password", "hunter2");
  await page.click("#unlock");
  await page.waitForSelector(shown("send"));
  done("it locks, and unlocks only with the right password");

  await page.fill("#to", `payto://scruple/${address}?amount=XSL:0.25&receiver-name=Corner%20Caf%E2%80%8B%C3%A9&message=Order%2042`);
  await page.waitForFunction((a) => document.getElementById("to").value === a, address);
  assert.equal(await page.inputValue("#amount"), "0.25");
  assert.equal(await page.textContent("#link-label"), "Corner Café");
  assert.equal(await page.textContent("#link-message"), "Order 42");
  await page.fill("#to", `scruple:dxsl1${address.slice(4)}?amount=1`);
  await page.waitForSelector(shown("error"));
  assert.match(await page.textContent("#error"), /for a devnet wallet, and this one is on mainnet/);
  assert.equal(await page.inputValue("#to"), address, "a bad link leaves what was there");
  await page.fill("#to", `scruple:${address}`);
  await page.waitForFunction(() => document.getElementById("amount").value === "");
  assert.ok(!(await page.isVisible("#from-link")), "a link with no label shows nothing about the payee");
  await page.fill("#to", `scruple:${address}?label=Someone`);
  await page.waitForSelector(shown("from-link"));
  await page.fill("#to", address);
  assert.ok(!(await page.isVisible("#from-link")), "typing over a link drops what it said");
  const hex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
  await page.fill("#to", `payto://scruple/xsl1:${hex}`);
  await page.waitForFunction(() => document.getElementById("to").value === "xsl1pqqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0saglnse");
  await page.fill("#to", `payto://scruple/${address}?amount=XSL:100000000`);
  await page.waitForSelector(shown("error"));
  assert.match(await page.textContent("#error"), /more than any wallet can pay/);
  done("payment links fill in the address and amount, show the payee as the link's words, take old hex addresses, and refuse another network's");

  await page.fill("#amount", "1.5");
  await page.click("#switch-unit");
  await page.waitForFunction(() => document.getElementById("amount").value === "150000000");
  assert.equal(await page.textContent("#amount-label"), "Amount in grains");
  assert.match(await page.textContent("#to-spend"), /^0 grains to spend$/);
  await page.fill("#amount", "1,000");
  assert.ok(await page.isVisible("#too-small"));
  assert.equal(await page.textContent("#too-small"), "The smallest payment is 5,000 grains.");
  assert.ok(await page.isDisabled("#prepare"));
  await page.fill("#amount", "1.5");
  await page.click("#switch-unit");
  await page.waitForFunction(() => document.getElementById("amount").value === "");
  assert.equal(await page.textContent("#amount-label"), "Amount in XSL");
  await page.fill("#amount", "1,000");
  await page.click("#prepare");
  assert.match(await page.textContent("#error"), /Enter an amount in XSL/);
  await page.fill("#amount", "100000000");
  await page.click("#prepare");
  assert.match(await page.textContent("#error"), /more than any wallet can pay/);
  done("Send switches units, converting what's typed, warns below the smallest payment, and never reads 1,000 as 1 XSL");

  await page.fill("#to", address);
  await page.fill("#amount", "1");
  await page.click("#prepare");
  await page.waitForFunction(() => /not enough/.test(document.getElementById("error").textContent), null, {
    timeout: 60_000,
  });
  assert.ok(!(await page.isVisible("#review")));
  done("a payment it can't afford is refused");

  await page.close();
  page = await openPopup();
  await page.waitForSelector(shown("home"));
  assert.ok(await locked(page));
  done("closing the popup locks the wallet");

  await page.close();
  const session = await browser.newCDPSession(await browser.newPage());
  await session.send("ServiceWorker.enable");
  await session.send("ServiceWorker.stopAllWorkers");
  page = await openPopup();
  await page.waitForSelector(shown("home"), { timeout: 30_000 });
  await synced(page);
  assert.ok(await locked(page));
  done("after Chrome stops the background script, the wallet comes back locked and syncs");

  await page.click("#to-settings");
  await page.click("#to-phrase");
  await page.fill("#phrase-password", "wrong");
  await page.click("#show-phrase");
  await page.waitForSelector(shown("error"));
  assert.ok(!(await page.isVisible("#phrase-words")));
  await page.fill("#phrase-password", "hunter2");
  await page.click("#show-phrase");
  await page.waitForSelector(shown("phrase-words"));
  assert.equal((await page.textContent("#phrase-words")).split(" ").length, 24);
  await page.click("#back");
  assert.equal(await page.textContent("#phrase-words"), "");
  done("the phrase is shown again only with the password, and goes when the screen does");

  const alarm = () => page.evaluate(() => chrome.alarms.get("sync"));
  assert.equal((await alarm()).periodInMinutes, 30);
  await page.click("#to-checks");
  assert.equal(await page.locator('input[name="every"]:checked').getAttribute("value"), "30");
  await page.check('input[name="every"][value="1440"]');
  await page.waitForFunction(async () => (await chrome.alarms.get("sync"))?.periodInMinutes === 1440);
  const hours = ((await alarm()).scheduledTime - Date.now()) / 3_600_000;
  assert.ok(hours > 23 && hours <= 24, `a day after the last sync, not ${hours} hours`);
  await page.check('input[name="every"][value="0"]');
  await page.waitForFunction(async () => !(await chrome.alarms.get("sync")));
  await page.click("#back");
  assert.equal(await page.textContent("#checks-summary"), "Off. Looks only while open");
  done("it looks for payments as often as it's told, or not at all");

  // Settings as 0.2.0 saved them, with notifications on.
  await page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get("settings");
    const { every, ...old } = settings;
    await chrome.storage.local.set({ settings: { ...old, notify: true } });
  });
  await page.close();
  await session.send("ServiceWorker.stopAllWorkers");
  page = await openPopup();
  await page.waitForSelector(shown("home"), { timeout: 30_000 });
  await synced(page);
  await page.waitForFunction(async () => (await chrome.alarms.get("sync"))?.periodInMinutes === 30);
  await page.click("#to-settings");
  assert.equal(await page.textContent("#checks-summary"), "Every 30 minutes");
  done("settings from 0.2.0 carry on looking every 30 minutes");

  await page.click("#to-servers");
  await page.waitForFunction(() => [...document.querySelectorAll("#server-list small")].filter((s) => /^Agrees at block/.test(s.textContent)).length === 2, null, { timeout: 60_000 });
  await page.click('#server-list button[aria-label="Remove electuary.ruxit.tech"]');
  await page.waitForFunction(() => document.querySelectorAll("#server-list li").length === 1);
  await page.click('#server-list button[aria-label="Remove node1.electuary.xyz"]');
  await page.waitForSelector(shown("error"));
  assert.match(await page.textContent("#error"), /at least one server/);
  await page.click("#to-add-server");
  await page.waitForSelector(shown("listed-block"), { timeout: 30_000 });
  await page.fill("#new-server", "not a server");
  await page.click("#check-server");
  await page.waitForSelector(shown("error"));
  await page.click('#listed li:has-text("electuary.ruxit.tech") button');
  await page.waitForSelector(shown("add-it"), { timeout: 30_000 });
  assert.match(await page.textContent("#server-found"), /agrees with your wallet/);
  await page.click("#add-it");
  await page.waitForFunction(() => document.querySelectorAll("#server-list li").length === 2);
  done("servers are checked, removed (never the last), and added from electuary.xyz's list");

  await page.click("#back");
  await page.click("#to-rescan");
  await page.click("#rescan");
  await page.waitForSelector(shown("home"));
  assert.match(await synced(page), /^2 servers agree$/);
  done("it checks all blocks again");

  await page.click("#to-settings");
  await page.click("#to-remove");
  await page.click("#remove");
  await page.waitForSelector(shown("setup"));
  done("removing the wallet starts over");

  assert.deepEqual(errors, []);
  console.log("# all passed");
} finally {
  await browser.close();
}
