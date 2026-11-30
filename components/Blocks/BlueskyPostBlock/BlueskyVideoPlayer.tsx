import { useEffect, useRef, useState } from "react";

type Props = {
  playlist: string;
  thumbnail?: string;
  alt?: string;
  aspectRatio: number;
  className?: string;
};

export const BlueskyVideoPlayer = (props: Props) => {
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);

  useEffect(() => {
    if (!playing) return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    setLoading(true);
    setError(false);

    const reportError = (reason: string, details?: unknown) => {
      if (cancelled) return;
      console.error("Bluesky video playback failed", {
        playlist: props.playlist,
        reason,
        details,
      });
      setLoading(false);
      setError(true);
    };
    const onVideoError = () =>
      reportError("media element error", {
        code: video.error?.code,
        message: video.error?.message,
      });
    video.addEventListener("error", onVideoError);

    // A rejected play() is usually an autoplay block, not a broken stream:
    // leave the native controls usable instead of showing the error overlay.
    const play = () => video.play().catch(() => setLoading(false));

    const playNativelyOr = (reason: string, details?: unknown) => {
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = props.playlist;
        play();
      } else {
        reportError(reason, details);
      }
    };

    // hls.js first: Chrome now reports native HLS support via canPlayType,
    // but its built-in player can't play Bluesky's streams. iOS Safari has no
    // MediaSource, so it falls through to its native player.
    import("hls.js")
      .then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) {
          playNativelyOr("HLS is unsupported by this browser");
          return;
        }
        const hls = new Hls();
        hlsRef.current = hls;
        hls.loadSource(props.playlist);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          play();
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) reportError("fatal HLS error", data);
        });
      })
      .catch((cause) => {
        if (cancelled) return;
        playNativelyOr("could not load hls.js", cause);
      });

    return () => {
      cancelled = true;
      video.removeEventListener("error", onVideoError);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute("src");
      video.load();
    };
  }, [playing, props.playlist]);

  return (
    <div
      className={`videoEmbed rounded-md overflow-hidden relative w-full ${props.className || ""}`}
      style={{ aspectRatio: String(props.aspectRatio) }}
    >
      {!playing && props.thumbnail && (
        <img
          src={props.thumbnail}
          alt={props.alt || "Video thumbnail"}
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
      {playing && (
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full object-cover bg-black"
          controls
          playsInline
          poster={props.thumbnail}
          onPlaying={() => setLoading(false)}
        />
      )}
      {!playing && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setPlaying(true);
          }}
          aria-label="Play video"
          className="absolute inset-0 flex items-center justify-center group"
        >
          <div className="absolute inset-0 bg-primary opacity-40 group-hover:opacity-30 transition-opacity" />
          <div className="relative flex items-center justify-center w-14 h-14 rounded-full bg-bg-page/90 group-hover:bg-bg-page transition-colors">
            <svg
              viewBox="0 0 24 24"
              className="w-6 h-6 ml-1"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
        </button>
      )}
      {error && (
        <div
          role="alert"
          className="absolute inset-0 flex items-center justify-center bg-black/75 px-3 text-center text-xs text-white"
        >
          This video could not be played.
        </div>
      )}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-white text-xs italic">Loading…</div>
        </div>
      )}
    </div>
  );
};
