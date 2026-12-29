import { scaleRecipes } from './drs-scale-recipes.mjs';
import { clearBrew, square, tare, weigh } from './scale-brew.mjs';
import { startupOptions } from './storage.mjs';

const brewers = ['V60', 'V60', 'V60 02', 'Wave155', 'Switch', 'Chemex'];
const sections = ['recipes','pour','espresso','settings'];
const startupKeys = Object.keys(startupOptions);
const finishes = ['3:00', '3:30', '3:30', '2:30-2:45', '2:45-3:15', '4:00'];
const profiles = [15, 20, 30];
const adjustments = {
  pourDose: [10, 1000, 5], espressoDose: [10, 1000, 5], pourRatio: [100, 250, 5], ratio: [10, 40, 1],
};
const decimal = n => (n / 10).toFixed(1);
const ratio = n => '1:' + decimal(n);
const onOff = on => on ? 'On' : 'Off';
const isDose = key => key.endsWith('Dose');

export function recipePreview(index) {
  const recipe = scaleRecipes[index];
  const pours = recipe.steps.filter(step => step.target_dg);
  return { brewer: brewers[index], name: recipe.name, position: (index + 1) + '/' + scaleRecipes.length,
    weights: recipe.dose_dg / 10 + 'g / ' + pours.at(-1).target_dg / 10 + 'g',
    pours: pours.length + ' pours', finish: finishes[index] };
}

export function scaleRows({ settings: s, menu: m }) {
  if (s.integration !== 'drs') return ['Enable DRS', 'Back'];
  switch (m.panel) {
    case 'recipes': {
      const p = recipePreview(m.index);
      return [p.brewer + '  ' + p.position, p.name, p.weights, p.pours + '  ' + p.finish];
    }
    case 'pour':
      return ['Free brewing', 'Dose   ' + decimal(s.pourDose) + 'g', 'Ratio   ' + ratio(s.pourRatio), 'Back'];
    case 'espresso':
      return ['Use espresso', 'Dose   ' + decimal(s.espressoDose) + 'g', 'Ratio   ' + ratio(s.ratio), 'Target   ' + onOff(s.targetEnabled), 'Back'];
    case 'profiles':
      return ['Ristretto  1:1.5', 'Espresso  1:2', 'Lungo  1:3', 'Custom  ' + ratio(s.ratio), 'Back'];
    case 'settings':
      return ['API   ' + (s.drsBle ? 'BLE' : 'WiFi'), 'Startup  ' + startupOptions[s.startup], 'DRS   On', 'Back'];
    case 'startup':
      return [...startupKeys.map(key => startupOptions[key] + (key === s.startup ? '  On' : '')), 'Back'];
    case 'adjust': {
      const delta = decimal(adjustments[m.field][2] * m.multiplier) + (isDose(m.field) ? 'g' : '');
      const value = isDose(m.field) ? decimal(m.draft) + 'g' : ratio(m.draft);
      return ['Save  ' + value, '+  ' + delta, '-  ' + delta, 'Step  x' + m.multiplier, 'Back'];
    }
    case 'abort': return ['Keep brewing', 'Discard brew'];
    default: return ['Recipes', 'Pour over', 'Espresso', 'Settings', m.parent ? 'Back' : 'Exit'];
  }
}

export function scaleMenu(state, panel = 'quick', selected = 0, extra = {}) {
  return { ...state, screen: 'drs', transition: null, feedback: null, lastActivityAt: state.now, status: '',
    menu: { id: 'drs', panel, selected, parent: state.screen === 'drs' ? state.menu.parent : undefined, ...extra } };
}

function recipes(state, direct) {
  const choice = state.settings.recipe || state.settings.lastRecipe;
  return scaleMenu(state, 'recipes', 1, { index: Math.max(0, choice - 1), direct });
}

function update(state, change) {
  return { ...state, settings: { ...state.settings, ...change } };
}

export function startScale(state) {
  const { integration, startup, lastBrew } = state.settings;
  if (integration !== 'drs') return weigh(state);
  const mode = startup === 'last' ? lastBrew : startup;
  const recipe = scaleRecipes.findIndex(r => r.name === mode) + 1;
  const ready = weigh(update(state, { espresso: mode === 'espresso', recipe }));
  return mode === 'menu' ? scaleMenu(ready) : ready;
}

function leaveBrew(state) {
  const { espresso, recipe } = state.settings;
  const origin = espresso ? 'espresso' : recipe ? 'recipes' : 'pour';
  const cleared = weigh(update(state, { recipe: 0, lastRecipe: recipe || state.settings.lastRecipe }));
  return scaleMenu(cleared, 'quick', sections.indexOf(origin));
}

