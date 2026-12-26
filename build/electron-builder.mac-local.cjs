const path = require("node:path");
const { signAsync } = require("@electron/osx-sign");
const { build } = require("../package.json");

module.exports = {
  ...build,
  artifactName: "OpenCode-Config-Migrator-${version}-mac-${arch}-local.${ext}",
  directories: { ...build.directories, output: "release/mac-local" },
  // Sign the staged app ourselves: Electron Builder's identity search is not needed.
  mac: { ...build.mac, identity: null, notarize: false },
  dmg: { ...build.dmg, sign: false },
  async afterPack({ appOutDir, electronPlatformName, packager }) {
    if (process.platform !== "darwin" || electronPlatformName !== "darwin") {
      throw new Error("Local macOS packaging must run on macOS.");
    }

    await signAsync({
      app: path.join(appOutDir, `${packager.appInfo.productFilename}.app`),
      identity: "-",
      identityValidation: false,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      strictVerify: true,
      optionsForFile: () => ({
        hardenedRuntime: true,
        timestamp: "none",
        entitlements: [
          "com.apple.security.cs.allow-jit",
          // Ad-hoc signatures have no Team ID for Electron's framework checks.
          "com.apple.security.cs.disable-library-validation",
        ],
      }),
    });
  },
};
