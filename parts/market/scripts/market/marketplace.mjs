import { MODULE_ID, MONEY_ICON, t, hasActiveGM, isTradeableItem, itemQty, candidateActors } from "../const.mjs";
import { send } from "../socket.mjs";
import { allStalls, stallFor } from "./stall.mjs";
import { ShopWindow } from "../merchant/shop-window.mjs";
import { groupByPocket, pocketOf } from "../merchant/common.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class Marketplace extends HandlebarsApplicationMixin(ApplicationV2) {

  static #instance = null;

  static DEFAULT_OPTIONS = {
    id: "pokerole-marketplace",
    classes: ["pokerole-market", "marketplace"],
    tag: "div",
    window: { title: "POKEROLE_MARKET.Stall.Marketplace", icon: "fas fa-shop", resizable: true },
    position: { width: 640, height: 600 },
    actions: {
      mpTab: Marketplace.#onTab,
      openStall: Marketplace.#onOpenStall,
      createStall: Marketplace.#onCreateStall,
      offerItem: Marketplace.#onOfferItem,
      withdraw: Marketplace.#onWithdraw,
      toggleStall: Marketplace.#onToggleStall
    }
  };

  static PARTS = { main: { template: `modules/${HOST_ID}/parts/market/templates/marketplace.hbs`, scrollable: [".mp-scroll"] } };

  static open(actor) {
    this.#instance ??= new this();
    if (actor) this.#instance.actorUuid = actor.uuid;
    this.#instance.render({ force: true });
  }

  static refresh() {
    if (this.#instance?.rendered) this.#instance._debounced();
  }

  static handleResult(msg) {
    if (msg.userId !== game.user.id) return;
    const n = ui.notifications[msg.ok ? "info" : "warn"];
    n.call(ui.notifications, t(msg.key, msg.data));
    this.refresh();
  }

  constructor(options = {}) {
    super(options);
    this.tab = "stalls";
    const own = game.user.character;
    const list = candidateActors();
    this.actorUuid = (own && list.includes(own) ? own : list[0])?.uuid ?? null;
    this._debounced = foundry.utils.debounce(() => this.rendered && this.render(), 100);
  }

  get trainer() { return this.actorUuid ? fromUuidSync(this.actorUuid) : null; }

  async _prepareContext() {
    const trainer = this.trainer;
    const stalls = allStalls()
      .filter(s => game.user.isGM || (s.system.open && s.testUserPermission(game.user, "LIMITED")))
      .map(s => {
        const owner = game.actors.get(s.system.stallOwner);
        const items = s.items.contents.filter(i => isTradeableItem(i) && itemQty(i) > 0);
        return { uuid: s.uuid, name: s.name, img: s.img, owner: owner?.name ?? "?", open: s.system.open,
          count: items.length, preview: items.slice(0, 6).map(i => ({ img: i.img, name: i.name })), mine: owner && owner === trainer };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const stall = trainer ? stallFor(trainer) : null;
    const stock = stall ? stall.items.contents.filter(isTradeableItem).map(i => ({
      id: i.id, name: i.name, img: i.img, qty: itemQty(i), price: Number(i.system.price) || 0, pocket: pocketOf(i)
    })) : [];
    const inventory = trainer ? trainer.items.contents.filter(i => isTradeableItem(i) && itemQty(i) > 0).map(i => ({
      id: i.id, name: i.name, img: i.img, qty: itemQty(i), pocket: pocketOf(i)
    })) : [];

    const candidates = candidateActors();
    return {
      tab: this.tab, stalls, moneyIcon: MONEY_ICON,
      trainer, stall, stallSys: stall?.system,
      stockGroups: groupByPocket(stock), inventoryGroups: groupByPocket(inventory),
      actorOptions: candidates.map(a => ({ uuid: a.uuid, name: a.name, selected: a.uuid === this.actorUuid })),
      multipleActors: candidates.length > 1,
      isGM: game.user.isGM
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.querySelector("select.mp-actor")?.addEventListener("change", ev => { this.actorUuid = ev.currentTarget.value; this.render(); });
    el.querySelectorAll("input.stall-price").forEach(input => input.addEventListener("change", ev => {
      const id = ev.currentTarget.closest("[data-item-id]").dataset.itemId;
      this.#send("stallPrice", { offerId: id, price: ev.currentTarget.value });
    }));
    el.querySelector("input.stall-name")?.addEventListener("change", ev => this.#send("stallSettings", { name: ev.currentTarget.value }));
    el.querySelector("input.stall-greeting")?.addEventListener("change", ev => this.#send("stallSettings", { greeting: ev.currentTarget.value }));
  }

  #send(type, data = {}) {
    if (!hasActiveGM()) return ui.notifications.warn(t("Notice.NoGM"));
    if (!this.trainer) return ui.notifications.warn(t("Notice.NoActor"));
    send({ type, requestId: foundry.utils.randomID(), userId: game.user.id, actorUuid: this.actorUuid, ...data });
  }

  static #onTab(event, target) { this.tab = target.dataset.tab; this.render(); }

  static #onOpenStall(event, target) {
    const stall = fromUuidSync(target.closest("[data-stall-uuid]").dataset.stallUuid);
    if (stall) ShopWindow.open(stall);
  }

  static #onCreateStall() { this.#send("stallCreate"); }

  static #onToggleStall() {
    const stall = stallFor(this.trainer);
    if (stall) this.#send("stallSettings", { open: !stall.system.open });
  }

  static async #onOfferItem(event, target) {
    const item = this.trainer?.items.get(target.closest("[data-item-id]").dataset.itemId);
    if (!item) return;
    const max = itemQty(item);
    const result = await DialogV2.wait({
      window: { title: t("Stall.OfferTitle", { name: item.name }), icon: "fas fa-tag" },
      content: `<div class="form-group"><label>${t("Stall.Qty")}</label><input type="number" name="qty" min="1" max="${max}" value="${max}"></div>
        <div class="form-group"><label>${t("Stall.Price")}</label><input type="number" name="price" min="0" step="1" value="${Number(item.system.price) || 0}" autofocus></div>
        <p class="hint">${t("Stall.OfferHint")}</p>`,
      buttons: [
        { action: "ok", label: t("Stall.Offer"), icon: "fas fa-tag", default: true,
          callback: (e, b) => ({ qty: b.form.elements.qty.value, price: b.form.elements.price.value }) },
        { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
      ],
      rejectClose: false
    });
    if (result) this.#send("stallAdd", { itemId: item.id, ...result });
  }

  static #onWithdraw(event, target) {
    this.#send("stallWithdraw", { offerId: target.closest("[data-item-id]").dataset.itemId });
  }
}
