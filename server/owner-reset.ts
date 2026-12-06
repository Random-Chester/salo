/**
 * Forgotten owner password: run this on the machine that holds the board.
 * Whoever can run commands there already controls the data, so this opens no new door —
 * there is no reset endpoint, token or email to leak.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './auth.ts';
import { boardExists, loadDb, saveDb } from './store.ts';

/** Replaces the stored password and signs every existing session out. Returns the board's name. */
export async function resetOwnerPassword(password: string): Promise<string> {
  const db = await loadDb();
  db.owner = hashPassword(password);
  // A new signing key ends every cookie already handed out, which is the point of a reset.
  db.sessionSecret = crypto.randomBytes(32).toString('hex');
  await saveDb(db);
  return db.businesses[0]?.business.name ?? 'your board';
}

/**
 * Two lines typed without echo, in one raw-mode session. Both prompts share the session so the
 * Enter a Windows terminal sends as \r\n (or a paste ends with) cannot leak into the second line.
 */
function askTwoHidden(): Promise<{ first: string; second: string }> {
  const stdin = process.stdin;
  const lines: string[] = [];
  let current = '';
  let afterCarriageReturn = false;
  process.stdout.write('New owner password: ');
  return new Promise((resolve) => {
    const finish = (): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
    };
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\u0003') {
          // Ctrl+C is data in raw mode, not a signal: end the prompts and change nothing.
          finish();
          return resolve({ first: '', second: '' });
        }
        if (char === '\r' || char === '\n') {
          if (char === '\n' && afterCarriageReturn) {
            afterCarriageReturn = false;
            continue;
          }
          afterCarriageReturn = char === '\r';
          lines.push(current);
          current = '';
          if (lines.length === 1) process.stdout.write('\nType it again: ');
          else {
            finish();
            return resolve({ first: lines[0], second: lines[1] });
          }
          continue;
        }
        afterCarriageReturn = false;
        current = char === '\u007f' || char === '\b' ? current.slice(0, -1) : current + char;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
  });
}

/** A real terminal hides the password; a pipe supplies the first two lines, so scripts can drive it. */
function readPasswords(): Promise<{ first: string; second: string }> {
  if (process.stdin.isTTY) return askTwoHidden();
  const [first = '', second = ''] = fs.readFileSync(0, 'utf8').split(/\r?\n/);
  return Promise.resolve({ first, second });
}

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  let exists = false;
  try {
    exists = await boardExists();
  } catch (err) {
    return fail(`Could not read the saved board: ${err instanceof Error ? err.message : 'unknown error'}.`);
  }
  if (!exists) return fail('No saved board found. Start Salo once, then run this again.');

  const { first, second } = await readPasswords();
  if (!first) return fail('Nothing was changed.');
  if (first !== second) return fail('The two passwords did not match. Nothing was changed.');
  if (first.length < MIN_PASSWORD_LENGTH || first.length > MAX_PASSWORD_LENGTH) {
    return fail(`Use ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters. Nothing was changed.`);
  }

  const name = await resetOwnerPassword(first);
  console.log(`Owner password replaced for ${name}.`);
  console.log('Every other signed-in device is now signed out.');
  // The running server keeps the board in memory and would save its old copy back over this one.
  console.log('Now stop and restart Salo, so the running server reads the new password.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
