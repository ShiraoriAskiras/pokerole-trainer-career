import {
  MODULE_ID, POCKET, TEMPLATE, L, DEFAULT_REGIONS, ACTIONS,
  prepareTab, bindDrop, getBadges, badgeData, getRegions, regionName, isBadge, editBadgeDialog,
  makeChoicesDynamic
} from "./badges.mjs";
import { RegionConfig } from "./region-config.mjs";
import { addSheetTab } from "../../../scripts/merged/sheet-tab.mjs";
import { HOST_ID, partHandle, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("badges");
const __part = partHandle("badges");

const isPokerole = () => game.system.id === "pokerole";
const rerender = () => {
  for (const app of foundry.applications.instances.values()) {
    if (app.rendered && app.document?.documentName === "Actor") app.render();
  }
};

Hooks.once("init", () => {
  if (!isPokerole()) return;

  if (CONFIG.POKEROLE?.itemCategory) CONFIG.POKEROLE.itemCategory[POCKET] ??= "Badges";
  makeChoicesDynamic("Item", ["item"], "pocket", () => [...new Set([...Object.keys(CONFIG.POKEROLE?.itemCategory ?? {}), POCKET])]);

  __settings.registerMenu("regionsMenu", {
    name: "PBADGE.Settings.Regions.Name",
    label: "PBADGE.Settings.Regions.Label",
    hint: "PBADGE.Settings.Regions.Hint",
    icon: "fa-solid fa-map",
    type: RegionConfig,
    restricted: true
  });

  __settings.register("regions", {
    scope: "world", config: false, type: Array,
    default: foundry.utils.deepClone(DEFAULT_REGIONS),
    onChange: rerender
  });

  __settings.register("enabled", {
    name: "PBADGE.Settings.Enabled.Name",
    hint: "PBADGE.Settings.Enabled.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: rerender
  });

  __settings.register("pokemonToo", {
    name: "PBADGE.Settings.PokemonToo.Name",
    hint: "PBADGE.Settings.PokemonToo.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: rerender
  });

  __settings.register("playersCanEdit", {
    name: "PBADGE.Settings.PlayersCanEdit.Name",
    hint: "PBADGE.Settings.PlayersCanEdit.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: rerender
  });

  __settings.register("announce", {
    name: "PBADGE.Settings.Announce.Name",
    hint: "PBADGE.Settings.Announce.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });

  __part.api = {
    getBadges,
    count: (actor, region = null) => getBadges(actor, region).length,
    badgeData,
    isBadge,
    regions: getRegions,
    regionName,
    edit: editBadgeDialog,
    openConfig: () => new RegionConfig().render(true)
  };
});

Hooks.once("setup", () => {
  if (!isPokerole()) return;

  CONFIG.POKEROLE.itemCategory[POCKET] = L("Pocket");

  addSheetTab({
    id: "pbadges",
    icon: "fa-solid fa-medal",
    label: "PBADGE.Tab",
    template: TEMPLATE,
    visible: sheet => __settings.get("enabled")
      && (sheet.actor?.type === "trainer" || (sheet.actor?.type === "pokemon" && __settings.get("pokemonToo"))),
    prepare: async sheet => prepareTab(sheet),
    actions: ACTIONS,
    onPatch: cls => {
      if (!(cls.HIDDEN_POCKET ?? []).includes(POCKET)) cls.HIDDEN_POCKET = [...(cls.HIDDEN_POCKET ?? []), POCKET];
    }
  });
});

Hooks.on("renderActorSheetV2", (app, element) => {
  if (!isPokerole() || !__settings.get("enabled")) return;
  const tab = element.querySelector(".pbadge-tab");
  if (tab) bindDrop(app, tab);
});
