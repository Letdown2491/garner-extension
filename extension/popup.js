// The popup only shows what the background script tells it, and asks it to act. It has screens,
// as Garner for Android does: home, receive, send, review, a payment's details, a higher fee,
// settings, the phrase, how often to look for payments, and servers.
import qrcode from "./vendor/qrcode.mjs";
import { MOST_GRAINS, UNITS, format, forInput, parse, read, tooSmall, withUnit } from "./amounts.js";
import { isLink } from "./link.js";
import { CHECKS } from "./schedule.js";

const api = globalThis.browser ?? globalThis.chrome;
const locale = navigator.language;
const $ = (id) => document.getElementById(id);
const SCREENS = [
  "setup", "backup", "home", "receive", "unlock-form", "send", "review", "details", "bump",
  "settings", "phrase-screen", "checks-screen", "servers-screen", "add-server",
];
// Where Back goes from each screen. Anything else goes home.
const PARENTS = {
  review: "send", bump: "details", "phrase-screen": "settings", "checks-screen": "settings", "servers-screen": "settings",
  "add-server": "servers-screen",
};

// While this port is open the background keeps the wallet unlocked. Closing the popup locks it.
api.runtime.connect({ name: "popup" });

let state = null;
let screen = "home";
let selected = null; // The payment whose details are shown.
let afterUnlock = null; // The screen to go on to once unlocked.
let sendingAll = false;
let sure = null; // Which of the two big settings is waiting to be confirmed.
let found = null; // What checking a new server found, for the address it was checked at.
let listed = null; // The servers on electuary.xyz, once fetched.
let fromLink = null; // What a pasted payment link said about who's being paid.
let typed = ""; // The To field before a link was pasted, to go back to if the link is bad.

