import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  backupServiceOver,
  backupText,
  libraryDump,
  seededDatabase,
} from './support/backupFixtures';

/**
 * Issue #123, owner decision Q8 (a): the real-sample slot.
 *
 * Every other backup fixture is written by this repository's own code, so it
 * cannot show that a file a real phone wrote restores. Fix loop 1: the sample
 * is the iPhone's own backup of its throwaway library (device script step 1 in
 * `docs/runbooks/deferred-smokes/123-issue-123.md`, asked as step 7), so no
 * phone is cleared to make it. The owner's Q8 answer named Android; the change
 * is put to the owner. It is committed at `REAL_SAMPLE`. The repository is
 * public: the sample must hold nothing private.
 *
 * Until it is committed, this case is skipped with its reason in the title, so
 * the gap is printed on every run instead of passing silently.
 */
const REAL_SAMPLE = path.join(
  __dirname,
  'fixtures',
  'backup',
  'iphone-1.0.0-sample.json',
);

const supplied = existsSync(REAL_SAMPLE);

describe('the real phone sample (issue #123 Q8)', () => {
  (supplied ? it : it.skip)(
    supplied
      ? 'restores, and backs up again to the same data'
      : 'SKIPPED until the owner commits tests/fixtures/backup/iphone-1.0.0-sample.json, the iPhone’s own backup from device step 1 (issue #123 Q8 a)',
    async () => {
      const text = readFileSync(REAL_SAMPLE, 'utf8');
      const target = seededDatabase();
      const service = backupServiceOver(target.connection);

      const prepared = await service.prepareRestore(text);
      if (!prepared.ok) throw new Error(`refused: ${prepared.reason}`);
      expect(service.commitRestore(prepared.staged).ok).toBe(true);

      const again = seededDatabase();
      const second = backupServiceOver(again.connection);
      const reprepared = await second.prepareRestore(
        await backupText(target.connection),
      );
      if (!reprepared.ok) throw new Error(`refused: ${reprepared.reason}`);
      expect(second.commitRestore(reprepared.staged).ok).toBe(true);
      expect(libraryDump(again.connection)).toStrictEqual(
        libraryDump(target.connection),
      );
    },
  );

  it('the device check’s refusal file is refused as not a backup, and changes nothing', async () => {
    const text = readFileSync(
      path.join(__dirname, 'fixtures', 'backup', 'not-a-backup.json'),
      'utf8',
    );
    const target = seededDatabase();
    const before = libraryDump(target.connection);
    expect(await backupServiceOver(target.connection).prepareRestore(text)).toStrictEqual({
      ok: false,
      reason: 'not-a-backup',
    });
    expect(libraryDump(target.connection)).toStrictEqual(before);
  });

  it('the slot is a path under tests/fixtures/backup', () => {
    expect(path.relative(__dirname, REAL_SAMPLE)).toBe(
      path.join('fixtures', 'backup', 'iphone-1.0.0-sample.json'),
    );
  });
});
