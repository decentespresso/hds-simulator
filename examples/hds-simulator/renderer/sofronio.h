#pragma once

#include "drs_types.inc"

constexpr int BATTERY_CHARGING = 4;
constexpr int drsGuideGhostChoice = 1;
constexpr int i_decimal_precision = 1;
DrsGuideSnapshot guide{};
DrsGuideRecipe selectedRecipe{};
DrsControls drsUi{};
bool drsMenuDirectEntry, drsApiBle, drsEspressoTargetEnabled;
float drsPourDose, drsEspressoDose;
int drsEspressoTargetRatio;
DrsBrewResult drsBrewResult{};
DrsShotTiming drsShotTiming{};
DrsGuideGhost drsGuideGhost{};
DrsBrewStartPhase startPhase;
bool drsBrewMode, b_extraction;
unsigned long t_extraction_first_drop;
constexpr unsigned long drsEspressoCupTaredAt = 0;
float drsExtractionWeight, f_flow_rate, f_weight_dose;
int drsGuideBrewChoice;
struct { bool hasDrink; float targetWeight; } drsBrewCapture;

DrsGuideSnapshot hdsDrsGuideStatus(unsigned long) { return guide; }
const DrsGuideRecipe *hdsDrsSelectedRecipe() {
  return guide.phase == DrsGuideDisplayPhase::None ? nullptr : &selectedRecipe;
}
bool drsStoppedEarly() { return input["drs"]["result"]["stoppedEarly"] | false; }
bool hdsDrsIsActive() { return readText(input["settings"]["integration"]) == "drs"; }
constexpr uint8_t drsPreviewCount() { return sizeof(drsGuidePresets) / sizeof(drsGuidePresets[0]); }
uint8_t drsPreviewChoice() { return drsUi.preview; }
const DrsGuideRecipe *hdsDrsGuideRecipeForChoice(uint8_t choice) {
  return choice < drsPreviewCount() ? &drsGuidePresets[choice] : nullptr;
}
DrsBrewStartPhase hdsDrsBrewStartStatus() { return startPhase; }
float hdsDrsDefaultDose() { return f_weight_dose; }

#include "drs_oled.inc"
#include "drs_menu.inc"

template<size_t N>
uint8_t optionIndex(JsonVariantConst value, const char *const (&options)[N]) {
  const auto text = readText(value);
  for (size_t i = 0; i < N; ++i) if (text == options[i]) return i;
  return 0;
}

void drawSofronioMenu() {
  constexpr const char *panels[] = {"quick", "recipes", "pour", "espresso", "settings", "profiles", "startup", "adjust"};
  constexpr const char *fields[] = {"pourDose", "espressoDose", "pourRatio", "ratio"};
  constexpr const char *startups[] = {"last", "pour", "espresso", "menu"};
  const JsonVariantConst menu = input["menu"];
  const JsonVariantConst settings = input["settings"];
  drsUi = {};
  drsUi.panel = static_cast<DrsPanel>(optionIndex(menu["panel"], panels));
  drsUi.field = static_cast<DrsField>(optionIndex(menu["field"], fields));
  drsUi.startup = optionIndex(settings["startup"], startups);
  drsUi.preview = std::clamp(menu["index"] | 0, 0, drsPreviewCount() - 1);
  drsUi.row = currentIndex;
  drsUi.draft = std::clamp(menu["draft"] | 0, 0, 1000);
  drsUi.largeStep = (menu["multiplier"] | 1) == 10;
  drsUi.confirming = readText(menu["panel"]) == "abort";
  drsUi.discard = currentIndex == 1;
  drsUi.pourRatio = settings["pourRatio"] | 160;
  drsMenuDirectEntry = menu["parent"].isNull();
  drsApiBle = settings["drsBle"] | false;
  drsPourDose = (settings["pourDose"] | 160) / 10.0f;
  drsEspressoDose = (settings["espressoDose"] | 180) / 10.0f;
  drsEspressoTargetRatio = settings["ratio"] | 20;
  drsEspressoTargetEnabled = settings["targetEnabled"] | false;
  drsExtractionWeight = std::clamp(f_displayedValue, -10000.0f, 10000.0f);
  u8g2.setFont(FONT_S);
  const int width = u8g2.getStrWidth(">");
  u8g2.firstPage();
  do {
    if (drsUi.confirming) drsDrawConfirmation();
    else drsDrawMenu();
    drawSelectedMenuButtonIndicators(width);
  } while (u8g2.nextPage());
}

