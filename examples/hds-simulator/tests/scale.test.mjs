import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createState, dispatch, advance, snapshot, readSettings, saveSettings } from '../src/state.mjs';
import { createRenderer } from '../src/renderer.mjs';

function device(settings) {
  let state = advance(createState(settings, true),1000);
  const send = (type, options = {}) => state = dispatch(state,{ type, ...options });
  const tick = ms => state = advance(state,ms);
  const down = name => send('buttonDown',{name});
  const up = name => send('buttonUp',{name});
  const press = (name,ms) => {
    down(name);
    tick(ms);
    up(name);
  };
  return {
    send, tick, down, up, read: () => snapshot(state),
    circle: (ms = 80) => press('circle',ms),
    square: (ms = 80) => press('square',ms),
    both(ms = 500) {
      down('circle');
      down('square');
      tick(ms);
      up('circle');
      up('square');
    },
  };
}

function choose(d, label) {
  const { rows, selected } = d.read().menu;
  const index = rows.findIndex(row => row.startsWith(label));
  assert.notEqual(index,-1,label + ' in ' + rows.join(', '));
  const steps = (index + rows.length - selected) % rows.length;
  for (let i=0; i<steps; i++) d.circle();
  d.square();
}

function selectRecipe(d, index) {
  choose(d,'Recipes');
  for (let i=0; i<6 && d.read().menu.index!==index; i++) d.circle();
  assert.equal(d.read().menu.index,index);
  d.square();
  return d;
}

function reload(d) {
  const storage = new Map();
  storage.setItem = storage.set;
  storage.getItem = storage.get;
  assert.ok(saveSettings(d.read().settings,storage,true));
  assert.equal(readSettings(storage).integration,'none');
  return device(readSettings(storage,true));
}

test('standalone menu works on battery and selecting a guide alone does not set the startup recipe', () => {
  const d = device();
  d.send('setUsb',{present:false});
  assert.deepEqual(d.read().menu.rows,['Recipes','Pour over','Espresso','Settings','Exit']);
  d.square();
  d.circle(900);
  assert.equal(d.read().menu.rows[1],'Chemex 3-Cup');
  d.circle();
  for (const name of ['Hoffmann 1-Cup','Kasuya 4:6','Howell V60','Kurasu Wave','Switch Hybrid','Chemex 3-Cup']) {
    assert.equal(d.read().menu.rows[1],name);
    d.circle();
  }
  d.square();
  assert.equal(d.read().drs.mode,0);
  assert.equal(d.read().drs.dose,15);
  assert.equal(d.read().settings.pourDose,160);
  assert.equal(reload(d).read().menu.panel,'quick');
  assert.equal(device({recipe:1,lastRecipe:1,rememberBrew:true}).read().menu.panel,'quick');
  assert.equal(device({startup:'invalid',lastBrew:'missing'}).read().menu.panel,'quick');
});

test('Back returns one level, restores the parent row, and never saves an edit or a preview', () => {
  const d = device();
  const initial = d.read().settings;
  for (const section of ['Pour over','Espresso','Settings']) {
    choose(d,section);
    if (section !== 'Settings') {
      for (const field of ['Dose','Ratio']) {
        choose(d,field);
        const profiles = section === 'Espresso' && field === 'Ratio';
        if (profiles) choose(d,'Custom');
        choose(d,'+');
        assert.notEqual(d.read().menu.draft,initial[d.read().menu.field]);
        choose(d,'Back');
        if (profiles) {
          assert.equal(d.read().menu.panel,'profiles');
          assert.equal(d.read().menu.selected,3);
          choose(d,'Back');
        }
        const menu = d.read().menu;
        assert.ok(menu.rows[menu.selected].startsWith(field));
      }
    }
    choose(d,'Back');
    const menu = d.read().menu;
    assert.equal(menu.rows[menu.selected],section);
    assert.equal(menu.totalPages,1);
  }
  choose(d,'Recipes');
  d.circle();
  d.both();
  assert.equal(d.read().menu.panel,'quick');
  choose(d,'Exit');
  d.square(900);
  d.circle();
  d.square(900);
  assert.equal(d.read().screen,'weighing');
  assert.deepEqual(d.read().settings,initial);
});

