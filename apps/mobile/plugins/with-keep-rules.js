/* eslint-disable @typescript-eslint/no-require-imports -- Expo loads config plugins as CommonJS */
// Release builds shrink code with R8. Some libraries load classes by name, which R8 can't see,
// so they need "keep" rules. This adds them to android/app/proguard-rules.pro on prebuild.
const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

const MARKER = "# Jagoron keep rules (plugins/with-keep-rules.js)";
const RULES = `
${MARKER}
# WorkManager (pulled in by Google Mobile Ads and Play services) creates its Room database by
# reflection; without these the app crashes at start ("Failed to create an instance of
# androidx.work.impl.WorkDatabase").
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
`;

module.exports = function withKeepRules(config) {
  return withDangerousMod(config, [
    "android",
    (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, "app", "proguard-rules.pro");
      const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (!current.includes(MARKER)) fs.writeFileSync(file, current + RULES);
      return cfg;
    },
  ]);
};
