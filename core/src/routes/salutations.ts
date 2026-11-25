import { Router } from 'express';
import {
  SALUTATION_KINDS,
  SALUTATION_STYLES,
  renderSalutation,
  type SalutationKind,
  type SalutationStyle,
} from '../salutations.js';
import { appTimezone, isValidTimezone } from '../timezone.js';
import { accountInfo } from '../auth.js';

export const salutationsRouter = Router();

/**
 * Zufällige Begrüßung oder Verabschiedung, ohne Modell. Zeitzone: `timezone` oder die Einstellung.
 * Der Name ist optional (Standard: Anzeigename des Kontos) und wird nur für diese Antwort verwendet.
 */
salutationsRouter.get('/salutations', (req, res) => {
  const kind = (req.query.kind ?? 'greeting') as string;
  const style = (req.query.style ?? 'time') as string;
  if (!(SALUTATION_KINDS as readonly string[]).includes(kind)) {
    return res.status(400).json({ error: `kind muss ${SALUTATION_KINDS.join(' oder ')} sein` });
  }
  if (!(SALUTATION_STYLES as readonly string[]).includes(style)) {
    return res.status(400).json({ error: `style muss ${SALUTATION_STYLES.join(' oder ')} sein` });
  }

  const timezone = typeof req.query.timezone === 'string' && req.query.timezone.trim()
    ? req.query.timezone.trim()
    : appTimezone();
  if (timezone.length > 100 || !isValidTimezone(timezone)) {
    return res.status(400).json({ error: 'Unbekannte IANA-Zeitzone' });
  }

  // Ohne name-Parameter gilt der Anzeigename des Kontos.
  const name = typeof req.query.name === 'string' ? req.query.name : accountInfo()?.displayName ?? null;
  if (name && name.length > 200) {
    return res.status(400).json({ error: 'name ist zu lang' });
  }

  res.json(renderSalutation({
    kind: kind as SalutationKind,
    style: style as SalutationStyle,
    timezone,
    name,
  }));
});
