# Garner for browsers

Garner is a small wallet for [Scruple](https://scruple.money) that never tells servers which addresses are yours. This is Garner as a browser extension, for Chrome and Firefox. It's built on [Electuary](https://github.com/Letdown2491/electuary)'s JavaScript library, and [Garner for Android](https://github.com/Letdown2491/garner-wallet) is its sibling. It makes or restores a wallet, syncs in the background, shows the balance and each payment's details, and sends and receives, with a choice of fee, a higher fee for a payment that's stuck, and a safe way to send again when a connection drops. Payments show up within seconds while it's open, and a notification says when one arrives while it's closed. Its settings manage servers, show the recovery phrase again, hide amounts and check all blocks again. Nobody has independently audited it, so don't keep real savings in it.

It does what Garner for Android does, except scan QR codes: it shows them, but a browser popup is no place for a camera.

## Try it

Put Electuary's repository beside this one, build its JavaScript library, then build the extension:

```sh
git clone https://github.com/Letdown2491/electuary ../electuary
../electuary/js/build.sh
./build.sh
```

The library needs what [Electuary's guide](https://github.com/Letdown2491/electuary/blob/main/js/README.md#build-it) says. Set `ELECTUARY=PATH` if Electuary is somewhere else.

- **Chrome:** open `chrome://extensions`, turn on developer mode, choose "Load unpacked" and pick the `extension` folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on…" and pick `dist/garner.zip`. Firefox forgets it when it closes. The zip also works when Firefox is a Flatpak that can't read the folder, and `./build.sh` rewrites it in place so that Reload picks up changes.

Firefox and browsers built on it keep new extensions in the Extensions menu, the puzzle piece. Choose "Pin to Toolbar" there to keep Garner in sight.

`npm test` drives the extension in headless Chromium against the public servers, after `npm ci` and `npx playwright install chromium`.

## Try it without real coins

Run a private test chain from Electuary:

```sh
../electuary/tools/phone-devnet.sh               # leave it running
```

Choose Devnet under "Network and servers" when making a wallet, then mine some coins to its address with `../electuary/tools/phone-devnet.sh mine ADDRESS 5`. New coins can be spent after 2 more blocks.

`npm run test:devnet` makes real payments on that chain in headless Chromium: it mines to one wallet, pays another at a chosen fee, checks the payment shows up live, raises the fee, cuts the connection while sending and sends again, checks each payment's details, and checks for a notification when a payment arrives with the popup closed. Set `GARNER_DEVNET_COOKIE` to `../electuary/target/phone-devnet/node/.cookie` if that isn't where it is, since the test needs it to mine. Restart the chain between runs: mining gets slower as it grows.

## How it's built

- **The background script owns the wallet** ([`background.js`](extension/background.js)). The popup ([`popup.js`](extension/popup.js)) only shows what it's told and asks for things to be done, so there's only ever one wallet.
- **The phrase is stored encrypted** with the password. Browsers have nothing like a phone's secure hardware, so the password is what protects it.
- **The wallet opens locked.** Chrome stops the background script when it's idle, and the wallet comes back locked, still able to sync and show everything. Paying asks for the password, and closing the popup locks the wallet again.
- **It syncs** when the popup opens and every 30 minutes, saving as it goes, since the browser can stop it at any time. A payment the half-hourly sync finds brings a notification, which leaves out the amount while amounts are hidden.
- **While the popup is open, it follows a server's live stream,** as Garner for Android does while it's on screen, so payments show within seconds. Syncs it prompts wait a few random seconds, so a server can't tell which message made the wallet look.
- **If the connection drops while sending,** the payment is marked as one that may have gone out, and Send again resends the same signed payment, which can't pay twice. It's marked before sending starts, so a browser that stops the extension part way leaves it marked too.
- **The phrase is shown again only with the password,** even when the wallet is unlocked, so nobody passing an open popup can read it.
- **Fees come from every server,** and the lowest is used, so one server can't push them up. A higher fee for a stuck payment uses the priority rate.

## Licence

Garner is free to use and change under the [MIT licence](LICENSE). The fonts are Chivo Mono and Newsreader, under the [SIL Open Font License](licences). QR codes are drawn with Kazuhiko Arase's [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator), under the [MIT licence](licences/MIT-qrcode-generator.txt).
