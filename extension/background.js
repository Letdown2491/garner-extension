// The wallet lives here, and only here: the popup asks for what it shows. Chrome runs this as a
// service worker and Firefox as an event page. Either may be stopped when idle, so everything
// that matters is saved as it changes, and the wallet comes back locked. While a popup is open, it
// follows a server's live stream, so payments show within seconds.
import init, {
  Wallet, HttpServer, newPhrase, newWalletBirthday, encryptPhrase, decryptPhrase, feeRates, checkAddress, smallestPayment,
} from "./pkg/electuary.js";
import { parseLink } from "./link.js";
import { MOST_GRAINS, UNITS, tooSmall, withUnit } from "./amounts.js";
import { withChange } from "./balance.js";
import { CHECKS, DEFAULT_CHECKS, nextCheck, savedChecks } from "./schedule.js";

const api = globalThis.browser ?? globalThis.chrome;
const DEFAULTS = {
  network: "mainnet",
  servers: ["https://node1.electuary.xyz", "https://electuary.ruxit.tech"],
  hidden: false, // Keep amounts off the home screen and out of notifications.
  unit: "xsl", // Or "grains", for every amount shown and typed.
  every: DEFAULT_CHECKS, // Minutes between looks for payments while closed. 0 is never.
};
// The largest message an honest server sends on its stream is far smaller.
const MAX_MESSAGE = 1 << 20;

let wallet = null;
let settings = DEFAULTS;
let loading = null;
let syncing = null; // { controller, done }
let progress = null;
let report = null;
let problem = null; // Why the last sync failed.
let warnings = []; // What the last sync, or the stream since, warned about.
let payment = null; // Prepared, waiting for the user to confirm.
let bump = null; // A higher fee, prepared, waiting for the user to confirm.
// Payments that may or may not have gone out: the connection dropped while sending, or the
// browser stopped this script before it heard back. Kept in storage, since the second can't be
// noticed until the script starts again.
let unsure = [];
// Whether a sync has ever finished. Until one has, everything a sync finds is old news, so it
// doesn't notify.
let synced = false;
let looked = 0; // When a sync last finished, in milliseconds since 1970.
let sending = 0; // Payments going out, during which the stream mustn't change the wallet.
let popups = 0; // Open popups. The stream is followed while there's one.
let checks = {}; // Server URL to what checking it found.

const ready = init();

// Saved wallets and phrases are strings, since Chrome's storage only holds JSON.
// A big wallet has too many bytes to pass to fromCharCode at once.
function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const words = (bytes) => new TextDecoder().decode(bytes);

function load() {
  loading ??= (async () => {
    await ready;
    const stored = await api.storage.local.get(["saved", "settings", "unsure", "synced", "looked"]);
    const { notify, ...kept } = stored.settings ?? {};
    settings = { ...DEFAULTS, ...kept, every: savedChecks(stored.settings) };
    if (!Object.hasOwn(UNITS, settings.unit)) settings.unit = DEFAULTS.unit;
    unsure = stored.unsure ?? [];
    synced = stored.synced ?? false;
    looked = stored.looked ?? 0;
    if (stored.saved) wallet = Wallet.openLocked(fromBase64(stored.saved));
  })();
  return loading;
}

async function save() {
  if (wallet) await api.storage.local.set({ saved: toBase64(wallet.save()) });
}

// Plain http only for a devnet on this computer.
const connect = (url, network = settings.network) => new HttpServer(url, network === "devnet");
const servers = () => settings.servers.map((url) => connect(url));
const random = (low, high) => low + Math.random() * (high - low);
// An amount in the unit the owner chose, such as "1.5 XSL" or "150,000,000 grains".
const amount = (grains) => withUnit(settings.unit, grains, navigator.language);

// Tell an open popup to refresh, at most a few times a second.
let telling = null;
function changed() {
  telling ??= setTimeout(() => {
    telling = null;
    api.runtime.sendMessage({ type: "changed" }).catch(() => {}); // Nobody listening is fine.
  }, 250);
}

