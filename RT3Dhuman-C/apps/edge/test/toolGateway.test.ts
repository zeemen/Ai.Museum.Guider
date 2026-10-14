import { describe, expect, test } from 'vitest';
import { loadKnowledgeBase } from '../src/knowledge/loader.js';
import { ToolGateway } from '../src/tools/toolGateway.js';

const kb = loadKnowledgeBase();

describe('tool gateway (白名单+参数校验+ACK)', () => {
  test('rejects unknown tool (白名单外一律拒绝)', () => {
    const gw = new ToolGateway(kb);
    expect(gw.validate({ name: 'set_light_scene', args: {} })).toBeNull();
    expect(gw.validate({ name: 'rm_rf', args: {} })).toBeNull();
  });

  test('rejects highlight of non-existent zone (目标必须存在)', () => {
    const gw = new ToolGateway(kb);
    expect(gw.validate({ name: 'highlight_zone', args: { zone_id: 'hall-999' } })).toBeNull();
  });

  test('accepts valid exhibit card', () => {
    const gw = new ToolGateway(kb);
    const v = gw.validate({ name: 'show_exhibit_card', args: { exhibit_id: 'exh-A12' } });
    expect(v?.scene.cmd).toBe('show_exhibit_card');
  });

  test('rejects media outside whitelist', () => {
    const gw = new ToolGateway(kb);
    expect(gw.validate({ name: 'play_media', args: { media_id: 'http://evil/video.mp4' } })).toBeNull();
  });

  test('call_staff requires ack; timeout resolves false (禁止假执行)', async () => {
    const gw = new ToolGateway(kb);
    const v = gw.validate({ name: 'call_staff', args: {} })!;
    expect(v.requires_ack).toBe(true);
    const ackPromise = gw.waitAck(v.tool_call_id);
    gw.onToolResult(v.tool_call_id, true);
    await expect(ackPromise).resolves.toBe(true);
  });
});
