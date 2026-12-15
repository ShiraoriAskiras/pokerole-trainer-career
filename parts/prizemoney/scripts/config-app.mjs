import {
  MODULE_ID, APP_ID, RANKS, RULES_KEY, DEFAULT_RULES, getRules, rankLabel, normalizeModifier
} from "./constants.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("prizemoney");

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class PrizeConfigApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "pokerole-prizemoney-config",
    classes: ["pokerole-prizemoney", "prpm-config-app"],
    tag: "form",
    window: { title: "PRPM.Config.Title", icon: "fa-solid fa-sliders", resizable: true },
    position: { width: 700, height: "auto" },
    form: { handler: PrizeConfigApp.#onSubmit, closeOnSubmit: true },
    actions: {
      addModifier: PrizeConfigApp.#onAddModifier,
      removeModifier: PrizeConfigApp.#onRemoveModifier,
      resetDefaults: PrizeConfigApp.#onReset
    }
  };

  static PARTS = {
    form: { template: `modules/${HOST_ID}/parts/prizemoney/templates/config-app.hbs`, scrollable: [".prpm-scroll"] },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  constructor(options = {}) {
    super(options);
    this.rules = getRules();
  }

  async _prepareContext(options) {
    return {
      baseDice: this.rules.baseDice,
      threshold: this.rules.threshold,
      successValue: this.rules.successValue,
      ranks: RANKS.map(key => ({ key, label: rankLabel(key), base: this.rules.rankBase[key] ?? 0 })),
      modifiers: this.rules.modifiers,
      buttons: [{ type: "submit", icon: "fa-solid fa-floppy-disk", label: "PRPM.Config.Save" }]
    };
  }

  static parse(data, { dropEmpty = false } = {}) {
    const rankBase = {};
    for (const r of RANKS) rankBase[r] = Math.max(0, parseInt(data.rankBase?.[r]) || 0);
    let modifiers = Object.values(data.modifiers ?? {}).map(normalizeModifier);
    if (dropEmpty) modifiers = modifiers.filter(m => m.labelDe || m.labelEn);
    return {
      baseDice: Math.max(0, parseInt(data.baseDice) || 0),
      threshold: Math.min(6, Math.max(1, parseInt(data.threshold) || 4)),
      successValue: Math.max(0, parseInt(data.successValue) || 0),
      rankBase,
      modifiers
    };
  }

  #syncFromForm() {
    const fd = new foundry.applications.ux.FormDataExtended(this.element);
    this.rules = PrizeConfigApp.parse(foundry.utils.expandObject(fd.object));
  }

  static #onAddModifier() {
    this.#syncFromForm();
    this.rules.modifiers.push(normalizeModifier({ dice: 1 }));
    this.render();
  }

  static #onRemoveModifier(event, target) {
    this.#syncFromForm();
    this.rules.modifiers.splice(Number(target.dataset.index), 1);
    this.render();
  }

  static #onReset() {
    this.rules = foundry.utils.deepClone(DEFAULT_RULES);
    this.render();
  }

  static async #onSubmit(event, form, formData) {
    const rules = PrizeConfigApp.parse(foundry.utils.expandObject(formData.object), { dropEmpty: true });
    await __settings.set(RULES_KEY, rules);
    ui.notifications.info(game.i18n.localize("PRPM.Config.Saved"));
    foundry.applications.instances.get(APP_ID)?.render();
  }
}
