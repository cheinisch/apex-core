import type { Response } from 'express';

// Interner Python-Tools-Dienst (tools/)
export const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

/**
 * Reicht eine GET-Route des Tools-Dienstes durch. Bei einem Fehler antwortet der Core mit 502 und nennt den Grund aus der
 * Antwort des Dienstes (`detail`), damit die Oberfläche zeigt, ob die Quelle, der Dienst oder eine alte Version schuld ist.
 */
export async function proxyToolsGet(res: Response, path: string, errorText: string): Promise<void> {
  try {
    const r = await fetch(`${TOOLS_URL}${path}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) {
      const body = (await r.json().catch(() => null)) as { detail?: unknown } | null;
      const detail = typeof body?.detail === 'string' ? body.detail : `Status ${r.status}`;
      res.status(502).json({ error: `${errorText}: ${detail}` });
      return;
    }
    res.json(await r.json());
  } catch (e) {
    res.status(502).json({ error: `${errorText}: ${(e as Error).message}` });
  }
}
