/** Visitor text presentation: live recognition, then captions only for confirmed audio output. */
export class VoicePresentation {
  constructor({transcript,caption,status,onState=()=>{}}){Object.assign(this,{transcript,caption,status,onState});this.reset();}
  reset(){this.turnId=null;this.enabled=false;this.segments=new Map();this.transcript.textContent='';this.caption.textContent='';}
  begin(turnId){this.reset();if(Number.isSafeInteger(turnId)&&turnId>0){this.turnId=turnId;this.enabled=true;}}
  update(event){
    if(!this.enabled||event.turn_id!==this.turnId)return false;
    const p=event.payload;
    if(p.phase==='recognized'){this.transcript.textContent=`你说：${p.text}`;this.status.textContent='已听清，正在准备讲解…';this.onState('preparing');}
    else if(p.phase==='answer_ready'){this.segments=new Map(p.segments.map(s=>[s.segment_id,s.text]));this.status.textContent='正在准备声音…';this.onState('preparing');}
    return true;
  }
  output(turnId,segmentId){
    if(!this.enabled||this.turnId!==turnId||!this.segments.has(segmentId))return false;
    this.caption.textContent=this.segments.get(segmentId);this.status.textContent='正在讲解，可取消本轮。';this.onState('speaking');return true;
  }
  stop(turnId){if(this.turnId!==turnId)return;this.enabled=false;this.segments.clear();this.caption.textContent='';}
}
