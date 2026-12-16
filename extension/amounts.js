// What amounts are shown and typed in: XSL or grains. One XSL is 100,000,000 grains, and the
// wallet counts in grains. The same rules as Garner for Android's Denomination.kt. Amounts are
// BigInts here, so nothing is rounded. Each function takes the browser's language, which the
// tests set.

/** Scruple's nodes won't relay a payment smaller than this (DUST_FLOOR in Scruple's params.rs). */
export const SMALLEST_PAYMENT = 5_000n;

/**
 * The most grains Garner can pay. Electuary's JavaScript library takes grains as a JavaScript
 * number, so this is the largest it holds exactly: about 90 million XSL, far beyond any real
 * balance, but below the most a payment link may ask for.
 */
export const MOST_GRAINS = BigInt(Number.MAX_SAFE_INTEGER);

export const UNITS = {
  xsl: { label: "XSL", mask: "**.****", other: "grains", keys: "decimal", example: () => "1.5" },
  grains: { label: "grains", mask: "***,***", other: "xsl", keys: "numeric", example: (locale) => format("grains", 150_000_000n, locale) },
};

/** Ways people group thousands. A full stop only counts where the language groups with one. */
const SEPARATORS = ", _'  ";

/** For showing, such as "1.5" XSL or "150,000,000" grains, grouped as the language does. */
export function format(unit, grains, locale) {
  const value = BigInt(grains);
  if (unit === "grains") return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
  const whole = value / 100_000_000n;
  const fraction = (value % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** An amount with its unit, such as "1.5 XSL" or "150,000,000 grains". */
export const withUnit = (unit, grains, locale) => `${format(unit, grains, locale)} ${UNITS[unit].label}`;

/** Why a payment is too small to send, in the unit being shown. */
export const smallestPayment = (unit, locale) => `The smallest payment is ${withUnit(unit, SMALLEST_PAYMENT, locale)}.`;

/** For an amount field, which takes no separators. */
export function forInput(unit, grains, locale) {
  return unit === "xsl" ? format(unit, grains, locale) : BigInt(grains).toString();
}

/** Typed text as grains, or null if it isn't an amount Garner can pay. */
export function parse(unit, text, locale) {
  const grains = read(unit, text, locale);
  return grains !== null && grains <= MOST_GRAINS ? grains : null;
}

/** Typed text as grains, however many, or null if it isn't an amount at all. */
export function read(unit, text, locale) {
  const typed = asciiDigits(text.trim());
  const grains = unit === "xsl" ? xslAsGrains(typed, locale) : wholeGrains(typed, locale);
  return grains !== null && grains > 0n ? grains : null;
}

/** `text` with digits from any script, such as Arabic-Indic, written as 0 to 9. */
function asciiDigits(text) {
  const points = Array.from(text);
  return points
    .map((c, i) => {
      if (!/\p{Nd}/u.test(c)) return c;
      // Unicode keeps each script's digits together, 0 to 9 in order, so a digit's value is how
      // far it is from the start of its run.
      let back = 0;
      for (let cp = c.codePointAt(0) - 1; /\p{Nd}/u.test(String.fromCodePoint(cp)); cp--) back++;
      return String(back % 10);
    })
    .join("");
}

function separators(locale) {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
  return {
    point: parts.find((p) => p.type === "decimal")?.value ?? ".",
    group: parts.find((p) => p.type === "group")?.value ?? ",",
  };
}

/**
 * XSL as grains, worked out exactly. Garner always shows XSL with a full stop, so that's always
 * the decimal point. A comma is one only where the language uses it so; elsewhere "1,000" means a
 * thousand to whoever typed it, so it's refused, not read as 1 XSL.
 */
function xslAsGrains(text, locale) {
  const { point } = separators(locale);
  const plain = point !== "." ? text.replaceAll(point, ".") : text;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(plain)) return null;
  const [whole, fraction = ""] = plain.split(".");
  // More than 8 decimals is only an amount if the rest are zeros.
  if (/[1-9]/.test(fraction.slice(8))) return null;
  return BigInt(whole || "0") * 100_000_000n + BigInt(fraction.slice(0, 8).padEnd(8, "0"));
}

/**
 * Whole grains: plain digits, exactly what this language shows (Indian English groups in lakhs,
 * for one), or groups of three. Groups must be whole, so "1,5" and "1.5" are never read as
 * fifteen grains.
 */
function wholeGrains(text, locale) {
  if (/^\d+$/.test(text)) return BigInt(text);
  const digits = text.replace(/\D/g, "");
  if (!digits) return null;
  const value = BigInt(digits);
  if (asciiDigits(format("grains", value, locale)) === text) return value;
  const separator = Array.from(text).find((c) => !/\d/.test(c));
  if (!SEPARATORS.includes(separator) && separator !== separators(locale).group) return null;
  const escaped = separator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\d{1,3}(?:${escaped}\\d{3})+$`).test(text) ? value : null;
}
