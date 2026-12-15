import { MODULE_ID, t } from "../const.mjs";
import { getCurrencies } from "./currency.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class CurrencyConfig extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "pokerole-market-currencies",
    classes: ["pokerole-market", "currency-config"],
    tag: "div",
    window: { title: "POKEROLE_MARKET.Currency.ConfigTitle", icon: "fas fa-coins", resizable: true },
    position: { width: 520, height: "auto" },
    actions: {
      addCurrency: CurrencyConfig.#onAdd,
      deleteCurrency: CurrencyConfig.#onDelete,
      pickIcon: CurrencyConfig.#onPickIcon
    }
  };

  static PARTS = { main: { template: `modules/${HOST_ID}/parts/market/templates/currency-config.hbs` } };

  async _prepareContext() {
    return { currencies: getCurrencies() };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelectorAll("input.currency-name").forEach(input => {
      input.addEventListener("change", ev => {
        const id = ev.currentTarget.closest("[data-currency-id]").dataset.currencyId;
        this.#save(list => { const c = list.find(x => x.id === id); if (c) c.name = ev.currentTarget.value.trim() || c.name; });
      });
    });
  }

  async #save(mutate) {
    const list = foundry.utils.deepClone(getCurrencies());
    mutate(list);
    await __settings.set("currencies", list);
    this.render();
  }

  static #onAdd() {
    this.#save(list => list.push({ id: foundry.utils.randomID(), name: t("Currency.NewName"), icon: "icons/svg/coins.svg" }));
  }

  static async #onDelete(event, target) {
    const id = target.closest("[data-currency-id]").dataset.currencyId;
    const c = getCurrencies().find(x => x.id === id);
    const ok = await DialogV2.confirm({
      window: { title: t("Currency.DeleteTitle") },
      content: `<p>${t("Currency.DeleteText", { name: foundry.utils.escapeHTML(c?.name ?? "?") })}</p>`
    });
    if (ok) this.#save(list => list.splice(list.findIndex(x => x.id === id), 1));
  }

  static #onPickIcon(event, target) {
    const id = target.closest("[data-currency-id]").dataset.currencyId;
    const c = getCurrencies().find(x => x.id === id);
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({
      type: "image", current: c?.icon,
      callback: path => this.#save(list => { const x = list.find(y => y.id === id); if (x) x.icon = path; })
    }).browse();
  }
}
