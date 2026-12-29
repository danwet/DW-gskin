//! Local WebRTC AEC3 for independent microphone and loudspeaker devices.
//! Audio stays in RAM; no additional provider, recording or audio routing.
use std::ffi::c_void;
use webrtc_audio_processing::{Processor, config::{Config, EchoCanceller, NoiseSuppression, NoiseSuppressionLevel}};

const FRAME: usize = 160;

#[no_mangle]
pub extern "C" fn focus_webrtc_new() -> *mut c_void {
    let Ok(processor) = Processor::new(16_000) else { return std::ptr::null_mut(); };
    processor.set_config(Config {
        echo_canceller: Some(EchoCanceller::Full { stream_delay_ms: None }),
        ..Default::default()
    });
    Box::into_raw(Box::new(processor)).cast()
}

#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_free(ptr: *mut c_void) {
    if !ptr.is_null() { drop(Box::from_raw(ptr.cast::<Processor>())); }
}

#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_reset(ptr: *mut c_void) {
    if let Some(processor) = ptr.cast::<Processor>().as_ref() { processor.reinitialize(); }
}

/// AEC3 consumes 10 ms chunks. C passes 20 ms of mono PCM, timestamp-aligned
/// against the actual local playback mix. Never close the microphone gate.
#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_process(ptr: *mut c_void, mic: *const i16, far: *const i16, out: *mut i16) -> i32 {
    let Some(processor) = ptr.cast::<Processor>().as_ref() else { return 0; };
    if mic.is_null() || far.is_null() || out.is_null() { return 0; }
    let input = std::slice::from_raw_parts(mic, FRAME*2);
    let render = std::slice::from_raw_parts(far, FRAME*2);
    let output = std::slice::from_raw_parts_mut(out, FRAME*2);
    for half in 0..2 {
        let start = half*FRAME;
        let mut capture = [0f32; FRAME];
        let mut reference = [0f32; FRAME];
        for i in 0..FRAME {
            capture[i] = input[start+i] as f32 / 32768.;
            reference[i] = render[start+i] as f32 / 32768.;
        }
        if processor.analyze_render_frame([&reference[..]]).is_err() ||
            processor.process_capture_frame([&mut capture[..]]).is_err() { return 0; }
        for i in 0..FRAME { output[start+i] = (capture[i]*32768.).round().clamp(-32768.,32767.) as i16; }
    }
    1
}


// Independent post-AEC noise suppression. Do not change the already verified
// echo filter, hardware gain, per-app output routing or learned calibration.
#[no_mangle]
pub extern "C" fn focus_webrtc_noise_new() -> *mut c_void {
    let Ok(processor) = Processor::new(16_000) else { return std::ptr::null_mut(); };
    processor.set_config(Config {
        noise_suppression: Some(NoiseSuppression {
            level: NoiseSuppressionLevel::Low,
            analyze_linear_aec_output: false,
        }),
        ..Default::default()
    });
    Box::into_raw(Box::new(processor)).cast()
}

#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_denoise(ptr: *mut c_void, pcm: *mut i16) -> i32 {
    let Some(processor) = ptr.cast::<Processor>().as_ref() else { return 0; };
    if pcm.is_null() { return 0; }
    let input = std::slice::from_raw_parts_mut(pcm, FRAME*2);
    let mut result = [0i16; FRAME*2];
    for half in 0..2 {
        let start = half*FRAME;
        let mut capture = [0f32; FRAME];
        for i in 0..FRAME { capture[i] = input[start+i] as f32 / 32768.; }
        if processor.process_capture_frame([&mut capture[..]]).is_err(){return 0;}
        for i in 0..FRAME { result[start+i] = (capture[i]*32768.).round().clamp(-32768.,32767.) as i16; }
    }
    input.copy_from_slice(&result);
    1
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stationary_noise_is_reduced_without_losing_speech() {
        let p=focus_webrtc_noise_new();assert!(!p.is_null());
        let mut random=981u32;let(mut before,mut after,mut voice_before,mut voice_after)=(0.,0.,0.,0.);
        for frame in 0..200 {
            let mut pcm=[0i16;320];
            for i in 0..320 {
                random=random.wrapping_mul(1664525).wrapping_add(1013904223);
                let noise=((random>>16) as i32-32768) as f64/160.;
                let t=(frame*320+i) as f64;
                let voice=if frame>=140 {1200.*(1.+0.5*(t*0.002).sin())*((t*0.045).sin()+0.35*(t*0.095).sin())} else {0.};
                pcm[i]=(noise+voice).round() as i16;
            }
            if (90..140).contains(&frame){before+=pcm.iter().map(|x|(*x as f64).powi(2)).sum::<f64>();}
            if frame>=155{voice_before+=pcm.iter().map(|x|(*x as f64).powi(2)).sum::<f64>();}
            assert_eq!(unsafe{focus_webrtc_denoise(p,pcm.as_mut_ptr())},1);
            if (90..140).contains(&frame){after+=pcm.iter().map(|x|(*x as f64).powi(2)).sum::<f64>();}
            if frame>=155{voice_after+=pcm.iter().map(|x|(*x as f64).powi(2)).sum::<f64>();}
        }
        unsafe{focus_webrtc_free(p)};
        eprintln!("synthetic NS low: noise ratio {:.3}, voiced ratio {:.3}",after/before,voice_after/voice_before);
        assert!(after/before<0.8);
        assert!(voice_after/voice_before>0.25);
    }
}

