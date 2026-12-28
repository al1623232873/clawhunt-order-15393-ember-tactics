/** Command-line options shared by the acceptance scripts: `--name value` or `--name=value`. */
import path from 'node:path';

/**
 * @param {Record<string, 'path' | 'text' | 'flag'>} spec accepted options; a path is made absolute, text is kept as it is
 * @returns {{ values: Record<string, string | boolean>, error: string | null }} the first problem, if any;
 *   nothing is ever ignored silently, or a typo would grade the wrong project
 */
export function parseArgs(spec, argv = process.argv.slice(2)) {
  const values = {};
  let error = null;
  for (let i = 0; i < argv.length; i++) {
    const [, name, inline] = /^--([^=]+)(?:=(.*))?$/.exec(argv[i]) ?? [];
    const kind = Object.hasOwn(spec, name ?? '') ? spec[name] : null;
    if (!kind) error ??= `unknown argument: ${argv[i]}`;
    else if (kind === 'flag') {
      if (inline !== undefined) error ??= `--${name} takes no value`;
      values[name] = true;
    } else {
      const value = inline ?? (argv[i + 1]?.startsWith('--') ? undefined : argv[++i]);
      if (value) values[name] = kind === 'path' ? path.resolve(value) : value;
      else error ??= `--${name} needs a value`;
    }
  }
  return { values, error };
}

export function exitOnBadArgs(error) {
  if (!error) return;
  console.error(error);
  process.exit(2);
}
