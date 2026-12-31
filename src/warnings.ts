// Rows that Attempts accepts on upload but that would train the wrong thing. These are not upload errors, so the
// checker lets them pass; https://attempts.ai/docs/datasets/ explains both. Run it only on a file that passes.
import type { CheckerFields } from 'jsonl-dataset-checker';

export type RowWarning = { code: 'json_not_text' | 'tools_not_trained'; rows: number; lines: number[]; message: string; fix: string };

const LINES_LISTED = 5;
// Where the upload splits lines (Python's str.splitlines), so line numbers match the checker's.
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
const isStructured = (value: unknown): boolean => typeof value === 'object' && value !== null;

export function rowWarnings(text: string, fields: CheckerFields): RowWarning[] {
  const found: Record<RowWarning['code'], RowWarning> = {
    json_not_text: {
      code: 'json_not_text', rows: 0, lines: [],
      message: `'${fields.input}' or '${fields.expected}' holds a bare JSON object or list. The upload accepts it, but training turns it into text with single quotes, True and None, which is not valid JSON, and the model learns to copy it`,
      fix: 'Store the JSON as text: json.dumps(value, ensure_ascii=False) in Python, JSON.stringify(value) in JavaScript.',
    },
    tools_not_trained: {
      code: 'tools_not_trained', rows: 0, lines: [],
      message: "'tools' is checked but not used in Self-Service training: the model sees only the messages",
      fix: 'Do not expect the model to learn these tool definitions. For training a model to call tools, see https://attempts.ai/experts/.',
    },
  };
  const add = (code: RowWarning['code'], line: number) => {
    found[code].rows += 1;
    if (found[code].lines.length < LINES_LISTED) found[code].lines.push(line);
  };
  text.split(LINE_BREAK).forEach((content, index) => {
    if (!content.trim()) return;
    const row = JSON.parse(content) as Record<string, unknown>;
    // The upload reads a row as chat when messages is present and not null; input and expected are then ignored.
    if (row.messages !== undefined && row.messages !== null) {
      if (Array.isArray(row.tools) && row.tools.length > 0) add('tools_not_trained', index + 1);
    } else if (isStructured(row[fields.input]) || isStructured(row[fields.expected])) add('json_not_text', index + 1);
  });
  return Object.values(found).filter((warning) => warning.rows > 0);
}

export function warningText({ rows, lines, message, fix }: RowWarning): string {
  const where = `line${rows === 1 ? '' : 's'} ${lines.join(', ')}${rows > lines.length ? ` and ${(rows - lines.length).toLocaleString('en-US')} more` : ''}`;
  return `Warning: ${rows.toLocaleString('en-US')} row${rows === 1 ? '' : 's'} (${where}): ${message}. Fix: ${fix}`;
}
