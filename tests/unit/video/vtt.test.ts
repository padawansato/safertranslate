import { describe, it, expect } from 'vitest';
import { parseVtt, parseTimestamp, findActiveCue, cleanCueText } from '@/content/video/vtt';

const SAMPLE = `WEBVTT
X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000

1
00:00:01.000 --> 00:00:03.500 align:middle
<v Speaker>Hello &amp; welcome</v>
to the show

00:00:03.500 --> 00:00:05.000
<c.yellow>Second line</c>

NOTE this is a comment

01:00:00.000 --> 01:00:02.000
Late cue
`;

describe('vtt', () => {
  it('parses timestamps with and without hours', () => {
    expect(parseTimestamp('00:01.500')).toBeCloseTo(1.5);
    expect(parseTimestamp('01:02:03.250')).toBeCloseTo(3723.25);
  });

  it('strips tags and decodes entities', () => {
    expect(cleanCueText('<i>a</i> &lt;b&gt;  c')).toBe('a <b> c');
  });

  it('parses cues, joining multi-line text and skipping notes', () => {
    const cues = parseVtt(SAMPLE);
    expect(cues).toHaveLength(3);
    expect(cues[0]).toEqual({ start: 1, end: 3.5, text: 'Hello & welcome to the show' });
    expect(cues[1]?.text).toBe('Second line');
    expect(cues[2]?.start).toBe(3600);
  });

  it('finds the active cue by time', () => {
    const cues = parseVtt(SAMPLE);
    expect(findActiveCue(cues, 0.5)).toBeUndefined();
    expect(findActiveCue(cues, 2)?.text).toBe('Hello & welcome to the show');
    expect(findActiveCue(cues, 3.5)?.text).toBe('Second line');
    expect(findActiveCue(cues, 10)).toBeUndefined();
  });
});
