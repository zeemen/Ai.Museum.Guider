/** 知识内容装载:六层知识的文件态(正式项目由知识工作台/PostgreSQL 供给,接口不变) */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Zone {
  id: string;
  name: string;
  floor: number;
  rect: [number, number, number, number];
  summary: string;
}

export interface Exhibit {
  id: string;
  zone_id: string;
  name: string;
  aliases: string[];
  period: string;
  pos: [number, number];
  brief: string;
  detail: string;
  story: string;
  highlights: string[];
  related: string[];
}

export interface ServicePoint {
  id: string;
  type: string;
  name: string;
  floor: number;
  pos: [number, number];
  note: string;
}

export interface RoutePreset {
  id: string;
  name: string;
  duration_min: number;
  audience: string;
  stops: string[];
  highlight_exhibits: string[];
  polyline: [number, number][];
  desc: string;
}

export interface Faq {
  id: string;
  q: string;
  variants: string[];
  a: string;
  refs: string[];
  scene?: { cmd: string; args: Record<string, unknown> };
}

export interface Persona {
  persona: { name: string; role: string; style: string; taboo: string[] };
  greetings: string[];
  farewells: string[];
  attract_lines: string[];
  fillers: { l1: string[]; l2: string[]; l3: string[]; l4: string[] };
  refuse_templates: string[];
  clarify_templates: string[];
  no_answer_templates: string[];
  human_service: { reply: string; keywords: string[] };
  interrupt_ack: string[];
  hot_interrupt_words: string[];
  sensitive_words: string[];
}

export interface MuseumInfo {
  id: string;
  name: string;
  hours: string;
  ticket: string;
  address: string;
  overview: string;
}

export interface KnowledgeBase {
  museum: MuseumInfo;
  zones: Zone[];
  exhibits: Exhibit[];
  services: ServicePoint[];
  routes: RoutePreset[];
  faqs: Faq[];
  persona: Persona;
}

const HERE = dirname(fileURLToPath(import.meta.url));

function readJson<T>(rel: string): T {
  const path = join(HERE, '../../content', rel);
  const raw = readFileSync(path, 'utf-8');
  return JSON.parse(raw) as T;
}

export function loadKnowledgeBase(): KnowledgeBase {
  const museumFile = readJson<{ museum: MuseumInfo; zones: Zone[]; exhibits: Exhibit[] }>('museum.json');
  const servicesFile = readJson<{ services: ServicePoint[] }>('services.json');
  const routesFile = readJson<{ routes: RoutePreset[] }>('routes.json');
  const faqFile = readJson<{ faqs: Faq[] }>('faq.json');
  const persona = readJson<Persona>('persona.json');
  return {
    museum: museumFile.museum,
    zones: museumFile.zones,
    exhibits: museumFile.exhibits,
    services: servicesFile.services,
    routes: routesFile.routes,
    faqs: faqFile.faqs,
    persona,
  };
}
