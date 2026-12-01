import assert from "node:assert/strict";
import { test } from "node:test";
import { configureHiddenRolls, rollResult } from "../scripts/hidden-death-saves.mjs";

test("the summary reports the d20 separately from the modified save against its target", () => {
  const save = (die, total, target) =>
    rollResult({
      d20: { values: [die] },
      total,
      options: { target },
      isCritical: die === 20,
      isFumble: die === 1
    });
  assert.deepEqual(save(8, 11), { die: 8, total: 11, result: "success" });
  assert.deepEqual(save(11, 12, 13), { die: 11, total: 12, result: "failure" });
  assert.equal(save(1, 2).result, "fumble");
  assert.equal(save(20, 21).result, "critical");
  assert.equal(save(1, 10).result, "success");
  assert.deepEqual(rollResult({ d20: { values: [3], total: 10 }, total: 10, options: {} }), {
    die: 3,
    total: 10,
    result: "success"
  });
});

test("hidden rolls use non-interactive evaluation without changing other rolls", async () => {
  class Roll {
    async evaluate(options) {
      this.options = options;
      return this;
    }
  }
  const hidden = [new Roll(), new Roll()];
  configureHiddenRolls(hidden);
  const ordinary = new Roll();
  for (const roll of [...hidden, ordinary]) {
    assert.equal(await roll.evaluate({ allowInteractive: true, maximize: true }), roll);
    assert.deepEqual(roll.options, { allowInteractive: roll === ordinary, maximize: true });
  }
});
