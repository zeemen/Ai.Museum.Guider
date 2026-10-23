import test from 'node:test';
import assert from 'node:assert/strict';
import {VoicePresentation} from '../src/presenters/voice-presentation.js';
import {BrowserVideoHost} from '../src/presenters/browser-video-host.js';
import {SeqAllocator,createEnvelope} from '../src/contract/envelope.js';
const elements=()=>({transcript:{textContent:''},caption:{textContent:''},status:{textContent:''}});
const event=(turnId,phase,extra={})=>({turn_id:turnId,payload:{phase,text:'这件是什么？',segments:[],...extra}});
test('recognized text appears before answer playback and captions wait for the matching segment output',()=>{
 const view=elements(),p=new VoicePresentation(view);p.begin(1);p.update(event(1,'recognized'));assert.equal(view.transcript.textContent,'你说：这件是什么？');assert.equal(view.caption.textContent,'');
 p.update(event(1,'answer_ready',{segments:[{segment_id:'SEG-01',text:'它由青铜制成。'},{segment_id:'SEG-02',text:'<script>按纯文本展示</script>'}]}));assert.equal(view.caption.textContent,'');
 assert.equal(p.output(1,'SEG-01'),true);assert.equal(view.caption.textContent,'它由青铜制成。');p.output(1,'SEG-02');assert.equal(view.caption.textContent,'<script>按纯文本展示</script>');assert.equal(p.output(1,'unknown'),false);
});
test('stop and new turn discard old captions/plans and late updates cannot resurrect stopped speech',()=>{
 const view=elements(),p=new VoicePresentation(view);p.begin(1);p.update(event(1,'answer_ready',{segments:[{segment_id:'SEG-01',text:'旧回答'}]}));p.output(1,'SEG-01');p.stop(1);assert.equal(view.caption.textContent,'');assert.equal(p.output(1,'SEG-01'),false);assert.equal(p.update(event(1,'recognized')),false);
 p.begin(2);p.update(event(2,'recognized',{text:'新问题'}));p.stop(1);assert.equal(p.update(event(1,'recognized')),false);assert.equal(view.transcript.textContent,'你说：新问题');assert.equal(p.output(1,'SEG-01'),false);assert.equal(view.caption.textContent,'');p.reset();assert.equal(view.transcript.textContent,'');
});
test('host informational updates use canonical sequence and bounded queues without pending ACK slots',async t=>{
 const seq=new SeqAllocator();const host=new BrowserVideoHost({sessionId:'presentation-session',traceId:'presentation-trace',makeExchange:({type,turnId,payload,expectReply})=>{assert.equal(expectReply,false);const n=seq.next(turnId);return{responseSeq:null,envelope:createEnvelope({type,source:'system',sessionId:'presentation-session',traceId:'presentation-trace',turnId,seq:n,payload})};}});t.after(()=>host.close());
 for(let i=0;i<8;i++)host.publishVoiceUpdate({turnId:1,generation:1,phase:'recognized',text:'问题'+i});assert.equal(host.queue.length,4);assert.equal(host.pending.size,0);
 const url=new URL((await host.ready).url),headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`,'X-Host-Client':'presentation-client'};
 const response=await fetch(url.origin+'/host/poll',{headers});const value=await response.json();assert.equal(value.type,'ui.voice_update');assert.equal(value.source,'system');assert.equal(value.payload.text,'问题4');assert.equal(value.turn_id,1);
 assert.throws(()=>host.publishVoiceUpdate({turnId:1,generation:1,phase:'recognized',text:'x'.repeat(4097)}));assert.throws(()=>host.publishVoiceUpdate({turnId:1,generation:1,phase:'unknown'}));
});

test('visible phase follows current turn only and never declares speaking before output',()=>{
 const states=[],view=elements(),p=new VoicePresentation({...view,onState:state=>states.push(state)});
 p.begin(1);p.update(event(1,'recognized'));p.update(event(1,'answer_ready',{segments:[{segment_id:'SEG-01',text:'讲解'}]}));
 assert.deepEqual(states,['preparing','preparing']);
 p.output(1,'unknown');assert.equal(states.includes('speaking'),false);
 p.output(1,'SEG-01');assert.equal(states.at(-1),'speaking');p.stop(1);
 const count=states.length;p.update(event(1,'recognized'));p.output(1,'SEG-01');assert.equal(states.length,count);
 p.begin(2);p.update(event(1,'recognized'));assert.equal(states.length,count);
});
