/** 边缘服务入口 */
import { loadKnowledgeBase } from './knowledge/loader.js';
import { startServer } from './gateway/wsServer.js';

const kb = loadKnowledgeBase();
console.log(`[edge] knowledge loaded: ${kb.museum.name} · ${kb.exhibits.length} exhibits · ${kb.faqs.length} faqs`);
startServer(kb);