function back(state) {
  const { panel, direct, field, parent } = state.menu;
  if (panel === 'abort') return { ...state, screen: 'weighing', menu: { id: 'main', selected: 0 } };
  if (panel === 'adjust') {
    if (field === 'ratio') return scaleMenu(state, 'profiles', 3);
    return scaleMenu(state, field === 'espressoDose' ? 'espresso' : 'pour', isDose(field) ? 1 : 2);
  }
  if (panel === 'profiles') return scaleMenu(state, 'espresso', 2);
  if (panel === 'startup') return scaleMenu(state, 'settings', 1);
  if (!panel || panel === 'quick' || direct || state.settings.integration !== 'drs') {
    return parent ? { ...state, screen: parent.id, menu: parent } : weigh(state);
  }
  return scaleMenu(state, 'quick', sections.indexOf(panel));
}

function adjust(state, field) {
  return scaleMenu(state, 'adjust', 1, { field, draft: state.settings[field], multiplier: 1 });
}

function changeDraft(state) {
  const { menu } = state;
  const [min,max,step] = adjustments[menu.field];
  const draft = Math.max(min, Math.min(max, menu.draft + (menu.selected === 1 ? 1 : -1) * menu.multiplier * step));
  return { ...state, menu: { ...menu, draft } };
}

function select(state) {
  const { panel, selected, index, field, draft } = state.menu;
  const s = state.settings;
  if (s.integration !== 'drs') return selected ? back(state) : scaleMenu(update(clearBrew(state), { integration: 'drs' }));
  if (panel !== 'recipes' && panel !== 'abort' && selected === scaleRows(state).length - 1) return back(state);
  switch (panel) {
    case 'recipes': return weigh(update(state, { espresso: false, recipe: index + 1, lastRecipe: index + 1 }));
    case 'pour':
      if (!selected) return weigh(update(state, { espresso: false, recipe: 0 }));
      return adjust(state, selected === 1 ? 'pourDose' : 'pourRatio');
    case 'espresso':
      if (!selected) return weigh(update(state, { espresso: true }));
      if (selected === 1) return adjust(state, 'espressoDose');
      if (selected === 2) return scaleMenu(state, 'profiles', profiles.includes(s.ratio) ? profiles.indexOf(s.ratio) : 3);
      return update(state, { targetEnabled: !s.targetEnabled });
    case 'profiles':
      if (selected === 3) return adjust(state, 'ratio');
      return scaleMenu(update(state, { ratio: profiles[selected], targetEnabled: true }), 'espresso', 2);
    case 'settings':
      if (!selected) return update(state, { drsBle: !s.drsBle });
      if (selected === 1) return scaleMenu(state, 'startup', startupKeys.indexOf(s.startup));
      if (selected === 2) return weigh(update(state, { integration: 'none' }));
      return back(state);
    case 'startup': return back(update(state, { startup: startupKeys[selected] }));
    case 'adjust':
      if (selected === 3) return { ...state, menu: { ...state.menu, multiplier: state.menu.multiplier === 1 ? 10 : 1 } };
      if (selected) return changeDraft(state);
      if (field === 'ratio') return scaleMenu(update(state, { ratio: draft, targetEnabled: true }), 'espresso', 2);
      return back(update(state, { [field]: draft }));
    case 'abort': return selected ? leaveBrew(state) : back(state);
    default: return selected ? scaleMenu(state, sections[selected]) : recipes(state,false);
  }
}

export function scaleButton(state, action) {
  const { menu, scale, settings } = state;
  if (action.type === 'chord') {
    if (state.screen === 'drs') return back(state);
    if (state.timerRunning) return scaleMenu(state, 'abort');
    if (scale.busy || scale.result || !settings.espresso && settings.recipe) return leaveBrew(state);
    return scaleMenu(state);
  }
  if (!['tap','hold'].includes(action.type)) return state;
  const circle = action.name === 'circle';
  const hold = action.type === 'hold';
  if (state.screen === 'drs') {
    if (!circle) return hold ? back(state) : select(state);
    const key = menu.panel === 'recipes' ? 'index' : 'selected';
    const count = key === 'index' ? scaleRecipes.length : scaleRows(state).length;
    return { ...state, menu: { ...menu, [key]: (menu[key] + count + (hold ? -1 : 1)) % count } };
  }
  if (circle) {
    if (scale.busy) return state;
    return hold ? weigh(update(state, { espresso: !settings.espresso })) : tare(state);
  }
  if (state.timerRunning) return hold ? scaleMenu(state, 'abort') : square(state);
  if (scale.result?.repeatRecipe) return weigh(state);
  if (scale.busy || scale.result) return leaveBrew(state);
  return hold ? recipes(state,true) : square(state);
}
