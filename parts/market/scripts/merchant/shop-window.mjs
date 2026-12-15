import { MODULE_ID, MONEY_ICON, t, hasActiveGM, isTradeableItem, itemQty, candidateActors, stripHtml } from "../const.mjs";
import { send } from "../socket.mjs";
import {
  getOffers, unitPrice, lockReason, getProgress, stockLeft, boughtCount, isPokemonCost, eligiblePokemon,
  haggleAllowed, groupByPocket, pocketOf, isStall, milestoneLabel
} from "./common.mjs";
import { reputationOf } from "./reputation.mjs";
import { sellPrice } from "./pricing.mjs";
import { computeQuote, basketSignature } from "./quote.mjs";
import { eventsFor } from "./events.mjs";
import { currencyInfo } from "../economy/currency.mjs";
import { getLottery, pokemonIdNo, playerPokemon, DIGITS } from "../market/lottery.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const byName = (a, b) => a.name.localeCompare(b.name);

export class ShopWindow extends HandlebarsApplicationMixin(ApplicationV2) {

  static instances = new Map();

  static DEFAULT_OPTIONS = {
    classes: ["pokerole-market", "pokerole-shop"],
    tag: "div",
    window: { icon: "fas fa-store", resizable: true },
    position: { width: 900, height: 700 },
    actions: {
      shopTab: ShopWindow.#onTab,
      addBuy: ShopWindow.#onAddBuy,
      addOrder: ShopWindow.#onAddOrder,
      addSell: ShopWindow.#onAddSell,
      removeLine: ShopWindow.#onRemoveLine,
      clearBasket: ShopWindow.#onClearBasket,
      checkout: ShopWindow.#onCheckout,
      haggle: ShopWindow.#onHaggle,
      toggleCredit: ShopWindow.#onToggleCredit,
      repayAll: ShopWindow.#onRepayAll,
      pickupOrder: ShopWindow.#onPickupOrder,
      drawLottery: ShopWindow.#onDrawLottery
    }
  };

  static PARTS = {
    main: { template: `modules/${HOST_ID}/parts/market/templates/shop-window.hbs`, scrollable: [".shop-scroll", ".basket-lines"] }
  };

  static open(merchant) {
    let win = this.instances.get(merchant.uuid);
    if (!win) {
      win = new this(merchant);
      this.instances.set(merchant.uuid, win);
    }
    win.render({ force: true });
    if (win.rendered) win.bringToFront();
    return win;
  }

  static refreshFor(actor) {
    for (const win of this.instances.values()) {
      if (win.merchant === actor || win.buyer === actor || actor?.type === "pokemon") win._debouncedRender();
    }
  }

  static refreshAll() {
    for (const win of this.instances.values()) win._debouncedRender();
  }

  static closeFor(actor) {
    this.instances.get(actor.uuid)?.close();
  }

