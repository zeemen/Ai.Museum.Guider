/** Trusted local assembly; no renderer-provided context, paths, or credentials. */
import * as asrConfig from '../settings/asr-config.js';
import { loadConfig, providerFromConfig } from '../settings/tts-config.js';
import { randomUUID } from 'node:crypto';
import { ReviewedClipCatalogue } from '../adapters/clip-catalogue.js';
import { ReviewedAvatarAdapter } from '../adapters/reviewed-avatar.js';
import { HttpAgentAdapter } from '../adapters/http-agent.js';
import { StreamingTtsAdapter } from '../adapters/streaming-tts.js';
import { StreamingAsrAdapter } from '../adapters/streaming-asr.js';
import { MockAgent } from '../adapters/mock-agent.js';
import { BrowserVideoHost } from '../presenters/browser-video-host.js';
import { ConversationSkeleton } from '../runtime/skeleton.js';

export async function createLocalSession({ manifestPath, mediaRoot, mockAgent = false,
  agentOrigin, apiKey, sessionId, hostOptions = {}, ttsProvider = null, audioSink = null, ttsConfigPath = null, browserAudio = false, asrProvider = null, asrConfigPath = null } = {}) {
  if (asrConfigPath) {
    if (asrProvider) throw new Error('local_asr_configuration_required');
    asrProvider = asrConfig.providerFromConfig(await asrConfig.loadConfig(asrConfigPath));
  }
  if (asrProvider !== null && typeof asrProvider?.transcribe !== 'function') throw new Error('local_asr_configuration_required');
  if (ttsConfigPath) {
    if (ttsProvider) throw new Error('local_tts_configuration_required');
    ttsProvider = providerFromConfig(await loadConfig(ttsConfigPath));
  }
  if (typeof browserAudio !== 'boolean' || (browserAudio && (audioSink || !ttsProvider))) throw new Error('local_tts_configuration_required');
  if ((ttsProvider || audioSink) && (typeof ttsProvider?.synthesize !== 'function' || (!browserAudio && typeof audioSink?.create !== 'function'))) {
    throw new Error('local_tts_configuration_required');
  }
  if (typeof mockAgent !== 'boolean' || (mockAgent && agentOrigin) || (!mockAgent && !agentOrigin)) {
    throw new Error('local_agent_mode_required');
  }
  if (!mockAgent && (typeof sessionId !== 'string' || !sessionId.trim())) {
    throw new Error('local_resolver_session_required');
  }
  const catalogue = new ReviewedClipCatalogue({ manifestPath, mediaRoot });
  // Preflight before binding a port. Runtime rechecks authorization on every play/probe.
  await catalogue.authorize(catalogue.defaultClipId('speaking'), {
    emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front',
  });
  const agent = mockAgent ? new MockAgent({ library: [{ match: '*', skill: 'ConversationControl', intent: 'local_test', evidence_refs: [],
    segments: ['这是本机联调的固定测试回答，不代表展品知识。'], clip_id: null,
    emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' }] })
    : new HttpAgentAdapter({ baseUrl: agentOrigin, apiKey, clipCatalogue: catalogue });
  let host;let runtime;
  try {
    runtime = new ConversationSkeleton({ sessionId: sessionId ?? `LOCAL-${randomUUID()}`,
      agentAdapter: agent,
      asrFactory: asrProvider ? deps => new StreamingAsrAdapter({ ...deps, provider: asrProvider }) : null,
      ttsFactory: ttsProvider ? deps => new StreamingTtsAdapter({ ...deps, provider: ttsProvider, sink: audioSink ?? {create:options=>host.create(options)} }) : null,
      avatarFactory: deps => {
        host = new BrowserVideoHost({ ...hostOptions, ...deps, onFault: deps.onHostFault,
          onVoiceStart:asrProvider?async()=>{
            if(browserAudio&&!await host.checkAudioReady(runtime.turnId))throw new Error('voice_audio_not_ready');
            if(['AI_THINKING','AI_SPEAKING'].includes(runtime.state))await runtime.cancelTurn();
            if(['ERROR','AI_INTERRUPTED','USER_BARGE_IN'].includes(runtime.state))await runtime.recover();
            if(!['IDLE','NO_SPEECH'].includes(runtime.state))throw new Error('conversation_busy');
            return runtime.turnId+1;
          }:null,
          onVoiceCancel:()=>runtime.cancelTurn().catch(()=>{}),
          onVoiceInput:asrProvider?async(bytes,signal,{generation})=>{
            let text='',answer='';const turnId=runtime.turnId+1;const off=runtime.on(event=>{
              if(signal.aborted||event.turn_id!==turnId)return;
              if(event.type==='asr.final'){text=event.payload.text;host.publishVoiceUpdate({turnId,generation,phase:'recognized',text});}
              if(event.type==='agent.response'){
                const segments=event.payload.speech_plan.segments;answer=segments.map(s=>s.text).join('');
                host.publishVoiceUpdate({turnId,generation,phase:'answer_ready',segments});
              }
            });
            const cancel=()=>{void runtime.cancelTurn().catch(()=>{});};signal.addEventListener('abort',cancel,{once:true});
            try{
              if(signal.aborted)return {ok:false,text:'',answer:''};
              const frames=(async function*(){for(let i=0;i<bytes.length;i+=64000)yield bytes.subarray(i,i+64000);})();
              const result=await runtime.handleUtterance({audio:{format:'pcm_s16le',sampleRate:16000,channels:1,frames}});
              return {ok:!result.interrupted,text,answer:result.interrupted?'':answer.slice(0,16384)};
            }catch{return {ok:false,text,answer:''};}
            finally{off();signal.removeEventListener('abort',cancel);}
          }:null });
        return new ReviewedAvatarAdapter({ ...deps, catalogue, presenter: host,
          presenterTimeoutMs: Math.min(10000, (hostOptions.timeoutMs ?? 3000) + 500) });
      },
    });
    const { url } = await host.ready;
    return { runtime, host, url, asrMode:asrProvider?'browser':'mock', ttsMode:ttsProvider ? (browserAudio ? 'browser' : 'injected') : 'mock', mode: mockAgent ? 'mock' : 'http', close: () => runtime.close() };
  } catch (error) { await host?.close().catch(() => {}); throw error; }
}