function sync() {
  if (!wallet) return Promise.resolve();
  if (syncing) return syncing.done;
  // A payment going out has the wallet. Sync once it's done.
  if (sending) {
    syncIn(random(2_000, 10_000));
    return Promise.resolve();
  }
  const controller = new AbortController();
  const done = (async () => {
    const known = new Set(wallet.history().map((e) => e.txid));
    const news = synced && settings.every > 0;
    // Save as it goes, since the browser may stop this script at any moment, and call an
    // extension API now and then, which tells Chrome the worker is still busy.
    const keepGoing = setInterval(() => {
      save();
      api.runtime.getPlatformInfo();
    }, 15_000);
    try {
      report = await wallet.sync(servers(), {
        signal: controller.signal,
        onProgress: (p) => {
          progress = p;
          changed();
        },
      });
      problem = null;
      warnings = report.warnings;
      await api.storage.local.set({ synced: (synced = true), looked: (looked = Date.now()) });
      // Payments that came in while no popup was open to show them.
      if (news && !popups) {
        const received = wallet.history().filter((e) => !known.has(e.txid) && e.net > 0);
        if (received.length) tell(received);
      }
    } catch (e) {
      if (!controller.signal.aborted) problem = e.message;
    } finally {
      clearInterval(keepGoing);
      syncing = null;
      progress = null;
      await save();
      changed();
    }
  })();
  syncing = { controller, done };
  changed();
  return done;
}

// Until it's in a block, a payment is only a server's word.
function tell(received) {
  const grains = received.reduce((sum, e) => sum + e.net, 0);
  const confirmed = received.every((e) => e.height !== null);
  api.notifications.create("payment", {
    type: "basic",
    iconUrl: api.runtime.getURL("icons/icon-128.png"),
    title: confirmed ? "Payment received" : "Payment on its way",
    message: settings.hidden ? "Open Garner to see it." : amount(grains),
  }).catch(() => {});
}

// Only one call can change the wallet at a time, so a payment or a rescan stops the sync first.
// That loses nothing: the next sync carries on. Another sync may start while one is finishing, so
// this keeps going until none is running.
async function stopSync() {
  while (syncing) {
    syncing.controller.abort(new Error("stopped for another change"));
    await syncing.done;
  }
}

function state() {
  const version = api.runtime.getManifest().version;
  if (!wallet) return { hasWallet: false, network: settings.network, version };
  const all = wallet.history();
  const pending = wallet.pending();
  return {
    hasWallet: true,
    network: settings.network,
    version,
    servers: settings.servers,
    hidden: settings.hidden,
    unit: settings.unit,
    every: settings.every,
    smallest: smallestPayment(),
    checks,
    locked: wallet.isLocked(),
    balance: withChange(wallet.balance(), all),
    address: wallet.receiveAddress(),
    history: all.slice(-50).reverse(),
    tip: wallet.tipHeight() ?? null,
    syncing: !!syncing,
    progress,
    agreed: report?.agreed ?? null,
    problem,
    warnings,
    payment: payment?.details() ?? null,
    bump: bump?.details() ?? null,
    pending,
    // Once a payment is in a block, or gone, there's nothing to be unsure about.
    unsure: unsure.filter((txid) => pending.includes(txid)),
  };
}

async function setUp({ restore, phrase: typed, password, network, serverList, birthday }) {
  if (!password) throw new Error("Choose a password.");
  const chosen = {
    ...DEFAULTS,
    network,
    servers: [...new Set(serverList.split(/\s+/).filter(Boolean).map(tidy))],
  };
  if (!chosen.servers.length) throw new Error("Add a server.");
  for (const url of chosen.servers) usable(url, network);
  const phrase = restore ? new TextEncoder().encode(typed) : newPhrase();
  try {
    const made = restore
      ? Wallet.create(phrase, network, birthday ? Number(birthday) : null)
      : Wallet.create(phrase, network, newWalletBirthday(network));
    const sealed = encryptPhrase(phrase, password);
    wallet?.free();
    unfollow();
    wallet = made;
    settings = chosen;
    report = problem = null;
    warnings = [];
    checks = {};
    synced = false;
    looked = 0;
    await api.storage.local.set({ sealed, settings, synced, looked });
    await schedule();
    await save();
    sync();
    if (popups) follow();
    // A new phrase goes back to the popup once, to be written down. A restored one doesn't.
    return restore ? {} : { phrase: words(phrase), birthday: newWalletBirthday(network) };
  } finally {
    phrase.fill(0);
  }
}

