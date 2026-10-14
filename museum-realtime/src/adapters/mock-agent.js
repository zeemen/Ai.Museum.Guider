/**
 * Mock Agent Service（B04 Task 017）—— 低延迟固定回答，供 Experience Track 不等后台。
 * 真实实现替换为 Museum Supervisor + Skill Router，响应结构受
 * contracts/agent-response.schema.json 约束。
 */

export class MockAgent {
  constructor({ sleep, responseDelayMs = 0, library = defaultLibrary() } = {}) {
    this.sleep = sleep;
    this.responseDelayMs = responseDelayMs;
    this.library = library;
  }

  /**
   * @param {object} req 符合 contracts/agent-request.schema.json
   * @returns {Promise<object>} 符合 contracts/agent-response.schema.json
   */
  async respond(req) {
    if (this.responseDelayMs) await this.sleep(this.responseDelayMs);

    const hit = this.library.find((entry) =>
      req.query.text.includes(entry.match)
    );
    const entry = hit ?? this.library.find((e) => e.match === '*');

    return {
      request_id: req.request_id,
      trace_id: req.trace_id,
      turn_id: req.turn_id,
      status: 'ok',
      skill: entry.skill,
      intent: entry.intent,
      evidence_refs: entry.evidence_refs,
      speech_plan: {
        segments: entry.segments.map((text, i) => ({
          segment_id: `SEG-${String(i + 1).padStart(2, '0')}`,
          turn_id: req.turn_id,
          text,
          priority: i === 0 ? 'ack' : 'answer',
          clip_id: i === 0 ? entry.clip_id : null,
          gaze_variant: entry.gaze_variant,
          emotion_tag: entry.emotion_tag,
          streaming: true,
          est_duration_ms: Math.max(1200, text.length * 220),
        })),
        streaming: true,
        speed: 1.0,
        pause_profile: 'natural',
      },
      avatar_plan: {
        clip_id: entry.clip_id,
        emotion_tag: entry.emotion_tag,
        gaze_variant: entry.gaze_variant,
        camera_direction: entry.camera_direction,
      },
      ui_plan: {
        layout: 'EXHIBIT_DETAIL',
        media_id: null,
        show_subtitle: true,
      },
    };
  }
}

function defaultLibrary() {
  return [
    {
      match: '你好',
      skill: 'ConversationControl',
      intent: 'greeting',
      evidence_refs: [],
      segments: ['您好，欢迎来到展厅。', '我可以为您介绍这里的展品，您想先看哪一件？'],
      clip_id: 'welcome_open',
      gaze_variant: 'look_visitor',
      emotion_tag: 'friendly',
      camera_direction: 'front',
    },
    {
      match: '为什么',
      skill: 'ExplainExhibit',
      intent: 'explain_why',
      evidence_refs: ['EV-0001'],
      segments: ['主要是因为它表面的釉。', '高温烧成后釉层形成致密结构，所以呈现出这种颜色。'],
      clip_id: 'present_right',
      gaze_variant: 'look_right',
      emotion_tag: 'neutral',
      camera_direction: 'three_quarter_right',
    },
    {
      match: '*',
      skill: 'AnswerKnowledgeQuestion',
      intent: 'knowledge_question',
      evidence_refs: ['EV-0002'],
      segments: ['这件展品的信息我还在确认中。', '我先说说它最确定的一点。'],
      clip_id: 'idle_shift',
      gaze_variant: 'look_visitor',
      emotion_tag: 'neutral',
      camera_direction: 'front',
    },
  ];
}