test('all six completed guides stay on results until Square returns to the same dose without taring', () => {
  const presets = [[15,250,120],[20,300,210],[26,390,165],[15,250,125],[20,320,125],[26,390,195]];
  for (const [index,[dose,water,seconds]] of presets.entries()) {
    const d = selectRecipe(device(),index);
    d.send('setWeight',{value:230});
    d.circle();
    d.send('setWeight',{value:230+dose});
    assert.equal(d.read().weight,dose);
    assert.equal(d.read().drs.dose,dose);
    assert.equal(d.read().drs.target,water);
    d.square();
    assert.equal(d.read().drs.start,1);
    d.tick(2100);
    assert.equal(d.read().drs.guide,9);
    assert.equal(d.read().timerRunning,false);
    d.send('followRecipe');
    d.tick(4000);
    assert.equal(d.read().drs.guide,4);
    assert.ok(d.read().weight > 0);
    d.tick((seconds-4)*1000);
    assert.equal(d.read().drs.guide,6);
    assert.equal(d.read().weight,water);
    d.square();
    assert.equal(d.read().drs.result.weight_g,water);
    assert.equal(d.read().drs.result.stoppedEarly,false);
    assert.equal(d.read().drs.result.ratio,water/dose);
    d.tick(60000);
    assert.equal(d.read().drs.result.weight_g,water);
    const morning = reload(d).read();
    assert.equal(morning.screen,'weighing');
    assert.equal(morning.drs.guide,1);
    assert.equal(morning.settings.recipe,index+1);
    assert.equal(morning.drs.dose,dose);
    assert.equal(morning.timerRunning,false);
    d.square();
    assert.equal(d.read().scale.phase,'idle');
    assert.equal(d.read().screen,'weighing');
    assert.equal(d.read().drs.guide,1);
    assert.equal(d.read().settings.recipe,index+1);
    assert.equal(d.read().weight,water);
    assert.equal(d.read().tareUntil,0);
    assert.equal(d.read().timerMs,0);
    d.both();
    assert.equal(d.read().menu.panel,'quick');
    assert.equal(d.read().menu.selected,0);
    choose(d,'Exit');
    assert.equal(d.read().screen,'weighing');
    assert.equal(d.read().drs.guide,undefined);
    d.square(900);
    assert.equal(d.read().menu.index,index);
  }
});

test('removing the brewer at drawdown remembers the recipe even when leaving results with both buttons', () => {
  const d = selectRecipe(device(),4);
  d.square();
  d.tick(1000);
  d.send('setWeight',{value:160});
  d.tick(125500);
  d.send('setWeight',{value:320});
  d.tick(1100);
  d.send('setWeight',{value:0});
  d.tick(100);
  assert.equal(d.read().drs.result.weight_g,320);
  d.both();
  assert.equal(d.read().menu.panel,'quick');
  for (const action of ['cancel','discard','stop']) {
    selectRecipe(d,1);
    d.square();
    d.tick(1000);
    if (action !== 'cancel') d.send('followRecipe');
    if (action === 'discard') {
      d.square(900);
      choose(d,'Discard brew');
    } else {
      d.square();
      if (action === 'stop') {
        assert.ok(d.read().drs.result.stoppedEarly);
        d.square();
      }
    }
    assert.equal(d.read().menu.panel,'quick');
    assert.equal(reload(d).read().drs.name,'Switch Hybrid');
  }
});

test('Startup persists independently of the last completed recipe and applies on restart and battery wake', () => {
  const d = device({lastBrew:'Kurasu Wave'});
  d.both();
  choose(d,'Settings');
  choose(d,'Startup');
  d.circle();
  choose(d,'Back');
  assert.equal(d.read().settings.startup,'last');
  for (const [label,screen,mode,recipe] of [
    ['Free pour','weighing',0,0], ['Espresso','weighing',1,0],
    ['Quick menu','drs',0,0], ['Last used','weighing',0,4],
  ]) {
    choose(d,'Startup');
    choose(d,label);
    assert.equal(d.read().menu.panel,'settings');
    assert.equal(d.read().menu.selected,1);
    const restored = reload(d).read();
    assert.equal(restored.screen,screen);
    assert.equal(restored.drs.mode,mode);
    assert.equal(restored.settings.recipe,recipe);
    assert.equal(restored.settings.lastBrew,'Kurasu Wave');
  }
  d.send('setWeight',{value:17});
  d.send('restart');
  d.tick(1000);
  assert.equal(d.read().drs.name,'Kurasu Wave');
  assert.equal(d.read().weight,17);
  assert.equal(d.read().scale.phase,'idle');
  d.both();
  choose(d,'Exit');
  d.send('setUsb',{present:false});
  d.circle();
  d.circle();
  assert.equal(d.read().screen,'off');
  d.square(900);
  assert.equal(d.read().drs.name,'Kurasu Wave');
  assert.equal(d.read().scale.phase,'idle');
  d.send('restart',{setup:true});
  d.tick(2000);
  assert.equal(d.read().screen,'main');
  d.send('resetDefaults');
  d.tick(1000);
  assert.equal(d.read().menu.panel,'quick');
  assert.equal(d.read().settings.lastBrew,'menu');
});

