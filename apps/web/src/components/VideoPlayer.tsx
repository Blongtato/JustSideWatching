import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import videojs from 'video.js';
import type Player from 'video.js/dist/types/player';
import 'video.js/dist/video-js.css';

export interface PlayerHandle {
  player: () => Player | null;
}

interface Props {
  src: string;
  type: string;
  poster?: string | null;
  startAt?: number;
  subtitles: Array<{ lang: string; label: string; url: string }>;
  onTime?: (position: number, duration: number) => void;
  onPause?: (position: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
  onWaiting?: (waiting: boolean) => void;
}

const MEDIA_ERRORS: Record<number, string> = {
  1: 'Playback was aborted.',
  2: 'A network error interrupted playback. The source may have stopped responding.',
  3: 'The video could not be decoded. The file may be corrupt or use an unsupported codec.',
  4: 'This video format is not supported by your browser, or the source is unavailable.',
};

/** Thin React wrapper around a Video.js instance. Re-initialises when the source changes. */
export const VideoPlayer = forwardRef<PlayerHandle, Props>(function VideoPlayer(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const playerRef = useRef<Player | null>(null);
  const cb = useRef(props);
  cb.current = props;
  useImperativeHandle(ref, () => ({ player: () => playerRef.current }));

  useEffect(() => {
    const el = document.createElement('video-js');
    el.classList.add('nexus-player', 'vjs-big-play-centered');
    // Needed for cross-origin subtitles/HLS when the API lives on another origin (stream URLs carry their own token).
    el.setAttribute('crossorigin', 'anonymous');
    container.current!.appendChild(el);
    const player = videojs(el, {
      controls: true,
      autoplay: true,
      preload: 'auto',
      fill: true,
      responsive: true,
      poster: props.poster ?? undefined,
      playbackRates: [0.5, 0.75, 1, 1.25, 1.5, 2],
      userActions: { hotkeys: false, doubleClick: true },
      html5: { vhs: { overrideNative: true, enableLowInitialPlaylist: true }, nativeAudioTracks: false, nativeTextTracks: false },
      controlBar: { skipButtons: { forward: 10, backward: 10 }, remainingTimeDisplay: { displayNegative: false } },
      sources: [{ src: props.src, type: props.type }],
    });
    playerRef.current = player;
    for (const t of props.subtitles) player.addRemoteTextTrack({ kind: 'subtitles', srclang: t.lang, label: t.label, src: t.url }, false);

    let resumed = false;
    player.on('loadedmetadata', () => {
      if (!resumed && cb.current.startAt && cb.current.startAt > 1) {
        resumed = true;
        player.currentTime(cb.current.startAt);
      }
    });
    let last = 0;
    player.on('timeupdate', () => {
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      cb.current.onTime?.(player.currentTime() ?? 0, player.duration() ?? 0);
    });
    player.on('pause', () => cb.current.onPause?.(player.currentTime() ?? 0, player.duration() ?? 0));
    player.on('ended', () => cb.current.onEnded?.());
    player.on('waiting', () => cb.current.onWaiting?.(true));
    player.on('playing', () => cb.current.onWaiting?.(false));
    player.on('error', () => {
      const err = player.error();
      cb.current.onError?.(err ? MEDIA_ERRORS[err.code] ?? err.message ?? 'Playback failed.' : 'Playback failed.');
    });
    return () => {
      player.dispose();
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.src]);

  return <div ref={container} data-vjs-player className="absolute inset-0" />;
});
