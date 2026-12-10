import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { parseSource, syntaxErrors } from './support/parseSource';

/**
 * Issue #13 (AC5 / NFR-12): logging hygiene. We cannot statically prove a runtime
 * value is "maker content", so we lock the stronger, checkable invariant that
 * production source under `src/` makes no direct `console.*` call — matching the
 * documented code-only-logger convention (architecture §12): any future
 * diagnostic seam logs error codes/ids/versions, never pattern text, notes, or
 * transcript excerpts.
 *
 * Walk-based (the #12 idiom): every `.ts`/`.tsx` under `src/` is scanned by
 * default, so a new file cannot introduce a `console.*` call that escapes the
 * guard. Scope is `src/` only — tests and `scripts/` may log intentionally.
 */

const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');

const CONSOLE_CALL =
  /\bconsole\s*\.\s*(log|info|warn|error|debug|trace|dir|table)\b/;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const sourceFiles = walk(srcDir);

describe('logging hygiene: no console.* in src/', () => {
  it('walks a non-trivial set of source files (guard is not vacuous)', () => {
    expect(sourceFiles.length).toBeGreaterThan(30);
  });

  it('finds no direct console.* call in production source', () => {
    const offenders = sourceFiles
      .filter((file) => CONSOLE_CALL.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(repoRoot, file));

    expect(offenders).toStrictEqual([]);
  });

  it('non-tautology: the matcher trips on a synthetic offender', () => {
    // Proves the guard would catch a real console call logging maker content.
    expect(CONSOLE_CALL.test('console.log(pattern.notes)')).toBe(true);
    expect(CONSOLE_CALL.test('console.error(step.transcriptExcerpt)')).toBe(
      true,
    );
    // A benign identifier that merely contains "console" does not trip.
    expect(CONSOLE_CALL.test('const consoleLabel = "n/a";')).toBe(false);
  });
});

/*
 * Issue #111 (T4): a guard for future app-authored error messages. On both
 * platforms `expo-updates` can send a logged fatal error to Expo's update
 * service in the `Expo-Fatal-Error` header; on iOS that log also takes React
 * Native fatal errors raised during startup or within 10 s of the first screen
 * (architecture §12). A read of `src/` found no route for maker text into an
 * error message; this guard is what catches the listed forms if one is added.
 *
 * Coverage is a closed list. T4 reports, anywhere under `src/`:
 *
 * F1. `new E(msg)` or `E(msg)` where `E` is spelled `Error` or a PascalCase
 *     name ending in `Error`, and is not a class declared under `src/` with its
 *     own constructor. That includes `cause: new Error(msg)`,
 *     `Promise.reject(new Error(msg))`, `TypeError(msg)` without `new`, and an
 *     `…Error`-named class declared under `src/` with no constructor.
 *     Sample: throw new Error(`Could not save ${pattern.title}`);
 * F2. `super(msg)` in a class that extends a name ending in `Error`.
 *     Sample: class BadError extends Error { constructor(t: string) { super(t); } }
 * F3. a string literal, a template or a `+` concatenation, written directly
 *     after `throw`.
 *     Sample: throw `Could not save ${title}`;
 * F4. any `return` inside `describe` in `src/data/contracts/databaseError.ts`.
 *     Sample: function describe(title: string) { return 'Saving ' + title; }
 *
 * where `msg` (F1, F2) or the thrown or returned value (F3, F4) is an offender
 * unless it is one of:
 *   (a) a string literal, or a template with no substitutions;
 *   (b) an interpolating template whose exact source text, in that file, is
 *       listed in `REVIEWED_INTERPOLATING_MESSAGES` (a new one anywhere is red
 *       until a person reviews it; the allowlist matches the whole message in
 *       its file, not an identifier's spelling);
 *   (c) an identifier listed in `REVIEWED_MESSAGE_CONSTANTS` for that file,
 *       declared exactly once in the file, as a top-level `const` initialised
 *       with a string literal (so a shadowing local is red);
 *   (d) for F1/F2 only, `describe(…)` in `databaseError.ts` (whose returns F4
 *       checks). F3 has no (b)-(d): any thrown string with substitutions is red.
 *
 * Any other route is not claimed. Known routes it does not see: a thrown
 * variable or call (`throw title`, `throw String(title)`, `throw 'x'.concat(t)`);
 * a template behind parentheses, a conditional or `as` (``throw (`…${t}`)``);
 * an error class with no constructor whose name does not end in `Error`;
 * `describe` rewritten as an expression-bodied arrow (no `return`); a message set
 * after `super('constant')` (`this.message = …`, a `message` getter),
 * `error.message = …`, `error.name = …` or `Object.assign(error, …)`; an
 * aliased or parenthesised constructor (`const F = Error; new F(t)`,
 * `new (Error)(t)`); `throw { message: t }`; and a library error re-thrown, or
 * a library call left uncaught with maker input (`JSON.parse`, `new URL`,
 * `new RegExp`). Third-party libraries' own messages are out of scope.
 */

