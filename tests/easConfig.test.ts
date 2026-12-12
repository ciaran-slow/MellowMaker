/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { introspectAppConfig } from './support/introspectAppConfig';

/**
 * The shareable-build contract (architecture §13). A tester installs the
 * `preview` build from a link and then receives JavaScript fixes over the air,
 * which holds only while the profile stays an internally distributed APK on the
 * `preview` channel, the app keeps one stable application id, and updates stay
 * scoped to the app version they were published from.
 */

const repoRoot = join(__dirname, '..');

function readJson(...segments: string[]): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(repoRoot, ...segments), 'utf8'),
  ) as Record<string, unknown>;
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
    expect(expo.android.package).toMatch(
      /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/,
    );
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

  it('L1 (#123): pins expo-file-system to exactly the version the 1.0.0 builds contain, hoisted once', () => {
    // The native code came with `expo` before #123 declared it; another
    // version would be a native change an over-the-air update cannot carry.
    expect(dependencies['expo-file-system']).toBe('57.0.2');
    const lock = readJson('package-lock.json') as {
      packages: Record<string, { version?: string }>;
    };
    expect(lock.packages['node_modules/expo-file-system']?.version).toBe(
      '57.0.2',
    );
    expect(
      Object.keys(lock.packages).filter(
        (key) =>
          key.endsWith('/expo-file-system') &&
          key !== 'node_modules/expo-file-system',
      ),
    ).toStrictEqual([]);
  });

  it('pins expo-updates inside the range this Expo SDK bundles', () => {
    expect(dependencies['expo-updates']).toBe('57.0.12');
    expect(bundledNativeModules['expo-updates']).toBe('~57.0.12');
  });
});

/*
 * Issue #111: the project link and the update-delivery contract, pinned at the
 * native configuration a build would generate as well as at `app.json`. Raw
 * JSON alone let `android.runtimeVersion: "1"` and `updates: { enabled: false,
 * checkAutomatically: "NEVER" }` survive green (PR #85's post-merge review):
 * the config plugins read those keys, the JSON checks above did not.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type ProjectLink = {
  owner?: unknown;
  extra?: { eas?: { projectId?: unknown } };
  updates?: Record<string, unknown>;
};

/** Why a project id and update URL do not point at one EAS project, if they do not. */
function projectLinkProblems(projectId: unknown, updateUrl: unknown): string[] {
  if (typeof projectId !== 'string' || !UUID.test(projectId)) {
    return ['projectId is not a UUID'];
  }
  if (typeof updateUrl !== 'string') {
    return ['updates.url is missing'];
  }
  const url = new URL(updateUrl);
  const problems: string[] = [];
  if (url.protocol !== 'https:') problems.push(`protocol ${url.protocol}`);
  if (url.host !== 'u.expo.dev') problems.push(`host ${url.host}`);
  if (url.pathname !== `/${projectId}`) problems.push(`path ${url.pathname}`);
  if (url.search !== '' || url.hash !== '') problems.push('query or fragment');
  if (url.username !== '' || url.password !== '') problems.push('userinfo');
  return problems;
}

const link = expo as unknown as ProjectLink;

/*
 * T1 covers exactly: a UUID project id; a non-empty `owner`; and an update URL
 * that is `https`, host `u.expo.dev`, no userinfo, query or fragment, and whose
 * path is that id. It pins that the id and the URL agree, not which project
 * they name: the id and URL changed together to another project, or `owner`
 * changed to another non-empty name, stay green. The real values were checked
 * once against the service by [AC 4] (#111), and nothing checks them afterwards.
 */
describe('T1: the EAS project link is committed and consistent', () => {
  it('names a project id, an owner and an update URL for that project', () => {
    expect(link.extra?.eas?.projectId).toMatch(UUID);
    expect(typeof link.owner).toBe('string');
    expect(link.owner).not.toBe('');
    expect(
      projectLinkProblems(link.extra?.eas?.projectId, link.updates?.url),
    ).toStrictEqual([]);
  });

  it('non-tautology: the check rejects a URL for another project, http, or a look-alike host', () => {
    // Literal fixtures, not derived from the committed id.
    const id = '00000000-0000-4000-8000-000000000000';
    expect(
      projectLinkProblems(
        id,
        'https://u.expo.dev/00000000-0000-4000-8000-000000000000',
      ),
    ).toStrictEqual([]);
    expect(
      projectLinkProblems(
        id,
        'https://u.expo.dev/11111111-1111-4111-8111-111111111111',
      ),
    ).toStrictEqual(['path /11111111-1111-4111-8111-111111111111']);
    expect(
      projectLinkProblems(
        id,
        'http://u.expo.dev/00000000-0000-4000-8000-000000000000',
      ),
    ).toStrictEqual(['protocol http:']);
    expect(
      projectLinkProblems(
        id,
        'https://u.expo.dev.example.com/00000000-0000-4000-8000-000000000000',
      ),
    ).toStrictEqual(['host u.expo.dev.example.com']);
    expect(
      projectLinkProblems('mellowmaker', 'https://u.expo.dev/mellowmaker'),
    ).toStrictEqual(['projectId is not a UUID']);
    expect(
      projectLinkProblems(
        id,
        'https://x@u.expo.dev/00000000-0000-4000-8000-000000000000',
      ),
    ).toStrictEqual(['userinfo']);
  });
});

