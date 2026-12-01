import assert from "node:assert/strict";
import { test } from "node:test";
import {
  drinkSaveDCs,
  due,
  failedDrinkSave,
  HOUR,
  nextDrinkState,
  recover,
  restedState,
  soberState
} from "../scripts/drunkenness/rules.mjs";

test("each unit above the Constitution allowance calls for a progressively harder save", () => {
  assert.deepEqual([...drinkSaveDCs(0, 2, 2)], []);
  assert.deepEqual([...drinkSaveDCs(2, 1, 2)], [13]);
  assert.deepEqual([...drinkSaveDCs(1, 2, 2)], [13]);
  assert.deepEqual([...drinkSaveDCs(2, 2, 2)], [13, 14]);
  assert.deepEqual([...drinkSaveDCs(0, 1, 0)], [11]);
});

test("a failed cocktail adds one level to a sober drinker and two to a drunk one", () => {
  assert.equal(failedDrinkSave(0, 2), 1);
  assert.equal(failedDrinkSave(1, 2), 3);
  assert.equal(failedDrinkSave(5, 2), 6);
});

test("each new drink restarts the two-hour clock and time jumps preserve the remaining fraction", () => {
  const first = nextDrinkState(soberState(), 1, 1, 0);
  const cocktail = nextDrinkState(first, 3, 3, HOUR);
  assert.equal(due(cocktail, 3 * HOUR - 1), false);
  const { next } = recover(cocktail, 5.5 * HOUR);
  assert.equal(next.level, 1);
  assert.equal(next.nextRecovery, 7 * HOUR);
  assert.equal(next.units, 3);
  assert.deepEqual(recover(next, HOUR).next, next);
  const sober = recover(next, 7 * HOUR).next;
  assert.equal(sober.level, 0);
  assert.equal(sober.units, 3);
  assert.equal(due(sober, 90 * HOUR), false);
});

test("level six replaces gradual recovery with sleep, and only the wake transition awards exhaustion", () => {
  const asleep = nextDrinkState(soberState(), 9, 6, HOUR, 11);
  assert.equal(asleep.nextRecovery, null);
  assert.equal(asleep.wakeAt, 12 * HOUR);
  assert.deepEqual(recover(asleep, 11 * HOUR), { next: asleep, woke: false });
  const wake = recover(asleep, 12 * HOUR);
  assert.equal(wake.woke, true);
  assert.equal(wake.next.level, 0);
  assert.equal(wake.next.units, 9);
  assert.equal(recover(wake.next, 13 * HOUR).woke, false);
});

test("a long rest resets units and levels, and only lost levels trigger the optional hangover", () => {
  const drunk = { ...nextDrinkState(soberState(), 7, 3, 0), drinkId: "lastDrink" };
  assert.equal(recover(drunk, 2 * HOUR).next.drinkId, "lastDrink");
  assert.deepEqual(restedState(drunk, false, 8 * HOUR), soberState());
  const rested = restedState(drunk, true, 8 * HOUR);
  assert.deepEqual(rested.pendingHangover, { dc: 12, at: 8 * HOUR });
  assert.deepEqual(restedState({ ...soberState(), units: 2 }, true, HOUR), soberState());
  assert.equal(due(rested, 0), false);
  assert.equal(due(rested, 8 * HOUR), true);
  const hungover = { ...soberState(), hangoverUntil: 5 * HOUR };
  assert.equal(recover(hungover, 5 * HOUR - 1).next.hangoverUntil, 5 * HOUR);
  assert.equal(recover(hungover, 5 * HOUR).next.hangoverUntil, null);
});
