/** @jest-environment node */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

import {
  introspectAppConfig,
  manifestPermissions,
} from './support/introspectAppConfig';

/**
 * Issue #111: the Android permission surface. MellowMaker needs the network
 * (the YouTube player, oEmbed, the update check) and vibration (counter
 * haptics), and nothing else. `android.blockedPermissions` removes three that
 * `expo`'s own config adds or that libraries declare. This file owns the
 * permission-surface convention; #97 extends it (its iOS usage-string arm and
 * any further blocked permissions) rather than starting another.
 *
 * What each case reads:
 * - (ii) the generated app manifest's `uses-permission` and
 *   `uses-permission-sdk-23` entries. A build also merges library-declared
 *   permissions, which that manifest does not show: today that adds
 *   `ACCESS_NETWORK_STATE` from `expo-updates`, which (iii) allows.
 * - (iii) `android/src/main/AndroidManifest.xml`, `AndroidManifestNew.xml`
 *   and React Native's `ReactAndroid/src/main/AndroidManifest.xml` in every
 *   package of the runtime-dependency closure (both permission forms).
 *
 * Limits, stated rather than hidden:
 * - (iii) cannot see permissions declared inside prebuilt Maven AARs a package
 *   pulls in, and does not read debug-only manifests (`src/debug/`), which a
 *   release build does not merge (React Native's declares
 *   `SYSTEM_ALERT_WINDOW`, which is blocked anyway).
 * - That Gradle's manifest merger honours `tools:node="remove"` for a
 *   permission a library declares is Android behaviour, not checkable here. It
 *   is the PR's [info] D1 device check (Settings → Apps → MellowMaker →
 *   Permissions).
 */

const repoRoot = path.resolve(__dirname, '..');

const BLOCKED = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

/** What a build requests and keeps. */
const REQUESTED = ['android.permission.INTERNET', 'android.permission.VIBRATE'];

/** Declared by a library and harmless: no prompt, no data. */
const LIBRARY_ALLOWED = [
  ...REQUESTED,
  'android.permission.ACCESS_NETWORK_STATE',
];

const expo = (
  JSON.parse(readFileSync(path.join(repoRoot, 'app.json'), 'utf8')) as {
    expo: { android: { blockedPermissions?: string[] } };
  }
).expo;

const blockedPermissions = expo.android.blockedPermissions ?? [];

/** Permissions a manifest declares, in either `uses-permission` form. */
function declaredPermissions(manifestXml: string): string[] {
  return [
    ...manifestXml.matchAll(
      /<uses-permission(?:-sdk-23)?\b[^>]*?android:name\s*=\s*"([^"]+)"/g,
    ),
  ].map((match) => match[1] ?? '');
}

/** Declared permissions a build would keep that are not allowed. */
function unexpectedLibraryPermissions(
  manifestXml: string,
  blocked: readonly string[],
): string[] {
  return declaredPermissions(manifestXml).filter(
    (name) => !LIBRARY_ALLOWED.includes(name) && !blocked.includes(name),
  );
}

type LibraryManifest = { name: string; file: string; xml: string };

/** Source manifests a release build merges, relative to a package directory. */
const MANIFEST_PATHS = [
  path.join('android', 'src', 'main', 'AndroidManifest.xml'),
  path.join('android', 'src', 'main', 'AndroidManifestNew.xml'),
  // React Native's own library manifest.
  path.join('ReactAndroid', 'src', 'main', 'AndroidManifest.xml'),
];

/** The installed package directory `name` resolves to from `fromDir` (Node's lookup, ignoring `exports`). */
function findPackageDir(name: string, fromDir: string): string {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return realpathSync(path.dirname(candidate));
    if (dir === path.dirname(dir)) {
      // Throws, so the walk can never shrink silently.
      throw new Error(`${name} is not installed (needed from ${fromDir})`);
    }
  }
}

function runtimeDependencies(packageDir: string): string[] {
  return Object.keys(
    (
      JSON.parse(
        readFileSync(path.join(packageDir, 'package.json'), 'utf8'),
      ) as {
        dependencies?: Record<string, string>;
      }
    ).dependencies ?? {},
  );
}

