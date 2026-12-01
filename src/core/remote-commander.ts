export function isRemoteCommanderNodeCommandLine(commandLine: string): boolean {
  const normalized = commandLine.replace(/\\/g, '/');
  const packageProcess =
    /@wonderwhy-er\/desktop-commander(?:@[^/\s]+)?/i.test(normalized) ||
    /desktop-commander\/dist\/index\.js/i.test(normalized);
  return packageProcess && /\bremote\b/i.test(commandLine);
}

export function isRemoteCommanderLauncherCommandLine(commandLine: string): boolean {
  return /remote-windows\.ps1/i.test(commandLine) || /DesktopCommander-Remote\.cmd/i.test(commandLine);
}

export function isNodeVersionSupported(version: string): boolean {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 22 || (major === 22 && minor >= 12);
}
