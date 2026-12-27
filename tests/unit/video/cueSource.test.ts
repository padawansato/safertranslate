import { describe, it, expect, vi, afterEach } from 'vitest';
import { cuesFromHls, cuesFromTextTracks, resetPlaylistsForTest } from '@/content/video/cueSource';

const MASTER_URL = 'https://video.example.com/pl/master.m3u8';
const FILES: Record<string, string> = {
  [MASTER_URL]:
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",NAME="English",URI="/subs/en.m3u8"\n',
  'https://video.example.com/subs/en.m3u8': '#EXTM3U\n#EXTINF:10.0,\n0.vtt\n#EXT-X-ENDLIST\n',
  'https://video.example.com/subs/0.vtt': 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n',
};

function fakeVideo(duration: number, textTracks: unknown[] = []): HTMLVideoElement {
  return { duration, textTracks } as unknown as HTMLVideoElement;
}

function stubFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: url in FILES,
      status: url in FILES ? 200 : 404,
      text: async () => FILES[url] ?? '',
    })),
  );
}

describe('cueSource', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetPlaylistsForTest();
  });

  it('loads cues from an observed HLS master playlist', async () => {
    stubFetch();
    resetPlaylistsForTest([MASTER_URL]);
    const cues = await cuesFromHls(fakeVideo(10.4));
    expect(cues).toEqual([{ start: 1, end: 2, text: 'Hello' }]);
  });

  it('rejects subtitles whose duration does not match the video', async () => {
    stubFetch();
    resetPlaylistsForTest([MASTER_URL]);
    expect(await cuesFromHls(fakeVideo(95))).toEqual([]);
  });

  it('survives playlists that fail to load', async () => {
    stubFetch();
    resetPlaylistsForTest(['https://video.example.com/missing.m3u8']);
    expect(await cuesFromHls(fakeVideo(10))).toEqual([]);
  });

  it('reads native text tracks and un-disables the chosen track', () => {
    const track = {
      kind: 'subtitles',
      language: 'en',
      mode: 'disabled',
      cues: [{ startTime: 0, endTime: 1, text: '<i>Hi</i>' }],
    };
    const cues = cuesFromTextTracks(fakeVideo(5, [track]));
    expect(cues).toEqual([{ start: 0, end: 1, text: 'Hi' }]);
    expect(track.mode).toBe('hidden');
  });
});
