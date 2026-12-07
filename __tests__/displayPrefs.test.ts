import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  displayTitle,
  loadDisplayPrefs,
  useDisplayPrefs,
} from '../src/store/displayPrefs';

const tick = () => new Promise<void>(r => setImmediate(() => r()));

describe('track number display preference', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    useDisplayPrefs.setState({showTrackNumber: true});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is on by default', async () => {
    await loadDisplayPrefs();
    expect(useDisplayPrefs.getState().showTrackNumber).toBe(true);
  });

  it('remembers off across a reload', async () => {
    useDisplayPrefs.getState().setShowTrackNumber(false);
    await tick();
    useDisplayPrefs.setState({showTrackNumber: true});
    await loadDisplayPrefs();
    expect(useDisplayPrefs.getState().showTrackNumber).toBe(false);
  });

  it('stays on when storage fails', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('x'));
    await loadDisplayPrefs();
    expect(useDisplayPrefs.getState().showTrackNumber).toBe(true);
  });
});

describe('displayTitle', () => {
  it('prefixes the number when on', () => {
    expect(displayTitle('Song', '3', true)).toBe('3. Song');
  });
  it('leaves the title alone when off', () => {
    expect(displayTitle('Song', '3', false)).toBe('Song');
  });
  it('leaves the title alone with no number', () => {
    expect(displayTitle('Song', undefined, true)).toBe('Song');
    expect(displayTitle('Song', '', true)).toBe('Song');
  });
});
