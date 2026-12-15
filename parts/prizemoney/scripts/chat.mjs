import {
  MODULE_ID, SOCKET, getSetting, esc, fmtMoney, fmtPercent, signed, safeImg,
  modLabel, modEffect, rankLabel, diceFormula, diceHTML, computePrize, FALLBACK_IMG
} from "./constants.mjs";
import { HOST_ID, partSocket } from "../../../scripts/merged/shared.mjs";
const __socket = partSocket("prizemoney");

export async function createPrizeMessage(card) {
  const data = {
    speaker: { alias: game.i18n.localize("PRPM.Card.Title") },
    content: buildCardHTML(card),
    flags: { [HOST_ID]: { card } }
  };
  const whisper = whisperTargets(card);
  if (whisper) data.whisper = whisper;
  return ChatMessage.create(data);
}

function whisperTargets(card) {
  if (getSetting("chatVisibility") !== "whisper") return null;
  const ids = new Set(card.recipients.map(r => r.userId));
  game.users.filter(u => u.isGM).forEach(u => ids.add(u.id));
  return [...ids];
}

export function finalizeCard(card, roll, rolledBy = null) {
  const results = roll ? roll.dice.flatMap(d => d.results.map(r => r.result)) : [];
  const rolled = results.filter(r => r >= card.threshold).length;
  const res = computePrize({
    base: card.base,
    successes: rolled + card.bonusSuccesses,
    successValue: card.successValue,
    percent: card.percent,
    flat: card.flatBonus,
    distribution: card.distribution,
    count: card.recipients.length
  });
  Object.assign(card, {
    pending: false,
    rolledBy,
    results,
    rolledSuccesses: rolled,
    bonus: res.bonus,
    total: res.total,
    remainder: res.remainder
  });
  for (const r of card.recipients) r.amount = res.each;
  return card;
}

function pendingRange(card) {
  const calc = s => computePrize({
    base: card.base, successes: s, successValue: card.successValue, percent: card.percent,
    flat: card.flatBonus, distribution: card.distribution, count: card.recipients.length
  });
  return { min: calc(card.bonusSuccesses), max: calc(card.pool + card.bonusSuccesses) };
}

