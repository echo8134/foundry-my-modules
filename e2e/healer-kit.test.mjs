import assert from "node:assert/strict";
import { test } from "node:test";
import { isStabilize, targetFailure } from "../scripts/healer-kit.mjs";

function kitActivity(id) {
  return {
    id,
    name: "Stabilisieren",
    type: "utility",
    item: { id: "my-kit", name: "Verbandstasche", system: { identifier: "healers-kit" } },
    consumption: { targets: [{ type: "itemUses", target: "", value: "1" }] }
  };
}

test("recognizes the Free Rules and migrated Stabilize activities after translation or renaming", () => {
  for (const id of ["bsWqOT06BB3Vb2hg", "dnd5eactivity000"]) assert.ok(isStabilize(kitActivity(id)));
  const other = kitActivity("refill");
  assert.equal(isStabilize(other), false);
  other.id = "dnd5eactivity000";
  other.item.system.identifier = "herbalism-kit";
  assert.equal(isStabilize(other), false);
  other.item.system.identifier = "healers-kit";
  other.consumption.targets[0].target = "other-item";
  assert.equal(isStabilize(other), false);
});

function target({
  type = "character",
  hp = 0,
  success = 2,
  failure = 2,
  statuses = [],
  stable = false,
  defeated = false
}) {
  return {
    actor: {
      type,
      statuses: new Set(statuses),
      system: { attributes: { death: { success, failure }, hp: { value: hp } } },
      getFlag: () => stable
    },
    combatant: { isDefeated: defeated }
  };
}

test("only a living, unstabilized creature at zero HP can receive the kit", (t) => {
  const prior = globalThis.CONFIG;
  globalThis.CONFIG = { specialStatusEffects: { DEFEATED: "dead" } };
  t.after(() => {
    if (prior === undefined) delete globalThis.CONFIG;
    else globalThis.CONFIG = prior;
  });
  for (const [state, expected] of [
    [{}, undefined],
    [{ type: "npc" }, undefined],
    [{ type: "vehicle" }, "Dying"],
    [{ hp: 1 }, "Dying"],
    [{ failure: 3 }, "Dying"],
    [{ defeated: true }, "Dying"],
    [{ statuses: ["dead"] }, "Dying"],
    [{ statuses: ["stable"] }, "Stable"],
    [{ success: 3 }, "Stable"],
    [{ stable: true }, "Stable"]
  ]) {
    assert.equal(targetFailure(target(state)), expected, JSON.stringify(state));
  }
});
