import {
  MODULE_ID, APP_ID, RANKS, getRules, getSetting, modLabel, modEffect, rankLabel, safeImg,
  computePrize, fmtMoney, fmtPercent, diceFormula, diceHTML, signed
} from "./constants.mjs";
import { createPrizeMessage, finalizeCard } from "./chat.mjs";
import { PrizeConfigApp } from "./config-app.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class PrizeMoneyApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: APP_ID,
    classes: ["pokerole-prizemoney", "prpm-calculator"],
    tag: "div",
    window: { title: "PRPM.App.Title", icon: "fa-solid fa-sack-dollar", resizable: true },
    position: { width: 620, height: "auto" },
    actions: {
      addOpponent: PrizeMoneyApp.#onAddOpponent,
      removeOpponent: PrizeMoneyApp.#onRemoveOpponent,
      importTokens: PrizeMoneyApp.#onImportTokens,
      roll: PrizeMoneyApp.#onRoll,
      award: PrizeMoneyApp.#onAward,
      openConfig: PrizeMoneyApp.#onOpenConfig
    }
  };

  static PARTS = {
    main: { template: `modules/${HOST_ID}/parts/prizemoney/templates/prize-app.hbs`, scrollable: [".prpm-scroll"] }
  };

  static async open() {
    if (!game.user.isGM) {
      ui.notifications.warn(game.i18n.localize("PRPM.GMOnly"));
      return null;
    }
    const existing = foundry.applications.instances.get(APP_ID);
    if (existing?.rendered) {
      existing.bringToFront();
      return existing;
    }
    if (existing) await existing.close({ animate: false }).catch(() => {});

    try {
      const app = new this();
      await app.render({ force: true });
      return app;
    } catch (err) {
      console.error("pokerole-prizemoney | Fenster konnte nicht geöffnet werden:", err);
      ui.notifications.error(game.i18n.format("PRPM.OpenError", { error: err?.message ?? err }));
      return null;
    }
  }

  constructor(options = {}) {
    super(options);
    this.prize = {
      opponents: [this.#newOpponent("standard")],
      modifiers: {},
      extraDice: 0,
      extraSuccesses: 0,
      customPercent: 0,
      flatBonus: 0,
      playerRoll: getSetting("playerRollDefault"),
      distribution: getSetting("distribution"),
      recipients: this.#buildRecipients(),
      roll: null
    };
  }

  static trainersOf(user) {
    if (!user) return [];
    return game.actors.filter(a => a.type === "trainer" && a.testUserPermission(user, "OWNER"))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  #newOpponent(rank, name = "", img = null) {
    return { name, rank, img, base: getRules().rankBase[rank] ?? 0 };
  }

  #buildRecipients() {
    return game.users.filter(u => !u.isGM).map(u => {
      const actors = PrizeMoneyApp.trainersOf(u);
      const actorId = (u.character && actors.some(a => a.id === u.character.id))
        ? u.character.id
        : (actors[0]?.id ?? "");
      return { userId: u.id, actorId, checked: u.active && !!actorId };
    });
  }

  get activeModifiers() {
    return getRules().modifiers.filter(m => this.prize.modifiers[m.id]);
  }

  get baseTotal() {
    return this.prize.opponents.reduce((s, o) => s + (Number(o.base) || 0), 0);
  }

  get dicePool() {
    const fromMods = this.activeModifiers.reduce((s, m) => s + m.dice, 0);
    return Math.max(0, getRules().baseDice + fromMods + (Number(this.prize.extraDice) || 0));
  }

  get bonusSuccesses() {
    const fromMods = this.activeModifiers.reduce((s, m) => s + m.successes, 0);
    return fromMods + (Number(this.prize.extraSuccesses) || 0);
  }

  get percent() {
    const fromMods = this.activeModifiers.reduce((s, m) => s + m.percent, 0);
    return fromMods + (Number(this.prize.customPercent) || 0);
  }

  get selectedRecipients() {
    return this.prize.recipients.filter(r => r.checked && r.actorId && game.actors.get(r.actorId));
  }

  static evaluateRoll(roll, threshold) {
    const results = roll ? roll.dice.flatMap(d => d.results.map(r => r.result)) : [];
    return { results, rolled: results.filter(r => r >= threshold).length };
  }

  #calc(rolledSuccesses) {
    const rules = getRules();
    return computePrize({
      base: this.baseTotal,
      successes: rolledSuccesses + this.bonusSuccesses,
      successValue: rules.successValue,
      percent: this.percent,
      flat: Number(this.prize.flatBonus) || 0,
      distribution: this.prize.distribution,
      count: this.selectedRecipients.length
    });
  }

  async _prepareContext(options) {
    const rules = getRules();
    return {
      opponents: this.prize.opponents.map(o => ({ ...o, img: safeImg(o.img) })),
      rankOptions: Object.fromEntries(RANKS.map(r => [r, rankLabel(r)])),
      modifiers: rules.modifiers.map(m => ({
        id: m.id,
        label: modLabel(m),
        effect: modEffect(m),
        checked: !!this.prize.modifiers[m.id]
      })),
      extraDice: this.prize.extraDice,
      extraSuccesses: this.prize.extraSuccesses,
      customPercent: this.prize.customPercent,
      flatBonus: this.prize.flatBonus,
      distSplit: this.prize.distribution === "split",
      playerRoll: this.prize.playerRoll,
      recipients: this.prize.recipients.map(r => {
        const user = game.users.get(r.userId);
        const actors = PrizeMoneyApp.trainersOf(user);
        return {
          ...r,
          userName: user?.name ?? "?",
          color: user?.color?.css ?? "#888",
          offline: !user?.active,
          hasActors: actors.length > 0,
          actorImg: safeImg(game.actors.get(r.actorId)?.img),
          actorOptions: Object.fromEntries(actors.map(a => [a.id, a.name]))
        };
      })
    };
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    const handler = this.#onChange.bind(this);
    this.element.addEventListener("change", handler);
    this.element.addEventListener("input", handler);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#refreshPreview();
  }

  #onChange(event) {
    const t = event.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
    if (event.type === "input" && (t.type === "checkbox" || t.type === "radio" || t.tagName === "SELECT")) return;

    const opp = t.closest(".prpm-opponent");
    const rec = t.closest(".prpm-recipient");
    const poolBefore = this.dicePool;

    if (opp) {
      const o = this.prize.opponents[Number(opp.dataset.index)];
      if (!o) return;
      switch (t.dataset.field) {
        case "name": o.name = t.value; break;
        case "rank": {
          o.rank = t.value;
          o.base = getRules().rankBase[o.rank] ?? o.base;
          opp.dataset.rank = o.rank;
          const baseInput = opp.querySelector('[data-field="base"]');
          if (baseInput) baseInput.value = o.base;
          break;
        }
        case "base": o.base = Math.max(0, parseInt(t.value) || 0); break;
      }
    }
    else if (rec) {
      const r = this.prize.recipients[Number(rec.dataset.index)];
      if (!r) return;
      if (t.dataset.field === "checked") {
        r.checked = t.checked;
        rec.classList.toggle("is-off", !t.checked);
      }
      if (t.dataset.field === "actorId") {
        r.actorId = t.value;
        const img = rec.querySelector("[data-avatar]");
        if (img) img.src = safeImg(game.actors.get(r.actorId)?.img);
      }
    }
    else if (t.dataset.mod) this.prize.modifiers[t.dataset.mod] = t.checked;
    else if (["extraDice", "extraSuccesses", "customPercent", "flatBonus"].includes(t.name)) {
      this.prize[t.name] = Number(t.value) || 0;
    }
    else if (t.name === "distribution" && t.checked) this.prize.distribution = t.value;
    else if (t.name === "playerRoll") {
      this.prize.playerRoll = t.checked;
      if (t.checked) this.prize.roll = null;
    }

    if (this.dicePool !== poolBefore) this.prize.roll = null;
    this.#refreshPreview();
  }

  #refreshPreview() {
    const el = this.element;
    if (!el) return;
    const L = k => game.i18n.localize(k);
    const F = (k, d) => game.i18n.format(k, d);
    const set = (key, value, html = false) => {
      for (const node of el.querySelectorAll(`[data-preview="${key}"]`)) {
        if (html) node.innerHTML = value; else node.textContent = value;
      }
    };

    const rules = getRules();
    const pool = this.dicePool;
    const bonusS = this.bonusSuccesses;
    const count = this.selectedRecipients.length;
    const roll = this.prize.roll;
    const poolText = bonusS ? `${diceFormula(pool)} ${signed(bonusS)}` : diceFormula(pool);

    set("base", fmtMoney(this.baseTotal));
    set("pool", `${poolText} · ${F("PRPM.App.Threshold", { n: rules.threshold })}`);
    set("metaPool", poolText);
    set("percent", fmtPercent(this.percent));
    set("count", String(count));
    set("metaCount", `${count} / ${this.prize.recipients.length}`);

    if (roll) {
      const { results, rolled } = PrizeMoneyApp.evaluateRoll(roll, rules.threshold);
      set("roll", diceHTML(results, rules.threshold) || "—", true);
      const total = rolled + bonusS;
      set("successes", bonusS ? `${rolled} ${signed(bonusS)} = ${total}` : String(rolled));
      const res = this.#calc(rolled);
      set("bonus", `${total} × ${fmtMoney(rules.successValue)} = ${fmtMoney(res.bonus)}`);
      set("total", fmtMoney(res.total));
      set("each", fmtMoney(res.each));
      set("avg", "");
    } else {
      const p = (7 - rules.threshold) / 6;
      const min = this.#calc(0);
      const max = this.#calc(pool);
      const avg = this.#calc(pool * p);
      const range = (a, b) => F("PRPM.App.Range", { min: fmtMoney(a), max: fmtMoney(b) });
      set("roll", `<span class="prpm-muted">${L(this.prize.playerRoll ? "PRPM.App.PlayersRoll" : "PRPM.App.NotRolled")}</span>`, true);
      set("successes", bonusS
        ? F("PRPM.App.SuccessRange", { min: bonusS, max: pool + bonusS, bonus: signed(bonusS) })
        : `0 – ${pool}`);
      set("bonus", range(min.bonus, max.bonus));
      set("total", range(min.total, max.total));
      set("each", range(min.each, max.each));
      set("avg", F("PRPM.App.Average", { avg: fmtMoney(Math.round(avg.total)) }));
    }

    const warn = el.querySelector('[data-preview="warning"]');
    if (warn) {
      warn.textContent = count === 0 ? L("PRPM.App.NeedRecipient") : "";
      warn.hidden = count > 0;
    }
    const rollBtn = el.querySelector('[data-action="roll"]');
    if (rollBtn) {
      rollBtn.disabled = pool === 0 || this.prize.playerRoll;
      rollBtn.dataset.tooltip = this.prize.playerRoll ? L("PRPM.App.RollDisabledPlayer") : "";
    }
    const awardLabel = el.querySelector('[data-preview="awardLabel"]');
    if (awardLabel) awardLabel.textContent = L(this.prize.playerRoll ? "PRPM.App.AwardPlayerRoll" : "PRPM.App.Award");
  }

  async #doRoll() {
    const pool = this.dicePool;
    if (pool <= 0) {
      this.prize.roll = null;
      return null;
    }
    const roll = await new Roll(`${pool}d6`).evaluate();
    if (game.dice3d) await game.dice3d.showForRoll(roll, game.user, false);
    this.prize.roll = roll;
    return roll;
  }

  static #onAddOpponent() {
    const last = this.prize.opponents.at(-1);
    this.prize.opponents.push(this.#newOpponent(last?.rank ?? "standard"));
    this.render();
  }

  static #onRemoveOpponent(event, target) {
    this.prize.opponents.splice(Number(target.dataset.index), 1);
    this.render();
  }

  static #onImportTokens() {
    const tokens = (canvas.tokens?.controlled ?? []).filter(t => t.actor?.type === "trainer");
    if (!tokens.length) {
      ui.notifications.warn(game.i18n.localize("PRPM.App.NoTrainerTokens"));
      return;
    }
    this.prize.opponents = tokens.map(t => {
      const rank = RANKS.includes(t.actor.system.rank) ? t.actor.system.rank : "standard";
      return this.#newOpponent(rank, t.name, t.actor.img);
    });
    this.render();
  }

  static async #onRoll() {
    await this.#doRoll();
    this.#refreshPreview();
  }

  static async #onAward(event, target) {
    if (this._awarding) return;
    this._awarding = true;
    if (target) target.disabled = true;
    try {
      await this.#award();
    } catch (err) {
      console.error("pokerole-prizemoney | Vergabe fehlgeschlagen:", err);
      ui.notifications.error(game.i18n.format("PRPM.AwardError", { error: err?.message ?? err }));
    } finally {
      this._awarding = false;
      if (target?.isConnected) target.disabled = false;
    }
  }

  async #award() {
    const L = k => game.i18n.localize(k);
    const recipients = this.selectedRecipients;
    if (!recipients.length) return ui.notifications.warn(L("PRPM.App.NeedRecipient"));

    const rules = getRules();
    const pool = this.dicePool;
    const playerRoll = this.prize.playerRoll && pool > 0;

    if (this.#calc(pool).each <= 0) return ui.notifications.warn(L("PRPM.App.ZeroPrize"));

    const card = {
      version: 2,
      pending: playerRoll,
      opponents: this.prize.opponents.map(o => ({
        name: o.name, rank: o.rank, base: Number(o.base) || 0, img: o.img ? safeImg(o.img) : null
      })),
      base: this.baseTotal,
      pool,
      threshold: rules.threshold,
      results: [],
      rolledSuccesses: 0,
      bonusSuccesses: this.bonusSuccesses,
      successValue: rules.successValue,
      bonus: 0,
      modifiers: this.activeModifiers.map(m => ({
        labelDe: m.labelDe, labelEn: m.labelEn, dice: m.dice, successes: m.successes, percent: m.percent
      })),
      extraDice: Number(this.prize.extraDice) || 0,
      extraSuccesses: Number(this.prize.extraSuccesses) || 0,
      customPercent: Number(this.prize.customPercent) || 0,
      flatBonus: Number(this.prize.flatBonus) || 0,
      percent: this.percent,
      total: 0,
      distribution: this.prize.distribution,
      remainder: 0,
      recipients: recipients.map(r => ({
        userId: r.userId,
        userName: game.users.get(r.userId)?.name ?? "",
        actorId: r.actorId,
        actorName: game.actors.get(r.actorId)?.name ?? "",
        amount: 0,
        claimed: false
      }))
    };

    if (!playerRoll) {
      let roll = this.prize.roll;
      if (pool > 0 && !roll) roll = await this.#doRoll();
      finalizeCard(card, roll, null);
    }

    const msg = await createPrizeMessage(card);
    if (!msg) throw new Error("ChatMessage.create returned no message");
    ui.notifications.info(L("PRPM.App.Sent"));
    this.close();
  }

  static #onOpenConfig() {
    new PrizeConfigApp().render({ force: true });
  }
}