export function buildCardHTML(card) {
  const L = k => game.i18n.localize(k);
  const F = (k, d) => game.i18n.format(k, d);
  const showBreakdown = game.user.isGM || getSetting("showBreakdown");
  const pending = !!card.pending;
  const isV2 = card.version === 2;
  const parts = [];

  const names = (card.opponents ?? []).map(o => o.name).filter(Boolean);
  const subtitle = names.length
    ? F("PRPM.Card.VictoryOver", { names: names.join(", ") })
    : L("PRPM.Card.Victory");

  parts.push(`<div class="prpm-card${pending ? " is-pending" : ""}">`);
  parts.push(`<header class="prpm-card-header">
    <span class="prpm-ball" aria-hidden="true"></span>
    <span class="prpm-card-titles">
      <span class="prpm-card-title">${esc(L("PRPM.Card.Title"))}</span>
      <span class="prpm-card-sub">${esc(subtitle)}</span>
    </span>
  </header>`);
  parts.push(`<div class="prpm-card-body">`);

  if (showBreakdown && isV2) {
    if (card.opponents?.length) {
      parts.push(`<div class="prpm-opps">`);
      for (const o of card.opponents) {
        parts.push(`<div class="prpm-opp" data-rank="${esc(o.rank)}">
          <img src="${esc(safeImg(o.img))}" alt="">
          <span class="prpm-opp-info">
            <span class="prpm-opp-name">${esc(o.name || L("PRPM.Card.Opponent"))}</span>
            <span class="prpm-rank-badge">${esc(rankLabel(o.rank))}</span>
          </span>
          <span class="prpm-opp-base">${esc(fmtMoney(o.base))}</span>
        </div>`);
      }
      parts.push(`</div>`);
    }

    const rows = [];
    rows.push(row(esc(L("PRPM.Card.Base")), esc(fmtMoney(card.base)), "is-strong"));

    const mods = (card.modifiers ?? []).map(m =>
      `<span class="prpm-tag"><i class="fa-solid fa-star"></i> ${esc(modLabel(m))} <em>${esc(modEffect(m))}</em></span>`);
    const extra = { dice: card.extraDice, successes: card.extraSuccesses, percent: card.customPercent };
    if (extra.dice || extra.successes || extra.percent) {
      mods.push(`<span class="prpm-tag"><i class="fa-solid fa-plus"></i> ${esc(L("PRPM.Card.Extra"))} <em>${esc(modEffect(extra))}</em></span>`);
    }
    if (mods.length) parts.push(`<div class="prpm-tags">${mods.join("")}</div>`);

    if (pending) {
      const bonusText = card.bonusSuccesses
        ? ` · ${esc(F(Math.abs(card.bonusSuccesses) === 1 ? "PRPM.Effect.Success" : "PRPM.Effect.Successes", { n: signed(card.bonusSuccesses) }))}`
        : "";
      rows.push(row(esc(L("PRPM.App.Pool")), `${esc(diceFormula(card.pool))}${bonusText}`));
    } else {
      if (card.pool > 0) {
        rows.push(row(esc(diceFormula(card.pool)), `<span class="prpm-dice">${diceHTML(card.results, card.threshold)}</span>`));
      }
      if (card.rolledBy) {
        const who = game.users.get(card.rolledBy)?.name ?? "?";
        rows.push(row(esc(L("PRPM.Card.RolledBy")), `<span class="prpm-roller"><i class="fa-solid fa-dice"></i> ${esc(who)}</span>`));
      }
      const totalS = Math.max(0, card.rolledSuccesses + card.bonusSuccesses);
      const sText = card.bonusSuccesses
        ? `${card.rolledSuccesses} ${signed(card.bonusSuccesses)} = ${totalS}`
        : String(totalS);
      rows.push(row(esc(L("PRPM.Card.Successes")), esc(sText)));
      rows.push(row(esc(L("PRPM.Card.SuccessBonus")),
        esc(`${totalS} × ${fmtMoney(card.successValue)} = ${fmtMoney(card.bonus)}`), "is-strong"));
    }
    if (card.percent) rows.push(row(esc(L("PRPM.Card.Percent")), esc(fmtPercent(card.percent))));
    if (card.flatBonus) rows.push(row(esc(L("PRPM.Card.FlatBonus")), esc(`${card.flatBonus > 0 ? "+" : "−"}${fmtMoney(Math.abs(card.flatBonus))}`)));
    parts.push(`<div class="prpm-breakdown">${rows.join("")}</div>`);
  }

  if (pending) {
    const { min, max } = pendingRange(card);
    parts.push(`<div class="prpm-total is-range">
      <span class="prpm-total-label">${esc(L("PRPM.Card.Possible"))}</span>
      <strong>${esc(`${fmtMoney(min.total)} – ${fmtMoney(max.total)}`)}</strong>
    </div>`);
    parts.push(`<div class="prpm-pending-box">
      <p>${esc(L("PRPM.Card.WaitingForRoll"))}</p>
      <button type="button" class="prpm-roll"><i class="fa-solid fa-dice"></i> ${esc(F("PRPM.Card.RollButton", { formula: diceFormula(card.pool) }))}</button>
    </div>`);
  } else {
    parts.push(`<div class="prpm-total">
      <span class="prpm-total-label">${esc(L("PRPM.Card.Total"))}</span>
      <strong>${esc(fmtMoney(card.total))}</strong>
    </div>`);
  }

  let distText = card.distribution === "split"
    ? F("PRPM.Card.Split", { count: card.recipients.length })
    : L("PRPM.Card.Each");
  if (!pending && card.distribution === "split" && card.remainder > 0) {
    distText += " " + F("PRPM.Card.Remainder", { amount: fmtMoney(card.remainder) });
  }
  parts.push(`<p class="prpm-dist">${esc(distText)}</p>`);

  parts.push(`<ul class="prpm-recipients">`);
  card.recipients.forEach((r, i) => {
    const user = game.users.get(r.userId);
    const actor = game.actors.get(r.actorId);
    const actorName = actor?.name ?? r.actorName;
    const userName = user?.name ?? r.userName;
    const color = user?.color?.css ?? "#888";
    const img = actor ? safeImg(actor.img) : FALLBACK_IMG;

    let action;
    if (pending) {
      action = `<span class="prpm-waiting"><i class="fa-solid fa-hourglass-half"></i> ${esc(L("PRPM.Card.WaitingShort"))}</span>`;
    } else if (r.claimed) {
      const byGM = r.claimedBy && r.claimedBy !== r.userId;
      const tip = game.user.isGM && r.before !== undefined
        ? ` data-tooltip="${esc(F("PRPM.Card.MoneyChange", { before: fmtMoney(r.before), after: fmtMoney(r.after) }))}"`
        : "";
      action = `<span class="prpm-claimed"${tip}><i class="fa-solid fa-circle-check"></i> ${esc(L(byGM ? "PRPM.Card.ClaimedByGM" : "PRPM.Card.Claimed"))}</span>`;
    } else if (!actor) {
      action = `<span class="prpm-missing">${esc(L("PRPM.Card.Missing"))}</span>`;
    } else if (!(r.amount > 0)) {
      action = `<span class="prpm-waiting">${esc(L("PRPM.Card.NothingToClaim"))}</span>`;
    } else {
      action = `<button type="button" class="prpm-claim" data-index="${i}"><i class="fa-solid fa-hand-holding-dollar"></i> ${esc(L("PRPM.Card.Claim"))}</button>`;
    }

    const amount = pending ? "? " + L("PRPM.CurrencyShort") : fmtMoney(r.amount);
    parts.push(`<li class="prpm-rec${r.claimed ? " is-claimed" : ""}" style="--prpm-user-color:${esc(color)}">
      <img class="prpm-avatar" src="${esc(img)}" alt="">
      <span class="prpm-who"><strong>${esc(actorName)}</strong><small>${esc(userName)}</small></span>
      <span class="prpm-amount">${esc(amount)}</span>
      <span class="prpm-action">${action}</span>
    </li>`);
  });
  parts.push(`</ul></div></div>`);
  return parts.join("");

  function row(label, value, cls = "") {
    return `<div class="prpm-line ${cls}"><span class="prpm-label">${label}</span><span class="prpm-value">${value}</span></div>`;
  }
}

