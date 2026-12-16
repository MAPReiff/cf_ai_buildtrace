import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }

  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) {
      return defaultPath;
    }
  } catch {
    // Fall through to cache/system discovery.
  }

  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const entries = fs.readdirSync(cacheDir).filter((name) => name.startsWith('chromium-')).sort().reverse();
    for (const entry of entries) {
      const candidates = [
        path.join(cacheDir, entry, 'chrome-linux64', 'chrome'),
        path.join(cacheDir, entry, 'chrome-linux', 'chrome'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }

  const systemCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const candidate of systemCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function findExtraLibraryPaths() {
  const candidates = [
    path.join(os.homedir(), '.cache', 'ms-playwright', 'local-libs', 'usr', 'lib', 'x86_64-linux-gnu'),
  ];
  return candidates.filter((dir) => fs.existsSync(dir));
}

export async function launchBrowser() {
  const executablePath = findChromiumExecutable();
  const extraLibs = findExtraLibraryPaths();
  const env = { ...process.env };
  if (extraLibs.length > 0) {
    env.LD_LIBRARY_PATH = [env.LD_LIBRARY_PATH, ...extraLibs].filter(Boolean).join(':');
  }
  return chromium.launch({
    headless: true,
    env,
    ...(executablePath ? { executablePath } : {}),
  });
}
