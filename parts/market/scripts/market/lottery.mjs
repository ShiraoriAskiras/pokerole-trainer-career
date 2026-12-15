import { MODULE_ID, t, isActiveGMSelf, isTradeableItem } from "../const.mjs";
import { send } from "../socket.mjs";
import { giveItems, postLog } from "../transfer.mjs";
import { isMerchant, getProgress } from "../merchant/common.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export const DIGITS = 5;

export function getLottery() {
  const l = __settings.get("lottery") ?? {};
  return { number: "", drawId: "", drawnAt: 0, autoDraw: true, prizes: {}, claims: {}, ...l };
}

async function saveLottery(mutate) {
  const l = foundry.utils.deepClone(getLottery());
  mutate(l);
  await __settings.set("lottery", l);
  return l;
}

const randomNumber = () => String(Math.floor(Math.random() * 10 ** DIGITS)).padStart(DIGITS, "0");

export async function drawNumber() {
  return saveLottery(l => {
    l.number = randomNumber();
    l.drawId = foundry.utils.randomID();
    l.drawnAt = getProgress();
    l.claims = {};
  });
}

export async function setPrize(digits, item, qty = 1) {
  return saveLottery(l => {
    if (!item) delete l.prizes[digits];
    else l.prizes[digits] = { uuid: item.uuid, name: item.name, img: item.img, qty: Math.max(1, Math.floor(qty) || 1) };
  });
}

export async function setPrizeQty(digits, qty) {
  return saveLottery(l => { if (l.prizes[digits]) l.prizes[digits].qty = Math.max(1, Math.floor(Number(qty)) || 1); });
}

export async function setAutoDraw(value) {
  return saveLottery(l => { l.autoDraw = !!value; });
}

export function matchDigits(a, b) {
  let n = 0;
  for (let i = 1; i <= DIGITS; i++) {
    if (a.at(-i) === undefined || a.at(-i) !== b.at(-i)) break;
    n++;
  }
  return n;
}

export const pokemonIdNo = (actor) => actor?.getFlag(HOST_ID, "idNo") ?? null;

export function playerPokemon(user) {
  if (!user || user.isGM) return [];
  return game.actors.filter(a => a.type === "pokemon" && !a.isToken && a.testUserPermission(user, "OWNER"));
}

export function prizeFor(lottery, digits) {
  for (let d = digits; d >= 1; d--) if (lottery.prizes[d]) return { digits: d, ...lottery.prizes[d] };
  return null;
}

export async function onLotteryDraw(msg) {
  if (!isActiveGMSelf()) return;
  const reply = (ok, data) => send({ type: "lotteryResult", requestId: msg.requestId, userId: msg.userId, ok, ...data });
  const user = game.users.get(msg.userId);
  const merchant = await fromUuid(msg.merchantUuid);
  const actor = await fromUuid(msg.actorUuid);
  if (!isMerchant(merchant) || !merchant.system.lottery || !merchant.system.open) return reply(false, { key: "Lottery.Closed" });
  if (!user || actor?.type !== "trainer" || !actor.testUserPermission(user, "OWNER")) return reply(false, { key: "Shop.Error.NoActor" });

  let lottery = getLottery();
  if (!lottery.number) lottery = await drawNumber();
  if (lottery.claims[actor.id]) return reply(false, { key: "Lottery.AlreadyDrawn" });

  const mons = playerPokemon(user);
  for (const m of mons) if (!pokemonIdNo(m)) await m.setFlag(HOST_ID, "idNo", randomNumber());

  let best = { digits: 0, pokemon: null, idNo: null };
  for (const m of mons) {
    const d = matchDigits(lottery.number, pokemonIdNo(m));
    if (d > best.digits) best = { digits: d, pokemon: m.name, idNo: pokemonIdNo(m) };
  }
  const prize = best.digits ? prizeFor(lottery, best.digits) : null;
  let given = null;
  if (prize) {
    const source = await fromUuid(prize.uuid).catch(() => null);
    if (isTradeableItem(source)) {
      const obj = source.toObject();
      delete obj._id; delete obj.folder; delete obj.sort;
      obj.system.quantity = prize.qty;
      await giveItems(actor, [obj]);
      given = { name: source.name, img: source.img, qty: prize.qty };
    }
  }

  const claim = { digits: best.digits, pokemon: best.pokemon, idNo: best.idNo, prize: given, time: Date.now() };
  await saveLottery(l => { if (l.drawId === lottery.drawId) l.claims[actor.id] = claim; });

  const esc = foundry.utils.escapeHTML;
  const line = given
    ? t("Lottery.ChatWin", { actor: esc(actor.name), digits: best.digits, pokemon: esc(best.pokemon), prize: `${given.qty}× ${esc(given.name)}` })
    : t("Lottery.ChatNothing", { actor: esc(actor.name) });
  await postLog(`<div class="pokerole-market-log"><h3><i class="fas fa-ticket"></i> ${t("Lottery.ChatTitle", { number: lottery.number })}</h3><p>${line}</p></div>`);

  reply(true, { number: lottery.number, claim, ids: mons.map(m => ({ name: m.name, idNo: pokemonIdNo(m) })) });
}