describe('T2: the runtime version is the app version on each platform', () => {
  it('has no platform-key override of the version or runtime version in app.json', () => {
    const platforms = expo as unknown as {
      android: Record<string, unknown>;
      ios: Record<string, unknown>;
    };
    expect(platforms.android.runtimeVersion).toBeUndefined();
    expect(platforms.ios.runtimeVersion).toBeUndefined();
    expect(platforms.android.version).toBeUndefined();
    expect(platforms.ios.version).toBeUndefined();
  });

  it('generates the app version as the runtime version expo-updates reads on both platforms', async () => {
    const native = await introspectAppConfig();
    expect(
      native.androidMetaData['expo.modules.updates.EXPO_RUNTIME_VERSION'],
    ).toBe('@string/expo_runtime_version');
    expect(native.androidStrings.expo_runtime_version).toBe(expo.version);
    expect(native.expoPlist.EXUpdatesRuntimeVersion).toBe(expo.version);
  });
});

describe('T3: updates are on, checked at every launch, and never block launch', () => {
  it('generates the Android update configuration', async () => {
    const { androidMetaData } = await introspectAppConfig();
    expect(androidMetaData['expo.modules.updates.ENABLED']).toBe('true');
    expect(
      androidMetaData['expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH'],
    ).toBe('ALWAYS');
    // Launch never waits for the network, so an offline launch is unchanged.
    expect(
      androidMetaData['expo.modules.updates.EXPO_UPDATES_LAUNCH_WAIT_MS'],
    ).toBe('0');
    expect(androidMetaData['expo.modules.updates.EXPO_UPDATE_URL']).toBe(
      link.updates?.url,
    );
  });

  it('generates the iOS update configuration', async () => {
    const { expoPlist } = await introspectAppConfig();
    expect(expoPlist.EXUpdatesEnabled).toBe(true);
    expect(expoPlist.EXUpdatesCheckOnLaunch).toBe('ALWAYS');
    expect(expoPlist.EXUpdatesLaunchWaitMs).toBe(0);
    expect(expoPlist.EXUpdatesURL).toBe(link.updates?.url);
  });
});

describe('T5: no build-time request headers are committed', () => {
  // The locally built iPhone app follows `preview` through a local,
  // never-committed `updates.requestHeaders` (docs/runbooks/smoke-verification.md
  // §1). Committed, it would reach every build of `main`, and whether an EAS
  // build's profile channel overrides it is not established (#111 plan §7 D2):
  // a production build could follow `preview`. Jest cannot check that the local
  // edit still works; the runbook says so.
  it('has no updates.requestHeaders in app.json', () => {
    expect(link.updates?.requestHeaders).toBeUndefined();
  });

  it('generates no request-header configuration on either platform', async () => {
    const native = await introspectAppConfig();
    expect(
      native.androidMetaData[
        'expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY'
      ],
    ).toBeUndefined();
    expect(native.expoPlist.EXUpdatesRequestHeaders).toBeUndefined();
  });
});

describe('docs pin: OS backup eligibility, as architecture §12 states it', () => {
  // The owner decided on #127 (2026-12-10) to keep the phones' own backup and
  // say so. README, architecture §12 and NFR-13 state that Android's backup can
  // include the app's data; this pins the generated setting they rest on, so
  // the docs go red if it changes.
  it('generates android:allowBackup="true" with no backup rules', async () => {
    const { androidApplication } = await introspectAppConfig();
    expect(androidApplication['android:allowBackup']).toBe('true');
    expect(androidApplication['android:fullBackupContent']).toBeUndefined();
    expect(androidApplication['android:dataExtractionRules']).toBeUndefined();
  });
});
