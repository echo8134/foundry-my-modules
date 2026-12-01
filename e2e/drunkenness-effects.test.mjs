import assert from "node:assert/strict";
import { test } from "node:test";
import { MODULE_ID } from "../scripts/constants.mjs";
import { syncDrunkennessEffects } from "../scripts/drunkenness/effects.mjs";

test("sobering up removes only alcohol's own effects, including overlapping sources of poison", async () => {
  globalThis.game = {
    time: { worldTime: 100 },
    i18n: { format: (_key, { level }) => `Drunk ${level}`, localize: (key) => key }
  };
  globalThis.getDocumentClass = () => ({
    fromStatusEffect: async (status) => ({
      toObject: () => ({ _id: status, type: "condition", statuses: [status] })
    })
  });
  const external = { getFlag: () => undefined, statuses: ["poisoned"] };
  const actor = {
    effects: [external],
    createEmbeddedDocuments(_type, [data]) {
      assert.equal(data._id, undefined);
      this.effects.push({
        ...data,
        duration: data.duration ?? {},
        getFlag: (scope, key) => data.flags[scope]?.[key],
        delete() {
          actor.effects.splice(actor.effects.indexOf(this), 1);
        }
      });
    }
  };
  await syncDrunkennessEffects(actor, { level: 6, hangoverUntil: 3700 }, true);
  const effects = [...actor.effects];
  assert.equal(effects.filter((effect) => effect.statuses?.includes("poisoned")).length, 3);
  assert.equal(effects.filter((effect) => effect.statuses?.includes("unconscious")).length, 1);
  await syncDrunkennessEffects(actor, { level: 6, hangoverUntil: 3700 }, true);
  assert.deepEqual(actor.effects, effects);
  await syncDrunkennessEffects(actor, { level: 0, hangoverUntil: 3700 }, true);
  assert.equal(actor.effects.length, 2);
  const hangover = actor.effects.find((effect) => effect.getFlag(MODULE_ID, "hangoverUntil"));
  assert.equal(hangover.start.time + hangover.duration.value, 3700);
  assert.equal(hangover.duration.expiry, `${MODULE_ID}.hangover`);
  game.time.worldTime = 3700;
  await syncDrunkennessEffects(actor, { level: 0, hangoverUntil: 3700 }, true);
  assert.deepEqual(actor.effects, [external]);
});
