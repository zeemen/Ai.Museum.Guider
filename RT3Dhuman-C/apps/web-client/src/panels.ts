/**
 * Scene Controller(§8.1):联动横屏——地图/高亮/路线/展品卡/字幕。
 * 只执行已校验的 scene.cmd;媒体互斥(新卡片前清理旧媒体)。
 */

interface Zone { id: string; name: string; floor: number; rect: [number, number, number, number]; }
interface Service { id: string; type: string; name: string; floor: number; pos: [number, number]; note: string; }
interface RouteData { id: string; name: string; duration_min: number; polyline: [number, number][]; desc: string; }
interface ExhibitLite {
  id: string; zone_id: string; name: string; period: string; brief: string; highlights: string[]; pos: [number, number];
}

export interface SceneData {
  museum: { name: string; hours: string; ticket: string };
  zones: Zone[];
  services: Service[];
  routes: RouteData[];
  exhibits: ExhibitLite[];
  faqs: Array<{ id: string; q: string }>;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const FLOOR_OFFSET_X = 108;

export class LinkedScreen {
  private svg = document.getElementById('map-svg') as unknown as SVGSVGElement;
  private cardArea = document.getElementById('card-area')!;
  private routeLine: SVGPolylineElement | null = null;
  data: SceneData | null = null;

  async load(): Promise<void> {
    const resp = await fetch('/api/scene');
    if (!resp.ok) throw new Error(`scene data HTTP ${resp.status}`);
    this.data = (await resp.json()) as SceneData;
    document.getElementById('museum-name')!.textContent = this.data.museum.name;
    this.renderMap();
  }

  private el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  private fx(x: number, floor: number): number {
    return floor === 2 ? x + FLOOR_OFFSET_X : x;
  }

  private renderMap(): void {
    if (!this.data) return;
    this.svg.innerHTML = '';
    this.svg.append(
      this.el('text', { x: 3, y: 6, class: 'floor-label' }),
      this.el('text', { x: 3 + FLOOR_OFFSET_X, y: 6, class: 'floor-label' }),
    );
    (this.svg.children[0] as SVGTextElement).textContent = '一层 F1';
    (this.svg.children[1] as SVGTextElement).textContent = '二层 F2';

    for (const z of this.data.zones) {
      const [x, y, w, h] = z.rect;
      const rect = this.el('rect', {
        x: this.fx(x, z.floor), y, width: w, height: h, class: 'zone-rect', id: `zone-${z.id}`, rx: 2,
      });
      this.svg.append(rect);
      const label = this.el('text', { x: this.fx(x, z.floor) + 2, y: y + 5, class: 'zone-label' });
      label.textContent = z.name;
      this.svg.append(label);
    }
    for (const e of this.data.exhibits) {
      const zone = this.data.zones.find((z) => z.id === e.zone_id);
      const floor = zone?.floor ?? 1;
      this.svg.append(this.el('circle', { cx: this.fx(e.pos[0], floor), cy: e.pos[1], r: 1.3, class: 'exh-dot' }));
    }
    for (const s of this.data.services) {
      const cx = this.fx(s.pos[0], s.floor);
      const dot = this.el('circle', { cx, cy: s.pos[1], r: 1.5, class: 'svc-dot', id: `svc-${s.id}` });
      this.svg.append(dot);
      // 靠右缘的标签左置,避免溢出画布
      const flip = cx > 190;
      const label = this.el('text', {
        x: flip ? cx - 2.2 : cx + 2.2,
        y: s.pos[1] + 1,
        class: 'svc-label',
        'text-anchor': flip ? 'end' : 'start',
      });
      label.textContent = s.name;
      this.svg.append(label);
    }
  }

  private clearHighlights(): void {
    for (const n of this.svg.querySelectorAll('.hl')) n.classList.remove('hl');
    this.routeLine?.remove();
    this.routeLine = null;
  }

  highlightZone(args: { zone_id?: string; service_id?: string }): void {
    this.clearHighlights();
    if (args.zone_id) document.getElementById(`zone-${args.zone_id}`)?.classList.add('hl');
    if (args.service_id) {
      document.getElementById(`svc-${args.service_id}`)?.classList.add('hl');
      const svc = this.data?.services.find((s) => s.id === args.service_id);
      if (svc) {
        const zone = this.data?.zones.find((z) => z.floor === svc.floor && this.inRect(svc.pos, z.rect));
        if (zone) document.getElementById(`zone-${zone.id}`)?.classList.add('hl');
      }
    }
  }

  private inRect(pos: [number, number], rect: [number, number, number, number]): boolean {
    return pos[0] >= rect[0] && pos[0] <= rect[0] + rect[2] && pos[1] >= rect[1] && pos[1] <= rect[1] + rect[3];
  }

  showRoute(routeId: string): void {
    this.clearHighlights();
    const route = this.data?.routes.find((r) => r.id === routeId);
    if (!route) return;
    const points = route.polyline.map(([x, y]) => `${x},${y}`).join(' ');
    this.routeLine = this.el('polyline', { points, class: 'route-line' });
    this.svg.append(this.routeLine);
    this.showCard(`
      <h3>🚶 ${route.name}</h3>
      <div class="meta">约 ${route.duration_min} 分钟</div>
      <p>${route.desc}</p>`);
  }

  showExhibitCard(exhibitId: string): void {
    const ex = this.data?.exhibits.find((e) => e.id === exhibitId);
    if (!ex) return;
    const zone = this.data?.zones.find((z) => z.id === ex.zone_id);
    this.highlightZone({ zone_id: ex.zone_id });
    this.showCard(`
      <h3>🏺 ${ex.name}</h3>
      <div class="meta">${ex.period} · ${zone?.name ?? ''}</div>
      <p>${ex.brief}</p>
      <ul>${ex.highlights.map((h) => `<li>${h}</li>`).join('')}</ul>`);
  }

  showSchedule(): void {
    if (!this.data) return;
    this.showCard(`
      <h3>🕘 开放信息</h3>
      <p>${this.data.museum.hours}</p>
      <p>${this.data.museum.ticket}</p>`);
  }

  showMedia(): void {
    this.showCard(`
      <h3>🎬 丝路光影秀 · 预告</h3>
      <div class="meta">媒体白名单资源 media-silkroad-teaser</div>
      <p style="font-size:32px;text-align:center;padding:14px 0">🐪🏜️✨</p>
      <p>(演示占位:正式版此处播放审定视频)</p>`);
  }

  staffToast(): void {
    this.showCard('<h3>✅ 已通知工作人员</h3><p>请在原地稍候。</p>', true);
  }

  showMapOnly(): void {
    this.clearHighlights();
    this.cardArea.innerHTML = '';
  }

  clearAll(): void {
    this.clearHighlights();
    this.cardArea.innerHTML = '';
  }

  private showCard(html: string, toast = false): void {
    this.cardArea.innerHTML = `<div class="card${toast ? ' toast' : ''}">${html}</div>`;
  }
}

