constexpr uint8_t drsGuideNameSize = 17;
constexpr uint8_t drsGuideCueSize = 49;
constexpr uint8_t drsGuideMaxSteps = 16;
constexpr uint16_t drsGuideMaxSeconds = 600;
constexpr uint16_t drsGuideMaxGhostPoints = drsGuideMaxSeconds + 1;
constexpr uint16_t drsGuideMaxDoseDg = 3000;
constexpr int16_t drsGuideMaxTargetDg = 15000;
constexpr int16_t drsGuideMinGhostWeightDg = -50;
constexpr int16_t drsGuideMaxGhostWeightDg = 30000;

struct DrsGuideStep {
  uint16_t targetDg;
  uint16_t seconds;
  uint16_t paceSeconds;
  char cue[drsGuideCueSize];
};

enum class DrsGuideTiming : uint8_t { Weight, Time, Mixed };

struct DrsGuideRecipe {
  char name[drsGuideNameSize];
  uint16_t doseDg;
  uint8_t count;
  DrsGuideTiming timing;
  DrsGuideStep steps[drsGuideMaxSteps];
};

struct DrsGuideGhost {
  char name[drsGuideNameSize];
  uint16_t startSeconds;
  uint16_t count;
  int16_t weightsDg[drsGuideMaxGhostPoints];
};

inline bool drsGuideGhostRangeValid(const DrsGuideGhost &ghost) {
  return ghost.count >= 2 && ghost.count <= drsGuideMaxGhostPoints &&
         ghost.startSeconds + ghost.count - 1 <= drsGuideMaxSeconds;
}

inline bool drsGuideGhostWeight(const DrsGuideGhost &ghost, uint32_t elapsedMs, int32_t &weightDg) {
  if (!drsGuideGhostRangeValid(ghost)) return false;
  const uint32_t startMs = 1000UL * ghost.startSeconds;
  const uint32_t endMs = startMs + 1000UL * (ghost.count - 1);
  if (elapsedMs < startMs || elapsedMs > endMs) return false;
  const uint32_t offset = elapsedMs - startMs;
  const uint16_t index = offset / 1000;
  const int32_t fraction = offset % 1000;
  if (!fraction) {
    weightDg = ghost.weightsDg[index];
    return true;
  }
  const int32_t weighted = ghost.weightsDg[index] * (1000 - fraction) + ghost.weightsDg[index + 1] * fraction;
  weightDg = (weighted + (weighted < 0 ? -500 : 500)) / 1000;
  return true;
}

inline uint16_t drsGuidePreviousTargetDg(const DrsGuideRecipe &recipe, uint8_t step) {
  for (uint8_t i = step; i > 0; --i) {
    if (const auto target = recipe.steps[i - 1].targetDg) return target;
  }
  return 0;
}

enum class DrsPanel : uint8_t { Quick, Recipes, Pour, Espresso, Settings, Profiles, Startup, Edit };
enum class DrsField : uint8_t { PourDose, EspressoDose, PourRatio, EspressoRatio };

struct DrsControls {
  DrsPanel panel = DrsPanel::Quick;
  DrsField field = DrsField::PourDose;
  uint8_t row = 0;
  uint8_t preview = 0;
  uint8_t remembered = 0;
  uint8_t startup = 0;
  uint8_t pourRatio = 160;
  uint64_t completed = 0;
  uint32_t previousShot = 0;
  int draft = 0;
  bool largeStep = false;
  bool shortcut = false;
  bool confirming = false;
  bool discard = false;
  bool bootMenu = false;
  bool untouched = false;
  bool localPour = false;

  void open(DrsPanel next, uint8_t selected = 0) {
    panel = next;
    row = selected;
    shortcut = false;
    untouched = false;
  }

  void edit(DrsField key, int value) {
    open(DrsPanel::Edit, 1);
    field = key;
    draft = value;
    largeStep = false;
  }

  int step() const {
    return (field == DrsField::EspressoRatio ? 1 : 5) * (largeStep ? 10 : 1);
  }

  bool dose() const {
    return field == DrsField::PourDose || field == DrsField::EspressoDose;
  }

