/** Browser audio engine resamples the input into this 16kHz context. Output is deliberately silent. */
class MuseumPcmCapture extends AudioWorkletProcessor {
  constructor(){
    super();this.pcm=new Int16Array(320);this.used=0;this.energy=0;this.ended=false;
    this.port.onmessage=event=>{if(event.data?.type==='stop'){this.flush();this.ended=true;this.port.postMessage({type:'ended'});}};
  }
  flush(){
    if(!this.used)return;
    const output=new ArrayBuffer(this.used*2);const view=new DataView(output);
    for(let i=0;i<this.used;i++)view.setInt16(i*2,this.pcm[i],true);
    this.port.postMessage({type:'frame',pcm:output,rms:Math.sqrt(this.energy/this.used)},[output]);this.used=0;this.energy=0;
  }
  process(inputs,outputs){
    for(const output of outputs)for(const channel of output)channel.fill(0);
    if(this.ended)return false;
    if(sampleRate!==16000){this.ended=true;this.port.postMessage({type:'ended'});return false;}
    const channels=inputs[0];if(!channels?.length)return true;
    for(let i=0;i<channels[0].length;i++){
      let value=0;for(const channel of channels)value+=channel[i]??0;
      value/=channels.length;value=Number.isFinite(value)?Math.max(-1,Math.min(1,value)):0;
      this.pcm[this.used++]=Math.round(value*(value<0?32768:32767));this.energy+=value*value;
      if(this.used===320)this.flush();
    }return true;
  }
}
registerProcessor('museum-pcm-capture',MuseumPcmCapture);
