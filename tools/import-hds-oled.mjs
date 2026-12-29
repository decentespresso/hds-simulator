import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw Error('Pass the OpenScale v3.2.0 checkout');
const files = ['hds_drs_guide.h', 'hds_drs_guide_transfer.h', 'hds_drs_controls.h', 'hds_drs_standalone.h',
  'hds_drs_menu_oled.h', 'parameter.h', 'hds_drs.h', 'hds_drs_recipe_oled.h', 'weighing_frame.h', 'menu.h'];
const paths = [...files.map(file => join('include',file)), 'src/hds.ino'];
const code = (await Promise.all(paths.map(file => readFile(join(root,file),'utf8')))).join('\n').replaceAll('\r\n','\n');

function extract(from, to, endMarker = '') {
  const start = code.indexOf('\n'+from);
  const end = code.indexOf('\n'+to, start+1);
  if (start < 0 || end < 0) throw Error('Missing OLED source: '+from);
  const last = endMarker ? code.indexOf('\n'+endMarker,end+1) : end;
  if (last < 0) throw Error('Missing OLED end: '+endMarker);
  return code.slice(start+1,last+(endMarker || to).length+1);
}

function declaration(prefix) {
  const matches = code.split('\n').filter(line => line.startsWith(prefix));
  if (matches.length !== 1) throw Error('Missing or ambiguous DRS source: '+prefix);
  return matches[0];
}

async function emit(file, parts) {
  await writeFile(new URL('../examples/hds-simulator/renderer/'+file,import.meta.url),parts.join('\n\n')+'\n');
}

await emit('stock_oled.inc',[
  extract('struct WeighingFrame {', 'inline void drawTime(const WeighingFrame &frame) {', '}'),
  extract('void drawBatteryIcon(unsigned long now) {', 'void drawBattery(unsigned long now) {', '}'),
  extract('void chargingOLED(int perc, float voltage) {', '}'),
  extract('void grinderDrawPlugList(uint8_t selected) {', '}'),
  extract('static inline void grinderDrawNumberEditor(', '}')
]);

await emit('drs_types.inc',[
  extract('constexpr uint8_t drsGuideNameSize','struct DrsGuideGhost {','};'),
  extract('inline bool drsGuideGhostRangeValid','}'),
  extract('inline bool drsGuideGhostWeight','}'),
  extract('inline uint16_t drsGuidePreviousTargetDg','}'),
  extract('enum class DrsPanel','struct DrsControls {','};'),
  extract('constexpr DrsGuideRecipe drsGuidePresets','};').replace('[drsGuidePresetCount]', '[]'),
  declaration('constexpr unsigned long HDS_DRS_FLOW_GAP_MS'),
  declaration('constexpr float HDS_DRS_TARGET_WARNING_G'),
  declaration('enum class DrsTargetState '),
  extract('enum class DrsBrewStartPhase','};'),
  extract('struct DrsBrewResult {','};'),
  extract('struct DrsShotTiming {','};')
]);

await emit('drs_menu.inc',[
  extract('inline uint8_t drsRows()', '}'),
  extract('inline void drsRow(', 'inline void drsDrawMenu()', '}')
]);

await emit('drs_oled.inc',[
  extract('inline float hdsDrsBrewRatio','}'),
  extract('inline DrsTargetState hdsDrsTargetState','}'),
  extract('struct DrsRecipeOledFrame {','static inline void drawDrsRecipeOled(','}'),
  extract('static bool formatDrsGuideLines','}'),
  extract('static bool drsOledShowsBrewResult','}'),
  extract('void drawDrsTimerText(char *text, size_t size) {','static void drawDrsOledPage(','}')
]);
