# MellowMaker

A bright, offline-first crochet companion for iOS and Android, built with React Native and Expo. Look up stitches, work through patterns row by row with a built-in counter, and turn YouTube tutorials into step-by-step guides.

## Features

- **Stitch dictionary:** a searchable catalogue of 12 core stitches with abbreviations and step-by-step instructions. Search by name or by the abbreviation patterns use.
- **Pattern library and viewer:** 6 starter patterns plus your own. Each pattern breaks into steps you tick off, with a row and stitch counter built into the viewer.
- **Paste a pattern:** paste a whole written pattern, such as one a chat assistant wrote, and MellowMaker splits it into a title, notes, sections and steps for you to check and correct before saving it.
- **YouTube guide importer:** paste a YouTube link (watch, share, Shorts, embed or live), and MellowMaker fetches the title and thumbnail and plays the video in YouTube's official player. You add the timestamps and steps yourself, by typing or pasting. Tapping a step seeks the video. A guide can be saved as a pattern.
- **Back up or restore:** save your whole library, progress and counters included, as a file in a folder you pick, and restore it on this phone or another one. A restore replaces everything on the phone after a confirmation that shows both sides' counts.
- **Offline by design:** patterns, guides and the dictionary live in a local SQLite database, so everything works without a connection.
- **Playful and accessible:** chunky rounded design, with a colour system where anything that must be read meets contrast requirements, and a Maestro accessibility test flow.

## Privacy by design

The importer never fetches transcripts, captions, chapters or descriptions. It only reads the public title and thumbnail, and keeps the text you paste in as steps. A pasted pattern is read on your phone, with no network and no AI model, and only the parts you keep are saved; the pasted text itself is not stored. The app's own code sends none of your patterns, notes, progress or pasted text off the device: `tests/offlineColdStart.test.tsx` and `tests/youtubeOembedGateway.test.ts` pin this. MellowMaker leaves your phone's own backup switched on for its data. If you use iCloud Backup or a computer backup on iPhone, or Google's backup on Android, the phone can copy the app's data, your patterns, notes and progress among it, into your own Apple or Google account or onto your own computer, and may put it back when you reinstall the app or move to a new phone. That is the phone acting on your settings or on a backup you make, not the app sending anything. This rests on the app's generated Android settings (pinned by `tests/easConfig.test.ts`), a read of its database library, and Apple's and Google's published documentation; architecture §12 says which part rests on which. This project has not watched a backup or restore happen on a real phone.

**A backup is a file you save yourself.** Back up or restore writes your library to a file in a folder you pick with the phone's own folder picker, and reads one you pick with its file picker. The backup screen makes no network request (`tests/offlineColdStart.test.tsx` O1 and O2), and the file isn't encrypted: anyone with it can read your patterns, notes and progress. If the folder you pick is synced, such as iCloud Drive, that service may copy the file under your settings, as it would any file there; that is the service's behaviour, not checked here. The app asks for no storage or files permission on Android and no file access or iCloud entitlement on iPhone (`tests/permissionSurface.test.ts` T6 and T7). A file that is damaged, cut short, edited without its check being recomputed, from a newer version or not a backup is refused and changes nothing (`tests/backupService.test.ts`, `tests/backupProperties.test.ts`); the check is not a signature, so someone who recomputes it can make an edited file that restores. "Edited" means a value changed: the check is worked out from the file's content after it is read, not from its exact characters, so a file that was only re-indented, compacted or given other line endings restores the same library as the original (`tests/backupService.test.ts`, "fix loop 2"). A library whose backup would be larger than 16 MiB can't be backed up yet: Back up now says "Something in your library can't be backed up yet." and saves no file. On iPhone, restoring leaves a copy of the picked file inside the app's own storage. The pickers' behaviour on a phone was read from `expo-file-system`'s source; it has not yet been watched on a real phone ([`docs/runbooks/deferred-smokes/123-issue-123.md`](docs/runbooks/deferred-smokes/123-issue-123.md)).

**The update check.** An installed build (not Expo Go) asks Expo's update service whether a newer version of the app's own code exists. It asks each time the app starts, and again straight after a crash during startup or within 10 seconds of the first screen, because the update library's error recovery checks for a fix. The app does not wait for the answer at start (pinned by `tests/easConfig.test.ts`). If the check fails or the phone is offline, it runs the code already on the phone. The request sends:

- the platform name (`android` or `ios`) and the app's runtime version (`1.0.0`);
- the update channel the build listens on;
- the ids of the installed, built-in and recently failed code bundles;
- a random install id. It is created on the first check and kept on the phone until the app is uninstalled or its data is cleared, so Expo can recognise the same install across launches. On Android the app allows the operating system's backup, so the id is in data a backup may include; whether a restore brings it back is up to the platform;
- if a fatal error was logged since the last check, up to 1,024 characters of it, sent once. On Android this can only be the update library's own startup failure. On iPhone it can also be the app's crash text, which can name app components, from a crash during startup or within 10 seconds of the first screen. Because of the error-recovery check, that text can leave the phone in the same session as the crash (read from the library's code, not observed);
- what the phone's network library adds on its own. On iPhone that is a `User-Agent` naming the app, its build version and the system's network-stack and kernel versions (which track the iOS version), your preferred languages and regions (`Accept-Language`), compression and connection headers, and any cookie Expo's service has set. On Android it is a `User-Agent` of the form `okhttp/<version>` and host and connection headers; no cookies are sent (read from the network library's upstream source, not the installed copy). On both, a repeat request for something cached can carry a cache tag from the earlier response.

Downloading an update fetches each file with the same install id, bundle ids and network-library headers. Like any connection, the requests show your IP address to the service.

**Error text.** A read of the app's code found no way for your pattern text to reach an error message. `tests/loggingHygiene.test.ts` catches the usual ways one could be added later. Architecture §12 lists the forms it catches and names routes it does not. Error messages raised inside third-party libraries have not been checked.

**Not established by this project:** what Expo records and how long it keeps it; the exact bytes a real iPhone or Android phone sends (the iPhone's added headers were observed on a Mac's equivalent network stack, and Android's were read from its network library's source); the exact form of the channel header; what Expo's service asks the app to send back; whether it sets cookies; and which host serves the update files. [Architecture §12](docs/architecture.md#12-error-handling-and-observability) lists every item with the evidence for it.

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

`app.json` links to the maintainer's Expo project (`owner`, `extra.eas.projectId` and `updates.url`). `eas build` and `eas update` from an unmodified copy act on that project, so they need an Expo login with access to it. eas-cli fetches the project by its id and stops if the project's owner or slug differs from `owner` or `slug` in `app.json` (`eas-cli` `getProjectIdAsync.js`); it does not compare them with the logged-in account. What someone without access sees is decided by Expo's service and is not established here. To build your own copy, remove those three settings, then run `eas init` and `eas update:configure`. Run both: without `updates.url` the generated configuration switches over-the-air updates off (`@expo/config-plugins` `build/utils/Updates.js`, `getUpdatesEnabled`; measured on `main` before #111), and this project has not established that eas-cli warns about it.

## Docs

[Vision](docs/vision.md) · [Architecture](docs/architecture.md) · [PRD 0](docs/prd0.md) · [Content provenance](docs/content-provenance.md) · [Runbooks](docs/runbooks/)
