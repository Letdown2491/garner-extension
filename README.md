# Garner for browsers

Garner is a small wallet for [Scruple](https://scruple.money) that never tells servers which addresses are yours. This is Garner as a browser extension, for Chrome and Firefox. It's built on [Electuary](https://github.com/Letdown2491/electuary)'s JavaScript library, and [Garner for Android](https://github.com/Letdown2491/garner-wallet) is its sibling. It makes or restores a wallet, syncs in the background, shows the balance and payments, and sends and receives. Nobody has independently audited it, so don't keep real savings in it.

It's new, and doesn't yet do everything Garner for Android does: choosing a fee, raising a fee, sending again, QR codes, live updates, notifications and managing servers are still to come.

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

Choose Devnet under "Network and servers" when making a wallet, then mine some coins to its address with `../electuary/tools/phone-devnet.sh mine ADDRESS 5`.

## How it's built

- **The background script owns the wallet** ([`background.js`](extension/background.js)). The popup ([`popup.js`](extension/popup.js)) only shows what it's told and asks for things to be done, so there's only ever one wallet.
- **The phrase is stored encrypted** with the password. Browsers have nothing like a phone's secure hardware, so the password is what protects it.
- **The wallet opens locked.** Chrome stops the background script when it's idle, and the wallet comes back locked, still able to sync and show everything. Paying asks for the password, and closing the popup locks the wallet again.
- **It syncs** when the popup opens and every 30 minutes, saving as it goes, since the browser can stop it at any time.
- **If the connection drops while sending,** it says the payment may have gone out, and doesn't offer to send it again.

## Licence

Garner is free to use and change under the [MIT licence](LICENSE). The fonts are Chivo Mono and Newsreader, under the [SIL Open Font License](licences).
