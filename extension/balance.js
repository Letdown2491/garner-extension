// What the balance shows. The same rules as Garner for Android's CashScreens.kt.

/**
 * `balance` with the change from the wallet's own pending payments told apart from payments
 * coming in from other people. Change is the wallet's money whatever happens: if a payment never
 * confirms, the coins it spent stay. So it counts in what the wallet holds, and paying doesn't
 * make the balance drop by the whole coin until the next block. Other people's payments count once
 * they're in a block. Electuary adds the two together, so change is worked out from the whole
 * `history` until Electuary reports it separately (Letdown2491/electuary#7).
 */
export function withChange(balance, history) {
  const fromOthers = history.filter((e) => e.height === null && e.net > 0).reduce((sum, e) => sum + e.net, 0);
  const change = Math.max(0, balance.incoming - fromOthers);
  return { ...balance, held: balance.spendable + change, change, incoming: balance.incoming - change };
}
