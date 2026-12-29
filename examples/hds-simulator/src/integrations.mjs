export const firmware = Object.freeze({
  firmwareVersion: "FW: 3.2.0", buildDate: "Dec 28 2026", revision: "4a4bafe",
});

export const integrationDefaults = Object.freeze({
  integration: "none", drsBle: false, pourDose: 160, espressoDose: 180, targetEnabled: false, ratio: 20,
  espresso: false, startup: "last", lastBrew: "menu", recipe: 0, lastRecipe: 0, pourRatio: 160,
  plug: false, grinderTarget: 150, maxRate: 60, safety: 20, zeroRange: 10,
});

const bounds = {
  pourDose: [10, 1000], espressoDose: [10, 1000], ratio: [10, 40],
  grinderTarget: [100, 2000], maxRate: [30, 150], safety: [0, 100], zeroRange: [1, 200],
};

function clamp(key, value, settings) {
  const [min, max] = bounds[key];
  return Math.max(min, Math.min(max, value, key === "safety" ? settings.grinderTarget - 50 : max));
}

export function validIntegrationSetting(key, value, settings) {
  if (key === "integration") return ["none", "drs", "grinder"].includes(value);
  return Object.hasOwn(bounds, key) && Number.isInteger(value) && clamp(key, value, settings) === value;
}

const decimal = value => (value / 10).toFixed(1);
const mark = value => value ? "x" : "o";
const fields = ["grinderTarget", "maxRate", "safety", "zeroRange"];
const names = ["Target", "Max Rate", "Safety", "Zero Range"];
const titles = ["Target g", "Max Rate", "Safety g", "Zero +/-g"];
const unit = key => key === "maxRate" ? " g/s" : "g";

export function grinderRows({settings:s, menu}) {
  if (menu.edit === "plug") return ["Back", "Demo plug"];
  if (menu.edit) return ["Back", "-0.1", "+0.1", decimal(menu.draft) + unit(menu.edit) + " Save"];
  return ["Back", "Enabled " + mark(s.integration === "grinder"), "Select Plug",
    ...fields.map((key,i) => key === "maxRate" ? names[i] : names[i] + ": " + decimal(s[key]) + "g")];
}

export function editGrinder(state, held, feedback) {
  const {menu, settings} = state;
  const {selected, edit, draft, parent} = menu;
  const close = { ...state, menu: { id:"grinder", direct:menu.direct, selected:parent }, status:"" };
  if (!selected) return close;
  if (edit === "plug") return feedback({ ...close, settings: { ...settings, plug:true } }, "Plug Selected", "Saved", 1500);
  if (selected === 3) {
    const saved = { ...settings, [edit]:draft };
    const label = edit === "zeroRange" ? "Zero" : names[fields.indexOf(edit)];
    return feedback({ ...close, settings: { ...saved, safety:clamp("safety", saved.safety, saved) } },
      label + " Saved", "", 1500);
  }
  const delta = (selected === 1 ? -1 : 1) * (held ? 10 : 1);
  return { ...state, menu: { ...menu, draft:clamp(edit, draft + delta, settings) } };
}

export function activateGrinder(state, feedback) {
  const { menu, settings } = state;
  const { id, selected } = menu;
  if (selected === 1) {
    const integration = settings.integration === id ? "none" : id;
    return feedback({ ...state, settings: { ...settings, integration } }, "Integration", integration === id ? "ON" : "OFF");
  }
  if (selected === 2 && settings.integration !== id) return feedback(state, "Enable Mode", "First", 1500);
  if (selected === 2 && !state.icons.bleEnabled) return feedback(state, "BLE Off", "No Plugs", 1500);
  const edit = selected === 2 ? "plug" : fields[selected - 3];
  const title = edit === "plug" ? "Select Plug" : titles[selected - 3];
  return { ...state, feedback:null, menu: {id, direct:menu.direct, selected:0, parent:selected, edit, title, draft:settings[edit]},
    status: edit === "plug" ? "Simulated plug" : title };
}
