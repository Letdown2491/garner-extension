// Payment links: `scruple:` ones, from the draft payment URI SIP, and `payto://scruple/` ones
// (RFC 8905), which Nostr apps such as Satori use for "Open in wallet". The same rules as Garner
// for Android's PaymentLink.kt, so a link means the same in both. A link only fills in a payment:
// its label and message come from whoever made it, so they're only ever shown as its own words.
// `legacy` marks an address in the old hex form, which says nothing about its network.

/** Why a payment link can't be used, in words to show. */
export class BadLink extends Error {}

const MOST = 2n ** 64n - 1n;
const KEY = /^[A-Za-z0-9-]+$/;
const KNOWN = new Set(["amount", "label", "message", "receiver-name"]);
const AMOUNT = /^(?:\d+(?:\.\d{1,8})?|\.\d{1,8})$/;
const LEGACY = /^xsl[12]:[0-9a-fA-F]{64}$/;

/** Whether `text` is a link Garner reads, good or bad, rather than a bare address or anything else. */
export const isLink = (text) => /^(?:payto|scruple):/i.test(text.trim());

/**
 * The link in `text`, as { address, grains, label, message, legacy }, or null if it isn't a link at all,
 * such as a bare address. `grains` is a BigInt, or null if the link names no amount. Throws a
 * BadLink if it's a link that can't be used.
 */
export function parseLink(text) {
  if (!isLink(text)) return null;
  const link = text.trim();
  const payto = /^payto:/i.test(link);
  if (link.length > 2048) throw new BadLink("This link is too long to be a payment.");

  const rest = after(before(link, "#"), ":");
  let target;
  if (payto) {
    const path = rest.replace(/^\/\//, "");
    if (!/^scruple\//i.test(path)) throw new BadLink("This link isn't for a Scruple payment.");
    target = after(path, "/");
  } else {
    target = rest.replace(/^\/\//, "");
  }
  const address = decode(before(target, "?"));
  if (!address) throw new BadLink("This link has no address in it.");
  // The SIP keeps old hex addresses out of scruple: links. Nostr apps such as Satori still publish
  // them as payment targets, so payto links may carry one.
  const legacy = payto && LEGACY.test(address);
  if (address.includes(":") && !legacy) throw new BadLink("This link uses an old kind of address. Ask for a new one.");

  const query = target.includes("?") ? after(target, "?") : "";
  const fields = readFields(query);
  const label = fields.get(payto ? "receiver-name" : "label");
  const message = fields.get("message");
  return {
    address,
    grains: fields.has("amount") ? amount(fields.get("amount"), payto) : null,
    label: label === undefined ? null : clean(label, 80),
    message: message === undefined ? null : clean(message, 120),
    legacy,
  };
}

/** An amount of XSL as grains, worked out exactly, or null if it isn't one. */
export function toGrains(text) {
  if (!AMOUNT.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole || "0") * 100_000_000n + BigInt(fraction.padEnd(8, "0"));
}

const before = (text, mark) => (text.includes(mark) ? text.slice(0, text.indexOf(mark)) : text);
const after = (text, mark) => text.slice(text.indexOf(mark) + 1);

/** The fields after `?`, decoded. Repeats and unknown required fields make the link unusable. */
function readFields(query) {
  const fields = new Map();
  for (const part of query.split("&")) {
    if (!part) continue;
    if (!part.includes("=")) throw new BadLink("This link is damaged.");
    const key = before(part, "=").toLowerCase();
    if (!KEY.test(key)) throw new BadLink("This link is damaged.");
    if (fields.has(key)) throw new BadLink(`This link gives its ${key} twice, so it can't be trusted.`);
    if (key.startsWith("req-") && !KNOWN.has(key)) {
      throw new BadLink("This link needs something Garner doesn't understand, so it can't be paid here.");
    }
    fields.set(key, decode(after(part, "=")));
  }
  return fields;
}

// As in a form, `+` is a space.
function decode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    throw new BadLink("This link is damaged.");
  }
}

/** Payto amounts name their currency first, as in `XSL:1.5`. */
function amount(text, payto) {
  let number = text;
  if (payto && text.includes(":")) {
    if (before(text, ":").toUpperCase() !== "XSL") throw new BadLink("This link asks for a currency other than XSL.");
    number = after(text, ":");
  }
  const grains = toGrains(number);
  if (grains === null) throw new BadLink("The amount in this link isn't a number of XSL.");
  if (grains <= 0n || grains > MOST) throw new BadLink("The amount in this link can't be paid.");
  return grains;
}

/**
 * Text from the link, safe to show: line breaks and runs of spaces become one space, and
 * invisible characters go, so "Coin​base" can't pass for "Coinbase". Null if nothing's left.
 */
export function clean(text, limit) {
  const tidy = text
    .replace(/[\t\n\v\f\r\x1C-\x1F\p{Z}]/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!tidy) return null;
  const points = Array.from(tidy);
  if (points.length <= limit) return tidy;
  return `${points.slice(0, limit - 1).join("").trimEnd()}…`;
}
