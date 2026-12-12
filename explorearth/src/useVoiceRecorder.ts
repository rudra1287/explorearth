import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_ATTACHMENT_SIZE } from './chatApi';

type RecordingSession = {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  bytes: number;
  exceededSizeLimit: boolean;
  discarded: boolean;
  startedAt: number;
};

function recordingMimeType(): string | undefined {
  const candidates = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return candidates.find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

function recordingExtension(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4')) return 'm4a';
  return 'webm';
}

export function useVoiceRecorder(onRecorded: (file: File) => void) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [error, setError] = useState('');
  const sessionRef = useRef<RecordingSession | null>(null);
  const onRecordedRef = useRef(onRecorded);
  const startingRef = useRef(false);
  const requestIdRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    onRecordedRef.current = onRecorded;
  }, [onRecorded]);

  const clearTimer = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = null;
  }, []);

  const stopTracks = useCallback((stream: MediaStream) => {
    stream.getTracks().forEach((track) => track.stop());
  }, []);

  const start = useCallback(async () => {
    if (sessionRef.current || startingRef.current) return;
    setError('');
    setDurationSeconds(0);

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser. Try a current browser over HTTPS.');
      return;
    }

    startingRef.current = true;
    setStarting(true);
    const requestId = ++requestIdRef.current;
    let stream: MediaStream | null = null;
    try {
      const activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream = activeStream;
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        stopTracks(activeStream);
        return;
      }

      const mimeType = recordingMimeType();
      const recorder = new MediaRecorder(activeStream, mimeType ? { mimeType } : undefined);
      const session: RecordingSession = {
        recorder,
        stream: activeStream,
        chunks: [],
        bytes: 0,
        exceededSizeLimit: false,
        discarded: false,
        startedAt: Date.now()
      };
      sessionRef.current = session;
      startingRef.current = false;
      setStarting(false);
      recorder.ondataavailable = (event) => {
        if (!event.data.size || session.discarded || session.exceededSizeLimit) return;
        if (session.bytes + event.data.size > MAX_ATTACHMENT_SIZE) {
          session.exceededSizeLimit = true;
          setError('Recording reached the 8 MB limit and was stopped.');
          if (recorder.state === 'recording') recorder.stop();
          return;
        }
        session.chunks.push(event.data);
        session.bytes += event.data.size;
      };
      recorder.onstop = () => {
        stopTracks(activeStream);
        if (sessionRef.current !== session) return;
        sessionRef.current = null;
        clearTimer();
        setRecording(false);

        if (session.discarded || !mountedRef.current) return;
        const duration = Math.max(1, Math.floor((Date.now() - session.startedAt) / 1000));
        setDurationSeconds(duration);
        if (session.exceededSizeLimit) return;
        if (!session.chunks.length) {
          setError('No audio was captured. Check your microphone and try again.');
          return;
        }

        const type = recorder.mimeType || session.chunks[0]?.type || 'audio/webm';
        const blob = new Blob(session.chunks, { type });
        if (blob.size > MAX_ATTACHMENT_SIZE) {
          setError('Recording must be 8 MB or smaller.');
          return;
        }
        const extension = recordingExtension(type.toLowerCase());
        onRecordedRef.current(new File([blob], `voice-message.${extension}`, { type }));
      };
      recorder.onerror = () => {
        session.discarded = true;
        stopTracks(activeStream);
        if (sessionRef.current === session) {
          sessionRef.current = null;
          clearTimer();
          setRecording(false);
          setError('The voice recording failed. Check your microphone and try again.');
        }
        if (recorder.state !== 'inactive') recorder.stop();
      };
      recorder.start(1000);
      setRecording(true);
      intervalRef.current = setInterval(() => {
        setDurationSeconds(Math.floor((Date.now() - session.startedAt) / 1000));
      }, 1000);
    } catch (recordingError) {
      if (stream) stopTracks(stream);
      if (sessionRef.current?.stream === stream) {
        sessionRef.current = null;
        clearTimer();
        if (mountedRef.current) setRecording(false);
      }
      if (requestId === requestIdRef.current) {
        startingRef.current = false;
        if (mountedRef.current) setStarting(false);
      }
      const name = recordingError instanceof DOMException ? recordingError.name : '';
      if (requestId === requestIdRef.current && mountedRef.current) {
        setError(name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Microphone access was denied. Allow microphone access to record a voice message.'
          : name === 'NotFoundError'
            ? 'No microphone was found on this device.'
            : 'Could not start voice recording. Check microphone access and try again.');
      }
    } finally {
      if (requestId === requestIdRef.current) {
        startingRef.current = false;
        if (mountedRef.current) setStarting(false);
      }
    }
  }, [clearTimer, stopTracks]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (session?.recorder.state === 'recording') session.recorder.stop();
  }, []);

  const cancel = useCallback(() => {
    requestIdRef.current += 1;
    startingRef.current = false;
    setStarting(false);
    setError('');
    const session = sessionRef.current;
    if (session) {
      session.discarded = true;
      stopTracks(session.stream);
      if (session.recorder.state !== 'inactive') session.recorder.stop();
      sessionRef.current = null;
    }
    clearTimer();
    setRecording(false);
    setDurationSeconds(0);
  }, [clearTimer, stopTracks]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const session = sessionRef.current;
      requestIdRef.current += 1;
      startingRef.current = false;
      if (session) {
        session.discarded = true;
        stopTracks(session.stream);
        if (session.recorder.state !== 'inactive') session.recorder.stop();
        sessionRef.current = null;
      }
      clearTimer();
    };
  }, [clearTimer, stopTracks]);

  return { recording, starting, durationSeconds, error, start, stop, cancel };
}
