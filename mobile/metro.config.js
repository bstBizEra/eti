// Metro config for the standalone app in mobile/ (ADR-079). The repo root is not an npm
// workspace, so Expo's automatic monorepo detection does not apply: watch the shared folders
// explicitly, and resolve packages imported from them through mobile/node_modules (CI installs
// only mobile/). Import only pure modules from ../shared (no Node-only or root-only packages).
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, '..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [
  ...(config.watchFolders ?? []),
  // API contracts and pure helpers shared with the web and API.
  path.join(repoRoot, 'shared'),
  // Lao strings shared with the web (src/i18n.lo.ts, a plain dictionary).
  path.join(repoRoot, 'src'),
];
config.resolver.nodeModulesPaths = [path.join(projectRoot, 'node_modules')];

module.exports = config;
