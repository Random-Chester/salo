import type { IncomingMessage, ServerResponse } from 'node:http';
import { handler } from './app.ts';

// Salo reads the raw request stream: a non-UTF-8 body must be refused with a 400, not
// silently turned into replacement characters by a parser that runs first.
export const config = { api: { bodyParser: false } };

/** Vercel invokes this for every /api path; the rewrite only chooses the function. */
export default async function salo(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handler(req, res);
}
