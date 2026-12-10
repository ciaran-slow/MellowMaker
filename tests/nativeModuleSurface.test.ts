/** @jest-environment node */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Issue #123, plan §6.1 N1: the native modules a build of this repository links,
 * per app `version`.
 *
 * An over-the-air update may only reach a build that already contains every
 * native module its JavaScript calls (architecture §13). The runtime version is
 * the app `version`, so the set of autolinked native modules is pinned per
 * `version` here: a change to the set (a new module, or a module at another
 * version) without a new `version` key turns this red, because an update
 * published from that tree would reach phones whose builds do not have it.
 *
 * #123 added `expo-file-system` to `package.json`. It was already linked into
 * the `1.0.0` builds as a dependency of `expo` (the lockfile has carried 57.0.2
 * since the bootstrap commit), so the `1.0.0` lists below are the lists the
 * command printed both before and after that change.
 *
 * What it reads: `expo-modules-autolinking resolve --json`, the same resolution
 * a native build runs. What it cannot see: React Native libraries linked by the
 * community CLI rather than Expo autolinking (`react-native-webview`,
 * `react-native-svg` and the rest), which are pinned by exact versions in
 * `package.json` instead.
 */

const repoRoot = path.resolve(__dirname, '..');

const appVersion = (
  JSON.parse(readFileSync(path.join(repoRoot, 'app.json'), 'utf8')) as {
    expo: { version: string };
  }
).expo.version;

type Platform = 'android' | 'apple';

const NATIVE_MODULES: Record<string, Record<Platform, readonly string[]>> = {
  '1.0.0': {
    android: [
      '@expo/dom-webview@57.0.1',
      '@expo/log-box@57.0.2',
      '@expo/ui@57.0.9',
      'expo-asset@57.0.9',
      'expo-constants@57.0.9',
      'expo-crypto@57.0.1',
      'expo-eas-client@57.0.5',
      'expo-file-system@57.0.2',
      'expo-font@57.0.1',
      'expo-json-utils@57.0.2',
      'expo-keep-awake@57.0.1',
      'expo-linking@57.0.5',
      'expo-manifests@57.0.2',
      'expo-modules-core@57.0.10',
      'expo-router@57.0.11',
      'expo-sqlite@57.0.1',
      'expo-status-bar@57.0.1',
      'expo-structured-headers@57.0.1',
      'expo-updates-interface@57.0.2',
      'expo-updates@57.0.12',
      'expo@57.0.11',
    ],
    apple: [
      '@expo/dom-webview@57.0.1',
      '@expo/log-box@57.0.2',
      '@expo/ui@57.0.9',
      'expo-asset@57.0.9',
      'expo-constants@57.0.9',
      'expo-crypto@57.0.1',
      'expo-eas-client@57.0.5',
      'expo-file-system@57.0.2',
      'expo-font@57.0.1',
      'expo-glass-effect@57.0.1',
      'expo-json-utils@57.0.2',
      'expo-keep-awake@57.0.1',
      'expo-linking@57.0.5',
      'expo-manifests@57.0.2',
      'expo-modules-core@57.0.10',
      'expo-modules-jsi@57.0.4',
      'expo-router@57.0.11',
      'expo-sqlite@57.0.1',
      'expo-structured-headers@57.0.1',
      'expo-symbols@57.0.2',
      'expo-updates-interface@57.0.2',
      'expo-updates@57.0.12',
      'expo@57.0.11',
    ],
  },
};

function linkedModules(platform: Platform): string[] {
  const output = execFileSync(
    process.execPath,
    [
      path.join(
        repoRoot,
        'node_modules',
        'expo-modules-autolinking',
        'bin',
        'expo-modules-autolinking.js',
      ),
      'resolve',
      '--platform',
      platform,
      '--json',
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const parsed = JSON.parse(output) as {
    modules: { packageName: string; packageVersion: string }[];
  };
  return parsed.modules
    .map(({ packageName, packageVersion }) => `${packageName}@${packageVersion}`)
    .sort();
}

describe('N1: the autolinked native modules are pinned per app version', () => {
  it('has a committed list for the current app version', () => {
    expect(Object.keys(NATIVE_MODULES)).toContain(appVersion);
  });

  it.each<Platform>(['android', 'apple'])(
    'links exactly the committed %s modules',
    (platform) => {
      expect(linkedModules(platform)).toStrictEqual(
        [...(NATIVE_MODULES[appVersion]?.[platform] ?? [])].sort(),
      );
    },
  );

  it('the backup file module is among them on both platforms', () => {
    for (const platform of ['android', 'apple'] as const) {
      expect(NATIVE_MODULES[appVersion]?.[platform]).toContain(
        'expo-file-system@57.0.2',
      );
    }
  });
});
