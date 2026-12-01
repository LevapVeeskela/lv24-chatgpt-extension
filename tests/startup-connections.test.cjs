const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isRemoteCommanderNodeCommandLine,
  isRemoteCommanderLauncherCommandLine,
  isNodeVersionSupported
} = require('../out/core/remote-commander');

test('recognizes the official npx remote launcher without matching local stdio mode', () => {
  assert.equal(isRemoteCommanderNodeCommandLine(
    '"C:\\nvm4w\\nodejs\\node.exe" "C:\\nvm4w\\nodejs\\node_modules\\npm\\bin\\npx-cli.js" --yes @wonderwhy-er/desktop-commander@latest remote'
  ), true);
  assert.equal(isRemoteCommanderNodeCommandLine(
    '"node" "C:\\Users\\test\\AppData\\Local\\npm-cache\\_npx\\pkg\\node_modules\\@wonderwhy-er\\desktop-commander\\dist\\index.js" remote'
  ), true);
  assert.equal(isRemoteCommanderNodeCommandLine(
    '"node" "C:\\Users\\test\\node_modules\\@wonderwhy-er\\desktop-commander\\dist\\index.js"'
  ), false);
  assert.equal(isRemoteCommanderNodeCommandLine('"node" unrelated-tool remote'), false);
});

test('recognizes the bundled Windows remote launcher during bootstrap', () => {
  assert.equal(isRemoteCommanderLauncherCommandLine(
    'powershell.exe -NoProfile -Command irm https://raw.githubusercontent.com/wonderwhy-er/DesktopCommanderMCP/main/scripts/remote/remote-windows.ps1'
  ), true);
  assert.equal(isRemoteCommanderLauncherCommandLine('cmd.exe /c DesktopCommander-Remote.cmd'), true);
  assert.equal(isRemoteCommanderLauncherCommandLine('powershell.exe -NoProfile'), false);
});

test('requires Node.js 22.12 or newer for the official remote launcher', () => {
  assert.equal(isNodeVersionSupported('22.11.9'), false);
  assert.equal(isNodeVersionSupported('22.12.0'), true);
  assert.equal(isNodeVersionSupported('23.0.0'), true);
  assert.equal(isNodeVersionSupported('24.22.1'), true);
  assert.equal(isNodeVersionSupported('not-a-version'), false);
});
