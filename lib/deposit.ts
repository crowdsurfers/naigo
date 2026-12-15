// Deposit amount rules, kept pure so they are unit-tested.

/** Floor to whole cents of the token, so a pre-fill never rounds above what the wallet holds. */
export const floorCents = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

/**
 * The amount to pre-fill: the suggested (weekly or "Lock it in") amount, capped at the wallet's balance.
 * `balance` null = not known yet (no wallet connected, or still loading): no cap.
 */
export function prefillAmount(suggested: number, balance: number | null): { amount: number; capped: boolean } {
  const want = suggested > 0 ? suggested : 0;
  if (balance === null || want <= balance) return { amount: want, capped: false };
  return { amount: floorCents(Math.max(0, balance)), capped: true };
}

/** Why this amount can't be sent from this wallet, or null if it can. Checked before the wallet opens. */
export function depositProblem(amount: number, balance: number | null, sym: string): string | null {
  if (!(amount > 0)) return null; // the button is disabled; nothing to explain
  if (balance === null) return null; // unknown: let the chain decide
  if (balance <= 0) return `Your wallet has no ${sym}. Get some into it first.`;
  if (amount > balance + 1e-9) return `That's more than your wallet holds (${floorCents(balance).toFixed(2)} ${sym}). Lower the amount or press Max.`;
  return null;
}
