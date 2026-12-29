import assert from 'node:assert/strict';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [plugin, stagedData] = process.argv.slice(2);
if (!plugin || !stagedData) throw Error('Pass plugins/hds-drs and the staged stock filesystem directory');
const external = join(plugin, 'external');
const wifi = join(stagedData, 'apps/hds-drs');
const src = new URL('../examples/hds-simulator/src/', import.meta.url);

async function read(dir, name, encoding = 'utf8') {
  assert(/^[a-z0-9.-]+$/i.test(name));
  const file = join(dir, name);
  assert((await lstat(file)).isFile());
  const contents = await readFile(file, encoding);
  return encoding === 'utf8' ? contents.replaceAll('\r\n','\n') : contents;
}

function emit(name, contents) {
  return writeFile(new URL('drs-'+name+'.mjs', src), contents.replaceAll('icons.svg#','#drs-icon-'));
}

function section(source, first, last) {
  const start = source.indexOf(first);
  const end = last ? source.indexOf(last, start) : source.length;
  assert(start >= 0 && end > start, 'Missing dashboard marker: '+first);
  return source.slice(start, end);
}

const shared = ['recording','history','trace-file','recipes','ghost','drs-targets','flow-practice'];
const common = ['profiles','motion','library','scaling','discovery','espresso','instrument','brew'];
const storageKeys = {
  recording: ['openscale.drs-practice-intent/v2', 'openscale.drs-practice-runs/v1'],
  history: ['openscale-drs-history'],
  recipes: ['openscale.drs-recipe-library/v1', 'openscale-drs-recipes'],
  'drs-targets': ['openscale.drs-targets/v1'],
  library: ['sofronio-photos', 'sofronio.recipe-draft/v1'],
  scaling: ['sofronio.size/v1:'],
  discovery: ['sofronio.discovery/v1'],
  instrument: ['sofronio.flow-smoothing-ms', 'sofronio.brew-cues/v1'],
  brew: ['drs-dark'],
};

function scopeStorage(name, script) {
  if (name === 'recording') {
    script = "const drsStoragePrefix = 'hds-simulator:' + new URL('.', document.baseURI).pathname + ':';\n" + script;
  }
  for (const key of storageKeys[name] ?? []) {
    const literal = `'${key}'`;
    assert(script.includes(literal), 'Missing storage key: ' + key);
    script = script.replaceAll(literal, 'drsStoragePrefix + ' + literal);
  }
  return script;
}

const bundle = (await read(wifi,'index.html')).includes('./dashboard.js');
const wifiScripts = bundle ? join(plugin,'assets','wifi') : wifi;
const wifiScript = name => read(bundle && shared.includes(name) && name !== 'drs-targets'
  ? join(plugin,'assets') : wifiScripts, name+'.js');
if (bundle) {
  const order = [...shared,'device-transfer','wifi','controls','profiles','motion','collection','library','scaling','discovery','espresso','instrument','brew'];
  const sources = await Promise.all(order.map(wifiScript));
  function compact(script) {
    let template = false;
    return script.split('\n').map((line,i,lines) => {
      const keep = template || i && lines[i-1].trimEnd().endsWith('\\');
      if (line.split('`').length % 2 === 0) template = !template;
      return keep ? line : line.replace(/^ +/,'');
    }).join('\n');
  }
  assert.equal(await read(wifi,'dashboard.js'),sources.map(compact).join('\n;\n'),'Stale WiFi dashboard bundle');
}
for (const name of [...shared, ...common]) {
  const source = await read(shared.includes(name) ? join(plugin,'assets') : external, name+'.js');
  const script = name === 'drs-targets' ? section(source,'const drsTargetsKey','function makeDrsDoseControl(').trimEnd()+'\n' : source;
  const expected = name === 'library' ? script.replace(section(script,'async function photo(','function download('),'') : script;
  assert.equal(await wifiScript(name),expected);
  const code = scopeStorage(name, name === 'brew' ? section(script,'const onScale', 'if (onScale) {\n  transport = wifiTransport') : script);
  await emit(name, name === 'library' ? code.replace("['hoffmann.webp', 'kasuya.webp', 'howell.webp'];",
    "['hoffmann.webp', 'kasuya.webp', 'howell.webp'].map(file => typeof demoPhotos === 'undefined' ? null : demoPhotos[file]);") : code);
}
const simulator = await read(external,'simulator.js');
await emit('simulator',simulator);
const recipes = await read(join(plugin,'assets'),'recipes.js');
const presets = section(recipes, 'const drsRecipePresets', 'function drsRecipeNotes');
const readJson = async (file, prefix) => {
  const source = (await read(external,file)).trim();
  assert(source.startsWith(prefix) && source.endsWith(';'));
  return JSON.parse(source.slice(prefix.length,-1));
};
const collection = await readJson('collection.js','const brewCollection = ');
const guides = await readJson('pour-overs.js','const brewerGuides = ');
const additions = ['Kurasu Wave','Switch Hybrid','Chemex 3-Cup'].map(name => {
  const {dose_dg,steps} = [...collection.pour_over,...guides].find(e => e.document.recipe.name === name).document.recipe;
  return JSON.stringify({name,dose_dg,steps});
});
const pace = section(recipes,'function drsRecipeStepPace','const drsCoverIcons');
const valve = section(await read(external,'motion.js'),'function valveTime','function stepPreview');
const pour = section(simulator,'function simulatedPour','function simulatorReplay');
await emit('scale-recipes',presets + 'export const scaleRecipes = [...drsRecipePresets,\n  ' + additions.join(',\n  ') +
  '\n];\n\n' + pace + valve + 'export ' + pour.trimEnd() + '\n');
