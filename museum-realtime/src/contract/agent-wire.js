/** Frozen wire schemas plus nested speech, correlation and anti-3D checks. */
import { readFileSync } from 'node:fs';
import { validate } from './validate.js';

const schemas = Object.fromEntries(['event-envelope', 'agent-request', 'agent-response', 'speech-segment', 'avatar-command']
  .map((name) => [name, JSON.parse(readFileSync(new URL(`../../contracts/${name}.schema.json`, import.meta.url), 'utf8'))]));
const forbidden = new Set(['gesture', 'emotion', 'gaze_target', 'cues', 'bones', 'blendshapes',
  '__proto__', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)]);

export class AgentWireError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AgentWireError';
    this.code = code;
  }
}

export function assertWire(name, value) {
  let nodes = 0;
  function check(child, depth = 0) {
    if (++nodes > 10000 || depth > 32) throw new AgentWireError('wire_structure_limit');
    if (typeof child === 'number' && (!Number.isFinite(child) || (Number.isInteger(child) && !Number.isSafeInteger(child)))) {
      throw new AgentWireError('wire_invalid_number');
    }
    if (child && typeof child === 'object') {
      if (!Array.isArray(child) && ![Object.prototype, null].includes(Object.getPrototypeOf(child))) {
        throw new AgentWireError('wire_invalid_object');
      }
      for (const [key, item] of Object.entries(child)) {
        if (forbidden.has(key)) throw new AgentWireError('wire_legacy_or_unsafe_field');
        check(item, depth + 1);
      }
    }
  }
  check(value);
  if (!Object.hasOwn(schemas, name) || validate(value, schemas[name]).length) {
    // Never include schema diagnostics containing visitor text in transport errors.
    throw new AgentWireError('wire_invalid_contract');
  }
}

export function assertAgentResponse(response, request, { allowedClipIds = null } = {}) {
  assertWire('agent-response', response);
  if (['request_id', 'trace_id', 'turn_id'].some((key) => response[key] !== request[key])) {
    throw new AgentWireError('wire_response_mismatch');
  }
  const ids = new Set();
  let textLength = 0;
  for (const segment of response.speech_plan.segments) {
    assertWire('speech-segment', segment);
    if (segment.turn_id !== request.turn_id || ids.has(segment.segment_id) || !segment.text.trim()) {
      throw new AgentWireError('wire_segment_mismatch');
    }
    ids.add(segment.segment_id);
    textLength += segment.text.length;
  }
  if (textLength > 4000) throw new AgentWireError('wire_speech_limit');
  if (allowedClipIds !== null) {
    const clips = [response.avatar_plan.clip_id, ...response.speech_plan.segments.map((s) => s.clip_id)];
    if (clips.some((clip) => clip != null && !allowedClipIds.has(clip))) {
      throw new AgentWireError('wire_unapproved_clip');
    }
    if (response.ui_plan?.media_id != null) throw new AgentWireError('wire_unapproved_media');
  }
}
