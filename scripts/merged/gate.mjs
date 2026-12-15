export const oldActive = (ids) => ids.filter(id => game.modules.get(id)?.active);

export async function offerDisable(hostId, ids, L) {
  const active = oldActive(ids);
  if (!active.length) return false;
  const title = game.modules.get(hostId)?.title ?? hostId;
  if (!game.user.isGM) {
    ui.notifications.error(L("PlayerWarn", { title }), { permanent: true });
    return true;
  }
  const names = active.map(id => foundry.utils.escapeHTML(game.modules.get(id)?.title ?? id));
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title },
    content: `<p>${L("Intro", { title })}</p><ul>${names.map(n => `<li>${n}</li>`).join("")}</ul><p>${L("Question")}</p>`,
    rejectClose: false
  });
  if (!ok) {
    ui.notifications.error(L("StillActive", { title }), { permanent: true });
    return true;
  }
  const cfg = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
  for (const id of active) cfg[id] = false;
  await game.settings.set("core", "moduleConfiguration", cfg);
  foundry.utils.debouncedReload();
  return true;
}
