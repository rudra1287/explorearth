import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachmentContentDisposition,
  detectContentType,
  sanitizeFileName
} from './uploads.js';

test('detects supported image and PDF signatures, not claimed MIME types', () => {
  assert.equal(
    detectContentType(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/png'
  );
  assert.equal(detectContentType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
  assert.equal(detectContentType(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(
    detectContentType(Buffer.from('RIFF0000WEBP')),
    'image/webp'
  );
  assert.equal(detectContentType(Buffer.from('%PDF-1.7')), 'application/pdf');
  assert.equal(detectContentType(Buffer.from('<svg></svg>')), 'application/octet-stream');
});

test('detects supported audio signatures for voice message playback', () => {
  assert.equal(detectContentType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), 'audio/webm');
  assert.equal(detectContentType(Buffer.from('OggS')), 'audio/ogg');
  assert.equal(detectContentType(Buffer.from('RIFF0000WAVE')), 'audio/wav');
  assert.equal(detectContentType(Buffer.from('ID3 audio')), 'audio/mpeg');
  assert.equal(detectContentType(Buffer.from([0xff, 0xfb, 0x90, 0x64])), 'audio/mpeg');
  assert.equal(detectContentType(Buffer.from([0xff, 0x00, 0x00, 0x00])), 'application/octet-stream');
  assert.equal(detectContentType(Buffer.from('0000ftypM4A ')), 'audio/mp4');
});

test('sanitizes filenames and only serves verified media inline', () => {
  assert.equal(sanitizeFileName('../../private\\photo.png'), 'photo.png');
  assert.equal(sanitizeFileName('bad\r\n"name.txt'), 'bad___name.txt');
  assert.match(attachmentContentDisposition('photo.png', 'image/png'), /^inline;/);
  assert.match(attachmentContentDisposition('voice.webm', 'audio/webm'), /^inline;/);
  assert.match(
    attachmentContentDisposition('report.pdf', 'application/pdf'),
    /^attachment;/
  );
  assert.match(
    attachmentContentDisposition('photo\r\n.png', 'image/png'),
    /filename\*=UTF-8''photo%0D%0A\.png$/
  );
});
