import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const root = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const currentCheckout = path.resolve(process.env.HDS_CURRENT_CHECKOUT || root);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'hds-simulator-pages-'));
const site = path.join(temporary, 'site');
const output = process.env.HDS_SCREENSHOTS || path.join(root, '.pio.nosync/hds-simulator-checks/pages');
const prefix = '/hds-simulator/';
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'application/javascript', '.wasm': 'application/wasm', '.png': 'image/png', '.json': 'application/json', '.md': 'text/plain; charset=utf-8' };
let checks = 0;
let browser;
let server;
let errors = [];
let requests = [];
let sockets = [];
const check = (condition, message) => { assert(condition, message); checks++; };
const invert = value => value === 186 ? 40 : 186;
const leftStrip = index => index % 128 < 12;
const rightStrip = index => index % 128 >= 115 && index % 128 < 127;
const firmwareLeft = index => index % 128 < 8;
const firmwareRight = index => index % 128 >= 119 && index % 128 < 127;
const current = page => page.evaluate(async () => (await import('./src/app.mjs')).getSnapshot());
const step = (page, ms) => page.evaluate(async ms => (await import('./src/app.mjs')).advanceTime(ms), ms);
const pixels = page => page.locator('#oled').evaluate(canvas => Array.from(canvas.getContext('2d').getImageData(0, 0, 128, 64).data).filter((_, index) => index % 4 === 0));
const ready = page => page.evaluate(async () => { const app = await import('./src/app.mjs'); await app.ready; app.setPlaying(false); });
const reload = async page => { await page.reload(); await ready(page); };
const press = async (page, id, touch = false) => { await page.locator(`#${id}`)[touch ? 'tap' : 'click'](); };
const screenshot = async (page, name) => {
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.controls').scrollTo(0, 0); });
  await page.screenshot({ path: path.join(output, name), fullPage: true });
};

async function inventory(directory, relative = '') {
  const entries = await fs.readdir(path.join(directory, relative), { withFileTypes: true });
  const groups = await Promise.all(entries.map(entry => {
    assert(entry.isFile() || entry.isDirectory(), 'Pages artifact contains only regular files and directories');
    const name = path.posix.join(relative, entry.name);
    return entry.isDirectory() ? inventory(directory, name) : [name];
  }));
  return groups.flat().sort();
}

