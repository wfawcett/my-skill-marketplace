import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main } from './main.mjs';

function isEntry() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = main(process.argv.slice(2));
