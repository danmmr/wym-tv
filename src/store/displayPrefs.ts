import {create} from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Whether the song name shows its track number ("3. Title"), toggled in
// Settings and remembered across launches. ON by default: only an explicit
// '0' on disk turns it off, so a fresh install and a storage failure both
// show numbers.
const TRACK_NUM_KEY = 'display_track_number';

interface DisplayPrefs {
  showTrackNumber: boolean;
  setShowTrackNumber: (on: boolean) => void;
}

export const useDisplayPrefs = create<DisplayPrefs>(set => ({
  showTrackNumber: true,
  setShowTrackNumber: on => {
    set({showTrackNumber: on});
    AsyncStorage.setItem(TRACK_NUM_KEY, on ? '1' : '0').catch(() => {});
  },
}));

export async function loadDisplayPrefs(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(TRACK_NUM_KEY);
    useDisplayPrefs.setState({showTrackNumber: raw !== '0'});
  } catch {}
}

// The song name as shown: prefixed with its track number when the pref is on
// and Plex supplied one. A non-Plex source (line-in, a stream) has no number,
// so it shows the bare title either way.
export function displayTitle(
  title: string,
  trackNumber: string | undefined,
  show: boolean,
): string {
  return show && trackNumber ? `${trackNumber}. ${title}` : title;
}
