import { scaleRecipes, simulatedPour } from './drs-scale-recipes.mjs';
import { consumeHeldButtons } from './buttons.mjs';

export const idle = Object.freeze({ phase: 'idle' });
export const activeRecipe = s => s.espresso ? null : scaleRecipes[s.recipe - 1];
export const dose = s => (s.espresso ? s.espressoDose : activeRecipe(s)?.dose_dg ?? s.pourDose) / 10;
const target = s => (activeRecipe(s)?.steps.findLast(step => step.target_dg)?.target_dg ??
  dose(s) * (s.espresso ? s.targetEnabled ? s.ratio : 0 : s.pourRatio)) / 10;
const net = state => state.grossWeight - state.tareOffset;

export function clearBrew(state) {
  return { ...state, scale: idle, timerRunning: false, timerMs: 0, pouring: false, tareUntil: 0 };
}

export function weigh(state) {
  return { ...clearBrew(state), screen: 'weighing', menu: { id: 'main', selected: 0 }, feedback: null,
    status: '', transition: null, lastActivityAt: state.now };
}

export function tare(state) {
  if (state.scale.busy) return state;
  return { ...weigh(state), tareOffset: state.grossWeight, tareUntil: state.now + 500 };
}

function finish(state, weight = net(state)) {
  const recipe = activeRecipe(state.settings);
  const stoppedEarly = !!recipe && simulatedPour(recipe, state.timerMs / 1000).guide !== 6;
  const lastBrew = recipe?.name ?? (state.settings.espresso ? 'espresso' : 'pour');
  const settings = stoppedEarly ? state.settings : { ...state.settings, lastBrew };
  const result = { stoppedEarly, repeatRecipe: !!recipe && !stoppedEarly, weight_g: weight, ratio: weight / dose(state.settings),
    average_flow_g_s: weight / Math.max(1, state.timerMs / 1000), peak_flow_g_s: state.scale.peak };
  return consumeHeldButtons({ ...state, settings, screen: 'weighing', menu: { id: 'main', selected: 0 },
    timerRunning: false, pouring: false, scale: { phase: 'result', result } });
}

export function square(state) {
  if (state.timerRunning) return finish(state);
  const readyAt = state.now + 500;
  return { ...tare(state), scale: { phase: 'taring', busy: true, readyAt, peak: 0 } };
}

function guideAt(recipe, ms) {
  const point = simulatedPour(recipe, ms / 1000);
  const action = recipe.steps[point.step - 1];
  const previous = recipe.steps.slice(0, point.step).filter(s => s.target_dg).at(-2);
  return { ...point, cue: action?.cue || '', previousTargetDg: previous?.target_dg ?? 0,
    targetDg: Math.round(point.target * 10), remaining: Math.ceil(point.remaining) };
}

function nextCue(recipe, point) {
  if (point.guide === 6) return '[] Finish';
  const next = recipe.steps[point.step];
  if (!next) return 'Let drain';
  if (next.cue === 'Close, then pour') return 'Close valve';
  if (next.cue === 'Open valve now') return 'Open valve';
  return next.target_dg ? 'Pour ' + next.target_dg / 10 + 'g' : next.cue || 'Wait ' + next.seconds + 's';
}

export function scaleReadout(state) {
  const { scale, settings, now, timerMs } = state;
  const recipe = activeRecipe(settings);
  const result = scale.result;
  const start = scale.phase === 'taring' ? 1 : scale.phase === 'waiting' ? settings.espresso ? 3 : 2 : 0;
  const frame = { extraction: !!(scale.busy || result), dose: dose(settings), mode: Number(settings.espresso),
    localPour: !recipe && !settings.espresso && state.timerRunning,
    start, target: target(settings), flow: scale.flow || 0, result, first_drop_ms: scale.firstDrop };
  if (!recipe) return frame;
  const setup = { ...frame, count: recipe.steps.length, doseDg: recipe.dose_dg, name: recipe.name };
  if (!state.timerRunning) {
    return { ...setup, guide: result ? 7 : start === 1 ? 2 : start === 2 ? 9 : 1,
      step: start === 2 ? 1 : 0, targetDg: start === 2 ? recipe.steps[0].target_dg : 0,
      cue: start === 2 ? recipe.steps[0].cue : '', cueAt: scale.readyAt };
  }
  const point = guideAt(recipe, timerMs);
  const action = recipe.steps[point.step - 1];
  const cueAt = action ? now - (action.seconds * 1000 - point.remaining) : now;
  const reached = point.guide === 4 && scale.reachedStep === point.step;
  return { ...setup, guide: point.guide, step: point.step, remaining: point.remaining, targetDg: point.targetDg,
    previousTargetDg: point.previousTargetDg, cueAt, cue: reached ? '' : point.cue, pace: reached ? -1 : point.pace,
    reached, next: nextCue(recipe,point), nextStep: recipe.steps[point.step] };
}

