import crypto from 'node:crypto';

/*
 * Gemeinsame Verschlüsselung für Zugangsdaten in der Tabelle `settings` (Postfach, Push-Schlüssel):
 * AES-256-GCM, Schlüssel aus `APEX_SECRET_KEY` (nie in der Datenbank). Ohne Schlüssel wird nichts gespeichert.
 */

function key(): Buffer | null {
  const secret = process.env.APEX_SECRET_KEY;
  return secret ? crypto.createHash('sha256').update(secret).digest() : null;
}

export function secretKeyMissing(): boolean {
  return !key();
}

/** Verschlüsselt `plain`; wirft, wenn `APEX_SECRET_KEY` fehlt. */
export function encryptSecret(plain: string): string {
  const k = key();
  if (!k) throw new Error('APEX_SECRET_KEY ist nicht gesetzt');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}

/** Entschlüsselt; wirft bei fehlendem oder falschem Schlüssel und bei beschädigten Daten. */
export function decryptSecret(raw: string): string {
  const k = key();
  if (!k) throw new Error('APEX_SECRET_KEY ist nicht gesetzt');
  const o = JSON.parse(raw) as { iv: string; tag: string; data: string };
  const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(o.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(o.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(o.data, 'base64')), decipher.final()]).toString('utf8');
}
