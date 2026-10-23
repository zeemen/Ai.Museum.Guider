// Read-only visual preview: no microphone, credentials, session, or model calls.
import { BrowserVideoHost } from '../src/presenters/browser-video-host.js';
const host = new BrowserVideoHost({sessionId:'ui-preview',traceId:'ui-preview',makeExchange(){throw new Error('preview_has_no_session');}});
await host.ready;
console.log(`界面预览（语音操作禁用）：${host.origin}/preview`);
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{host.close();});
