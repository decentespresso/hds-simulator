import { recipePreview } from './scale-menu.mjs';

export function scaleRenderer(renderer) {
  const masks = new Map();
  const labels = new Map();
  const render = frame => renderer.render({ ...frame, settings: { ...frame.settings, screenFlipped: true } });

  function buttonMask({ held, settings, buttonFeedback }) {
    const key = [buttonFeedback, !!held.circle, !!held.square, settings.screenFlipped].join(':');
    if (!masks.has(key)) {
      masks.set(key, renderer.render({ screen: 'drs', menu: { rows: [] }, buttonFeedback, held, settings }));
    }
    return masks.get(key);
  }

  function textBitmap(text, small) {
    const key = (small ? 's' : 'm') + text;
    if (labels.has(key)) return labels.get(key);
    const pixels = small
      ? render({ screen: 'sofronio', drs: { guide: 4, cue: text } })
      : render({ screen: 'drs', menu: { rows: [text] } });
    const left = small ? 4 : 10;
    const right = small ? 92 : 128;
    const height = small ? 14 : 18;
    const ink = [];
    let width = 0;
    for (let y = 0; y < height; y++) {
      for (let x = left; x < right; x++) {
        if (!pixels[y * 128 + x]) continue;
        ink.push(y * 128 + x - left);
        width = Math.max(width, x - left + 1);
      }
    }
    const bitmap = { ink, width };
    if (labels.size >= 96) labels.clear();
    labels.set(key,bitmap);
    return bitmap;
  }

  function label(pixels, text, y, align, small = true, margin = 4) {
    const { ink, width } = textBitmap(text, small);
    const x = align === 'center' ? Math.floor((128 - width) / 2) : align === 'right' ? 128 - margin - width : margin;
    for (const pixel of ink) pixels[pixel + y * 128 + x] = 1;
  }

  function preview(index) {
    const p = recipePreview(index);
    const pixels = new Uint8Array(8192);
    label(pixels,p.position + ' ' + p.brewer,0,'left',true,3);
    label(pixels,'O+[] Back',0,'right',true,3);
    label(pixels,p.name,13,'center',false);
    for (let i = 14 * 128; i < 32 * 128; i++) pixels[i] ^= 1;
    label(pixels,p.weights,32,'center',false);
    label(pixels,p.pours,50,'left');
    label(pixels,p.finish,50,'right');
    return pixels;
  }

  function menuList({ rows, selected }) {
    const pixels = new Uint8Array(8192);
    const height = rows.length === 5 ? 13 : 16;
    for (const [index, row] of rows.entries()) {
      const [name, value] = row.split(/ {2,}/);
      const top = index * height;
      const y = top + (height === 13 ? -1 : 0);
      label(pixels,name,y,'left',true,6);
      if (value) label(pixels,value,y,'right',true,6);
      if (index === selected) {
        for (let i = top * 128; i < (top + height - 1) * 128; i++) pixels[i] ^= 1;
      }
    }
    return pixels;
  }

  function addFooter(pixels, text) {
    const progress = pixels.slice(54 * 128,60 * 128);
    for (let y = 49; y < 64; y++) pixels.fill(0,y * 128,y * 128 + 94);
    for (let x = 4; x < 94; x++) {
      if (progress[3 * 128 + x]) pixels[49 * 128 + x] = 1;
      if (progress[128 + x]) pixels[48 * 128 + x] = 1;
    }
    label(pixels,text,50,'left');
  }

  return state => {
    const { screen, menu, drs, held, buttonFeedback } = state;
    const weighing = screen === 'weighing' && drs;
    const picker = screen === 'drs' && menu.panel === 'recipes';
    if (weighing && state.now < state.shutdownUntil) return renderer.render(state);
    if (!weighing && screen !== 'drs') return renderer.render(state);
    const pixels = weighing ? render({ ...state, screen: 'sofronio' }) : picker ? preview(menu.index) : menuList(menu);
    if (screen === 'drs' && menu.panel === 'abort') {
      const seconds = Math.floor(state.timerMs / 1000);
      label(pixels,state.weight.toFixed(1) + 'g',40,'left',false,6);
      label(pixels,Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0'),40,'right',false,6);
    }
    if (weighing && drs.guide === 7) {
      if (drs.result.stoppedEarly) {
        for (let y = 0; y < 15; y++) pixels.fill(0,y * 128,y * 128 + 92);
        label(pixels,'BREW STOPPED',0,'left');
      }
      label(pixels,'O+[] Menu',49,'left');
      label(pixels,drs.result.repeatRecipe ? '[] Dose' : '[] Done',49,'right');
    }
    if (weighing && drs.guide === 1) addFooter(pixels,drs.name);
    if (weighing && drs.next) addFooter(pixels,'> ' + drs.next);
    if (weighing && state.timerRunning && !drs.mode && !drs.guide) {
      for (let y = 0; y < 15; y++) pixels.fill(0,y * 128,y * 128 + 92);
      label(pixels,'GOAL ' + Number(drs.target.toFixed(1)) + 'g',0,'left');
    }
    if (!state.settings.screenFlipped) pixels.reverse();
    if (held.circle || held.square) {
      const mask = buttonMask(state);
      for (let i = 0; i < pixels.length; i++) {
        if (buttonFeedback === 'icons') pixels[i] |= mask[i];
        else pixels[i] ^= mask[i];
      }
    }
    return pixels;
  };
}
