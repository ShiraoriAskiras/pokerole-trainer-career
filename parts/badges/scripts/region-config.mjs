import { MODULE_ID, L, getRegions, regionName, slugify, DEFAULT_REGIONS } from "./badges.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("badges");

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class RegionConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "pokerole-badges-regions",
    classes: ["pokerole-badges-config"],
    tag: "form",
    window: { title: "PBADGE.Config.Title", icon: "fa-solid fa-map", resizable: true },
    position: { width: 560, height: "auto" },
    form: { handler: RegionConfig.#onSubmit, closeOnSubmit: true },
    actions: {
      add: RegionConfig.#onAdd,
      remove: RegionConfig.#onRemove,
      up: RegionConfig.#onUp,
      down: RegionConfig.#onDown,
      reset: RegionConfig.#onReset
    }
  };

  static PARTS = { main: { template: `modules/${HOST_ID}/parts/badges/templates/region-config.hbs` } };

  #regions = getRegions();

  get title() { return L("Config.Title"); }

  async _prepareContext() {
    return {
      regions: this.#regions.map((r, i) => ({
        ...r, index: i, placeholder: regionName({ ...r, name: "" }),
        first: i === 0, last: i === this.#regions.length - 1
      }))
    };
  }

  #readForm() {
    const data = new foundry.applications.ux.FormDataExtended(this.element).object;
    this.#regions = this.#regions.map((r, i) => ({
      id: r.id,
      name: String(data[`name.${i}`] ?? r.name ?? "").trim(),
      slots: Math.clamp(Number.parseInt(data[`slots.${i}`]) || 8, 1, 30),
      alwaysShow: !!data[`alwaysShow.${i}`]
    }));
  }

  static async #onAdd() {
    this.#readForm();
    const name = await DialogV2.prompt({
      window: { title: L("Config.Add") },
      content: `<div class="form-group"><label>${L("Config.Name")}</label><input type="text" name="name" autofocus></div>`,
      ok: { label: L("Config.Add"), callback: (e, button) => button.form.elements.name.value.trim() },
      rejectClose: false
    });
    if (!name) return;
    let id = slugify(name) || "region";
    let n = 2;
    while (this.#regions.some(r => r.id === id)) id = `${slugify(name) || "region"}-${n++}`;
    this.#regions.push({ id, name, slots: 8, alwaysShow: false });
    this.render();
  }

  static async #onRemove(event, target) {
    this.#readForm();
    const i = Number(target.dataset.index);
    const r = this.#regions[i];
    const ok = await DialogV2.confirm({
      window: { title: L("Config.Remove") },
      content: `<p>${L("Config.RemoveConfirm", { name: regionName(r) })}</p>`,
      rejectClose: false
    });
    if (!ok) return;
    this.#regions.splice(i, 1);
    this.render();
  }

  static #onUp(event, target) { this.#move(Number(target.dataset.index), -1); }
  static #onDown(event, target) { this.#move(Number(target.dataset.index), 1); }

  #move(i, dir) {
    this.#readForm();
    const j = i + dir;
    if (j < 0 || j >= this.#regions.length) return;
    [this.#regions[i], this.#regions[j]] = [this.#regions[j], this.#regions[i]];
    this.render();
  }

  static async #onReset() {
    const ok = await DialogV2.confirm({
      window: { title: L("Config.Reset") },
      content: `<p>${L("Config.ResetConfirm")}</p>`,
      rejectClose: false
    });
    if (!ok) return;
    this.#regions = foundry.utils.deepClone(DEFAULT_REGIONS);
    this.render();
  }

  static async #onSubmit() {
    this.#readForm();
    await __settings.set("regions", this.#regions);
    ui.notifications.info(L("Config.Saved"));
  }
}
