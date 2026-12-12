import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Image,
  Dimensions,
  PixelRatio,
  FlatList,
  DeviceEventEmitter,
  BackHandler,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {captureDpad, subscribeNav} from '../nav/dpad';
import {useFocusEffect} from '@react-navigation/native';
import Icon from '../components/Icon';
import type {IconName} from '../components/Icon';
import Focusable from '../components/Focusable';
import Scrim from '../components/Scrim';
import {color, motion, onArt, radius, space, type} from '../theme';

// 2D control grid for D-pad navigation: left/right within a row, up/down
// between rows. Matches the on-screen layout for intuitive movement.
//
// This used to be six rows of pill buttons — every action one press away, which
// is why it was built that way, but it made the player look like a settings
// screen with art behind it. The nine secondary actions moved into the ⋮ menu
// overlay below; what stays on the hero is transport, volume, and the way in.
const ROWS: string[][] = [
  // The progress bar is a row of its own so that scrubbing costs no new
  // gesture: focus it and left/right seek instead of moving. Everywhere else
  // left/right still step between controls.
  ['seek'],
  ['prev', 'play', 'next', 'more'],
  ['vdown', 'vup'],
];

// How far one left/right press moves the playhead, and how long the screen
// waits after the last press before actually telling the device. The wait is
// what makes a run of presses one seek rather than six.
const SEEK_STEP_MS = 10000;
const SEEK_COMMIT_MS = 600;
// Volume presses commit to the WiiM this long after the last one. Shorter than
// the seek's: a volume change should be heard almost at once.
const VOLUME_COMMIT_MS = 250;
// After a commit, polls leave the volume alone this long, so one that was
// already in flight cannot put the old level back on the bar.
const VOLUME_HOLD_MS = 2000;

// The overlay's own grid. Same key names as before, so activate() is unchanged
// and every action behaves exactly as it did — only where you reach it moved.
const MENU_ROWS: string[][] = [
  // A row of one, rendered as a full-width bar rather than a tile. It sits
  // beside Browse rather than inside it: this overlay is the way into the
  // library, so the way to search it belongs here too.
  //
  // moveMenu clamps the column into the destination row, so a one-wide row
  // needs no special handling — Up from anywhere in the tiles lands on it, and
  // Down returns to the first tile.
  ['search'],
  ['lucky', 'queue', 'album', 'artist'],
  ['libradio', 'deepcuts', 'styleradio'],
  ['browse', 'recent', 'settings', 'saver'],
];

// The widest tile row. The search bar spans it, and the rows are centred, so
// this is what the overlay's width comes to.
const MENU_COLS = Math.max(...MENU_ROWS.map(r => r.length));

// The one row that is not a tile.
const isSearchRow = (key: string) => key === 'search';

// Labels and glyphs for the overlay, keyed the same way. Kept beside MENU_ROWS
// so adding an action means touching one place, not three.
const MENU_META: Record<string, {label: string; icon: IconName}> = {
  lucky: {label: 'Feeling Lucky', icon: 'dice'},
  queue: {label: 'Queue', icon: 'queue'},
  album: {label: 'Album', icon: 'album'},
  artist: {label: 'Artist', icon: 'artists'},
  libradio: {label: 'Library Radio', icon: 'radio'},
  deepcuts: {label: 'Deep Cuts', icon: 'deepcuts'},
  styleradio: {label: 'Style Radio', icon: 'styles'},
  recent: {label: 'Recently Added', icon: 'recent'},
  search: {label: 'Search albums & artists…', icon: 'search'},
  browse: {label: 'Browse', icon: 'browse'},
  settings: {label: 'Settings', icon: 'settings'},
  saver: {label: 'Screensaver', icon: 'screensaver'},
};

// The window is 960x540 dp (1080p at density 320). Vertical space is the scarce
// resource here, not horizontal, so the hero cover is sized off height.
const {height: WIN_H, width: WIN_W} = Dimensions.get('window');

// The Style Radio picker's grid. Four across fits this library's longest style
// names ("Free Improvisation", "Psychedelic Rock") at label size without
// truncating, and keeps the whole list inside a handful of D-pad rows.
const STYLE_COLS = 4;
const STYLE_GAP = space.sm;
const STYLE_PAD = 40; // breathing room at the screen edges
const STYLE_CARD_W = Math.floor(
  (WIN_W - STYLE_PAD * 2 - STYLE_GAP * (STYLE_COLS - 1)) / STYLE_COLS,
);
const STYLE_CARD_H = 56;
const STYLE_ROW_H = STYLE_CARD_H + STYLE_GAP;
// How many rows are on screen at once. The header takes the top, and the grid
// is what scrolls.
//
// The height is then snapped back to a whole number of rows. Left as the raw
// space available it ends on a half-drawn tile, which reads as a rendering
// fault rather than as "there is more below" — and the scroll steps by whole
// rows anyway, so the remainder was never usable.
// 150 is the header above plus the footer hint below. It is deliberately tight:
// at 190 the grid loses a whole row to whitespace it cannot use, since the
// scroll steps by rows and a sixth row fits with 40dp to spare.
const STYLE_VISIBLE_ROWS = Math.max(1, Math.floor((WIN_H - 150) / STYLE_ROW_H));
const STYLE_LIST_H = STYLE_VISIBLE_ROWS * STYLE_ROW_H;
const COVER = Math.round(WIN_H * 0.44);
const COVER_PX = PixelRatio.getPixelSizeForLayoutSize(COVER);
// The backdrop is blurred, so it needs no detail. Blur runs at the image's own
// resolution: a quarter of 1000 px with a quarter of the old radius (8) looks
// the same.
const BACKDROP_PX = 250;
const BACKDROP_BLUR = 2;
import {sizedArt} from '../api/artSize';
import {useDeviceStore} from '../store/deviceStore';
import {useShallow} from 'zustand/react/shallow';
import {MetaGate, statusSignature} from '../playback/metaGate';
import {usePlayerStore} from '../store/playerStore';
import type {PlayerState} from '../store/playerStore';
import {WiiMClient, CURRENT_QUEUE} from '../api/wiim';
import {feedFailureWatch} from '../playback/feedFailureWatch';
import {
  getRandomAlbum,
  buildAlbumQueue,
  buildStationQueue,
  getTrackInfo,
  getTrackArtistAlbumCount,
  findArtistReleases,
  getAlbumStyles,
  getStyles,
  warmStyles,
  stationStyles,
  styleStation,
} from '../api/plex';
import type {StationKind, PlexStyle} from '../api/plex';
import {STYLE_MIN_ALBUMS} from '../config/display';
import {decodeHex} from '../api/hex';
import {whyThisLine} from './whyThis';
import {mayBeNearEnd, shouldAppend} from './stationRefill';
import {scrollTopFor} from './browseNav';
import {styleChip, styleGlyph} from './styleColor';
import {useAlbumArt} from '../hooks/useAlbumArt';
import {coverLayers} from '../hooks/resolveTrackArt';
import {
  useAccentColor,
  DEFAULT_ACCENT,
  textAccent,
} from '../hooks/useAccentColor';
import Screensaver, {VISUALIZERS} from '../components/Screensaver';
import ArtFrame from '../components/ArtFrame';
import {loadHideOverlay, saveHideOverlay} from '../store/saverPrefs';
import {displayTitle, useDisplayPrefs} from '../store/displayPrefs';

// What the screensaver can show. The shader visualizers plus the digital
// art frame, which used to be a separate mode entered from the ☰ button and is
// now simply the last thing the saver can be.
//
// This many modes do not fit four D-pad directions, so the old "each direction picks
// a visualizer" mapping is gone: left and right step through this list instead,
// which is also the only scheme that still works as more are added.
const SAVER_MODES = [...VISUALIZERS, 'artframe'] as const;