const REVIEWED_INTERPOLATING_MESSAGES: readonly {
  file: string;
  message: string;
  why: string;
}[] = [
  {
    file: 'src/data/sqlite/createCounterRepository.ts',
    message:
      '`Counter ${row.id} has owner kind ${row.owner_kind} without a matching owner.`',
    why: 'an app-generated UUID and the pattern | guide enum, from the counter row',
  },
  {
    file: 'src/data/sqlite/createCounterRepository.ts',
    message: '`Counter ${id} does not exist.`',
    why: 'the counter id the caller holds, an app-generated UUID',
  },
  {
    file: 'src/data/sqlite/initializeDatabase.ts',
    message:
      '`A table rebuild left ${violations.length} foreign-key violation(s).`',
    why: 'a count',
  },
  {
    file: 'src/data/seed/stitchSeedDocument.ts',
    message: "`Bundled stitch content is invalid at: ${paths.join(', ')}`",
    why: 'paths into bundled seed content',
  },
  {
    file: 'src/data/seed/patternSeedDocument.ts',
    message: "`Bundled pattern content is invalid at: ${paths.join(', ')}`",
    why: 'paths into bundled seed content',
  },
  {
    file: 'src/data/contracts/databaseError.ts',
    message:
      "`Migration to schema version ${failedVersion ?? 'unknown'} failed; the database is still at version ${schemaVersion ?? 'unknown'}.`",
    why: 'schema version numbers',
  },
  {
    file: 'src/data/contracts/databaseError.ts',
    message:
      "`The database is at schema version ${schemaVersion ?? 'unknown'}, which is newer than this app supports.`",
    why: 'a schema version number',
  },
];

const REVIEWED_MESSAGE_CONSTANTS: readonly { file: string; name: string }[] = [
  {
    file: 'src/data/sqlite/createPatternRepository.ts',
    name: 'LAST_SECTION_MESSAGE',
  },
];

const DATABASE_ERROR_FILE = 'src/data/contracts/databaseError.ts';

type ParsedFile = { fileName: string; source: ts.SourceFile };
type MessageSite = { file: string; line: number; form: string; text: string };

const ERROR_NAME = /^(?:[A-Z]\w*)?Error$/;

function calleeName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

function classExtendsError(
  node: ts.ClassDeclaration | ts.ClassExpression,
): boolean {
  return (node.heritageClauses ?? []).some(
    (clause) =>
      clause.token === ts.SyntaxKind.ExtendsKeyword &&
      clause.types.some((type) => ERROR_NAME.test(type.expression.getText())),
  );
}

function enclosingClass(
  node: ts.Node,
): ts.ClassDeclaration | ts.ClassExpression | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) {
      return current;
    }
  }
  return undefined;
}

