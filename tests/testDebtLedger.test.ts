import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Issue #98 retro. `docs/runbooks/test-debt.md` is merged with git's `union`
 * driver (`.gitattributes`): every open PR that appends a row conflicted at the
 * table's end, and every hand resolution this week kept both sets of rows. A
 * union keeps every line from both sides, so if two branches change the *same*
 * row (one marks it Done, the other edits it), it keeps both versions without a
 * conflict. This test is what turns that into a failure.
 *
 * Reported, each with a sample below: a table row whose cell count is not the
 * header's; two rows with the same "First seen" and "Uncovered contract" cells;
 * a leftover conflict marker. Any other damage a union could do (two versions
 * of a prose line outside the table) is not claimed.
 */

const LEDGER = path.join(__dirname, '../docs/runbooks/test-debt.md');

/** Cells of a markdown table row; an escaped `\|` stays inside its cell. */
function cells(row: string): string[] {
  return row
    .replace(/\\\|/g, '\u0000')
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.replace(/\u0000/g, '\\|').trim());
}

function ledgerProblems(markdown: string): string[] {
  const problems: string[] = [];
  const lines = markdown.split('\n');
  const header = lines.findIndex((line) => line.startsWith('| First seen |'));
  if (header === -1) {
    return ['no "| First seen |" table header'];
  }
  const width = cells(lines[header] ?? '').length;
  const seen = new Map<string, number>();

  lines.forEach((line, index) => {
    if (/^(<<<<<<<|=======|>>>>>>>)( |$)/.test(line)) {
      problems.push(`line ${index + 1}: conflict marker`);
    }
    if (index <= header + 1 || !line.startsWith('|')) {
      return;
    }
    const row = cells(line);
    if (row.length !== width) {
      problems.push(`line ${index + 1}: ${row.length} cells, the header has ${width}`);
      return;
    }
    const key = `${row[0]} :: ${row[2]}`;
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      problems.push(
        `lines ${earlier} and ${index + 1}: the same row twice (a union merge kept two versions?)`,
      );
    }
    seen.set(key, index + 1);
  });

  return problems;
}

const SAMPLE = [
  '| First seen | Also hit by | Uncovered contract | Where a test belongs | Status |',
  '|---|---|---|---|---|',
  '| #1 (PR #2) | — | A contract with a `a \\| b` pipe | `tests/a.test.ts` | Open |',
].join('\n');

describe('docs/runbooks/test-debt.md survives a union merge', () => {
  it('has one version of every row, each with the header’s cells, and no conflict marker', () => {
    expect(ledgerProblems(readFileSync(LEDGER, 'utf8'))).toStrictEqual([]);
  });

  it('is merged with the union driver', () => {
    const attributes = readFileSync(path.join(__dirname, '../.gitattributes'), 'utf8');

    expect(attributes).toMatch(/^docs\/runbooks\/test-debt\.md merge=union$/m);
  });

  describe('reports each listed form (non-tautology)', () => {
    it('accepts the clean sample', () => {
      expect(ledgerProblems(SAMPLE)).toStrictEqual([]);
    });

    it('two versions of one row, as a union keeps them', () => {
      const merged = `${SAMPLE}\n${SAMPLE.split('\n')[2]?.replace('Open', 'Done') ?? ''}`;

      expect(ledgerProblems(merged)).toStrictEqual([
        'lines 3 and 4: the same row twice (a union merge kept two versions?)',
      ]);
    });

    it('a row with a cell too few', () => {
      expect(ledgerProblems(`${SAMPLE}\n| #3 | — | contract | Open |`)).toStrictEqual([
        'line 4: 4 cells, the header has 5',
      ]);
    });

    it('a leftover conflict marker', () => {
      expect(ledgerProblems(`${SAMPLE}\n<<<<<<< HEAD`)).toStrictEqual([
        'line 4: conflict marker',
      ]);
    });
  });
});
