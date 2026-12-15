import { MODULE_ID, t, isEnabled } from "./const.mjs";
import { registerSocket, onMessage } from "./socket.mjs";
import { gmHandle, gmOnUserConnected } from "./gm-authority.mjs";
import { clientHandle, startTrade } from "./client.mjs";
import { MERCHANT_TYPE, isMerchant } from "./merchant/common.mjs";
import { MerchantData } from "./merchant/data-model.mjs";
import { patchSystemActor } from "./merchant/compat.mjs";
import { MerchantSheet } from "./merchant/merchant-sheet.mjs";
import { ShopWindow } from "./merchant/shop-window.mjs";
import { shopGmHandle } from "./merchant/shop-authority.mjs";
import { MerchantMonitor } from "./merchant/monitor.mjs";
import { resetPriceCache } from "./merchant/pricing.mjs";
import { defaultTiers } from "./merchant/reputation.mjs";
import { CurrencyConfig } from "./economy/currency-config.mjs";
import { WalletApp } from "./economy/wallet.mjs";
import { injectSheetWallet } from "./economy/sheet-wallet.mjs";
import { stallGmHandle } from "./market/stall.mjs";
import { Marketplace } from "./market/marketplace.mjs";
import { onLotteryDraw } from "./market/lottery.mjs";
import { isActiveGMSelf } from "./const.mjs";
import { HOST_ID, partHandle, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");
const __part = partHandle("market");

const refreshMerchantViews = () => {
  ShopWindow.refreshAll();
  MerchantMonitor.refresh();
  Marketplace.refresh();
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof MerchantSheet && app.rendered) app.render();
  }
};

Hooks.once("init", () => {
  __settings.register("enabled", {
    name: "POKEROLE_MARKET.Settings.Enabled.Name",
    hint: "POKEROLE_MARKET.Settings.Enabled.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  __settings.register("chatLog", {
    name: "POKEROLE_MARKET.Settings.ChatLog.Name",
    hint: "POKEROLE_MARKET.Settings.ChatLog.Hint",
    scope: "world", config: true, type: String, default: "gm",
    choices: {
      none: "POKEROLE_MARKET.Settings.ChatLog.None",
      gm: "POKEROLE_MARKET.Settings.ChatLog.GM",
      public: "POKEROLE_MARKET.Settings.ChatLog.Public"
    }
  });

  __settings.register("storyProgress", {
    scope: "world", config: false, type: Number, default: 0, onChange: refreshMerchantViews
  });
  __settings.register("milestones", {
    scope: "world", config: false, type: Object, default: {}, onChange: refreshMerchantViews
  });
  __settings.register("haggleEnabled", {
    name: "POKEROLE_MARKET.Settings.HaggleEnabled.Name",
    hint: "POKEROLE_MARKET.Settings.HaggleEnabled.Hint",
    scope: "world", config: true, type: Boolean, default: true, onChange: refreshMerchantViews
  });
  __settings.register("premierBallUuid", {
    name: "POKEROLE_MARKET.Settings.PremierBall.Name",
    hint: "POKEROLE_MARKET.Settings.PremierBall.Hint",
    scope: "world", config: true, type: String, default: "", onChange: refreshMerchantViews
  });
  __settings.register("currencies", {
    scope: "world", config: false, type: Array, default: [], onChange: () => {
      refreshMerchantViews();
      for (const actor of game.actors.filter(a => a.type === "trainer" && a.sheet?.rendered)) actor.sheet.render();
    }
  });
  __settings.registerMenu("currencyMenu", {
    name: "POKEROLE_MARKET.Currency.MenuName",
    label: "POKEROLE_MARKET.Currency.MenuLabel",
    hint: "POKEROLE_MARKET.Currency.MenuHint",
    icon: "fas fa-coins",
    type: CurrencyConfig,
    restricted: true
  });
  __settings.register("events", {
    scope: "world", config: false, type: Array, default: [], onChange: refreshMerchantViews
  });
  __settings.register("stockTemplates", {
    scope: "world", config: false, type: Array, default: []
  });
  __settings.register("lottery", {
    scope: "world", config: false, type: Object, default: {}, onChange: refreshMerchantViews
  });
  __settings.register("announceUnlocks", {
    scope: "world", config: false, type: Boolean, default: false
  });

  CONFIG.Actor.dataModels[MERCHANT_TYPE] = MerchantData;
  CONFIG.Actor.typeIcons ??= {};
  CONFIG.Actor.typeIcons[MERCHANT_TYPE] = "fas fa-store";
  patchSystemActor();
  foundry.documents.collections.Actors.registerSheet(MODULE_ID, MerchantSheet, {
    types: [MERCHANT_TYPE],
    makeDefault: true,
    label: "POKEROLE_MARKET.Merchant.SheetLabel"
  });
  MerchantSheet.openMonitor = () => MerchantMonitor.open();
  MerchantMonitor.openMarketplace = () => Marketplace.open();
});

