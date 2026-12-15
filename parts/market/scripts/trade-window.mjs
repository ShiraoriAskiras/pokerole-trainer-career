import { MODULE_ID, MONEY_ICON, t, isTradeableItem, itemQty, actorMoney } from "./const.mjs";
import { send } from "./socket.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class TradeWindow extends HandlebarsApplicationMixin(ApplicationV2) {

  static instances = new Map();

  static closedIds = new Set();

  static DEFAULT_OPTIONS = {
    classes: ["pokerole-market"],
    tag: "div",
    window: { icon: "fas fa-right-left", resizable: true },
    position: { width: 760, height: "auto" },
    actions: {
      addItem: TradeWindow.#onAddItem,
      removeItem: TradeWindow.#onRemoveItem,
      toggleReady: TradeWindow.#onToggleReady,
      cancelTrade: TradeWindow.#onCancelTrade
    }
  };

  static PARTS = {
    main: {
      template: `modules/${HOST_ID}/parts/market/templates/trade-window.hbs`,
      scrollable: [".inventory-grid", ".offer-items"]
    }
  };

  static receive(trade) {
    if (this.closedIds.has(trade.id)) return;
    let win = this.instances.get(trade.id);
    if (!win) {
      win = new this(trade);
      this.instances.set(trade.id, win);
      win.render({ force: true });
    } else {
      win.update(trade);
    }
  }

  static finish(tradeId) {
    const win = this.instances.get(tradeId);
    if (!win) return;
    win._finished = true;
    win.close();
  }

  constructor(trade, options = {}) {
    super(foundry.utils.mergeObject({ id: `pokerole-market-${trade.id}` }, options));
    this.trade = trade;
    this._finished = false;
    this._partnerChanged = false;
  }

  get mySide() { return this.trade.sides.find(s => s.userId === game.user.id); }
  get otherSide() { return this.trade.sides.find(s => s.userId !== game.user.id); }

  get title() {
    return t("Window.Title", { name: this.otherSide?.actorName ?? "?" });
  }

  update(trade) {
    const before = JSON.stringify(this._offerSignature(this.otherSide));
    this.trade = trade;
    const after = JSON.stringify(this._offerSignature(this.otherSide));
    this._partnerChanged = before !== after;
    this.render();
  }

  _offerSignature(side) {
    return side ? { m: side.money, i: side.items.map(i => [i.id, i.qty]) } : null;
  }

  async _prepareContext() {
    const me = this.mySide;
    const other = this.otherSide;
    const actor = fromUuidSync(me.actorUuid);

    const offered = new Map(me.items.map(i => [i.id, i.qty]));
    const inventory = (actor?.items.contents ?? [])
      .filter(isTradeableItem)
      .map(i => ({
        id: i.id, name: i.name, img: i.img,
        left: itemQty(i) - (offered.get(i.id) ?? 0),
        search: i.name.toLowerCase()
      }))
      .filter(i => i.left > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    const anything = this.trade.sides.some(s => s.items.length || s.money);

    let status;
    if (this.trade.executing) status = t("Status.Executing");
    else if (me.ready && !other.ready) status = t("Status.WaitingFor", { name: other.userName });
    else if (!me.ready && other.ready) status = t("Status.PartnerReady", { name: other.userName });
    else if (!anything) status = t("Status.Empty");
    else status = t("Status.Compose");

    return {
      me, other, inventory, status,
      moneyIcon: MONEY_ICON,
      myMoney: actorMoney(actor),
      canReady: anything && !this.trade.executing,
      locked: this.trade.executing,
      partnerChanged: this._partnerChanged,
      readyLabel: me.ready ? t("Window.Unready") : t("Window.Ready")
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;

    el.querySelectorAll(".mine input.qty").forEach(input => {
      input.addEventListener("change", ev => {
        const id = ev.currentTarget.closest("[data-item-id]").dataset.itemId;
        const qty = Math.floor(Number(ev.currentTarget.value) || 0);
        const items = this.mySide.items.map(i => ({ ...i }));
        const entry = items.find(i => i.id === id);
        if (!entry) return;
        if (qty <= 0) items.splice(items.indexOf(entry), 1);
        else entry.qty = Math.min(qty, entry.max);
        this.#sendOffer(items);
      });
    });

    el.querySelector(".mine input[name=money]")?.addEventListener("change", ev => {
      this.#sendOffer(undefined, Math.max(0, Math.floor(Number(ev.currentTarget.value) || 0)));
    });

    const search = el.querySelector("input.inventory-search");
    if (search) {
      search.value = this._search ?? "";
      const apply = () => {
        this._search = search.value;
        const q = search.value.trim().toLowerCase();
        el.querySelectorAll(".inventory-grid .inv-item").forEach(li => {
          li.hidden = q && !li.dataset.search.includes(q);
        });
      };
      search.addEventListener("input", apply);
      apply();
    }

    const zone = el.querySelector(".trade-side.mine");
    zone?.addEventListener("dragover", ev => { ev.preventDefault(); zone.classList.add("drag-over"); });
    zone?.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
    zone?.addEventListener("drop", ev => this.#onDrop(ev, zone));

    this._partnerChanged = false;
  }

  async _onClose(options) {
    await super._onClose?.(options);
    TradeWindow.instances.delete(this.trade.id);
    TradeWindow.closedIds.add(this.trade.id);
    if (!this._finished) send({ type: "cancel", tradeId: this.trade.id, userId: game.user.id });
  }

  #sendOffer(items, money) {
    const me = this.mySide;
    send({
      type: "offer",
      tradeId: this.trade.id,
      userId: game.user.id,
      items: (items ?? me.items).map(i => ({ id: i.id, qty: i.qty })),
      money: money ?? me.money
    });
  }

  #addToOffer(itemId, amount) {
    if (this.trade.executing) return;
    const actor = fromUuidSync(this.mySide.actorUuid);
    const item = actor?.items.get(itemId);
    if (!isTradeableItem(item)) return;
    const items = this.mySide.items.map(i => ({ ...i }));
    const entry = items.find(i => i.id === itemId);
    const max = itemQty(item);
    if (entry) entry.qty = Math.min(max, entry.qty + amount);
    else items.push({ id: itemId, qty: Math.min(max, amount) });
    this.#sendOffer(items);
  }

  async #onDrop(event, zone) {
    event.preventDefault();
    zone.classList.remove("drag-over");
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item" || !data.uuid) return;
    const item = await fromUuid(data.uuid);
    if (!item || item.parent?.uuid !== this.mySide.actorUuid) {
      return ui.notifications.warn(t("Notice.OnlyOwnItems"));
    }
    if (!isTradeableItem(item)) return ui.notifications.warn(t("Notice.NotTradeable"));
    this.#addToOffer(item.id, 1);
  }

  static #onAddItem(event, target) {
    const id = target.closest("[data-item-id]").dataset.itemId;
    this.#addToOffer(id, event.shiftKey ? Infinity : 1);
  }

  static #onRemoveItem(event, target) {
    const id = target.closest("[data-item-id]").dataset.itemId;
    this.#sendOffer(this.mySide.items.filter(i => i.id !== id));
  }

  static #onToggleReady() {
    send({
      type: "ready",
      tradeId: this.trade.id,
      userId: game.user.id,
      ready: !this.mySide.ready,
      rev: this.trade.rev
    });
  }

  static #onCancelTrade() {
    this.close();
  }
}