async function unlock({ password }) {
  if (!wallet) throw new Error("There's no wallet.");
  const { sealed } = await api.storage.local.get("sealed");
  const phrase = decryptPhrase(sealed, password);
  try {
    wallet.unlock(phrase);
  } finally {
    phrase.fill(0);
  }
  // A locked wallet may have missed payments to addresses it hadn't made yet.
  if (report?.needsUnlock) sync();
}

function dropPayment() {
  payment?.free();
  payment = null;
  bump?.free();
  bump = null;
}

function lock() {
  dropPayment();
  if (wallet && !wallet.isLocked()) wallet.lock();
}

async function remember(txid, maybeSent) {
  unsure = unsure.filter((t) => t !== txid);
  if (maybeSent) unsure.push(txid);
  await api.storage.local.set({ unsure });
}

// Rates come from every server, and the wallet takes the lowest, so one server can't push it up.
async function rate(fee) {
  const rates = await feeRates(servers());
  return { low: rates.minimum, normal: rates.normal, priority: rates.priority }[fee] ?? rates.normal;
}

// `grains` comes from the popup as a string of digits, read in the unit the owner chose. Nodes won't
// pass on a payment below the smallest, so it's refused here, before anything is signed.
async function prepare({ address, grains, all, fee }) {
  checkAddress(address, settings.network);
  const smallest = BigInt(smallestPayment());
  const refusal = tooSmall(settings.unit, smallest, navigator.language);
  let howMuch = { kind: "all" };
  if (all) {
    if (BigInt(wallet.balance().spendable) < smallest) throw new Error(refusal);
  } else {
    const exact = /^\d+$/.test(grains ?? "") ? BigInt(grains) : 0n;
    if (!exact) throw new Error("Enter an amount.");
    if (exact < smallest) throw new Error(refusal);
    if (exact > MOST_GRAINS) throw new Error("That's more than any wallet can pay.");
    howMuch = { kind: "exact", grains: Number(exact) };
  }
  const feeRate = await rate(fee);
  await stopSync();
  dropPayment();
  payment = wallet.preparePayment(address, howMuch, feeRate);
}

// A payment link, pasted into Send. It only fills in the payment: nothing is signed until the
// owner reviews it, and the wallet still picks the fee. Null if the text isn't a link.
function readLink({ text }) {
  const link = parseLink(text);
  if (!link) return null;
  if (link.grains !== null && link.grains > MOST_GRAINS) throw new Error("The amount in this link is more than any wallet can pay.");
  // The old hex form names no network, and checkAddress would read it as this wallet's.
  if (link.legacy && settings.network !== "mainnet") {
    throw new Error("This link uses an old kind of address, which Garner only accepts on mainnet.");
  }
  let address;
  try {
    // checkAddress turns an old hex address into the usual form, which is what gets shown.
    ({ address } = checkAddress(link.address, settings.network));
  } catch {
    const prefixes = { xsl1: "mainnet", txsl1: "testnet", dxsl1: "devnet" };
    const other = Object.entries(prefixes).find(([prefix]) => link.address.toLowerCase().startsWith(prefix))?.[1];
    throw new Error(other && other !== settings.network
      ? `This link is for a ${other} wallet, and this one is on ${settings.network}.`
      : "The address in this link isn't valid.");
  }
  return {
    address,
    grains: link.grains === null ? null : link.grains.toString(), // Messages carry no BigInts.
    label: link.label,
    message: link.message,
  };
}

// Send something signed. Until it's sent, it counts as maybe sent, so that if the browser stops
// this script part way, the payment is treated that way when it starts again.
async function submit(txid, work) {
  sending++;
  try {
    await stopSync();
    await remember(txid, true);
    const sent = await work();
    await remember(txid, false);
    return { txid: sent.txid };
  } catch (e) {
    // Only a refusal means it wasn't sent. Anything else, it may have gone out: the wallet keeps
    // it as pending, and Send again is safe.
    if (e.kind === "unsure") return { unsure: true };
    await remember(txid, false);
    throw e;
  } finally {
    sending--;
    await save();
  }
}

async function send() {
  const confirmed = payment;
  if (!confirmed) throw new Error("Nothing to send.");
  payment = null;
  try {
    return await submit(confirmed.details().txid, () => wallet.submit(servers(), confirmed));
  } finally {
    confirmed.free();
  }
}