void drawSofronio() {
  const JsonVariantConst data = input["drs"];
  const auto result = data["result"];
  drsUi.localPour = data["localPour"] | false;
  drsUi.pourRatio = input["settings"]["pourRatio"] | 160;
  drsBrewMode = (data["mode"] | 0) == 1;
  b_extraction = data["extraction"] | false;
  startPhase = static_cast<DrsBrewStartPhase>(std::clamp(data["start"] | 0, 0, 4));
  drsExtractionWeight = f_displayedValue;
  f_flow_rate = data["flow"] | 0.0f;
  f_weight_dose = data["dose"] | 0.0f;
  t_extraction_first_drop = readMillis(data["first_drop_ms"]);
  drsBrewCapture = {!data["first_drop_ms"].isNull(), data["target"] | 0.0f};
  drsBrewResult = {result["weight_g"] | 0.0f, result["ratio"] | 0.0f,
                   result["average_flow_g_s"] | 0.0f, result["peak_flow_g_s"] | 0.0f,
                   simTimerSeconds, !result.isNull()};
  drsShotTiming.originMs = readMillis(data["origin_ms"]);
  drsShotTiming.timerStartMs = readMillis(data["timer_start_ms"]);
  drsShotTiming.sampleMs = readMillis(data["sample_ms"]);
  drsShotTiming.sampleValid = !data["sample_ms"].isNull();
  const auto ghost = data["ghost"];
  drsGuideGhost.count = 0;
  drsGuideBrewChoice = ghost.isNull() ? 0 : drsGuideGhostChoice;
  if (drsGuideBrewChoice) {
    std::snprintf(drsGuideGhost.name, sizeof(drsGuideGhost.name), "%s", readText(ghost["name"]).c_str());
    drsGuideGhost.startSeconds = ghost["start_s"] | 0;
    for (auto value : ghost["weights_dg"].as<JsonArrayConst>()) {
      if (drsGuideGhost.count >= drsGuideMaxGhostPoints) break;
      drsGuideGhost.weightsDg[drsGuideGhost.count++] = value | 0;
    }
  }

  guide = {};
  std::snprintf(guide.name, sizeof(guide.name), "%s", readText(data["name"]).c_str());
  guide.phase = static_cast<DrsGuideDisplayPhase>(std::clamp(data["guide"] | 0, 0, 9));
  guide.count = std::clamp(data["count"] | 0, 0, int(drsGuideMaxSteps));
  guide.step = std::clamp(data["step"] | 0, 0, int(guide.count));
  selectedRecipe.count = guide.count;
  if (guide.step < guide.count) {
    const auto next = data["nextStep"];
    auto &step = selectedRecipe.steps[guide.step];
    step.targetDg = next["target_dg"] | 0;
    step.seconds = next["seconds"] | 0;
    std::snprintf(step.cue, sizeof(step.cue), "%s", readText(next["cue"]).c_str());
  }
  guide.doseDg = data["doseDg"] | 0;
  guide.targetDg = data["targetDg"] | 0;
  guide.previousTargetDg = std::clamp(data["previousTargetDg"] | 0, 0, int(guide.targetDg));
  guide.remainingMs = readMillis(data["remaining"]);
  guide.reached = data["reached"] | false;
  const float pace = data["pace"] | -1.0f;
  if (pace >= 0) {
    const auto difference = lroundf(f_displayedValue * 10) - lroundf(pace * 10);
    guide.paceState = difference < -20 ? DrsGuidePaceState::Below :
                      difference > 20 ? DrsGuidePaceState::Above : DrsGuidePaceState::InRange;
  }
  const auto cue = readText(data["cue"]);
  const auto recipe = makeDrsRecipeOledFrame(simNow, cue.empty() ? nullptr : cue.c_str());
  const AppPromptScrollState scroll = {true, guide.step, readMillis(data["cueAt"])};
  u8g2.setFont(u8g2_font_6x10_tr);
  const int x = appPromptTextX(scroll, u8g2.getStrWidth(recipe.cue), drsRecipeCueViewport(), simNow);
  u8g2.setFont(FONT_S);
  const int width = u8g2.getStrWidth(">");
  u8g2.firstPage();
  do {
    drawDrsOledPage(simNow, recipe, x);
    drawSelectedMenuButtonIndicators(width);
  } while (u8g2.nextPage());
}
