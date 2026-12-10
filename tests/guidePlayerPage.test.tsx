import { render } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Linking, Platform } from 'react-native';

import { GuideVideoPlayer } from '@/features/guides/presentation/GuideVideoPlayer';
import { useGuidePlayer } from '@/features/guides/presentation/useGuidePlayer';

/**
 * Issue #133: the guide player's page is built into the app.
 *
 * Every other suite gets the shared `react-native-youtube-iframe` stub
 * (`tests/setup.ts`). This one runs the **installed** library
 * (`lib/commonjs/`, the build Metro bundles: its `package.json` `main`) and
 * stubs only `react-native-webview`, recording the props the library hands to
 * the web view. A thin wrapper records the props the app hands to the library.
 * So the page's source, its HTML and the navigation filter below are the ones
 * the app ships with, and a library upgrade that changes any of them fails here
 * (the #94 guard).
 *
 * What this cannot show: that a phone's web view loads the page, that YouTube
 * plays a video under the base address, or which URL WebKit reports for the
 * first load of an HTML string (both `about:blank` and the base address are
 * allowed, T3). Those are device steps (`docs/runbooks/deferred-smokes/133-issue-133.md`).
 */

// Replaces the shared stub for this file: records the props the app passes to
// `<YoutubePlayer>`, then renders the real library. Factories may only close over `mock`-prefixed names, so the record
// lives on the mocked module and the test reads it back with `jest.requireMock`.
jest.mock('react-native-youtube-iframe', () => {
  const mockReact: typeof import('react') = jest.requireActual('react');
  const actual = jest.requireActual('react-native-youtube-iframe');
  const recorded: Record<string, unknown>[] = [];
  const Recording = mockReact.forwardRef(function Recording(
    props: Record<string, unknown>,
    ref: unknown,
  ) {
    recorded.push(props);
    return mockReact.createElement(actual.default, { ...props, ref });
  });

  return { __esModule: true, default: Recording, __recorded: recorded };
});

// The web view itself cannot run in Jest. This stub records every prop set the
// library renders it with and renders nothing.
jest.mock('react-native-webview', () => {
  const mockReact: typeof import('react') = jest.requireActual('react');
  const recorded: Record<string, unknown>[] = [];
  const WebView = mockReact.forwardRef(function WebView(
    props: Record<string, unknown>,
    ref: unknown,
  ) {
    recorded.push(props);
    mockReact.useImperativeHandle(ref as never, () => ({
      injectJavaScript: () => {},
      postMessage: () => {},
    }));
    return null;
  });

  return { __esModule: true, WebView, default: WebView, __recorded: recorded };
});

const VIDEO_ID = 'dQw4w9WgXcQ';

type Request = { url: string; mainDocumentURL?: string; isTopFrame?: boolean };

const appJson = JSON.parse(
  readFileSync(path.resolve(__dirname, '..', 'app.json'), 'utf8'),
) as { expo: { ios: { bundleIdentifier: string }; android: { package: string } } };

function playerProps(): Record<string, unknown>[] {
  return (
    jest.requireMock('react-native-youtube-iframe') as {
      __recorded: Record<string, unknown>[];
    }
  ).__recorded;
}

function webViewProps(): Record<string, unknown>[] {
  return (
    jest.requireMock('react-native-webview') as {
      __recorded: Record<string, unknown>[];
    }
  ).__recorded;
}

function lastOf<T>(items: readonly T[]): T {
  const last = items.at(-1);
  if (last === undefined) {
    throw new Error('nothing was rendered');
  }
  return last;
}

function Harness() {
  const player = useGuidePlayer(VIDEO_ID);

  return (
    <GuideVideoPlayer
      player={player}
      sourceUrl={`https://www.youtube.com/watch?v=${VIDEO_ID}`}
      videoId={VIDEO_ID}
    />
  );
}

/** Every string reachable from a value, through arrays and plain objects. */
function stringsIn(value: unknown, seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) {
    return [];
  }
  seen.add(value);

  return Object.values(value as Record<string, unknown>).flatMap((member) =>
    stringsIn(member, seen),
  );
}

beforeEach(() => {
  playerProps().length = 0;
  webViewProps().length = 0;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the guide player page (issue #133)', () => {
  it('T1: the app asks for the in-app page with the base address built from the app id', async () => {
    await render(<Harness />);

    const props = lastOf(playerProps());
    const fromIos = `https://${appJson.expo.ios.bundleIdentifier}`;
    const fromAndroid = `https://${appJson.expo.android.package}`;

    expect(props.useLocalHTML).toBe(true);
    expect(props.baseUrlOverride).toBe(fromIos);
    expect(props.baseUrlOverride).toBe(fromAndroid);
  });

  it('T2: the installed library hands the web view the in-app page, whose one address is YouTube\'s IFrame API', async () => {
    await render(<Harness />);

    const props = lastOf(webViewProps());
    const source = props.source as Record<string, unknown>;

    expect(Object.keys(source).sort()).toStrictEqual(['baseUrl', 'html']);
    expect(source.uri).toBeUndefined();
    expect(source.baseUrl).toBe('https://com.ciaranslow.mellowmaker');

    const html = source.html as string;
    expect(html.match(/https?:\/\/[^\s"'`<>)]+/g)).toStrictEqual([
      'https://www.youtube.com/iframe_api',
    ]);
    expect(html).toContain(`videoId: '${VIDEO_ID}'`);

    const everyString = webViewProps().flatMap((each) => stringsIn(each));
    expect(everyString.filter((text) => /lonelycpp|github\.io/.test(text))).toStrictEqual([]);
  });

  describe('T3: the navigation filter under the app\'s props', () => {
    async function filter(): Promise<(request: Request) => boolean> {
      await render(<Harness />);
      return lastOf(webViewProps()).onShouldStartLoadWithRequest as (
        request: Request,
      ) => boolean;
    }

    it('iOS: allows the first load and YouTube\'s embed inside the page, refuses the hosted page, hands a YouTube link to the OS', async () => {
      const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
      const allows = await filter();

      expect(Platform.OS).toBe('ios');
      expect(allows({ url: 'about:blank' })).toBe(true);
      expect(allows({ url: 'https://com.ciaranslow.mellowmaker/' })).toBe(true);
      expect(
        allows({
          url: 'https://www.youtube.com/embed/x',
          mainDocumentURL: 'https://com.ciaranslow.mellowmaker/',
          isTopFrame: false,
        }),
      ).toBe(true);
      expect(
        allows({
          url: 'https://lonelycpp.github.io/react-native-youtube-iframe/iframe_v2.html',
        }),
      ).toBe(false);
      expect(openURL).not.toHaveBeenCalled();

      expect(allows({ url: 'https://www.youtube.com/watch?v=x', isTopFrame: true })).toBe(false);
      expect(openURL).toHaveBeenCalledTimes(1);
      expect(openURL).toHaveBeenCalledWith('https://www.youtube.com/watch?v=x');
    });

    it('Android: allows the base address and refuses the hosted page', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      const allows = await filter();

      expect(allows({ url: 'https://com.ciaranslow.mellowmaker/' })).toBe(true);
      expect(
        allows({
          url: 'https://lonelycpp.github.io/react-native-youtube-iframe/iframe_v2.html',
        }),
      ).toBe(false);
    });
  });
});
