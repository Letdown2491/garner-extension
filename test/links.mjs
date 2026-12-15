// The test vectors from the draft payment URI SIP, and the payto links Nostr apps send. The same
// cases as Garner for Android's PaymentLinkTest.kt. Run with: node --test test/links.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadLink, clean, fromGrains, parseLink, toGrains } from "../extension/link.js";

const main = "xsl1pqqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0saglnse";
const link = (address, grains = null, label = null, message = null) => ({ address, grains, label, message });
const bad = (text) => assert.throws(() => parseLink(text), BadLink, text);

test("bare addresses and other text aren't links", () => {
  assert.equal(parseLink(main), null);
  assert.equal(parseLink("bitcoin:bc1qexample"), null);
});

test("reads the SIP's valid links", () => {
  assert.deepEqual(parseLink(`scruple:${main}`), link(main));
  assert.equal(parseLink(`scruple:${main}?amount=1.5`).grains, 150_000_000n);
  assert.equal(parseLink(`scruple:${main}?amount=0.00005`).grains, 5_000n);
  assert.equal(parseLink(`scruple:${main}?amount=0.00000001`).grains, 1n);
  assert.deepEqual(
    parseLink(`scruple:${main}?amount=2&label=Corner%20Caf%C3%A9&message=Order%2042`),
    link(main, 200_000_000n, "Corner Café", "Order 42"),
  );
  const upper = parseLink(`SCRUPLE:${main.toUpperCase()}?amount=1`);
  assert.deepEqual([upper.address, upper.grains], [main.toUpperCase(), 100_000_000n]);
  assert.equal(parseLink(`scruple:${main}?label=Coin%E2%80%8Bbase%E2%80%8E%20Support`).label, "Coinbase Support");
  assert.equal(parseLink(`scruple:${main}?amount=1&future-field=x`).grains, 100_000_000n);
  assert.deepEqual(parseLink(`scruple://${main}?amount=1`), link(main, 100_000_000n));
  assert.equal(parseLink(`scruple:${main}?amount=.5`).grains, 50_000_000n);
});

test("refuses the SIP's invalid links", () => {
  bad("scruple:");
  bad("scruple:xsl1:000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
  bad(`scruple:${main}?amount=0`);
  bad(`scruple:${main}?amount=-1`);
  bad(`scruple:${main}?amount=1e3`);
  bad(`scruple:${main}?amount=1,5`);
  bad(`scruple:${main}?amount=0.000000001`);
  bad(`scruple:${main}?amount=184467440737.09551616`);
  bad(`scruple:${main}?amount=1&amount=1`);
  bad(`scruple:${main}?req-expires=1800000000`);
});

test("follows the SIP's other rules", () => {
  assert.deepEqual(parseLink(`scruple:${main}?AMOUNT=1&&#ignored`), link(main, 100_000_000n));
  assert.equal(parseLink(`scruple:${main}?label=Corner+Caf%C3%A9`).label, "Corner Café");
  assert.equal(parseLink(`scruple:${main}?label=%E2%80%8B%20`).label, null);
  assert.equal(parseLink(`scruple:${main}?amount=184467440737.09551615`).grains, 2n ** 64n - 1n);
  bad(`scruple:${main}?amount`);
  bad(`scruple:${main}?label=%ZZ`);
  bad(`scruple:${main}?amount=1&Amount=2`);
  bad(`scruple:${main}?label=${"a".repeat(2048)}`);
});

test("reads payto links", () => {
  assert.deepEqual(parseLink(`payto://scruple/${main}`), link(main));
  assert.deepEqual(
    parseLink(`payto://scruple/${main}?amount=XSL:1.5&receiver-name=Corner%20Caf%C3%A9&message=Order%2042`),
    link(main, 150_000_000n, "Corner Café", "Order 42"),
  );
  assert.equal(parseLink(`PAYTO://SCRUPLE/${main}?amount=xsl:1.5`).grains, 150_000_000n);
  bad("payto://bitcoin/bc1qexample");
  bad(`payto://scruple/${main}?amount=EUR:1`);
});

test("cleans text for showing", () => {
  assert.equal(clean(" one\n\ttwo   three ", 80), "one two three");
  assert.equal(clean("abcdefgh", 5), "abcd…");
  assert.equal(clean("​‮\u0007", 80), null);
});

test("converts amounts exactly", () => {
  assert.equal(toGrains("0.29"), 29_000_000n);
  assert.equal(toGrains("1e3"), null);
  assert.equal(fromGrains(150_000_000n), "1.5");
  assert.equal(fromGrains(2n ** 64n - 1n), "184467440737.09551615");
  assert.equal(fromGrains(1n), "0.00000001");
});
