/**
 * Meta's browser names itself OculusBrowser in both desktop and mobile mode.
 * Used for layout only (hand-ray sized targets), never to detect a feature.
 * `?quest=1` and `?quest=0` force it, to try either layout on any machine.
 */
export function isQuestBrowser(userAgent: string, search = ''): boolean {
  const forced = new URLSearchParams(search).get('quest');
  if (forced !== null) return forced !== '0';
  return /OculusBrowser/.test(userAgent);
}
