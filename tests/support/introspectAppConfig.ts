import path from 'node:path';

/**
 * The native configuration a build of this repository would generate, read the
 * way `expo config --type introspect` reads it
 * (`node_modules/expo/node_modules/@expo/cli/build/src/config/configAsync.js`):
 * resolve the prebuild config for both platforms, then run every config plugin's
 * mods in introspection mode, which computes the Android manifest, the Android
 * `strings` resource and the iOS `Expo.plist` in memory and writes nothing.
 * `expo prebuild` is never run (issue #111, plan step 2).
 *
 * Raw `app.json` checks cannot see what the plugins derive from it: a
 * platform-key `runtimeVersion`, `updates.enabled: false` or a missing
 * `updates.url` all leave the JSON readable and turn updates off or re-scope
 * them in the build. This helper is the consumer-side view those tests pin.
 *
 * `@expo/config-plugins/build/plugins/mod-compiler` is an internal path; if an
 * SDK upgrade moves it, the import fails loudly here rather than silently.
 */

const repoRoot = path.resolve(__dirname, '..', '..');

export type ManifestPermission = {
  name: string;
  /** `remove` when a build's manifest merger is told to drop it. */
  toolsNode: string | undefined;
};

export type IntrospectedConfig = {
  /** The resolved Expo config the plugins ran over. */
  exp: Record<string, unknown>;
  /** `<meta-data>` under `<application>`, name to value. */
  androidMetaData: Record<string, string>;
  /** `uses-permission` and `uses-permission-sdk-23` entries in the generated Android manifest. */
  androidPermissions: ManifestPermission[];
  /** The attributes of the generated manifest's `<application>`. */
  androidApplication: Record<string, string>;
  /** The generated `res/values/strings.xml`, name to value. */
  androidStrings: Record<string, string>;
  /** The generated iOS `Expo.plist`. */
  expoPlist: Record<string, unknown>;
  /** The generated iOS `Info.plist`. */
  iosInfoPlist: Record<string, unknown>;
  /** The generated iOS entitlements. */
  iosEntitlements: Record<string, unknown>;
};

type XmlAttributes = { $?: Record<string, string> };
export type AndroidManifest = {
  manifest: {
    'uses-permission'?: XmlAttributes[];
    'uses-permission-sdk-23'?: XmlAttributes[];
    application?: ({ 'meta-data'?: XmlAttributes[] } & XmlAttributes)[];
  };
};
type AndroidStrings = {
  resources: { string?: ({ _?: string } & XmlAttributes)[] };
};

type ModResults = {
  android?: { manifest?: AndroidManifest; strings?: AndroidStrings };
  ios?: {
    expoPlist?: Record<string, unknown>;
    infoPlist?: Record<string, unknown>;
    entitlements?: Record<string, unknown>;
  };
};

/** `uses-permission` and `uses-permission-sdk-23` entries of a parsed manifest. */
export function manifestPermissions(
  manifest: AndroidManifest['manifest'],
): ManifestPermission[] {
  return [
    ...(manifest['uses-permission'] ?? []),
    ...(manifest['uses-permission-sdk-23'] ?? []),
  ].map((entry) => ({
    name: entry.$?.['android:name'] ?? '',
    toolsNode: entry.$?.['tools:node'],
  }));
}

let cached: Promise<IntrospectedConfig> | undefined;

async function introspect(): Promise<IntrospectedConfig> {
  /* eslint-disable @typescript-eslint/no-require-imports -- loaded lazily so a
     suite that never introspects does not pay for the plugin graph */
  const { getPrebuildConfigAsync } =
    require('@expo/prebuild-config') as typeof import('@expo/prebuild-config');
  const { compileModsAsync } =
    require('@expo/config-plugins/build/plugins/mod-compiler') as typeof import('@expo/config-plugins/build/plugins/mod-compiler');
  /* eslint-enable @typescript-eslint/no-require-imports */

  // The prebuild config warns that `expo-system-ui` is not installed for
  // `userInterfaceStyle`; it changes nothing this helper reads.
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    const config = await getPrebuildConfigAsync(repoRoot, {
      platforms: ['ios', 'android'],
    });
    await compileModsAsync(config.exp, {
      projectRoot: repoRoot,
      introspect: true,
      platforms: ['ios', 'android'],
      assertMissingModProviders: false,
    });

    const results = (config.exp as { _internal?: { modResults?: ModResults } })
      ._internal?.modResults;
    const manifest = results?.android?.manifest?.manifest;
    const strings = results?.android?.strings?.resources.string ?? [];
    const expoPlist = results?.ios?.expoPlist;
    if (manifest === undefined || expoPlist === undefined) {
      throw new Error(
        'introspection produced no Android manifest or Expo.plist',
      );
    }

    const metaData: Record<string, string> = {};
    for (const entry of manifest.application?.[0]?.['meta-data'] ?? []) {
      const name = entry.$?.['android:name'];
      const value = entry.$?.['android:value'];
      if (name !== undefined && value !== undefined) {
        metaData[name] = value;
      }
    }

    const androidStrings: Record<string, string> = {};
    for (const entry of strings) {
      const name = entry.$?.name;
      if (name !== undefined) {
        androidStrings[name] = entry._ ?? '';
      }
    }

    return {
      exp: config.exp as unknown as Record<string, unknown>,
      androidMetaData: metaData,
      androidPermissions: manifestPermissions(manifest),
      androidApplication: { ...manifest.application?.[0]?.$ },
      androidStrings,
      expoPlist,
      iosInfoPlist: { ...results?.ios?.infoPlist },
      iosEntitlements: { ...results?.ios?.entitlements },
    };
  } finally {
    warn.mockRestore();
    log.mockRestore();
  }
}

/** Memoised per Jest module: the first call costs seconds, later calls none. */
export function introspectAppConfig(): Promise<IntrospectedConfig> {
  cached ??= introspect();
  return cached;
}
