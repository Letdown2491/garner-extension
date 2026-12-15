// The wallet lives here, and only here: the popup asks for what it shows. Chrome runs this as a
// service worker and Firefox as an event page. Either may be stopped when idle, so everything
// that matters is saved as it changes, and the wallet comes back locked.
import init, {
  Wallet, HttpServer, newPhrase, newWalletBirthday, encryptPhrase, decryptPhrase, feeRates, checkAddress,
} from "./pkg/electuary.js";

const api = globalThis.browser ?? globalThis.chrome;
const GRAINS = 100_000_000;
const DEFAULTS = {
  network: "mainnet",
  servers: ["https://node1.electuary.xyz", "https://electuary.ruxit.tech"],
};

let wallet = null;
let settings = DEFAULTS;
let loading = null;
let syncing = null; // { controller, done }
let progress = null;
let report = null;
let problem = null;
let payment = null; // Prepared, waiting for the user to confirm.
let bump = null; // A higher fee, prepared, waiting for the user to confirm.
// Payments that may or may not have gone out: the connection dropped while sending, or the
// browser stopped this script before it heard back. Kept in storage, since the second can't be
// noticed until the script starts again.
let unsure = [];

const ready = init();

// Saved wallets and phrases are strings, since Chrome's storage only holds JSON.
const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const words = (bytes) => new TextDecoder().decode(bytes);

function load() {
  loading ??= (async () => {
    await ready;
    const stored = await api.storage.local.get(["saved", "settings"]);
    settings = stored.settings ?? DEFAULTS;
    unsure = stored.unsure ?? [];
    if (stored.saved) wallet = Wallet.openLocked(fromBase64(stored.saved));
  })();
  return loading;
}

async function save() {
  if (wallet) await api.storage.local.set({ saved: toBase64(wallet.save()) });
}

function servers() {
  // Plain http only for a devnet on this computer.
  return settings.servers.map((url) => new HttpServer(url, settings.network === "devnet"));
}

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
  const controller = new AbortController();
  const done = (async () => {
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
      problem = report.warnings.length ? report.warnings.join(" ") : null;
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

// Only one call can change the wallet at a time, so a payment stops the sync first. That loses
// nothing: the next sync carries on.
async function stopSync() {
  if (!syncing) return;
  syncing.controller.abort(new Error("stopped to pay"));
  await syncing.done;
}

function state() {
  if (!wallet) return { hasWallet: false, network: settings.network };
  const history = wallet.history().slice(-50).reverse();
  const pending = wallet.pending();
  return {
    hasWallet: true,
    network: settings.network,
    servers: settings.servers,
    locked: wallet.isLocked(),
    balance: wallet.balance(),
    address: wallet.receiveAddress(),
    history,
    tip: wallet.tipHeight() ?? null,
    syncing: !!syncing,
    progress,
    agreed: report?.agreed ?? null,
    problem,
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
    network,
    servers: serverList.split(/\s+/).filter(Boolean),
  };
  for (const url of chosen.servers) new HttpServer(url, network === "devnet"); // Throws if unusable.
  const phrase = restore ? new TextEncoder().encode(typed) : newPhrase();
  try {
    const made = restore
      ? Wallet.create(phrase, network, birthday ? Number(birthday) : null)
      : Wallet.create(phrase, network, newWalletBirthday(network));
    const sealed = encryptPhrase(phrase, password);
    wallet?.free();
    wallet = made;
    settings = chosen;
    report = problem = null;
    await api.storage.local.set({ sealed, settings });
    await save();
    sync();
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

async function prepare({ address, amount, all, fee }) {
  checkAddress(address, settings.network);
  const howMuch = all
    ? { kind: "all" }
    : { kind: "exact", grains: Math.round(Number(amount) * GRAINS) };
  if (!all && !(howMuch.grains > 0)) throw new Error("Enter an amount.");
  const feeRate = await rate(fee);
  await stopSync();
  dropPayment();
  payment = wallet.preparePayment(address, howMuch, feeRate);
}

// Send something signed. Until it's sent, it counts as maybe sent, so that if the browser stops
// this script part way, the payment is treated that way when it starts again.
async function submit(txid, work) {
  await stopSync();
  await remember(txid, true);
  try {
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
  lock();
  wallet?.free();
  wallet = null;
  report = problem = null;
  unsure = [];
  await api.storage.local.clear();
}

const actions = {
  state: async () => state(),
  setUp,
  unlock,
  lock: async () => lock(),
  sync: async () => void sync(),
  prepare,
  cancel: async () => dropPayment(),
  send,
  prepareBump,
  sendBump,
  sendAgain,
  remove,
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

// Lock when the popup closes: paying means unlocking again.
api.runtime.onConnect.addListener((port) => {
  if (port.name === "popup") port.onDisconnect.addListener(() => load().then(lock));
});

// Sync every half hour in the background, and when the popup opens.
api.alarms.get("sync").then((alarm) => alarm || api.alarms.create("sync", { periodInMinutes: 30 }));
api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync") load().then(sync);
});