/**
 * Every source manifest in the closure of `package.json`'s runtime
 * `dependencies` (each package's own `dependencies`, transitively). Debug-only
 * manifests (`src/debug/`) are not read: a release build does not merge them.
 */
function libraryManifests(): LibraryManifest[] {
  const seen = new Map<string, string>();
  const queue = runtimeDependencies(repoRoot).map((name) => ({
    name,
    from: repoRoot,
  }));
  while (queue.length > 0) {
    const { name, from } = queue.shift()!;
    const dir = findPackageDir(name, from);
    if (seen.has(dir)) continue;
    seen.set(dir, name);
    for (const dependency of runtimeDependencies(dir)) {
      queue.push({ name: dependency, from: dir });
    }
  }
  return [...seen].flatMap(([dir, name]) =>
    MANIFEST_PATHS.map((relative) => path.join(dir, relative))
      .filter((file) => existsSync(file))
      .map((file) => ({
        name,
        file: path.relative(dir, file),
        xml: readFileSync(file, 'utf8'),
      })),
  );
}

describe('T6: the Android permission surface', () => {
  it('(i) blocks exactly the three permissions MellowMaker never uses', () => {
    expect([...blockedPermissions].sort()).toStrictEqual(BLOCKED);
  });

  it('(ii) the generated app manifest keeps only INTERNET and VIBRATE (uses-permission and uses-permission-sdk-23), and removes exactly the blocked three', async () => {
    const { androidPermissions } = await introspectAppConfig();
    const kept = androidPermissions
      .filter((permission) => permission.toolsNode !== 'remove')
      .map((permission) => permission.name)
      .sort();
    const removed = androidPermissions
      .filter((permission) => permission.toolsNode === 'remove')
      .map((permission) => permission.name)
      .sort();

    expect(kept).toStrictEqual(REQUESTED);
    expect(removed).toStrictEqual([...blockedPermissions].sort());
  });

  it('(ii) reads both permission forms from a parsed manifest', () => {
    expect(
      manifestPermissions({
        'uses-permission': [
          { $: { 'android:name': 'android.permission.INTERNET' } },
        ],
        'uses-permission-sdk-23': [
          { $: { 'android:name': 'android.permission.ACCESS_FINE_LOCATION' } },
        ],
      }).map(({ name }) => name),
    ).toStrictEqual([
      'android.permission.INTERNET',
      'android.permission.ACCESS_FINE_LOCATION',
    ]);
  });

  it('(iii) no library declares a permission outside the allowed and blocked sets', () => {
    const offenders = libraryManifests().flatMap(({ name, xml }) =>
      unexpectedLibraryPermissions(xml, blockedPermissions).map(
        (permission) => `${name}: ${permission}`,
      ),
    );

    expect(offenders).toStrictEqual([]);
  });

  it('(iii) non-vacuity: the walk reads the manifests that declare permissions today', () => {
    const declaring = Object.fromEntries(
      libraryManifests()
        .map(
          ({ name, xml }) => [name, declaredPermissions(xml).sort()] as const,
        )
        .filter(([, permissions]) => permissions.length > 0),
    );

    // The closure reaches packages linked through other packages, and React
    // Native's own manifest, not only direct dependencies.
    const manifests = libraryManifests();
    // The AndroidManifestNew.xml path is read, not only AndroidManifest.xml.
    expect(manifests.map(({ name, file }) => `${name}: ${file}`)).toContain(
      'react-native-webview: ' +
        path.join('android', 'src', 'main', 'AndroidManifestNew.xml'),
    );
    const walked = new Set(manifests.map(({ name }) => name));
    expect([...walked]).toStrictEqual(
      expect.arrayContaining([
        'react-native',
        'expo-eas-client',
        'expo-manifests',
        'expo-structured-headers',
        'expo-updates-interface',
        'expo-json-utils',
        '@expo/ui',
        '@react-native-masked-view/masked-view',
      ]),
    );
    expect(declaring['expo-updates']).toContain(
      'android.permission.ACCESS_NETWORK_STATE',
    );
    expect(declaring['expo-file-system']).toStrictEqual(
      expect.arrayContaining([
        'android.permission.INTERNET',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ]),
    );
  });

  it('(iii) non-tautology: the predicate rejects an unlisted permission and accepts an allowed one', () => {
    const camera = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.CAMERA" />
</manifest>`;
    const network = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
</manifest>`;
    const storage = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission
      android:name="android.permission.READ_EXTERNAL_STORAGE"
      android:maxSdkVersion="32" />
</manifest>`;

    expect(unexpectedLibraryPermissions(camera, BLOCKED)).toStrictEqual([
      'android.permission.CAMERA',
    ]);
    expect(unexpectedLibraryPermissions(network, BLOCKED)).toStrictEqual([]);
    // A blocked permission is accepted only because it is blocked.
    expect(unexpectedLibraryPermissions(storage, BLOCKED)).toStrictEqual([]);
    expect(unexpectedLibraryPermissions(storage, [])).toStrictEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
    ]);
  });
});

/*
 * Issue #123: `expo-file-system` became a direct dependency so the backup
 * screen can open the system file and folder pickers, which need no
 * permission. Its config plugin writes `READ_`/`WRITE_EXTERNAL_STORAGE` and
 * `INTERNET`, and takes options that add `UIFileSharingEnabled` and
 * `LSSupportsOpeningDocumentsInPlace` on iOS. `@expo/prebuild-config` already
 * applies it with no options as a legacy auto-plugin whenever the module is
 * autolinked (it was, as a dependency of `expo`, before #123), which is why the
 * two storage permissions are in `blockedPermissions` and (ii) sees them
 * removed. Listing it in `app.json` would add nothing with no options, and the
 * iOS keys with options, so (iv) refuses any listing and (v) checks what the
 * build generates.
 */

type PluginEntry = string | [string, unknown?];

/** Names of `plugins` entries, in either the string or the tuple form. */
function pluginNames(plugins: readonly PluginEntry[]): string[] {
  return plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
}

/** iOS keys that would open the app's files or ask for a permission. */
function fileAccessInfoPlistKeys(infoPlist: Record<string, unknown>): string[] {
  return Object.keys(infoPlist).filter(
    (key) =>
      key.endsWith('UsageDescription') ||
      key === 'UIFileSharingEnabled' ||
      key === 'LSSupportsOpeningDocumentsInPlace',
  );
}

describe('T7 (#123): the file module adds no permission and no file sharing', () => {
  const plugins = (
    JSON.parse(readFileSync(path.join(repoRoot, 'app.json'), 'utf8')) as {
      expo: { plugins?: PluginEntry[] };
    }
  ).expo.plugins ?? [];

  it('(iv) app.json does not list the expo-file-system config plugin, in either form', () => {
    expect(pluginNames(plugins)).not.toContain('expo-file-system');
  });

  it('(iv) non-tautology: both plugin forms are read', () => {
    expect(
      pluginNames([
        'expo-router',
        ['expo-file-system', { enableFileSharing: true }],
      ]),
    ).toStrictEqual(['expo-router', 'expo-file-system']);
    expect(pluginNames(['expo-file-system'])).toContain('expo-file-system');
  });

  it('(v) the generated iOS Info.plist has no usage description, file sharing or open-in-place key, and no iCloud entitlement', async () => {
    const { iosInfoPlist, iosEntitlements } = await introspectAppConfig();

    // Non-vacuity: the plist really was generated.
    expect(iosInfoPlist.CFBundleDisplayName).toBe('MellowMaker');
    expect(fileAccessInfoPlistKeys(iosInfoPlist)).toStrictEqual([]);
    expect(
      Object.keys(iosEntitlements).filter((key) =>
        key.startsWith('com.apple.developer.icloud'),
      ),
    ).toStrictEqual([]);
  });

  it('(v) non-tautology: the key filter finds each forbidden key', () => {
    expect(
      fileAccessInfoPlistKeys({
        CFBundleDisplayName: 'x',
        UIFileSharingEnabled: true,
        LSSupportsOpeningDocumentsInPlace: true,
        NSPhotoLibraryUsageDescription: 'x',
      }),
    ).toStrictEqual([
      'UIFileSharingEnabled',
      'LSSupportsOpeningDocumentsInPlace',
      'NSPhotoLibraryUsageDescription',
    ]);
  });
});
