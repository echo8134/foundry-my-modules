import assert from "node:assert/strict";
import { test } from "node:test";
import german from "../lang/de.json" with { type: "json" };
import english from "../lang/en.json" with { type: "json" };
import { DEFAULT_STAGES, ENABLED, hideExactHp, stageIndex, validStages, woundLabel } from "../scripts/wounds/rules.mjs";

test("the lower edge belongs to each wound stage, even when a percentage falls just below the next one", () => {
  for (const [hp, stage] of [
    [0, 4],
    [99, 4],
    [100, 3],
    [249, 3],
    [250, 2],
    [499, 2],
    [500, 1],
    [749, 1],
    [750, 0],
    [1000, 0]
  ]) {
    assert.equal(stageIndex({ value: hp, max: 1000, temp: 1000 }, DEFAULT_STAGES), stage);
  }
  assert.equal(stageIndex({ value: 6, max: 10, effectiveMax: 20 }, DEFAULT_STAGES), 2);
  assert.equal(stageIndex({ value: 6, max: 10, effectiveMax: 0 }, DEFAULT_STAGES), 4);
  assert.equal(stageIndex(undefined, DEFAULT_STAGES), -1);
});

test("custom stages cover the entire HP range in descending order", () => {
  const rows = [100, 70, 30, 2.5, 0].map((min) => ({ min, label: "" }));
  assert.ok(validStages(rows));
  assert.equal(stageIndex({ value: 1, max: 40 }, rows), 3);
  for (const invalid of [null, [], rows.slice(1), rows.toReversed()]) assert.equal(validStages(invalid), false);
  for (const [index, row] of [
    [0, { min: 101, label: "" }],
    [1, { min: 100, label: "" }],
    [3, { min: NaN, label: "" }],
    [4, { min: 1, label: "" }],
    [2, { min: 30, label: null }],
    [1, null]
  ]) {
    assert.equal(validStages(rows.with(index, row)), false);
  }
});

test("only other viewers of party characters see stages", (t) => {
  const user = { isGM: false };
  let enabled = true;
  t.after(() => {
    delete globalThis.game;
  });
  globalThis.game = { user, settings: { get: (_module, key) => key === ENABLED && enabled } };
  const party = { type: "character", hasPlayerOwner: true };
  const inFolder = { type: "character", folder: { name: "Scouts", folder: { name: "Players" } } };
  assert.equal(hideExactHp(party), true);
  assert.equal(hideExactHp(inFolder), true);
  assert.equal(hideExactHp({ ...inFolder, type: "npc", hasPlayerOwner: true }), false);
  assert.equal(hideExactHp({ ...party, hasPlayerOwner: false }), false);
  assert.equal(hideExactHp({ ...party, isOwner: true }), false);
  user.isGM = true;
  assert.equal(hideExactHp(party), false);
  user.isGM = false;
  enabled = false;
  assert.equal(hideExactHp(inFolder), false);
});

test("stages use the viewing player's language or the GM's custom label", (t) => {
  let rows = DEFAULT_STAGES;
  let strings = english;
  t.after(() => {
    delete globalThis.game;
  });
  globalThis.game = { settings: { get: () => rows }, i18n: { localize: (key) => strings[key] } };
  const hp = { value: 60, max: 100, temp: 45 };
  const actor = { system: { attributes: { hp } } };
  assert.equal(woundLabel(actor), "Lightly wounded");
  strings = german;
  for (const [value, label] of [
    [100, "Unverletzt"],
    [60, "Leicht verwundet"],
    [30, "Verwundet"],
    [15, "Schwer verwundet"],
    [5, "Dem Tode nah"],
    [0, "Dem Tode nah"]
  ]) {
    hp.value = value;
    assert.equal(woundLabel(actor), label);
  }
  rows = rows.with(4, { min: 0, label: "Critical" });
  assert.equal(woundLabel(actor), "Critical");
  rows = [];
  assert.equal(woundLabel(actor), "Dem Tode nah");
});
