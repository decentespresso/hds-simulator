const names = Object.freeze(["circle", "square"]);
export const LONG_PRESS_MS = 900;
export const CHORD_MS = 500;
const standbyButtonGapMs = 1000;
export const DOUBLE_CLICK_MS = 600;
export const CLICK_MS = 180;

export function initialButtons() {
  return Object.fromEntries(names.map((name) => [name, { downAt: null, longHandled: false, consumed: false, lastTapAt: null, releasedAt: null }]));
}

export function heldButtons(state) {
  return Object.fromEntries(names.map((name) => [name, state.buttons[name].downAt !== null]));
}

export function consumeHeldButtons(state) {
  return { ...state, chordAt: null, buttons: Object.fromEntries(names.map((name) =>
    [name, { ...state.buttons[name], consumed: state.buttons[name].downAt !== null || state.buttons[name].consumed }])) };
}

export function chordAllowed(state) {
  if (state.screen === "drs") return true;
  if (state.screen === "weighing") return state.icons.usbPresent || state.settings.integration !== "none";
  return state.screen === "charging" || state.screen === "off" && !state.icons.usbPresent;
}

function adjustingGrinder(state, name) {
  const { edit, selected } = state.menu;
  return state.screen === "grinder" && name === "square" && edit && edit !== "plug" && (selected === 1 || selected === 2);
}

function holdAt(state, name) {
  const press = state.buttons[name];
  if (press.downAt === null || press.consumed) return Infinity;
  if (adjustingGrinder(state, name)) return press.repeatAt ?? press.downAt + 650;
  if (press.longHandled) return Infinity;
  return press.downAt + (state.screen === "charging" ? standbyButtonGapMs + 1 : LONG_PRESS_MS);
}

export function pressButton(state, name) {
  if (!names.includes(name) || state.buttons[name].downAt !== null) return state;
  const next = { ...state, lastActivityAt: state.now, buttons: { ...state.buttons,
    [name]: { ...state.buttons[name], downAt: state.now, longHandled: false, consumed: false } } };
  const bothHeld = names.every(button => {
    const press = next.buttons[button];
    return press.downAt !== null && !press.consumed && !press.longHandled;
  });
  return { ...next, chordAt: bothHeld && chordAllowed(next) ? state.now : null };
}

export function releaseButton(state, name) {
  if (!names.includes(name) || state.buttons[name].downAt === null) return { state, action: null };
  if (state.chordAt !== null) state = consumeHeldButtons(state);
  const press = state.buttons[name];
  const tap = !press.longHandled && !press.consumed;
  const click = tap && state.now - press.downAt <= CLICK_MS;
  const double = click && press.lastTapAt !== null && state.now - press.lastTapAt <= DOUBLE_CLICK_MS;
  const powerTap = state.screen === 'weighing' && state.scale.phase === 'idle' &&
    (name === 'circle' || state.settings.integration !== 'drs');
  const next = { ...state, chordAt: null, buttons: { ...state.buttons,
    [name]: { downAt: null, longHandled: false, consumed: false, lastTapAt: click && !double && powerTap ? state.now : null,
      releasedAt: press.consumed ? press.releasedAt : state.now } } };
  return { state: next, action: { type: tap ? "tap" : "release", name, double, consumed: press.consumed } };
}

export function nextButtonDeadline(state) {
  const chord = state.chordAt === null || !chordAllowed(state) ? Infinity : state.chordAt + CHORD_MS;
  if (chord !== Infinity) return chord;
  if (["boot", "setup"].includes(state.screen)) return Infinity;
  return Math.min(...names.map(name => holdAt(state, name)));
}

export function takeDueButtons(state) {
  if (state.chordAt !== null && state.now >= state.chordAt + CHORD_MS && chordAllowed(state)) {
    return { state: consumeHeldButtons(state), actions: [{ type: "chord" }] };
  }
  if (state.chordAt !== null) return { state, actions: [] };
  if (["boot", "setup"].includes(state.screen)) return { state, actions: [] };
  return names.reduce((result, name) => {
    const press = result.state.buttons[name];
    if (result.state.now < holdAt(result.state, name)) return result;
    const repeatAt = adjustingGrinder(result.state, name) ? result.state.now + 250 : undefined;
    return { state: { ...result.state, buttons: { ...result.state.buttons, [name]: { ...press, longHandled: true, repeatAt } } },
      actions: [...result.actions, { type: "hold", name }] };
  }, { state, actions: [] });
}
