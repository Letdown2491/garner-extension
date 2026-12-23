# Garner for browsers

Garner is a small wallet for [Scruple](https://scruple.money) that never tells servers which addresses are yours. This is Garner as a browser extension, for Chrome and Firefox. It's built on [Electuary](https://github.com/Letdown2491/electuary)'s JavaScript library, and [Garner for Android](https://github.com/Letdown2491/garner-wallet) is its sibling. It makes or restores a wallet, syncs in the background, shows the balance and each payment's details, and sends and receives, with a choice of fee, a higher fee for a payment that's stuck, and a safe way to send again when a connection drops. Payments show up within seconds while it's open, and a notification says when one arrives while it's closed. Pasting a `scruple:` or `payto://scruple/` payment link into Send fills in the payment. Amounts show in XSL or in grains, at the click of the balance, and the eye beside Settings hides them. Its settings manage servers, choose how often to look for payments, show the recovery phrase again, hide amounts and check all blocks again. Nobody has independently audited it, so don't keep real savings in it.

<p>
  <img src="docs/screenshots/garner-1-home.png" alt="Garner's home screen, with the balance and recent payments" width="270">
  <img src="docs/screenshots/garner-2-payment.png" alt="The details of a payment Garner sent" width="270">
  <img src="docs/screenshots/garner-3-settings.png" alt="Garner's settings" width="270">
</p>

It does what Garner for Android does, with two exceptions. It has no Cash pocket yet, so it doesn't hold ecash. And it shows QR codes but doesn't scan them, since a browser popup is no place for a camera.

## Try it

Build it with Node.js 24 and Python 3:

```sh
npm ci
./build.sh
```

This takes Electuary's library from its [npm release](https://www.npmjs.com/package/electuary), unchanged. To try Electuary built from source instead, run its `js/build.sh` and then `ELECTUARY=../electuary ./build.sh`, but don't send that build to a store.

- **Chrome:** open `chrome://extensions`, turn on developer mode, choose "Load unpacked" and pick the `extension` folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on…" and pick `dist/garner.zip`. Firefox forgets it when it closes. The zip also works when Firefox is a Flatpak that can't read the folder, and `./build.sh` rewrites it in place so that Reload picks up changes.

Firefox and browsers built on it keep new extensions in the Extensions menu, the puzzle piece. Choose "Pin to Toolbar" there to keep Garner in sight.

`npm test` drives the extension in headless Chromium against the public servers, after `npx playwright install chromium`.

`node tools/screenshots.mjs` redraws the pictures in `docs/screenshots` from the real popup, with a made-up wallet, for the README and the stores.

## Try it without real coins

Run a private test chain from [Electuary's repository](https://github.com/Letdown2491/electuary), cloned beside this one:

```sh
../electuary/tools/phone-devnet.sh               # leave it running
```

Choose Devnet under "Network and servers" when making a wallet, then mine some coins to its address with `../electuary/tools/phone-devnet.sh mine ADDRESS 5`. New coins can be spent after 2 more blocks.

`npm run test:devnet` makes real payments on that chain in headless Chromium: it mines to one wallet, pays another at a chosen fee, checks the payment shows up live, raises the fee, cuts the connection while sending and sends again, checks each payment's details, and checks for a notification when a payment arrives with the popup closed. Set `GARNER_DEVNET_COOKIE` to `../electuary/target/phone-devnet/node/.cookie` if that isn't where it is, since the test needs it to mine. Restart the chain between runs: mining gets slower as it grows.

## How it's built

- **The background script owns the wallet** ([`background.js`](extension/background.js)). The popup ([`popup.js`](extension/popup.js)) only shows what it's told and asks for things to be done, so there's only ever one wallet.
- **The phrase is stored encrypted** with the password. Browsers have nothing like a phone's secure hardware, so the password is what protects it.
- **The wallet opens locked.** Chrome stops the background script when it's idle, and the wallet comes back locked, still able to sync and show everything. Paying asks for the password, and closing the popup locks the wallet again.
- **It syncs** when the popup opens and as often as you choose while it's closed: from every 15 minutes to once a day, or not at all. It starts at every 30 minutes. It saves as it goes, since the browser can stop it at any time. A payment found while it's closed brings a notification, which leaves out the amount while amounts are hidden.
- **The balance stays steady while you pay.** Change from your own payment counts straight away, as it can't be lost, though it can't be spent until it's in a block. Payments from other people count once they're in a block ([`balance.js`](extension/balance.js)).
- **While the popup is open, it follows a server's live stream,** as Garner for Android does while it's on screen, so payments show within seconds. Syncs it prompts wait a few random seconds, so a server can't tell which message made the wallet look.
- **If the connection drops while sending,** the payment is marked as one that may have gone out, and Send again resends the same signed payment, which can't pay twice. It's marked before sending starts, so a browser that stops the extension part way leaves it marked too.
- **The phrase is shown again only with the password,** even when the wallet is unlocked, so nobody passing an open popup can read it.
- **A payment link only fills in a payment.** Nothing is signed until you review it, and the wallet still picks the fee. What the link says about who's being paid is shown as the link's own words, with hidden characters removed, since anyone can make a link that says "Corner Café". Links are read by the same rules as in Garner for Android, tested against the payment URI SIP's examples.
- **Amounts are exact.** They're worked out as whole grains, never in floating point. XSL always takes a full stop as its decimal point, and a comma only where the browser's language uses one, so "1,000" is never read as 1 XSL. Grains can be typed as the language groups them. Send warns as you type below 5,000 grains, the smallest payment Scruple's nodes pass on.
- **Fees come from every server,** and the lowest is used, so one server can't push them up. A higher fee for a stuck payment uses the priority rate.

## Privacy

Garner's developer collects nothing. The [privacy policy](PRIVACY.md) says what stays in your browser and what goes to the servers.

## Licence

Garner is free to use and change under the [MIT licence](LICENSE). The fonts are Chivo Mono and Newsreader, under the [SIL Open Font License](licences). QR codes are drawn with Kazuhiko Arase's [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator), under the [MIT licence](licences/MIT-qrcode-generator.txt).
