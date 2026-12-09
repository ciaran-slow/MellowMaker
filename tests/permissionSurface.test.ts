/** @jest-environment node */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { introspectAppConfig } from './support/introspectAppConfig';

/**
 * Issue #111: the Android permission surface. MellowMaker needs the network
 * (the YouTube player, oEmbed, the update check) and vibration (counter
 * haptics), and nothing else. `android.blockedPermissions` removes three that
 * `expo`'s own config adds or that libraries declare. This file owns the
 * permission-surface convention; #97 extends it (its iOS usage-string arm and
 * any further blocked permissions) rather than starting another.
 *
 * Limits, stated rather than hidden:
 * - (iii) reads each package's source `AndroidManifest.xml`. It cannot see
 *   permissions declared inside prebuilt Maven AARs a package pulls in.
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
const LIBRARY_ALLOWED = [...REQUESTED, 'android.permission.ACCESS_NETWORK_STATE'];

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

type LibraryManifest = { name: string; xml: string };

/** Every direct dependency and every dependency of `expo` with a source manifest. */
function libraryManifests(): LibraryManifest[] {
  const readDeps = (file: string) =>
    Object.keys(
      (JSON.parse(readFileSync(file, 'utf8')) as {
        dependencies?: Record<string, string>;
      }).dependencies ?? {},
    );
  const expoPackage = require.resolve('expo/package.json', {
    paths: [repoRoot],
  });
  const expoDir = path.dirname(expoPackage);
  const names = [
    ...new Set([
      ...readDeps(path.join(repoRoot, 'package.json')),
      ...readDeps(expoPackage),
    ]),
  ].sort();

  return names.flatMap((name) => {
    let packageJson: string;
    try {
      packageJson = require.resolve(`${name}/package.json`, {
        paths: [repoRoot, expoDir],
      });
    } catch {
      // A package whose `exports` hides its package.json, or a type-only
      // dependency; it carries no native manifest we could read here.
      return [];
    }
    const manifest = path.join(
      path.dirname(packageJson),
      'android',
      'src',
      'main',
      'AndroidManifest.xml',
    );
    return existsSync(manifest)
      ? [{ name, xml: readFileSync(manifest, 'utf8') }]
      : [];
  });
}

describe('T6: the Android permission surface', () => {
  it('(i) blocks exactly the three permissions MellowMaker never uses', () => {
    expect([...blockedPermissions].sort()).toStrictEqual(BLOCKED);
  });

  it('(ii) a build requests only the network and vibration, and removes exactly the blocked three', async () => {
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
        .map(({ name, xml }) => [name, declaredPermissions(xml).sort()] as const)
        .filter(([, permissions]) => permissions.length > 0),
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