// A higher fee for a payment that's waiting, at the priority rate. The person paid still gets
// the same amount.
async function prepareBump({ txid }) {
  const feeRate = await rate("priority");
  await stopSync();
  dropPayment();
  bump = wallet.prepareBump(txid, feeRate);
}

async function sendBump() {
  const confirmed = bump;
  if (!confirmed) throw new Error("Nothing to send.");
  bump = null;
  try {
    return await submit(confirmed.details().txid, () => wallet.submitBump(servers(), confirmed));
  } finally {
    confirmed.free();
  }
}

// Send a payment that may not have gone out. It can't pay twice.
async function sendAgain({ txid }) {
  return submit(txid, () => wallet.resubmit(servers(), txid));
}

async function remove() {
  await stopSync();
  unfollow();
  lock();
  wallet?.free();
  wallet = null;
  report = problem = null;
  warnings = [];
  checks = {};
  unsure = [];
  synced = false;
  looked = 0;
  settings = DEFAULTS;
  await api.storage.local.clear();
  await schedule();
}

// The recovery phrase, shown again. It always takes the password, even when the wallet is
// unlocked, so nobody passing an open popup can read it.
async function phrase({ password }) {
  const { sealed } = await api.storage.local.get("sealed");
  const secret = decryptPhrase(sealed, password);
  try {
    return { phrase: words(secret) };
  } finally {
    secret.fill(0);
  }
}

// Forget what's been found and look through every block again. Pending payments and addresses stay.
async function rescan() {
  if (sending) throw new Error("Wait until the payment has gone out.");
  await stopSync();
  wallet.rescan();
  synced = false;
  report = problem = null;
  warnings = [];
  await api.storage.local.set({ synced });
  await save();
  sync();
}

async function choose(changes) {
  settings = { ...settings, ...changes };
  await api.storage.local.set({ settings });
  changed();
}

// How often to look for payments while no popup is open.
async function checkEvery({ every }) {
  if (!CHECKS.some(([minutes]) => minutes === every)) throw new Error("Choose how often to look.");
  await choose({ every });
  await schedule();
}

// Servers.
const tidy = (url) => url.trim().replace(/\/+$/, "");

function usable(url, network = settings.network) {
  if (!/^https?:\/\//.test(url)) throw new Error("That isn't a server address. They look like https://node1.electuary.xyz.");
  try {
    return connect(url, network);
  } catch {
    throw new Error(network === "devnet"
      ? "That isn't a server address. They look like http://127.0.0.1:8750."
      : "That isn't a server address. They look like https://node1.electuary.xyz.");
  }
}

// Whether a server answers, and agrees with the wallet about the chain.
async function check({ url }) {
  const server = usable(tidy(url));
  const found = await wallet.checkServer(server);
  return { tipHeight: found.tipHeight, agrees: found.agrees };
}

// Check every server in use, showing each answer as it comes.
async function checkAll() {
  for (const url of settings.servers) {
    checks[url] = { checking: true };
    check({ url })
      .then((found) => (checks[url] = found), (e) => (checks[url] = { problem: e.message }))
      .then(changed);
  }
}

async function addServer({ url }) {
  url = tidy(url);
  usable(url);
  if (settings.servers.includes(url)) throw new Error("The wallet already uses that server.");
  await choose({ servers: [...settings.servers, url] });
  sync();
}

async function removeServer({ url }) {
  if (settings.servers.length < 2) throw new Error("The wallet needs at least one server. Add another before you remove this one.");
  delete checks[url];
  await choose({ servers: settings.servers.filter((s) => s !== url) });
  if (socket?.server === url) {
    unfollow();
    follow();
  }
}

// The public list of servers on electuary.xyz. Empty if it can't be fetched.
async function listed() {
  if (settings.network !== "mainnet") return [];
  try {
    const list = JSON.parse(words(await new HttpServer("https://electuary.xyz").get("/servers.json")));
    return list
      .filter((s) => typeof s.url === "string" && s.url.startsWith("https://") && typeof s.operator === "string")
      .map(({ url, operator }) => ({ url: tidy(url), operator }));
  } catch {
    return [];
  }
}

// The live stream, followed while a popup is open, as Garner for Android does while it's on
// screen. It asks a random server, and moves on to another if that one drops.
let socket = null;
let reconnect = null;
let nextSync = null;

function follow() {
  if (!wallet || socket || reconnect || !popups) return;
  const server = settings.servers[Math.floor(Math.random() * settings.servers.length)];
  const ws = new WebSocket(`${server.replace(/^http/, "ws")}/v1/stream`);
  ws.binaryType = "arraybuffer";
  ws.server = server;
  socket = ws;
  // Anything sent before it connected was missed, so catch up.
  ws.onopen = () => sync();
  ws.onmessage = (event) => {
    if (socket !== ws) return;
    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > MAX_MESSAGE) return ws.close();
    take(ws, new Uint8Array(event.data));
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    reconnect = setTimeout(() => {
      reconnect = null;
      follow();
    }, random(2_000, 10_000));
  };
}

