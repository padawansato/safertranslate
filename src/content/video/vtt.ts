/**
 * Minimal WebVTT parser — only what subtitle translation needs
 * (cue timing + plain text). Styling, regions and cue settings are ignored.
 */

export interface Cue {
  /** seconds */
  start: number;
  /** seconds */
  end: number;
  text: string;
}

const TIMING_RE =
  /^\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})/;

export function parseTimestamp(value: string): number {
  const parts = value.replace(',', '.').split(':');
  let seconds = 0;
  for (const part of parts) {
    seconds = seconds * 60 + Number(part);
  }
  return seconds;
}

/** Strip inline tags (<c>, <v Speaker>, <00:00:01.000>) and decode entities. */
export function cleanCueText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseVtt(source: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = source.replace(/\r\n?/g, '\n').split(/\n{2,}/);

  for (const block of blocks) {
    const lines = block.split('\n');
    const timingIndex = lines.findIndex((line) => TIMING_RE.test(line));
    if (timingIndex === -1) continue;

    const match = TIMING_RE.exec(lines[timingIndex] ?? '');
    if (!match || !match[1] || !match[2]) continue;

    const text = cleanCueText(lines.slice(timingIndex + 1).join(' '));
    if (!text) continue;

    cues.push({
      start: parseTimestamp(match[1]),
      end: parseTimestamp(match[2]),
      text,
    });
  }

  return cues.sort((a, b) => a.start - b.start);
}

/** Cue active at `time`, or undefined. Cues must be sorted by start. */
export function findActiveCue(cues: readonly Cue[], time: number): Cue | undefined {
  let lo = 0;
  let hi = cues.length - 1;
  let candidate: Cue | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (!cue) break;
    if (cue.start <= time) {
      candidate = cue;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return candidate && time < candidate.end ? candidate : undefined;
}
