// AudioWorklet: stream 20ms of mono PCM16, exactly 16kHz, no recording/storage.
// Fractional interpolation supports iOS' hardware sample rates without
// depending on the browser granting a requested AudioContext rate.
class FocusSamPCM extends AudioWorkletProcessor {
  constructor() {
    super();this.ratio=sampleRate/16000;this.phase=0;this.previous=0;
    this.frame=new Int16Array(320);this.offset=0;this.muted=false;this.active=false;
    this.port.onmessage=e=>{
      if(e.data?.type==="mute"){this.muted=e.data.value===true;this.previous=0;this.phase=0;this.offset=0;}
      if(e.data?.type==="active"){this.active=e.data.value===true;this.previous=0;this.phase=0;this.offset=0;}
    };
  }
  process(inputs,outputs) {
    for(const channel of outputs[0]??[])channel.fill(0);
    const input=inputs[0]?.[0];if(!input||!input.length)return true;
    if(!this.active){this.previous=0;this.phase=0;this.offset=0;return true;}
    // Work in the interval between consecutive samples, carrying phase over
    // callbacks. This preserves output duration at 44.1/48kHz.
    for(let i=0;i<input.length;i++){
      const current=this.muted?0:input[i],last=this.muted?0:this.previous;
      while(this.phase<=1){
        const v=Math.max(-1,Math.min(1,last+(current-last)*this.phase));
        this.frame[this.offset++]=v<0?Math.round(v*32768):Math.round(v*32767);
        if(this.offset===320){const b=this.frame.buffer;this.port.postMessage(b,[b]);this.frame=new Int16Array(320);this.offset=0;}
        this.phase+=this.ratio;
      }
      this.phase-=1;this.previous=current;
    }
    return true;
  }
}
registerProcessor("focus-sam-pcm",FocusSamPCM);
