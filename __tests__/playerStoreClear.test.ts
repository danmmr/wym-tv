import {usePlayerStore} from '../src/store/playerStore';

// zustand's set() merges, so a reset that only lists the default fields would
// leave every optional one (codec, accent, ...) from the last track behind.
describe('clearCache', () => {
  it('blanks optional fields and keeps the actions', () => {
    const s = usePlayerStore.getState();
    s.setPlayerState({
      title: 'A',
      codec: 'FLAC',
      trackArtist: 'B',
      accent: '#123456',
      sampleRate: '96000',
    });
    usePlayerStore.getState().clearCache();
    const after = usePlayerStore.getState();
    expect(after.title).toBe('No track playing');
    expect(after.codec).toBeUndefined();
    expect(after.trackArtist).toBeUndefined();
    expect(after.accent).toBeUndefined();
    expect(after.sampleRate).toBeUndefined();
    expect(typeof after.setPlayerState).toBe('function');
    expect(typeof after.clearCache).toBe('function');
  });
});
