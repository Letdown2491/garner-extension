// Checks how the balance counts change, how often Garner looks for payments, and that Electuary
// still says what the screens expect. Run ./build.sh first, then: node --test test/checks.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { withChange } from "../extension/balance.js";
import { CHECKS, DEFAULT_CHECKS, nextCheck, savedChecks } from "../extension/schedule.js";
import init, { smallestPayment } from "../extension/pkg/electuary.js";

const balance = (spendable, incoming, outgoing = 0) => ({ spendable, incoming, outgoing, immature: 0 });
const entry = (net, height = null) => ({ net, height });
const MINUTE = 60_000;

test("change counts as held while a payment waits for a block", () => {
  // 0.00075 XSL paid from a 20 XSL coin, with 34 grains in fees.
  const b = withChange(balance(0, 1_999_924_966, 2_000_000_000), [entry(-75_034)]);
  assert.equal(b.held, 2_000_000_000 - 75_034);
  assert.equal(b.change, 1_999_924_966);
  assert.equal(b.incoming, 0);
  assert.equal(b.spendable, 0, "change can't be spent yet");
});

test("other people's payments don't count until they're in a block", () => {
  const b = withChange(balance(1_000, 500), [entry(1_000, 7), entry(500)]);
  assert.deepEqual([b.held, b.change, b.incoming], [1_000, 0, 500]);
});

test("tells change and other people's payments apart when both are waiting", () => {
  const b = withChange(balance(100, 900, 1_000), [entry(500, 7), entry(-600), entry(500)]);
  assert.deepEqual([b.held, b.change, b.incoming], [500, 400, 500]);
});

test("never shows negative change", () => {
  // Someone's waiting payment, itself spent by a waiting payment.
  const b = withChange(balance(0, 300, 500), [entry(500), entry(-200)]);
  assert.deepEqual([b.held, b.change, b.incoming], [0, 0, 300]);
});

test("settings from before 0.3.0 keep their meaning", () => {
  assert.equal(savedChecks(undefined), DEFAULT_CHECKS);
  assert.equal(savedChecks({ notify: true }), 30);
  assert.equal(savedChecks({ notify: false }), 0);
  assert.equal(savedChecks({ every: 1440 }), 1440);
  assert.equal(savedChecks({ every: 0 }), 0);
  assert.equal(savedChecks({ every: 7 }), DEFAULT_CHECKS, "not a choice Garner offers");
  assert.ok(CHECKS.some(([minutes]) => minutes === DEFAULT_CHECKS));
});

test("the next look counts from the last one, even if the browser was closed between", () => {
  const now = Date.UTC(2026, 11, 23);
  assert.equal(nextCheck(1440, now - 60 * MINUTE, now), now + 1380 * MINUTE);
  assert.equal(nextCheck(1440, now - 2_000 * MINUTE, now), now + MINUTE, "overdue");
  assert.equal(nextCheck(15, 0, now), now + MINUTE, "never looked");
  assert.equal(nextCheck(60, now + 9_000 * MINUTE, now), now + 60 * MINUTE, "the clock went back");
});

test("Electuary's smallest payment is the one nodes relay", async () => {
  await init({ module_or_path: await readFile(new URL("../extension/pkg/electuary_bg.wasm", import.meta.url)) });
  assert.equal(smallestPayment(), 5_000);
});
