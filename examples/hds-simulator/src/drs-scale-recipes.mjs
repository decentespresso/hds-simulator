const drsRecipePresets = [
  {
    name: 'Hoffmann 1-Cup', dose_dg: 150,
    prep: { brewer: 'Hario V60 (1 cup)' },
    notes: 'Swirl gently at 0:10 after the bloom pour. Swirl again at 2:00 after the final pour. Let the brew drain; around 3:00 is a guide, not a stop time.',
    steps: [[500, 10, 'Bloom'], [0, 35, 'Swirl gently'], [1000, 15], [0, 10], [1500, 10], [0, 10], [2000, 10], [0, 10], [2500, 10]],
  },
  {
    name: 'Kasuya 4:6', dose_dg: 200,
    prep: { brewer: 'Hario V60', grind: 'Coarse', temperature_c: 92 },
    notes: 'Stop pouring at each target and wait for the next start. Remove the dripper at 3:30.',
    noPace: true,
    steps: [[500, 45], [1200, 45], [1800, 40], [2400, 30], [3000, 50]],
  },
  {
    name: 'Howell V60', dose_dg: 260,
    prep: { brewer: 'Hario V60-02' },
    notes: 'Rinse the filter and discard the rinse water. Level the grounds and tare. Pour from the center outward and back inward. Let the brew drain; expect around 3:30.',
    steps: [[650, 15, 'Pour in circles'], [0, 15], [1300, 15], [0, 15], [1950, 15], [0, 15], [2600, 15], [0, 15], [3250, 15], [0, 15], [3900, 15]],
  },
].map(({ steps, noPace, ...preset }) => ({ ...preset, timing: 'time', steps: steps.map(([target_dg, seconds, cue]) =>
  ({ target_dg, seconds, ...(cue ? { cue } : {}), ...(noPace ? { pace_s: 0 } : {}) })) }));

export const scaleRecipes = [...drsRecipePresets,
  {"name":"Kurasu Wave","dose_dg":150,"steps":[{"target_dg":300,"seconds":10,"cue":"Wet evenly"},{"target_dg":0,"seconds":25,"cue":"Let bloom"},{"target_dg":1500,"seconds":30,"cue":"Slow circles"},{"target_dg":0,"seconds":40,"cue":"Let bed fall"},{"target_dg":2500,"seconds":20,"cue":"Final 100 g"}]},
  {"name":"Switch Hybrid","dose_dg":200,"steps":[{"target_dg":1600,"seconds":25,"cue":"Open: pour half"},{"target_dg":0,"seconds":20,"cue":"Leave open"},{"target_dg":3200,"seconds":25,"cue":"Close, then pour"},{"target_dg":0,"seconds":50,"cue":"Steep closed"},{"target_dg":0,"seconds":5,"cue":"Open valve now"}]},
  {"name":"Chemex 3-Cup","dose_dg":260,"steps":[{"target_dg":1000,"seconds":15,"cue":"Wet the whole bed"},{"target_dg":0,"seconds":45},{"target_dg":2000,"seconds":15,"cue":"Circle out"},{"target_dg":0,"seconds":45},{"target_dg":3000,"seconds":15,"cue":"Circle out"},{"target_dg":0,"seconds":45},{"target_dg":3900,"seconds":15,"cue":"Finish at 390 g"}]}
];

function drsRecipeStepPace(step) {
  return step.target_dg > 0 ? (step.pace_s ?? step.seconds) : 0;
}

function valveTime(step) {
  return step.cue === 'Close, then pour' && step.seconds && drsRecipeStepPace(step) > 2 ? 2 : 0;
}

export function simulatedPour(recipe, t) {
  let previous = 0, at = 0;
  const { steps } = recipe;
  for (const [i, step] of steps.entries()) {
    const target = step.target_dg / 10 || previous;
    const pace = drsRecipeStepPace(step) || step.seconds * 0.55 || (target - previous) / 5;
    const elapsed = t - at;
    const duration = step.seconds || pace;
    if (elapsed < duration) {
      const valve = valveTime(step);
      const rate = (target - previous) / (pace - valve);
      const fraction = Math.min(1, Math.max(0,elapsed - valve) / (pace - valve));
      const weight = previous + (target - previous) * fraction;
      return { step:i+1, guide:step.target_dg ? 4 : 5, target, weight,
        flow:elapsed >= valve && elapsed < pace ? rate : 0,
        next:(steps.slice(i+1).find(s => s.target_dg)?.target_dg || 0) / 10,
        pace:drsRecipeStepPace(step) ? weight : -1, remaining:step.seconds ? (duration - elapsed) * 1000 : 0 };
    }
    at += duration;
    previous = target;
  }
  return { guide:6, remaining:0, step:0, next:0, weight:previous, target:previous, flow:0, pace:-1, drainAt:at };
}