  static #forRequest(msg, field) {
    if (msg.userId !== game.user.id) return null;
    for (const win of this.instances.values()) if (win[field] === msg.requestId) return win;
    return null;
  }

  static handleResult(msg) {
    const win = this.#forRequest(msg, "_pendingRequest");
    if (!win) return;
    win._pendingRequest = null;
    if (msg.ok) {
      win.#resetBasket();
      ui.notifications.info(t(msg.key, msg.data));
      if (msg.premier) ui.notifications.info(t("Shop.Premier.Received", msg.premier));
      for (const o of msg.orders ?? []) ui.notifications.info(t("Orders.Placed", o));
      for (const p of msg.pokemon ?? []) {
        ui.notifications.info(p.where ? t("Shop.PokemonReceivedWhere", p) : t("Shop.PokemonReceived", p));
      }
    } else {
      ui.notifications.warn(t(msg.key, msg.data));
    }
    win.render();
  }

  static handleHaggle(msg) {
    const win = this.#forRequest(msg, "_haggleRequest");
    if (!win) return;
    win._haggleRequest = null;
    if (!msg.ok) ui.notifications.warn(t(msg.key));
    else {
      win._deal = msg.percent ? { percent: msg.percent, signature: msg.signature } : null;
      const key = msg.percent > 0 ? "Shop.Haggle.Granted" : msg.percent < 0 ? "Shop.Haggle.Worse" : "Shop.Haggle.Denied";
      ui.notifications.info(t(key, { n: Math.abs(msg.percent), name: win.merchant.name }));
    }
    win.render();
  }

  static handleOrderResult(msg) {
    const win = this.#forRequest(msg, "_pickupRequest");
    if (!win) return;
    win._pickupRequest = null;
    ui.notifications[msg.ok ? "info" : "warn"](t(msg.key, msg.data));
    win.render();
  }

  static handleLottery(msg) {
    const win = this.#forRequest(msg, "_lotteryRequest");
    if (!win) return;
    win._lotteryRequest = null;
    if (!msg.ok) ui.notifications.warn(t(msg.key));
    else {
      win._lotteryIds = msg.ids;
      const c = msg.claim;
      ui.notifications.info(c.prize
        ? t("Lottery.Won", { digits: c.digits, pokemon: c.pokemon, prize: `${c.prize.qty}× ${c.prize.name}` })
        : t("Lottery.NoWin"));
    }
    win.render();
  }

  constructor(merchant, options = {}) {
    const safeId = merchant.uuid.replace(/[^\w-]/g, "-");
    super(foundry.utils.mergeObject({ id: `pokerole-shop-${safeId}` }, options));
    this.merchant = merchant;
    this.tab = "buy";
    this.basket = { buy: new Map(), order: new Map(), sell: new Map() };
    this.useCredit = false;
    this.repay = 0;
    this._search = "";
    this._pendingRequest = null;
    this._haggleRequest = null;
    this._pickupRequest = null;
    this._lotteryRequest = null;
    this._lotteryIds = null;
    this._deal = null;
    const own = game.user.character;
    const candidates = candidateActors();
    this.buyerUuid = (own && candidates.includes(own) ? own : candidates[0])?.uuid ?? null;
    this._debouncedRender = foundry.utils.debounce(() => this.rendered && this.render(), 100);
  }

  get title() { return this.merchant.name; }
  get buyer() { return this.buyerUuid ? fromUuidSync(this.buyerUuid) : null; }

  #resetBasket() {
    this.basket.buy.clear();
    this.basket.order.clear();
    this.basket.sell.clear();
    this.useCredit = false;
    this.repay = 0;
    this._deal = null;
  }

  #basketData() {
    return {
      buy: [...this.basket.buy].map(([key, v]) => ({ key, qty: v.qty, give: v.give ?? null })),
      order: [...this.basket.order].map(([key, qty]) => ({ key, qty })),
      sell: [...this.basket.sell].map(([id, qty]) => ({ id, qty })),
      useCredit: this.useCredit,
      repay: this.repay
    };
  }

  async _prepareContext() {
    const merchant = this.merchant;
    const sys = merchant.system;
    const stall = isStall(merchant);
    const buyer = this.buyer;
    const progress = getProgress();
    const rep = buyer && !stall ? reputationOf(merchant, buyer) : null;
    const tierDiscount = rep?.discount ?? 0;
    const offers = getOffers(merchant).filter(o => !lockReason(o, buyer, progress, rep));
    const byKey = new Map(offers.map(o => [o.key, o]));

    for (const [key, v] of [...this.basket.buy]) {
      const o = byKey.get(key);
      if (!o || o.orderOnly) { this.basket.buy.delete(key); continue; }
      let max = stockLeft(o);
      if (o.limit) max = Math.min(max, o.limit - boughtCount(merchant, buyer, key));
      if (isPokemonCost(o)) max = Math.min(max, 1);
      if (max <= 0) this.basket.buy.delete(key);
      else v.qty = Math.min(v.qty, max);
    }
    for (const [key, qty] of [...this.basket.order]) {
      const o = byKey.get(key);
      if (!o?.orderOnly) { this.basket.order.delete(key); continue; }
      const max = o.limit ? o.limit - boughtCount(merchant, buyer, key) : Infinity;
      if (max <= 0) this.basket.order.delete(key);
      else this.basket.order.set(key, Math.min(qty, max));
    }
    for (const [id, qty] of [...this.basket.sell]) {
      const item = buyer?.items.get(id);
      if (!item || !sys.buysFromPlayers || stall) this.basket.sell.delete(id);
      else this.basket.sell.set(id, Math.min(qty, itemQty(item)));
    }
    if (!rep?.creditLimit) this.useCredit = false;
    this.repay = Math.min(this.repay, rep?.debt ?? 0);

    const basket = this.#basketData();
    const signature = basketSignature(basket);
    const dealActive = !!this._deal && this._deal.signature === signature;
    const quote = await computeQuote(merchant, buyer, game.user, basket, { haggle: dealActive ? this._deal.percent : 0 });

    const tile = (o, map) => {
      const inBasket = map === "order" ? (this.basket.order.get(o.key) ?? 0) : (this.basket.buy.get(o.key)?.qty ?? 0);
      let left = o.orderOnly ? Infinity : stockLeft(o) - inBasket;
      const limitLeft = o.limit ? o.limit - boughtCount(merchant, buyer, o.key) - inBasket : null;
      if (limitLeft !== null) left = Math.min(left, limitLeft);
      const price = unitPrice(merchant, o, { tierDiscount, progress });
      return {
        key: o.key, name: o.name, img: o.img, description: o.description || o.name, pocket: o.pocket,
        price: price.unit, oldPrice: !o.cost && price.unit !== price.base ? price.base : null,
        cost: o.cost, isTrade: isPokemonCost(o), currency: o.currency ? currencyInfo(o.currency) : null,
        special: o.special, delay: o.orderOnly ? o.deliveryDelay : null,
        badge: Number.isFinite(left) ? Math.max(0, left) : "∞",
        limit: o.limit || null, soldOut: left <= 0, search: o.name.toLowerCase()
      };
    };
    const buyable = offers.filter(o => !o.orderOnly);
    const itemTiles = buyable.filter(o => o.kind === "item").map(o => tile(o, "buy"));
    const monTiles = buyable.filter(o => o.kind === "pokemon").map(o => tile(o, "buy"));
    const orderTiles = offers.filter(o => o.orderOnly).map(o => tile(o, "order"));
    const sellTiles = [];
    if (sys.buysFromPlayers && !stall && buyer) {
      for (const i of buyer.items.contents.filter(isTradeableItem)) {
        const price = await sellPrice(merchant, i);
        if (price <= 0 || itemQty(i) <= 0) continue;
        const left = itemQty(i) - (this.basket.sell.get(i.id) ?? 0);
        sellTiles.push({
          key: i.id, name: i.name, img: i.img, pocket: pocketOf(i), price, badge: left, soldOut: left <= 0,
          description: stripHtml(i.system.description) || i.name, search: i.name.toLowerCase()
        });
      }
    }

    const tabs = [{ id: "buy", label: t("Shop.Buy"), icon: "fa-cart-shopping" }];
    if (monTiles.length) tabs.push({ id: "pokemon", label: t("Shop.Pokemon"), icon: "fa-paw" });
    if (orderTiles.length) tabs.push({ id: "order", label: t("Orders.Tab"), icon: "fa-truck" });
    if (sys.buysFromPlayers && !stall) tabs.push({ id: "sell", label: t("Shop.Sell"), icon: "fa-coins" });
    if (sys.lottery && !stall) tabs.push({ id: "lottery", label: t("Lottery.Tab"), icon: "fa-ticket" });
    if (!tabs.some(tb => tb.id === this.tab)) this.tab = "buy";
    for (const tb of tabs) tb.active = tb.id === this.tab;

    let groups = [];
    if (this.tab === "pokemon") groups = monTiles.length ? [{ key: "pokemon", label: null, rows: monTiles.sort(byName) }] : [];
    else if (this.tab === "buy") {
      const specials = itemTiles.filter(x => x.special).sort(byName);
      groups = [
        ...(specials.length ? [{ key: "special", label: t("Restock.Specials"), rows: specials, special: true }] : []),
        ...groupByPocket(itemTiles.filter(x => !x.special))
      ];
    } else if (this.tab === "order") groups = groupByPocket(orderTiles);
    else if (this.tab === "sell") groups = groupByPocket(sellTiles);

    const buyLines = quote.buyLines.map(l => {
      const choices = isPokemonCost(l.offer)
        ? eligiblePokemon(game.user, l.offer.cost).map(a => ({ id: a.id, name: a.name, selected: a.id === this.basket.buy.get(l.key)?.give }))
        : null;
      return {
        key: l.key, kind: "buy", name: l.offer.name, img: l.offer.img, qty: l.qty, total: l.total,
        currency: l.currency ? currencyInfo(l.currency) : null,
        fixedQty: isPokemonCost(l.offer),
        costLabel: l.offer.cost?.type === "item" ? `${l.offer.cost.qty * l.qty}× ${l.offer.cost.name}` : null,
        trade: choices ? { want: l.offer.cost.name, img: l.offer.cost.img, choices } : null
      };
    });
    const orderLines = quote.orderLines.map(l => ({
      key: l.key, kind: "order", name: l.offer.name, img: l.offer.img, qty: l.qty, total: l.total, now: l.now, rest: l.rest,
      currency: l.currency ? currencyInfo(l.currency) : null, due: milestoneLabel(l.dueAt)
    }));
    const sellLines = quote.sellLines.map(l => ({ key: l.id, kind: "sell", name: l.name, img: l.img, qty: l.qty, total: l.total }));

    const warnings = quote.errors.filter(e => e.key !== "Shop.Error.Empty").map(e => t(e.key, e.data));

    const myOrders = (sys.orders ?? [])
      .filter(o => buyer && o.actorId === buyer.id && ["open", "ready"].includes(o.status))
      .map(o => ({ ...o, ready: o.status === "ready", due: milestoneLabel(o.dueAt),
        rest: Math.max(0, (o.total ?? 0) - (o.paid ?? 0)), currencyInfo: currencyInfo(o.currency) }));

    const events = stall ? [] : eventsFor(merchant, progress).map(ev => ({
      name: ev.name, change: Number(ev.change) || 0, cheaper: (Number(ev.change) || 0) < 0,
      until: ev.endsAt !== null && ev.endsAt !== undefined ? milestoneLabel(ev.endsAt) : null
    }));

    const candidates = candidateActors();
    return {
      merchant, sys, stall, moneyIcon: MONEY_ICON,
      greeting: sys.greeting || t(sys.blackMarket ? "Shop.DefaultGreetingBlack" : stall ? "Stall.DefaultGreeting" : "Shop.DefaultGreeting"),
      closed: !sys.open,
      tabs, tab: this.tab, groups,
      addAction: { sell: "addSell", order: "addOrder" }[this.tab] ?? "addBuy",
      emptyText: t({ buy: "Shop.NoStock", pokemon: "Shop.NoPokemon", sell: "Shop.NothingToSell", order: "Orders.NoCatalog" }[this.tab] ?? "Shop.NoStock"),
      orderHint: this.tab === "order" ? t("Orders.ShopHint", { deposit: quote.deposit }) : null,
      lottery: this.tab === "lottery" ? this.#lotteryContext(buyer) : null,
      events,
      buyer, wallet: quote.wallet, rep,
      buyerOptions: candidates.map(a => ({ uuid: a.uuid, name: a.name, selected: a.uuid === this.buyerUuid })),
      multipleBuyers: candidates.length > 1,
      buyLines, orderLines, sellLines, itemCosts: quote.itemCosts, currencyCosts: quote.currencyCosts,
      net: quote.net, balance: quote.balance, empty: quote.empty,
      haggle: dealActive ? this._deal.percent : 0,
      premier: quote.premier,
      dealExpired: !!this._deal && !dealActive,
      canHaggle: haggleAllowed(merchant) && !stall && !quote.empty && !!buyer && !this._haggleRequest,
      hagglePending: !!this._haggleRequest,
      showHaggle: haggleAllowed(merchant) && !stall,
      credit: rep && (rep.creditLimit > 0 || rep.debt > 0) ? {
        limit: rep.creditLimit, debt: rep.debt, left: rep.creditLeft, overdue: rep.overdue,
        due: rep.debtDue ? milestoneLabel(rep.debtDue) : null,
        useCredit: this.useCredit, newDebt: quote.newDebt, repay: quote.repay, canRepay: rep.debt > 0 && quote.wallet > 0
      } : null,
      myOrders,
      warnings,
      pending: !!this._pendingRequest,
      canCheckout: !!buyer && !quote.errors.length && !this._pendingRequest && !this._haggleRequest
    };
  }

  #lotteryContext(buyer) {
    const l = getLottery();
    const claim = buyer ? l.claims?.[buyer.id] ?? null : null;
    const prizes = [];
    for (let d = DIGITS; d >= 1; d--) if (l.prizes?.[d]) prizes.push({ digits: d, ...l.prizes[d] });
    const ids = this._lotteryIds ?? playerPokemon(game.user).filter(pokemonIdNo).map(m => ({ name: m.name, idNo: pokemonIdNo(m) }));
    return {
      number: l.number || null, claim, prizes, ids,
      pending: !!this._lotteryRequest,
      canDraw: !!buyer && !claim && !this._lotteryRequest
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.classList.toggle("black-market", !!this.merchant.system.blackMarket);
    el.classList.toggle("is-stall", isStall(this.merchant));

    el.querySelector("select.buyer-select")?.addEventListener("change", ev => {
      this.buyerUuid = ev.currentTarget.value;
      this.basket.sell.clear();
      this._deal = null;
      this._lotteryIds = null;
      this.render();
    });

    el.querySelectorAll(".basket-line input.qty").forEach(input => {
      input.addEventListener("change", ev => {
        const line = ev.currentTarget.closest("[data-key]");
        const qty = Math.floor(Number(ev.currentTarget.value) || 0);
        const { key, kind } = line.dataset;
        if (kind === "buy") {
          if (qty <= 0) this.basket.buy.delete(key);
          else this.basket.buy.get(key).qty = qty;
        } else if (qty <= 0) this.basket[kind].delete(key);
        else this.basket[kind].set(key, qty);
        this.render();
      });
    });

    el.querySelectorAll(".basket-line select.give-select").forEach(sel => {
      sel.addEventListener("change", ev => {
        const key = ev.currentTarget.closest("[data-key]").dataset.key;
        const entry = this.basket.buy.get(key);
        if (entry) entry.give = ev.currentTarget.value || null;
        this.render();
      });
    });

    el.querySelector("input.repay-input")?.addEventListener("change", ev => {
      this.repay = Math.max(0, Math.floor(Number(ev.currentTarget.value) || 0));
      if (this.repay) this.useCredit = false;
      this.render();
    });

    const search = el.querySelector("input.shop-search");
    if (search) {
      search.value = this._search;
      const apply = () => {
        this._search = search.value;
        const q = search.value.trim().toLowerCase();
        el.querySelectorAll(".shop-grid .shop-item").forEach(li => { li.hidden = q && !li.dataset.search.includes(q); });
        el.querySelectorAll(".shop-group").forEach(g => { g.hidden = !g.querySelector(".shop-item:not([hidden])"); });
      };
      search.addEventListener("input", apply);
      apply();
    }
  }

  async _onClose(options) {
    await super._onClose?.(options);
    ShopWindow.instances.delete(this.merchant.uuid);
  }

  #guard() {
    if (!hasActiveGM()) { ui.notifications.warn(t("Notice.NoGM")); return false; }
    if (!this.buyer) { ui.notifications.warn(t("Notice.NoActor")); return false; }
    return true;
  }

  static #onTab(event, target) {
    this.tab = target.dataset.tab;
    this.render();
  }

  static #onAddBuy(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    const entry = this.basket.buy.get(key) ?? { qty: 0, give: null };
    entry.qty += event.shiftKey ? 10 : 1;
    this.basket.buy.set(key, entry);
    this.render();
  }

  static #onAddOrder(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    this.basket.order.set(key, (this.basket.order.get(key) ?? 0) + (event.shiftKey ? 10 : 1));
    this.render();
  }

  static #onAddSell(event, target) {
    const id = target.closest("[data-key]").dataset.key;
    this.basket.sell.set(id, (this.basket.sell.get(id) ?? 0) + (event.shiftKey ? 10 : 1));
    this.render();
  }

  static #onRemoveLine(event, target) {
    const line = target.closest("[data-key]");
    this.basket[line.dataset.kind].delete(line.dataset.key);
    this.render();
  }

  static #onClearBasket() {
    this.#resetBasket();
    this.render();
  }

  static #onToggleCredit() {
    this.useCredit = !this.useCredit;
    if (this.useCredit) this.repay = 0;
    this.render();
  }

  static #onRepayAll() {
    const rep = this.buyer ? reputationOf(this.merchant, this.buyer) : null;
    this.repay = rep?.debt ?? 0;
    this.useCredit = false;
    this.render();
  }

  static #onPickupOrder(event, target) {
    if (!this.#guard()) return;
    this._pickupRequest = foundry.utils.randomID();
    send({ type: "orderPickup", requestId: this._pickupRequest, userId: game.user.id,
      merchantUuid: this.merchant.uuid, orderId: target.closest("[data-order-id]").dataset.orderId });
    this.render();
  }

  static #onDrawLottery() {
    if (!this.#guard()) return;
    this._lotteryRequest = foundry.utils.randomID();
    send({ type: "lotteryDraw", requestId: this._lotteryRequest, userId: game.user.id,
      merchantUuid: this.merchant.uuid, actorUuid: this.buyerUuid });
    this.render();
  }

  static async #onHaggle() {
    if (!hasActiveGM()) return ui.notifications.warn(t("Notice.NoGM"));
    const note = await DialogV2.wait({
      window: { title: t("Shop.Haggle.Title"), icon: "fas fa-scale-balanced" },
      content: `<p>${t("Shop.Haggle.Intro")}</p><textarea name="note" rows="3" placeholder="${t("Shop.Haggle.NotePlaceholder")}"></textarea>`,
      buttons: [
        { action: "send", label: t("Shop.Haggle.Send"), icon: "fas fa-paper-plane", default: true,
          callback: (event, button) => button.form.elements.note.value.trim() || "" },
        { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
      ],
      rejectClose: false
    });
    if (note === null || note === undefined) return;
    this._haggleRequest = foundry.utils.randomID();
    send({
      type: "haggleRequest", requestId: this._haggleRequest, userId: game.user.id,
      merchantUuid: this.merchant.uuid, actorUuid: this.buyerUuid, note, ...this.#basketData()
    });
    ui.notifications.info(t("Shop.Haggle.Sent"));
    this.render();
  }

  static #onCheckout() {
    if (!this.#guard()) return;
    this._pendingRequest = foundry.utils.randomID();
    send({
      type: "shopTransaction", requestId: this._pendingRequest, userId: game.user.id,
      merchantUuid: this.merchant.uuid, actorUuid: this.buyerUuid, ...this.#basketData()
    });
    this.render();
  }
}
