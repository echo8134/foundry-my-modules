import assert from "node:assert/strict";
import { after, test } from "node:test";
import { usesFriendlyHoverName } from "../scripts/friendly-hover-names.mjs";

const dispositions = { FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1, SECRET: -2 };
const modes = { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 };
globalThis.CONST = { TOKEN_DISPOSITIONS: dispositions, TOKEN_DISPLAY_MODES: modes };
after(() => delete globalThis.CONST);

function token({
  disposition = dispositions.FRIENDLY,
  prototype = modes.NONE,
  displayName = prototype,
  manual,
  owned = false
} = {}) {
  const baseActor = { prototypeToken: { displayName: prototype }, hasPlayerOwner: owned };
  return { disposition, displayName, _source: { displayName }, actor: baseActor, baseActor, getFlag: () => manual };
}

test("automatic hover requires a friendly token with an actor and no player owner", () => {
  for (const disposition of Object.values(dispositions)) {
    assert.equal(usesFriendlyHoverName(token({ disposition }), true), disposition === dispositions.FRIENDLY);
  }
  assert.equal(usesFriendlyHoverName(token({ owned: true }), true), false);
  assert.equal(usesFriendlyHoverName({ ...token(), actor: null, baseActor: null }, true), false);
  assert.equal(usesFriendlyHoverName(token(), false), false);
});

test("inherited modes accept automatic hover and individual display choices take priority", () => {
  for (const displayName of Object.values(modes)) {
    assert.equal(usesFriendlyHoverName(token({ prototype: displayName }), true), true);
    assert.equal(usesFriendlyHoverName(token({ prototype: displayName, manual: true }), true), false);
  }
  assert.equal(usesFriendlyHoverName(token({ displayName: modes.ALWAYS }), true), false);
  assert.equal(usesFriendlyHoverName(token({ prototype: modes.OWNER_HOVER, displayName: modes.NONE }), true), false);
  assert.equal(usesFriendlyHoverName(token({ displayName: modes.ALWAYS, manual: false }), true), true);
});
