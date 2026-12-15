import { MODULE_ID, RULES_KEY, DEFAULT_RULES } from "./constants.mjs";
import { PrizeConfigApp } from "./config-app.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("prizemoney");

export function registerSettings() {
  __settings.registerMenu("rulesMenu", {
    name: "PRPM.Settings.Menu.Name",
    label: "PRPM.Settings.Menu.Label",
    hint: "PRPM.Settings.Menu.Hint",
    icon: "fa-solid fa-sliders",
    type: PrizeConfigApp,
    restricted: true
  });

  __settings.register(RULES_KEY, {
    scope: "world", config: false, type: Object,
    default: foundry.utils.deepClone(DEFAULT_RULES)
  });

  __settings.register("distribution", {
    name: "PRPM.Settings.Distribution.Name", hint: "PRPM.Settings.Distribution.Hint",
    scope: "world", config: true, type: String, default: "split",
    choices: { split: "PRPM.App.DistSplit", each: "PRPM.App.DistEach" }
  });

  __settings.register("playerRollDefault", {
    name: "PRPM.Settings.PlayerRollDefault.Name", hint: "PRPM.Settings.PlayerRollDefault.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });

  __settings.register("chatVisibility", {
    name: "PRPM.Settings.ChatVisibility.Name", hint: "PRPM.Settings.ChatVisibility.Hint",
    scope: "world", config: true, type: String, default: "public",
    choices: { public: "PRPM.Settings.ChatVisibility.Public", whisper: "PRPM.Settings.ChatVisibility.Whisper" }
  });

  __settings.register("showBreakdown", {
    name: "PRPM.Settings.ShowBreakdown.Name", hint: "PRPM.Settings.ShowBreakdown.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });

  __settings.register("gmCanClaim", {
    name: "PRPM.Settings.GMCanClaim.Name", hint: "PRPM.Settings.GMCanClaim.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
}
