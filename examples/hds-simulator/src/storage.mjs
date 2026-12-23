import { integrationDefaults, validIntegrationSetting } from "./integrations.mjs";
import { scaleRecipes } from "./drs-scale-recipes.mjs";

const settingsDirectory = globalThis.location ? new URL('.', globalThis.location.href).pathname : '/';
export const SETTINGS_KEY = "hds-simulator.settings.v1" + (settingsDirectory === '/' ? '' : `:${settingsDirectory}`);
export const driftValues = Object.freeze([0, 0.05, 0.075, 0.1, 0.2]);

export const defaults = Object.freeze({
  screenFlipped: false,
  timeOnTop: false,
  appTextEnabled: false,
  wifiOnBoot: false,
  requireHeartbeat: true,
  bleButtons: false,
  autoSleep: true,
  quickBoot: false,
  tapTare: false,
  tapTimer: false,
  driftCompensation: 0.05,
  wakeOnWeight: 0,
  ...integrationDefaults,
});

export const startupOptions = Object.freeze({ last: "Last used", pour: "Free pour", espresso: "Espresso", menu: "Quick menu" });
const scaleDefaults = Object.freeze({ ...defaults, integration: "drs", espresso: false,
  startup: "last", lastBrew: "menu", recipe: 0, lastRecipe: 0, pourRatio: 160 });

export function validateSettings(value, standalone = false) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const settings = { ...(standalone ? scaleDefaults : defaults) };
  if (standalone && source.rememberBrew === false) settings.startup = "menu";
  for (const [key, fallback] of Object.entries(settings)) {
    const candidate = Object.hasOwn(source, key) ? source[key] : fallback;
    const valid = typeof fallback === "boolean" ? typeof candidate === "boolean" :
      key === "driftCompensation" ? driftValues.includes(candidate) :
      key === "wakeOnWeight" ? Number.isInteger(candidate) && candidate >= 0 && candidate <= 3 :
      key === "startup" ? typeof candidate === "string" && Object.hasOwn(startupOptions, candidate) :
      key === "lastBrew" ? ["menu", "pour", "espresso"].includes(candidate) || scaleRecipes.some(r => r.name === candidate) :
      key === "recipe" || key === "lastRecipe" ? Number.isInteger(candidate) && candidate >= 0 && candidate <= scaleRecipes.length :
      key === "pourRatio" ? Number.isInteger(candidate) && candidate >= 100 && candidate <= 250 :
      validIntegrationSetting(key, candidate, settings);
    if (valid) settings[key] = candidate;
  }
  return settings;
}

const storageKey = standalone => standalone ? SETTINGS_KEY + ":standalone" : SETTINGS_KEY;

export function readSettings(storage, standalone = false) {
  try {
    const saved = (storage ?? globalThis.localStorage)?.getItem(storageKey(standalone));
    const envelope = saved && saved.length <= 4096 ? JSON.parse(saved) : null;
    return validateSettings(envelope?.version === 1 ? envelope.settings : null, standalone);
  } catch {
    return validateSettings(null, standalone);
  }
}

export function saveSettings(settings, storage, standalone = false) {
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) return false;
    const saved = validateSettings(settings, standalone);
    target.setItem(storageKey(standalone), JSON.stringify({ version: 1, settings: saved }));
    return true;
  } catch {
    return false;
  }
}
