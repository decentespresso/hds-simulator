import { setIcon } from './icons.mjs';
import { chordAllowed } from './buttons.mjs';

const byId = id => document.getElementById(id);
const titles = { quick: 'Quick menu', pour: 'Pour over', espresso: 'Espresso', settings: 'Settings',
  adjust: 'Adjust', profiles: 'Espresso ratio', startup: 'Startup', abort: 'Abort brew?', recipes: 'Recipes' };

function action(name, label, hold) {
  const button = byId('action-' + name);
  button.lastElementChild.textContent = label;
  button.disabled = !label;
  button.classList.toggle('is-held',byId(name).classList.contains('is-held'));
  const title = [label || 'Locked',hold && 'Hold: ' + hold].filter(Boolean).join(' / ');
  byId(name).title = button.title = title;
  byId(name).setAttribute('aria-label', name + ': ' + title);
}

export function presentScale(state) {
  const { screen, menu, scale, drs } = state;
  const weighing = screen === 'weighing' && drs;
  const inMenu = screen === 'drs';
  const panel = menu.panel || 'quick';
  const picker = inMenu && panel === 'recipes';
  const atRoot = inMenu && drs && panel === 'quick' && !menu.parent;
  const standby = screen === 'charging' || screen === 'off';
  const both = byId('both');
  const shutdown = weighing && state.now < state.shutdownUntil;
  const command = inMenu ? atRoot ? 'Exit' : 'Back' : scale.busy || shutdown ? 'Cancel' : standby ? 'Setup' : 'Menu';
  const icon = command === 'Menu' || command === 'Setup' ? 'List' : command === 'Back' ? 'ChevronLeft' : 'X';
  if (both.firstElementChild.dataset.icon !== icon) setIcon(both.firstElementChild,icon);
  both.lastElementChild.textContent = command;
  both.title = 'Hold both buttons: ' + command;
  byId('scene').disabled = !!scale.busy;
  byId('tare').disabled = screen !== 'weighing' || !!scale.busy || !!shutdown;
  if (scale.busy) byId('double-tap').disabled = true;
  both.disabled = !chordAllowed(state);
  for (const id of ['pour','pour-rate','weight']) byId(id).disabled = !!scale.following;
  byId('follow-recipe').hidden = !(weighing && drs.name && !scale.result);
  byId('follow-recipe').disabled = scale.phase !== 'waiting' && !scale.following;
  byId('follow-recipe').lastElementChild.textContent = scale.following ? 'Next step' : 'Follow recipe';
  if (scale.following && drs.guide === 6) byId('follow-recipe').disabled = true;
  if (shutdown) {
    byId('screen-label').textContent = 'POWER OFF?';
    byId('oled').setAttribute('aria-label','App connected. Square to force power off, Circle to cancel.');
    action('circle','Cancel');
    action('square','Power off');
  } else if (inMenu) {
    byId('screen-label').textContent = (drs ? titles[panel] : 'SofronioDRS').toUpperCase();
    byId('oled').setAttribute('aria-label', picker ? menu.rows.join(', ') + ', hold both to go back' :
      (drs ? titles[panel] : 'SofronioDRS') + ', ' + menu.rows[menu.selected]);
    action('circle', 'Next', 'Previous');
    action('square', picker ? 'Use recipe' : 'Select', command);
  } else if (weighing) {
    const label = drs.name || (drs.mode ? 'Espresso' : 'Free pour');
    byId('screen-label').textContent = label.toUpperCase();
    const weight = drs.result?.weight_g ?? state.weight;
    const phase = drs.result?.stoppedEarly ? 'Brew stopped' : scale.phase;
    byId('oled').setAttribute('aria-label', [label,phase,weight.toFixed(1) + ' grams',drs.cue,
      drs.targetDg && 'Goal ' + drs.targetDg / 10 + ' grams',drs.next && 'Next: ' + drs.next].filter(Boolean).join(', '));
    action('circle', scale.busy ? '' : 'Tare', scale.busy ? '' : drs.mode ? 'Pour over' : 'Espresso');
    const resultAction = scale.result?.repeatRecipe ? 'Next dose' : 'Done';
    action('square', scale.result ? resultAction : state.timerRunning ? 'Stop' : scale.busy ? 'Cancel' : 'Start',
      state.timerRunning ? 'Cancel brew' : scale.busy ? 'Cancel' : scale.result ? resultAction : 'Recipes');
  } else if (standby) {
    const wake = state.settings.quickBoot ? 'Wake' : 'Hold to wake';
    action('circle',wake);
    action('square',wake);
  } else {
    action('circle',screen === 'weighing' ? 'Tare' : 'Next');
    action('square',screen === 'weighing' ? 'Timer' : 'Select');
  }
}
