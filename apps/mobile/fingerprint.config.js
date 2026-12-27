/**
 * What decides whether an installed app can take an over-the-air update: everything native, not
 * the version numbers (each build has its own) or package.json scripts (prebuild edits them) or .gitignore.
 * @type {import('@expo/fingerprint').Config}
 */
module.exports = {
  sourceSkips: [
    "ExpoConfigVersions",
    "ExpoConfigRuntimeVersionIfString",
    "PackageJsonScriptsAll",
    "GitIgnore",
  ],
  ignorePaths: ["android/**/*", "ios/**/*"],
};