export function onRenderChatMessage(message, html) {
  const card = message.getFlag?.(HOST_ID, "card");
  if (!card) return;
  const container = html.querySelector(".prpm-card");
  if (!container) return;

  html.classList.add("prpm-message");

  const wrapper = document.createElement("div");
  wrapper.innerHTML = buildCardHTML(card);
  const fresh = wrapper.firstElementChild;
  container.replaceWith(fresh);

  const rollBtn = fresh.querySelector("button.prpm-roll");
  if (rollBtn) {
    const involved = game.user.isGM || card.recipients.some(r => r.userId === game.user.id);
    if (!involved) {
      rollBtn.disabled = true;
      rollBtn.dataset.tooltip = game.i18n.localize("PRPM.Card.OnlyInvolved");
    } else {
      rollBtn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!game.users.activeGM) return ui.notifications.warn(game.i18n.localize("PRPM.Notify.NoGM"));
        rollBtn.disabled = true;
        sendRequest({ type: "roll", messageId: message.id, userId: game.user.id });
      });
    }
  }

  const gmCanClaim = game.user.isGM && getSetting("gmCanClaim");
  for (const btn of fresh.querySelectorAll("button.prpm-claim")) {
    const index = Number(btn.dataset.index);
    const r = card.recipients[index];
    const isOwner = game.user.id === r.userId;

    if (!isOwner && !gmCanClaim) {
      btn.disabled = true;
      const name = game.users.get(r.userId)?.name ?? r.userName;
      btn.dataset.tooltip = game.i18n.format("PRPM.Card.OnlyFor", { name });
      continue;
    }
    if (!isOwner) {
      btn.classList.add("prpm-gm-override");
      btn.dataset.tooltip = game.i18n.localize("PRPM.Card.GMOverride");
    }
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!game.users.activeGM) return ui.notifications.warn(game.i18n.localize("PRPM.Notify.NoGM"));
      btn.disabled = true;
      sendRequest({ type: "claim", messageId: message.id, index, userId: game.user.id });
    });
  }
}

function sendRequest(payload) {
  if (game.users.activeGM?.isSelf) return handleRequest(payload);
  __socket.emit(payload);
}

export function handleSocket(data) {
  if (!game.users.activeGM?.isSelf) return;
  handleRequest(data);
}

function handleRequest(data) {
  if (data?.type === "claim") return processClaim(data);
  if (data?.type === "roll") return processRoll(data);
}

const pending = new Set();

async function withLock(key, fn) {
  if (pending.has(key)) return;
  pending.add(key);
  try {
    await fn();
  } catch (err) {
    console.error(`${MODULE_ID} | ${key} failed`, err);
  } finally {
    pending.delete(key);
  }
}

async function processRoll({ messageId, userId }) {
  await withLock(`${messageId}.roll`, async () => {
    const message = game.messages.get(messageId);
    const stored = message?.getFlag(HOST_ID, "card");
    if (!stored?.pending) return;
    const card = foundry.utils.deepClone(stored);

    const user = game.users.get(userId);
    const allowed = user && (user.isGM || card.recipients.some(r => r.userId === user.id));
    if (!allowed) return;

    const roll = card.pool > 0 ? await new Roll(`${card.pool}d6`).evaluate() : null;
    if (roll && game.dice3d) {
      await game.dice3d.showForRoll(roll, user, true, whisperTargets(card));
    }

    finalizeCard(card, roll, userId);
    await message.update({
      [`flags.${HOST_ID}.card`]: card,
      content: buildCardHTML(card)
    });
  });
}

async function processClaim({ messageId, index, userId }) {
  await withLock(`${messageId}.${index}`, async () => {
    const message = game.messages.get(messageId);
    const stored = message?.getFlag(HOST_ID, "card");
    if (!stored || stored.pending) return;
    const card = foundry.utils.deepClone(stored);
    const r = card.recipients[index];
    if (!r || r.claimed || !(r.amount > 0)) return;

    const user = game.users.get(userId);
    const allowed = user && (user.id === r.userId || (user.isGM && getSetting("gmCanClaim")));
    if (!allowed) {
      console.warn(`${MODULE_ID} | ${user?.name ?? userId} tried to claim prize money meant for ${r.userName}.`);
      return;
    }

    const actor = game.actors.get(r.actorId);
    if (!actor) {
      ui.notifications.warn(game.i18n.format("PRPM.Notify.ActorMissing", { name: r.actorName }));
      return;
    }

    const before = Number(actor.system.money) || 0;
    const after = before + r.amount;
    await actor.update({ "system.money": after });

    Object.assign(r, { claimed: true, claimedBy: userId, claimedAt: Date.now(), before, after });
    await message.update({
      [`flags.${HOST_ID}.card`]: card,
      content: buildCardHTML(card)
    });
  });
}
