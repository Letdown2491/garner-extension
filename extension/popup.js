// The popup only shows what the background script tells it, and asks it to act. It has screens,
// as Garner for Android does: home, receive, send, review, a payment's details, and a higher fee.
const api = globalThis.browser ?? globalThis.chrome;
const GRAINS = 100_000_000;
const $ = (id) => document.getElementById(id);
const SCREENS = ["setup", "backup", "home", "receive", "unlock-form", "send", "review", "details", "bump"];

// While this port is open the background keeps the wallet unlocked. Closing the popup locks it.
api.runtime.connect({ name: "popup" });

let state = null;
let screen = "home";
let selected = null; // The payment whose details are shown.
let afterUnlock = null; // The screen to go on to once unlocked.
let sendingAll = false;

const xsl = (grains) => `${(grains / GRAINS).toLocaleString(undefined, { maximumFractionDigits: 8 })} XSL`;
const count = (n) => n.toLocaleString();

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
  screen = next;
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
  "unlock-form": "Unlock", backup: "Your recovery phrase",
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
  const entry = state.history?.find((e) => e.txid === selected);
  const title = shown === "details" ? (entry ? kind(entry) : "Payment") : TITLES[shown];
  $("title").replaceChildren(...(title ? [title] : [Object.assign(document.createElement("img"), { src: "icons/icon-32.png", alt: "" }), "Garner"]));

  if (!state.hasWallet) return;
  ({ home: renderHome, receive: renderReceive, send: renderSend, review: renderReview, details: () => renderDetails(entry), bump: renderBump })[shown]?.();
}

function renderHome() {
  const b = state.balance;
  $("spendable").textContent = xsl(b.spendable);
  const other = [];
  if (b.incoming) other.push(`${xsl(b.incoming)} on its way in`);
  if (b.outgoing) other.push(`${xsl(b.outgoing)} on its way out`);
  if (b.immature) other.push(`${xsl(b.immature)} still maturing`);
  $("other").textContent = other.join(", ");

  let status;
  if (state.syncing) {
    const p = state.progress;
    const steps = { headers: "Checking headers", keys: "Making keys", blocks: "Searching blocks" };
    status = steps[p?.kind] ? `${steps[p.kind]}: ${p.done} of ${p.total}` : "Syncing…";
  } else if (state.tip === null) {
    status = "Not synced yet.";
  } else {
    const agreed = state.agreed ? `, ${state.agreed.length} of ${state.servers.length} servers agreed` : "";
    status = `Up to block ${count(state.tip)}${agreed}.`;
  }
  if (state.problem) status += ` ${state.problem}`;
  $("status").textContent = status;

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
    amount.textContent = (entry.net < 0 ? "-" : "+") + xsl(Math.abs(entry.net));
    amount.className = entry.height === null ? "waiting" : entry.net < 0 ? "out" : "in";
    open.append(left, amount);
    open.addEventListener("click", () => go("details", { selected: entry.txid }));
    li.append(open);
    return li;
  }));
}

function renderReceive() {
  $("address").textContent = state.address;
}

function renderSend() {
  $("to-spend").textContent = `${xsl(state.balance.spendable)} to spend`;
  $("amount").disabled = sendingAll;
  if (sendingAll) $("amount").value = "Everything";
  $("all").textContent = sendingAll ? "Type an amount" : "Send all";
}

// What the signed payment really does, not what was typed.
function renderReview() {
  const p = state.payment;
  const total = p.amount + p.fee;
  $("review-amount").textContent = xsl(p.amount);
  $("review-to").textContent = p.address;
  $("review-fee").textContent = xsl(p.fee);
  $("review-total").textContent = xsl(total);
  const left = state.balance.spendable - total;
  $("review-left-label").hidden = $("review-left").hidden = left < 0;
  $("review-left").textContent = xsl(left);
}

function renderDetails(entry) {
  for (const id of ["details-amount", "details-to-block", "details-lines", "details-txid", "copy-txid"]) $(id).hidden = !entry;
  $("details-gone").hidden = !!entry;
  $("speed-up").hidden = $("send-again").hidden = true;
  if (!entry) return;
  const sent = entry.net < 0 ? entry.paid.reduce((sum, p) => sum + p.amount, 0) : 0;
  $("details-amount").textContent = xsl(sent > 0 ? sent : Math.abs(entry.net));
  $("details-to-block").hidden = !entry.paid.length;
  $("details-to-label").textContent = entry.net < 0 ? "To" : "To your address";
  $("details-to").replaceChildren(...entry.paid.flatMap((p) => {
    const address = Object.assign(document.createElement("p"), { className: "data", textContent: p.address });
    const amount = Object.assign(document.createElement("p"), { className: "note", textContent: xsl(p.amount) });
    return entry.paid.length > 1 ? [address, amount] : [address];
  }));
  const lines = $("details-lines");
  lines.replaceChildren();
  if (entry.net < 0 && entry.fee !== null) {
    line(lines, "Fee", xsl(entry.fee));
    if (sent > 0) line(lines, "Total", xsl(sent + entry.fee), true);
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
  $("bump-old").textContent = xsl(b.oldFee);
  $("bump-new").textContent = xsl(b.fee);
  $("bump-extra").textContent = xsl(b.fee - b.oldFee);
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
  go({ review: "send", bump: "details" }[from] ?? "home");
});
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

// Sending.
$("all").addEventListener("click", () => {
  sendingAll = !sendingAll;
  $("amount").value = "";
  render();
});
button("prepare", async () => {
  const fee = document.querySelector('input[name="fee"]:checked').value;
  await ask("prepare", { address: $("to").value.replace(/\s/g, ""), amount: $("amount").value, all: sendingAll, fee });
  go("review");
});
button("cancel", async () => {
  await ask("cancel");
  go("home");
});
button("send-it", async () => {
  const sent = await ask("send");
  $("to").value = $("amount").value = "";
  sendingAll = false;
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
button("remove", async () => {
  if (confirm("Remove this wallet? Only your 24 words can bring it back. Make sure you have them.")) await ask("remove");
});

api.runtime.onMessage.addListener((message) => {
  if (message?.type === "changed") refresh();
});

await refresh();
call("sync").catch(() => {});