Hooks.once("ready", () => {
  registerSocket();
  onMessage(gmHandle);
  onMessage(clientHandle);
  onMessage(shopGmHandle);
  onMessage(stallGmHandle);
  onMessage(msg => { if (msg.type === "lotteryDraw" && isActiveGMSelf()) onLotteryDraw(msg); });
  onMessage(msg => {
    if (msg.type === "shopResult") ShopWindow.handleResult(msg);
    if (msg.type === "haggleResult") ShopWindow.handleHaggle(msg);
    if (msg.type === "orderResult") ShopWindow.handleOrderResult(msg);
    if (msg.type === "lotteryResult") ShopWindow.handleLottery(msg);
    if (msg.type === "stallResult") Marketplace.handleResult(msg);
    if (msg.type === "stallSold" && msg.userIds?.includes(game.user.id)) {
      ui.notifications.info(t("Stall.SoldNotice", { buyer: msg.buyer, stall: msg.stallName, earned: msg.earned }));
    }
    if (msg.type === "openShop" && !game.user.isGM) {
      const merchant = fromUuidSync(msg.merchantUuid);
      if (merchant?.testUserPermission(game.user, "LIMITED")) ShopWindow.open(merchant);
    }
  });
  __part.api = {
    startTrade,
    openMonitor: () => MerchantMonitor.open(),
    getProgress: () => __settings.get("storyProgress"),
    setProgress: (value) => MerchantMonitor.setProgress(value),
    openShop: (merchant) => ShopWindow.open(typeof merchant === "string" ? fromUuidSync(merchant) : merchant),
    openMarketplace: (actor) => Marketplace.open(actor),
    openWallet: (actor) => WalletApp.open(typeof actor === "string" ? fromUuidSync(actor) : actor)
  };
});

Hooks.on("userConnected", gmOnUserConnected);

Hooks.on("preCreateActor", (actor, data) => {
  if (!isMerchant(actor)) return;
  const changes = {
    "prototypeToken.actorLink": true,
    "prototypeToken.displayBars": CONST.TOKEN_DISPLAY_MODES.NONE,
    "prototypeToken.disposition": CONST.TOKEN_DISPOSITIONS.NEUTRAL,
    "ownership.default": CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED
  };
  if (!data.img || data.img === CONST.DEFAULT_TOKEN) changes.img = "icons/svg/item-bag.svg";
  if (!data.system?.tiers?.length && !data.system?.stallOwner) changes["system.tiers"] = defaultTiers();
  actor.updateSource(changes);
});

Hooks.on("updateActor", actor => {
  ShopWindow.refreshFor(actor);
  WalletApp.refreshFor(actor);
  if (isMerchant(actor)) { MerchantMonitor.refresh(); Marketplace.refresh(); }
  if (actor.type === "trainer") Marketplace.refresh();
});
Hooks.on("createActor", actor => { if (isMerchant(actor)) { MerchantMonitor.refresh(); Marketplace.refresh(); } });
Hooks.on("deleteActor", actor => {
  ShopWindow.closeFor(actor);
  if (isMerchant(actor)) { MerchantMonitor.refresh(); Marketplace.refresh(); }
});
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, item => {
    if (!item.parent) return resetPriceCache();
    ShopWindow.refreshFor(item.parent);
    Marketplace.refresh();
    if (isMerchant(item.parent)) MerchantMonitor.refresh();
  });
}
for (const hook of ["createToken", "deleteToken"]) Hooks.on(hook, () => MerchantMonitor.refresh());

Hooks.on("getSceneControlButtons", controls => {
  if (!controls.tokens?.tools) return;
  if (isEnabled()) controls.tokens.tools.pokeroleMarketplace = {
    name: "pokeroleMarketplace",
    title: "POKEROLE_MARKET.Stall.Marketplace",
    icon: "fas fa-shop",
    order: 98,
    button: true,
    onChange: () => Marketplace.open()
  };
  if (!game.user.isGM) return;
  controls.tokens.tools.pokeroleMerchants = {
    name: "pokeroleMerchants",
    title: "POKEROLE_MARKET.Monitor.Title",
    icon: "fas fa-store",
    order: 99,
    button: true,
    onChange: () => MerchantMonitor.open()
  };
});

Hooks.on("renderActorDirectory", (app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html[0];
  const actions = root?.querySelector(".header-actions");
  if (!actions || actions.querySelector(".pokerole-merchant-monitor")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pokerole-merchant-monitor";
  btn.innerHTML = `<i class="fas fa-map-location-dot"></i> ${t("Monitor.Title")}`;
  btn.addEventListener("click", () => MerchantMonitor.open());
  actions.append(btn);
});

Hooks.on("getUserContextOptions", (app, options) => {
  const userOf = (li) => game.users.get((li instanceof HTMLElement ? li : li?.[0])?.dataset.userId);
  const show = li => {
    const user = userOf(li);
    return isEnabled() && !!user && !user.isSelf && user.active;
  };
  const label = "POKEROLE_MARKET.Menu.Offer";
  const icon = '<i class="fas fa-right-left"></i>';
  if ((game.release?.generation ?? 13) >= 14) {
    options.push({ label, icon, visible: show, onClick: (event, target) => startTrade(userOf(target)?.id) });
  } else {
    options.push({ name: label, icon, condition: show, callback: li => startTrade(userOf(li)?.id) });
  }
});

Hooks.on("renderActorSheetV2", (app, element) => injectSheetWallet(app, element));

Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
  const actor = app.document;
  if (actor?.type !== "trainer" || !actor.isOwner) return;
  app.options.actions.pokeroleMarket ??= function () { startTrade(undefined, this.document); };
  app.options.actions.pokeroleWallet ??= function () { WalletApp.open(this.document); };
  app.options.actions.pokeroleMarketplace ??= function () { Marketplace.open(this.document); };
  if (isEnabled()) controls.push({ icon: "fas fa-right-left", label: "POKEROLE_MARKET.Menu.Trade", action: "pokeroleMarket" });
  controls.push({ icon: "fas fa-wallet", label: "POKEROLE_MARKET.Wallet.Menu", action: "pokeroleWallet" });
  controls.push({ icon: "fas fa-shop", label: "POKEROLE_MARKET.Stall.Marketplace", action: "pokeroleMarketplace" });
});
