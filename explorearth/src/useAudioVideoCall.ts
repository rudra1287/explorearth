import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CallAck,
  ChatSocket,
  CallMedia,
  CallSignal,
  ChatPeer,
  IncomingCall
} from './chatApi';
import { fetchCallIceServers } from './chatApi';
import type { CallUiState } from './CallOverlay';
import { AuthApiError } from './authApi';

function logCallEvent(event: string, details: Record<string, unknown>): void {
  if (import.meta.env.DEV) console.info(`[call] ${event} ${JSON.stringify(details)}`);
}

type AudioRtpStats = RTCStats & {
  kind?: string;
  mediaType?: string;
  packetsSent?: number;
  bytesSent?: number;
  packetsReceived?: number;
  bytesReceived?: number;
  audioLevel?: number;
  totalAudioEnergy?: number;
};

async function logAudioRtpStats(
  peerConnection: RTCPeerConnection,
  callId: string
): Promise<void> {
  if (!import.meta.env.DEV) return;
  try {
    const stats = await peerConnection.getStats();
    const audioRtp = [...stats.values()]
      .map((report) => report as AudioRtpStats)
      .filter((report) => (
        (report.type === 'outbound-rtp' || report.type === 'inbound-rtp')
        && (report.kind === 'audio' || report.mediaType === 'audio')
      ))
      .map((report) => ({
        direction: report.type,
        packetsSent: report.packetsSent,
        bytesSent: report.bytesSent,
        packetsReceived: report.packetsReceived,
        bytesReceived: report.bytesReceived,
        audioLevel: report.audioLevel,
        totalAudioEnergy: report.totalAudioEnergy
      }));
    const audioSources = [...stats.values()]
      .map((report) => report as AudioRtpStats)
      .filter((report) => report.type === 'media-source' && report.kind === 'audio')
      .map(({ audioLevel, totalAudioEnergy }) => ({ audioLevel, totalAudioEnergy }));
    const localAudioTracks = peerConnection.getSenders()
      .map((sender) => sender.track)
      .filter((track): track is MediaStreamTrack => track?.kind === 'audio')
      .map(({ id, readyState, enabled, muted }) => ({ id, readyState, enabled, muted }));
    logCallEvent('audio RTP stats', {
      callId,
      connectionState: peerConnection.connectionState,
      localAudioTracks,
      audioRtp,
      audioSources
    });
  } catch (error) {
    logCallEvent('audio RTP stats failed', {
      callId,
      errorName: error instanceof Error ? error.name : 'UnknownError'
    });
  }
}

function isCallAck(result: CallAck): result is { ok: true; callId: string } {
  return result.ok && typeof result.callId === 'string';
}

function mediaErrorMessage(
  error: unknown,
  action: 'place' | 'accept',
  media: CallMedia
): string {
  if (error instanceof AuthApiError) return error.message;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'Calls require a supported browser and a secure HTTPS connection.';
  }
  if (error instanceof Error && error.name === 'NotAllowedError') {
    const devices = media === 'video' ? 'microphone and camera' : 'microphone';
    return `Allow ${devices} access to ${action} the call.`;
  }
  if (error instanceof Error && error.name === 'NotFoundError') {
    return 'No microphone or camera is available for this call.';
  }
  if (error instanceof Error && error.message.startsWith('No microphone audio track was created.')) {
    return error.message;
  }
  return 'Could not establish the call connection.';
}