test('guided pours, waits and drawdown can all be discarded without rearming on exit', () => {
  for (const [ms,guide] of [[3000,4],[12000,5],[125000,6]]) {
    const d = selectRecipe(device(),0);
    d.square();
    d.tick(1000);
    d.send('followRecipe');
    d.tick(ms);
    assert.equal(d.read().drs.guide,guide);
    d.square(900);
    choose(d,'Discard brew');
    const after = d.read();
    assert.equal(after.menu.panel,'quick');
    assert.equal(after.menu.rows[after.menu.selected],'Recipes');
    assert.equal(after.drs.result,undefined);
    d.tick(5000);
    assert.equal(d.read().weight,after.weight);
    choose(d,'Exit');
    assert.equal(d.read().drs.guide,undefined);
    assert.equal(d.read().timerRunning,false);
  }
});

test('Switch previews both valve changes and keeps the weight steady while closing', () => {
  const d = selectRecipe(device(),4);
  d.square();
  d.tick(800);
  d.send('followRecipe');
  d.tick(30000);
  assert.equal(d.read().drs.next,'Close valve');
  d.tick(16000);
  assert.equal(d.read().weight,160);
  assert.equal(d.read().drs.cue,'Close, then pour');
  d.tick(30000);
  assert.equal(d.read().drs.next,'Open valve');
  d.tick(44000);
  assert.equal(d.read().drs.cue,'Open valve now');
});

test('Start then Cancel never powers off, including before tare completes', () => {
  for (const delay of [0,250,1100]) {
    const d = selectRecipe(device(),3);
    d.square();
    d.tick(delay);
    d.square();
    assert.equal(d.read().menu.panel,'quick');
    assert.equal(d.read().scale.phase,'idle');
    assert.equal(d.read().menu.rows[d.read().menu.selected],'Recipes');
    assert.equal(d.read().settings.recipe,0);
    assert.equal(d.read().drs.name,undefined);
  }
});

test('Cancel and Discard focus the original brewing mode without opening it', () => {
  const modes = [
    ['Recipes', () => selectRecipe(device(),3)],
    ['Pour over', () => device({startup:'pour', lastRecipe:4})],
    ['Espresso', () => device({startup:'espresso', lastRecipe:4})],
  ];
  for (const [label,ready] of modes) {
    for (const running of [false,true]) {
      const d = ready();
      d.square();
      d.tick(1000);
      if (running) {
        d.send('setWeight',{value:10});
        d.both();
        choose(d,'Discard brew');
      } else d.both();
      const { menu, scale, timerRunning } = d.read();
      assert.equal(menu.panel,'quick');
      assert.equal(menu.rows[menu.selected],label);
      assert.equal(scale.phase,'idle');
      assert.equal(timerRunning,false);
    }
  }
});

test('a staggered chord is one gesture even across the long-press boundary and USB removal', () => {
  const d = selectRecipe(device(),1);
  d.down('square');
  d.tick(600);
  d.down('circle');
  d.send('setUsb',{present:false});
  d.tick(400);
  assert.equal(d.read().screen,'weighing');
  d.tick(100);
  d.up('square');
  d.up('circle');
  assert.equal(d.read().menu.panel,'quick');
  assert.equal(d.read().menu.selected,0);
  assert.equal(d.read().drs.guide,undefined);
});

