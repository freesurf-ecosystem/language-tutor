const { withAppBuildGradle } = require("expo/config-plugins");

// Expo's template uses proguard-android.txt, which contains -dontoptimize. Google Play scores
// optimization as well as shrinking and obfuscation, so use the optimizing rules file instead.
module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    const optimized = mod.modResults.contents.replace('"proguard-android.txt"', '"proguard-android-optimize.txt"');
    if (!optimized.includes('"proguard-android-optimize.txt"')) {
      throw new Error("with-r8-optimization: the ProGuard file line in build.gradle has changed");
    }
    mod.modResults.contents = optimized;
    return mod;
  });