// Output-side noise suppression: separately process the actual received
// 24 kHz voice after Phonic, before the existing playback jitter buffer.
// Preserve partial packets across boundaries; never reset between words.
const OUTPUT_FRAME:usize=240;
struct OutputNoise { processor:Processor, partial:[f32;OUTPUT_FRAME], len:usize }
impl OutputNoise {
    fn new()->Option<Self>{
        let processor=Processor::new(24_000).ok()?;
        processor.set_config(Config{
            noise_suppression:Some(NoiseSuppression{level:NoiseSuppressionLevel::Moderate,analyze_linear_aec_output:false}),
            ..Default::default()
        });
        Some(Self{processor,partial:[0.;OUTPUT_FRAME],len:0})
    }
    fn process(&mut self, input:&[f32],output:&mut[f32])->Option<usize>{
        if output.len()<(self.len+input.len())/OUTPUT_FRAME*OUTPUT_FRAME{return None}
        let mut written=0;
        for &sample in input {
            self.partial[self.len]=sample;
            self.len+=1;
            if self.len==OUTPUT_FRAME {
                self.processor.process_capture_frame([&mut self.partial[..]]).ok()?;
                output[written..written+OUTPUT_FRAME].copy_from_slice(&self.partial);
                written+=OUTPUT_FRAME;self.len=0;
            }
        }
        Some(written)
    }
    fn flush(&mut self,output:&mut[f32])->Option<usize>{
        let mut n=0;
        // Flush the partial frame and the 10 ms overlap tail. This is only
        // used at the documented end of an assistant turn.
        if self.len>0{
            let pad=[0.;OUTPUT_FRAME];n=self.process(&pad[..OUTPUT_FRAME-self.len],output)?;
        }
        n+=self.process(&[0.;OUTPUT_FRAME],&mut output[n..])?;
        Some(n)
    }
}
#[no_mangle]
pub extern "C" fn focus_webrtc_output_new()->*mut c_void{
    OutputNoise::new().map_or(std::ptr::null_mut(),|p|Box::into_raw(Box::new(p)).cast())
}
#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_output_free(ptr:*mut c_void){if !ptr.is_null(){drop(Box::from_raw(ptr.cast::<OutputNoise>()));}}
#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_output_process(ptr:*mut c_void,input:*const f32,count:usize,out:*mut f32,capacity:usize)->usize{
    let Some(p)=ptr.cast::<OutputNoise>().as_mut()else{return usize::MAX};
    if input.is_null()||out.is_null()||count>240_000||capacity<count{return usize::MAX}
    p.process(std::slice::from_raw_parts(input,count),std::slice::from_raw_parts_mut(out,capacity)).unwrap_or(usize::MAX)
}
#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_output_flush(ptr:*mut c_void,out:*mut f32,capacity:usize)->usize{
    let Some(p)=ptr.cast::<OutputNoise>().as_mut()else{return usize::MAX};
    if out.is_null()||capacity<OUTPUT_FRAME*2{return usize::MAX}
    p.flush(std::slice::from_raw_parts_mut(out,capacity)).unwrap_or(usize::MAX)
}
#[no_mangle]
pub unsafe extern "C" fn focus_webrtc_output_discard(ptr:*mut c_void){
    if let Some(p)=ptr.cast::<OutputNoise>().as_mut(){let mut sink=[0.;OUTPUT_FRAME*2];let _=p.flush(&mut sink);p.len=0;}
}

#[cfg(test)]
mod output_tests{
    use super::*;
    #[test] fn output_voice_24k_preserves_packets_and_stationary_noise_is_reduced() {
        let mut filter=OutputNoise::new().unwrap();
        let mut rng=43u32;let(mut before,mut after,mut voice_before,mut voice_after)=(0.,0.,0.,0.);
        for frame in 0..200{
            let mut input=[0f32;OUTPUT_FRAME];
            for i in 0..OUTPUT_FRAME{
                rng=rng.wrapping_mul(1664525).wrapping_add(1013904223);
                let noise=((rng>>16) as i32-32768) as f32/32768.*0.004;
                let t=(frame*OUTPUT_FRAME+i) as f32;
                let voice=if frame>=140{0.12*(1.+0.5*(t*0.001).sin())*((t*0.029).sin()+0.35*(t*0.063).sin())}else{0.};
                input[i]=(noise+voice).clamp(-1.,1.);
            }
            let mut out=[0f32;OUTPUT_FRAME];
            // Deliberately split every packet at a non-10ms boundary.
            assert_eq!(filter.process(&input[..83],&mut out),Some(0));
            assert_eq!(filter.process(&input[83..],&mut out),Some(OUTPUT_FRAME));
            let energy=|x:&[f32]|x.iter().map(|v|(*v as f64).powi(2)).sum::<f64>();
            if (90..140).contains(&frame){before+=energy(&input);after+=energy(&out);}
            if frame>=155{voice_before+=energy(&input);voice_after+=energy(&out);}
        }
        let mut tail=[0.;OUTPUT_FRAME*2];assert_eq!(filter.flush(&mut tail),Some(OUTPUT_FRAME));
        eprintln!("synthetic output NS 24k noise ratio {:.3}, speech ratio {:.3}",after/before,voice_after/voice_before);
        assert!(after/before<0.45);assert!(voice_after/voice_before>0.35);
    }
}
