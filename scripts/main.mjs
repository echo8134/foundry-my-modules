import { setupActionHud } from "./action-hud/hud.mjs";
import { setupAttackBreakdown } from "./attack-breakdown.mjs";
import { setupBribeBox } from "./bribe-box/window.mjs";
import { setupCalendarTiles } from "./calendar-tile.mjs";
import { MODULE_ID } from "./constants.mjs";
import { setupCursors } from "./cursors.mjs";
import { setupDeathSaveDisplays } from "./death-save-displays.mjs";
import { localizeRulesJournal, setupDeathSaves } from "./death-saves.mjs";
import { setupDiceTray } from "./dice-tray.mjs";
import { setupDrunkennessEffects } from "./drunkenness/effects.mjs";
import { setupDrunkennessViews } from "./drunkenness/views.mjs";
import { setupDrunkennessWorkflow } from "./drunkenness/workflow.mjs";
import { registerOptionMenus } from "./feature-menu.mjs";
import { featureEnabled, setupFeatures } from "./features.mjs";
import { setupFeedbackBox } from "./feedback-box/window.mjs";
import { setupFriendlyHoverNames } from "./friendly-hover-names.mjs";
import { harvesting, herbalism, setupHarvesting } from "./harvesting/workflow.mjs";
import { setupHealerKit } from "./healer-kit.mjs";
import { setupHotbar } from "./hotbar.mjs";
import { setupLevels } from "./levels.mjs";
import { rollName, setupNames } from "./names.mjs";
import { setupPartyGlance } from "./party-glance/glance.mjs";
import { localizeQuestJournal, setupQuestData } from "./quests/data.mjs";
import { quests, setupQuestLog } from "./quests/log.mjs";
import { setupQuestTracker } from "./quests/tracker.mjs";
import { setupSafetyTools } from "./safety/window.mjs";
import { setupSoundboard } from "./soundboard.mjs";
import { setupTableTools } from "./table-tools.mjs";
import { setupTiles } from "./tiles.mjs";
import { getVariants, setVariant } from "./variants.mjs";
import { setupWoundStages } from "./wounds/settings.mjs";

setupFeatures();
setupActionHud();
setupBribeBox();
setupCursors();
setupDeathSaveDisplays();
setupDeathSaves();
setupDrunkennessEffects();
setupDrunkennessViews();
setupDrunkennessWorkflow();
setupFeedbackBox();
setupFriendlyHoverNames();
setupHarvesting();
setupHealerKit();
setupHotbar();
setupLevels();
setupNames();
setupPartyGlance();
setupQuestData();
setupQuestLog();
setupQuestTracker();
setupSafetyTools();
setupSoundboard();
setupTableTools();
setupWoundStages();

Hooks.once("init", () => {
  registerOptionMenus();
  if (game.system.id === "dnd5e" && featureEnabled("attackBreakdownEnabled")) setupAttackBreakdown();
  if (featureEnabled("diceTrayEnabled")) setupDiceTray();
  if (featureEnabled("tilesEnabled")) {
    setupTiles();
    setupCalendarTiles();
  }

  const api = {};
  if (featureEnabled("levelsEnabled")) Object.assign(api, { getVariants, setVariant });
  if (featureEnabled("namesEnabled")) api.rollName = rollName;
  if (featureEnabled("questLogEnabled")) api.quests = quests;
  if (game.system.id === "dnd5e" && featureEnabled("harvestingEnabled")) Object.assign(api, { harvesting, herbalism });
  game.modules.get(MODULE_ID).api = api;

  // Native directories, sheets and links all read the prepared journal on the viewing client.
  const journal = CONFIG.JournalEntry.documentClass.prototype;
  const prepare = journal.prepareDerivedData;
  journal.prepareDerivedData = function (...args) {
    const result = prepare.apply(this, args);
    if (api.quests) localizeQuestJournal(this);
    if (game.system.id === "dnd5e" && featureEnabled("deathSavesEnabled")) localizeRulesJournal(this);
    return result;
  };
});
