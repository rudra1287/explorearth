import {
  useRef, useState, type ChangeEvent, type CSSProperties, type SyntheticEvent
} from 'react';
import { Download, Pause, Play } from 'lucide-react';

type Props = {
  src: string;
  fileName: string;
  size: number;
};

const WAVEFORM = [
  20, 34, 24, 43, 30, 55, 37, 28, 48, 65, 36, 24, 42, 58, 31, 47, 70, 38, 26,
  51, 34, 62, 42, 28, 54, 72, 39, 25, 45, 59, 33, 48, 66, 36, 24, 50, 40, 61,
  30, 46, 68, 34, 23, 53, 39, 58, 29, 44, 64, 35, 25, 49, 37, 60, 31, 45, 67
];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function fileSizeLabel(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AudioMessagePlayer({ src, fileName, size }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const title = fileName.toLowerCase().startsWith('voice-message')
    ? 'Voice message'
    : fileName;

  function updateDuration(event: SyntheticEvent<HTMLAudioElement>) {
    const value = event.currentTarget.duration;
    if (Number.isFinite(value)) setDuration(value);
  }

  function seek(event: ChangeEvent<HTMLInputElement>) {
    const nextTime = Number(event.currentTarget.value);
    if (!Number.isFinite(nextTime) || !audioRef.current) return;
    audioRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().then(() => setError('')).catch((playError: unknown) => {
        setPlaying(false);
        setError(playError instanceof DOMException && playError.name === 'NotAllowedError'
          ? 'Tap play again to allow audio playback.'
          : 'This audio file could not be played in your browser.');
      });
    } else {
      audio.pause();
    }
  }

  return (
    <div className="chat-audio-player">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={updateDuration}
        onDurationChange={updateDuration}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaying(false);
          setError('Audio could not be loaded. Check your connection and try again.');
        }}
      />
      <div className="chat-audio-main">
        <button
          className="chat-audio-play"
          type="button"
          onClick={togglePlayback}
          aria-label={playing ? 'Pause audio message' : 'Play audio message'}
        >
          {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </button>
        <div className="chat-audio-track">
          <strong title={fileName}>{title}</strong>
          <div
            className="chat-audio-waveform"
            style={{ '--audio-progress': `${progress}%` } as CSSProperties}
            aria-hidden="true"
          >
            {WAVEFORM.map((height, index) => (
              <i
                key={`${index}-${height}`}
                style={{ height: `${height}%` }}
                className={index / WAVEFORM.length * 100 <= progress ? 'played' : ''}
              />
            ))}
          </div>
          <input
            className="chat-audio-seek"
            type="range"
            min="0"
            max={duration || 0}
            step="0.1"
            value={Math.min(currentTime, duration)}
            onChange={seek}
            aria-label="Seek audio message"
            disabled={!duration}
            style={{ '--audio-progress': `${progress}%` } as CSSProperties}
          />
          <div className="chat-audio-meta">
            <span>{formatTime(currentTime)} <i /> {formatTime(duration)}</span>
            <span>{fileSizeLabel(size)}</span>
          </div>
        </div>
        <a
          className="chat-audio-download"
          href={src}
          download={fileName}
          aria-label={`Download ${fileName}`}
          title="Download audio"
        >
          <Download size={15} />
        </a>
      </div>
      {error && <p className="chat-audio-error" role="alert">{error}</p>}
    </div>
  );
}
