# Privacy policy

Garner for browsers is a wallet for Scruple. It's built so that the servers it talks to can't tell which addresses are yours, and its developer collects nothing at all.

## What stays in your browser

Garner keeps everything about your wallet in your browser's extension storage, on your device:

- **Your recovery phrase,** encrypted with your password. Garner never sends it anywhere. If you lose both the words and the password, nobody can get them back, the developer included.
- **Your wallet:** its addresses, balance and payments, but not the phrase itself.
- **Your settings:** the network, your servers, how often Garner looks for payments, and whether amounts are hidden.

Removing the wallet in Settings deletes all of it. So does removing the extension.

## What Garner sends, and to whom

Garner talks only to the servers listed under Settings, then Servers, which you can change. The ones it starts with are public servers run by people who volunteer them. Garner sends them:

- **Requests for block headers, filters and fees,** which every wallet makes alike. When a filter shows a block might hold a payment of yours, Garner downloads that block together with others chosen at random as decoys, and works out in your browser which payments are yours. The servers never learn your addresses or your balance.
- **Payments you sign and send,** so they reach the Scruple network. A payment is public once it's on the network, as on any blockchain.

While Garner is open, it also keeps a connection to one of those servers to hear about new blocks and payments as they happen.

When you add a server, Garner fetches the public list of servers from electuary.xyz. It sends nothing to it.

Like any website, each server, and electuary.xyz when Garner fetches the list, sees your internet (IP) address and when you connect. What they keep is up to whoever runs them.

## What the developer receives

Nothing. Garner has no analytics, no crash reports, no accounts and no advertising. Its developer doesn't receive your data, and doesn't sell or share it with anyone.

## Notifications

Payment notifications are made by Garner in your browser. They go through no other service.

## Changes and questions

Any change to this policy will be in Garner's [repository](https://github.com/Letdown2491/garner-extension), with the date below. Questions are welcome as [issues](https://github.com/Letdown2491/garner-extension/issues).

Last changed 23 December 2026.