await emit('wifi-settings',section(await read(wifiScripts,'controls.js'),'function saveScaleSetting(')
  .replaceAll('on the scale','in the simulator').replaceAll('on scale.','in simulator.'));
await emit('ble-settings',section(await read(external,'bluetooth.js'),'function saveScaleSetting('));

const icons = (await read(external,'icons.svg')).replace('<svg ', '<svg width="0" height="0" aria-hidden="true" ')
  .replaceAll('symbol id="','symbol id="drs-icon-');
for (const [type,root] of [['wifi',wifi], ['ble',external]]) {
  const radio = type === 'ble';
  let collection = await read(radio ? root : wifiScripts,'collection.js');
  let css = (await read(root,'brew.css')) + (await read(root,'motion.css'));
  if (radio) {
    const prefix = 'const brewerGuides = ';
    collection += '\n' + prefix + '[\n' + guides.map(entry => JSON.stringify(entry)).join(',\n') + '\n];\n';
    const images = ['hoffmann.webp','kasuya.webp','howell.webp',
      ...Array.from(collection.matchAll(/"file":\s*"([a-z0-9-]+\.webp)"/g), match => match[1])];
    assert.equal(new Set(images).size,57);
    const media = {};
    for (const image of images) media[image] = 'data:image/webp;base64,' + await read(root,image,'base64');
    for (const family of ['archivo','manrope']) {
      const file = family + '-latin-wght-normal.woff2';
      css = css.replace(file,'data:font/woff2;base64,' + await read(root,file,'base64'));
    }
    await emit('media','const demoPhotos = '+JSON.stringify(media,null,1)+';\n');
    collection += '\nfor (const entry of [...brewCollection.pour_over,...brewerGuides,...brewCollection.espresso]) entry.photo.file = demoPhotos[entry.photo.file];\n';
  } else {
    assert(!collection.includes('.webp'));
    css += await read(root,'wifi.css');
  }
  await emit(type+'-collection',collection);
  const files = [type+'-styles', ...shared, 'simulator', type+'-settings',
    ...(radio ? ['media'] : []), type+'-collection', 'bridge', ...common];
  const header = (await read(root,'index.html')).split('<script')[0].replace(/<link rel="(?:stylesheet|icon)".*?>/g,'');
  const html = header + icons + files.map(file => `<script src="src/drs-${file}.mjs"></script>`).join('\n') + '</body></html>';
  await emit(type+'-styles',`const sheet = new CSSStyleSheet();\nsheet.replaceSync(${JSON.stringify(css)});\ndocument.adoptedStyleSheets = [sheet];\n`);
  await emit(type, 'export default '+JSON.stringify(html)+';\n');
}
for (const name of ['LICENSE-archivo','LICENSE-manrope','LICENSE-lucide-static']) {
  await writeFile(new URL('../licenses/DRS-'+name,import.meta.url),await read(external,name));
}
