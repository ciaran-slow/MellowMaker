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
 * Issue #111 (T4): app-authored error messages carry no maker text. On iOS a
 * fatal error raised during startup, or within 10 s of the first screen, is
 * sent once to Expo's update service in the `Expo-Fatal-Error` header
 * (architecture §12). This guard is what keeps the README's "the app's own
 * error messages contain no pattern text" true as code is added.
 *
 * Carriers: `new X(…)` and `X(…)` where `X` is a PascalCase name ending in
 * `Error` (so `TypeError(…)` without `new`, and `cause: new Error(…)`, are
 * covered; `setError(…)` state setters are not error constructors), and
 * `super(…)` inside a class that extends an `…Error` class. A call to an error
 * class declared under `src/` is checked at that class's `super(…)` instead,
 * because its first argument is not its message.
 *
 * The message argument must be one of: (a) a string or a template with no
 * substitutions; (b) a template whose every `${…}` is in
 * `ALLOWED_INTERPOLATIONS`; (c) an identifier in `ALLOWED_MESSAGE_CONSTANTS`;
 * (d) `describe(…)` in `src/data/contracts/databaseError.ts`, whose returned
 * templates may interpolate only `DESCRIBE_INTERPOLATIONS`. Adding to a list is
 * the review point: each entry below says why it cannot hold maker text.
 *
 * Third-party error messages (React, expo-router, Reanimated, WebView) are not
 * covered and not established; the docs say so.
 */

const ALLOWED_INTERPOLATIONS = [
  'row.id', // createCounterRepository: an app-generated UUID
  'row.owner_kind', // createCounterRepository: the 'pattern' | 'guide' enum
  'id', // createCounterRepository: an app-generated UUID
  'violations.length', // initializeDatabase: a count
  "paths.join(', ')", // stitch/pattern seed documents: paths into bundled seed content
];

const ALLOWED_MESSAGE_CONSTANTS = ['LAST_SECTION_MESSAGE'];

const DATABASE_ERROR_FILE = path.join('src', 'data', 'contracts', 'databaseError.ts');
const DESCRIBE_INTERPOLATIONS = [
  "failedVersion ?? 'unknown'",
  "schemaVersion ?? 'unknown'",
];

type MessageSite = { file: string; line: number; text: string };

const ERROR_NAME = /^(?:[A-Z]\w*)?Error$/;

function calleeName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

function templateSpans(node: ts.TemplateExpression): string[] {
  return node.templateSpans.map((span) => span.expression.getText());
}

/** Whether one error message argument is allowed in `fileName`. */
function messageAllowed(
  argument: ts.Expression | undefined,
  fileName: string,
): boolean {
  if (argument === undefined) return true;
  if (
    ts.isStringLiteral(argument) ||
    ts.isNoSubstitutionTemplateLiteral(argument)
  ) {
    return true;
  }
  if (ts.isTemplateExpression(argument)) {
    return templateSpans(argument).every((span) =>
      ALLOWED_INTERPOLATIONS.includes(span),
    );
  }
  if (ts.isIdentifier(argument)) {
    return ALLOWED_MESSAGE_CONSTANTS.includes(argument.text);
  }
  return (
    fileName === DATABASE_ERROR_FILE &&
    ts.isCallExpression(argument) &&
    ts.isIdentifier(argument.expression) &&
    argument.expression.text === 'describe'
  );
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

/** Whether `node` (a `super(…)` call) sits in a class extending an error class. */
function extendsError(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) {
      return classExtendsError(current);
    }
  }
  return false;
}