export function followRecipe(state) {
  if (state.screen !== 'weighing' || state.scale.phase !== 'waiting' || !activeRecipe(state.settings)) return state;
  return { ...state, pouring: false, timerRunning: true,
    scale: { ...state.scale, phase: 'brewing', following: true, lastWeight: 0 } };
}

const sampleMs = 100;
const pourConfirmMs = 400;
const stableWeightG = 0.2;

export function nextSampleAt(state) {
  const { scale, settings, now } = state;
  if (!scale.busy || scale.following) return Infinity;
  if (now < scale.readyAt) return scale.readyAt;
  if (!state.pouring && !state.timerRunning && !scale.startSignal) return Infinity;
  if (!state.pouring && state.timerRunning && !settings.espresso && scale.stableWeight === net(state)) return Infinity;
  if (scale.liftedAt != null && state.menu.panel === 'abort') return Infinity;
  return scale.sampleAt + sampleMs;
}

function measuredFlow(scale, now, weight) {
  const samples = (scale.samples || []).filter(p => p.at >= now - 700 && p.at < now);
  samples.push({ at:now, weight });
  if (now - samples[0].at < 200) return { samples, flow:0 };
  let x = 0, y = 0, xx = 0, xy = 0;
  for (const point of samples) {
    const time = point.at - now;
    x += time;
    y += point.weight;
    xx += time * time;
    xy += time * point.weight;
  }
  const count = samples.length;
  return { samples, flow:Math.max(0,1000 * (count * xy - x * y) / (count * xx - x * x)) };
}

export function updateBrew(before, state) {
  if (!state.scale?.busy) return state;
  const { now, settings } = state;
  let scale = state.scale;
  if (now < scale.readyAt) return state;
  const recipe = activeRecipe(settings);
  const changed = before.now === now && before.grossWeight !== state.grossWeight;
  if (!scale.following && !changed && now < scale.sampleAt + sampleMs) return state;
  scale = { ...scale, sampleAt:now };
  if (!state.timerRunning) {
    const minimum = settings.espresso ? 0.5 : 1;
    const signal = scale.startSignal;
    const weight = net(state);
    if (weight < minimum || weight > 1500 || !settings.espresso && signal && signal.peak - weight > stableWeightG) {
      return { ...state, scale: { ...scale, phase:'waiting', startSignal:null, samples:[] } };
    }
    if (!signal || now - signal.since < (settings.espresso ? sampleMs : pourConfirmMs)) {
      const startSignal = { since: signal?.since ?? now, peak: Math.max(signal?.peak ?? 0,weight) };
      return { ...state, scale: { ...scale, phase:'waiting', startSignal, samples:measuredFlow(scale,now,weight).samples } };
    }
    scale = { ...scale, phase:'brewing', startSignal:null, firstDrop:settings.espresso ? now - scale.readyAt : null };
    state = { ...state, timerRunning:true, timerMs:0 };
  }
  const point = recipe && simulatedPour(recipe, state.timerMs / 1000);
  if (scale.following) state = { ...state, grossWeight:state.tareOffset + point.weight };
  const weight = net(state);
  const confirming = state.menu.panel === 'abort';
  const lifted = settings.espresso ? scale.lastWeight - weight >= 15 || weight <= -5 : scale.stableWeight - weight >= 50;
  if (!scale.following && lifted) {
    if (!confirming && (!recipe || now > scale.liftedAt)) return finish(state, scale.lastWeight);
    return { ...state, scale:{ ...scale, liftedAt:scale.liftedAt ?? now, flow:0, samples:[] } };
  }
  const { flow, samples } = scale.following ? point : measuredFlow(scale,now,weight);
  if (point?.guide === 4 && Math.round(weight * 10) >= Math.round(point.target * 10)) scale.reachedStep = point.step;
  const moving = Math.abs(weight - scale.stillWeight) > stableWeightG || settings.espresso && flow >= 0.05;
  if (moving || scale.stillSince == null) {
    scale.stillSince = now;
    scale.stillWeight = weight;
  } else if (now - scale.stillSince >= 1000) {
    scale.stableWeight = scale.stillWeight;
    if (!confirming && settings.espresso && state.timerMs >= 7000) return finish(state);
  }
  return { ...state, scale: { ...scale, flow, samples, peak: Math.max(scale.peak,flow), lastWeight: weight, liftedAt:undefined } };
}
