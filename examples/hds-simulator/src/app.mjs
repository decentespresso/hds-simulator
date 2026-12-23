import { createState, dispatch, advance, snapshot, readSettings, saveSettings } from './state.mjs';
import { hydrateIcons } from './icons.mjs';
import { bindControls } from './controls.mjs';
import { createButtonInput } from './button-input.mjs';
import { createApiControls } from './api-controls.mjs';
import { connectControlApi } from './api-bridge.mjs';
import { enableControls, presentClock, presentPixels, presentState } from './view.mjs';
import { scaleRenderer } from './scale-oled.mjs';
import { startScale } from './scale-menu.mjs';

const drsView = new URLSearchParams(location.search).get('drs');
const standalone = drsView === 'scale';
let state = createState(readSettings(undefined,standalone), standalone);
let renderer;
let renderScale;
let playing = true;
let lastWallTime = null;
let lastFrame = -1;
let lastOledFrame = -1;
let savedSettings = JSON.stringify(state.settings);
let failedSettings = null;
let storageError = '';
let publish = () => {};

export function getSnapshot() {
  return snapshot(state);
}

const oledFrame = now => Math.floor(now * 52 / 1000);

function redrawOled(current) {
  if (!renderer) return;
  if (renderScale) {
    presentPixels(renderScale(current));
    lastOledFrame = oledFrame(current.now);
    return;
  }
  const drs = current.screen === 'weighing' && current.settings.integration === 'drs';
  const brewing = current.timerRunning || current.timerMs > 0;
  const display = drs ? { ...current, screen:'sofronio', drs:{
    extraction:brewing, dose:current.settings.pourDose / 10,
    flow:current.controls.pouring ? current.controls.pourRate : 0,
    first_drop_ms:brewing ? current.now - current.timerMs : null,
  }} : current;
  presentPixels(renderer.render(display));
  lastOledFrame = oledFrame(current.now);
}

function redraw() {
  const current = snapshot(state);
  presentState(current);
  if (storageError) document.getElementById('notice').textContent = storageError;
  redrawOled(current);
  lastFrame = Math.floor(current.now / 100);
  publish();
}

function persistSettings() {
  const serialized = JSON.stringify(state.settings);
  if (serialized === savedSettings) {
    failedSettings = null;
    storageError = '';
    return;
  }
  if (serialized === failedSettings) return;
  const result = saveSettings(state.settings, undefined, standalone);
  if (result === false) {
    failedSettings = serialized;
    storageError = 'Settings could not be saved in this browser';
    return;
  }
  savedSettings = serialized;
  failedSettings = null;
  storageError = '';
}

export function send(event) {
  state = dispatch(state, event);
  persistSettings();
  redraw();
  return getSnapshot();
}

export function setPlaying(value) {
  playing = Boolean(value);
  lastWallTime = null;
  presentClock(playing);
  publish();
}

export function advanceTime(milliseconds) {
  setPlaying(false);
  if (!Number.isFinite(milliseconds) || milliseconds < 0 || milliseconds > 86400000) throw new RangeError('Invalid clock advance');
  state = advance(state, milliseconds);
  persistSettings();
  redraw();
  return getSnapshot();
}

function tick(wallTime) {
  if (playing && lastWallTime !== null) {
    state = advance(state, Math.max(0, wallTime - lastWallTime));
    if (Math.floor(state.now / 100) !== lastFrame) {
      persistSettings();
      redraw();
    } else if ((state.prompt.visible || standalone && state.timerRunning) && oledFrame(state.now) !== lastOledFrame) {
      redrawOled(snapshot(state));
    }
  }
  lastWallTime = wallTime;
  requestAnimationFrame(tick);
}

async function initialize() {
  if (drsView === 'wifi' || drsView === 'ble') {
    const { startDashboard } = await import('./dashboard.mjs');
    return startDashboard(drsView);
  }
  if (standalone) {
    document.body.classList.add('standalone');
    document.title = 'SofronioDRS | Scale only';
    document.querySelector('.identity h1').textContent = 'SofronioDRS';
    document.querySelector('.version').textContent = 'Standalone preview';
    document.querySelector('#button-feedback [value="lines"]').textContent = 'XOR side strips';
    document.querySelector('.drs-links strong').replaceWith(Object.assign(document.createElement('a'), { href:'./', textContent:'Menu' }));
    document.querySelector('[href="?drs=scale"]').setAttribute('aria-current','page');
    document.querySelector('.scale-actions').hidden = false;
    state = startScale(state);
  }
  document.body.classList.toggle('touch', navigator.maxTouchPoints > 0);
  hydrateIcons();
  const actions = { send, getSnapshot, setPlaying, isPlaying: () => playing, advanceTime,
    buttons: createButtonInput(send, getSnapshot) };
  bindControls(actions);
  presentClock(playing);
  const { createRenderer } = await import('./renderer.mjs');
  renderer = await createRenderer();
  if (standalone) renderScale = scaleRenderer(renderer);
  enableControls(renderer.metadata);
  redraw();
  publish = connectControlApi(createApiControls(actions));
  requestAnimationFrame(tick);
  return renderer.metadata;
}

export const ready = initialize();
ready.catch(error => {
  const notice = document.getElementById('notice') || document.body.appendChild(document.createElement('p'));
  notice.textContent = 'Simulator unavailable';
  console.error(error);
});
