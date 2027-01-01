/** What a media element or a refused play() said, which is otherwise lost. */
export function mediaFailure(audio: HTMLMediaElement, rejection?: unknown): string {
  if (rejection) {
    const { name, message } = rejection as { name?: string; message?: string };
    return `play() refused: ${name || 'Error'}${message ? `, ${message}` : ''}`;
  }
  const names = ['', 'aborted', 'network', 'decode', 'source not supported'];
  const code = audio.error?.code ?? 0;
  const detail = audio.error?.message ? `, ${audio.error.message}` : '';
  return `media error ${code} (${names[code] || 'unknown'})${detail}`;
}

/** Tell the server's log, so a failure in someone's browser can be read. */
export function reportPlaybackFailure(itemId: string, audio: HTMLMediaElement, reason: string): void {
  void fetch(`/tracks/${itemId}/playback-error`, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reason,
      readyState: audio.readyState,
      networkState: audio.networkState,
      currentTime: audio.currentTime,
    }),
  }).catch(() => undefined);
}
