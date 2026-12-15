import { MODULE_ID } from "../const.mjs";
import { getCurrencies, walletBalance, walletUpdateData } from "./currency.mjs";
import { HOST_ID } from "../../../../scripts/merged/shared.mjs";

export function injectSheetWallet(app, element) {
  const actor = app.document;
  if (actor?.type !== "trainer") return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  const money = root?.querySelector(".tab[data-tab=items] .inventory-header .money-container:not(.pokerole-market-currency)");
  if (!money) return;

  money.parentElement.querySelectorAll(".pokerole-market-currency").forEach(el => el.remove());
  const currencies = getCurrencies();
  if (!currencies.length) return;

  const editable = app.isEditable ?? actor.isOwner;
  let anchor = money;
  for (const c of currencies) {
    const box = document.createElement("div");
    box.className = "money money-container pokerole-market-currency";
    box.dataset.tooltip = c.name;
    box.innerHTML = `<img src="${c.icon || "icons/svg/coins.svg"}" alt="" width="26" height="26">
      <input type="text" inputmode="numeric" class="always-interactive" value="${walletBalance(actor, c.id)}" ${editable ? "" : "disabled"}>`;
    const input = box.querySelector("input");
    input.addEventListener("change", ev => {
      ev.stopPropagation();
      actor.update(walletUpdateData({ [c.id]: ev.currentTarget.value }));
    });
    input.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); input.blur(); } });
    anchor.after(box);
    anchor = box;
  }
}

export const isWalletFlagChange = (changes) => !!foundry.utils.getProperty(changes, `flags.${HOST_ID}.wallet`);
