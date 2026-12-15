import { MODULE_ID, t } from "../const.mjs";
import { allBalances, walletUpdateData, currencyInfo } from "./currency.mjs";
import { isMerchant, milestoneLabel } from "../merchant/common.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class WalletApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static instances = new Map();

  static DEFAULT_OPTIONS = {
    classes: ["pokerole-market", "wallet-app"],
    tag: "div",
    window: { icon: "fas fa-wallet", resizable: true },
    position: { width: 380, height: "auto" }
  };

  static PARTS = { main: { template: `modules/${HOST_ID}/parts/market/templates/wallet.hbs` } };

  static open(actor) {
    let win = this.instances.get(actor.uuid);
    if (!win) {
      win = new this(actor);
      this.instances.set(actor.uuid, win);
    }
    win.render({ force: true });
  }

  static refreshFor(doc) {
    for (const win of this.instances.values()) {
      if (win.actor === doc || isMerchant(doc)) win.rendered && win.render();
    }
  }

  constructor(actor, options = {}) {
    super(foundry.utils.mergeObject({ id: `pokerole-wallet-${actor.id}` }, options));
    this.actor = actor;
  }

  get title() { return t("Wallet.Title", { name: this.actor.name }); }

  async _prepareContext() {
    const actor = this.actor;
    const debts = [];
    const orders = [];
    for (const m of game.actors.filter(isMerchant)) {
      const debt = Number(m.system.reputation?.[actor.id]?.debt) || 0;
      if (debt > 0) {
        const due = Number(m.system.reputation?.[actor.id]?.debtDue) || 0;
        debts.push({ merchant: m.name, amount: debt, due: due ? milestoneLabel(due) : null });
      }
      for (const o of m.system.orders ?? []) {
        if (o.actorId !== actor.id || o.status === "done") continue;
        orders.push({
          merchant: m.name, name: o.name, img: o.img, qty: o.qty, ready: o.status === "ready",
          due: milestoneLabel(o.dueAt), rest: Math.max(0, (o.total ?? 0) - (o.paid ?? 0)),
          currency: currencyInfo(o.currency)
        });
      }
    }
    return { balances: allBalances(actor), editable: game.user.isGM, debts, orders };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    if (!game.user.isGM) return;
    this.element.querySelectorAll("input.balance").forEach(input => {
      input.addEventListener("change", ev => {
        const id = ev.currentTarget.dataset.currency;
        this.actor.update(walletUpdateData({ [id]: ev.currentTarget.value }));
      });
    });
  }

  async _onClose(options) {
    await super._onClose?.(options);
    WalletApp.instances.delete(this.actor.uuid);
  }
}
