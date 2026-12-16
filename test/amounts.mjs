// Showing and reading amounts in XSL and grains. The same cases as Garner for Android's
// DenominationTest.kt, with the extension's own ceiling. Run with: node --test test/amounts.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { MOST_GRAINS, SMALLEST_PAYMENT, UNITS, format, forInput, parse, read, smallestPayment, withUnit } from "../extension/amounts.js";

const en = "en-US";

test("shows amounts in either unit", () => {
  assert.equal(format("xsl", 150_000_000n, en), "1.5");
  assert.equal(format("grains", 150_000_000n, en), "150,000,000");
  assert.equal(format("grains", 341n, en), "341");
  assert.equal(format("grains", 0n, en), "0");
  assert.equal(format("xsl", 0n, en), "0");
  assert.equal(format("grains", 2n ** 64n - 1n, en), "18,446,744,073,709,551,615");
  assert.equal(format("xsl", 2n ** 64n - 1n, en), "184467440737.09551615");
  assert.equal(format("xsl", 123_456_789_012n, "de-DE"), "1234.56789012", "XSL always has a full stop and no grouping");
});

test("fills amount fields without separators", () => {
  assert.equal(forInput("xsl", 5_000n, en), "0.00005");
  assert.equal(forInput("grains", 5_000n, en), "5000");
});

test("reads typed amounts", () => {
  assert.equal(parse("xsl", "1.5", en), 150_000_000n);
  assert.equal(parse("xsl", "1.", en), 100_000_000n);
  assert.equal(parse("xsl", ".5", en), 50_000_000n);
  // In English a comma groups thousands, so "1,000" XSL would be read as 1 XSL. It's refused.
  assert.equal(parse("xsl", "1,000", en), null);
  assert.equal(parse("xsl", "1,5", en), null);
  assert.equal(parse("xsl", "1e2", en), null);
  assert.equal(parse("xsl", "+1", en), null);
  assert.equal(parse("xsl", "-1", en), null);
  assert.equal(parse("xsl", "92233720368.54775808", en), null);
  assert.equal(parse("grains", "5000", en), 5_000n);
  assert.equal(parse("grains", " 1,250,000 ", en), 1_250_000n);
  assert.equal(parse("grains", "1 250 000", en), 1_250_000n);
  assert.equal(parse("grains", "1.5", en), null);
  assert.equal(parse("grains", "0", en), null);
  assert.equal(parse("grains", "-5", en), null);
  assert.equal(parse("grains", "", en), null);
  assert.equal(parse("grains", "9223372036854775808", en), null);
  assert.equal(parse("xsl", "0.000000001", en), null);
  assert.equal(parse("xsl", "1.000000000", en), 100_000_000n, "extra decimals are fine when they're zeros");
  assert.equal(parse("grains", "1,5", en), null);
  assert.equal(parse("grains", "1,2500", en), null);
  assert.equal(parse("grains", "1,250 000", en), null);
  assert.equal(parse("grains", "1.500", en), null);
});

test("pays at most what Electuary's JavaScript library holds exactly", () => {
  assert.equal(MOST_GRAINS, 9_007_199_254_740_991n);
  assert.equal(parse("grains", "9007199254740991", en), MOST_GRAINS);
  assert.equal(parse("grains", "9007199254740992", en), null);
  assert.equal(parse("xsl", "90071992.54740991", en), MOST_GRAINS);
  assert.equal(parse("xsl", "90071992.54740992", en), null);
  assert.equal(read("xsl", "90071992.54740992", en), MOST_GRAINS + 1n, "read still sees it, so Send can say why");
  assert.equal(read("xsl", "1,000", en), null);
});

test("names amounts with their unit", () => {
  assert.equal(withUnit("xsl", 150_000_000n, en), "1.5 XSL");
  assert.equal(withUnit("grains", 150_000_000n, "de-DE"), "150.000.000 grains");
  assert.equal(smallestPayment("grains", en), "The smallest payment is 5,000 grains.");
  assert.equal(smallestPayment("xsl", en), "The smallest payment is 0.00005 XSL.");
});

test("reads grains as the language groups them", () => {
  assert.equal(format("grains", 150_000_000n, "de-DE"), "150.000.000");
  assert.equal(parse("grains", format("grains", 150_000_000n, "de-DE"), "de-DE"), 150_000_000n);
  assert.equal(parse("grains", "1.500", "de-DE"), 1_500n);
  assert.equal(parse("grains", "1.5", "de-DE"), null);
  assert.equal(parse("xsl", "1,5", "de-DE"), 150_000_000n);
  assert.equal(parse("xsl", "1.5", "de-DE"), 150_000_000n);
  assert.equal(parse("grains", format("grains", 150_000_000n, "fr-FR"), "fr-FR"), 150_000_000n);
});

test("reads every language's way of writing grains back", () => {
  for (const tag of ["en-US", "de-DE", "fr-FR", "de-CH", "en-IN", "hi-IN", "ar-EG", "fa-IR", "bn-BD", "ja-JP"]) {
    for (const grains of [5_000n, 150_000_000n, 444_380_053n, 2_100_000_000_000_000n]) {
      assert.equal(parse("grains", format("grains", grains, tag), tag), grains, `${tag} ${grains} shown`);
      assert.equal(parse("grains", forInput("grains", grains, tag), tag), grains, `${tag} ${grains} in a field`);
      assert.equal(parse("xsl", forInput("xsl", grains, tag), tag), grains, `${tag} ${grains} as XSL`);
    }
  }
});

test("reads digits from other scripts", () => {
  assert.equal(parse("grains", "١٥٠٠", en), 1_500n);
  assert.equal(parse("xsl", "١.٥", en), 150_000_000n);
  assert.equal(parse("grains", "१५००", en), 1_500n);
  assert.equal(parse("grains", "𝟏𝟓𝟎𝟎", en), 1_500n);
});

test("knows the smallest payment", () => {
  assert.equal(format("xsl", SMALLEST_PAYMENT, en), "0.00005");
  assert.equal(format("grains", SMALLEST_PAYMENT, en), "5,000");
});

test("switches back and forth", () => {
  assert.equal(UNITS.xsl.other, "grains");
  assert.equal(UNITS.grains.other, "xsl");
});
