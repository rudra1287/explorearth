import { useEffect, useRef, useState } from 'react';
import {
  Expand, Mic, MicOff, Phone, PhoneOff, ShieldCheck, UserRound, Video, VideoOff
} from 'lucide-react';
import type { CallMedia, ChatPeer } from './chatApi';
import './CallOverlay.css';

export type CallUiState = {
  callId: string;
  conversationId: string;
  peer: ChatPeer;
  media: CallMedia;
  role: 'caller' | 'callee';
  status: 'incoming' | 'outgoing' | 'connecting' | 'active';
};

type Props = {
  call: CallUiState | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  videoEnabled: boolean;
  error: string;
  onAccept: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleVideo: () => void;
};

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
}

export default function CallOverlay({
  call,
  localStream,
  remoteStream,
  muted,
  videoEnabled,
  error,
  onAccept,
  onEnd,
  onToggleMute,
  onToggleVideo
}: Props) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const [fullscreenError, setFullscreenError] = useState('');

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
  }, [localStream, remoteStream, videoEnabled]);

  if (!call) {
    return error
      ? <p className="call-toast" role="alert">{error}</p>
      : null;
  }

  const statusText = call.status === 'incoming'
    ? 'Incoming call'
    : call.status === 'outgoing'
      ? 'Calling…'
      : call.status === 'connecting'
        ? 'Connecting…'
        : call.media === 'video' ? 'Video call' : 'Audio call';

  async function toggleFullscreen() {
    if (!panelRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      setFullscreenError('');
      return;
    }
    await panelRef.current.requestFullscreen();
    setFullscreenError('');
  }

  return (
    <div className="call-overlay" role="dialog" aria-modal="true" aria-label={`${call.media} call with ${call.peer.displayName}`}>
      <section ref={panelRef} className={`call-panel${call.media === 'video' ? ' video-call' : ''}`}>
        {call.media === 'video' ? (
          <div className="call-video-layout">
            <div className="call-video-stage">
              {remoteStream ? (
                <video ref={remoteVideoRef} className="call-remote-video" autoPlay playsInline />
              ) : (
                <div className="call-peer-placeholder">
                  <span className="call-avatar">
                    <UserRound size={43} strokeWidth={1.7} />
                  </span>
                  <strong>{call.peer.displayName}</strong>
                  <span>{statusText}</span>
                </div>
              )}
              {remoteStream && (
                <div className="call-nameplate">
                  <strong>{call.peer.displayName}</strong>
                  <span>{statusText}</span>
                </div>
              )}
              <button
                className="call-fullscreen"
                type="button"
                onClick={() => {
                  void toggleFullscreen().catch(() => {
                    setFullscreenError('Full screen is unavailable in this browser.');
                  });
                }}
                aria-label="Toggle full screen"
                title="Toggle full screen"
              >
                <Expand size={16} />
              </button>
              <div className="call-video-controls">
                {call.status === 'incoming' ? (
                  <>
                    <button className="call-control decline" type="button" onClick={onEnd} aria-label="Decline call">
                      <PhoneOff size={19} />
                    </button>
                    <button className="call-control accept" type="button" onClick={onAccept} aria-label="Accept call">
                      <Phone size={19} />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className={`call-control${muted ? ' selected' : ''}`}
                      type="button"
                      onClick={onToggleMute}
                      aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                      aria-pressed={muted}
                    >
                      {muted ? <MicOff size={18} /> : <Mic size={18} />}
                    </button>
                    <button
                      className={`call-control${!videoEnabled ? ' selected' : ''}`}
                      type="button"
                      onClick={onToggleVideo}
                      aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
                      aria-pressed={!videoEnabled}
                    >
                      {videoEnabled ? <Video size={18} /> : <VideoOff size={18} />}
                    </button>
                    <button className="call-control decline" type="button" onClick={onEnd} aria-label="End call">
                      <PhoneOff size={19} />
                    </button>
                  </>
                )}
              </div>
              <div className="call-stage-footer">
                <span><ShieldCheck size={14} /> Private call</span>
                <span><UserRound size={14} /> 2 participants</span>
              </div>
              {(error || fullscreenError) && (
                <p className="call-error" role="alert">{error || fullscreenError}</p>
              )}
            </div>
            <aside className="call-participant-card">
              <div className="call-participant-heading">
                <strong>You</strong>
                <span>{muted ? 'Muted' : 'Connected'}</span>
              </div>
              {localStream && videoEnabled ? (
                <video
                  ref={localVideoRef}
                  className="call-local-video"
                  autoPlay
                  playsInline
                  muted
                />
              ) : (
                <div className="call-self-placeholder">
                  <span className="call-avatar"><UserRound size={35} strokeWidth={1.7} /></span>
                  <span>{videoEnabled ? 'Camera preview' : 'Camera off'}</span>
                </div>
              )}
              <span className="call-participant-name">Your camera preview</span>
            </aside>
          </div>
        ) : (
          <>
            <header className="call-panel-header">
              <div>
                <span>{statusText}</span>
                <strong>{call.peer.displayName}</strong>
              </div>
              <span className="call-secure-label">Private call</span>
            </header>
            <div className="call-audio-stage">
              <audio ref={remoteAudioRef} autoPlay />
              <span className="call-peer-avatar">
                {initials(call.peer.displayName) || <UserRound size={26} />}
              </span>
              <strong>{call.peer.displayName}</strong>
              <span>{call.status === 'active' ? 'Connected' : statusText}</span>
            </div>

            {error && <p className="call-error call-error-audio" role="alert">{error}</p>}

            <footer className="call-controls">
              {call.status === 'incoming' ? (
                <>
                  <button className="call-control decline" type="button" onClick={onEnd} aria-label="Decline call">
                    <PhoneOff size={19} />
                  </button>
                  <button className="call-control accept" type="button" onClick={onAccept} aria-label="Accept call">
                    <Phone size={19} />
                  </button>
                </>
              ) : (
                <>
                  {call.status === 'active' && (
                    <button
                      className={`call-control${muted ? ' selected' : ''}`}
                      type="button"
                      onClick={onToggleMute}
                      aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                      aria-pressed={muted}
                    >
                      {muted ? <MicOff size={18} /> : <Mic size={18} />}
                    </button>
                  )}
                  <button className="call-control decline" type="button" onClick={onEnd} aria-label="End call">
                    <PhoneOff size={19} />
                  </button>
                </>
              )}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