test('connected power-off warning can be dismissed with both buttons without confirming on Square down', () => {
  const d = device({startup:'pour'});
  d.send('setConnection',{connected:true});
  d.circle();
  d.circle();
  assert.ok(d.read().shutdownUntil > d.read().now);
  d.both();
  assert.equal(d.read().screen,'weighing');
  assert.equal(d.read().shutdownUntil,0);
  d.circle();
  d.circle();
  d.square();
  assert.equal(d.read().screen,'off');
});

test('active brews ignore tare, protect against short chords and require confirmation to discard', () => {
  const d = selectRecipe(device(),2);
  d.square();
  d.tick(700);
  d.send('togglePour');
  d.tick(3000);
  const elapsed = d.read().timerMs;
  assert.ok(elapsed > 2000);
  d.circle();
  d.circle(900);
  d.both(490);
  d.send('tare');
  assert.equal(d.read().screen,'weighing');
  assert.ok(d.read().timerMs > elapsed);
  d.square(900);
  assert.equal(d.read().menu.panel,'abort');
  d.both(100);
  assert.equal(d.read().menu.panel,'abort');
  assert.equal(d.read().menu.selected,0);
  d.square();
  assert.equal(d.read().timerRunning,true);
  d.both();
  assert.equal(d.read().menu.panel,'abort');
  d.circle();
  d.square();
  assert.equal(d.read().menu.panel,'quick');
  assert.equal(d.read().menu.rows[d.read().menu.selected],'Recipes');
  assert.equal(d.read().scale.phase,'idle');
  assert.equal(d.read().timerMs,0);
  assert.equal(d.read().controls.pouring,false);
  choose(d,'Exit');
  assert.equal(d.read().drs.name,undefined);
  d.send('restart');
  d.tick(1000);
  assert.equal(d.read().drs.name,undefined);
  choose(d,'Recipes');
  assert.equal(d.read().menu.index,2);
});

test('settling or lifting during confirmation cannot accept a result on behalf of the user', () => {
  for (const startup of ['espresso','pour']) {
    for (const discard of [true,false]) {
      const d = device({startup,lastBrew:'Switch Hybrid'});
      d.square();
      d.tick(1000);
      d.send('setWeight',{value:80});
      d.tick(3000);
      d.square(900);
      if (startup === 'pour') d.send('setWeight',{value:0});
      d.tick(6000);
      assert.equal(d.read().menu.panel,'abort');
      assert.equal(d.read().settings.lastBrew,'Switch Hybrid');
      choose(d,discard ? 'Discard brew' : 'Keep brewing');
      d.tick(200);
      assert.equal(d.read().settings.lastBrew,discard ? 'Switch Hybrid' : startup);
      if (discard) assert.equal(d.read().menu.panel,'quick');
      else assert.equal(d.read().drs.result.weight_g,80);
    }
  }
});

test('dose drafts can be cancelled or saved; espresso targets and first drop use the selected profile', () => {
  const d = device();
  choose(d,'Espresso');
  choose(d,'Dose');
  choose(d,'Step');
  choose(d,'+');
  assert.equal(d.read().menu.draft,230);
  d.square(900);
  assert.equal(d.read().menu.panel,'espresso');
  assert.equal(d.read().settings.espressoDose,180);
  choose(d,'Dose');
  choose(d,'+');
  choose(d,'Save');
  choose(d,'Ratio');
  choose(d,'Lungo');
  assert.equal(d.read().settings.ratio,30);
  choose(d,'Use espresso');
  assert.equal(d.read().drs.target,55.5);
  d.square();
  d.tick(2000);
  assert.equal(d.read().drs.start,3);
  d.send('setWeight',{value:1});
  assert.equal(d.read().timerRunning,false);
  d.tick(100);
  assert.equal(d.read().drs.first_drop_ms,1600);
  d.tick(7200);
  assert.equal(d.read().drs.result.weight_g,1);
  assert.equal(reload(d).read().drs.mode,1);
  d.square();
  assert.equal(d.read().menu.selected,2);
});