/** Names of error classes declared in these sources. */
function declaredErrorClasses(files: readonly ts.SourceFile[]): Set<string> {
  const names = new Set<string>();
  for (const file of files) {
    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name && classExtendsError(node)) {
        names.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return names;
}

/** Every error-message site in `files` whose message is not allowed. */
function errorMessageOffenders(
  files: readonly { fileName: string; source: ts.SourceFile }[],
): MessageSite[] {
  const appErrors = declaredErrorClasses(files.map((file) => file.source));
  const offenders: MessageSite[] = [];

  for (const { fileName, source } of files) {
    const report = (node: ts.Node) =>
      offenders.push({
        file: fileName,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        text: node.getText().replace(/\s+/g, ' '),
      });

    const visit = (node: ts.Node) => {
      if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
        const callee = node.expression;
        if (callee.kind === ts.SyntaxKind.SuperKeyword) {
          if (extendsError(node) && !messageAllowed(node.arguments?.[0], fileName)) {
            report(node);
          }
        } else {
          const name = calleeName(callee);
          if (
            name !== undefined &&
            ERROR_NAME.test(name) &&
            !appErrors.has(name) &&
            !messageAllowed(node.arguments?.[0], fileName)
          ) {
            report(node);
          }
        }
      }
      if (
        fileName === DATABASE_ERROR_FILE &&
        ts.isFunctionDeclaration(node) &&
        node.name?.text === 'describe'
      ) {
        const checkTemplates = (inner: ts.Node) => {
          if (
            ts.isTemplateExpression(inner) &&
            !templateSpans(inner).every((span) =>
              DESCRIBE_INTERPOLATIONS.includes(span),
            )
          ) {
            report(inner);
          }
          ts.forEachChild(inner, checkTemplates);
        };
        checkTemplates(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return offenders;
}

function parseAll(paths: readonly string[]) {
  return paths.map((file) => {
    const fileName = path.relative(repoRoot, file);
    const source = parseSource(file, readFileSync(file, 'utf8'));
    return { fileName, source };
  });
}

function offendersIn(text: string, fileName = 'src/probe.ts'): string[] {
  return errorMessageOffenders([
    { fileName, source: parseSource(fileName, text) },
  ]).map((site) => site.text);
}

/** Every site whose message interpolates something, as `file:text`. */
function interpolatingSites(
  files: readonly { fileName: string; source: ts.SourceFile }[],
): string[] {
  const sites: string[] = [];
  for (const { fileName, source } of files) {
    const visit = (node: ts.Node) => {
      if (
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        node.arguments?.[0] !== undefined &&
        ts.isTemplateExpression(node.arguments[0]) &&
        (node.expression.kind === ts.SyntaxKind.SuperKeyword ||
          ERROR_NAME.test(calleeName(node.expression) ?? ''))
      ) {
        sites.push(path.basename(fileName));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return sites;
}

describe('T4: app-authored error messages carry no maker text', () => {
  const parsed = parseAll(sourceFiles);

  it('parses every walked file without syntax errors', () => {
    const broken = parsed
      .map(({ fileName, source }) => ({ fileName, errors: syntaxErrors(source) }))
      .filter(({ errors }) => errors.length > 0);

    expect(broken).toStrictEqual([]);
  });

  it('finds no error message in src/ that interpolates anything outside the allowlist', () => {
    expect(errorMessageOffenders(parsed)).toStrictEqual([]);
  });

  it('non-vacuity: the walk reaches the interpolating sites the allowlist names', () => {
    expect(interpolatingSites(parsed)).toStrictEqual(
      expect.arrayContaining([
        'createCounterRepository.ts',
        'initializeDatabase.ts',
        'stitchSeedDocument.ts',
        'patternSeedDocument.ts',
      ]),
    );
  });

  it('non-tautology: each carrier with maker text is an offender', () => {
    expect(
      offendersIn('throw new Error(`Could not save ${pattern.title}`);'),
    ).toHaveLength(1);
    expect(
      offendersIn(
        'class BadError extends Error { constructor(input: string) { super(`Bad ${input}`); } }',
      ),
    ).toHaveLength(1);
    expect(offendersIn('throw new Error(message);')).toHaveLength(1);
    expect(offendersIn('throw TypeError(`${text}`);')).toHaveLength(1);
    expect(
      offendersIn("throw new Error('Could not save ' + pattern.title);"),
    ).toHaveLength(1);
    expect(
      offendersIn(
        "throw new DatabaseError('migration-failed', { cause: new Error(note.body) });",
      ),
    ).toHaveLength(1);
    // A subclass that passes its argument straight through is caught at `super`.
    expect(
      offendersIn(
        'class PassError extends Error { constructor(text: string) { super(text); } }\nthrow new PassError(pattern.title);',
      ),
    ).toHaveLength(1);
    // `describe` is allowed only in the database error file, and only with its
    // listed interpolations.
    expect(offendersIn('throw new Error(describe(code, details));')).toHaveLength(1);
    expect(
      offendersIn(
        'function describe(title: string) { return `Saving ${title} failed`; }',
        DATABASE_ERROR_FILE,
      ),
    ).toHaveLength(1);
  });

  it('non-tautology: allowed messages pass', () => {
    expect(
      offendersIn(
        "throw new DatabaseError('migration-failed', { schemaVersion: 2 });",
      ),
    ).toStrictEqual([]);
    expect(offendersIn("throw new Error('A constant message.');")).toStrictEqual([]);
    expect(offendersIn('throw new Error(`Counter ${id} does not exist.`);')).toStrictEqual([]);
    expect(offendersIn('throw new Error(LAST_SECTION_MESSAGE);')).toStrictEqual([]);
    // A state setter whose name ends in `Error` is not an error constructor.
    expect(offendersIn('setError(result.message);')).toStrictEqual([]);
  });
});
