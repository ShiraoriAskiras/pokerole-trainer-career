import { MODULE_ID, t } from "../const.mjs";
import { send } from "../socket.mjs";
import { MERCHANT_TYPE, isMerchant, getOffers, getProgress, milestoneNames, milestoneLabel, pocketLabel } from "./common.mjs";
import { getEvents, isEventActive } from "./events.mjs";
import { restockAll, restockMerchant } from "./restock.mjs";
import { duplicateMerchant } from "./stock-templates.mjs";
import { deliverDueOrders } from "./orders.mjs";
import { getLottery, drawNumber, setPrize, setPrizeQty, setAutoDraw, DIGITS } from "../market/lottery.mjs";
import { isTradeableItem } from "../const.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

const POCKETS = ["item", "medicine", "pokeball", "ingredient", "berry", "pokedex", "heldItem", "battle", "medals", "keyItem", "miscItem"];
const esc = (v) => foundry.utils.escapeHTML(String(v ?? ""));

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class MerchantMonitor extends HandlebarsApplicationMixin(ApplicationV2) {

  static #instance = null;

  static DEFAULT_OPTIONS = {
    id: "pokerole-merchant-monitor",
    classes: ["pokerole-market", "merchant-monitor"],
    tag: "div",
    window: { title: "POKEROLE_MARKET.Monitor.Title", icon: "fas fa-map-location-dot", resizable: true },
    position: { width: 820, height: 700 },
    actions: {
      progressUp: MerchantMonitor.#onProgressUp,
      progressDown: MerchantMonitor.#onProgressDown,
      openSheet: MerchantMonitor.#onOpenSheet,
      toggleOpen: MerchantMonitor.#onToggleOpen,
      openForPlayers: MerchantMonitor.#onOpenForPlayers,
      viewToken: MerchantMonitor.#onViewToken,
      createMerchant: MerchantMonitor.#onCreateMerchant,
      toggleAnnounce: MerchantMonitor.#onToggleAnnounce,
      restockAll: MerchantMonitor.#onRestockAll,
      restockOne: MerchantMonitor.#onRestockOne,
      duplicate: MerchantMonitor.#onDuplicate,
      addEvent: MerchantMonitor.#onAddEvent,
      toggleEvent: MerchantMonitor.#onToggleEvent,
      deleteEvent: MerchantMonitor.#onDeleteEvent,
      drawLottery: MerchantMonitor.#onDrawLottery,
      clearPrize: MerchantMonitor.#onClearPrize,
      toggleAutoDraw: MerchantMonitor.#onToggleAutoDraw,
      openMarketplace: MerchantMonitor.#onOpenMarketplace,
      monTab: MerchantMonitor.#onMonTab
    }
  };

  static PARTS = {
    main: { template: `modules/${HOST_ID}/parts/market/templates/monitor.hbs`, scrollable: [".monitor-list"] }
  };

  static open() {
    if (!game.user.isGM) return;
    this.#instance ??= new this();
    this.#instance.render({ force: true });
    if (this.#instance.rendered) this.#instance.bringToFront();
  }

  static openMarketplace = () => {};

  _tab = "merchants";

  static refresh() {
    if (this.#instance?.rendered) this.#instance.render();
  }

  async _prepareContext() {
    const progress = getProgress();
    const names = milestoneNames();

    const merchants = game.actors.filter(m => isMerchant(m) && !m.system.stallOwner).map(m => {
      const offers = getOffers(m).filter(o => !o.hidden);
      const locked = offers.filter(o => o.minProgress > progress);
      const nextAt = locked.length ? Math.min(...locked.map(o => o.minProgress)) : null;
      const tokens = [];
      for (const scene of game.scenes) {
        for (const token of scene.tokens) {
          if (token.actorId === m.id) tokens.push({ sceneId: scene.id, tokenId: token.id, scene: scene.name, active: scene.active });
        }
      }
      return {
        id: m.id, name: m.name, img: m.img, sys: m.system,
        location: m.system.location, tokens,
        available: offers.length - locked.length,
        locked: locked.length,
        rankLocked: offers.filter(o => o.minProgress <= progress && o.minRank !== "none").length,
        pokemon: offers.filter(o => o.kind === "pokemon").length,
        unlockNext: offers.filter(o => o.minProgress === progress + 1).length,
        openOrders: (m.system.orders ?? []).filter(o => ["open", "ready"].includes(o.status)).length,
        debt: Object.values(m.system.reputation ?? {}).reduce((sum, r) => sum + (Number(r?.debt) || 0), 0),
        specials: (m.system.specials ?? []).length,
        next: nextAt !== null ? { at: milestoneLabel(nextAt), count: locked.filter(o => o.minProgress === nextAt).length } : null
      };
    }).sort((a, b) => (a.location || "~").localeCompare(b.location || "~") || a.name.localeCompare(b.name));

    const nextUnlocks = merchants.reduce((s, m) => s + m.unlockNext, 0);

    const events = getEvents().map(ev => ({
      ...ev,
      running: isEventActive(ev, progress),
      cheaper: (Number(ev.change) || 0) < 0,
      until: ev.endsAt !== null && ev.endsAt !== undefined ? milestoneLabel(ev.endsAt) : null,
      expired: ev.endsAt !== null && ev.endsAt !== undefined && progress >= ev.endsAt,
      targets: ev.merchants?.length
        ? ev.merchants.map(id => game.actors.get(id)?.name).filter(Boolean).join(", ")
        : t("Events.AllMerchants"),
      pocketNames: ev.pockets?.length ? ev.pockets.map(pocketLabel).join(", ") : t("Events.AllItems")
    }));

    const lottery = getLottery();
    const prizes = [];
    for (let d = DIGITS; d >= 1; d--) prizes.push({ digits: d, prize: lottery.prizes?.[d] ?? null });

    const stalls = game.actors.filter(m => isMerchant(m) && m.system.stallOwner).length;

    return {
      tab: this._tab,
      tabs: ["merchants", "events", "lottery"].map(id => ({ id, active: this._tab === id, label: t(`Monitor.Tab.${id}`),
        icon: { merchants: "fa-store", events: "fa-bullhorn", lottery: "fa-ticket" }[id] })),
      events, lottery: { ...lottery, prizes, claims: Object.keys(lottery.claims ?? {}).length },
      stalls,
      progress,
      currentName: names[progress] ?? "",
      nextName: names[progress + 1] ?? "",
      nextUnlocks,
      merchants,
      announce: __settings.get("announceUnlocks")
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector("input.milestone-name")?.addEventListener("change", async ev => {
      const names = foundry.utils.deepClone(milestoneNames());
      const value = ev.currentTarget.value.trim();
      if (value) names[getProgress()] = value;
      else delete names[getProgress()];
      await __settings.set("milestones", names);
    });
    this.element.querySelectorAll(".prize-row").forEach(row => {
      row.addEventListener("dragover", ev => { ev.preventDefault(); row.classList.add("hover"); });
      row.addEventListener("dragleave", () => row.classList.remove("hover"));
      row.addEventListener("drop", async ev => {
        ev.preventDefault();
        row.classList.remove("hover");
        const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
        if (data?.type !== "Item") return;
        const item = await Item.implementation.fromDropData(data);
        if (!isTradeableItem(item)) return ui.notifications.warn(t("Notice.NotTradeable"));
        await setPrize(row.dataset.digits, item, 1);
        this.render();
      });
    });
    this.element.querySelectorAll("input.prize-qty").forEach(input => input.addEventListener("change", async ev => {
      await setPrizeQty(ev.currentTarget.closest("[data-digits]").dataset.digits, ev.currentTarget.value);
      this.render();
    }));

    this.element.querySelector("input.progress-input")?.addEventListener("change", ev => {
      MerchantMonitor.setProgress(Math.max(0, Math.floor(Number(ev.currentTarget.value) || 0)));
    });
  }

  static async setProgress(value) {
    const before = getProgress();
    if (value === before) return;
    await __settings.set("storyProgress", value);
    if (value < before) return;

    const delivered = await deliverDueOrders(value);
    const restocked = await restockAll({ onlyAuto: true, progress: value });
    const lottery = getLottery();
    if (lottery.autoDraw && Object.keys(lottery.prizes ?? {}).length) await drawNumber();
    if (delivered || restocked) ui.notifications.info(t("Monitor.ProgressSummary", { delivered, restocked }));

    const unlocked = [];
    for (const m of game.actors.filter(a => isMerchant(a) && !a.system.stallOwner)) {
      const fresh = getOffers(m).filter(o => !o.hidden && o.minProgress > before && o.minProgress <= value);
      if (fresh.length) unlocked.push({ merchant: m, offers: fresh });
    }
    if (!unlocked.length) return;

    const count = unlocked.reduce((s, u) => s + u.offers.length, 0);
    ui.notifications.info(t("Monitor.Unlocked", { count, merchants: unlocked.length }));

    if (!__settings.get("announceUnlocks")) return;
    const visible = unlocked.filter(u => u.merchant.system.open && !u.merchant.system.blackMarket);
    if (!visible.length) return;
    const esc = foundry.utils.escapeHTML;
    const list = visible.map(u => {
      const where = u.merchant.system.location ? ` <em>(${esc(u.merchant.system.location)})</em>` : "";
      return `<li><img src="${u.merchant.img}" width="20" height="20"> <strong>${esc(u.merchant.name)}</strong>${where}</li>`;
    }).join("");
    await ChatMessage.create({
      content: `<div class="pokerole-market-log"><h3><i class="fas fa-store"></i> ${t("Monitor.AnnounceTitle")}</h3><ul>${list}</ul></div>`,
      speaker: { alias: t("Chat.Speaker") }
    });
  }

  static #onProgressUp() { MerchantMonitor.setProgress(getProgress() + 1); }
  static #onProgressDown() { MerchantMonitor.setProgress(Math.max(0, getProgress() - 1)); }

  static #merchant(target) {
    return game.actors.get(target.closest("[data-merchant-id]").dataset.merchantId);
  }

  static #onOpenSheet(event, target) { MerchantMonitor.#merchant(target)?.sheet.render(true); }

  static #onToggleOpen(event, target) {
    const m = MerchantMonitor.#merchant(target);
    m?.update({ "system.open": !m.system.open });
  }

  static async #onOpenForPlayers(event, target) {
    const m = MerchantMonitor.#merchant(target);
    if (!m) return;
    const LIMITED = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
    if ((m.ownership.default ?? 0) < LIMITED) await m.update({ "ownership.default": LIMITED });
    send({ type: "openShop", merchantUuid: m.uuid });
    ui.notifications.info(t("Merchant.OpenedForPlayers", { name: m.name }));
  }

  static async #onViewToken(event, target) {
    const { sceneId, tokenId } = target.dataset;
    const scene = game.scenes.get(sceneId);
    if (!scene) return;
    if (canvas.scene?.id !== sceneId) await scene.view();
    const token = canvas.tokens?.get(tokenId);
    if (token) {
      await canvas.animatePan({ x: token.center.x, y: token.center.y, scale: Math.max(canvas.stage.scale.x, 1) });
      token.control({ releaseOthers: true });
    }
  }

  static async #onCreateMerchant() {
    const actor = await Actor.implementation.create({ name: t("Monitor.NewMerchant"), type: MERCHANT_TYPE });
    actor?.sheet.render(true);
  }

  static #onMonTab(event, target) { this._tab = target.dataset.tab; this.render(); }
  static #onOpenMarketplace() { MerchantMonitor.openMarketplace(); }

  static async #onRestockAll() {
    const n = await restockAll();
    ui.notifications.info(t("Restock.AllDone", { n }));
  }

  static async #onRestockOne(event, target) {
    const m = MerchantMonitor.#merchant(target);
    if (!m) return;
    await restockMerchant(m);
    ui.notifications.info(t("Restock.Done", { name: m.name }));
  }

  static #onDuplicate(event, target) {
    const m = MerchantMonitor.#merchant(target);
    if (m) duplicateMerchant(m);
  }

  static async #saveEvents(mutate) {
    const list = foundry.utils.deepClone(getEvents());
    mutate(list);
    await __settings.set("events", list);
  }

  static async #onAddEvent() {
    const progress = getProgress();
    const merchants = game.actors.filter(m => isMerchant(m) && !m.system.stallOwner)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(m => `<label class="chip"><input type="checkbox" name="m_${m.id}"> ${esc(m.name)}${m.system.blackMarket ? " 🎭" : ""}</label>`).join("");
    const pockets = POCKETS.map(p => `<label class="chip"><input type="checkbox" name="p_${p}"> ${esc(pocketLabel(p))}</label>`).join("");
    const content = `
      <div class="pokerole-event-form">
        <div class="form-group"><label>${t("Events.Name")}</label><input type="text" name="name" placeholder="${t("Events.NamePlaceholder")}" autofocus></div>
        <div class="form-group"><label>${t("Events.Change")}</label><input type="number" name="change" value="-20" step="5"></div>
        <p class="hint">${t("Events.ChangeHint")}</p>
        <fieldset><legend>${t("Events.Merchants")}</legend><p class="hint">${t("Events.MerchantsHint")}</p><div class="chips">${merchants}</div></fieldset>
        <fieldset><legend>${t("Events.Pockets")}</legend><p class="hint">${t("Events.PocketsHint")}</p><div class="chips">${pockets}</div>
          <label class="chip"><input type="checkbox" name="includePokemon"> ${t("Events.IncludePokemon")}</label></fieldset>
        <div class="form-group"><label>${t("Events.Duration")}</label>
          <select name="duration">
            <option value="next">${t("Events.DurationNext", { at: milestoneLabel(progress + 1) })}</option>
            <option value="manual">${t("Events.DurationManual")}</option>
            <option value="until">${t("Events.DurationUntil")}</option>
          </select>
          <input type="number" name="until" min="${progress + 1}" value="${progress + 2}">
        </div>
      </div>`;
    const data = await foundry.applications.api.DialogV2.wait({
      window: { title: t("Events.New"), icon: "fas fa-bullhorn" },
      position: { width: 520 },
      content,
      buttons: [
        { action: "ok", label: t("Events.Start"), icon: "fas fa-bullhorn", default: true, callback: (e, b) => {
          const f = b.form.elements;
          const checked = (prefix) => [...b.form.querySelectorAll(`input[type=checkbox][name^="${prefix}"]:checked`)].map(i => i.name.slice(prefix.length));
          const duration = f.duration.value;
          return {
            id: foundry.utils.randomID(),
            name: f.name.value.trim() || t("Events.Unnamed"),
            change: Math.max(-100, Math.round(Number(f.change.value) || 0)),
            merchants: checked("m_"), pockets: checked("p_"), includePokemon: f.includePokemon.checked,
            endsAt: duration === "manual" ? null : duration === "next" ? progress + 1 : Math.max(progress + 1, Math.floor(Number(f.until.value) || progress + 1)),
            active: true, created: Date.now()
          };
        } },
        { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
      ],
      rejectClose: false
    });
    if (!data) return;
    await MerchantMonitor.#saveEvents(list => list.push(data));
    this._tab = "events";
    this.render();
  }

  static async #onToggleEvent(event, target) {
    const id = target.closest("[data-event-id]").dataset.eventId;
    await MerchantMonitor.#saveEvents(list => { const ev = list.find(x => x.id === id); if (ev) ev.active = ev.active === false; });
  }

  static async #onDeleteEvent(event, target) {
    const id = target.closest("[data-event-id]").dataset.eventId;
    await MerchantMonitor.#saveEvents(list => list.splice(list.findIndex(x => x.id === id), 1));
  }

  static async #onDrawLottery() {
    const l = await drawNumber();
    ui.notifications.info(t("Lottery.NewNumber", { number: l.number }));
    this.render();
  }

  static async #onClearPrize(event, target) {
    await setPrize(target.closest("[data-digits]").dataset.digits, null);
    this.render();
  }

  static async #onToggleAutoDraw() {
    await setAutoDraw(!getLottery().autoDraw);
    this.render();
  }

  static async #onToggleAnnounce() {
    await __settings.set("announceUnlocks", !__settings.get("announceUnlocks"));
    this.render();
  }
}
