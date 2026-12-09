# MellowMaker

A bright, offline-first crochet companion for iOS and Android, built with React Native and Expo. Look up stitches, work through patterns row by row with a built-in counter, and turn YouTube tutorials into step-by-step guides.

## Features

- **Stitch dictionary:** a searchable catalogue of 12 core stitches with abbreviations and step-by-step instructions. Search by name or by the abbreviation patterns use.
- **Pattern library and viewer:** 6 starter patterns plus your own. Each pattern breaks into steps you tick off, with a row and stitch counter built into the viewer.
- **Paste a pattern:** paste a whole written pattern, such as one a chat assistant wrote, and MellowMaker splits it into a title, notes, sections and steps for you to check and correct before saving it.
- **YouTube guide importer:** paste a YouTube link (watch, share, Shorts, embed or live), and MellowMaker fetches the title and thumbnail and plays the video in YouTube's official player. You add the timestamps and steps yourself, by typing or pasting. Tapping a step seeks the video. A guide can be saved as a pattern.
- **Offline by design:** patterns, guides and the dictionary live in a local SQLite database, so everything works without a connection.
- **Playful and accessible:** chunky rounded design, with a colour system where anything that must be read meets contrast requirements, and a Maestro accessibility test flow.

## Privacy by design

The importer never fetches transcripts, captions, chapters or descriptions. It only reads the public title and thumbnail, and keeps the text you paste in as steps. A pasted pattern is read on your phone, with no network and no AI model, and only the parts you keep are saved; the pasted text itself is not stored. None of your patterns, notes, progress or pasted text is sent off the device; `tests/offlineColdStart.test.tsx`, `tests/youtubeOembedGateway.test.ts` and `tests/loggingHygiene.test.ts` pin this for the app's own code.

**The update check.** Each time an installed build starts (not Expo Go), it asks Expo's update service whether a newer version of the app's own code exists. The app does not wait for the answer (pinned by `tests/easConfig.test.ts`), and if the check fails or the phone is offline it runs the code already on the phone. That request sends:

- the platform name (`android` or `ios`) and the app's runtime version (`1.0.0`);
- the update channel the build listens on;
- the ids of the installed, built-in and recently failed code bundles;
- a random install id. It is created on the first check and kept on the phone until the app is uninstalled or its data is cleared, so Expo can recognise the same install across launches;
- on iPhone only, if the app crashed while starting or within 10 seconds of its first screen, up to 1,024 characters of that error message, sent once. The app's own error messages contain no pattern text (pinned by `tests/loggingHygiene.test.ts`); messages raised inside third-party libraries have not been checked.

Downloading an update fetches each file with the same install id and bundle ids. Like any connection, the requests show your IP address to the service. What Expo records and how long it keeps it is not established by this project, and neither is the exact form of the channel header, any headers Expo's service asks the app to send back, the User-Agent, or whether a phone backup carries the install id to a new phone. [Architecture §12](docs/architecture.md#12-error-handling-and-observability) lists every item with the library source file it was read from.

## Status

A working MVP, not yet released.

- The core features above are built and covered by tests.
- The bundled content is original text written for this repo (see [`docs/content-provenance.md`](docs/content-provenance.md)), kept small on purpose: 12 stitches and 6 patterns.
- App Store and Google Play builds with EAS are planned but not configured yet.
- No screenshots or demo yet.

## Tech stack

| Layer | Tools |
|---|---|
| App | React Native, Expo (Expo Router), TypeScript |
| Styling | NativeWind (Tailwind), React Native Reanimated, react-native-svg |
| Data | expo-sqlite (offline-first) |
| Video | YouTube IFrame player via react-native-youtube-iframe and WebView |
| Testing | Jest, Maestro end-to-end flows |
| CI | GitHub Actions: lint (including architecture-boundary checks), typecheck, tests |

## How it was built

Built with Claude Code agents under a documented workflow: a vision and PRD, issue-per-change delivery, scripted checks for architecture boundaries and content provenance, and a smoke-test runbook for each feature. See [`docs/`](docs/) and [`docs/runbooks/`](docs/runbooks/).

## Running it locally

Requires Node 22.13+ or 24+.

```sh
npm install
npm start          # then open on a simulator or device with Expo
```

### Scripts

| Command | Purpose |
|---|---|
| `npm test` | Unit and integration tests (Jest) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint plus architecture-boundary checks |
| `npm run check:provenance` | Check bundled content provenance |
| `npm run test:smoke:<flow>` | Maestro end-to-end flows (dictionary, patterns, counter, guides, offline, accessibility and more). Set `APP_ID` to your installed build. |

## Sharing a test build

Friends and family can install an Android APK from a link, with no Play Store account, and then receive JS and UI fixes over the air.

```sh
eas login
eas build --profile preview --platform android   # prints an install link and QR code
eas update --branch preview --message "What changed"
```

`app.json` already links this repository to its Expo project, so there is no `eas init` step.

An update reaches a phone on the second launch after it is published: the first launch downloads it, the next one runs it. An update can only change JavaScript and assets. Adding or upgrading a native module needs a new build, and `version` in `app.json` must be bumped first so older installs do not receive code they cannot run.

### From a clean clone or a fork

`npm start`, the tests, typecheck and lint need no Expo account and none of the settings below.

`app.json` links to the maintainer's Expo project (`owner`, `extra.eas.projectId` and `updates.url`). So `eas build` and `eas update` work only for members of that Expo account; for anyone else, eas-cli checks the project id and owner against the Expo account and stops with an error (`eas-cli` `getProjectIdAsync.js`). To build your own copy, remove those three settings, then run `eas init` and `eas update:configure`. Run both: without `updates.url` the generated configuration switches over-the-air updates off (`@expo/config-plugins` `build/utils/Updates.js`, `getUpdatesEnabled`; measured on `main` before #111), and this project has not established that eas-cli warns about it.

## Docs

[Vision](docs/vision.md) · [Architecture](docs/architecture.md) · [PRD 0](docs/prd0.md) · [Content provenance](docs/content-provenance.md) · [Runbooks](docs/runbooks/)
