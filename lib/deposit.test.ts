import { test } from "node:test";
import assert from "node:assert/strict";
import { depositProblem, floorCents, prefillAmount } from "./deposit.ts";

test("pre-fill: weekly amount, capped at the wallet balance (floored to cents)", () => {
  assert.deepEqual(prefillAmount(25, 100), { amount: 25, capped: false });
  assert.deepEqual(prefillAmount(25, null), { amount: 25, capped: false }); // balance unknown: no cap
  assert.deepEqual(prefillAmount(25, 12.349), { amount: 12.34, capped: true }); // never rounds up past the balance
  assert.deepEqual(prefillAmount(25, 0), { amount: 0, capped: true });
  assert.deepEqual(prefillAmount(25, 25), { amount: 25, capped: false });
});

test("deposit check: more than the balance is caught before the wallet opens", () => {
  assert.equal(depositProblem(10, 50, "test USDC"), null);
  assert.equal(depositProblem(50, 50, "test USDC"), null); // Max
  assert.match(depositProblem(50.01, 50, "test USDC")!, /more than your wallet holds \(50\.00 test USDC\)/);
  assert.match(depositProblem(5, 0, "EURC")!, /no EURC/);
  assert.equal(depositProblem(5, null, "EURC"), null); // unknown: the chain decides
  assert.equal(depositProblem(0, 0, "EURC"), null); // nothing entered
  assert.equal(floorCents(1.005), 1);
  assert.equal(floorCents(0.29), 0.29); // float noise doesn't drop a cent
});
