import test from 'node:test';
import assert from 'node:assert/strict';
import {LatencyLogger} from '../src/metrics/latency-logger.js';
import {ConversationSkeleton} from '../src/runtime/skeleton.js';
import {StreamingTtsAdapter} from '../src/adapters/streaming-tts.js';
import {CancellationToken} from '../src/runtime/cancellation.js';

test('latency scope labels legacy aliases, excludes aborted samples and never claims product Gate acceptance',()=>{
 const logger=new LatencyLogger();logger.mark(1,'T0',100).mark(1,'ASR_FINAL',450).mark(1,'T7',700).recordBrowserOutput(1,850);
 logger.mark(2,'T0',0).mark(2,'T7',1).recordBrowserOutput(2,1).abort(2).bargeIn(2,25);
 const report=logger.report();assert.deepEqual(report.ttfma.samples,[600]);assert.equal(report.turns[0].coordinator_asr_ms,350);assert.deepEqual(report.browser_recording_stop_to_output_clock_ms,[850]);assert.equal(report.measurement_scope,'coordinator_ingress_to_output_ack');assert.equal(report.product_gate_eligible,false);assert.equal(report.gate_scope,'local_diagnostic_only');assert.deepEqual(report.barge_in.samples,[25]);
 logger.recordBrowserOutput(1,999);assert.equal(logger.turnReport(1).browser_recording_stop_to_output_clock_ms,850);
 for(const ms of [-1,NaN,1.1,120001])assert.throws(()=>logger.recordBrowserOutput(1,ms));
});
test('coordinator first-output timing includes delayed ASR instead of resetting T0 after final',async()=>{
 let now=100;const runtime=new ConversationSkeleton({now:()=>now,sleep:async ms=>{now+=ms;},ttsTimeScale:0,
  asrFactory:()=>({run:async()=>{now+=700;return{text:'你好'};}})});
 await runtime.handleUtterance({final:'你好'});const report=runtime.report();assert.equal(report.turns[0].marks.T0,100);assert.equal(report.turns[0].coordinator_asr_ms,700);assert.ok(report.turns[0].ttfma_ms>=700);assert.equal(report.product_gate_eligible,false);await runtime.close();
});
test('first PCM output propagates correlated browser elapsed time without replacing coordinator marks',async()=>{
 const marks=[];const adapter=new StreamingTtsAdapter({emit:()=>{},provider:{async *synthesize(){yield new Uint8Array([1,0]);yield new Uint8Array([2,0]);}},
  sink:{create:()=>({write:async()=>({played:true,recordingToOutputMs:900}),drain:async()=>({drained:true}),stop:async()=>({stopped:true})})}});
 await adapter.run({turnId:1,nextSeq:()=>1,speechPlan:{segments:[{segment_id:'SEG-01',turn_id:1,text:'你好',priority:'answer',streaming:true}]},token:new CancellationToken(1),onMark:(name,detail)=>marks.push({name,detail})});
 assert.deepEqual(marks,[{name:'T5',detail:{recordingToOutputMs:900}}]);
});
