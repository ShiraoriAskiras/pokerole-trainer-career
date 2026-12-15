import { t, isEnabled, hasActiveGM, candidateActors } from "./const.mjs";
import { send } from "./socket.mjs";
import { TradeWindow } from "./trade-window.mjs";

const { DialogV2 } = foundry.applications.api;

export function clientHandle(msg) {
  switch (msg.type) {
    case "invite":
      if (msg.toUser === game.user.id) return answerInvite(msg);
      return;
    case "state":
      if (msg.trade.sides.some(s => s.userId === game.user.id)) TradeWindow.receive(msg.trade);
      return;
    case "closed":
      if (msg.userIds?.includes(game.user.id)) return onClosed(msg);
      return;
    case "notice":
      if (msg.userIds?.includes(game.user.id)) ui.notifications[msg.level === "info" ? "info" : "warn"](t(msg.key, msg.data));
      return;
  }
}

function onClosed(msg) {
  TradeWindow.finish(msg.tradeId);
  const notify = {
    done: () => ui.notifications.info(t("Notice.Done")),
    declined: () => ui.notifications.info(t("Notice.Declined", msg.data)),
    cancelled: () => ui.notifications.info(t("Notice.Cancelled", msg.data)),
    disconnected: () => ui.notifications.warn(t("Notice.Disconnected", msg.data)),
    failed: () => ui.notifications.error(t("Notice.Failed")),
    invalid: () => ui.notifications.warn(t("Notice.Invalid")),
    unknown: () => ui.notifications.warn(t("Notice.Unknown"))
  }[msg.reason];
  notify?.();
}

export async function startTrade(targetUserId, actor) {
  if (!isEnabled()) return ui.notifications.warn(t("Notice.Disabled"));
  if (!hasActiveGM()) return ui.notifications.warn(t("Notice.NoGM"));

  targetUserId ??= await pickPartner();
  if (!targetUserId) return;
  const target = game.users.get(targetUserId);
  if (!target?.active || target.isSelf) return ui.notifications.warn(t("Notice.PartnerOffline"));

  actor ??= await pickActor(t("Dialog.ChooseOwnActor"));
  if (!actor) return;

  send({
    type: "invite",
    tradeId: foundry.utils.randomID(),
    fromUser: game.user.id,
    fromActor: actor.uuid,
    fromName: actor.name,
    toUser: targetUserId
  });
  ui.notifications.info(t("Notice.InviteSent", { name: target.name }));
}

async function pickPartner() {
  const users = game.users.filter(u => u.active && !u.isSelf);
  if (!users.length) {
    ui.notifications.warn(t("Notice.NobodyOnline"));
    return null;
  }
  if (users.length === 1) return users[0].id;

  const options = users.map(u => {
    const label = u.character ? `${u.name} (${u.character.name})` : u.name;
    return `<option value="${u.id}">${foundry.utils.escapeHTML(label)}</option>`;
  }).join("");

  return DialogV2.wait({
    window: { title: t("Dialog.ChoosePartnerTitle"), icon: "fas fa-right-left" },
    content: `<div class="form-group"><label>${t("Dialog.Partner")}</label><select name="user">${options}</select></div>`,
    buttons: [
      { action: "ok", label: t("Dialog.SendInvite"), icon: "fas fa-paper-plane", default: true,
        callback: (event, button) => button.form.elements.user.value },
      { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
    ],
    rejectClose: false
  });
}

async function pickActor(prompt) {
  const list = candidateActors();
  if (!list.length) {
    ui.notifications.warn(t("Notice.NoActor"));
    return null;
  }
  const own = game.user.character;
  if (own && list.includes(own)) return own;
  if (list.length === 1) return list[0];

  const options = list
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(a => `<option value="${a.uuid}">${foundry.utils.escapeHTML(a.name)}</option>`).join("");

  const uuid = await DialogV2.wait({
    window: { title: t("Dialog.ChooseActorTitle"), icon: "fas fa-user" },
    content: `<p>${prompt}</p><div class="form-group"><label>${t("Dialog.Actor")}</label><select name="actor">${options}</select></div>`,
    buttons: [
      { action: "ok", label: t("Dialog.Ok"), icon: "fas fa-check", default: true,
        callback: (event, button) => button.form.elements.actor.value },
      { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
    ],
    rejectClose: false
  });
  return uuid ? fromUuidSync(uuid) : null;
}

async function answerInvite(msg) {
  const fromUser = game.users.get(msg.fromUser);
  const decline = () => send({ type: "inviteAnswer", tradeId: msg.tradeId, userId: game.user.id, accepted: false });

  if (!isEnabled()) return decline();

  const list = candidateActors();
  if (!list.length) {
    ui.notifications.warn(t("Notice.NoActor"));
    return decline();
  }

  const own = game.user.character && list.includes(game.user.character) ? game.user.character : null;
  let actorField = "";
  if (!own && list.length > 1) {
    const options = list
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(a => `<option value="${a.uuid}">${foundry.utils.escapeHTML(a.name)}</option>`).join("");
    actorField = `<div class="form-group"><label>${t("Dialog.Actor")}</label><select name="actor">${options}</select></div>`;
  }

  const text = t("Dialog.InviteText", {
    user: foundry.utils.escapeHTML(fromUser?.name ?? "?"),
    actor: foundry.utils.escapeHTML(msg.fromName ?? "?")
  });

  const result = await DialogV2.wait({
    window: { title: t("Dialog.InviteTitle"), icon: "fas fa-right-left" },
    content: `<p>${text}</p>${actorField}`,
    buttons: [
      { action: "accept", label: t("Dialog.Accept"), icon: "fas fa-handshake", default: true,
        callback: (event, button) => button.form?.elements.actor?.value ?? (own ?? list[0]).uuid },
      { action: "decline", label: t("Dialog.Decline"), icon: "fas fa-xmark", callback: () => null }
    ],
    rejectClose: false
  });

  if (!result) return decline();
  send({ type: "inviteAnswer", tradeId: msg.tradeId, userId: game.user.id, accepted: true, actorUuid: result });
}