// Every amount is shown in the unit the owner chose, XSL or grains, such as "1.5 XSL".
const unit = () => UNITS[state.unit];
const figure = (grains) => format(state.unit, grains, locale);
const shown = (grains) => withUnit(state.unit, grains, locale);
const otherLabel = () => UNITS[unit().other].label;
const count = (n) => n.toLocaleString();
// Amounts on the home screen, unless they're hidden.
const masked = (grains) => (state.hidden ? `${unit().mask} ${unit().label}` : shown(grains));
const host = (url) => url.replace(/^\w+:\/\//, "");

// Answers can arrive out of order, so only the newest one is shown.
let asked = 0;
let polling = null;

async function call(action, details) {
  const mine = ++asked;
  const answer = await api.runtime.sendMessage({ action, ...details });
  if (mine === asked) {
    state = answer.state;
    render();
  }
  return answer;
}

// Refresh what's shown, leaving any message on screen.
const refresh = () => call("state").catch(() => {});

// Do what the user asked, and show whether it worked.
async function ask(action, details = {}) {
  const answer = await call(action, details);
  if (!answer.ok) {
    say(answer.kind === "locked" ? "Unlock the wallet first." : answer.error);
    throw new Error(answer.error);
  }
  return answer.value;
}

function say(error, notice) {
  $("error").hidden = !error;
  $("error").textContent = error ?? "";
  $("notice").hidden = !notice;
  $("notice").textContent = notice ?? "";
}

function go(next, details = {}) {
  // The phrase doesn't stay on screen once it's left.
  if (screen === "phrase-screen" && next !== "phrase-screen") hidePhrase();
  screen = next;
  sure = null;
  $("copy").textContent = "Copy address";
  $("copy-txid").textContent = "Copy ID";
  if ("selected" in details) selected = details.selected;
  say(details.error, details.notice);
  render();
  window.scrollTo(0, 0);
}

// Screens that need the keys ask for the password first.
function withKeys(next, why) {
  if (!state.locked) return go(next);
  afterUnlock = next;
  $("unlock-why").textContent = why;
  go("unlock-form");
}

// Buttons wait for their answer, and errors are already on screen.
function button(id, f) {
  $(id).addEventListener("click", async () => {
    $(id).disabled = true;
    try {
      await f();
    } catch {
      // Shown by ask().
    } finally {
      $(id).disabled = false;
    }
  });
}

function kind(entry) {
  if (entry.coinbase) return "Mined";
  if (entry.net >= 0) return "Received";
  if (!entry.paid.length) return "Moved to yourself";
  return "Sent";
}

function when(entry) {
  if (entry.height === null) return "Waiting for a block";
  if (entry.time === null) return `Block ${count(entry.height)}`;
  return new Date(entry.time * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function line(list, name, value, strong = false) {
  const dt = document.createElement("dt");
  const dd = document.createElement("dd");
  dt.textContent = name;
  dd.textContent = value;
  if (strong) dt.className = dd.className = "strong";
  list.append(dt, dd);
}

const TITLES = {
  receive: "Receive", send: "Send", review: "Check the payment", bump: "Speed it up",
  "unlock-form": "Unlock", backup: "Your recovery phrase", settings: "Settings",
  "phrase-screen": "Your recovery phrase", "checks-screen": "Payment notifications", "servers-screen": "Servers", "add-server": "Add a server",
};

function render() {
  if (!state) return;
  // While a sync runs, look again every second, in case a message about it went astray.
  if (state.syncing && !polling) polling = setInterval(refresh, 1_000);
  if (!state.syncing && polling) polling = clearInterval(polling) ?? null;

  $("network").textContent = state.network;
  let shown = state.hasWallet ? screen : "setup";
  if (screen === "backup") shown = "backup";
  // A prepared payment or fee goes when the wallet locks, so its screen goes too.
  if (shown === "review" && !state.payment) shown = screen = "send";
  if (shown === "bump" && !state.bump) shown = screen = "details";
  if (shown === "send" && state.locked) shown = screen = "home";
  for (const id of SCREENS) $(id).hidden = id !== shown;

  const home = shown === "home" || shown === "setup";
  $("back").hidden = home || shown === "backup";
  $("to-settings").hidden = $("hide-amounts").hidden = shown !== "home";
  const entry = state.history?.find((e) => e.txid === selected);
  const title = shown === "details" ? (entry ? kind(entry) : "Payment") : TITLES[shown];
  $("title").replaceChildren(...(title ? [title] : [Object.assign(document.createElement("img"), { src: "icons/icon-32.png", alt: "" }), "Garner"]));

  if (!state.hasWallet) return;
  ({
    home: renderHome, receive: renderReceive, send: renderSend, review: renderReview, details: () => renderDetails(entry),
    bump: renderBump, settings: renderSettings, "checks-screen": renderChecks,
    "servers-screen": renderServers, "add-server": renderAddServer,
  })[shown]?.();
}

function renderHome() {
  const b = state.balance;
  // The figure gets smaller as it gets longer, so it stays on one line.
  const big = state.hidden ? unit().mask : figure(b.held);
  $("spendable-figure").textContent = big;
  $("spendable-unit").textContent = ` ${unit().label}`;
  const size = [[16, 19], [12, 25], [9, 30]].find(([longer]) => big.length > longer)?.[1] ?? 38;
  $("spendable").style.fontSize = `${size}px`;
  // Screen readers hear the balance first, then what clicking it does.
  $("balance").setAttribute("aria-label", `${big} ${unit().label}. Show as ${otherLabel()}`);
  $("balance").title = `Click to show amounts in ${otherLabel()}`;
  $("hide-amounts").setAttribute("aria-label", state.hidden ? "Show amounts" : "Hide amounts");
  $("hide-amounts").title = state.hidden ? "Show amounts" : "Hide amounts";
  $("eye-open").hidden = state.hidden;
  $("eye-shut").hidden = !state.hidden;
  const other = [];
  if (b.change) other.push(`${masked(b.change)} of it is change, back once your payment is in a block`);
  if (b.incoming) other.push(`+${masked(b.incoming)} on its way to you, counted once it's in a block`);
  if (b.immature) other.push(`+${masked(b.immature)} mined, not ready to spend`);
  $("other").replaceChildren(...other.map((text) => Object.assign(document.createElement("span"), { textContent: text })));

  // Where the wallet is on the left, and how far to trust it on the right, as on Android.
  let status;
  if (state.syncing) {
    const p = state.progress;
    const steps = { headers: "Checking headers", keys: "Making keys", blocks: "Searching blocks" };
    status = steps[p?.kind] ? `${steps[p.kind]}: ${count(p.done)} of ${count(p.total)}` : "Syncing…";
  } else if (state.tip === null) {
    status = "Not synced yet";
  } else {
    status = `Block ${count(state.tip)}`;
  }
  $("status").textContent = status;
  const failed = state.problem && !state.syncing;
  const agreed = state.agreed?.length ?? 0;
  let trust = "";
  if (failed) trust = "Couldn't sync";
  else if (agreed >= 2) trust = `${agreed} servers agree`;
  else if (agreed === 1) trust = "1 server";
  $("trust").textContent = trust;
  $("trust").className = failed ? "bad" : agreed >= 2 ? "good" : "";
  const problems = [...(failed ? [state.problem] : []), ...state.warnings];
  $("sync-problem").hidden = !problems.length;
  $("sync-problem").textContent = problems.join(" ");

  $("history").classList.toggle("empty", !state.history.length);
  if (!state.history.length) {
    $("history").textContent = "Nothing yet.";
    return;
  }
  $("history").replaceChildren(...state.history.map((entry) => {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.className = "entry";
    const left = document.createElement("span");
    const name = document.createElement("span");
    name.textContent = kind(entry);
    const detail = document.createElement("small");
    const unsure = state.unsure.includes(entry.txid);
    detail.textContent = unsure ? "May not have gone out" : when(entry);
    if (entry.height === null) detail.className = "waiting";
    left.append(name, detail);
    const amount = document.createElement("span");
    amount.textContent = (entry.net < 0 ? "-" : "+") + masked(Math.abs(entry.net));
    amount.className = entry.height === null ? "waiting" : entry.net < 0 ? "out" : "in";
    open.append(left, amount);
    open.addEventListener("click", () => go("details", { selected: entry.txid }));
    li.append(open);
    return li;
  }));
}

function renderReceive() {
  if ($("address").textContent === state.address) return;
  $("address").textContent = state.address;
  $("qr").replaceChildren(qr(state.address));
}

// Dark squares on light, as scanners expect, drawn as one SVG path.
function qr(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const margin = 2;
  let d = "";
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (code.isDark(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size + 2 * margin} ${size + 2 * margin}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

function renderSend() {
  $("from-link").hidden = !fromLink;
  $("link-label").hidden = !fromLink?.label;
  $("link-label").textContent = fromLink?.label ?? "";
  $("link-message").hidden = !fromLink?.message;
  $("link-message").textContent = fromLink?.message ?? "";
  // Change can't be spent until it's back, so the balance can say more than this does.
  const { spendable, change } = state.balance;
  $("to-spend").textContent = `${masked(spendable)} to spend${change ? `, and ${masked(change)} of change once it's in a block` : ""}`;
  $("amount-label").textContent = `Amount in ${unit().label}`;
  $("amount").inputMode = unit().keys;
  $("amount").disabled = sendingAll;
  if (sendingAll) $("amount").value = "Everything";
  $("all").textContent = sendingAll ? "Type an amount" : "Send all";
  $("switch-unit").textContent = `Show as ${otherLabel()}`;
  $("switch-unit").disabled = sendingAll;
  // Nodes won't pass on a smaller payment, so it's caught here rather than after the password.
  // Sending everything can still fall short once the fee is taken, which only preparing it shows.
  const typedGrains = sendingAll ? null : parse(state.unit, $("amount").value, locale);
  const paying = sendingAll ? state.balance.spendable : typedGrains;
  const refused = paying !== null && paying < state.smallest;
  $("too-small").hidden = !refused;
  $("too-small").textContent = tooSmall(state.unit, state.smallest, locale);
  $("prepare").disabled = refused;
}

// What the signed payment really does, not what was typed.
function renderReview() {
  const p = state.payment;
  const total = p.amount + p.fee;
  $("review-amount").textContent = shown(p.amount);
  $("review-to").textContent = p.address;
  $("review-fee").textContent = shown(p.fee);
  $("review-total").textContent = shown(total);
  const left = state.balance.held - total;
  $("review-left-label").hidden = $("review-left").hidden = left < 0 || state.hidden;
  $("review-left").textContent = shown(left);
}

function renderDetails(entry) {
  for (const id of ["details-amount", "details-to-block", "details-lines", "details-txid", "copy-txid"]) $(id).hidden = !entry;
  $("details-gone").hidden = !!entry;
  $("speed-up").hidden = $("send-again").hidden = true;
  if (!entry) return;
  const sent = entry.net < 0 ? entry.paid.reduce((sum, p) => sum + p.amount, 0) : 0;
  $("details-amount").textContent = shown(sent > 0 ? sent : Math.abs(entry.net));
  $("details-to-block").hidden = !entry.paid.length;
  $("details-to-label").textContent = entry.net < 0 ? "To" : "To your address";
  $("details-to").replaceChildren(...entry.paid.flatMap((p) => {
    const address = Object.assign(document.createElement("p"), { className: "data", textContent: p.address });
    const amount = Object.assign(document.createElement("p"), { className: "note", textContent: shown(p.amount) });
    return entry.paid.length > 1 ? [address, amount] : [address];
  }));
  const lines = $("details-lines");
  lines.replaceChildren();
  if (entry.net < 0 && entry.fee !== null) {
    line(lines, "Fee", shown(entry.fee));
    if (sent > 0) line(lines, "Total", shown(sent + entry.fee), true);
  }
  if (entry.height === null) {
    line(lines, "Status", state.unsure.includes(entry.txid) ? "May not have gone out" : "Waiting for a block");
  } else {
    if (entry.time !== null) line(lines, "Date", new Date(entry.time * 1000).toLocaleString());
    line(lines, "Block", count(entry.height));
    if (state.tip >= entry.height) line(lines, "Confirmations", count(state.tip - entry.height + 1));
  }
  $("details-txid").textContent = entry.txid;
  const waiting = entry.height === null && state.pending.includes(entry.txid);
  $("send-again").hidden = !state.unsure.includes(entry.txid);
  $("speed-up").hidden = !waiting || !$("send-again").hidden;
}

function renderBump() {
  const b = state.bump;
  $("bump-old").textContent = shown(b.oldFee);
  $("bump-new").textContent = shown(b.fee);
  $("bump-extra").textContent = shown(b.fee - b.oldFee);
}

function renderSettings() {
  const n = state.servers.length;
  $("servers-summary").textContent = n === 1 ? "1 in use. Two or more is safer" : `${n} in use`;
  $("checks-summary").textContent = state.every ? CHECKS.find(([minutes]) => minutes === state.every)[1] : "Off. Looks only while open";
  $("hide-summary").textContent = state.hidden ? "Hidden. The eye beside Settings shows them" : "Shown. The eye beside Settings hides them";
  $("rescan-confirm").hidden = sure !== "rescan";
  $("remove-confirm").hidden = sure !== "remove";
  $("to-rescan").hidden = sure === "rescan";
  $("to-remove").hidden = sure === "remove";
  $("version").textContent = `Version ${state.version}, ${state.network}. Built on Electuary.`;
}

function renderChecks() {
  for (const radio of document.querySelectorAll('input[name="every"]')) radio.checked = Number(radio.value) === state.every;
}

function renderServers() {
  $("server-list").replaceChildren(...state.servers.map((url) => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    const name = Object.assign(document.createElement("b"), { textContent: host(url) });
    const what = document.createElement("small");
    const check = state.checks[url];
    if (!check || check.checking) {
      what.textContent = "Checking";
    } else if (check.problem) {
      [what.textContent, what.className] = [check.problem, "bad"];
    } else if (check.agrees === false) {
      [what.textContent, what.className] = ["Disagrees with this wallet", "bad"];
    } else {
      what.textContent = `${check.agrees ? "Agrees" : "Answers"} at block ${count(check.tipHeight)}`;
      if (check.agrees) what.className = "good";
    }
    text.append(name, what);
    const remove = Object.assign(document.createElement("button"), {
      className: "icon", textContent: "✕", title: `Remove ${host(url)}`,
    });
    remove.setAttribute("aria-label", `Remove ${host(url)}`);
    remove.addEventListener("click", () => ask("removeServer", { url }).catch(() => {}));
    li.append(text, remove);
    return li;
  }));
}

function renderAddServer() {
  const typed = $("new-server").value.trim();
  const result = found?.url === typed ? found : null;
  const good = result?.found && result.found.agrees !== false;
  $("check-server").hidden = good;
  $("add-it").hidden = !good;
  $("server-found").hidden = !result?.found;
  if (result?.found) {
    const lines = [`It answers, at block ${count(result.found.tipHeight)}`, "It's on the right network"];
    if (result.found.agrees) lines.push("It agrees with your wallet");
    $("server-found").replaceChildren(...lines.map((text) => Object.assign(document.createElement("p"), { className: "passed", textContent: text })));
    if (result.found.agrees === false) {
      $("server-found").append(Object.assign(document.createElement("p"), {
        className: "error",
        textContent: "It disagrees with your wallet about the chain. One of your servers is wrong, so don't add it unless you're sure it isn't this one.",
      }));
    }
  }
  $("listed-block").hidden = !listed?.length;
  $("listed").replaceChildren(...(listed ?? []).map((server) => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.append(
      Object.assign(document.createElement("b"), { textContent: host(server.url) }),
      Object.assign(document.createElement("small"), { textContent: `Run by ${server.operator}` }),
    );
    li.append(text);
    if (state.servers.includes(server.url)) {
      li.append(Object.assign(document.createElement("small"), { textContent: "Added" }));
    } else {
      const use = Object.assign(document.createElement("button"), { className: "quiet small", textContent: "Use" });
      use.addEventListener("click", () => {
        $("new-server").value = server.url;
        checkServer().catch(() => {});
      });
      li.append(use);
    }
    return li;
  }));
}

// Setting up.
const defaultServers = {
  mainnet: "https://node1.electuary.xyz\nhttps://electuary.ruxit.tech",
  devnet: "http://127.0.0.1:8750",
};
$("servers").value = defaultServers.mainnet;
$("network-choice").addEventListener("change", () => {
  $("servers").value = defaultServers[$("network-choice").value];
});
for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener("change", () => {
    const restore = radio.value === "restore" && radio.checked;
    $("restore-fields").hidden = !restore;
    $("set-up").textContent = restore ? "Restore wallet" : "Make wallet";
  });
}
button("set-up", async () => {
  const restore = $("restore-fields").hidden === false;
  const made = await ask("setUp", {
    restore,
    phrase: $("phrase").value,
    password: $("new-password").value,
    network: $("network-choice").value,
    serverList: $("servers").value,
    birthday: $("birthday").value,
  });
  $("phrase").value = $("new-password").value = "";
  if (made.phrase) {
    $("backup-words").textContent = made.phrase;
    $("backup-birthday").textContent = made.birthday;
    go("backup");
  } else {
    go("home");
  }
});
button("backed-up", async () => {
  $("backup-words").textContent = "";
  go("home");
});

// Moving around.
$("back").addEventListener("click", async () => {
  const from = screen;
  // Going back from a review drops what was signed.
  if (from === "review" || from === "bump") await ask("cancel").catch(() => {});
  go(PARENTS[from] ?? "home");
});
$("to-settings").addEventListener("click", () => go("settings"));
$("to-receive").addEventListener("click", () => go("receive"));
$("to-send").addEventListener("click", () => withKeys("send", "Unlock the wallet to send."));
button("unlock", async () => {
  await ask("unlock", { password: $("password").value });
  $("password").value = "";
  const next = afterUnlock ?? "home";
  afterUnlock = null;
  if (next === "bump") return prepareBump();
  go(next);
});
button("copy", async () => {
  await navigator.clipboard.writeText(state.address);
  $("copy").textContent = "Copied";
});
button("copy-txid", async () => {
  await navigator.clipboard.writeText(selected);
  $("copy-txid").textContent = "Copied";
});

// Sending. A payment link pasted or dropped into To fills in the payment. Its label and message
// are the link's own words, shown as such: anyone can make a link that says "Corner Café".
$("to").addEventListener("input", async () => {
  const text = $("to").value;
  if (!isLink(text)) {
    typed = text;
    if (fromLink) {
      fromLink = null;
      render();
    }
    return;
  }
  try {
    const filled = await ask("readLink", { text });
    $("to").value = typed = filled.address;
    $("amount").value = filled.grains === null ? "" : forInput(state.unit, BigInt(filled.grains), locale);
    sendingAll = false;
    fromLink = filled.label || filled.message ? filled : null;
    say();
  } catch {
    $("to").value = typed; // The reason is on screen.
    fromLink = null;
  }
  render();
});
$("all").addEventListener("click", () => {
  sendingAll = !sendingAll;
  $("amount").value = "";
  render();
});
$("amount").addEventListener("input", () => render());
button("prepare", async () => {
  const fee = document.querySelector('input[name="fee"]:checked').value;
  const grains = sendingAll ? null : read(state.unit, $("amount").value, locale);
  if (!sendingAll && grains === null) {
    say(`Enter an amount in ${unit().label}, such as ${unit().example(locale)}.`);
    return;
  }
  if (grains > MOST_GRAINS) {
    say("That's more than any wallet can pay.");
    return;
  }
  await ask("prepare", { address: $("to").value.replace(/\s/g, ""), grains: grains?.toString(), all: sendingAll, fee });
  go("review");
});

// Show and type amounts in the other unit, converting any amount already typed. One that isn't an
// amount is cleared, since "1.5" refused as grains would otherwise turn into 1.5 XSL.
async function switchUnit() {
  const next = unit().other;
  const before = $("amount").value;
  const typedGrains = sendingAll ? null : parse(state.unit, before, locale);
  // Converted first, so the new unit never shows beside the old unit's figure.
  if (!sendingAll) $("amount").value = typedGrains === null ? "" : forInput(next, typedGrains, locale);
  try {
    await ask("unit", { unit: next });
  } catch (error) {
    if (!sendingAll) $("amount").value = before;
    throw error;
  }
  render();
}
button("switch-unit", switchUnit);
button("cancel", async () => {
  await ask("cancel");
  go("home");
});
button("send-it", async () => {
  const sent = await ask("send");
  $("to").value = $("amount").value = typed = "";
  sendingAll = false;
  fromLink = null;
  if (sent.unsure) {
    go("home", { error: "The connection dropped, so this may or may not have been sent. Don't pay again: it's listed below, and Send again is safe." });
  } else {
    go("home", { notice: "Sent." });
  }
});

// A payment's details.
async function prepareBump() {
  go("details");
  await ask("prepareBump", { txid: selected });
  go("bump");
}
button("speed-up", async () => {
  if (!state.locked) return prepareBump();
  afterUnlock = "bump";
  $("unlock-why").textContent = "Unlock the wallet to raise the fee.";
  go("unlock-form");
});
button("send-bump", async () => {
  const sent = await ask("sendBump");
  if (sent.unsure) {
    go("home", { error: "The connection dropped, so the new fee may or may not apply. The payment can only go through once." });
  } else {
    go("home", { notice: "The higher fee is on its way." });
  }
});
button("cancel-bump", async () => {
  await ask("cancel");
  go("details");
});
button("send-again", async () => {
  const sent = await ask("sendAgain", { txid: selected });
  go("details", sent.unsure ? { error: "The connection dropped again, so it may or may not have been sent. Try again later." } : { notice: "Sent again." });
});

// Home.
button("sync", () => ask("sync"));
button("lock", () => ask("lock"));
button("balance", switchUnit);
button("hide-amounts", () => ask("hide", { on: !state.hidden }));

// Settings.
function confirming(which) {
  sure = which;
  render();
}
$("to-rescan").addEventListener("click", () => confirming("rescan"));
$("cancel-rescan").addEventListener("click", () => confirming(null));
button("rescan", async () => {
  await ask("rescan");
  go("home", { notice: "Checking every block again." });
});
$("to-remove").addEventListener("click", () => confirming("remove"));
$("cancel-remove").addEventListener("click", () => confirming(null));
button("remove", async () => {
  await ask("remove");
  go("home");
});
button("hide", () => ask("hide", { on: !state.hidden }));

// How often to look for payments. Each choice applies straight away.
$("to-checks").addEventListener("click", () => go("checks-screen"));
$("checks").replaceChildren(...CHECKS.map(([minutes, name]) => {
  const label = document.createElement("label");
  const radio = Object.assign(document.createElement("input"), { type: "radio", name: "every", value: minutes });
  radio.addEventListener("change", () => ask("checkEvery", { every: minutes }).catch(() => {}));
  label.className = "choice";
  label.append(radio, name);
  return label;
}));

// The phrase, shown again.
function hidePhrase() {
  $("phrase-words").textContent = "";
  $("phrase-words").hidden = true;
  $("phrase-ask").hidden = false;
  $("phrase-password").value = "";
}
$("to-phrase").addEventListener("click", () => go("phrase-screen"));
button("show-phrase", async () => {
  const { phrase } = await ask("phrase", { password: $("phrase-password").value });
  $("phrase-password").value = "";
  $("phrase-ask").hidden = true;
  $("phrase-words").textContent = phrase;
  $("phrase-words").hidden = false;
});

// Servers.
$("to-servers").addEventListener("click", () => {
  go("servers-screen");
  ask("checkAll").catch(() => {});
});
$("to-add-server").addEventListener("click", async () => {
  $("new-server").value = "";
  found = null;
  go("add-server");
  listed ??= await ask("listed").catch(() => null);
  render();
});
async function checkServer() {
  const url = $("new-server").value.trim();
  say();
  $("check-server").textContent = "Checking";
  $("check-server").disabled = true;
  try {
    found = { url, found: await ask("check", { url }) };
  } finally {
    $("check-server").textContent = "Check it";
    $("check-server").disabled = false;
    render();
  }
}
$("new-server").addEventListener("input", () => render());
button("check-server", checkServer);
button("add-it", async () => {
  await ask("addServer", { url: $("new-server").value });
  go("servers-screen", { notice: "Added." });
  ask("checkAll").catch(() => {});
});

api.runtime.onMessage.addListener((message) => {
  if (message?.type === "changed") refresh();
});

await refresh();
call("sync").catch(() => {});
