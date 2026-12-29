import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { MODULE_ID } from "../scripts/constants.mjs";
import { stageDescriptions, syncDrunkennessEffects } from "../scripts/drunkenness/effects.mjs";

const statusId = `${MODULE_ID}-drunk`;
const bottle = `modules/${MODULE_ID}/assets/drunk.svg`;

beforeEach(() => {
  globalThis.CONFIG = { statusEffects: { unconscious: { riders: [] } } };
  globalThis.CONST = { ...globalThis.CONST, ACTIVE_EFFECT_SHOW_ICON: { ALWAYS: 2 } };
  globalThis.game = {
    time: { worldTime: 100 },
    i18n: { format: (_key, { level }) => `Drunk ${level}`, localize: (key) => key }
  };
});

test("the stage summary shows cumulative effects and drops Charisma advantage at level three", () => {
  const stages = (...levels) => levels.map((level) => `MY_MODULES.Drunkenness.Stage${level}`);
  assert.deepEqual(stageDescriptions(0), []);
  assert.deepEqual(stageDescriptions(2), stages(1, 2));
  assert.deepEqual(stageDescriptions(3), stages(2, 3));
  assert.deepEqual(stageDescriptions(6), stages(2, 3, 4, 5, 6));
});

test("sobering up removes only alcohol's own effects, including overlapping sources of poison", async () => {
  globalThis.getDocumentClass = () => ({
    fromStatusEffect: async (status) => ({
      toObject: () => ({ _id: status, type: "condition", statuses: [status] })
    })
  });
  const external = { getFlag: () => undefined, statuses: new Set(["poisoned"]) };
  const actor = {
    effects: [external],
    createEmbeddedDocuments(_type, [data]) {
      assert.equal(data._id, undefined);
      this.effects.push({
        ...data,
        statuses: new Set(data.statuses),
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
  const drunk = effects.find((effect) => effect.statuses.has(statusId));
  assert.equal(drunk.getFlag(MODULE_ID, "drunkennessLevel"), 6);
  assert.equal(drunk.img, bottle);
  assert.equal(drunk.showIcon, CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS);
  assert.equal(effects.filter((effect) => effect.statuses.has("poisoned")).length, 3);
  assert.equal(effects.filter((effect) => effect.statuses.has("unconscious")).length, 1);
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

test("an existing level effect gains the bottle without changing its level or creating a second effect", async () => {
  const existing = {
    statuses: new Set(),
    duration: {},
    flags: { [MODULE_ID]: { drunkennessLevel: 2 } },
    getFlag(scope, key) {
      return this.flags[scope]?.[key];
    },
    update(data) {
      Object.assign(this, data, { statuses: new Set(data.statuses) });
    }
  };
  const actor = { effects: [existing] };
  await syncDrunkennessEffects(actor, { level: 2 }, true);
  assert.deepEqual(existing.statuses, new Set([statusId]));
  assert.equal(existing.img, bottle);
  assert.equal(existing.showIcon, CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS);
  assert.equal(existing.getFlag(MODULE_ID, "drunkennessLevel"), 2);
});

test("level six creates the prone rider with unconsciousness unless it already exists", async () => {
  CONFIG.statusEffects.unconscious.riders = ["prone"];
  globalThis.getDocumentClass = () => ({
    fromStatusEffect: async (id) => ({ id, toObject: () => ({ _id: id, statuses: [id] }) })
  });
  for (const alreadyProne of [false, true]) {
    const batches = [];
    const actor = {
      effects: { find: () => undefined, has: (id) => alreadyProne && id === "prone" },
      createEmbeddedDocuments(_type, data, options) {
        batches.push({ data, options });
      }
    };
    await syncDrunkennessEffects(actor, { level: 6 }, true);
    const { data, options } = batches.find((batch) => batch.data[0].statuses.includes("unconscious"));
    assert.deepEqual(
      data.map((effect) => effect._id),
      alreadyProne ? [undefined] : [undefined, "prone"]
    );
    if (!alreadyProne) assert.equal(options.keepId, true);
  }
});