async function serve(request, response) {
  if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
  const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
  if (!pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
  const relative = pathname.slice(prefix.length);
  const filename = path.resolve(site, !relative || relative.endsWith('/') ? `${relative}index.html` : relative);
  const inside = path.relative(site, filename);
  if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) { response.writeHead(403).end(); return; }
  try {
    if (!(await fs.stat(filename)).isFile()) { response.writeHead(404).end(); return; }
    const body = await fs.readFile(filename);
    response.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}

async function menuSetting(page, row, touch = false) {
  await page.locator('#scene').selectOption('display');
  for (let index = 0; index < row; index++) await press(page, 'circle', touch);
  await press(page, 'square', touch);
}

async function navigation(page, url, variant) {
  const selected = variant === 'current' ? 'Current' : 'Menu demo';
  const currentLink = page.getByRole('link', { name: 'Current', exact: true });
  const demoLink = page.getByRole('link', { name: 'Menu demo', exact: true });
  check(await currentLink.getAttribute('href') === (variant === 'current' ? './' : '../'), `${variant} Current link is relative`);
  check(await demoLink.getAttribute('href') === (variant === 'current' ? './demo/' : './'), `${variant} Menu demo link is relative`);
  check(await page.getByRole('link', { name: selected, exact: true }).getAttribute('aria-current') === 'page', `${variant} navigation identifies the active page`);
  check(await page.locator('[aria-current="page"]').count() === 1, `${variant} has exactly one current-page marker`);
  check(await page.locator('meta[name="hds-control-api"]').getAttribute('content') === '', `${variant} static API stays disabled`);
  const opposite = variant === 'current' ? demoLink : currentLink;
  const destination = new URL(variant === 'current' ? 'demo/' : '../', url).href;
  await opposite.click();
  await ready(page);
  check(page.url() === destination, `${variant} navigation opens the other simulator`);
  await page.goto(url);
  await ready(page);
}

async function screens(page, variant, viewport, touch) {
  const label = `${variant}-${viewport}`;
  await press(page, 'reset-defaults', touch);
  check((await current(page)).screen === 'boot', `${label} shows boot`);
  check((await pixels(page)).some(value => value > 100), `${label} boot OLED is nonblank`);
  await screenshot(page, `${label}-boot.png`);
  await step(page, 1000);
  check((await current(page)).screen === 'weighing', `${label} boot follows virtual time`);
  const { firmwareVersion, buildDate, revision } = (await current(page)).info;
  if (variant === 'demo' || currentCheckout === root) {
    check(firmwareVersion === 'FW: 3.2.0' && revision === '4a4bafe' && buildDate === 'Dec 28 2026', label+' DRS demo revision');
    check((await page.locator('.version').textContent()).includes('3.2.0'),label+' matching header');
    for (const [id, title, index] of [['drs','SofronioDRS',3],['grinder','Grind by weight',6]]) {
      await page.locator('#scene').selectOption('main');
      for (let i=0;i<index;i++) await press(page,'circle',touch);
      check((await current(page)).menu.rows[index] === title,label+' menu entry '+title);
      await screenshot(page,label+'-main-'+id+'.png');
      await press(page,'square',touch);
      check((await current(page)).screen === id,label+' opens '+title);
      await screenshot(page,label+'-'+id+'.png');
      if (id === 'drs') {
        assert.deepEqual((await current(page)).menu.rows,['Enable DRS','Back']);
        await press(page,'circle',touch);
      }
      await press(page,'square',touch);
      check((await current(page)).menu.selected === index,label+' Back returns to '+title);
      await page.locator('#scene').selectOption(id);
      check((await current(page)).screen === id,label+' shortcut '+title);
    }
    await page.locator('#scene').selectOption('weighing');
  } else {
    check(firmwareVersion === 'FW: 3.1.17' && buildDate === 'Nov 20 2026' && revision === '1efca39', label+' stock version');
  }
  const lit = (await pixels(page)).filter(value => value > 100).length;
  check(lit > 0 && lit < 8192, `${label} weighing OLED contains actual raster pixels`);
  check(await page.locator('.scale-photo').evaluate(image => image.complete && image.naturalWidth === 2362), `${label} photograph loads`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} has no horizontal overflow`);
  if (viewport === 'desktop') check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `${label} fits the desktop viewport vertically`);
  await screenshot(page, `${label}-weighing.png`);
  await page.locator('#weight').fill('12.5');
  await press(page, 'tare', touch);
  check((await current(page)).weight === 0, `${label} visible tare control works`);
  check((await current(page)).controls.pourRate === 3, `${label} default pouring rate remains 3 g/s`);
  await press(page, 'pour', touch);
  check(Math.abs((await step(page, 2000)).weight - 6) < 0.001, `${label} pouring follows virtual time`);
  await press(page, 'pour', touch);
  await page.locator('#scene').selectOption('main');
  await press(page, 'circle', touch);
  check((await current(page)).menu.selected === 1, `${label} physical Circle navigates menus`);
  await press(page, 'square', touch);
  check((await current(page)).screen === 'scale', `${label} physical Square opens a submenu`);
  await screenshot(page, `${label}-menu.png`);
  await menuSetting(page, 3, touch);
  await page.locator('#scene').selectOption('weighing');
  await page.locator('#ble-connected').check();
  await press(page, 'show-prompt', touch);
  check((await current(page)).prompt.visible, `${label} opt-in App Text works without a server API`);
  const initial = await pixels(page);
  await step(page, 1019);
  check(JSON.stringify(await pixels(page)) === JSON.stringify(initial), `${label} prompt holds before the first pixel step`);
  await step(page, 1);
  check(JSON.stringify(await pixels(page)) !== JSON.stringify(initial), `${label} prompt starts scrolling at 1020ms`);
  await screenshot(page, `${label}-scroll.png`);
}

async function stockButtonFeedback(page, label, touch) {
  const [left,right] = (await current(page)).info.firmwareVersion === 'FW: 3.2.0'
    ? [firmwareLeft,firmwareRight] : [leftStrip,rightStrip];
  const scene = page.locator('#scene');
  await scene.selectOption('main');
  const exit = await pixels(page);
  await press(page, 'circle', touch);
  const scaleRow = await pixels(page);
  await scene.selectOption('scale');
  const scale = await pixels(page);
  await scene.selectOption('main');
  await page.locator('#circle').focus();
  for (const [key, before, after, strip] of [['c', exit, scaleRow, left], ['s', scaleRow, scale, right]]) {
    await page.keyboard.down(key);
    assert.deepEqual(await pixels(page), before.map((value, index) => strip(index) ? invert(value) : value), `${label} renders the stock XOR strip for ${key}`);
    await page.keyboard.up(key);
    assert.deepEqual(await pixels(page), after, `${label} removes the stock XOR strip when ${key} is released`);
    checks += 2;
  }
}

async function buttonFeedback(page, label, touch) {
  await press(page, 'reset-defaults', touch);
  await step(page, 1000);
  check(await page.locator('#button-feedback').inputValue() === 'firmware' && (await current(page)).buttonFeedback === 'firmware', `${label} defaults to firmware feedback`);
  check(await page.locator('#button-feedback option[value="firmware"]').textContent() === 'Firmware', `${label} names the firmware feedback option`);
  check(await page.locator('#button-feedback option[value="lines"]').textContent() === 'Side lines', `${label} names the full-height side-line option`);
  check(await page.locator('#button-feedback option[value="xor"]').textContent() === 'XOR corner icons', `${label} names the alternate corner-icon option`);
  await page.locator('#scene').selectOption('weighing');
  const iconBackground = await pixels(page);
  await page.locator('#circle').focus();
  await page.keyboard.down('c');
  await page.keyboard.down('s');
  const iconPixels = await pixels(page);
  const iconMask = iconPixels.map((value, index) => value !== iconBackground[index]);
  check(iconMask.some(Boolean) && iconMask.every((value, index) => !value || index < 2048 && (index % 128 < 15 || index % 128 >= 114)), `${label} captures original weighing corner bitmaps`);
  await page.keyboard.up('s');
  await page.keyboard.up('c');
  for (const mode of ['lines', 'xor']) {
    await page.locator('#button-feedback').selectOption(mode);
    check((await current(page)).buttonFeedback === mode, `${label} selector enables ${mode} feedback`);
    await press(page, 'restart', touch);
    check((await current(page)).buttonFeedback === mode && await page.locator('#button-feedback').inputValue() === mode, `${label} restart preserves the visible ${mode} preference`);
    await step(page, 1000);
    for (const screen of ['main', 'weighing']) {
      await page.locator('#scene').selectOption(screen);
      const unheld = await pixels(page);
      await page.locator('#circle').focus();
      await page.keyboard.down('c');
      await page.keyboard.down('s');
      const state = await current(page);
      check(state.held.circle && state.held.square, `${label} holds both physical controls in ${screen}`);
      const expected = unheld.map((value, index) => mode === 'lines' ?
        leftStrip(index) || rightStrip(index) ? invert(value) : value :
        iconMask[index] ? invert(value) : value);
      assert.deepEqual(await pixels(page), expected, `${label} renders exact ${mode} pixels in ${screen}`);
      checks++;
      await screenshot(page, `${label}-${screen}-${mode}.png`);
      await page.keyboard.up('s');
      await page.keyboard.up('c');
      const released = await pixels(page);
      const releasedState = await current(page);
      check(!releasedState.held.circle && !releasedState.held.square, `${label} releases both physical controls in ${screen}`);
      await page.locator('#button-feedback').selectOption('icons');
      assert.deepEqual(await pixels(page), released, `${label} release restores the unheld icon-mode pixels from ${mode}`);
      checks++;
      await page.locator('#button-feedback').selectOption(mode);
    }
    await reload(page);
    check((await current(page)).buttonFeedback === 'firmware' && await page.locator('#button-feedback').inputValue() === 'firmware', `${label} reload resets the transient ${mode} preference`);
    await page.locator('#button-feedback').selectOption(mode);
    await press(page, 'reset-defaults', touch);
    check((await current(page)).buttonFeedback === 'firmware' && await page.locator('#button-feedback').inputValue() === 'firmware', `${label} Reset Defaults restores firmware feedback from ${mode}`);
  }
}

async function batteryInfo(page, variant, label, touch) {
  await page.locator('#scene').selectOption('info');
  assert.deepEqual((await current(page)).menu.rows, ['Back', 'Status', 'About', 'Bat. Info'], `${label} keeps the stock Info menu rows`);
  checks++;
  if (variant !== 'demo') return;
  for (let index = 0; index < 3; index++) await press(page, 'circle', touch);
  await press(page, 'square', touch);
  const oled = page.locator('#oled');
  const opened = await current(page);
  check(opened.screen === 'batteryInfo' && opened.info.batteryPage === 0, `${label} opens Bat. Info at page 1`);
  check(await oled.getAttribute('aria-label') === 'HDS Bat. Info, battery health 94%, charge level 90%', `${label} exposes sample readings on Bat. Info`);
  const isBatteryRow = index => index >= 41 * 128 && index < 50 * 128;
  const isHealth = index => isBatteryRow(index) && index % 128 < 64;
  const isCharge = index => isBatteryRow(index) && index % 128 >= 64;
  const initial = await pixels(page);
  check(initial.some((value, index) => isHealth(index) && value === 186) &&
    initial.some((value, index) => isCharge(index) && value === 186), `${label} draws both OLED readings`);
  await screenshot(page, `${label}-battery-info-page-1.png`);
  await page.locator('#battery').press('End');
  check(await oled.getAttribute('aria-label') === 'HDS Bat. Info, battery health 94%, charge level 100%', `${label} updates charge independently of health`);
  const updated = await pixels(page);
  check(updated.every((value, index) => !isHealth(index) || value === initial[index]) &&
    updated.some((value, index) => isCharge(index) && value !== initial[index]), `${label} redraws the OLED charge reading without changing health`);
  await press(page, 'square', touch);
  const second = await current(page);
  check(second.screen === 'batteryInfo' && second.info.batteryPage === 1, `${label} Square opens Bat. Info page 2`);
  assert.notDeepEqual(await pixels(page), updated, `${label} draws a different second page`);
  checks++;
  await screenshot(page, `${label}-battery-info-page-2.png`);
  await press(page, 'circle', touch);
  const first = await current(page);
  check(first.screen === 'batteryInfo' && first.info.batteryPage === 0, `${label} Circle returns to Bat. Info page 1`);
  assert.deepEqual(await pixels(page), updated, `${label} restores the updated Bat. Info readings`);
  checks++;
  await press(page, 'circle', touch);
  const closed = await current(page);
  check(closed.screen === 'info' && closed.menu.rows[closed.menu.selected] === 'Bat. Info', `${label} Circle returns to the selected Info entry`);
}

async function isolation(currentPage, demoPage) {
  for (const page of [currentPage, demoPage]) await press(page, 'reset-defaults');
  await currentPage.evaluate(() => localStorage.setItem('hds-pages-unrelated', 'keep'));
  const key = page => page.evaluate(async () => (await import('./src/storage.mjs')).SETTINGS_KEY);
  const currentKey = await key(currentPage);
  const demoKey = await key(demoPage);
  check(currentKey === 'hds-simulator.settings.v1:/hds-simulator/', 'Current settings key includes its project directory');
  check(demoKey === 'hds-simulator.settings.v1:/hds-simulator/demo/', 'Demo settings key includes its own directory');
  check(currentKey !== demoKey, 'Current and demo settings have separate storage namespaces');
  await menuSetting(currentPage, 1);
  check((await current(currentPage)).settings.screenFlipped, 'Current setting changes through the actual menu');
  await reload(demoPage);
  check(!(await current(demoPage)).settings.screenFlipped, 'Current settings do not leak into demo after reload');
  await menuSetting(demoPage, 3);
  await reload(currentPage);
  check((await current(currentPage)).settings.screenFlipped && !(await current(currentPage)).settings.appTextEnabled, 'Current reload preserves only its own settings');
  await reload(demoPage);
  check((await current(demoPage)).settings.appTextEnabled && !(await current(demoPage)).settings.screenFlipped, 'Demo reload preserves only its own settings');
  await press(currentPage, 'reset-defaults');
  await reload(demoPage);
  check((await current(demoPage)).settings.appTextEnabled, 'Current reset does not reset demo settings');
  await menuSetting(currentPage, 1);
  await press(demoPage, 'reset-defaults');
  await reload(currentPage);
  check((await current(currentPage)).settings.screenFlipped, 'Demo reset does not reset current settings');
  await reload(demoPage);
  check(!(await current(demoPage)).settings.appTextEnabled, 'Demo reset persists in its own namespace');
  check(await currentPage.evaluate(() => localStorage.getItem('hds-pages-unrelated')) === 'keep', 'Both resets preserve unrelated origin storage');
}

async function standalone(page, url, label, touch) {
  await page.goto(url + '?drs=scale');
  await ready(page);
  const hit = id => press(page,id,touch);
  check((await current(page)).buttonFeedback === 'firmware' && !await page.locator('iframe').count(),label+' standalone firmware strips');
  await hit('both');
  check((await current(page)).screen === 'weighing',label+' exit to scale');
  await hit('both');
  await hit('square');
  const idlePreview = await pixels(page);
  await page.locator('#circle').focus();
  await page.keyboard.down('c');
  const pressed = await pixels(page);
  check(pressed.every((value,i)=>value === (firmwareLeft(i) ? invert(idlePreview[i]) : idlePreview[i])),label+' full-height Circle XOR');
  await page.keyboard.down('s');
  const both = await pixels(page);
  check(both.every((value,i)=>value === (firmwareRight(i) ? invert(pressed[i]) : pressed[i])),label+' full-height Square XOR');
  await step(page,500);
  await page.keyboard.up('c');
  await page.keyboard.up('s');
  check((await current(page)).menu.panel === 'quick',label+' both go back one level');
  await hit('square');
  check(await page.locator('#both').innerText() === 'Back',label+' visible Back in recipes');
  const previews = new Set();
  for (let i=0; i<6; i++) {
    const state = await current(page);
    check(state.menu.index === i && state.menu.panel === 'recipes',label+' preview '+i);
    previews.add((await pixels(page)).join(''));
    if (i===0) await screenshot(page,label+'-standalone.png');
    await hit('circle');
  }
  check(previews.size === 6,label+' distinct OLED previews');
  await hit('action-square');
  await hit('square');
  await step(page,1000);
  check((await current(page)).drs.guide===9,label+' first water wait');
  await hit('follow-recipe');
  await step(page,5000);
  await hit('circle');
  check((await current(page)).weight===25,label+' no accidental tare');
  await hit('follow-recipe');
  check((await current(page)).drs.guide===5,label+' skip to wait');
  await hit('view-oled');
  await screenshot(page,label+'-standalone-wait.png');
  await step(page,110000);
  await hit('action-square');
  check((await current(page)).drs.result.weight_g===250,label+' guided result');
  await step(page,30000);
  check(await page.locator('#action-square').innerText()==='Next dose',label+' result waits for dismissal');
  await screenshot(page,label+'-standalone-complete.png');
  await hit('action-square');
  const repeat = await current(page);
  check(repeat.screen==='weighing' && repeat.drs.guide===1 && repeat.weight===250 &&
    !repeat.timerRunning && !repeat.timerMs && !repeat.tareUntil,label+' same dose without automatic tare');
  await reload(page);
  const restored = await current(page);
  check(restored.screen==='weighing' && restored.drs.name==='Hoffmann 1-Cup' && restored.drs.guide===1 &&
    restored.scale.phase==='idle',label+' restores completed recipe');
  await screenshot(page,label+'-standalone-dose.png');
  check(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),label+' scale fits');
  await standaloneExit(page,label,hit);
  await startupOptions(page,label,hit);
}

async function startupOptions(page,label,hit) {
  for (const [mode,option] of [['pour','Free pour'],['espresso','Espresso'],['menu','Quick menu'],['last','Last used']]) {
    if ((await current(page)).screen==='weighing') await hit('both');
    for (let i=0; i<3; i++) await hit('action-circle');
    await hit('action-square');
    await hit('action-circle');
    await hit('action-square');
    const { menu } = await current(page);
    check(menu.panel==='startup',label+' opens Startup');
    if (mode==='pour') await screenshot(page,label+'-standalone-startup.png');
    const target = menu.rows.findIndex(row => row.startsWith(option));
    check(target >= 0,label+' offers '+option);
    const steps = (target - menu.selected + menu.rows.length) % menu.rows.length;
    for (let i=0; i<steps; i++) await hit('action-circle');
    await hit('action-square');
    await reload(page);
    const s = await current(page);
    check(s.settings.startup===mode && !s.timerRunning && !s.tareUntil,label+' saved startup '+mode);
    check(mode==='menu' ? s.menu.panel==='quick' : s.screen==='weighing' &&
      s.drs.mode===Number(mode==='espresso') && s.drs.name===(mode==='last' ? 'Hoffmann 1-Cup' : undefined),
      label+' correct startup screen '+mode);
  }
}

async function standaloneExit(page,label,hit) {
  await hit('square');
  await step(page,600);
  const weight = page.locator('#weight');
  await weight.fill('80');
  await weight.blur();
  await step(page,3000);
  await weight.selectText();
  await weight.pressSequentially('150');
  await weight.blur();
  const pouring = await current(page);
  check(pouring.timerRunning && pouring.weight===150,label+' typing a new weight does not remove the dripper');
  check(await page.locator('#both').innerText() === 'Cancel',label+' visible Cancel during brewing');
  await hit('both');
  check((await current(page)).menu.panel==='abort',label+' Cancel asks before discarding');
  await hit('action-square');
  check((await current(page)).timerRunning,label+' Keep brewing preserves timer');
  await page.locator('#square').focus();
  await page.keyboard.down('s');
  await step(page,900);
  await page.keyboard.up('s');
  check((await current(page)).menu.panel==='abort',label+' hold Square also asks before discarding');
  await hit('action-circle');
  await screenshot(page,label+'-standalone-discard.png');
  await hit('action-square');
  const discarded = await current(page);
  check(discarded.menu.panel==='quick' && discarded.menu.rows[discarded.menu.selected]==='Recipes' &&
    !discarded.timerRunning && !discarded.drs.name && !discarded.timerMs,label+' discard returns to Recipes without reopening it');
  await screenshot(page,label+'-standalone-exit.png');
  await hit('action-circle');
  await hit('action-square');
  await hit('action-circle');
  await hit('action-square');
  await hit('action-square');
  await hit('both');
  check((await current(page)).menu.panel==='pour' && (await current(page)).settings.pourDose===160,label+' Back cancels draft');
  await hit('both');
  await hit('both');
  check((await current(page)).screen==='weighing' && !(await current(page)).drs.name,label+' exit to plain weighing');
}

async function menuBrew(page, url) {
  await page.goto(url);
  await ready(page);
  await press(page,'reset-defaults');
  await step(page,1000);
  await page.locator('#scene').selectOption('drs');
  async function choose(label) {
    const { rows, selected } = (await current(page)).menu;
    const target = rows.findIndex(row => row.startsWith(label));
    check(target >= 0,'DRS offers '+label);
    for (let i=0;i<(target-selected+rows.length)%rows.length;i++) await press(page,'circle');
    await press(page,'square');
  }
  await choose('Enable DRS');
  await choose('Settings');
  await choose('API');
  await choose('Back');
  await choose('Pour over');
  await choose('Dose');
  await choose('+');
  await choose('Save');
  await choose('Back');
  await choose('Recipes');
  for (let i=0;i<4;i++) await press(page,'circle');
  await press(page,'square');
  check((await current(page)).drs.name === 'Switch Hybrid','Menu chooses the fifth scale preset');
  await reload(page);
  const {settings} = await current(page);
  check(settings.integration === 'drs' && settings.drsBle && settings.recipe === 5 && settings.pourDose === 165,
    'DRS menu settings survive reload');
  await page.locator('.drs-links a[href="?drs=ble"]').click();
  const dashboard = page.frameLocator('iframe');
  await dashboard.locator('#picker').waitFor();
  await page.waitForFunction(()=>document.querySelector('output').value === 'Dose');
  await press(page,'square');
  await dashboard.locator('#stop').waitFor();
  check(await dashboard.locator('#runTitle').textContent() === 'Switch Hybrid','Square uses the saved OLED recipe');
  await press(page,'square');
  await dashboard.locator('#done').waitFor();
  await page.goto(url);
  await ready(page);
  await press(page,'reset-defaults');
}

async function dashboard(page, url, type, viewport) {
  const label = type+'-'+viewport;
  const wifi = type === 'wifi';
  const capture = name => page.screenshot({path:path.join(output,label+'-'+name+'.png')});
  page.setDefaultTimeout(6000);
  try {
    await page.goto(url);
    await page.locator('.drs-links a[href="?drs='+type+'"]').click();
    const app = page.frameLocator('iframe');
    const el = selector => app.locator(selector);
    await el('#connect.online').waitFor();
    await el('#picker').waitFor();
    check(await page.locator('.scale-photo').evaluate(image=>{
      const box = image.getBoundingClientRect();
      const oled = document.querySelector('#oled').getBoundingClientRect();
      return image.naturalWidth === 2362 && Math.abs(box.left + box.width*.45978 - oled.left)<1 &&
        Math.abs(box.top + box.height*.77502 - oled.top)<1;
    }),label+' OLED registered with scale photograph');
    check(await el('#picker option').count() === 57, label+' recipe count');
    if (wifi) check(await el('img').count() === 0, label+' photo-free');
    else await el('.recipe[aria-current=true] img').evaluate(image=>image.decode());
    await capture('shelf');
    check(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),label+' fits viewport');
    check(await el('body').evaluate(body=>body.scrollWidth <= body.clientWidth),label+' dashboard fits');
    await el('#picker').selectOption('9');
    await el('#prepare').click();
    await el('#send').click();
    await page.waitForFunction(()=>document.querySelector('output').value === 'Dose');
    const physical = id => press(page, id, viewport === 'mobile');
    await physical('circle');
    await el('#notice').filter({hasText:'Tared'}).waitFor();
    check(await page.locator('.scale-photo').isVisible(),label+' Circle tares without zoom');
    const setup = await pixels(page);
    check(setup.filter(p=>p===186).length>100,label+' setup OLED');
    await physical('square');
    await el('#stop').waitFor();
    check(await page.locator('.scale-photo').isVisible(),label+' Square starts without zoom');
    await page.waitForFunction(()=>document.querySelector('#oled').ariaLabel.startsWith('Brewing, ') &&
      !document.querySelector('#oled').ariaLabel.includes(' 0 s'));
    const brewing = await pixels(page);
    check(brewing.filter((p,i)=>p!==setup[i]).length>100,label+' pour OLED');
    await capture('live');
    await physical('square');
    await el('#done').waitFor();
    check(await page.locator('.scale-photo').isVisible(),label+' Square stops without zoom');
    await page.getByRole('button',{name:'Enlarge OLED'}).click();
    check(!await page.locator('.scale-photo').isVisible(),label+' only the display zooms');
    const result = await pixels(page);
    check(result.filter((p,i)=>p!==brewing[i]).length>100,label+' result OLED');
    await capture('result');
    await page.getByRole('button',{name:'Show scale'}).click();
    await physical('square');
    await el('#back').click();
    await el('#picker').selectOption({label:'Robot Classic'});
    await el('#prepare').click();
    check(await el('#goal').textContent() === '16 g coffee · 1:2 · 32 g target',label+' one-shot profile');
    await el('#start').click();
    await page.waitForFunction(()=>document.querySelector('#oled').ariaLabel.startsWith('First drop'));
    await page.waitForFunction(()=>document.querySelector('#oled').ariaLabel.startsWith('Brewing, '));
    await el('#detail').filter({hasText:/32.0 g/}).waitFor();
    await capture('espresso');
    await el('#stop').click();
    await el('#done').click();
    await el('#history').click();
    await el('.entry').nth(1).waitFor();
    check((await el('.entry').first().innerText()).includes('Sim'),label+' simulator history');
    check((await el('#modes button').allTextContents()).join(',') === 'Recipes,Espresso,Pour-over,History',label+' single navigation row');
    await el('#settings').click();
    check(!await el('#capture,#subtract,#mass').count(),label+' no container controls');
    check(await el('#espresso').inputValue() === '18',label+' manual dose unchanged after profile');
    check(await el('#pour').isEnabled() && await el('#targetForm').count() === Number(!wifi),label+' scale controls');
    check(await el('#cueSettings').textContent() === 'Sound & brew cues',label+' sound settings');
    check(await el('#smoothing').inputValue() === '400' && await el('#smoothing option').last().getAttribute('value') === '1600',
      label+' smoothing defaults to 0.4 seconds and reaches 1.6 seconds');
    await capture('settings');
    await el('#cueSettings').click();
    await el('#cue-pace').check();
    check(await el('#trySlow').isEnabled() && await el('#tryFast').isEnabled(),label+' pace cues');
    await el('#cue-pace').uncheck();
    await el('#closeAids').click();
    await el('#close').click();
    await app.getByRole('button',{name:'Pour-over',exact:true}).click();
    const picker = app.getByRole('combobox',{name:'Pour-over recipe'});
    check(await picker.inputValue() === '' && await picker.locator('option').count() === 52,label+' Manual and 51 pour-over recipes');
    await picker.selectOption({label:'Flash Brew'});
    await el('#sizeRecipe').click();
    await el('#sizes button').first().click();
    await el('#applySize').click();
    check((await el('.ice').textContent()).includes('132 g ice before tare · 268 g hot water'),label+' scaled iced recipe');
    await el('#sizeRecipe').click();
    await el('#originalSize').click();
    await el('#applySize').click();
    await picker.selectOption({label:'Hoffmann 1-Cup'});
    await el('#practice').click();
    check(await picker.isDisabled() && await el('#goalValue').isVisible(),label+' practice instead of recipe');
    await el('#goalValue').fill('10');
    await el('#start').click();
    await el('#livePace').waitFor();
    check(await el('#reference').textContent() === 'Ideal' && await el('#paceGoal').textContent() === 'Target 10.0 g/s',
      label+' practice shows ideal and pace');
    await el('#stop').click();
    await el('#done').click();
    await el('#practice').click();
    check(await el('.preparation li').count() === 9,label+' quick recipe preview');
    check(await el('body').evaluate(body=>body.scrollWidth <= body.clientWidth),label+' quick recipe fits');
    await capture('pour-picker');
    await el('#start').click();
    await el('#stop').waitFor();
    check(await el('#runTitle').textContent() === 'Hoffmann 1-Cup' && await el('#sequence li').count() === 9,label+' quick recipe guidance');
    await el('#stop').click();
    await el('#done').click();
    await picker.selectOption('');
    check(await el('#targets').isVisible() && !await el('#send').count(),label+' return to manual pour');
  } catch (error) {
    console.error(label,errors);
    await capture('failed');
    throw error;
  }
}

async function ghostGraph(page, type, el) {
  const key = await el('#done').evaluate(async (_,type) => {
    const source = recorder.visible();
    const recipe = current.recipe;
    const samples = source.samples.filter(p => p.timer_elapsed_ms <= 70000 ||
      p.timer_elapsed_ms >= 80000 && p.timer_elapsed_ms <= 112000 || p.timer_elapsed_ms >= 124000)
      .map(p => ({...p,segment:Number(p.timer_elapsed_ms>=80000)+Number(p.timer_elapsed_ms>=124000)}));
    const old = {...source,recipe,samples,partial:true};
    const entry = await historyDb.save(old,'old-sim-'+type,'Sim · '+recipe.name);
    return entry.key;
  },type);
  await el('#done').click();
  await el('#history').click();
  await el('#ghost'+key).click();
  check(!await el('#oled,#send').count(),type+' incomplete Ghost cannot be sent to OLED');
  await el('#start').click();
  await el('#stop').waitFor();
  await page.clock.fastForward(9500);
  await page.clock.runFor(250);
  await el('#graph').screenshot({path:path.join(output,type+'-ghost-graph.png')});
  const replay = await el('#graph').evaluate(async (canvas,key) => {
    const raw = await historyDb.read(key);
    const points = current.reference.shot.samples;
    const expected = [75000,115000].map(t=>drsReferenceWeight(points,t));
    const context = canvas.getContext('2d');
    const ink = [75,115].map(t=>{
      const x = Math.round(35+(canvas.width-65)*t/(points.at(-1).timer_elapsed_ms/1000));
      const y = Math.round(14+(canvas.height-38)*(1-(t===75?125:225)/260));
      return context.getImageData(x-8,y-6,16,12).data.some((v,i,p)=>i%4===1 && v>p[i-1]+60 && p[i+2]>100);
    });
    const changed = {...raw,samples:raw.samples.map((p,i)=>i===1?{...p,weight_g:p.weight_g+0.1}:p)};
    const rejected = simulatorReplay({reference:{...reference,shot:changed}},100) === null;
    return {expected,ink,rejected,partial:raw.partial,missing:drsReferenceWeight(raw.samples,75000)};
  },key);
  check(replay.partial && replay.missing === null && replay.rejected,type+' original gaps retained, modified trace not inferred');
  check(replay.expected[0]===125 && replay.expected[1]===225 && replay.ink.every(Boolean),type+' both dashed Ghost pours restored');
  await page.clock.fastForward(65000);
  check(await el('#graph').evaluate(()=>frame.flow === 5 && frame.weight>120 && frame.weight<130),
    type+' simulated brew follows Ghost during recovered pour');
  await page.clock.fastForward(10000);
  check(await el('#graph').evaluate(()=>frame.flow===0 && frame.weight===150),type+' simulated Ghost pauses between pours');
  await el('#stop').click();
  await el('#done').waitFor();
}

async function delayedGraph(page, url) {
  await page.clock.install();
  for (const type of ['wifi','ble']) {
    await page.goto(url+'?drs='+type);
    const app = page.frameLocator('iframe');
    const el = selector => app.locator(selector);
    await el('#connect.online').waitFor();
    await el('#picker').selectOption('0');
    await el('#prepare').click();
    await el('#start').click();
    await el('#stop').waitFor();
    for (const ms of [69900,3600,1100,1100,1200,3500,20200]) await page.clock.fastForward(ms);
    await page.clock.runFor(250);
    const section = await el('#graph').evaluate(canvas => {
      const { samples, partial } = recorder.visible();
      const points = samples.filter(s => s.timer_elapsed_ms >= 70000 && s.timer_elapsed_ms <= 80000);
      const width = canvas.width-65;
      const data = canvas.getContext('2d').getImageData(Math.ceil(35+width*70/120),
        Math.floor(canvas.height*.67),Math.floor(width*10/120),1).data;
      return {partial, count:points.length, lastSegment:samples.at(-1).segment,
        holes:data.some((value,i)=>i%4 === 3 && !value)};
    });
    await el('#graph').screenshot({path:path.join(output,type+'-delayed-graph.png')});
    check(!section.partial && !section.lastSegment,type+' delayed simulation has no false disconnects');
    check(section.count===101 && !section.holes,type+' continuous 1:10 to 1:20 graph fill');
    await page.clock.fastForward(26000);
    await el('#done').waitFor();
    await ghostGraph(page,type,el);
  }
}

try {
  await promisify(execFile)(process.execPath, [path.join(currentCheckout, 'tools/build-pages.mjs'), '--current', currentCheckout, '--demo', root, '--output', site], { timeout: 30000, windowsHide: true });
  const files = await inventory(site);
  check(files.every(file => !/(^|\/)(server|api|node_modules|packaging|tests|runtime|\.git|\.codegraph|\.pio[^/]*)(\/|$)/i.test(file) && !/(^|\/)(server\.mjs|connection\.json|package(?:-lock)?\.json)$/.test(file)), 'Pages artifact excludes servers, dependencies, tests and private/build files');
  for (const variant of ['', 'demo/']) {
    for (const file of ['index.html', 'styles.css', 'src/app.mjs', 'dist/renderer.mjs', 'dist/renderer.wasm', 'assets/hds-scale.png', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
      check(files.includes(`${variant}${file}`), `Pages includes ${variant}${file}`);
    }
  }
  await fs.mkdir(output, { recursive: true });
  server = http.createServer((request, response) => { serve(request, response).catch(() => response.writeHead(500).end()); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}) });
  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 960 }, false],
    ['mobile', { width: 390, height: 844 }, true],
  ]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch, reducedMotion:'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    context.on('request', request => { requests = [...requests, request.url()]; });
    context.on('page', page => {
      page.on('pageerror', error => { errors = [...errors, error.message]; });
      page.on('console', message => { if (message.type() === 'error') errors = [...errors, message.text()]; });
      page.on('websocket', socket => { sockets = [...sockets, socket.url()]; });
    });
    const pages = await Promise.all(['', 'demo/'].map(async directory => {
      const page = await context.newPage();
      const url = `${origin}${prefix}${directory}`;
      await page.goto(url);
      await ready(page);
      return { page, url, variant: directory ? 'demo' : 'current' };
    }));
    for (const { page, url, variant } of pages) {
      const label = `${variant}-${name}`;
      await navigation(page, url, variant);
      await screens(page, variant, name, touch);
      await stockButtonFeedback(page, label, touch);
      if (variant === 'demo') await buttonFeedback(page, label, touch);
      else if (currentCheckout !== root) {
        check(await page.locator('#button-feedback').count() === 0, `${label} has no demo feedback selector`);
      }
      await batteryInfo(page, variant, label, touch);
    }
    if (!touch) await isolation(pages[0].page, pages[1].page);
    for (const type of ['wifi','ble']) await dashboard(pages[1].page,pages[1].url,type,name);
    if (!touch) await delayedGraph(pages[1].page,pages[1].url);
    if (!touch) await menuBrew(pages[1].page,pages[1].url);
    await standalone(pages[1].page,pages[1].url,name,touch);
    await context.close();
  }
  check(requests.every(request => new URL(request).origin === origin), 'All static browser requests stay on the test origin');
  check(!requests.some(request => new URL(request).pathname.includes('/api/')) && sockets.length === 0, 'Static Pages makes no API configuration requests or WebSocket attempts');
  check(errors.length === 0, `Pages browser errors: ${errors.join('; ')}`);
  console.log(`HDS static Pages checks passed: ${checks}; screenshots: ${output}`);
} finally {
  if (browser) await browser.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  assert.equal(path.dirname(temporary), path.resolve(os.tmpdir()));
  assert(path.basename(temporary).startsWith('hds-simulator-pages-'));
  await fs.rm(temporary, { recursive: true, force: true });
}
