import { HOST_ID, partHandle, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("badges");
const __part = partHandle("badges");
export const MODULE_ID = "pokerole-badges";
export const POCKET = "badge";
export const DEFAULT_IMG = "icons/svg/sun.svg";
export const TEMPLATE = `modules/${HOST_ID}/parts/badges/templates/badges-tab.hbs`;

export const L = (key, data) =>
  data ? game.i18n.format(`PBADGE.${key}`, data) : game.i18n.localize(`PBADGE.${key}`);

export const DEFAULT_REGIONS = [
  "kanto", "johto", "hoenn", "sinnoh", "unova", "kalos", "alola", "galar", "paldea"
].map(id => ({ id, name: "", slots: 8, alwaysShow: false }));

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

export function getRegions() {
  const list = __settings.get("regions");
  return Array.isArray(list) && list.length ? foundry.utils.deepClone(list) : foundry.utils.deepClone(DEFAULT_REGIONS);
}

export function regionName(region) {
  if (!region) return L("NoRegion");
  if (region.name?.trim()) return region.name.trim();
  const key = `PBADGE.Region.${region.id}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : region.id;
}

export function slugify(text) {
  return String(text ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss").replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "");
}

export function isBadge(item) {
  return item?.type === "item" && item.system?.pocket === POCKET;
}

export function badgeData(item) {
  const f = item.flags?.[HOST_ID] ?? {};
  const slot = Number.parseInt(f.slot);
  return {
    region: f.region ?? "",
    slot: Number.isFinite(slot) && slot > 0 ? slot : null,
    leader: f.leader ?? "",
    city: f.city ?? "",
    type: f.type ?? "none"
  };
}

export function getBadges(actor, region = null) {
  return actor.items.filter(i => isBadge(i) && (region === null || badgeData(i).region === region));
}

export function canEdit(actor) {
  return game.user.isGM || (actor.isOwner && __settings.get("playersCanEdit"));
}

export function typeInfo(type) {
  const cfg = CONFIG.POKEROLE;
  if (!type || type === "none" || !cfg?.typeMatchups?.[type]) return null;
  return {
    key: type,
    label: game.i18n.localize(cfg.i18n.types[type] ?? type),
    color: cfg.typeMatchups[type].color1 ?? "#888",
    image: cfg.typeMatchups[type].image
  };
}

export function layoutCase(badges, slotCount) {
  const slots = Array.from({ length: slotCount }, (_, i) => ({ number: i + 1, badge: null }));
  const loose = [];
  const sorted = [...badges].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  for (const b of sorted) {
    const n = badgeData(b).slot;
    if (n && n <= slots.length && !slots[n - 1].badge) slots[n - 1].badge = b;
    else loose.push(b);
  }
  for (const b of loose) {
    let free = slots.find(s => !s.badge);
    if (!free) { free = { number: slots.length + 1, badge: null }; slots.push(free); }
    free.badge = b;
  }
  return slots;
}

const extraShown = new WeakMap();

export function prepareTab(sheet) {
  const actor = sheet.actor;
  const regions = getRegions();
  const known = new Set(regions.map(r => r.id));
  const badges = getBadges(actor);
  const extra = extraShown.get(sheet) ?? new Set();
  const editable = canEdit(actor);

  const used = new Set(badges.map(b => badgeData(b).region));
  const cases = [];

  const buildCase = (region, list) => {
    const slots = layoutCase(list, Math.max(1, region?.slots ?? list.length)).map(s => {
      if (!s.badge) return { number: s.number, empty: true };
      const d = badgeData(s.badge);
      const type = typeInfo(d.type);
      const tooltip = [
        `<strong>${esc(s.badge.name)}</strong>`,
        d.leader ? `${esc(L("Field.Leader"))}: ${esc(d.leader)}` : "",
        d.city ? `${esc(L("Field.City"))}: ${esc(d.city)}` : "",
        type ? `${esc(L("Field.Type"))}: ${esc(type.label)}` : ""
      ].filter(Boolean).join("<br>");
      return {
        number: s.number, empty: false, id: s.badge.id, name: s.badge.name, img: s.badge.img,
        color: type?.color ?? "", tooltip
      };
    });
    return {
      id: region?.id ?? "",
      name: regionName(region),
      count: list.length,
      max: region?.slots ?? list.length,
      complete: !!region && list.length >= region.slots,
      slots
    };
  };

  for (const region of regions) {
    if (region.alwaysShow || used.has(region.id) || extra.has(region.id)) {
      cases.push(buildCase(region, badges.filter(b => badgeData(b).region === region.id)));
    }
  }
  const orphans = badges.filter(b => !known.has(badgeData(b).region));
  if (orphans.length) cases.push({ ...buildCase(null, orphans), orphan: true });

  const hiddenRegions = regions
    .filter(r => !cases.some(c => c.id === r.id))
    .map(r => ({ id: r.id, name: regionName(r) }));

  return {
    pbadge: {
      cases,
      total: badges.length,
      editable,
      isGM: game.user.isGM,
      hiddenRegions,
      empty: cases.length === 0
    }
  };
}

function itemFrom(sheet, target) {
  const id = target.closest("[data-badge-id]")?.dataset.badgeId;
  return id ? sheet.actor.items.get(id) : null;
}

export const ACTIONS = {
  pbadgeOpen(event, target) {
    itemFrom(this, target)?.sheet.render(true);
  },

  async pbadgeEdit(event, target) {
    event.stopPropagation();
    const item = itemFrom(this, target);
    if (item && canEdit(this.actor)) await editBadgeDialog(item);
  },

  async pbadgeDelete(event, target) {
    event.stopPropagation();
    const item = itemFrom(this, target);
    if (!item || !canEdit(this.actor)) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: L("Delete") },
      content: `<p>${L("DeleteConfirm", { name: esc(item.name) })}</p>`,
      rejectClose: false
    });
    if (ok) await item.delete();
  },

  async pbadgeCreate(event, target) {
    if (!canEdit(this.actor)) return;
    const region = target.closest("[data-region]")?.dataset.region ?? "";
    const slot = Number(target.dataset.slot) || null;
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{
      name: L("NewBadge"),
      type: "item",
      img: DEFAULT_IMG,
      system: { pocket: POCKET, quantity: 1 },
      flags: { [HOST_ID]: { region, slot } }
    }]);
    if (item) await editBadgeDialog(item);
  },

  pbadgeShowRegion(event, target) {
    const select = target.closest(".pbadge-toolbar")?.querySelector("select.pbadge-region-select");
    const id = select?.value;
    if (!id) return;
    const set = extraShown.get(this) ?? new Set();
    set.add(id);
    extraShown.set(this, set);
    this.render();
  },

  pbadgeConfig() {
    if (game.user.isGM) __part.api.openConfig();
  }
};

export async function editBadgeDialog(item) {
  const d = badgeData(item);
  const regions = getRegions();
  const regionOptions = [`<option value="">${esc(L("NoRegion"))}</option>`]
    .concat(regions.map(r => `<option value="${esc(r.id)}" ${r.id === d.region ? "selected" : ""}>${esc(regionName(r))}</option>`))
    .join("");
  const types = CONFIG.POKEROLE?.types ?? [];
  const typeOptions = types.map(t => {
    const label = t === "none" ? L("NoType") : game.i18n.localize(CONFIG.POKEROLE.i18n.types[t] ?? t);
    return `<option value="${esc(t)}" ${t === d.type ? "selected" : ""}>${esc(label)}</option>`;
  }).join("");

  const content = `
    <div class="pbadge-dialog">
      <div class="form-group"><label>${L("Field.Name")}</label>
        <input type="text" name="name" value="${esc(item.name)}" autofocus></div>
      <div class="form-group"><label>${L("Field.Image")}</label>
        <file-picker name="img" type="image" value="${esc(item.img)}"></file-picker></div>
      <div class="form-group"><label>${L("Field.Region")}</label>
        <select name="region">${regionOptions}</select></div>
      <div class="form-group"><label>${L("Field.Slot")}</label>
        <input type="number" name="slot" min="1" step="1" value="${d.slot ?? ""}" placeholder="${esc(L("Field.SlotAuto"))}"></div>
      <div class="form-group"><label>${L("Field.Leader")}</label>
        <input type="text" name="leader" value="${esc(d.leader)}"></div>
      <div class="form-group"><label>${L("Field.City")}</label>
        <input type="text" name="city" value="${esc(d.city)}"></div>
      <div class="form-group"><label>${L("Field.Type")}</label>
        <select name="type">${typeOptions}</select></div>
    </div>`;

  const data = await foundry.applications.api.DialogV2.prompt({
    window: { title: L("EditTitle", { name: item.name }), icon: "fa-solid fa-medal" },
    position: { width: 420 },
    content,
    ok: {
      label: L("Save"),
      icon: "fa-solid fa-floppy-disk",
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object
    },
    rejectClose: false
  });
  if (!data) return;

  const slot = Number.parseInt(data.slot);
  await item.update({
    name: String(data.name || item.name).trim(),
    img: data.img || item.img || DEFAULT_IMG,
    "system.pocket": POCKET,
    [`flags.${HOST_ID}`]: {
      region: data.region ?? "",
      slot: Number.isFinite(slot) && slot > 0 ? slot : null,
      leader: String(data.leader ?? "").trim(),
      city: String(data.city ?? "").trim(),
      type: data.type || "none"
    }
  });
}

function dragData(ev) {
  const TE = foundry.applications.ux?.TextEditor?.implementation ?? foundry.applications.ux?.TextEditor;
  if (typeof TE?.getDragEventData === "function") return TE.getDragEventData(ev);
  try { return JSON.parse(ev.dataTransfer?.getData("text/plain") || "null"); } catch { return null; }
}

export function bindDrop(sheet, element) {
  const actor = sheet.actor;
  if (!canEdit(actor)) return;

  for (const el of element.querySelectorAll(".pbadge-case[data-region], .pbadge-slot[data-slot]")) {
    el.addEventListener("dragover", ev => {
      ev.preventDefault();
      ev.currentTarget.classList.add("pbadge-dragover");
    });
    el.addEventListener("dragleave", ev => ev.currentTarget.classList.remove("pbadge-dragover"));
  }

  for (const caseEl of element.querySelectorAll(".pbadge-case[data-region]")) {
    caseEl.addEventListener("drop", async ev => {
      caseEl.querySelectorAll(".pbadge-dragover").forEach(e => e.classList.remove("pbadge-dragover"));
      caseEl.classList.remove("pbadge-dragover");
      const data = dragData(ev);
      if (data?.type !== "Item") return;
      ev.preventDefault();
      ev.stopPropagation();

      const region = caseEl.dataset.region;
      const slot = Number(ev.target.closest("[data-slot]")?.dataset.slot) || null;
      const source = await fromUuid(data.uuid);
      if (!source || source.type !== "item") {
        return ui.notifications.warn(L("Warn.OnlyItems"));
      }
      const flags = { region, slot };

      if (source.parent === actor) {
        const old = source.flags?.[HOST_ID] ?? {};
        await source.update({ "system.pocket": POCKET, [`flags.${HOST_ID}`]: { ...old, ...flags } });
        return;
      }

      const itemData = source.toObject();
      delete itemData._id;
      itemData.system.pocket = POCKET;
      itemData.system.quantity = 1;
      itemData.flags ??= {};
      itemData.flags[HOST_ID] = { ...(itemData.flags[HOST_ID] ?? {}), ...flags };
      const [created] = await actor.createEmbeddedDocuments("Item", [itemData]);
      if (created && __settings.get("announce")) await announce(actor, created);
    });
  }
}

export async function announce(actor, item) {
  const region = getRegions().find(r => r.id === badgeData(item).region);
  const content = `
    <div class="pbadge-chat">
      <img src="${esc(item.img)}" alt="">
      <div>
        <strong>${esc(L("Chat.Title", { actor: actor.name }))}</strong><br>
        ${esc(L("Chat.Body", { badge: item.name, region: regionName(region) }))}
      </div>
    </div>`;
  return ChatMessage.implementation.create({
    content,
    speaker: ChatMessage.implementation.getSpeaker({ actor })
  });
}

export function makeChoicesDynamic(documentName, types, fieldPath, getChoices) {
  for (const type of types) {
    const model = CONFIG[documentName]?.dataModels?.[type];
    let field = null;
    try { field = model?.schema?.getField(fieldPath); } catch { field = null; }
    if (!field || !("choices" in field)) continue;
    try { field.choices = getChoices; }
    catch (err) { console.warn(`Pokérole | ${documentName}.${type}.${fieldPath}: choices nicht anpassbar`, err); }
  }
}
