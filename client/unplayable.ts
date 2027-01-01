/**
 * Why a track cannot go in a mix, or null. Only a file that cannot be read keeps
 * one out: key, tempo and position never do, since a straight cut always plays.
 * A server that cannot be asked keeps nothing out.
 */
export async function unplayable(itemId: string): Promise<string | null> {
  try {
    const response = await fetch(`/tracks/${itemId}/file`, { signal: AbortSignal.timeout(6000) });
    if (response.status !== 404) return null;
    const body = (await response.json()) as { error?: string };
    return body.error?.startsWith('It is not available') ? body.error : null;
  } catch {
    return null;
  }
}