export function useAudioVideoCall(socket: ChatSocket | null) {
  const [call, setCall] = useState<CallUiState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [error, setError] = useState('');
  const callRef = useRef<CallUiState | null>(null);
  const connectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const earlyAcceptedCallIdsRef = useRef(new Set<string>());
  const statsIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const iceRestartAttemptedRef = useRef(false);
  const startPendingRef = useRef(false);
  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateCall = useCallback((next: CallUiState | null) => {
    callRef.current = next;
    setCall(next);
  }, []);

  const cleanupMedia = useCallback(() => {
    if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
    ringTimeoutRef.current = null;
    if (statsIntervalRef.current) clearInterval(statsIntervalRef.current);
    statsIntervalRef.current = null;
    const peerConnection = connectionRef.current;
    connectionRef.current = null;
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.oniceconnectionstatechange = null;
      peerConnection.onsignalingstatechange = null;
      peerConnection.close();
    }
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    pendingCandidatesRef.current = [];
    signalQueueRef.current = Promise.resolve();
    iceRestartAttemptedRef.current = false;
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setVideoEnabled(true);
  }, []);

  const endCall = useCallback(() => {
    const active = callRef.current;
    if (active && socket?.connected) socket.emit('call:end', { callId: active.callId });
    cleanupMedia();
    updateCall(null);
  }, [cleanupMedia, socket, updateCall]);

  const emitSignal = useCallback((callId: string, signal: CallSignal) => {
    if (!socket?.connected) throw new Error('The live connection was lost.');
    socket.emit('call:signal', { callId, signal }, (result) => {
      if (!result.ok) {
        setError(result.error);
        endCall();
      }
    });
  }, [endCall, socket]);

  const prepareConnection = useCallback(async (
    activeCall: CallUiState,
    createOffer: boolean
  ) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Secure media APIs are unavailable.');
    }
    if (connectionRef.current && callRef.current?.callId === activeCall.callId) return;
    const iceServers = await fetchCallIceServers();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: activeCall.media === 'video'
    });
    if (callRef.current?.callId !== activeCall.callId) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack || audioTrack.readyState !== 'live') {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('No microphone audio track was created. Check your microphone permissions and device.');
    }
    audioTrack.enabled = true;
    logCallEvent('microphone acquired', {
      callId: activeCall.callId,
      trackId: audioTrack.id,
      readyState: audioTrack.readyState,
      enabled: audioTrack.enabled,
      videoTrackCount: stream.getVideoTracks().length
    });
    audioTrack.onmute = () => {
      logCallEvent('microphone muted by browser', {
        callId: activeCall.callId,
        trackId: audioTrack.id,
        readyState: audioTrack.readyState
      });
      if (callRef.current?.callId === activeCall.callId) {
        setError('Your microphone stopped sending audio. Check your microphone or browser permissions.');
      }
    };
    audioTrack.onunmute = () => {
      logCallEvent('microphone unmuted by browser', {
        callId: activeCall.callId,
        trackId: audioTrack.id,
        readyState: audioTrack.readyState
      });
      if (callRef.current?.callId === activeCall.callId) setError('');
    };
    audioTrack.onended = () => {
      logCallEvent('microphone track ended', {
        callId: activeCall.callId,
        trackId: audioTrack.id
      });
      if (callRef.current?.callId === activeCall.callId) {
        setError('Your microphone disconnected. Reconnect it and restart the call.');
      }
    };

    const peerConnection = new RTCPeerConnection({ iceServers });
    connectionRef.current = peerConnection;
    localStreamRef.current = stream;
    setLocalStream(stream);
    peerConnection.addTrack(audioTrack, stream);
    for (const track of stream.getVideoTracks()) {
      if (track.readyState === 'live') peerConnection.addTrack(track, stream);
    }

    peerConnection.onicecandidate = (event) => {
      if (!event.candidate || callRef.current?.callId !== activeCall.callId) return;
      const candidate = event.candidate.toJSON();
      logCallEvent('local ICE candidate', {
        callId: activeCall.callId,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex
      });
      emitSignal(activeCall.callId, {
        type: 'ice-candidate',
        candidate: candidate.candidate ?? '',
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
        ...(candidate.usernameFragment !== undefined
          ? { usernameFragment: candidate.usernameFragment }
          : {})
      });
    };
    peerConnection.ontrack = (event) => {
      let stream = remoteStreamRef.current;
      if (!stream) {
        stream = new MediaStream();
        remoteStreamRef.current = stream;
      }
      const tracks = [...event.streams.flatMap((remote) => remote.getTracks()), event.track];
      for (const track of tracks) {
        if (!stream.getTracks().some((existing) => existing.id === track.id)) {
          stream.addTrack(track);
        }
      }
      logCallEvent('remote track received', {
        callId: activeCall.callId,
        trackId: event.track.id,
        kind: event.track.kind,
        readyState: event.track.readyState,
        streamTrackStates: stream.getTracks().map(({ id, kind, readyState, enabled }) => ({
          id, kind, readyState, enabled
        }))
      });
      setRemoteStream(stream);
    };
    peerConnection.onconnectionstatechange = () => {
      if (callRef.current?.callId !== activeCall.callId) return;
      logCallEvent('peer connection state', {
        callId: activeCall.callId,
        state: peerConnection.connectionState
      });
      if (peerConnection.connectionState === 'connected') {
        if (import.meta.env.DEV && !statsIntervalRef.current) {
          void logAudioRtpStats(peerConnection, activeCall.callId);
          statsIntervalRef.current = setInterval(() => {
            void logAudioRtpStats(peerConnection, activeCall.callId);
          }, 3000);
        }
        updateCall({ ...activeCall, status: 'active' });
        setError('');
      } else if (peerConnection.connectionState === 'failed') {
        if (activeCall.role === 'caller' && !iceRestartAttemptedRef.current) {
          iceRestartAttemptedRef.current = true;
          setError('The network route failed. Trying to reconnect the call…');
          void (async () => {
            peerConnection.restartIce();
            const offer = await peerConnection.createOffer({ iceRestart: true });
            await peerConnection.setLocalDescription(offer);
            if (
              !peerConnection.localDescription
              || callRef.current?.callId !== activeCall.callId
            ) return;
            emitSignal(activeCall.callId, {
              type: 'offer',
              sdp: peerConnection.localDescription.sdp ?? ''
            });
          })().catch((requestError: unknown) => {
            setError(requestError instanceof Error
              ? requestError.message
              : 'Could not restart the call connection.');
          });
        } else {
          setError(
            'The network could not connect this call. Configure a TURN relay and try again.'
          );
        }
      }
    };
    peerConnection.oniceconnectionstatechange = () => {
      logCallEvent('ICE connection state', {
        callId: activeCall.callId,
        state: peerConnection.iceConnectionState
      });
    };
    peerConnection.onsignalingstatechange = () => {
      logCallEvent('signaling state', {
        callId: activeCall.callId,
        state: peerConnection.signalingState
      });
    };

    if (createOffer) {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      if (!peerConnection.localDescription) throw new Error('Could not create a call offer.');
      logCallEvent('SDP offer created', {
        callId: activeCall.callId,
        signalingState: peerConnection.signalingState
      });
      emitSignal(activeCall.callId, {
        type: 'offer',
        sdp: peerConnection.localDescription.sdp ?? ''
      });
    }
  }, [emitSignal, updateCall]);

  const startCallerConnection = useCallback((current: CallUiState) => {
    if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
    ringTimeoutRef.current = null;
    const connecting: CallUiState = { ...current, status: 'connecting' };
    updateCall(connecting);
    void prepareConnection(connecting, true).catch((requestError: unknown) => {
      setError(mediaErrorMessage(requestError, 'place', connecting.media));
      endCall();
    });
  }, [endCall, prepareConnection, updateCall]);

  const startCall = useCallback((conversationId: string, peer: ChatPeer, media: CallMedia) => {
    if (!socket?.connected || startPendingRef.current || callRef.current) return;
    startPendingRef.current = true;
    setError('');
    socket.emit('call:start', { conversationId, media }, (result) => {
      startPendingRef.current = false;
      if (!isCallAck(result)) {
        setError(!result.ok
          ? result.error
          : 'The call service returned an invalid response.');
        return;
      }

      const outgoing: CallUiState = {
        callId: result.callId,
        conversationId,
        peer,
        media,
        role: 'caller',
        status: 'outgoing'
      };
      updateCall(outgoing);
      ringTimeoutRef.current = setTimeout(() => {
        if (callRef.current?.callId === result.callId) {
          setError('No answer. The call ended.');
          endCall();
        }
      }, 45_000);
      if (earlyAcceptedCallIdsRef.current.delete(result.callId)) {
        logCallEvent('early acceptance applied', { callId: result.callId });
        startCallerConnection(outgoing);
      }
    });
  }, [endCall, socket, startCallerConnection, updateCall]);

  const acceptCall = useCallback(async () => {
    const incoming = callRef.current;
    if (!socket?.connected || !incoming || incoming.status !== 'incoming') return;
    const connecting: CallUiState = { ...incoming, status: 'connecting' };
    updateCall(connecting);
    setError('');
    try {
      await prepareConnection(connecting, false);
      if (callRef.current?.callId !== connecting.callId) return;
      socket.emit('call:accept', { callId: connecting.callId }, (result) => {
        if (!result.ok) {
          setError(result.error);
          cleanupMedia();
          updateCall(null);
        }
      });
    } catch (requestError) {
      setError(mediaErrorMessage(requestError, 'accept', connecting.media));
      socket.emit('call:end', { callId: connecting.callId });
      cleanupMedia();
      updateCall(null);
    }
  }, [cleanupMedia, prepareConnection, socket, updateCall]);

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  }, [muted]);

  const toggleVideo = useCallback(() => {
    const nextEnabled = !videoEnabled;
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = nextEnabled;
    });
    setVideoEnabled(nextEnabled);
  }, [videoEnabled]);

  useEffect(() => {
    if (!socket) return;

    const handleIncoming = (incoming: IncomingCall) => {
      if (callRef.current) {
        socket.emit('call:end', { callId: incoming.callId });
        return;
      }
      setError('');
      updateCall({
        callId: incoming.callId,
        conversationId: incoming.conversationId,
        peer: incoming.caller,
        media: incoming.media,
        role: 'callee',
        status: 'incoming'
      });
    };

    const handleAccepted = (payload: { callId: string }) => {
      const current = callRef.current;
      if (!current && startPendingRef.current) {
        earlyAcceptedCallIdsRef.current.add(payload.callId);
        logCallEvent('early acceptance buffered', { callId: payload.callId });
        return;
      }
      if (!current || current.callId !== payload.callId || current.role !== 'caller') return;
      startCallerConnection(current);
    };

    const handleSignal = (payload: { callId: string; senderId: string; signal: CallSignal }) => {
      signalQueueRef.current = signalQueueRef.current.then(async () => {
        const current = callRef.current;
        const peerConnection = connectionRef.current;
        if (!current || current.callId !== payload.callId || !peerConnection) return;
        if (payload.signal.type === 'ice-candidate') {
          const candidate: RTCIceCandidateInit = {
            candidate: payload.signal.candidate,
            sdpMid: payload.signal.sdpMid,
            sdpMLineIndex: payload.signal.sdpMLineIndex,
            usernameFragment: payload.signal.usernameFragment
          };
          const queued = !peerConnection.remoteDescription;
          if (queued) {
            pendingCandidatesRef.current.push(candidate);
          } else {
            await peerConnection.addIceCandidate(candidate);
          }
          logCallEvent(queued ? 'remote ICE candidate queued' : 'remote ICE candidate applied', {
            callId: current.callId,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex
          });
          return;
        }

        if (
          (payload.signal.type === 'offer' && current.role !== 'callee')
          || (payload.signal.type === 'answer' && current.role !== 'caller')
        ) {
          throw new Error('Received an unexpected call negotiation message.');
        }
        await peerConnection.setRemoteDescription({
          type: payload.signal.type,
          sdp: payload.signal.sdp
        });
        if (
          connectionRef.current !== peerConnection
          || callRef.current?.callId !== payload.callId
        ) return;
        logCallEvent(`SDP ${payload.signal.type} applied`, {
          callId: current.callId,
          signalingState: peerConnection.signalingState
        });
        const pendingCandidates = pendingCandidatesRef.current.splice(0);
        for (const candidate of pendingCandidates) {
          await peerConnection.addIceCandidate(candidate);
          logCallEvent('queued remote ICE candidate applied', {
            callId: current.callId,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex
          });
          if (
            connectionRef.current !== peerConnection
            || callRef.current?.callId !== payload.callId
          ) return;
        }
        if (payload.signal.type === 'offer') {
          const answer = await peerConnection.createAnswer();
          if (
            connectionRef.current !== peerConnection
            || callRef.current?.callId !== payload.callId
          ) return;
          await peerConnection.setLocalDescription(answer);
          if (
            connectionRef.current !== peerConnection
            || callRef.current?.callId !== payload.callId
          ) return;
          if (!peerConnection.localDescription) throw new Error('Could not create a call answer.');
          logCallEvent('SDP answer created', {
            callId: current.callId,
            signalingState: peerConnection.signalingState
          });
          emitSignal(current.callId, {
            type: 'answer',
            sdp: peerConnection.localDescription.sdp ?? ''
          });
        }
      }).catch((requestError: unknown) => {
        if (callRef.current?.callId !== payload.callId) return;
        setError(requestError instanceof Error
          ? requestError.message
          : 'Could not establish the call connection.');
        endCall();
      });
    };

    const handleEnded = (payload: { callId: string; reason: string }) => {
      if (callRef.current?.callId !== payload.callId) return;
      cleanupMedia();
      updateCall(null);
      if (payload.reason === 'declined') setError('Your friend declined the call.');
      else if (payload.reason === 'disconnected') setError('Your friend disconnected.');
      else if (payload.reason === 'cancelled') setError('The caller cancelled the call.');
      else setError('The call ended.');
    };

    const handleDisconnect = () => {
      if (!callRef.current) return;
      cleanupMedia();
      updateCall(null);
      setError('The live connection was lost. The call ended.');
    };

    socket.on('call:incoming', handleIncoming);
    socket.on('call:accepted', handleAccepted);
    socket.on('call:signal', handleSignal);
    socket.on('call:ended', handleEnded);
    socket.on('disconnect', handleDisconnect);
    return () => {
      socket.off('call:incoming', handleIncoming);
      socket.off('call:accepted', handleAccepted);
      socket.off('call:signal', handleSignal);
      socket.off('call:ended', handleEnded);
      socket.off('disconnect', handleDisconnect);
    };
  }, [cleanupMedia, emitSignal, endCall, socket, startCallerConnection, updateCall]);

  useEffect(() => () => {
    cleanupMedia();
  }, [cleanupMedia]);

  return {
    call,
    localStream,
    remoteStream,
    muted,
    videoEnabled,
    error,
    startCall,
    acceptCall,
    endCall,
    toggleMute,
    toggleVideo
  };
}
