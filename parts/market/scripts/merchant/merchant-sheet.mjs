import { MODULE_ID, MONEY_ICON, t, isTradeableItem, itemQty } from "../const.mjs";
import { send } from "../socket.mjs";
import { getOffers, unitPrice, rankOptions, rankLabel, getProgress, milestoneLabel, groupByPocket } from "./common.mjs";
import { currencyOptions, currencyInfo } from "../economy/currency.mjs";
import { restockMerchant, drawSpecials } from "./restock.mjs";
import { saveTemplateDialog, applyTemplateDialog } from "./stock-templates.mjs";
import { deliverOrder, cancelOrder } from "./orders.mjs";
import { referencePrice } from "./pricing.mjs";
import { reputationOf, sortedTiers } from "./reputation.mjs";
import { ShopWindow } from "./shop-window.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

const delKey = (path, key) => {
  const F = foundry.data.operators?.ForcedDeletion;
  return F ? { [`${path}.${key}`]: new F() } : { [`${path}.-=${key}`]: null };
};

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class MerchantSheet extends HandlebarsApplicationMixin(foundry.applications.sheets.ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["pokerole-market", "merchant-sheet"],
    position: { width: 800, height: 740 },
    window: {
      resizable: true,
      controls: [
        { icon: "fas fa-store", label: "POKEROLE_MARKET.Merchant.OpenForPlayers", action: "openForPlayers" },
        { icon: "fas fa-eye", label: "POKEROLE_MARKET.Merchant.Preview", action: "preview" },
        { icon: "fas fa-map-location-dot", label: "POKEROLE_MARKET.Monitor.Title", action: "openMonitor" },
        { icon: "fas fa-truck-ramp-box", label: "POKEROLE_MARKET.Restock.Now", action: "restockNow" },
        { icon: "fas fa-floppy-disk", label: "POKEROLE_MARKET.Templates.SaveTitle", action: "saveTemplate" },
        { icon: "fas fa-paste", label: "POKEROLE_MARKET.Templates.ApplyTitle", action: "applyTemplate" }
      ]
    },
    form: { submitOnChange: true },
    actions: {
      editImage: MerchantSheet.#onEditImage,
      openForPlayers: MerchantSheet.#onOpenForPlayers,
      preview: MerchantSheet.#onPreview,
      openMonitor: MerchantSheet.#onOpenMonitor,
      sheetTab: MerchantSheet.#onSheetTab,
      editOffer: MerchantSheet.#onEditOffer,
      deleteOffer: MerchantSheet.#onDeleteOffer,
      toggleFlag: MerchantSheet.#onToggleFlag,
      toggleExpand: MerchantSheet.#onToggleExpand,
      clearCost: MerchantSheet.#onClearCost,
      addTier: MerchantSheet.#onAddTier,
      deleteTier: MerchantSheet.#onDeleteTier,
      repAdjust: MerchantSheet.#onRepAdjust,
      openActor: MerchantSheet.#onOpenActor,
      clearHistory: MerchantSheet.#onClearHistory,
      resetLimits: MerchantSheet.#onResetLimits,
      restockNow: MerchantSheet.#onRestockNow,
      saveTemplate: MerchantSheet.#onSaveTemplate,
      applyTemplate: MerchantSheet.#onApplyTemplate,
      deliverOrder: MerchantSheet.#onDeliverOrder,
      cancelOrder: MerchantSheet.#onCancelOrder,
      rerollSpecials: MerchantSheet.#onRerollSpecials
    }
  };

  static PARTS = {
    editor: { template: `modules/${HOST_ID}/parts/market/templates/merchant-sheet.hbs`, scrollable: [".tab-body"] }
  };

  static openMonitor = () => {};

  _expanded = new Set();
  _tab = "stock";
  _historyFilter = "";

  _canRender(options) {
    if (!this.document.isOwner) {
      ShopWindow.open(this.document);
      return false;
    }
    return super._canRender(options);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.document;
    const sys = actor.system;
    const progress = getProgress();
    const tiers = sortedTiers(actor);
    const tierName = id => tiers.find(tr => tr.id === id)?.name ?? null;

    const rows = [];
    for (const o of getOffers(actor)) {
      let sell = null;
      if (o.kind === "item" && sys.buysFromPlayers) {
        sell = Math.floor((await referencePrice(actor.items.get(o.id))) * (sys.buyFactor ?? 0.25));
      }
      const price = unitPrice(actor, o, { progress });
      rows.push({
        ...o,
        shopPrice: price.unit,
        priceChanged: price.unit !== price.base,
        currencyInfo: o.currency ? currencyInfo(o.currency) : null,
        currencyOpts: currencyOptions(o.currency),
        sell,
        expanded: this._expanded.has(o.key),
        rankOpts: rankOptions(o.minRank),
        tierOpts: [{ value: "", label: t("Reputation.AnyTier"), selected: !o.minTier },
          ...tiers.map(tr => ({ value: tr.id, label: tr.name, selected: tr.id === o.minTier }))],
        rankBadge: o.minRank !== "none" ? rankLabel(o.minRank) : null,
        progressBadge: o.minProgress > 0 ? milestoneLabel(o.minProgress) : null,
        progressLocked: o.minProgress > progress,
        tierBadge: o.minTier ? tierName(o.minTier) : null,
        isPokemonCost: o.cost?.type === "pokemon"
      });
    }
    const byName = (a, b) => a.name.localeCompare(b.name);

    const customerIds = new Set([
      ...game.actors.filter(a => a.type === "trainer" && a.hasPlayerOwner).map(a => a.id),
      ...Object.keys(sys.reputation ?? {})
    ]);
    const customers = [...customerIds].map(id => game.actors.get(id)).filter(Boolean).map(a => {
      const rep = reputationOf(actor, a);
      return { id: a.id, name: a.name, img: a.img, rep, tierName: rep.tier?.name ?? t("Reputation.NoTier") };
    }).sort((a, b) => b.rep.total - a.rep.total || a.name.localeCompare(b.name));

    const history = [...(sys.history ?? [])].reverse()
      .filter(h => !this._historyFilter || h.actorId === this._historyFilter)
      .map(h => ({ ...h, date: new Date(h.time).toLocaleString(game.i18n.lang) }));
    const historyActors = [...new Map((sys.history ?? []).map(h => [h.actorId, h.actorName]))]
      .map(([id, name]) => ({ id, name, selected: id === this._historyFilter }));

    const statusOrder = { ready: 0, open: 1, done: 2, cancelled: 3 };
    const orders = [...(sys.orders ?? [])]
      .sort((a, b) => (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) || (a.dueAt ?? 0) - (b.dueAt ?? 0))
      .map(o => ({ ...o, due: milestoneLabel(o.dueAt), rest: Math.max(0, (o.total ?? 0) - (o.paid ?? 0)),
        currencyInfo: currencyInfo(o.currency), active: ["open", "ready"].includes(o.status),
        statusLabel: t(`Orders.Status.${o.status}`) }));
    const openOrders = orders.filter(o => o.active).length;

    const tabs = ["stock", "customers", "orders", "history", "settings"].map(id => ({
      id, active: this._tab === id, label: t(`Merchant.Tab.${id}`), count: id === "orders" ? openOrders : null,
      icon: { stock: "fa-boxes-stacked", customers: "fa-handshake", orders: "fa-truck", history: "fa-clock-rotate-left", settings: "fa-gear" }[id]
    }));
    const stallOwner = sys.stallOwner ? game.actors.get(sys.stallOwner) : null;

    return Object.assign(context, {
      actor, system: sys, moneyIcon: MONEY_ICON, tabs, tab: this._tab,
      itemGroups: groupByPocket(rows.filter(r => r.kind === "item")),
      pokemon: rows.filter(r => r.kind === "pokemon").sort(byName),
      others: actor.items.contents.filter(i => !isTradeableItem(i)).length,
      progressLabel: milestoneLabel(progress),
      tiers, customers,
      haggleGlobalOff: !__settings.get("haggleEnabled"),
      history, historyActors, historyFilter: this._historyFilter,
      orders, stallOwner, specialsCount: (sys.specials ?? []).length,
      poolCount: rows.filter(r => r.pool).length
    });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.classList.toggle("black-market", !!this.document.system.blackMarket);

    const bind = (selector, handler) => el.querySelectorAll(selector).forEach(input => {
      input.addEventListener("change", ev => { ev.stopPropagation(); handler(ev.currentTarget); });
    });

    bind(".offer-field", input => {
      const key = input.closest("[data-key]").dataset.key;
      const prop = input.dataset.prop;
      let value = input.value;
      if (!["minRank", "minTier", "currency"].includes(prop)) value = Math.max(0, Math.floor(Number(value) || 0));
      if (prop === "deliveryDelay") value = Math.max(1, value);
      if (prop === "costQty") return this.#updateCostQty(key, Math.max(1, value));
      this.#updateOffer(key, { [prop]: value });
    });

    bind(".tier-field", input => {
      const tiers = foundry.utils.deepClone(this.document.system.tiers ?? []);
      const tier = tiers.find(tr => tr.id === input.closest("[data-tier-id]").dataset.tierId);
      if (!tier) return;
      tier[input.dataset.prop] = input.dataset.prop === "name" ? input.value : Math.max(0, Number(input.value) || 0);
      this.document.update({ "system.tiers": tiers });
    });

    bind(".debt-field", input => {
      const id = input.closest("[data-actor-id]").dataset.actorId;
      const debt = Math.max(0, Math.floor(Number(input.value) || 0));
      const update = { [`system.reputation.${id}.debt`]: debt };
      if (!debt) update[`system.reputation.${id}.debtDue`] = 0;
      this.document.update(update);
    });

    bind(".rep-field", input => {
      const id = input.closest("[data-actor-id]").dataset.actorId;
      this.document.update({ [`system.reputation.${id}.points`]: Math.floor(Number(input.value) || 0) });
    });

    bind(".history-filter", input => { this._historyFilter = input.value; this.render(); });

    const zone = el.querySelector(".merchant-editor");
    zone?.addEventListener("dragover", ev => {
      ev.preventDefault();
      zone.classList.add("drag-over");
      el.querySelectorAll(".cost-drop.hover").forEach(d => d.classList.remove("hover"));
      ev.target.closest?.(".cost-drop")?.classList.add("hover");
    });
    zone?.addEventListener("dragleave", ev => { if (!zone.contains(ev.relatedTarget)) zone.classList.remove("drag-over"); });
    zone?.addEventListener("drop", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.remove("drag-over");
      this.#handleDrop(ev);
    });
  }

  async #updateOffer(key, changes) {
    const [kind, id] = key.split(":");
    if (kind === "item") {
      const item = this.document.items.get(id);
      if (!item) return;
      const update = {};
      for (const [prop, value] of Object.entries(changes)) {
        if (prop === "price") update["system.price"] = value;
        else if (prop === "qty") update["system.quantity"] = value;
        else update[`flags.${HOST_ID}.${prop}`] = value;
      }
      return item.update(update);
    }
    const list = foundry.utils.deepClone(this.document.system.pokemon ?? []);
    const entry = list.find(p => p.id === id);
    if (!entry) return;
    Object.assign(entry, changes);
    return this.document.update({ "system.pokemon": list });
  }

  #updateCostQty(key, qty) {
    const offer = getOffers(this.document).find(o => o.key === key);
    if (offer?.cost) this.#updateOffer(key, { cost: { ...offer.cost, qty } });
  }

  async #handleDrop(event) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    this.element.querySelectorAll(".cost-drop.hover").forEach(d => d.classList.remove("hover"));

    const costDrop = event.target.closest?.(".cost-drop");
    if (costDrop) {
      const key = costDrop.closest("[data-key]").dataset.key;
      if (data?.type === "Item") {
        const item = await Item.implementation.fromDropData(data);
        if (!isTradeableItem(item)) return ui.notifications.warn(t("Notice.NotTradeable"));
        const prev = getOffers(this.document).find(o => o.key === key)?.cost;
        return this.#updateOffer(key, { cost: { type: "item", name: item.name, img: item.img, qty: prev?.type === "item" ? prev.qty : 1 } });
      }
      if (data?.type === "Actor") {
        const mon = await fromUuid(data.uuid);
        if (mon?.type !== "pokemon") return ui.notifications.warn(t("Merchant.OnlyPokemon"));
        return this.#updateOffer(key, { cost: {
          type: "pokemon", name: mon.system.species || mon.name, img: mon.img,
          dexId: Number(mon.system.pokedexId) || 0, species: mon.system.species || mon.name
        } });
      }
      return;
    }

    if (data?.type === "Actor") {
      const actor = await fromUuid(data.uuid);
      if (actor?.type === "trainer") return this.#addCustomer(actor);
      return this.#addPokemon(actor);
    }
    if (data?.type === "Item" || data?.type === "Folder") return this.#addItems(data);
  }

  async #addCustomer(actor) {
    if (this.document.system.reputation?.[actor.id]) return;
    await this.document.update({ [`system.reputation.${actor.id}`]: { points: 0, spent: 0 } });
    this._tab = "customers";
  }

  async #addPokemon(actor) {
    if (actor?.type !== "pokemon") return ui.notifications.warn(t("Merchant.OnlyPokemon"));
    const list = foundry.utils.deepClone(this.document.system.pokemon ?? []);
    list.push({
      id: foundry.utils.randomID(), uuid: actor.uuid, name: actor.name, img: actor.img,
      species: actor.system.species ?? "", price: 0, qty: 1, infinite: false, hidden: false,
      minRank: "none", minProgress: 0, minTier: "", limit: 0, cost: null, restockTo: 1
    });
    await this.document.update({ "system.pokemon": list });
  }

  async #addItems(data) {
    let items = [];
    if (data.type === "Item") {
      const item = await Item.implementation.fromDropData(data);
      if (item?.parent === this.document) return;
      if (item) items.push(item);
    } else {
      const folder = await fromUuid(data.uuid);
      if (folder?.type !== "Item") return;
      items = folder.pack ? await game.packs.get(folder.pack).getDocuments({ folder: folder.id }) : folder.contents;
    }

    const skipped = items.filter(i => !isTradeableItem(i)).length;
    const creations = [];
    let duplicates = 0;
    for (const item of items.filter(isTradeableItem)) {
      const exists = this.document.items.some(i => i.type === item.type && i.name === item.name)
        || creations.some(c => c.name === item.name);
      if (exists) { duplicates++; continue; }
      const obj = item.toObject();
      delete obj._id;
      delete obj.folder;
      delete obj.sort;
      if (item.pack) foundry.utils.setProperty(obj, "_stats.compendiumSource", item.uuid);
      else if (!item.parent) foundry.utils.setProperty(obj, "_stats.duplicateSource", item.uuid);
      const fromActor = !!item.parent;
      obj.system.quantity = fromActor ? itemQty(item) : 1;
      foundry.utils.setProperty(obj, `flags.${HOST_ID}.infinite`, !fromActor);
      if (fromActor) foundry.utils.setProperty(obj, `flags.${HOST_ID}.restockTo`, itemQty(item));
      creations.push(obj);
    }
    if (creations.length) await this.document.createEmbeddedDocuments("Item", creations);
    if (duplicates) ui.notifications.info(t("Merchant.Duplicates", { count: duplicates }));
    if (skipped) ui.notifications.warn(t("Merchant.SkippedTypes", { count: skipped }));
  }

  static #onEditImage() {
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({ type: "image", current: this.document.img, callback: path => this.document.update({ img: path }) }).browse();
  }

  static async #onOpenForPlayers() {
    const LIMITED = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
    if ((this.document.ownership.default ?? 0) < LIMITED) await this.document.update({ "ownership.default": LIMITED });
    send({ type: "openShop", merchantUuid: this.document.uuid });
    ui.notifications.info(t("Merchant.OpenedForPlayers", { name: this.document.name }));
  }

  static async #onRestockNow() {
    await restockMerchant(this.document);
    ui.notifications.info(t("Restock.Done", { name: this.document.name }));
  }

  static #onSaveTemplate() { saveTemplateDialog(this.document); }
  static #onApplyTemplate() { applyTemplateDialog(this.document); }

  static #onDeliverOrder(event, target) {
    deliverOrder(this.document, target.closest("[data-order-id]").dataset.orderId);
  }

  static async #onCancelOrder(event, target) {
    const ok = await DialogV2.confirm({ window: { title: t("Orders.Cancel") }, content: `<p>${t("Orders.CancelText")}</p>` });
    if (ok) cancelOrder(this.document, target.closest("[data-order-id]").dataset.orderId);
  }

  static #onRerollSpecials() {
    this.document.update({ "system.specials": drawSpecials(this.document) });
  }

  static #onPreview() { ShopWindow.open(this.document); }
  static #onOpenMonitor() { MerchantSheet.openMonitor(); }

  static #onSheetTab(event, target) {
    this._tab = target.dataset.tab;
    this.render();
  }

  static async #onEditOffer(event, target) {
    const [kind, id] = target.closest("[data-key]").dataset.key.split(":");
    if (kind === "item") return this.document.items.get(id)?.sheet.render(true);
    const entry = this.document.system.pokemon.find(p => p.id === id);
    (await fromUuid(entry?.uuid))?.sheet.render(true);
  }

  static async #onDeleteOffer(event, target) {
    const [kind, id] = target.closest("[data-key]").dataset.key.split(":");
    if (kind === "item") return this.document.items.get(id)?.delete();
    await this.document.update({ "system.pokemon": this.document.system.pokemon.filter(p => p.id !== id) });
  }

  static #onToggleFlag(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    const flag = target.dataset.flag;
    const offer = getOffers(this.document).find(o => o.key === key);
    if (offer) this.#updateOffer(key, { [flag]: !offer[flag] });
  }

  static #onToggleExpand(event, target) {
    const key = target.closest("[data-key]").dataset.key;
    if (this._expanded.has(key)) this._expanded.delete(key);
    else this._expanded.add(key);
    this.render();
  }

  static #onClearCost(event, target) {
    this.#updateOffer(target.closest("[data-key]").dataset.key, { cost: null });
  }

  static #onAddTier() {
    const tiers = foundry.utils.deepClone(this.document.system.tiers ?? []);
    const top = Math.max(0, ...tiers.map(tr => Number(tr.threshold) || 0));
    tiers.push({ id: foundry.utils.randomID(), name: t("Reputation.NewTier"), threshold: top + 10, discount: 0 });
    this.document.update({ "system.tiers": tiers });
  }

  static #onDeleteTier(event, target) {
    const id = target.closest("[data-tier-id]").dataset.tierId;
    this.document.update({ "system.tiers": (this.document.system.tiers ?? []).filter(tr => tr.id !== id) });
  }

  static #onRepAdjust(event, target) {
    const id = target.closest("[data-actor-id]").dataset.actorId;
    const delta = Number(target.dataset.delta) * (event.shiftKey ? 5 : 1);
    const current = Number(this.document.system.reputation?.[id]?.points) || 0;
    this.document.update({ [`system.reputation.${id}.points`]: current + delta });
  }

  static #onOpenActor(event, target) {
    game.actors.get(target.closest("[data-actor-id]").dataset.actorId)?.sheet.render(true);
  }

  static async #onClearHistory() {
    const ok = await DialogV2.confirm({
      window: { title: t("Merchant.History.ClearTitle") },
      content: `<p>${t("Merchant.History.ClearText")}</p>`
    });
    if (ok) this.document.update({ "system.history": [] });
  }

  static async #onResetLimits() {
    const ok = await DialogV2.confirm({
      window: { title: t("Merchant.History.ResetLimitsTitle") },
      content: `<p>${t("Merchant.History.ResetLimitsText")}</p>`
    });
    if (!ok) return;
    const update = {};
    for (const id of Object.keys(this.document.system.purchases ?? {})) Object.assign(update, delKey(`system.purchases`, id));
    if (Object.keys(update).length) this.document.update(update);
  }
}