function unfollow() {
  clearTimeout(reconnect);
  reconnect = null;
  const ws = socket;
  socket = null;
  ws?.close();
}

function take(ws, message) {
  // Something else is changing the wallet. Catch up with a sync afterwards, rather than get in
  // the way of a payment.
  if (syncing || sending) return syncIn(random(2_000, 10_000));
  let action;
  try {
    action = wallet.onStreamMessage(message);
  } catch {
    return ws.close(); // A bad message. Try again, maybe with another server.
  }
  if (action.kind === "changed") {
    save();
    changed();
  } else if (action.kind === "sync") {
    syncIn(action.afterMs);
  } else if (action.kind === "warn" && !warnings.includes(action.text)) {
    warnings = [...warnings, action.text];
    changed();
  }
}

// The delay hides which message made the wallet sync. One sync covers everything before it, so
// there's no need for a second while one is due.
function syncIn(milliseconds) {
  if (nextSync) return;
  nextSync = setTimeout(async () => {
    nextSync = null;
    await syncing?.done; // One that's running may have started too early to see the change.
    sync();
  }, milliseconds);
}

const actions = {
  state: async () => state(),
  setUp,
  unlock,
  lock: async () => lock(),
  sync: async () => void sync(),
  prepare,
  readLink: async (message) => readLink(message),
  cancel: async () => dropPayment(),
  send,
  prepareBump,
  sendBump,
  sendAgain,
  remove,
  phrase,
  rescan,
  hide: ({ on }) => choose({ hidden: !!on }),
  checkEvery,
  unit: ({ unit }) => choose({ unit: Object.hasOwn(UNITS, unit) ? unit : DEFAULTS.unit }),
  check,
  checkAll,
  addServer,
  removeServer,
  listed,
};

api.runtime.onMessage.addListener((message, _sender, reply) => {
  const action = actions[message?.action];
  if (!action) return false;
  load()
    .then(() => action(message))
    .then((value) => reply({ ok: true, value: value ?? null, state: state() }))
    .catch((e) => reply({ ok: false, error: e.message, kind: e.kind ?? null, state: state() }));
  return true; // The reply comes later.
});

// Follow the live stream while a popup is open. Lock when it closes: paying means unlocking again.
api.runtime.onConnect.addListener((port) => {
  if (port.name !== "popup") return;
  popups++;
  load().then(follow);
  port.onDisconnect.addListener(() => {
    popups--;
    load().then(() => {
      if (!popups) unfollow();
      lock();
    });
  });
});

api.notifications.onClicked.addListener((id) => {
  api.notifications.clear(id);
  // Not every browser lets an extension open its own popup.
  try {
    api.action.openPopup?.().catch(() => {});
  } catch {}
});

// Look for payments in the background as often as the owner chose. An alarm that's already right is
// left alone, so that waking up doesn't put it off.
async function schedule() {
  const { every } = settings;
  if (!wallet || !every) return api.alarms.clear("sync");
  const alarm = await api.alarms.get("sync");
  if (alarm?.periodInMinutes === every) return;
  await api.alarms.create("sync", { when: nextCheck(every, looked, Date.now()), periodInMinutes: every });
}
load().then(schedule);
api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync") load().then(() => settings.every && sync());
});
// Browsers can drop alarms when they close. Listening for the start is what runs this script then,
// and running it sets the alarm again.
api.runtime.onStartup.addListener(() => {});
