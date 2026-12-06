import { promises as fsp } from 'node:fs';
import path from 'node:path';

/**
 * Where the board lives. A local run writes a JSON file; a Vercel function has no writable
 * disk that survives a request, so the same document goes to one KV key instead. Both keep
 * the two earlier saves, so a torn or bad save is still one generation away from recovery.
 */
export interface BoardStorage {
  /** The saved board, or null when there is none or it cannot be read. */
  readMain(): Promise<string | null>;
  /** An earlier generation: 1 is the previous save, 2 the one before that. */
  readBackup(which: 1 | 2): Promise<string | null>;
  /** Save the board and step the previous two generations back. */
  save(json: string): Promise<void>;
  /** Keep the unreadable board for inspection instead of dropping it. */
  setAside(): Promise<void>;
  /** Copy a good generation over the board, leaving the generation itself intact. */
  restore(text: string): Promise<void>;
  /** Whether any saved board (or backup) exists. */
  exists(): Promise<boolean>;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await fsp.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function present(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Writes a flushed temp file and returns it, ready to be renamed over the board. */
async function stage(file: string, text: string): Promise<string> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const handle = await fsp.open(tmp, 'w');
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  return tmp;
}

/** The JSON file the README describes: a flushed temp file renamed over the board. */
export function fileStorage(file: string): BoardStorage {
  const previous = `${file}.bak`;
  const older = `${file}.bak2`;
  return {
    readMain: () => readText(file),
    readBackup: (which) => readText(which === 1 ? previous : older),
    async exists() {
      for (const candidate of [file, previous, older]) if (await present(candidate)) return true;
      return false;
    },
    async save(json) {
      const tmp = await stage(file, json);
      try {
        if (await present(previous)) await fsp.rename(previous, older);
        if (await present(file)) await fsp.rename(file, previous);
        await fsp.rename(tmp, file);
      } catch (err) {
        await fsp.rm(tmp, { force: true });
        throw err;
      }
    },
    async setAside() {
      try {
        await fsp.rename(file, `${file}.corrupt`);
      } catch {
        /* no board to set aside */
      }
    },
    async restore(text) {
      // A rename, not a copy over the board: a restore cut short never leaves half a file.
      const tmp = await stage(file, text);
      await fsp.rename(tmp, file);
    },
  };
}

/**
 * An Upstash-compatible Redis over its REST API, so a deployment needs no database client.
 * GET and SET are atomic per key, and the writes go oldest first so the board that is on
 * screen is always a complete generation.
 */
export function kvStorage(baseUrl: string, token: string): BoardStorage {
  const MAIN = 'salo:board';
  const PREVIOUS = 'salo:board.bak';
  const OLDER = 'salo:board.bak2';
  const CORRUPT = 'salo:board.corrupt';
  const base = baseUrl.replace(/\/+$/, '');

  async function send(command: string, key: string, value?: string): Promise<unknown> {
    const res = await fetch(`${base}/${command}/${encodeURIComponent(key)}`, {
      method: value === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: value,
    });
    if (!res.ok) throw new Error(`The board store answered ${res.status}.`);
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error(body.error);
    return body.result ?? null;
  }

  const read = async (key: string): Promise<string | null> => {
    const value = await send('get', key);
    return typeof value === 'string' ? value : null;
  };
  const write = (key: string, value: string) => send('set', key, value);

  return {
    readMain: () => read(MAIN),
    readBackup: (which) => read(which === 1 ? PREVIOUS : OLDER),
    async exists() {
      for (const key of [MAIN, PREVIOUS, OLDER]) if ((await read(key)) !== null) return true;
      return false;
    },
    async save(json) {
      const main = await read(MAIN);
      const previous = await read(PREVIOUS);
      // Oldest first and the new board last: a save cut short can only lose the new board,
      // and what a reader sees next is still a complete generation.
      if (previous !== null) await write(OLDER, previous);
      if (main !== null) await write(PREVIOUS, main);
      await write(MAIN, json);
    },
    async setAside() {
      const main = await read(MAIN);
      if (main !== null) await write(CORRUPT, main);
    },
    async restore(text) {
      await write(MAIN, text);
    },
  };
}
