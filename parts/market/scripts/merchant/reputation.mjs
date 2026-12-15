import { MODULE_ID } from "../const.mjs";
import { getProgress } from "./common.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

export function sortedTiers(merchant) {
  return [...(merchant.system.tiers ?? [])]
    .map(t => ({ ...t, threshold: Math.max(0, Number(t.threshold) || 0), discount: Number(t.discount) || 0,
      credit: Math.max(0, Math.floor(Number(t.credit) || 0)) }))
    .sort((a, b) => a.threshold - b.threshold);
}

export function reputationOf(merchant, actor) {
  const rec = merchant.system.reputation?.[actor?.id] ?? {};
  const manual = Number(rec.points) || 0;
  const spent = Number(rec.spent) || 0;
  const per = Number(merchant.system.spendPerPoint) || 0;
  const fromSpend = per > 0 ? Math.floor(spent / per) : 0;
  const total = manual + fromSpend;

  const tiers = sortedTiers(merchant);
  const reached = tiers.filter(t => t.threshold <= total);
  const tier = reached.at(-1) ?? null;
  const next = tiers.find(t => t.threshold > total) ?? null;
  const ids = new Set(tiers.map(t => t.id));

  const debt = Math.max(0, Math.floor(Number(rec.debt) || 0));
  const debtDue = Math.max(0, Math.floor(Number(rec.debtDue) || 0));
  const creditLimit = tier?.credit ?? 0;
  const overdue = debt > 0 && debtDue > 0 && getProgress() >= debtDue;
  return {
    debt, debtDue, creditLimit, overdue, creditLeft: Math.max(0, creditLimit - debt),
    manual, spent, fromSpend, total,
    tier, next, toNext: next ? next.threshold - total : 0,
    discount: tier?.discount ?? 0,
    unlockedTierIds: new Set(reached.map(t => t.id)),
    tierExists: id => ids.has(id)
  };
}

export function defaultTiers() {
  const L = k => game.i18n.localize(`POKEROLE_MARKET.Reputation.Default.${k}`);
  return [
    { id: foundry.utils.randomID(), name: L("Known"), threshold: 5, discount: 5, credit: 0 },
    { id: foundry.utils.randomID(), name: L("Regular"), threshold: 15, discount: 10, credit: 1000 },
    { id: foundry.utils.randomID(), name: L("Friend"), threshold: 30, discount: 15, credit: 5000 }
  ];
}