/** Error classes declared in these files that have their own constructor. */
function errorClassesWithConstructor(
  files: readonly ParsedFile[],
): Set<string> {
  const names = new Set<string>();
  for (const { source } of files) {
    const visit = (node: ts.Node) => {
      if (
        ts.isClassDeclaration(node) &&
        node.name &&
        classExtendsError(node) &&
        node.members.some(ts.isConstructorDeclaration)
      ) {
        names.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return names;
}

/** Whether `name` is declared exactly once in `source`, as a top-level string const. */
function isFileStringConstant(source: ts.SourceFile, name: string): boolean {
  let declarations = 0;
  let topLevelStringConst = false;
  const visit = (node: ts.Node) => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isBindingElement(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      declarations += 1;
      const list = node.parent;
      topLevelStringConst =
        ts.isVariableDeclaration(node) &&
        ts.isVariableDeclarationList(list) &&
        (list.flags & ts.NodeFlags.Const) !== 0 &&
        ts.isVariableStatement(list.parent) &&
        list.parent.parent === source &&
        node.initializer !== undefined &&
        ts.isStringLiteral(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return declarations === 1 && topLevelStringConst;
}

function isLiteral(node: ts.Expression): boolean {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function isReviewedTemplate(node: ts.Expression, fileName: string): boolean {
  return (
    ts.isTemplateExpression(node) &&
    REVIEWED_INTERPOLATING_MESSAGES.some(
      (entry) => entry.file === fileName && entry.message === node.getText(),
    )
  );
}

/** (a)–(d) for an F1/F2 message argument. */
function messageAllowed(
  argument: ts.Expression | undefined,
  file: ParsedFile,
): boolean {
  if (argument === undefined || isLiteral(argument)) return true;
  if (isReviewedTemplate(argument, file.fileName)) return true;
  if (ts.isIdentifier(argument)) {
    return (
      REVIEWED_MESSAGE_CONSTANTS.some(
        (entry) => entry.file === file.fileName && entry.name === argument.text,
      ) && isFileStringConstant(file.source, argument.text)
    );
  }
  return (
    file.fileName === DATABASE_ERROR_FILE &&
    ts.isCallExpression(argument) &&
    ts.isIdentifier(argument.expression) &&
    argument.expression.text === 'describe'
  );
}

function isStringShaped(node: ts.Expression): boolean {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateExpression(node) ||
    (ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken)
  );
}

/** Every F1–F4 site in `files` whose message is not allowed. */
function errorMessageOffenders(files: readonly ParsedFile[]): MessageSite[] {
  const constructed = errorClassesWithConstructor(files);
  const offenders: MessageSite[] = [];

  for (const file of files) {
    const { fileName, source } = file;
    const report = (node: ts.Node, form: string) =>
      offenders.push({
        file: fileName,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        form,
        text: node.getText().replace(/\s+/g, ' '),
      });

    const visit = (node: ts.Node) => {
      if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
        const callee = node.expression;
        if (callee.kind === ts.SyntaxKind.SuperKeyword) {
          const owner = enclosingClass(node);
          if (
            owner !== undefined &&
            classExtendsError(owner) &&
            !messageAllowed(node.arguments?.[0], file)
          ) {
            report(node, 'F2');
          }
        } else {
          const name = calleeName(callee);
          if (
            name !== undefined &&
            ERROR_NAME.test(name) &&
            !constructed.has(name) &&
            !messageAllowed(node.arguments?.[0], file)
          ) {
            report(node, 'F1');
          }
        }
      }
      if (ts.isThrowStatement(node) && isStringShaped(node.expression)) {
        if (!isLiteral(node.expression)) report(node, 'F3');
      }
      if (
        fileName === DATABASE_ERROR_FILE &&
        ts.isFunctionDeclaration(node) &&
        node.name?.text === 'describe'
      ) {
        const checkReturns = (inner: ts.Node) => {
          if (
            ts.isReturnStatement(inner) &&
            (inner.expression === undefined ||
              !(
                isLiteral(inner.expression) ||
                isReviewedTemplate(inner.expression, fileName)
              ))
          ) {
            report(inner, 'F4');
          }
          ts.forEachChild(inner, checkReturns);
        };
        checkReturns(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return offenders;
}

function parseAll(paths: readonly string[]): ParsedFile[] {
  return paths.map((file) => ({
    fileName: path.relative(repoRoot, file),
    source: parseSource(file, readFileSync(file, 'utf8')),
  }));
}

function offendersIn(text: string, fileName = 'src/probe.ts'): string[] {
  return errorMessageOffenders([
    { fileName, source: parseSource(fileName, text) },
  ]).map((site) => site.form);
}

/** Every interpolating template in `files` that the guard accepted, as `file: text`. */
function acceptedTemplates(files: readonly ParsedFile[]): string[] {
  const found: string[] = [];
  for (const { fileName, source } of files) {
    const visit = (node: ts.Node) => {
      if (ts.isTemplateExpression(node) && isReviewedTemplate(node, fileName)) {
        found.push(`${fileName}: ${node.getText()}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

describe('T4: app-authored error messages carry no maker text (closed list F1–F4)', () => {
  const parsed = parseAll(sourceFiles);

  it('parses every walked file without syntax errors', () => {
    const broken = parsed
      .map(({ fileName, source }) => ({
        fileName,
        errors: syntaxErrors(source),
      }))
      .filter(({ errors }) => errors.length > 0);

    expect(broken).toStrictEqual([]);
  });

  it('finds no F1–F4 site in src/ whose message is outside (a)–(d)', () => {
    expect(errorMessageOffenders(parsed)).toStrictEqual([]);
  });

  it('non-vacuity: every reviewed message and constant is still found where it is listed', () => {
    // A stale entry would let a later message with the same text through.
    expect(acceptedTemplates(parsed).sort()).toStrictEqual(
      REVIEWED_INTERPOLATING_MESSAGES.map(
        (entry) => `${entry.file}: ${entry.message}`,
      ).sort(),
    );
    for (const entry of REVIEWED_MESSAGE_CONSTANTS) {
      const file = parsed.find(({ fileName }) => fileName === entry.file);
      expect(file && isFileStringConstant(file.source, entry.name)).toBe(true);
    }
    // The three error classes under src/ have constructors, so F2 reaches them.
    expect([...errorClassesWithConstructor(parsed)].sort()).toStrictEqual([
      'DatabaseError',
      'PatternSeedError',
      'StitchSeedError',
    ]);
  });

  it('non-tautology: a sample of each form is an offender', () => {
    // F1
    expect(
      offendersIn('throw new Error(`Could not save ${pattern.title}`);'),
    ).toStrictEqual(['F1']);
    expect(
      offendersIn("throw new Error('Could not save ' + pattern.title);"),
    ).toStrictEqual(['F1']);
    expect(offendersIn('throw new Error(message);')).toStrictEqual(['F1']);
    expect(offendersIn('throw TypeError(`${text}`);')).toStrictEqual(['F1']);
    expect(
      offendersIn(
        "throw new DatabaseError('migration-failed', { cause: new Error(note.body) });",
      ),
    ).toStrictEqual(['F1']);
    expect(
      offendersIn(
        'class Zz111Error extends Error {}\nthrow new Zz111Error(`Could not save ${title}`);',
      ),
    ).toStrictEqual(['F1']);
    // (b) matches the whole message in its file, not an identifier's spelling.
    expect(
      offendersIn(
        'const id = title;\nthrow new Error(`Could not save ${id}`);',
      ),
    ).toStrictEqual(['F1']);
    expect(
      offendersIn(
        'throw new Error(`Counter ${id} does not exist.`);',
        'src/data/sqlite/createPatternRepository.ts',
      ),
    ).toStrictEqual(['F1']);
    // (c) a shadowing local, or a constant listed for another file.
    expect(
      offendersIn(
        "const LAST_SECTION_MESSAGE = 'x';\nfunction f(LAST_SECTION_MESSAGE: string) { throw new Error(LAST_SECTION_MESSAGE); }",
        'src/data/sqlite/createPatternRepository.ts',
      ),
    ).toStrictEqual(['F1']);
    expect(offendersIn('throw new Error(LAST_SECTION_MESSAGE);')).toStrictEqual(
      ['F1'],
    );
    // F2
    expect(
      offendersIn(
        'class BadError extends Error { constructor(t: string) { super(`Bad ${t}`); } }',
      ),
    ).toStrictEqual(['F2']);
    expect(
      offendersIn(
        'class PassError extends Error { constructor(t: string) { super(t); } }\nthrow new PassError(pattern.title);',
      ),
    ).toStrictEqual(['F2']);
    // F3
    expect(offendersIn('throw `Could not save ${title}`;')).toStrictEqual([
      'F3',
    ]);
    expect(offendersIn("throw 'Could not save ' + title;")).toStrictEqual([
      'F3',
    ]);
    // F4
    expect(
      offendersIn(
        'function describe(title: string) { return `Saving ${title} failed`; }',
        DATABASE_ERROR_FILE,
      ),
    ).toStrictEqual(['F4']);
    expect(
      offendersIn(
        "function describe(title: string) { return 'Saving ' + title; }",
        DATABASE_ERROR_FILE,
      ),
    ).toStrictEqual(['F4']);
    expect(
      offendersIn(
        'function describe(title: string) { return title; }',
        DATABASE_ERROR_FILE,
      ),
    ).toStrictEqual(['F4']);
    // `describe` outside databaseError.ts is just an unlisted call.
    expect(
      offendersIn('throw new Error(describe(code, details));'),
    ).toStrictEqual(['F1']);
  });

  it('non-tautology: allowed messages pass', () => {
    expect(
      offendersIn(
        "throw new DatabaseError('migration-failed', { schemaVersion: 2 });",
      ),
    ).toStrictEqual([]);
    expect(
      offendersIn("throw new Error('A constant message.');"),
    ).toStrictEqual([]);
    expect(offendersIn("throw 'A constant string';")).toStrictEqual([]);
    expect(
      offendersIn(
        'throw new Error(`Counter ${id} does not exist.`);',
        'src/data/sqlite/createCounterRepository.ts',
      ),
    ).toStrictEqual([]);
    expect(
      offendersIn(
        "const LAST_SECTION_MESSAGE = 'x';\nthrow new Error(LAST_SECTION_MESSAGE);",
        'src/data/sqlite/createPatternRepository.ts',
      ),
    ).toStrictEqual([]);
    // A re-throw of a caught value is not a string form.
    expect(
      offendersIn('try { f(); } catch (error) { throw error; }'),
    ).toStrictEqual([]);
    // A state setter whose name ends in `Error` is not an error constructor.
    expect(offendersIn('setError(result.message);')).toStrictEqual([]);
  });
});
