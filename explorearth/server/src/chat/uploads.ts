import type { RequestHandler } from 'express';
import multer from 'multer';

export const MAX_ATTACHMENT_SIZE = 8 * 1024 * 1024;

const multipartUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ATTACHMENT_SIZE,
    files: 1,
    fields: 1,
    fieldNameSize: 50,
    fieldSize: 4000,
    parts: 2
  }
});

export const parseAttachmentUpload: RequestHandler = (request, response, next) => {
  multipartUpload.single('file')(request, response, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      response.status(tooLarge ? 413 : 400).json({
        error: tooLarge
          ? 'Attachments must be 8 MB or smaller.'
          : 'Upload one file and an optional caption.'
      });
      return;
    }
    next(error);
  });
};

function hasMpegAudioFrameHeader(data: Buffer): boolean {
  if (data.length < 4 || data[0] !== 0xff || data[1] === undefined || data[2] === undefined) {
    return false;
  }
  const version = (data[1] >> 3) & 0x03;
  const layer = (data[1] >> 1) & 0x03;
  const bitrate = (data[2] >> 4) & 0x0f;
  const sampleRate = (data[2] >> 2) & 0x03;
  return (data[1] & 0xe0) === 0xe0
    && version !== 0x01
    && layer !== 0
    && bitrate !== 0
    && bitrate !== 0x0f
    && sampleRate !== 0x03;
}

export function detectContentType(data: Buffer): string {
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/)) return 'image/gif';
  if (
    data.subarray(0, 4).toString('ascii') === 'RIFF'
    && data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'image/webp';
  if (data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'audio/webm';
  if (data.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (
    data.subarray(0, 4).toString('ascii') === 'RIFF'
    && data.subarray(8, 12).toString('ascii') === 'WAVE'
  ) return 'audio/wav';
  if (data.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  if (hasMpegAudioFrameHeader(data)) return 'audio/mpeg';
  if (data.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  if (data.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return 'application/octet-stream';
}

export function sanitizeFileName(fileName: string): string {
  const basename = fileName.split(/[\\/]/).pop() ?? '';
  const safeName = [...basename].map((character) => {
    const code = character.charCodeAt(0);
    const invalidSurrogate = character.length === 1 && code >= 0xd800 && code <= 0xdfff;
    return code <= 0x1f || code === 0x7f || character === '"' || invalidSurrogate
      ? '_'
      : character;
  }).slice(0, 200).join('');
  return safeName || 'attachment';
}

export function attachmentContentDisposition(fileName: string, contentType: string): string {
  const encodedName = encodeURIComponent(fileName).replace(/[!'()*]/g, (character) => (
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  ));
  const disposition = contentType.startsWith('image/') || contentType.startsWith('audio/')
    ? 'inline'
    : 'attachment';
  return `${disposition}; filename="attachment"; filename*=UTF-8''${encodedName}`;
}
