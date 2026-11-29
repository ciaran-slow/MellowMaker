/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The shareable-build contract (architecture §13). A tester installs the
 * `preview` build from a link and then receives JavaScript fixes over the air,
 * which holds only while the profile stays an internally distributed APK on the
 * `preview` channel, the app keeps one stable application id, and updates stay
 * scoped to the app version they were published from.
 */

const repoRoot = join(__dirname, '..');

function readJson(...segments: string[]): Record<string, unknown> {
  return JSON.parse(readFileSync(join(repoRoot, ...segments), 'utf8')) as Record<
    string,
    unknown
  >;
}

type BuildProfile = {
  distribution?: string;
  channel?: string;
  developmentClient?: boolean;
  android?: { buildType?: string };
};

const eas = readJson('eas.json') as {
  build: Record<string, BuildProfile>;
};
const expo = readJson('app.json').expo as {
  version: string;
  runtimeVersion: unknown;
  android: { package: string };
  ios: { bundleIdentifier: string };
};
const dependencies = readJson('package.json').dependencies as Record<
  string,
  string
>;
const bundledNativeModules = readJson(
  'node_modules',
  'expo',
  'bundledNativeModules.json',
) as Record<string, string>;

describe('the preview profile produces a link-installable APK', () => {
  it('builds an APK, not a store bundle', () => {
    // An `.aab` cannot be installed directly; a tester would get a file their
    // phone refuses to open.
    expect(eas.build.preview?.android?.buildType).toBe('apk');
  });

  it('is distributed internally and listens on the preview channel', () => {
    expect(eas.build.preview?.distribution).toBe('internal');
    expect(eas.build.preview?.channel).toBe('preview');
  });

  it('is not a development client', () => {
    // A development client needs a running dev server on the same network.
    expect(eas.build.preview?.developmentClient).toBeUndefined();
  });
});

describe('the production profile stays separate from preview', () => {
  it('listens on its own channel', () => {
    // Sharing a channel would push every test update to store installs.
    expect(eas.build.production?.channel).toBe('production');
    expect(eas.build.production?.channel).not.toBe(eas.build.preview?.channel);
  });

  it('builds a store bundle on Android', () => {
    expect(eas.build.production?.android?.buildType).toBe('app-bundle');
  });
});

describe('the application identity is stable and valid', () => {
  it('uses one reverse-DNS id on both platforms', () => {
    // Changing this after a build is shared installs a second app with an
    // empty database beside the first.
    expect(expo.android.package).toBe('com.ciaranslow.mellowmaker');
    expect(expo.ios.bundleIdentifier).toBe('com.ciaranslow.mellowmaker');
  });

  it('is a valid Android application id', () => {
    expect(expo.android.package).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    // Non-tautology: the matcher rejects the shapes Android refuses.
    expect('mellowmaker').not.toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    expect('com.1bad.app').not.toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
  });
});

describe('over-the-air updates are scoped to the app version', () => {
  it('derives the runtime version from the app version', () => {
    // With any looser policy an update published after a native change could
    // reach a build that cannot run it.
    expect(expo.runtimeVersion).toStrictEqual({ policy: 'appVersion' });
    expect(expo.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('pins expo-updates inside the range this Expo SDK bundles', () => {
    expect(dependencies['expo-updates']).toBe('57.0.12');
    expect(bundledNativeModules['expo-updates']).toBe('~57.0.12');
  });
});
