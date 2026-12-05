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
    connectionRef.current?.close();
    connectionRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    pendingCandidatesRef.current = [];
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
    const iceServers = await fetchCallIceServers();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: activeCall.media === 'video'
    });
    if (callRef.current?.callId !== activeCall.callId) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const peerConnection = new RTCPeerConnection({ iceServers });
    connectionRef.current = peerConnection;
    localStreamRef.current = stream;
    setLocalStream(stream);
    for (const track of stream.getTracks()) peerConnection.addTrack(track, stream);

    peerConnection.onicecandidate = (event) => {
      if (!event.candidate || callRef.current?.callId !== activeCall.callId) return;
      const candidate = event.candidate.toJSON();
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
      let stream = event.streams[0];
      if (!stream) {
        stream = remoteStreamRef.current ?? new MediaStream();
        stream.addTrack(event.track);
      }
      remoteStreamRef.current = stream;
      setRemoteStream(stream);
    };
    peerConnection.onconnectionstatechange = () => {
      if (callRef.current?.callId !== activeCall.callId) return;
      if (peerConnection.connectionState === 'connected') {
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

    if (createOffer) {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      if (!peerConnection.localDescription) throw new Error('Could not create a call offer.');
      emitSignal(activeCall.callId, {
        type: 'offer',
        sdp: peerConnection.localDescription.sdp ?? ''
      });
    }
  }, [emitSignal, updateCall]);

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
    });
  }, [endCall, socket, updateCall]);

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
      if (!current || current.callId !== payload.callId || current.role !== 'caller') return;
      if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
      const connecting: CallUiState = { ...current, status: 'connecting' };
      updateCall(connecting);
      void prepareConnection(connecting, true).catch((requestError: unknown) => {
        setError(mediaErrorMessage(requestError, 'place', connecting.media));
        endCall();
      });
    };

    const handleSignal = (payload: { callId: string; senderId: string; signal: CallSignal }) => {
      const current = callRef.current;
      const peerConnection = connectionRef.current;
      if (!current || current.callId !== payload.callId || !peerConnection) return;
      void (async () => {
        if (payload.signal.type === 'ice-candidate') {
          const candidate: RTCIceCandidateInit = {
            candidate: payload.signal.candidate,
            sdpMid: payload.signal.sdpMid,
            sdpMLineIndex: payload.signal.sdpMLineIndex,
            usernameFragment: payload.signal.usernameFragment
          };
          if (!peerConnection.remoteDescription) {
            pendingCandidatesRef.current.push(candidate);
          } else {
            await peerConnection.addIceCandidate(candidate);
          }
          return;
        }

        await peerConnection.setRemoteDescription({
          type: payload.signal.type,
          sdp: payload.signal.sdp
        });
        for (const candidate of pendingCandidatesRef.current) {
          await peerConnection.addIceCandidate(candidate);
        }
        pendingCandidatesRef.current = [];
        if (payload.signal.type === 'offer') {
          const answer = await peerConnection.createAnswer();
          await peerConnection.setLocalDescription(answer);
          if (!peerConnection.localDescription) throw new Error('Could not create a call answer.');
          emitSignal(current.callId, {
            type: 'answer',
            sdp: peerConnection.localDescription.sdp ?? ''
          });
        }
      })().catch((requestError: unknown) => {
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
  }, [cleanupMedia, emitSignal, endCall, prepareConnection, socket, updateCall]);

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
