/** Shared Node/browser validator; schemas are supplied by the fixed trusted host. */
import { validate } from '../contract/validate.js';
export function checkHostEvent(event, schemas, expected = {}) {
  let count = 0;
  const forbidden = new Set(['__proto__', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)]);
  function walk(value, depth = 0) {
    if (++count > 200 || depth > 8) throw new Error('host_invalid_message');
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('host_invalid_message');
    if (typeof value === 'string' && value.length > 89478488) throw new Error('host_invalid_message');
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      if (forbidden.has(key)) throw new Error('host_invalid_message');
      walk(child, depth + 1);
    }
  }
  walk(event);
  if (validate(event, schemas.envelope).length || !Object.hasOwn(schemas.payloads, event.type) ||
      validate(event.payload, schemas.payloads[event.type]).length ||
      Object.entries(expected).some(([key, value]) => event[key] !== value) ||
      event.session_id.length > 200 || event.trace_id.length > 200 ||
      event.payload.request_id?.length > 200 ||
      (event.payload.asset && (!event.payload.asset.bytes_base64.length || event.payload.asset.bytes_base64.length % 4))) {
    throw new Error('host_invalid_message');
  }
  const source = ['ui.voice_update','microphone.capture', 'microphone.result', 'ui.host_ready', 'avatar.present', 'avatar.stop', 'avatar.probe', 'audio.chunk', 'audio.drain', 'audio.stop', 'audio.probe'].includes(event.type) ? 'system' : 'avatar';
  if (event.source !== source) throw new Error('host_invalid_message');
  if (['microphone.capture', 'avatar.present', 'avatar.stop', 'avatar.probe', 'audio.chunk', 'audio.drain', 'audio.stop', 'audio.probe'].includes(event.type) && event.payload.reply_seq !== event.seq + 1) {
    throw new Error('host_invalid_message');
  }
  return event;
}