test('free pour uses its saved dose and ratio, starts only on water, and finishes at cup removal', () => {
  const d = selectRecipe(device(),0);
  d.both();
  choose(d,'Pour over');
  choose(d,'Ratio');
  choose(d,'-');
  choose(d,'Save');
  choose(d,'Free brewing');
  assert.equal(d.read().drs.target,248);
  d.send('timerCycle');
  d.tick(1000);
  d.send('setWeight',{value:0.9});
  assert.equal(d.read().timerRunning,false);
  d.send('setWeight',{value:1});
  d.tick(60000);
  d.send('setWeight',{value:248});
  d.tick(1100);
  d.down('square');
  d.send('setWeight',{value:0});
  d.up('square');
  assert.equal(d.read().drs.result.weight_g,248);
  assert.equal(d.read().drs.result.ratio,15.5);
  assert.equal(reload(d).read().drs.target,248);
  d.send('timerCycle');
  assert.equal(d.read().menu.panel,'quick');
});

test('DRS can be disabled and re-enabled without losing the HDS parent or inheriting a running timer', () => {
  const d = device();
  choose(d,'Settings');
  choose(d,'DRS');
  assert.equal(d.read().settings.integration,'none');
  d.square();
  assert.equal(d.read().timerRunning,true);
  d.both();
  choose(d,'SofronioDRS');
  choose(d,'Back');
  assert.equal(d.read().screen,'main');
  choose(d,'SofronioDRS');
  choose(d,'Enable DRS');
  assert.equal(d.read().timerRunning,false);
  choose(d,'Espresso');
  d.both();
  choose(d,'Back');
  assert.equal(d.read().screen,'main');
  assert.equal(d.read().menu.selected,3);
});

test('a brief positive spike or a falling reading does not start free pouring or a guided pour', () => {
  for (const d of [device({startup:'pour'}),selectRecipe(device(),0)]) {
    d.square();
    d.tick(800);
    for (const value of [-4,1.3,1,-1,2]) {
      d.send('setWeight',{value});
      d.tick(200);
      assert.equal(d.read().timerRunning,false);
    }
    d.send('setWeight',{value:3});
    d.tick(200);
    assert.equal(d.read().timerRunning,true);
    assert.equal(d.read().timerMs,0);
    assert.ok(d.read().drs.flow > 0);
    d.send('setWeight',{value:50});
    d.tick(100);
    d.send('setWeight',{value:49.5});
    if (d.read().drs.name) assert.equal(d.read().drs.reached,true);
    d.tick(1000);
    assert.equal(d.read().drs.flow,0);
    assert.equal(d.read().timerRunning,true);
  }
});

test('USB standby permits staggered either-button setup while DRS is active, not a second quick menu', () => {
  for (const first of ['circle','square']) {
    const d = device({startup:'pour'});
    d.circle();
    d.circle();
    d.tick(1000);
    assert.equal(d.read().screen,'charging');
    const second = first === 'circle' ? 'square' : 'circle';
    d.down(first);
    d.tick(950);
    d.down(second);
    d.tick(500);
    d.up(second);
    d.up(first);
    assert.equal(d.read().screen,'main');
    assert.equal(d.read().menu.selected,0);
    assert.equal(d.read().settings.integration,'drs');
    choose(d,'SofronioDRS');
    assert.equal(d.read().menu.rows.at(-1),'Back');
  }
});

test('standalone buttons invert the full HDS menu strips on menus, previews, dosing, brewing and results', async () => {
  const wasmBinary = await readFile(new URL('../dist/renderer.wasm',import.meta.url));
  const renderer = await createRenderer({wasmBinary});
  const render = renderer.render;
  for (const screenFlipped of [false,true]) {
    const d = device({screenFlipped});
    const check = () => {
      const current = d.read();
      const original = render(current);
      assert.ok(original.some(Boolean));
      for (const held of [{circle:true},{square:true},{circle:true,square:true}]) {
        const mask = renderer.render({ screen:'drs', buttonFeedback:'firmware', held, settings:{screenFlipped}, menu:{rows:[]} });
        assert.equal(mask.filter(Boolean).length,8 * 64 * (held.circle && held.square ? 2 : 1));
        const pressed = render({...current,held});
        assert.equal(pressed.findIndex((v,i)=>v !== (original[i] ^ mask[i])), -1, 'Only the HDS side strips change');
        assert.equal(render(current).findIndex((v,i)=>v !== original[i]), -1, 'Release restores the original pixels');
      }
    };
    check();
    d.square();
    check();
    d.square();
    check();
    d.square();
    d.tick(2000);
    check();
    d.send('followRecipe');
    d.tick(2300);
    check();
    d.square();
    assert.equal(d.read().drs.result.stoppedEarly,true);
    check();
  }
});