  void adjust() {
    if (row == 3) {
      largeStep = !largeStep;
      return;
    }
    const int lower = field == DrsField::PourRatio ? 100 : 10;
    const int upper = dose() ? 1000 : field == DrsField::PourRatio ? 250 : 40;
    const int next = draft + (row == 1 ? step() : -step());
    draft = next < lower ? lower : next > upper ? upper : next;
  }
};

constexpr DrsGuideRecipe drsGuidePresets[] = {
  {"Hoffmann 1-Cup", 150, 9, DrsGuideTiming::Time,
   {{500, 10, 10, "Bloom"}, {0, 35, 0, "Swirl gently"}, {1000, 15, 15, ""}, {0, 10, 0, ""}, {1500, 10, 10, ""},
    {0, 10, 0, ""}, {2000, 10, 10, ""}, {0, 10, 0, ""}, {2500, 10, 10, ""}}},
  {"Kasuya 4:6", 200, 5, DrsGuideTiming::Time,
   {{500, 45, 0, ""}, {1200, 45, 0, ""}, {1800, 40, 0, ""}, {2400, 30, 0, ""}, {3000, 50, 0, ""}}},
  {"Howell V60", 260, 11, DrsGuideTiming::Time,
   {{650, 15, 15, "Pour in circles"}, {0, 15, 0, ""}, {1300, 15, 15, ""}, {0, 15, 0, ""}, {1950, 15, 15, ""},
    {0, 15, 0, ""}, {2600, 15, 15, ""}, {0, 15, 0, ""}, {3250, 15, 15, ""}, {0, 15, 0, ""}, {3900, 15, 15, ""}}},
  {"Kurasu Wave", 150, 5, DrsGuideTiming::Time,
   {{300, 10, 10, "Wet evenly"}, {0, 25, 0, "Let bloom"}, {1500, 30, 30, "Slow circles"},
    {0, 40, 0, "Let bed fall"}, {2500, 20, 20, "Final 100 g"}}},
  {"Switch Hybrid", 200, 5, DrsGuideTiming::Time,
   {{1600, 25, 25, "Open: pour half"}, {0, 20, 0, "Leave open"}, {3200, 25, 25, "Close, then pour"},
    {0, 50, 0, "Steep closed"}, {0, 5, 0, "Open valve now"}}},
  {"Chemex 3-Cup", 260, 7, DrsGuideTiming::Time,
   {{1000, 15, 15, "Wet the whole bed"}, {0, 45, 0, ""}, {2000, 15, 15, "Circle out"}, {0, 45, 0, ""},
    {3000, 15, 15, "Circle out"}, {0, 45, 0, ""}, {3900, 15, 15, "Finish at 390 g"}}},
};

constexpr unsigned long HDS_DRS_FLOW_GAP_MS = 350;

constexpr float HDS_DRS_TARGET_WARNING_G = 2.0f;

enum class DrsTargetState { None, Near, Reached };

enum class DrsBrewStartPhase : uint8_t { Idle, Taring, AwaitingWater, AwaitingDrop, TareFailed };
enum class DrsGuideDisplayPhase : uint8_t { None, Setup, Taring, Ready, Pour, Wait, Drawdown, Finished, TareFailed, AwaitingWater };
enum class DrsGuidePaceState : uint8_t { None, Below, InRange, Above };

struct DrsGuideSnapshot {
  char name[drsGuideNameSize];
  char cue[drsGuideCueSize];
  DrsGuideDisplayPhase phase;
  uint8_t step;
  uint8_t count;
  uint16_t targetDg;
  uint16_t doseDg;
  uint16_t nextDg;
  uint16_t paceRateDg;
  int16_t paceDg;
  DrsGuidePaceState paceState;
  uint16_t previousTargetDg;
  uint32_t remainingMs;
  bool reached;
  bool overshot;
  bool missedAny;
};

struct DrsBrewResult {
  float weight, ratio, averageFlow, peakFlow;
  unsigned long seconds;
  bool valid;
};

struct DrsShotTiming {
  uint32_t id;
  uint32_t originMs;
  uint32_t sampleMs;
  uint32_t timerStartMs;
  bool sampleValid;
  bool timerStarted;
  bool fallingSample;
};
