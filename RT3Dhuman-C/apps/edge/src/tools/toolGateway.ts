/**
 * Tool Gateway(§5.3):白名单 + 参数校验 + ACK 超时。
 * 设备/场景指令与 LLM 隔离;目标必须存在;禁止假执行。
 */
import { randomUUID } from 'node:crypto';
import type { SceneCmdPayload } from '@rt3d/protocol';
import type { KnowledgeBase } from '../knowledge/loader.js';

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ValidatedTool {
  tool_call_id: string;
  scene: SceneCmdPayload;
  /** 高风险/服务类工具需等待 ACK 才播报成功 */
  requires_ack: boolean;
}

const ACK_TIMEOUT_MS = 2000;

export class ToolGateway {
  private pendingAcks = new Map<string, { resolve: (ok: boolean) => void; timer: NodeJS.Timeout }>();

  constructor(private kb: KnowledgeBase) {}

  /** 校验并转换为场景指令;不在白名单/目标不存在 → null(编排层走失败话术) */
  validate(call: ToolCall): ValidatedTool | null {
    const id = randomUUID().slice(0, 8);
    const make = (cmd: SceneCmdPayload['cmd'], args: Record<string, unknown>, requiresAck = false): ValidatedTool => ({
      tool_call_id: id,
      scene: { cmd, args, tool_call_id: id },
      requires_ack: requiresAck,
    });

    switch (call.name) {
      case 'show_museum_map':
        return make('show_map', {});
      case 'highlight_zone': {
        const zoneId = String(call.args.zone_id ?? '');
        const serviceId = String(call.args.service_id ?? '');
        if (zoneId && this.kb.zones.some((z) => z.id === zoneId)) return make('highlight_zone', { zone_id: zoneId });
        if (serviceId && this.kb.services.some((s) => s.id === serviceId)) {
          return make('highlight_zone', { service_id: serviceId });
        }
        return null;
      }
      case 'show_exhibit_card': {
        const exhibitId = String(call.args.exhibit_id ?? '');
        const ex = this.kb.exhibits.find((e) => e.id === exhibitId);
        if (!ex) return null;
        return make('show_exhibit_card', { exhibit_id: ex.id });
      }
      case 'show_route': {
        const routeId = String(call.args.route_id ?? '');
        if (!this.kb.routes.some((r) => r.id === routeId)) return null;
        return make('show_route', { route_id: routeId });
      }
      case 'play_media': {
        // 媒体白名单:仅数字展项预告片占位
        const mediaId = String(call.args.media_id ?? '');
        if (mediaId !== 'media-silkroad-teaser') return null;
        return make('play_media', { media_id: mediaId });
      }
      case 'query_schedule':
        return make('show_schedule', {});
      case 'call_staff':
        return make('staff_called', {}, true);
      case 'clear_screen':
        return make('clear', {});
      default:
        return null;
    }
  }

  /** 等待客户端 tool.result;超时视为失败(编排层播失败话术,禁止假执行) */
  waitAck(toolCallId: string): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(toolCallId);
        resolve(false);
      }, ACK_TIMEOUT_MS);
      this.pendingAcks.set(toolCallId, { resolve, timer });
    });
  }

  onToolResult(toolCallId: string, ok: boolean): void {
    const pending = this.pendingAcks.get(toolCallId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingAcks.delete(toolCallId);
    pending.resolve(ok);
  }
}
