import { setCleanView, setView } from './view.mjs';
import { bindNumberControl } from './number-controls.mjs';
import { CHORD_MS } from './buttons.mjs';

const byId = id => document.getElementById(id);

export function bindControls({ send, getSnapshot, setPlaying, isPlaying, advanceTime, buttons }) {
  byId('control-form').addEventListener('submit', event => event.preventDefault());
  bindNumberControl('weight', 'setWeight', send, () => getSnapshot().scale?.busy);
  bindNumberControl('pour-rate', 'setPourRate', send);
  const commands = {
    tare: { type: 'tare' },
    pour: { type: 'togglePour' },
    restart: { type: 'restart' },
    'setup-boot': { type: 'restart', setup: true },
    'reset-defaults': { type: 'resetDefaults' },
    'clear-prompt': { type: 'clearPrompt' },
    'double-tap': { type: 'scaleTap', count: 2 },
    'triple-tap': { type: 'scaleTap', count: 3 },
  };
  for (const [id, command] of Object.entries(commands)) byId(id).addEventListener('click', () => send(command));
  const switches = {
    'ble-enabled': ['setBle', 'enabled'],
    'ble-connected': ['setConnection', 'connected'],
    'wifi-enabled': ['setWifi', 'enabled'],
    'wifi-connected': ['setWifi', 'connected'],
    'usb-present': ['setUsb', 'present'],
    charging: ['setUsb', 'charging'],
  };
  for (const [id, [type, field]] of Object.entries(switches)) byId(id).addEventListener('change', event => send({ type, [field]: event.target.checked }));
  byId('battery').addEventListener('input', event => send({ type: 'setBattery', percent: Number(event.target.value) }));
  byId('scene').addEventListener('change', event => send({ type: 'jump', screen: event.target.value }));
  byId('button-feedback').addEventListener('change', event => send({ type: 'setButtonFeedback', value: event.target.value }));
  byId('show-prompt').addEventListener('click', () => send({ type: 'setPrompt', text: byId('prompt').value }));
  byId('prompt').addEventListener('input', event => { byId('prompt-length').textContent = `${event.target.value.length} / 128`; });
  byId('play-pause').addEventListener('click', () => setPlaying(!isPlaying()));
  byId('step').addEventListener('click', () => advanceTime(100));
  byId('view-detail').addEventListener('click', () => setView('detail'));
  byId('view-full').addEventListener('click', () => setView('full'));
  if (getSnapshot().scale) {
    const zoom = Object.assign(document.createElement('button'), { type: 'button', id: 'view-oled',
      className: 'mode-button', textContent: 'OLED', title: 'Enlarge OLED' });
    zoom.setAttribute('aria-pressed','false');
    byId('view-detail').before(zoom);
    zoom.onclick = () => setView('oled');
  }
  byId('clean-view').addEventListener('click', () => setCleanView(true));
  byId('exit-clean').addEventListener('click', () => setCleanView(false));
  document.addEventListener('keydown', event => { if (event.key === 'Escape') setCleanView(false); });
  const skip = ms => {
    const playing = isPlaying();
    advanceTime(ms);
    if (playing) setPlaying(true);
  };
  byId('follow-recipe').addEventListener('click', () => {
    const { scale, drs } = getSnapshot();
    if (scale.following) skip(drs.remaining);
    else send({ type: 'followRecipe' });
  });
  const both = byId('both');
  let pressedAt = null;
  const pressBoth = () => {
    if (Object.values(getSnapshot().held).some(Boolean)) return;
    pressedAt = getSnapshot().now;
    buttons.down('circle', 'chord');
    buttons.down('square', 'chord');
  };
  const releaseBoth = () => {
    if (pressedAt === null) return;
    const remaining = pressedAt + CHORD_MS - getSnapshot().now;
    if (remaining > 0) skip(remaining);
    buttons.up('circle', 'chord');
    buttons.up('square', 'chord');
    pressedAt = null;
  };
  const cancelBoth = () => {
    buttons.cancel('chord');
    pressedAt = null;
  };
  both.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    both.setPointerCapture(event.pointerId);
    pressBoth();
  };
  both.onpointerup = releaseBoth;
  both.onpointercancel = cancelBoth;
  both.onlostpointercapture = cancelBoth;
  both.onclick = event => {
    if (event.detail === 0) {
      pressBoth();
      releaseBoth();
    }
  };
  window.addEventListener('blur',cancelBoth);
  bindButtons(buttons);
}

function bindButtons(buttons) {
  const pointerIds = new Map();
  const keys = new Map();
  const down = name => buttons.down(name, 'local');
  const up = name => buttons.up(name, 'local');
  const cancel = () => {
    pointerIds.clear();
    keys.clear();
    buttons.cancel('local');
  };
  for (const button of document.querySelectorAll('.physical-button, [data-physical]')) {
    const name = button.dataset.physical || button.id;
    button.addEventListener('pointerdown', event => {
      if (button.disabled || event.button !== 0 || pointerIds.has(name)) return;
      if (document.activeElement === byId('weight')) document.activeElement.blur();
      event.preventDefault();
      pointerIds.set(name, event.pointerId);
      button.setPointerCapture(event.pointerId);
      down(name);
    });
    button.addEventListener('pointerup', event => {
      if (pointerIds.get(name) !== event.pointerId) return;
      event.preventDefault();
      pointerIds.delete(name);
      up(name);
    });
    button.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', event => { if (pointerIds.get(name) === event.pointerId) cancel(); });
    button.addEventListener('click', event => {
      if (event.detail !== 0 || button.disabled || pointerIds.has(name) || Array.from(keys.values()).includes(name)) return;
      down(name);
      up(name);
    });
    button.addEventListener('keydown', event => {
      if ([' ', 'Enter'].includes(event.key) && !event.repeat && !keys.has(event.code)) {
        event.preventDefault();
        keys.set(event.code, name);
        down(name);
      }
    });
  }
  document.addEventListener('keydown', event => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const name = event.code === 'KeyC' ? 'circle' : event.code === 'KeyS' ? 'square' : null;
    if (!name || byId(name).disabled || keys.has(event.code)) return;
    event.preventDefault();
    keys.set(event.code, name);
    down(name);
  });
  document.addEventListener('keyup', event => {
    const name = keys.get(event.code);
    if (!name) return;
    event.preventDefault();
    keys.delete(event.code);
    up(name);
  });
  window.addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
}
