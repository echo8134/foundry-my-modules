import { MODULE_ID } from "../constants.mjs";

export const ENABLED = "woundStagesEnabled";
export const SETTING = "woundStages";
const TIERS = [
  [75, "unhurt"],
  [50, "lightlyWounded"],
  [25, "wounded"],
  [10, "severelyWounded"],
  [0, "nearDeath"]
];
export const DEFAULT_STAGES = TIERS.map(([min]) => ({ min, label: "" }));
export const defaultLabelKey = (index) => `MY_MODULES.Wounds.${TIERS[index][1]}`;

export function validStages(rows) {
  return (
    Array.isArray(rows) &&
    rows.length === TIERS.length &&
    rows.at(-1)?.min === 0 &&
    rows.every(
      (row, i) =>
        Number.isFinite(row?.min) &&
        row.min <= 100 &&
        (i === 0 || row.min < rows[i - 1].min) &&
        typeof row.label === "string"
    )
  );
}

export function woundStages() {
  const rows = game.settings.get(MODULE_ID, SETTING);
  return validStages(rows) ? rows : DEFAULT_STAGES;
}

export function stageIndex(hp, rows) {
  const max = hp?.effectiveMax ?? hp?.max;
  if (!Number.isFinite(hp?.value) || !Number.isFinite(max)) return -1;
  if (max <= 0 || hp.value <= 0) return rows.length - 1;
  return rows.findIndex(({ min }) => hp.value * 100 >= min * max);
}

export const isHpResource = (path) => path === "attributes.hp" || path?.startsWith("attributes.hp.");
export const stagesEnabled = () => game.settings.get(MODULE_ID, ENABLED);

export function hideExactHp(actor) {
  if (actor?.type !== "character" || game.user.isGM || !stagesEnabled() || actor.isOwner) {
    return false;
  }
  if (actor.hasPlayerOwner) return true;
  for (let folder = actor.folder; folder; folder = folder.folder) {
    if (folder.name === "Players") return true;
  }
  return false;
}

export function woundLabel(actor) {
  const rows = woundStages();
  const i = stageIndex(actor?.system?.attributes?.hp, rows);
  return i < 0 ? null : rows[i].label || game.i18n.localize(defaultLabelKey(i));
}