export default function NowPlayingScreen({navigation}: any) {
  const selectedDevice = useDeviceStore(s => s.selectedDevice);
  // Field by field, and deliberately WITHOUT currentPos. The poll writes a new
  // position every 1.5s while music plays, and a bare usePlayerStore() made
  // that re-render this whole screen each time — including while it sat
  // mounted underneath Browse, Queue or Album. The playhead is ProgressRow's
  // business alone; everything here changes only on a track or state change.
  const playerState = usePlayerStore(
    useShallow(s => ({
      status: s.status,
      title: s.title,
      artist: s.artist,
      trackArtist: s.trackArtist,
      trackNumber: s.trackNumber,
      album: s.album,
      volume: s.volume,
      codec: s.codec,
      bitDepth: s.bitDepth,
      sampleRate: s.sampleRate,
      bitRate: s.bitRate,
      context: s.context,
      accent: s.accent,
    })),
  );
  const showTrackNumber = useDisplayPrefs(s => s.showTrackNumber);
  const [showScreensaver, setShowScreensaver] = useState(false);
  const [vizIndex, setVizIndex] = useState(0);
  // The screensaver's album art shows a song-progress ring only when asked for
  // — OFF by default, toggled with the menu/options button while the saver is
  // up. It replaces the old always-on beat ring.
  const [showProgressRing, setShowProgressRing] = useState(false);
  // Up in the saver hides the floating art and text, leaving the visualizer
  // alone. Refs because the D-pad listener is registered once (see below).
  const [hideOverlay, setHideOverlay] = useState(false);
  const hideOverlayRef = useRef(false);
  const vizIndexRef = useRef(0);
  useEffect(() => {
    vizIndexRef.current = vizIndex;
  }, [vizIndex]);
  useEffect(() => {
    let cancelled = false;
    loadHideOverlay().then(hide => {
      if (!cancelled) {
        hideOverlayRef.current = hide;
        setHideOverlay(hide);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [lastAction, setLastAction] = useState('');
  const [connection, setConnection] = useState<'ok' | 'reconnecting'>('ok');
  const [focusRow, setFocusRow] = useState(1);
  const [focusCol, setFocusCol] = useState(1); // default: Play
  const focusPosRef = useRef({row: 1, col: 1});
  // While a scrub is in flight the bar shows where it is GOING, not where the
  // device says it is: the poll is 1.5s, so without this every press would be
  // undone on screen a moment later and a run of presses could not accumulate.
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const seekPreviewRef = useRef<number | null>(null);
  const seekTimerRef = useRef<NodeJS.Timeout>();
  // The ⋮ overlay holding the nine secondary actions. Its focus position is
  // kept in a ref for the same reason the hero's is — see moveFocus below.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({row: 0, col: 0});
  const menuPosRef = useRef({row: 0, col: 0});
  const menuOpenRef = useRef(false);
  // The Style Radio picker: a second overlay, opened FROM the ⋮ overlay and
  // replacing it. Same ref-plus-state pairing as the menu, for the same reason.
  const [stylesOpen, setStylesOpen] = useState(false);
  const stylesOpenRef = useRef(false);
  const [styleList, setStyleList] = useState<PlexStyle[]>([]);
  const [styleErr, setStyleErr] = useState('');
  const [stylePos, setStylePos] = useState(0);
  const stylePosRef = useRef(0);
  const styleListRef = useRef<PlexStyle[]>([]);
  // Top visible row. Kept in BOTH a ref and state: the D-pad handler reads the
  // ref (it is registered once and must not go stale), while the scroll rail
  // renders from the state.
  const styleTopRef = useRef(0);
  const [styleTop, setStyleTop] = useState(0);
  const styleGridRef = useRef<FlatList<PlexStyle>>(null);
  // Volume is a transient overlay, not a permanent row: showing the bar only
  // while it is being changed is what buys the hero its vertical space.
  const [volumeShown, setVolumeShown] = useState(false);
  const volumeTimerRef = useRef<NodeJS.Timeout>();
  // The level presses are walking toward, while a commit is pending; null
  // otherwise. Presses build on this rather than on the store, which a poll
  // can rewind to the device's older value between two presses.
  const volumeTargetRef = useRef<number | null>(null);
  const volumeCommitRef = useRef<NodeJS.Timeout>();
  const volumeHoldUntilRef = useRef(0);
  const showScreensaverRef = useRef(false);
  const focusedKey = ROWS[focusRow]?.[focusCol];
  // Derived once per render for the picker's rail and footer, so neither has to
  // recompute the same two values inside the list's renderItem.
  const styleRows = Math.ceil(styleList.length / STYLE_COLS);
  const focusedStyle = styleList[stylePos];
  const pollTimeoutRef = useRef<NodeJS.Timeout>();
  // Consecutive failed polls. Drives the reconnecting banner and a backoff so a
  // dropped WiiM/Plex isn't hammered every 1.5s while it's unreachable.
  const failCountRef = useRef(0);
  const inactivityTimerRef = useRef<NodeJS.Timeout>();
  const clientRef = useRef<WiiMClient | null>(null);
  const metaGateRef = useRef(new MetaGate());
  const {albumArt} = useAlbumArt();
  // Derive a vibrant accent from the current cover art and mirror it into the
  // store; the whole player chrome tints to it, falling back to the default blue.
  useAccentColor();
  const accent = playerState.accent || DEFAULT_ACCENT;
  // Type over the blurred cover uses the lifted variant; everything else — the
  // rings, the cover border, the progress fill, the icons — keeps the raw one.
  const accentText = textAccent(accent);
  // Station auto-refill bookkeeping. refillingRef guards against overlapping
  // appends; refillAtRef remembers the queue size we last refilled at so we
  // don't append again until the device reflects the growth.
  const refillingRef = useRef(false);
  const refillAtRef = useRef(0);
  // Codec is fetched from Plex once per track (the WiiM API lacks it); remember
  // which trackId we last looked up so the poll loop doesn't refetch each tick.
  const codecTrackRef = useRef<string>('');
  const REFILL_THRESHOLD = 10; // append when <= this many tracks remain
  const STATION_SIZE = 50;
  const POLL_INTERVAL = 1500; // normal cadence when the device is reachable
  const MAX_POLL_INTERVAL = 10000; // backoff ceiling while unreachable

  // Quality tier badge from codec + depth + rate. Hi-Res = 24-bit or above
  // 48 kHz (the standard Hi-Res Audio bar); lossless codecs at CD spec get a
  // "Lossless" pill; recognized lossy codecs get a dim "Lossy" tag; unknown =
  // no badge.
  //
  // The pill says the TIER and nothing else. It used to fall back to the codec
  // name for lossy tracks, which meant the one case worth calling out was the
  // only one that never said what it was — an MP3 read as "MP3".
  //
  // It also used to sit beside a formatLine() reading "FLAC · 16-bit · 44.1 kHz
  // · 564 kbps". That is gone by request: the question this screen answers from
  // the couch is whether the track is any good, not what its bit depth is.
  // codec/bitDepth/sampleRate are still fetched — resTier needs them to decide
  // the tier — they are simply no longer printed.
  //
  // One exception (2026-09-13, by request): the LOSSY pill carries the bitrate
  // — "LOSSY · 320" — because within that tier the number is the whole
  // difference between a keeper and a re-rip. Hi-res and lossless stay bare;
  // their bitrate is a property of the file, not a verdict on it.
  const resTier = (): {label: string; bg: string; fg: string} | null => {
    const codec = (playerState.codec || '').toUpperCase();
    const depth = parseInt(playerState.bitDepth || '0', 10);
    const rate = parseInt(playerState.sampleRate || '0', 10);
    const lossy = /MP3|AAC|OGG|VORB|WMA|OPUS|M4A/.test(codec);
    const lossless = /FLAC|ALAC|WAV|AIFF|PCM|DSD/.test(codec);
    const hiRes = depth >= 24 || rate > 48000;
    if (hiRes && !lossy) {
      return {label: 'HI-RES', bg: '#c9a13b', fg: '#0a0a0a'};
    }
    if (lossless || (!lossy && depth === 16 && rate > 0)) {
      return {label: 'LOSSLESS', bg: '#2f6fb0', fg: '#ffffff'};
    }
    if (lossy) {
      const kbps = parseInt(playerState.bitRate || '0', 10);
      const label = kbps > 0 ? `LOSSY · ${kbps}` : 'LOSSY';
      return {label, bg: '#3a3a3a', fg: '#d0d0d0'};
    }
    return null;
  };

  const INACTIVITY_TIMEOUT = 2 * 60 * 1000; // 2 minutes

  const resetInactivityTimer = () => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    inactivityTimerRef.current = setTimeout(() => {
      // Close any overlay first: each one owns the D-pad through its own
      // subscription on top of the nav stack, so leaving one open under the
      // screensaver would send every press to an overlay nobody can see.
      closeStyles();
      closeMenu();
      setShowScreensaver(true);
    }, INACTIVITY_TIMEOUT);
  };

  const clearInactivityTimer = () => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = undefined;
    }
  };

  const handleScreensaverExit = () => {
    setShowScreensaver(false);
    resetInactivityTimer();
  };

  // Pull current status from the device into the store. Returns true on
  // success so the poll loop can track reachability. getStatus is the core
  // call; a failure here means the WiiM is unreachable (network drop, etc).
  const pollStatus = async (): Promise<boolean> => {
    const c = clientRef.current;
    if (!c) {
      return false;
    }
    try {
      const status = await c.getStatus();
      // getMetaInfo carries the track id and sampleRate/bitDepth/bitRate, all
      // of which belong to the track, so it is only asked for when the gate
      // says the answer could have changed — see metaGate.ts. It can fail
      // (returns a plain "Failed" string) when nothing is playing — keep it
      // optional so it never blocks the core status update.
      const gate = metaGateRef.current;
      if (gate.shouldFetch(statusSignature(status))) {
        const meta = await c.getMetaInfo().catch(() => null);
        // A device switch while that was in flight has its own gate by now.
        if (clientRef.current !== c) {
          return true;
        }
        gate.store(
          meta && typeof meta === 'object' ? meta.metaData : undefined,
        );
      }
      const md = gate.metaData;
      usePlayerStore.getState().setPlayerState({
        status: status.status as any,
        title: decodeHex(status.Title) || 'Unknown',
        artist: decodeHex(status.Artist) || 'Unknown Artist',
        album: decodeHex(status.Album) || 'Unknown Album',
        currentPos: parseInt(status.curpos, 10),
        duration: parseInt(status.totlen, 10),
        // Left out while presses are pending or just committed; see
        // volumeTargetRef.
        ...(volumeTargetRef.current === null &&
        Date.now() >= volumeHoldUntilRef.current
          ? {volume: parseInt(status.vol, 10)}
          : {}),
        mute: status.mute === '1',
        sampleRate: md?.sampleRate || undefined,
        bitDepth: md?.bitDepth || undefined,
        bitRate: md?.bitRate || undefined,
      });
      maybeRefillStation(c, status).catch(() => {});
      feedFailureWatch(c, status, md);
      maybeFetchTrackInfo(md?.trackId);
      return true;
    } catch (error) {
      return false;
    }
  };

  // Self-scheduling poll loop. On success we poll at the normal cadence; on
  // repeated failures we surface a "reconnecting" banner and back off
  // exponentially (up to MAX_POLL_INTERVAL) so an unreachable device isn't
  // hammered — then snap back to normal the moment it responds again.
  // Each poll loop carries a token, and the boot effect's cleanup marks it dead
  // on a device change or unmount. A cycle still awaiting pollStatus() at that
  // moment then stops, instead of scheduling a second, permanent loop beside
  // the new one.
  const scheduleNextPoll = (loop: {live: boolean}) => {
    const fails = failCountRef.current;
    const delay =
      fails === 0
        ? POLL_INTERVAL
        : Math.min(POLL_INTERVAL * 2 ** (fails - 1), MAX_POLL_INTERVAL);
    pollTimeoutRef.current = setTimeout(() => runPollCycle(loop), delay);
  };

  const runPollCycle = async (loop: {live: boolean}) => {
    const ok = await pollStatus();
    if (!loop.live) {
      return; // the device changed or the screen unmounted mid-poll
    }
    if (ok) {
      if (failCountRef.current !== 0) {
        failCountRef.current = 0;
        setConnection('ok');
      }
    } else {
      failCountRef.current += 1;
      // Tolerate a single blip; only flag reconnecting after 2 misses.
      if (failCountRef.current >= 2) {
        setConnection('reconnecting');
      }
    }
    scheduleNextPoll(loop);
  };

  // Look up the codec (FLAC/ALAC/MP3) and the real per-track artist from Plex
  // when the track changes. Plex is the only source for either; cache by
  // trackId so we hit it once per track.
  const maybeFetchTrackInfo = (trackId?: string) => {
    if (!trackId || trackId === codecTrackRef.current) {
      return;
    }
    codecTrackRef.current = trackId;
    // Clear stale values so the previous track's codec/artist never shows
    // against the new one (artist falls back to the WiiM's own value).
    usePlayerStore.getState().setPlayerState({
      codec: undefined,
      trackArtist: undefined,
      trackNumber: undefined,
      albumRef: undefined,
      context: undefined,
    });
    getTrackInfo(trackId)
      .then(info => {
        // Ignore if the track changed again while we were fetching.
        if (codecTrackRef.current !== trackId) {
          return;
        }
        const context = {year: info.year, label: info.label};
        usePlayerStore.getState().setPlayerState({
          codec: info.codec || undefined,
          trackArtist: info.artist || undefined,
          trackNumber: info.trackNumber || undefined,
          albumRef: info.albumKey
            ? {
                key: info.albumKey,
                title: info.albumTitle,
                artist: info.albumArtist,
                artistKey: info.artistKey,
                thumb: info.albumThumb,
              }
            : undefined,
          context,
        });
        // The per-artist count and the album's styles are two more cached
        // requests, so the line shows year and label first and grows as each
        // lands. Each patches the context the store holds NOW (not the one
        // captured above) so whichever arrives second keeps the first's part.
        // Same staleness guard: a track that changed meanwhile keeps its own
        // line.
        const patchContext = (
          patch: Partial<NonNullable<PlayerState['context']>>,
        ) => {
          if (codecTrackRef.current !== trackId) {
            return;
          }
          const cur = usePlayerStore.getState().context || context;
          usePlayerStore.getState().setPlayerState({
            context: {...cur, ...patch},
          });
        };
        getTrackArtistAlbumCount(info)
          .then(n => {
            if (n > 0) {
              patchContext({artistAlbums: n});
            }
          })
          .catch(() => {});
        if (info.albumKey) {
          getAlbumStyles(info.albumKey)
            .then(styles => {
              if (styles.length) {
                patchContext({styles});
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  };

  // When a station is driving the queue, keep it "endless" by appending another
  // batch as the queue nears its end.
  //
  // getPlayerStatus's plicurr/plicount CANNOT decide this on their own: they go
  // stale the moment the queue is edited, and an append is an edit. Measured on
  // the Mini — after appending 50 to a 50-track station the device still
  // reported plicount=50 while GetQueueIndex reported TrackNums=100. Deciding
  // on the stale value meant the guard below saw `plicount === refillAtRef`
  // from then on, so a station appended exactly ONCE and then quietly ran dry
  // at 100 tracks.
  //
  // So the status fields are only a cheap gate, and the decision is made from
  // GetQueueIndex, which is the sole honest source for queue position. Staleness
  // cannot cause a miss here: a stale plicount is always the SMALLER, older
  // number, so `remaining` only ever reads lower than the truth and the gate errs
  // towards asking.
  const maybeRefillStation = async (c: WiiMClient, status: any) => {
    const sk = usePlayerStore.getState().stationKind;
    if (!sk || refillingRef.current) {
      return;
    }
    const plicount = parseInt(status.plicount, 10) || 0;
    const plicurr = parseInt(status.plicurr, 10) || 0;
    if (!mayBeNearEnd(plicount, plicurr, REFILL_THRESHOLD)) {
      return; // comfortably mid-queue; not worth a SOAP round trip
    }
    // Hold the lock across the position read too, or the 1.5s poll fires this
    // again while the read is still in flight and two appends overlap.
    refillingRef.current = true;
    try {
      const pos = await c.getQueueIndex(CURRENT_QUEUE);
      if (!shouldAppend(pos, refillAtRef.current, REFILL_THRESHOLD)) {
        return;
      }
      refillAtRef.current = pos.total;
      const q = await buildStationQueue(sk, STATION_SIZE);
      if (q.length) {
        await c.appendQueue(q);
      }
    } catch {
      refillAtRef.current = 0; // allow a retry on the next drain
    } finally {
      refillingRef.current = false;
    }
  };

  // Run a control command, show feedback, and refresh immediately.
  const run = async (label: string, fn: () => Promise<void>) => {
    const c = clientRef.current;
    if (!c) {
      setLastAction('No device connected');
      return;
    }
    resetInactivityTimer();
    setLastAction(`${label}…`);
    try {
      await fn();
      setLastAction(`${label} ✓`);
      pollStatus();
    } catch (e: any) {
      setLastAction(`${label} — ${e?.message || 'error'}`);
    }
  };

  useEffect(() => {
    if (!selectedDevice) {
      navigation.navigate('Discovery');
      return;
    }

    const wiimClient = new WiiMClient(selectedDevice.ip);
    clientRef.current = wiimClient;
    // What is held describes the previous device's track.
    metaGateRef.current = new MetaGate();

    // Reset reachability tracking for the new device, then start the loop.
    failCountRef.current = 0;
    setConnection('ok');
    const loop = {live: true};
    runPollCycle(loop);

    // The inactivity timer is armed by the focus effect, not here: a device
    // picked in Settings changes selectedDevice while this screen is blurred.

    return () => {
      loop.live = false;
      if (pollTimeoutRef.current) {
        clearTimeout(pollTimeoutRef.current);
      }
      clearInactivityTimer();
    };
    // Boot effect: runs once per device. These are re-created each render, so
    // listing them would restart the poll loop continuously.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDevice, navigation]);

  const handlePlayPause = () =>
    run('Play/Pause', async () => {
      const c = clientRef.current!;
      const st = usePlayerStore.getState().status;
      if (st === 'play') {
        await c.pause();
      } else {
        await c.resume();
      }
    });

  const handleNext = () => run('Next', () => clientRef.current!.next());
  const handlePrev = () => run('Prev', () => clientRef.current!.prev());

  // Play a random album from the Plex library on the WiiM. Uses its own status
  // feedback so it can show the picked album title.
  const handleFeelingLucky = async () => {
    const c = clientRef.current;
    if (!c) {
      setLastAction('No device connected');
      return;
    }
    resetInactivityTimer();
    // A finite album supersedes any active station — stop auto-refilling.
    usePlayerStore.getState().setPlayerState({stationKind: null});
    setLastAction('Finding an album…');
    try {
      const album = await getRandomAlbum();
      if (!album) {
        setLastAction('No albums found');
        return;
      }
      const queue = await buildAlbumQueue(album);
      if (!queue.length) {
        setLastAction(`No tracks in "${album.title}"`);
        return;
      }
      await c.playAlbumQueue(queue, 0);
      setLastAction(`${album.title} — ${album.artist}`);
      pollStatus();
    } catch (e: any) {
      setLastAction(`Feeling lucky — ${e?.message || 'error'}`);
    }
  };

  // Play the album the current track came from, from track 1. The album is
  // resolved by the per-track Plex lookup (see maybeFetchTrackInfo), so this
  // works for a track reached any way — station, playlist, lucky — not just
  // one played from Browse. Read albumRef from the STORE, never from render
  // scope: the WiiMNavKey listener is registered once, so a render-scope read
  // would be pinned to first-render values forever.
  const handlePlayAlbum = async () => {
    const c = clientRef.current;
    if (!c) {
      setLastAction('No device connected');
      return;
    }
    resetInactivityTimer();
    const ref = usePlayerStore.getState().albumRef;
    if (!ref?.key) {
      setLastAction('No album for this track');
      return;
    }
    // A finite album supersedes any active station — stop auto-refilling, or
    // the refill would append over this album's tail (shared queue name).
    usePlayerStore.getState().setPlayerState({stationKind: null});
    setLastAction(`Loading ${ref.title}…`);
    try {
      const queue = await buildAlbumQueue({
        ratingKey: ref.key,
        title: ref.title,
        artist: ref.artist,
        // buildAlbumQueue reads only ratingKey and thumb; the rest is display.
        artistKey: '',
        thumb: ref.thumb,
        year: '',
      });
      if (!queue.length) {
        setLastAction(`No tracks in "${ref.title}"`);
        return;
      }
      await c.playAlbumQueue(queue, 0);
      setLastAction(`${ref.title} — ${ref.artist}`);
      pollStatus();
    } catch (e: any) {
      setLastAction(`Album — ${e?.message || 'error'}`);
    }
  };

  // Show what else the library holds by the current track's artist. Resolved
  // here rather than in Browse so that an artist with nothing to show says so
  // on this screen, instead of opening an empty grid. Reads the store for the
  // same reason handlePlayAlbum does.
  const handleArtist = async () => {
    resetInactivityTimer();
    const {albumRef, trackArtist, artist} = usePlayerStore.getState();
    const name = trackArtist || artist;
    setLastAction(`Finding ${name}…`);
    try {
      const found = await findArtistReleases({
        artistKey: albumRef?.artistKey || '',
        albumArtist: albumRef?.artist || '',
        trackArtist: name,
      });
      if (!found) {
        setLastAction(`Nothing else by ${name}`);
        return;
      }
      setLastAction('');
      // The catalog can take a second or more on a cold start, and being sent
      // to Browse after already having moved on would be worse than nothing.
      if (navigation.isFocused()) {
        navigation.navigate('Browse', {
          initialTab: 'artists',
          artist: found.artist,
          artistAlbums: found.albums,
        });
      }
    } catch (e: any) {
      setLastAction(`Artist — ${e?.message || 'error'}`);
    }
  };

  // Start a "radio" station: build a finite queue of station tracks and push
  // it to the WiiM. Library = random across library; Deep Cuts = never-played.
  const handleStation = async (kind: StationKind, label: string) => {
    const c = clientRef.current;
    if (!c) {
      setLastAction('No device connected');
      return;
    }
    resetInactivityTimer();
    setLastAction(`${label}…`);
    try {
      const queue = await buildStationQueue(kind, STATION_SIZE);
      if (!queue.length) {
        setLastAction(`${label}: no tracks found`);
        return;
      }
      await c.playAlbumQueue(queue, 0);
      // Mark this as a station so the poll loop keeps it refilled.
      refillAtRef.current = 0;
      usePlayerStore
        .getState()
        .setPlayerState({stationKind: kind, stationLabel: label});
      setLastAction(`${label} — auto-refilling`);
      pollStatus();
    } catch (e: any) {
      setLastAction(`${label} — ${e?.message || 'error'}`);
    }
  };

  // Reveal the volume bar and re-arm its hide timer. Called on every volume
  // press, so holding the key keeps the bar up rather than flickering it.
  const revealVolume = () => {
    setVolumeShown(true);
    clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = setTimeout(
      () => setVolumeShown(false),
      motion.volumeOverlay,
    );
  };

  // Each press moves a local target and the bar at once; the device is told
  // once, VOLUME_COMMIT_MS after the last press. Sending every press with its
  // own poll let an older poll answer land after a newer press, so the bar
  // jumped back and a held key dropped steps.
  const nudgeVolume = (delta: number) => {
    if (!clientRef.current) {
      setLastAction('No device connected');
      return;
    }
    resetInactivityTimer();
    revealVolume();
    const base = volumeTargetRef.current ?? usePlayerStore.getState().volume;
    const v = Math.min(100, Math.max(0, base + delta));
    volumeTargetRef.current = v;
    usePlayerStore.getState().setPlayerState({volume: v});
    setLastAction(`Volume ${v}`);
    clearTimeout(volumeCommitRef.current);
    volumeCommitRef.current = setTimeout(async () => {
      const target = volumeTargetRef.current;
      if (target === null) {
        return;
      }
      try {
        await clientRef.current?.setVolume(target);
      } catch (e: any) {
        setLastAction(`Volume — ${e?.message || 'error'}`);
      }
      volumeHoldUntilRef.current = Date.now() + VOLUME_HOLD_MS;
      // A press during the request has already moved the target on and
      // scheduled its own commit; only the last one hands back to the poll.
      if (volumeTargetRef.current === target) {
        volumeTargetRef.current = null;
      }
    }, VOLUME_COMMIT_MS);
  };

  const handleVolumeUp = () => nudgeVolume(5);
  const handleVolumeDown = () => nudgeVolume(-5);

  // Invoke the action for a given control key.
  const activate = (key: string) => {
    switch (key) {
      case 'prev':
        handlePrev();
        break;
      case 'play':
        handlePlayPause();
        break;
      case 'next':
        handleNext();
        break;
      case 'vdown':
        handleVolumeDown();
        break;
      case 'vup':
        handleVolumeUp();
        break;
      case 'more':
        openMenu();
        break;
      case 'lucky':
        handleFeelingLucky();
        break;
      case 'queue':
        navigation.navigate('Queue');
        break;
      case 'libradio':
        handleStation('library', 'Library Radio');
        break;
      case 'deepcuts':
        handleStation('deepcuts', 'Deep Cuts');
        break;
      case 'styleradio':
        openStyles();
        break;
      case 'recent':
        // Jump straight to Browse's Recent tab to pick a recently added album.
        navigation.navigate('Browse', {initialTab: 'recent'});
        break;
      case 'album':
        handlePlayAlbum();
        break;
      case 'artist':
        handleArtist();
        break;
      case 'browse':
        navigation.navigate('Browse');
        break;
      // Browse owns the catalog, the keyboard and the results list already.
      // Rebuilding any of that here would mean a second focus model inside an
      // overlay that drives the D-pad through its own subscription — so this
      // opens Browse with the keyboard already up instead.
      case 'search':
        navigation.navigate('Browse', {openSearch: true});
        break;
      case 'settings':
        navigation.navigate('Settings');
        break;
      case 'saver':
        setShowScreensaver(true);
        break;
    }
  };

  const openMenu = () => {
    // Second chance to warm the style list: the startup warm may have been
    // cancelled by a fast navigation or failed against a server that was not
    // up yet. Opening this menu is the only route to the picker, so it is the
    // last moment the load is still free.
    warmStyles();
    menuPosRef.current = {row: 0, col: 0};
    setMenuPos({row: 0, col: 0});
    menuOpenRef.current = true;
    setMenuOpen(true);
  };

  const closeMenu = () => {
    menuOpenRef.current = false;
    setMenuOpen(false);
  };

  // Open the Style Radio picker. The list is fetched on open rather than at
  // mount: it is one request plus a count probe per style, and a player that
  // never opens this menu should never pay for it. getStyles caches in memory
  // and on disk, so a second open is free.
  const openStyles = () => {
    stylePosRef.current = 0;
    setStylePos(0);
    styleTopRef.current = 0;
    setStyleTop(0);
    setStyleErr('');
    stylesOpenRef.current = true;
    setStylesOpen(true);
    if (styleListRef.current.length) {
      return; // already loaded this session
    }
    getStyles()
      .then(all => {
        const shown = stationStyles(all, STYLE_MIN_ALBUMS);
        styleListRef.current = shown;
        setStyleList(shown);
        if (!shown.length) {
          setStyleErr('No styles found');
        }
      })
      .catch(e => setStyleErr(e?.message || 'Could not load styles'));
  };

  const closeStyles = () => {
    stylesOpenRef.current = false;
    setStylesOpen(false);
  };

  // Start a station for one style. The tag id rides inside stationKind, so the
  // poll loop's refill rebuilds the same query with nothing extra to carry.
  const playStyle = (style: PlexStyle) => {
    closeStyles();
    handleStation(styleStation(style.key), `${style.title} Radio`);
  };

  // The overlay owns the D-pad while it is up, through its OWN subscription
  // rather than by branching inside the screen's handler.
  //
  // That works because nav/dpad.ts keeps a STACK of handlers and routes to the
  // top one: subscribing here pushes above the screen's handler, so the screen
  // stops seeing keys without either side knowing about the other, and popping
  // on close hands them straight back. Branching inside the screen's handler
  // would have been the alternative, but that handler is deliberately
  // registered once with no deps and reads everything through refs — adding a
  // second focus model to it is how it would start re-registering and dropping
  // presses again.
  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const unsub = subscribeNav((k: string) => {
      resetInactivityTimer(); // a press inside the overlay is still activity
      const {row, col} = menuPosRef.current;
      const moveMenu = (r: number, c: number) => {
        const rr = Math.min(Math.max(0, r), MENU_ROWS.length - 1);
        const cc = Math.min(Math.max(0, c), MENU_ROWS[rr].length - 1);
        menuPosRef.current = {row: rr, col: cc};
        setMenuPos({row: rr, col: cc});
      };
      if (k === 'left') {
        moveMenu(row, col - 1);
      } else if (k === 'right') {
        moveMenu(row, col + 1);
      } else if (k === 'up') {
        // From the top row up has nowhere to go, and a clamped press that does
        // nothing is a press wasted — it closes the overlay instead, the same
        // as the menu button and BACK.
        if (row === 0) {
          closeMenu();
        } else {
          moveMenu(row - 1, col);
        }
      } else if (k === 'down') {
        moveMenu(row + 1, col);
      } else if (k === 'select') {
        const {row: r, col: c} = menuPosRef.current;
        // Close FIRST: several of these navigate away, and leaving the overlay
        // mounted would keep its handler on top of the stack on the way out.
        closeMenu();
        activate(MENU_ROWS[r][c]);
      } else if (k === 'menu') {
        closeMenu();
      }
    });
    return unsub;
    // Subscribing depends only on the overlay being open; everything the
    // handler reads comes through refs, so it must not re-register per move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen]);

  // The style picker owns the D-pad while it is up, by the same stack trick the
  // ⋮ overlay uses — its own subscription pushed on top, rather than a second
  // focus model branched into an existing handler.
  useEffect(() => {
    if (!stylesOpen) {
      return;
    }
    const unsub = subscribeNav((k: string) => {
      resetInactivityTimer(); // a press inside the overlay is still activity
      const list = styleListRef.current;
      const n = list.length;
      const moveStyle = (i: number) => {
        if (i < 0 || i >= n) {
          return; // a clamped move would only repaint the same tile
        }
        stylePosRef.current = i;
        setStylePos(i);
        const top = scrollTopFor(
          Math.floor(i / STYLE_COLS),
          styleTopRef.current,
          STYLE_VISIBLE_ROWS,
        );
        if (top !== styleTopRef.current) {
          styleTopRef.current = top;
          setStyleTop(top);
          styleGridRef.current?.scrollToOffset({
            offset: top * STYLE_ROW_H,
            animated: true,
          });
        }
      };
      const i = stylePosRef.current;
      const col = i % STYLE_COLS;
      if (k === 'left') {
        // Left off the first column backs out, rather than dying against an
        // edge: it is the only press that is otherwise wasted here.
        if (col === 0) {
          closeStyles();
        } else {
          moveStyle(i - 1);
        }
      } else if (k === 'right') {
        if (col < STYLE_COLS - 1) {
          moveStyle(i + 1);
        }
      } else if (k === 'up') {
        if (i < STYLE_COLS) {
          closeStyles();
        } else {
          moveStyle(i - STYLE_COLS);
        }
      } else if (k === 'down') {
        // The last row is usually short. Down from above it should reach its
        // final tile rather than do nothing, so this clamps into the row —
        // but only from ABOVE it; on the last row itself down is a no-op, not
        // a sideways jump to the final tile.
        const lastRow = Math.floor((n - 1) / STYLE_COLS);
        if (Math.floor(i / STYLE_COLS) < lastRow) {
          const target = i + STYLE_COLS;
          moveStyle(target < n ? target : n - 1);
        }
      } else if (k === 'select') {
        const sel = list[stylePosRef.current];
        if (sel) {
          playStyle(sel);
        }
      } else if (k === 'menu' || k === 'back') {
        closeStyles();
      }
    });
    return unsub;
    // Same contract as the menu's subscription above: open/closed only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stylesOpen]);

  // Clear the volume-hide timer on unmount so it cannot fire a setState into
  // an unmounted screen. Note the double arrow: clearTimeout returns undefined,
  // so returning its result directly would register no cleanup at all.
  useEffect(() => () => clearTimeout(volumeTimerRef.current), []);
  useEffect(() => () => clearTimeout(volumeCommitRef.current), []);
  useEffect(() => () => clearTimeout(seekTimerRef.current), []);

  // Focus moves are written to the ref SYNCHRONOUSLY, not in an effect.
  // The D-pad handler computes the next position from the ref, and an effect
  // only runs after React commits — so two presses arriving before that commit
  // both read the same stale position, the second computes the same
  // destination, and one of the two presses is silently lost. Five presses,
  // three moves. It reads as lag, and it is worst at startup when the JS thread
  // is busy and commits are slowest.
  // Nudge the playhead. Presses accumulate against the PREVIEW rather than
  // against the polled position, so holding left/right walks the bar smoothly
  // instead of fighting a value that only updates every 1.5s. The device is
  // told once, SEEK_COMMIT_MS after the last press.
  const nudgeSeek = (deltaMs: number) => {
    const {duration, currentPos} = usePlayerStore.getState();
    if (!duration || duration <= 0) {
      return; // nothing playing, or a stream with no known length
    }
    const base = seekPreviewRef.current ?? currentPos;
    const next = Math.min(Math.max(0, base + deltaMs), duration);
    seekPreviewRef.current = next;
    setSeekPreview(next);
    clearTimeout(seekTimerRef.current);
    seekTimerRef.current = setTimeout(() => {
      const target = seekPreviewRef.current;
      if (target === null) {
        return;
      }
      run('Seek', () => clientRef.current!.seek(Math.round(target / 1000)));
    }, SEEK_COMMIT_MS);
  };

  // Drop the preview once the device's own position has caught up to it, so
  // the bar hands control back to the poll rather than staying frozen. A plain
  // timeout would either cut the preview off early or strand it if the seek
  // failed; comparing positions ends it exactly when reality agrees. The
  // comparison itself lives in ProgressRow, the only thing that watches the
  // playhead; this is what it calls. Stable, so the memoised row is not
  // re-rendered by a new function identity.
  const clearSeekPreview = useCallback(() => {
    seekPreviewRef.current = null;
    setSeekPreview(null);
  }, []);

  // A track change invalidates any scrub aimed at the old one.
  useEffect(() => {
    seekPreviewRef.current = null;
    setSeekPreview(null);
    clearTimeout(seekTimerRef.current);
  }, [playerState.title]);

  const moveFocus = (row: number, col: number) => {
    const c = Math.min(Math.max(0, col), ROWS[row].length - 1);
    focusPosRef.current = {row, col: c};
    setFocusRow(row);
    setFocusCol(c);
  };

  useEffect(() => {
    showScreensaverRef.current = showScreensaver;
  }, [showScreensaver]);

  // Own the D-pad only while this screen is focused. useFocusEffect runs on
  // focus and cleans up on blur, so Discovery and Now Playing never both grab
  // the D-pad at once.
  useFocusEffect(
    useCallback(() => {
      captureDpad();
      // The inactivity timer belongs to this screen being on top. Browse and
      // the rest own the D-pad while they are focused, so their presses never
      // reach resetInactivityTimer — left running, the timer would mount the
      // Skia screensaver underneath them. Arm on focus, clear on blur.
      resetInactivityTimer();

      const navSub = subscribeNav((k: string, repeat: boolean) => {
        if (showScreensaverRef.current) {
          // One press, one action: a held key (a remote being sat on) would
          // otherwise spin through every view, mounting each in turn.
          if (repeat) {
            return;
          }
          // Left and right step through SAVER_MODES, wrapping both ways.
          // Down, OK/center and BACK dismiss; the menu/options button toggles
          // the album-art progress ring. Any other key also dismisses.
          //
          // Up hides or shows the floating art and text, and deliberately does
          // NOT dismiss (on the art frame it is inert). Up and down both used
          // to pick a visualizer (starfield and metaball), so anyone
          // reaching for one the old way would otherwise be thrown back to Now
          // Playing by the fall-through. Down is the deliberate way out.
          if (k === 'left') {
            setVizIndex(i => (i - 1 + SAVER_MODES.length) % SAVER_MODES.length);
          } else if (k === 'right') {
            setVizIndex(i => (i + 1) % SAVER_MODES.length);
          } else if (k === 'up') {
            if (SAVER_MODES[vizIndexRef.current] !== 'artframe') {
              const hide = !hideOverlayRef.current;
              hideOverlayRef.current = hide;
              setHideOverlay(hide);
              saveHideOverlay(hide);
            }
          } else if (k === 'down' || k === 'select') {
            handleScreensaverExit(); // down or OK/center returns to Now Playing
          } else if (k === 'menu') {
            setShowProgressRing(p => !p); // menu button toggles the time-left ring
          } else {
            handleScreensaverExit();
          }
          return;
        }
        resetInactivityTimer();
        const {row, col} = focusPosRef.current;
        // The progress row holds a single control, so left/right there can
        // mean scrub without taking anything away from focus movement.
        const scrubbing = ROWS[row][col] === 'seek';
        if (k === 'left') {
          if (scrubbing) {
            nudgeSeek(-SEEK_STEP_MS);
          } else {
            moveFocus(row, col - 1);
          }
        } else if (k === 'right') {
          if (scrubbing) {
            nudgeSeek(SEEK_STEP_MS);
          } else {
            moveFocus(row, col + 1);
          }
        } else if (k === 'up') {
          // Up steps between the transport and volume rows as usual, but from
          // the TOP row it has nowhere to go — that dead press now opens the
          // screensaver, mirroring the down that dismisses it.
          if (row === 0) {
            setShowScreensaver(true);
          } else {
            moveFocus(row - 1, col);
          }
        } else if (k === 'down') {
          moveFocus(Math.min(ROWS.length - 1, row + 1), col);
        } else if (k === 'select') {
          const {row: r, col: c} = focusPosRef.current;
          activate(ROWS[r][c]);
        } else if (k === 'menu') {
          // The ☰ button opens the actions menu — the same overlay the ⋮
          // control opens, so the remote's menu key and the on-screen
          // affordance do the same thing. It used to jump straight to the art
          // frame; that moved into the overlay rather than being lost.
          openMenu();
        }
      });

      const mediaSub = DeviceEventEmitter.addListener(
        'WiiMRemoteKey',
        (key: string) => {
          if (showScreensaverRef.current) {
            handleScreensaverExit();
            return;
          }
          if (key === 'playPause') {
            handlePlayPause();
          } else if (key === 'next') {
            handleNext();
          } else if (key === 'prev') {
            handlePrev();
          }
        },
      );

      // Hardware BACK exits the screensaver and is consumed so it does not close
      // the app. When the screensaver is not up, fall through to default behavior.
      const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
        // The style picker sits above the ⋮ overlay, so it is checked first.
        if (stylesOpenRef.current) {
          closeStyles();
          return true;
        }
        if (menuOpenRef.current) {
          closeMenu();
          return true;
        }
        if (showScreensaverRef.current) {
          handleScreensaverExit();
          return true;
        }
        return false;
      });

      // Note: we intentionally do NOT setCaptureDpad(false) on blur. Whichever
      // screen gains focus sets the desired value on focus, which avoids a race
      // where the old screen's blur cleanup runs after the new screen's focus.
      return () => {
        navSub();
        mediaSub.remove();
        backSub.remove();
        clearInactivityTimer();
      };
      // The D-pad listener is registered ONCE and reads live values through
      // refs. Listing these handlers would re-register it on every render — the
      // exact bug that made Browse silently stop playing.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  if (showScreensaver) {
    const mode = SAVER_MODES[vizIndex];
    // The art frame is a full screen of its own rather than a shader, so it
    // replaces the Screensaver outright instead of being a visualizer inside
    // it. The nav handler above still owns the keys either way.
    if (mode === 'artframe') {
      return <ArtFrame />;
    }
    return (
      <Screensaver
        visualizer={mode}
        showProgressRing={showProgressRing}
        hideOverlay={hideOverlay}
      />
    );
  }

  const tier = resTier();
  const contextLine = whyThisLine(playerState.context);

  return (
    <View style={styles.container}>
      {albumArt ? (
        <Image
          source={{uri: sizedArt(albumArt, BACKDROP_PX)}}
          style={styles.bg}
          resizeMode="cover"
          blurRadius={
            sizedArt(albumArt, BACKDROP_PX) === albumArt ? 8 : BACKDROP_BLUR
          }
        />
      ) : null}
      {/* Bottom-weighted, so the art stays bright up top and the darkness sits
          under the metadata where the contrast is actually needed. */}
      <Scrim />

      <View style={styles.header}>
        {/* focusable={false} is load-bearing, not tidiness. This app owns the
            D-pad (src/nav/dpad.ts) because Fire OS draws no highlight, but
            Android's OWN focus system is still live underneath — and a
            natively focused View gets clicked by DPAD_CENTER regardless of
            what the app's handler does with the same press. On return from
            Discovery, native focus lands on the first focusable view in this
            tree, which is this button, so the next OK press anywhere on Now
            Playing bounced straight back to Discovery. Verified by logging
            this onPress: it fired 14s after the visit, with no touch. Any
            Touchable on a screen that captures the D-pad needs this. */}
        <Pressable
          focusable={false}
          onPress={() => navigation.navigate('Discovery')}>
          <Text style={[styles.deviceButton, {color: accentText}]}>
            {selectedDevice?.name}
          </Text>
        </Pressable>
        {connection === 'reconnecting' ? (
          <Text style={styles.reconnecting}>reconnecting…</Text>
        ) : null}
      </View>

      <View style={styles.hero}>
        <AlbumCover uri={albumArt} accent={accent} />

        <View style={styles.info}>
          <Text style={styles.title} numberOfLines={2}>
            {displayTitle(
              playerState.title,
              playerState.trackNumber,
              showTrackNumber,
            )}
          </Text>
          <Text style={[styles.artist, {color: accentText}]} numberOfLines={1}>
            {playerState.trackArtist || playerState.artist}
          </Text>
          <Text style={styles.album} numberOfLines={1}>
            {playerState.album}
          </Text>
          {contextLine ? (
            <Text style={styles.context} numberOfLines={1}>
              {contextLine}
            </Text>
          ) : null}

          {tier ? (
            <View style={styles.formatRow}>
              <View style={[styles.badge, {backgroundColor: tier.bg}]}>
                <Text style={[styles.badgeText, {color: tier.fg}]}>
                  {tier.label}
                </Text>
              </View>
            </View>
          ) : null}

          <ProgressRow
            seekPreview={seekPreview}
            focused={focusedKey === 'seek'}
            accent={accent}
            onCaughtUp={clearSeekPreview}
          />

          <View style={styles.transport}>
            {(
              [
                ['prev', 'prev'],
                ['play', playerState.status === 'play' ? 'pause' : 'play'],
                ['next', 'next'],
                ['more', 'more'],
              ] as [string, IconName][]
            ).map(([key, icon]) => (
              <Focusable
                key={key}
                focused={focusedKey === key}
                ringColor={accent}
                style={styles.control}>
                <Icon
                  name={icon}
                  size={key === 'play' ? 34 : 26}
                  color={focusedKey === key ? accent : color.textPrimary}
                />
              </Focusable>
            ))}
          </View>

          {/* The volume controls stay focusable at all times; only the BAR is
              transient, so the row never changes height as it appears. */}
          <View style={styles.volumeRow}>
            <Focusable
              focused={focusedKey === 'vdown'}
              ringColor={accent}
              style={styles.control}>
              <Icon
                name="volumeDown"
                size={22}
                color={focusedKey === 'vdown' ? accent : color.textPrimary}
              />
            </Focusable>
            <Focusable
              focused={focusedKey === 'vup'}
              ringColor={accent}
              style={styles.control}>
              <Icon
                name="volumeUp"
                size={22}
                color={focusedKey === 'vup' ? accent : color.textPrimary}
              />
            </Focusable>
            <VolumeBar
              shown={volumeShown || focusRow === 2}
              value={playerState.volume}
              accent={accent}
            />
          </View>
        </View>
      </View>

      {lastAction ? <Text style={styles.statusLine}>{lastAction}</Text> : null}

      {menuOpen ? (
        <View style={styles.menuOverlay}>
          <View style={styles.menuGrid}>
            {MENU_ROWS.map((row, r) => (
              <View key={r} style={styles.menuRow}>
                {row.map((key, c) => {
                  const meta = MENU_META[key];
                  const on = menuPos.row === r && menuPos.col === c;
                  if (isSearchRow(key)) {
                    return (
                      <Focusable
                        key={key}
                        focused={on}
                        scale={1.01}
                        ringColor={accent}
                        style={styles.menuSearchBar}>
                        <Icon
                          name={meta.icon}
                          size={22}
                          color={on ? accent : color.textDim}
                        />
                        <Text style={styles.menuSearchLabel} numberOfLines={1}>
                          {meta.label}
                        </Text>
                      </Focusable>
                    );
                  }
                  return (
                    <Focusable
                      key={key}
                      focused={on}
                      scale={1.06}
                      ringColor={accent}
                      style={styles.menuItem}>
                      <Icon
                        name={meta.icon}
                        size={30}
                        color={on ? accent : color.textPrimary}
                      />
                      <Text style={styles.menuLabel}>{meta.label}</Text>
                    </Focusable>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {stylesOpen ? (
        <View style={[styles.menuOverlay, styles.styleOverlay]}>
          <View style={styles.styleHeader}>
            <Icon name="styles" size={26} color={accent} />
            <Text style={styles.styleTitle}>Style Radio</Text>
            <Text style={styles.styleHint}>
              {styleList.length ? `${styleList.length} styles` : ''}
            </Text>
          </View>
          {styleErr ? (
            <Text style={styles.styleMessage}>{styleErr}</Text>
          ) : !styleList.length ? (
            <Text style={styles.styleMessage}>Loading styles…</Text>
          ) : (
            <>
              <FlatList
                ref={styleGridRef}
                data={styleList}
                keyExtractor={it => it.key}
                numColumns={STYLE_COLS}
                style={styles.styleGrid}
                contentContainerStyle={styles.styleGridContent}
                columnWrapperStyle={styles.styleGridRow}
                scrollEnabled={false}
                showsVerticalScrollIndicator={false}
                initialNumToRender={STYLE_VISIBLE_ROWS * STYLE_COLS}
                renderItem={({item, index}) => {
                  const on = index === stylePos;
                  return (
                    <Focusable
                      focused={on}
                      scale={1.04}
                      ringColor={accent}
                      style={on ? styles.styleCardOn : styles.styleCard}>
                      <View
                        style={[
                          styles.styleChip,
                          {backgroundColor: styleChip(item.title, on)},
                        ]}>
                        <Icon
                          name="radio"
                          size={17}
                          color={styleGlyph(item.title, on)}
                        />
                      </View>
                      <Text
                        style={[
                          styles.styleName,
                          on ? styles.styleNameOn : null,
                        ]}
                        numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.styleCount}>{item.albums}</Text>
                    </Focusable>
                  );
                }}
              />
              {styleRows > STYLE_VISIBLE_ROWS ? (
                <View style={styles.styleRail}>
                  <View
                    style={[
                      styles.styleRailThumb,
                      {
                        height: `${(STYLE_VISIBLE_ROWS / styleRows) * 100}%`,
                        top: `${(styleTop / styleRows) * 100}%`,
                        backgroundColor: accent,
                      },
                    ]}
                  />
                </View>
              ) : null}
              <Text style={styles.styleFooter} numberOfLines={1}>
                {focusedStyle
                  ? `OK plays a ${STATION_SIZE}-track ${focusedStyle.title} station, drawn from ${focusedStyle.albums} albums`
                  : ''}
              </Text>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

// Album art that cross-fades on track change instead of popping.
//
// Two stacked images: the outgoing one stays mounted underneath at full opacity
// while the incoming one fades in over it. Fading the NEW image in (rather than
// the old one out) is what avoids a flash of background mid-change — there is
// never a moment when neither is opaque.
//
// The fade is keyed on the art URL, not on the track id: two tracks from the
// same album share a cover, and re-fading identical art reads as a glitch.
const fmt = (ms: number) => {
  if (!ms || ms < 0) {
    return '0:00';
  }
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
};

// The elapsed time, the bar and the total. This is the ONLY part of the screen
// that follows the playhead, so it subscribes to the position itself: the 1.5s
// poll re-renders this row and nothing above it.
const ProgressRow = React.memo(function ProgressRow({
  seekPreview,
  focused,
  accent,
  onCaughtUp,
}: {
  seekPreview: number | null; // where a scrub in flight is headed, else null
  focused: boolean;
  accent: string;
  onCaughtUp: () => void; // the device has reached the preview; drop it
}) {
  const currentPos = usePlayerStore(s => s.currentPos);
  const duration = usePlayerStore(s => s.duration);

  useEffect(() => {
    if (seekPreview !== null && Math.abs(currentPos - seekPreview) < 3000) {
      onCaughtUp();
    }
  }, [currentPos, seekPreview, onCaughtUp]);

  // While scrubbing the bar follows the preview; otherwise it follows the
  // device. Same expression either way, only the numerator changes.
  const shownPos = seekPreview ?? currentPos;
  const progressPct =
    duration > 0 ? Math.min(100, (shownPos / duration) * 100) : 0;

  return (
    <View style={styles.progressRow}>
      <Text style={styles.time}>{fmt(shownPos)}</Text>
      <View
        style={[
          styles.progressBar,
          // Focus on a 4dp line needs to read from a sofa: the bar grows
          // and takes the accent as a track tint, rather than the border
          // a Focusable would draw around a hairline.
          focused && styles.progressBarFocused,
        ]}>
        <View
          style={[
            styles.progressFill,
            {backgroundColor: accent, width: `${progressPct}%`},
          ]}
        />
        {/* Position dot at the fill head — the one cue that reads as a
            scrubbing player rather than a loading bar. */}
        <View
          style={[
            styles.progressDot,
            focused && styles.progressDotFocused,
            {backgroundColor: accent, left: `${progressPct}%`},
          ]}
        />
      </View>
      <Text style={styles.time}>{fmt(duration)}</Text>
    </View>
  );
});

function AlbumCover({uri, accent}: {uri?: string; accent: string}) {
  const [layers, setLayers] = useState<{prev?: string; next?: string}>({
    next: uri,
  });
  // Tracks what is currently on top. A ref rather than reading `layers` in the
  // effect, so the effect does not have to depend on the state it sets.
  const shownRef = useRef(uri);
  const opacity = useSharedValue(1);
  const [failed, setFailed] = useState<string | undefined>();

  useEffect(() => {
    if (shownRef.current === uri) {
      return;
    }
    const outgoing = shownRef.current;
    shownRef.current = uri;
    // Drop the incoming layer to transparent BEFORE it paints, so the first
    // frame of the new cover is not a hard cut. Done here in the effect body,
    // never inside the setState updater — an updater must be pure, and React
    // is free to call it more than once per commit.
    opacity.value = 0;
    opacity.value = withTiming(1, {duration: motion.crossFade});
    setFailed(undefined);
    setLayers({prev: outgoing, next: uri});
  }, [uri, opacity]);

  const topStyle = useAnimatedStyle(() => ({opacity: opacity.value}));

  const {under, top} = coverLayers(layers.prev, layers.next, failed);

  const empty = (
    <View style={[styles.cover, styles.coverEmpty, {borderColor: accent}]}>
      <Icon name="album" size={COVER * 0.4} color={accent} />
    </View>
  );

  return (
    <View style={styles.coverStack}>
      {under ? (
        <Image
          source={{uri: sizedArt(under, COVER_PX)}}
          style={[styles.cover, styles.coverUnder, {borderColor: accent}]}
          resizeMode="cover"
        />
      ) : null}
      {top ? (
        <Animated.Image
          source={{uri: sizedArt(top, COVER_PX)}}
          onError={() => setFailed(top)}
          style={[styles.cover, {borderColor: accent}, topStyle]}
          resizeMode="cover"
        />
      ) : (
        empty
      )}
    </View>
  );
}

// Volume bar that fades rather than unmounting. Kept as its own component so
// the fade lives in one useAnimatedStyle instead of re-rendering the hero on
// every volume press, and so the row keeps its height whether or not the bar
// is showing — a bar that unmounted would shift the transport row under it.
function VolumeBar({
  shown,
  value,
  accent,
}: {
  shown: boolean;
  value: number;
  accent: string;
}) {
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withTiming(shown ? 1 : 0, {duration: 180});
  }, [shown, opacity]);
  const style = useAnimatedStyle(() => ({opacity: opacity.value}));

  return (
    <Animated.View style={[styles.volumeBar, style]}>
      <View
        style={[
          styles.volumeFill,
          {backgroundColor: accent, width: `${value}%`},
        ]}
      />
    </Animated.View>
  );
}

// The style picker's tile, shared by the idle and focused variants below.
const STYLE_CARD = {
  width: STYLE_CARD_W,
  height: STYLE_CARD_H,
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  paddingHorizontal: 12,
  gap: space.sm,
  borderRadius: radius.md,
  backgroundColor: 'rgba(255,255,255,0.06)',
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.bg,
    // Fire TV overscan-safe insets.
    //
    // The bottom inset used to be 110 — 20% of the 540dp screen — because the
    // old layout ended in a footer row of Browse / Settings / Screensaver
    // buttons that this TV's crop would otherwise eat. Those moved into the ⋮
    // overlay, which centres itself, so nothing is anchored to the bottom edge
    // any more and the reserve became dead space under the hero.
    //
    // 24 is kept rather than 0 because the transient status line still sits
    // below the hero, and a real panel does crop a few percent.
    paddingHorizontal: 48,
    paddingTop: 12,
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.sm,
  },
  deviceButton: {
    ...type.body,
    fontWeight: 'bold',
  },
  reconnecting: {
    ...type.caption,
    color: color.warn,
    fontWeight: '600',
    ...onArt,
  },
  // Album art blown up to fill the whole screen as a blurred background. Scaled
  // up slightly so the blur does not reveal soft edges at the screen borders.
  bg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    transform: [{scale: 1.1}],
  },
  hero: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xl,
  },
  // Fixed box so the two cross-fading layers stack without either affecting
  // layout, and so the metadata column never shifts as art loads.
  coverStack: {
    width: COVER,
    height: COVER,
  },
  coverUnder: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  cover: {
    width: COVER,
    height: COVER,
    borderRadius: radius.md,
    // Accent-tinted hairline: enough to separate the cover from a dark blurred
    // version of itself, not enough to read as a frame.
    borderWidth: 1,
  },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  info: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    ...type.hero,
    color: color.textPrimary,
    marginBottom: space.xs,
    ...onArt,
  },
  artist: {
    ...type.title,
    marginBottom: 2,
    ...onArt,
  },
  album: {
    ...type.body,
    color: color.textSecondary,
    fontWeight: '400',
    ...onArt,
  },
  // The "why this?" line. A step down from the album line in both size and
  // weight so it reads as an annotation, not a fourth title.
  context: {
    ...type.label,
    color: color.textSecondary,
    fontWeight: '400',
    marginTop: 2,
    ...onArt,
  },
  formatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: space.sm,
  },
  // Quality-tier pill. It says the TIER — HI-RES / LOSSLESS / LOSSY — never the
  // codec; LOSSY alone also carries the kbps (see resTier).
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  badgeText: {
    ...type.badge,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.md,
  },
  time: {
    ...type.caption,
    color: color.textDim,
    marginHorizontal: space.sm,
    ...onArt,
  },
  progressBar: {
    flex: 1,
    height: 4,
    backgroundColor: color.track,
    borderRadius: 2,
  },
  progressBarFocused: {
    height: 8,
    borderRadius: 4,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  progressDotFocused: {
    top: -5,
    width: 18,
    height: 18,
    borderRadius: 9,
    marginLeft: -9,
  },
  progressDot: {
    position: 'absolute',
    top: -3,
    width: 10,
    height: 10,
    borderRadius: 5,
    // Pull back by half its width so the dot is centred ON the fill head
    // rather than starting at it.
    marginLeft: -5,
  },
  transport: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.md,
    gap: space.md,
  },
  // The two speaker buttons sit ADJACENT, like the transport row above them,
  // and the bar is positioned absolutely beside them rather than laid out
  // between them.
  //
  // Two earlier goes at this were both wrong on the TV. flex:1 stretched the
  // row the full width of the screen and stranded the speakers at opposite
  // edges; a fixed 260dp bar still left a dead gap between them whenever it was
  // faded out. An opacity-0 view keeps its space — the fix is for the bar not
  // to occupy the row at all.
  volumeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: space.sm,
    gap: space.sm,
  },
  // One control box for every icon button. Fixed size so focus scaling never
  // reflows the row, and transparent so the icon carries the meaning.
  control: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  volumeBar: {
    // Absolute, so the row's width never depends on whether it is showing.
    // left clears the two 52dp buttons plus their 8dp gap, with a little air.
    position: 'absolute',
    left: 132,
    width: 260,
    height: 4,
    backgroundColor: color.track,
    borderRadius: 2,
  },
  volumeFill: {
    height: '100%',
    borderRadius: 2,
  },
  statusLine: {
    ...type.caption,
    color: color.textDim,
    textAlign: 'center',
    marginBottom: 2,
    ...onArt,
  },
  // The ⋮ overlay. Covers the whole screen including the container padding,
  // so it is positioned against the screen rather than laid out in the stack.
  menuOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6,6,6,0.90)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuGrid: {
    gap: space.md,
  },
  menuRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.md,
  },
  menuItem: {
    width: 190,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  menuLabel: {
    ...type.label,
    color: color.textPrimary,
  },
  // Width is derived from the tile grid rather than typed as a number, so the
  // bar keeps lining up with the three columns if a tile ever resizes.
  menuSearchBar: {
    width: 190 * MENU_COLS + space.md * (MENU_COLS - 1),
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  // A heavier scrim than the ⋮ overlay's. That one is nine large tiles with
  // plenty of space between them, where the cover showing through reads as
  // depth; this is a dense grid of small type, where the same bleed puts the
  // hero's title straight through the style names.
  styleOverlay: {
    backgroundColor: '#040404',
  },
  styleHeader: {
    position: 'absolute',
    top: 28,
    left: STYLE_PAD,
    right: STYLE_PAD,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  styleTitle: {
    ...type.label,
    color: color.textPrimary,
    flex: 1,
  },
  styleHint: {
    ...type.label,
    fontWeight: '400',
    color: color.textDim,
  },
  styleMessage: {
    ...type.label,
    fontWeight: '400',
    color: color.textDim,
  },
  // The grid is absolutely placed under the header rather than laid out with
  // it: menuOverlay centres its children, and a centred list would drift up and
  // down as the row count changed.
  styleGrid: {
    position: 'absolute',
    top: 70,
    left: STYLE_PAD,
    right: STYLE_PAD,
    height: STYLE_LIST_H,
  },
  styleGridContent: {
    paddingBottom: STYLE_GAP,
  },
  styleGridRow: {
    gap: STYLE_GAP,
    marginBottom: STYLE_GAP,
  },
  styleCard: STYLE_CARD,
  // The focused tile lifts its own fill as well as taking Focusable's ring.
  // In a grid of identical rectangles the ring alone is a thin outline that the
  // eye loses on a glance; the fill is what carries at 10 feet.
  //
  // Spread from one const rather than composed as an array: Focusable takes a
  // single ViewStyle and reads borderRadius off it to size the ring, so an
  // array would both fail to typecheck and lose the rounded corners.
  styleCardOn: {...STYLE_CARD, backgroundColor: 'rgba(255,255,255,0.14)'},
  // Holds the per-style coloured glyph. Square, so 52 of them make a column of
  // consistent landmarks down the left edge of each tile.
  styleChip: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  styleName: {
    ...type.label,
    color: color.textSecondary,
    flex: 1,
  },
  styleNameOn: {
    ...type.label,
    color: color.textPrimary,
    flex: 1,
  },
  // Where the grid sits in the full list. 52 styles are 13 rows and six show at
  // a time, so without this there is nothing on screen to say whether the list
  // is two rows deep or twenty.
  styleRail: {
    position: 'absolute',
    top: 70,
    right: 18,
    width: 3,
    height: STYLE_LIST_H,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  styleRailThumb: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderRadius: radius.pill,
  },
  // What OK will actually do, for the focused style. The grid says which styles
  // exist; it does not say that choosing one replaces what is playing, which is
  // worth knowing BEFORE the press rather than after.
  styleFooter: {
    position: 'absolute',
    left: STYLE_PAD,
    right: STYLE_PAD,
    bottom: 26,
    ...type.caption,
    color: color.textDim,
  },
  // The album count, dim and secondary. It is the difference between a station
  // with 600 records behind it and one with 40, which the name alone hides.
  styleCount: {
    ...type.label,
    fontWeight: '400',
    color: color.textDim,
  },
  menuSearchLabel: {
    ...type.label,
    fontWeight: '400',
    color: color.textDim,
    flex: 1,
  },
});
