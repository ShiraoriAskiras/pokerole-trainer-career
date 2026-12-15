import { MODULE_ID, t, isTradeableItem } from "../const.mjs";
import { HOST_ID, partSettings } from "../../../../scripts/merged/shared.mjs";
const __settings = partSettings("market");

const { DialogV2 } = foundry.applications.api;
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

export function getTemplates() {
  const list = __settings.get("stockTemplates");
  return Array.isArray(list) ? list : [];
}

function cleanItem(item) {
  const obj = item.toObject();
  delete obj._id;
  delete obj.sort;
  delete obj.folder;
  return obj;
}

export async function saveTemplate(merchant, name) {
  const list = foundry.utils.deepClone(getTemplates());
  const data = {
    name,
    items: merchant.items.contents.filter(isTradeableItem).map(cleanItem),
    pokemon: foundry.utils.deepClone(merchant.system.pokemon ?? []),
    created: Date.now()
  };
  const existing = list.find(x => x.name === name);
  if (existing) Object.assign(existing, data);
  else list.push({ id: foundry.utils.randomID(), ...data });
  await __settings.set("stockTemplates", list);
}

export async function applyTemplate(merchant, templateId, mode = "add") {
  const tpl = getTemplates().find(x => x.id === templateId);
  if (!tpl) return;
  if (mode === "replace") {
    const ids = merchant.items.contents.filter(isTradeableItem).map(i => i.id);
    if (ids.length) await merchant.deleteEmbeddedDocuments("Item", ids);
  }
  const have = new Set(mode === "replace" ? [] : merchant.items.contents.map(i => `${i.type}|${i.name}`));
  const items = (tpl.items ?? []).filter(i => !have.has(`${i.type}|${i.name}`)).map(i => foundry.utils.deepClone(i));
  if (items.length) await merchant.createEmbeddedDocuments("Item", items);

  const current = mode === "replace" ? [] : foundry.utils.deepClone(merchant.system.pokemon ?? []);
  const known = new Set(current.map(p => p.uuid));
  for (const p of tpl.pokemon ?? []) {
    if (!known.has(p.uuid)) current.push({ ...foundry.utils.deepClone(p), id: foundry.utils.randomID() });
  }
  await merchant.update({ "system.pokemon": current, "system.specials": [] });
  ui.notifications.info(t("Templates.Applied", { name: tpl.name, merchant: merchant.name }));
}

export async function deleteTemplate(templateId) {
  await __settings.set("stockTemplates", getTemplates().filter(x => x.id !== templateId));
}

export async function duplicateMerchant(merchant) {
  const data = merchant.toObject();
  delete data._id;
  data.name = t("Templates.CopyName", { name: merchant.name });
  Object.assign(data.system, { history: [], reputation: {}, purchases: {}, orders: [], specials: [] });
  const copy = await Actor.implementation.create(data);
  copy?.sheet.render(true);
  return copy;
}

export async function saveTemplateDialog(merchant) {
  const options = getTemplates().map(x => `<option value="${esc(x.name)}"></option>`).join("");
  const name = await DialogV2.wait({
    window: { title: t("Templates.SaveTitle"), icon: "fas fa-floppy-disk" },
    content: `<p>${t("Templates.SaveText")}</p>
      <div class="form-group"><label>${t("Templates.Name")}</label>
      <input type="text" name="name" list="pokerole-tpl-names" value="${esc(merchant.name)}" autofocus>
      <datalist id="pokerole-tpl-names">${options}</datalist></div>`,
    buttons: [
      { action: "save", label: t("Templates.Save"), icon: "fas fa-floppy-disk", default: true,
        callback: (event, button) => button.form.elements.name.value.trim() || null },
      { action: "cancel", label: t("Dialog.Cancel"), icon: "fas fa-xmark", callback: () => null }
    ],
    rejectClose: false
  });
  if (!name) return;
  await saveTemplate(merchant, name);
  ui.notifications.info(t("Templates.Saved", { name }));
}

export async function applyTemplateDialog(merchant) {
  const list = getTemplates();
  if (!list.length) return ui.notifications.warn(t("Templates.None"));
  const options = list.map(x => `<option value="${x.id}">${esc(x.name)} (${(x.items?.length ?? 0) + (x.pokemon?.length ?? 0)})</option>`).join("");
  const pick = (event, button) => button.form.elements.template.value;
  const result = await DialogV2.wait({
    window: { title: t("Templates.ApplyTitle"), icon: "fas fa-paste" },
    content: `<div class="form-group"><label>${t("Templates.Template")}</label><select name="template">${options}</select></div>
      <p class="hint">${t("Templates.ApplyHint")}</p>`,
    buttons: [
      { action: "add", label: t("Templates.ApplyAdd"), icon: "fas fa-plus", default: true, callback: (e, b) => ({ mode: "add", id: pick(e, b) }) },
      { action: "replace", label: t("Templates.ApplyReplace"), icon: "fas fa-right-left", callback: (e, b) => ({ mode: "replace", id: pick(e, b) }) },
      { action: "delete", label: t("Templates.Delete"), icon: "fas fa-trash", callback: (e, b) => ({ mode: "delete", id: pick(e, b) }) }
    ],
    rejectClose: false
  });
  if (!result) return;
  if (result.mode === "delete") {
    const tpl = list.find(x => x.id === result.id);
    const ok = await DialogV2.confirm({ window: { title: t("Templates.Delete") }, content: `<p>${t("Templates.DeleteText", { name: esc(tpl?.name) })}</p>` });
    if (ok) await deleteTemplate(result.id);
    return;
  }
  if (result.mode === "replace") {
    const ok = await DialogV2.confirm({ window: { title: t("Templates.ApplyReplace") }, content: `<p>${t("Templates.ReplaceWarn", { merchant: esc(merchant.name) })}</p>` });
    if (!ok) return;
  }
  await applyTemplate(merchant, result.id, result.mode);
}
