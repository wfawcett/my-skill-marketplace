// The one exit-code table (behavior/TARGET.md). Factory defines no codes of its own.
export const EXIT = Object.freeze({ OK: 0, FAILED: 1, USAGE: 2, PERSON: 3, ENV: 4 });

export class FactoryError extends Error {
  constructor(message, code = EXIT.FAILED) {
    super(message);
    this.name = 'FactoryError';
    this.code = code;
  }
}

export const usage = (m) => new FactoryError(m, EXIT.USAGE);
export const person = (m) => new FactoryError(m, EXIT.PERSON);
export const env = (m) => new FactoryError(m, EXIT.ENV);

// Map any thrown value to an exit code (one wrapper for sync and async work).
export function exitCodeOf(err) {
  if (err instanceof FactoryError) return err.code;
  if (err && err.code === 'ENOENT') return EXIT.ENV;
  return EXIT.FAILED;
}
