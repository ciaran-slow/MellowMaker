import ts from 'typescript';

type ParsedSource = ts.SourceFile & {
  /** Set by the parser on every source file; internal to `typescript`. */
  readonly parseDiagnostics?: readonly ts.DiagnosticWithLocation[];
};

/**
 * Parses one file for a source-walk guard, as the file's own extension says:
 * `.tsx` as TSX, anything else as TS. Parsing a `.ts` file as TSX misreads a
 * generic arrow function (`<Value>(value: Value) => { … }`) or an angle-bracket
 * assertion (`<Href>'/guides'`) as JSX and hides everything after it from the
 * walk (issue #95, fix loop 2).
 */
export function parseSource(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/**
 * The parser's syntax errors for a file, as `line: message`. A guard fails on
 * any of these rather than walking a tree it could not read. Throws if the
 * installed `typescript` stops exposing them, so the check cannot silently
 * become a no-op.
 */
export function syntaxErrors(file: ts.SourceFile): string[] {
  const diagnostics = (file as ParsedSource).parseDiagnostics;
  if (diagnostics === undefined) {
    throw new Error('typescript no longer exposes parseDiagnostics');
  }

  return diagnostics.map((diagnostic) => {
    const { line } = file.getLineAndCharacterOfPosition(diagnostic.start);

    return `${line + 1}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
  });
}
