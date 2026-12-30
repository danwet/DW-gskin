#include "phonic_aec.h"
#include <math.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#define RATE 16000
#define FRAME 320
#define HISTORY (RATE * 6)
#define MAX_LAG (RATE*4)
#define CAL_CAP (RATE*12)
#define CAL_WINDOW (RATE*2/5)
#define LIVE_WINDOW (FRAME*12)
extern void *focus_webrtc_new(void);
extern void focus_webrtc_free(void *);
extern void focus_webrtc_reset(void *);
extern int focus_webrtc_process(void *,const int16_t *,const int16_t *,int16_t *);
// Only the far-end playback reference is retained for at most six seconds,
// in memory. Timestamps allow independent device clocks and output latency.
struct FocusAEC {
    void *webrtc;
    int16_t far[HISTORY];
    int64_t stamp[HISTORY];
    int lag, align, candidate, candidate_count, frame_count;
    double confidence;
    unsigned echo_only_frames;
    int64_t last_audible_reference;
    int calibrating, calibrated;
    double cal_gain,cal_corr,live_gain;
    // The local AEC reference also has an independent sample counter. This
    // survives host-clock offsets between two engines and allows ongoing
    // tracking of acoustic changes instead of relying on the calibration clock.
    int16_t seq_far[HISTORY],mic_history[LIVE_WINDOW];
    float seq_smooth[HISTORY];
    int64_t seq_stamp[HISTORY],seq_count,mic_count,seq_lag,seq_candidate;
    int live_fill,seq_votes,seq_locked,seq_misses,seq_headroom;
    double seq_sum;
    int16_t *cal_mic,*cal_ref;
    int64_t *cal_mt,*cal_rt;
    int cal_nm,cal_nr,ref_offset;
};
// A gentle downward expander after echo cancellation; do not close a
// microphone just because the other participant speaks. The whole 20 ms
// frame containing a detectable onset is passed without attenuation.
void focus_noise_gate_reset(FocusNoiseGate*g){if(g){g->floor=.0007;g->gain=1;g->hold=0;}}
double focus_noise_gate_process(FocusNoiseGate*g,int16_t x[FRAME],int confirmed_voice){
    if(!g||!x)return 1;
    double sum=0,peak=0;for(int i=0;i<FRAME;i++){double v=fabs((double)x[i]/32768.);sum+=v*v;peak=fmax(peak,v);}
    double rms=sqrt(sum/FRAME);
    // Learn the low-level, stationary noise floor only. A conservative cap
    // and peak escape preserve quiet words, breath and actual interruption.
    if(!confirmed_voice&&rms<.0055&&peak<.015)g->floor=.965*g->floor+.035*rms;
    double open=fmax(.0022,fmin(.006,2.1*g->floor));
    if(confirmed_voice||peak>=.015||rms>=open){g->hold=5;g->gain=1;return 1;}
    if(g->hold){g->hold--;g->gain=1;return 1;}
    double ratio=fmin(1,rms/open);
    double target=.12+.88*ratio*ratio;
    double previous=g->gain;
    // Smooth only the close, don't fade away the first phoneme of speech.
    g->gain=previous*.85+target*.15;
    for(int i=0;i<FRAME;i++){double gain=previous+(g->gain-previous)*(i+1)/FRAME;x[i]=(int16_t)round(x[i]*gain);}
    return g->gain;
}
int focus_noise_gate_verify(void){
    FocusNoiseGate g;focus_noise_gate_reset(&g);int16_t x[FRAME],copy[FRAME];double gain=1;
    uint32_t rand=719;
    for(int f=0;f<80;f++){for(int i=0;i<FRAME;i++){rand=rand*1664525u+1013904223u;x[i]=(int16_t)(((int)(rand>>16)-32768)/400);}gain=focus_noise_gate_process(&g,x,0);}
    fprintf(stderr,"soft expander stationary noise gain %.3f floor %.4f\n",gain,g.floor);
    if(gain>.40)return 0;
    for(int i=0;i<FRAME;i++)x[i]=(int16_t)(650*sin(i*.045));
    memcpy(copy,x,sizeof x);if(focus_noise_gate_process(&g,x,0)!=1||memcmp(x,copy,sizeof x))return 0;
    // Keep trailing fricatives and breath through the hangover, and any
    // confirmed speech regardless of its amplitude.
    for(int i=0;i<FRAME;i++)x[i]=10;
    if(focus_noise_gate_process(&g,x,0)!=1)return 0;
    for(int f=0;f<20;f++)focus_noise_gate_process(&g,x,0);
    for(int i=0;i<FRAME;i++)x[i]=15;
    memcpy(copy,x,sizeof x);return focus_noise_gate_process(&g,x,1)==1&&!memcmp(x,copy,sizeof x);
}
FocusAEC *focus_aec_new(void){
    FocusAEC*a=calloc(1,sizeof *a);if(!a)return NULL;
    a->webrtc=focus_webrtc_new();
    if(!a->webrtc){focus_aec_free(a);return NULL;}a->live_gain=1;
    return a;
}
static void calibration_release(FocusAEC*a){
    if(a->cal_mic){memset(a->cal_mic,0,CAL_CAP*sizeof(int16_t));free(a->cal_mic);}
    if(a->cal_ref){memset(a->cal_ref,0,CAL_CAP*sizeof(int16_t));free(a->cal_ref);}
    free(a->cal_mt);free(a->cal_rt);a->cal_mic=a->cal_ref=NULL;a->cal_mt=a->cal_rt=NULL;a->cal_nm=a->cal_nr=0;
}
void focus_aec_free(FocusAEC*a){if(!a)return;calibration_release(a);if(a->webrtc)focus_webrtc_free(a->webrtc);memset(a,0,sizeof *a);free(a);}
void focus_aec_clear_reference(FocusAEC*a){if(!a)return;memset(a->far,0,sizeof a->far);memset(a->stamp,0,sizeof a->stamp);a->last_audible_reference=0;a->candidate_count=0;a->frame_count=0;a->seq_count=a->mic_count=0;a->seq_votes=a->seq_locked=a->seq_misses=a->live_fill=0;a->seq_sum=0;a->live_gain=1;}
void focus_aec_begin_calibration(FocusAEC*a){
    if(!a)return;calibration_release(a);
    a->calibrating=1;a->cal_mic=calloc(CAL_CAP,sizeof(int16_t));a->cal_ref=calloc(CAL_CAP,sizeof(int16_t));
    a->cal_mt=calloc(CAL_CAP,sizeof(int64_t));a->cal_rt=calloc(CAL_CAP,sizeof(int64_t));
    if(!a->cal_mic||!a->cal_ref||!a->cal_mt||!a->cal_rt)calibration_release(a);
}
static void calibration_append(int16_t *dst,int64_t *times,int *len,const int16_t *src,size_t count,int64_t at){
    if(!dst||!times||*len>=CAL_CAP)return;
    if(count>(size_t)(CAL_CAP-*len))count=(size_t)(CAL_CAP-*len);
    memcpy(dst+*len,src,count*sizeof(int16_t));
    for(size_t i=0;i<count;i++)times[*len+i]=at+(int64_t)i;
    *len+=(int)count;
}
// Full local streams are matched by sample position, not CoreAudio's clock.
// Smooth only the coarse search signal to tolerate fractional alignment,
// resampling, loudspeaker frequency response and a quiet microphone.
static void smooth8(const int16_t *x,float *out,int n){
    double sum=0;for(int i=0;i<n;i++){sum+=x[i];if(i>=8)sum-=x[i-8];out[i]=(float)(sum/8);}
}
static double stream_match(const float *m,const float *r,int mi,int ri,int stride){
    double xx=0,yy=0,xy=0,sx=0,sy=0;int n=0;
    for(int i=0;i<CAL_WINDOW;i+=stride){double x=m[mi+i],y=r[ri+i];sx+=x;sy+=y;xx+=x*x;yy+=y*y;xy+=x*y;n++;}
    xx-=sx*sx/n;yy-=sy*sy/n;xy-=sx*sy/n;
    if(xx<4000||yy<250000)return 0;
    return fabs(xy)/sqrt(xx*yy);
}
FocusAECCalibration focus_aec_finish_calibration(FocusAEC*a){
    FocusAECCalibration r={0};if(!a)return r;a->calibrating=0;
    if(!a->cal_mic||a->cal_nm<CAL_WINDOW*2||a->cal_nr<CAL_WINDOW*2){calibration_release(a);return r;}
    float *m=calloc(a->cal_nm,sizeof(float)),*f=calloc(a->cal_nr,sizeof(float));
    if(!m||!f){free(m);free(f);calibration_release(a);return r;}
    smooth8(a->cal_mic,m,a->cal_nm);smooth8(a->cal_ref,f,a->cal_nr);
    // Identify audible portion, not the initial silence or output tail.
    int first=0,last=a->cal_nr-1;
    while(first<last&&abs(a->cal_ref[first])<300)first++;
    while(last>first&&abs(a->cal_ref[last])<300)last--;
    int offsets[3]={0},hostLag[3]={0};double scores[3]={0};
    for(int w=0;w<3&&last-first>CAL_WINDOW*2;w++){
        int ri=first+((last-first-CAL_WINDOW)*(w+1))/4;
        int best=0;double score=0;
        for(int mi=0;mi<=a->cal_nm-CAL_WINDOW;mi+=8){
            double c=stream_match(m,f,mi,ri,16);
            if(c>score){score=c;best=mi;}
        }
        int coarse=best;score=0;
        for(int d=-12;d<=12;d++){
            int mi=coarse+d;if(mi<0||mi>a->cal_nm-CAL_WINDOW)continue;
            double c=stream_match(m,f,mi,ri,4);
            if(c>score){score=c;best=mi;}
        }
        scores[w]=score;offsets[w]=best-ri;
        int64_t delta=a->cal_mt[best]-a->cal_rt[ri];
        hostLag[w]=delta>MAX_LAG?MAX_LAG+1:delta<-MAX_LAG?-MAX_LAG-1:(int)delta;
        if(score>r.correlation)r.correlation=score;
    }
    free(m);free(f);
    // Independent windows must identify essentially the same shift. A single
    // high scoring noise match, a gap or saturated mic cannot "pass".
    int chosen=-1;double bestPair=0;
    for(int i=0;i<3;i++)for(int j=i+1;j<3;j++){
        if(scores[i]<.35||scores[j]<.35||abs(offsets[i]-offsets[j])>RATE/40||
           abs(hostLag[i]-hostLag[j])>RATE/25||abs(hostLag[i])>MAX_LAG||abs(hostLag[j])>MAX_LAG)continue;
        if(scores[i]+scores[j]>bestPair){bestPair=scores[i]+scores[j];chosen=scores[i]>scores[j]?i:j;}
    }
    if(chosen<0){calibration_release(a);return r;}
    int shift=offsets[chosen],signedLag=hostLag[chosen];
    r.clock_offset_ms=signedLag*1000/RATE;
    // If the device labels mixer data as occurring later than the captured
    // echo, correct the reference clock rather than discard the real path.
    // Give AEC3 40 ms of filter headroom after correcting an advanced clock.
    a->ref_offset=signedLag<0?signedLag-640:0;
    a->lag=signedLag-a->ref_offset;
    a->align=a->lag>640?((a->lag-640)/160)*160:0;
    a->confidence=scores[chosen];focus_webrtc_reset(a->webrtc);
    double inEnergy=0,outEnergy=0,farEnergy=0;
    for(int i=0;i<=a->cal_nm-FRAME;i+=FRAME){
        int j=i-shift+(a->lag-a->align);
        int matched=i-shift;
        if(j<0||j+FRAME>a->cal_nr||matched<first||matched+FRAME>last)continue;
        int16_t clean[FRAME];if(!focus_webrtc_process(a->webrtc,a->cal_mic+i,a->cal_ref+j,clean))continue;
        // Warm the same filter used in live audio; measure only after lock,
        // using actual cancellation, not a held mute or silence detection.
        if(matched<first+RATE/2)continue;
        double e=0,o=0,fare=0;
        for(int k=0;k<FRAME;k++){double x=a->cal_mic[i+k],y=clean[k],z=a->cal_ref[matched+k];e+=x*x;o+=y*y;fare+=z*z;}
        if(fare<1e6)continue;
        inEnergy+=e;outEnergy+=o;farEnergy+=fare;r.matched_frames++;
    }
    r.delay_ms=(unsigned)(a->lag*1000/RATE);
    r.attenuation_db=10*log10(fmax(inEnergy,1)/fmax(outEnergy,1));
    r.echo_gain=sqrt(inEnergy/fmax(farEnergy,1));
    r.usable=r.matched_frames>=25&&r.attenuation_db>=5&&r.echo_gain>.001&&r.echo_gain<8;
    if(r.usable){a->calibrated=1;a->cal_gain=r.echo_gain;a->cal_corr=scores[chosen];a->live_gain=1;}else{a->ref_offset=0;a->lag=a->align=0;}
    calibration_release(a);return r;
}
void focus_aec_reference(FocusAEC*a,const int16_t *samples,size_t count,double seconds){
    if(!a||!samples||!isfinite(seconds)||seconds<=0||count>HISTORY)return;
    int64_t at=llround(seconds*RATE);
    if(a->calibrating){calibration_append(a->cal_ref,a->cal_rt,&a->cal_nr,samples,count,at);return;}
    at+=a->ref_offset;
    for(size_t i=0;i<count;i++){
        int64_t n=at+(int64_t)i;if(n<=0)continue;
        size_t k=(size_t)(n%HISTORY);a->far[k]=samples[i];a->stamp[k]=n;
        if(abs(samples[i])>300)a->last_audible_reference=n;
        if(a->calibrated){
            int64_t idx=a->seq_count++;size_t q=(size_t)(idx%HISTORY);
            if(idx>=8)a->seq_sum-=a->seq_far[(idx-8)%HISTORY];
            a->seq_sum+=samples[i];a->seq_far[q]=samples[i];a->seq_smooth[q]=(float)(a->seq_sum/8);a->seq_stamp[q]=n;
        }
    }
}
static int16_t sample_at(FocusAEC*a,int64_t n){if(n<=0)return 0;size_t k=(size_t)(n%HISTORY);return a->stamp[k]==n?a->far[k]:0;}
// Correlate pre-emphasized signals for delay search, then use full-band
// energy to decide whether the microphone contains almost exclusively echo.
// A strong independent near-end voice lowers correlation and stays audible.
static double correlation(FocusAEC*a,const int16_t*in,int64_t at,int lag,int stride,int diff){
    double xy=0,xx=0,yy=0;int64_t start=at-lag;
    for(int i=1;i<FRAME;i+=stride){double x=in[i],y=sample_at(a,start+i);if(diff){x-=in[i-1];y-=sample_at(a,start+i-1);}xy+=x*y;xx+=x*x;yy+=y*y;}
    if(xx<50000||yy<50000)return 0;
    return fabs(xy)/sqrt(xx*yy);
}
static void estimate_delay(FocusAEC*a,const int16_t *in,int64_t at){
    // SoundSource may route audio around the CoreAudio default output.
    // Search actual audible far-end history, not nominal AirPlay latency.
    if(!a->last_audible_reference||at-a->last_audible_reference>MAX_LAG+FRAME)return;
    int best=a->lag;double strength=correlation(a,in,at,best,4,1);
    // Refine promptly near the previous estimate. Broader search only while
    // uncertain, every fourth frame; a high-confidence independent voice
    // must not cause the filter to jump to unrelated earlier audio.
    for(int d=-64;d<=64;d+=4){int k=a->lag+d;if(k<0||k>MAX_LAG)continue;double c=correlation(a,in,at,k,4,1);if(c>strength){strength=c;best=k;}}
    if(!a->calibrated&&strength<.68&&(a->frame_count%4==0||a->confidence<.2)){
        int coarse=best;double q=strength;
        for(int lag=0;lag<=MAX_LAG;lag+=8){double c=correlation(a,in,at,lag,8,1);if(c>q){q=c;coarse=lag;}}
        for(int d=-12;d<=12;d++){int k=coarse+d;if(k<0||k>MAX_LAG)continue;double c=correlation(a,in,at,k,2,1);if(c>strength){strength=c;best=k;}}
    }
    if(strength>=(a->calibrated?.82:.68)){
        if(abs(best-a->candidate)<=32)a->candidate_count++;else{a->candidate=best;a->candidate_count=1;}
        if(strength>.90||a->candidate_count>=2||abs(best-a->lag)<=64){
            a->lag=best;a->confidence=strength;
            int align=best>640?((best-640)/160)*160:0;
            if(abs(align-a->align)>=320){a->align=align;focus_webrtc_reset(a->webrtc);}
        }
    }
}
// A normalized long-window match is robust to a changing microphone gain.
// Estimate gain only on correlated windows, so independent speech cannot
// drag the estimate upward. No audio is stored outside this rolling buffer.
static double live_match(FocusAEC*a,const float *m,int64_t ri,int stride,double *projection){
    if(ri<0||ri<a->seq_count-HISTORY||ri+LIVE_WINDOW>a->seq_count)return 0;
    double xx=0,yy=0,xy=0,sx=0,sy=0;int n=0;
    for(int i=8;i<LIVE_WINDOW;i+=stride){
        double x=m[i],y=a->seq_smooth[(ri+i)%HISTORY];
        sx+=x;sy+=y;xx+=x*x;yy+=y*y;xy+=x*y;n++;
    }
    xx-=sx*sx/n;yy-=sy*sy/n;xy-=sx*sy/n;
    if(xx<4000||yy<250000)return 0;
    if(projection)*projection=fabs(xy)/yy;
    return fabs(xy)/sqrt(xx*yy);
}
static void track_live(FocusAEC*a,const int16_t*in,int64_t at){
    if(!a->calibrated)return;
    memmove(a->mic_history,a->mic_history+FRAME,(LIVE_WINDOW-FRAME)*sizeof(int16_t));
    memcpy(a->mic_history+LIVE_WINDOW-FRAME,in,FRAME*sizeof(int16_t));
    if(a->live_fill<LIVE_WINDOW)a->live_fill+=FRAME;
    a->mic_count+=FRAME;
    if(a->live_fill<LIVE_WINDOW||a->frame_count%8||a->seq_count<LIVE_WINDOW||!a->last_audible_reference)return;
    if(llabs(at-a->last_audible_reference)>MAX_LAG+LIVE_WINDOW)return;
    float m[LIVE_WINDOW];smooth8(a->mic_history,m,LIVE_WINDOW);
    int64_t start=a->mic_count-LIVE_WINDOW;
    int64_t oldest=a->seq_count-HISTORY;if(oldest<0)oldest=0;
    int64_t end=a->seq_count-LIVE_WINDOW;
    int64_t lower=end-MAX_LAG;if(lower<oldest)lower=oldest;
    int64_t upper=end;
    int64_t predicted=start-a->seq_lag;
    if(a->seq_locked&&a->seq_misses<3){
        if(predicted-960>lower)lower=predicted-960;
        if(predicted+960<upper)upper=predicted+960;
    }
    int64_t best=lower;double strength=0;
    for(int64_t ri=lower;ri<=upper;ri+=8){double c=live_match(a,m,ri,24,NULL);if(c>strength){strength=c;best=ri;}}
    int64_t coarse=best;strength=0;double projected=0;
    for(int d=-12;d<=12;d++){
        double gain=0;int64_t ri=coarse+d;double c=live_match(a,m,ri,4,&gain);
        if(c>strength){strength=c;best=ri;projected=gain;}
    }
    if(strength<.35){a->seq_misses++;return;}
    a->seq_misses=0;int64_t proposal=start-best;
    if(llabs(proposal-a->seq_candidate)<160)a->seq_votes++;else{a->seq_candidate=proposal;a->seq_votes=1;}
    // A one-off match can be an unrelated utterance or a harmonic. Require
    // continuity over separate windows before changing a trained alignment.
    if(a->seq_votes<2&&strength<.70)return;
    int64_t matched=a->mic_count-FRAME-proposal;
    int available=(int)(a->seq_count-matched-FRAME);
    int headroom=available<0?0:available>640?640:(available/160)*160;
    if(!a->seq_locked||llabs(proposal-a->seq_lag)>160){a->seq_headroom=headroom;}
    a->seq_lag=proposal;a->seq_locked=1;
    if(matched>=0&&matched<a->seq_count&&matched>=a->seq_count-HISTORY){
        int64_t lag=at-a->seq_stamp[matched%HISTORY];if(lag>=0&&lag<=MAX_LAG)a->lag=(int)lag;
    }
    // Projected echo gain is independent of uncorrelated near-end speech.
    // Normalize changing input gain before AEC3 then restore the user's level
    // after cancellation. Rate-limit updates; never change hardware volume.
    double baseline=fmax(.001,a->cal_gain*fmax(.35,a->cal_corr));
    double target=fmax(.25,fmin(4.0,projected/baseline));
    if(strength>=.42)a->live_gain=.80*a->live_gain+.20*target;
}
static int16_t pcm_clip(double x){return (int16_t)fmax(-32768,fmin(32767,round(x)));}
unsigned focus_aec_delay_ms(const FocusAEC*a){return a?(unsigned)(a->lag*1000/RATE):0;}
unsigned focus_aec_echo_only_frames(const FocusAEC*a){return a?a->echo_only_frames:0;}
double focus_aec_live_gain(const FocusAEC*a){return a?a->live_gain:1;}
int focus_aec_stream_locked(const FocusAEC*a){return a?a->seq_locked:0;}
void focus_aec_process(FocusAEC*a,const int16_t input[FRAME],double seconds,int16_t output[FRAME]){
    if(!a||!isfinite(seconds)||seconds<=0){memcpy(output,input,FRAME*sizeof(*output));return;}
    int64_t at=llround(seconds*RATE);a->frame_count++;
    if(a->calibrating){calibration_append(a->cal_mic,a->cal_mt,&a->cal_nm,input,FRAME,at);memcpy(output,input,FRAME*sizeof(*output));return;}
    if(a->calibrated)track_live(a,input,at);
    if(!a->seq_locked)estimate_delay(a,input,at);
    int16_t play[FRAME];int64_t seq=a->mic_count-FRAME-a->seq_lag+a->seq_headroom;
    for(int i=0;i<FRAME;i++){
        int64_t j=seq+i;
        play[i]=a->seq_locked?(j>=0&&j<a->seq_count&&j>=a->seq_count-HISTORY?a->seq_far[j%HISTORY]:0):sample_at(a,at-a->align+i);
    }
    int16_t normalized[FRAME];double gain=a->calibrated?fmax(.25,a->live_gain):1;
    for(int i=0;i<FRAME;i++)normalized[i]=pcm_clip(input[i]/gain);
    if(!focus_webrtc_process(a->webrtc,normalized,play,output)){memcpy(output,input,FRAME*sizeof(*output));return;}
    for(int i=0;i<FRAME;i++)output[i]=pcm_clip(output[i]*gain);
    // AEC3 supplies its own nonlinear residual suppression and double-talk
    // handling. Do not mask an entire frame just because the user and
    // loudspeaker are audible together; the microphone remains full duplex.
    double match=correlation(a,input,at,a->lag,1,0);
    double rawEnergy=0,cleanEnergy=0,farEnergy=0;
    for(int i=0;i<FRAME;i++){double f=sample_at(a,at-a->lag+i);rawEnergy+=(double)input[i]*input[i];cleanEnergy+=(double)output[i]*output[i];farEnergy+=f*f;}
    if(match>.15&&farEnergy>1e6&&rawEnergy>1e5&&cleanEnergy<.25*rawEnergy)a->echo_only_frames++;

}
// Conservative additional cancellation: project only the component that
// measurably matches the *actual* far-end waveform. Never remove an entire
// frame or assume provider speech detection is a near-end speaker.
typedef struct { double corr,scale,ref_mean,independent_rms,rms,ref_rms; } ResidualProjection;
static ResidualProjection residual_projection(const int16_t *x,const int16_t *ref){
    double mx=0,mr=0,xx=0,rr=0,xr=0;
    for(int i=0;i<FRAME;i++){mx+=x[i];mr+=ref[i];}
    mx/=FRAME;mr/=FRAME;
    for(int i=0;i<FRAME;i++){double a=x[i]-mx,b=ref[i]-mr;xx+=a*a;rr+=b*b;xr+=a*b;}
    ResidualProjection p={0};
    p.rms=sqrt(xx/FRAME);p.ref_mean=mr;p.independent_rms=p.rms;p.ref_rms=sqrt(rr/FRAME);
    // A real dynamic far-end frame, not digital silence or constant offset.
    if(rr<FRAME*100.0*100.0||xx<FRAME*16.0*16.0)return p;
    p.corr=fmin(1.0,fabs(xr)/sqrt(xx*rr));p.scale=xr/rr;
    p.independent_rms=sqrt(fmax(0.,xx-xr*xr/rr)/FRAME);
    return p;
}
static int residual_echo_guard(const int16_t *raw,const int16_t *ref,const int16_t *previous,int16_t *clean){
    // Use the existing clean local voice RMS floor, not a new global VAD.
    const double independent_floor=.0018*32768.;
    ResidualProjection r=residual_projection(raw,ref),c=residual_projection(clean,ref),p=residual_projection(clean,previous);
    const int16_t *matched=ref;
    // AEC3 can output one previous frame; only the immediately adjacent
    // reference is eligible, never a search across earlier spoken phrases.
    if(p.corr>c.corr){c=p;matched=previous;}
    if(r.ref_rms<100.0||c.ref_rms<100.0)return 0;
    if(r.corr<.90||r.independent_rms>=independent_floor||c.corr<.92||c.independent_rms>=independent_floor){
        // This is local independent energy evidence, not proof of words.
        return c.independent_rms>=independent_floor&&r.independent_rms>=independent_floor?2:0;
    }
    if(fabs(c.scale)>2.0)return 0;
    for(int i=0;i<FRAME;i++)clean[i]=pcm_clip(clean[i]-c.scale*(matched[i]-c.ref_mean));
    return 1;
}
int focus_aec_residual_echo(FocusAEC*a,const int16_t input[FRAME],double seconds,int16_t output[FRAME]){
    if(!a||a->calibrating||!isfinite(seconds)||seconds<=0||(!a->seq_locked&&a->confidence<.68))return 0;
    int16_t ref[FRAME],previous[FRAME];int64_t at=llround(seconds*RATE);
    int64_t seq=a->mic_count-FRAME-a->seq_lag;
    for(int i=0;i<FRAME;i++){
        int64_t n=seq+i,b=n-FRAME;
        if(a->seq_locked&&seq>=FRAME&&seq>=a->seq_count-HISTORY+FRAME&&seq+FRAME<=a->seq_count){
            ref[i]=a->seq_far[n%HISTORY];previous[i]=a->seq_far[b%HISTORY];
        }else{ref[i]=sample_at(a,at-a->lag+i);previous[i]=sample_at(a,at-a->lag-FRAME+i);}
    }
    return residual_echo_guard(input,ref,previous,output);
}
int focus_aec_residual_verify(void){
    int16_t ref[FRAME],previous[FRAME],raw[FRAME],clean[FRAME],original[FRAME],near[FRAME];uint32_t rand=4231;
    for(int i=0;i<FRAME;i++){rand=rand*1664525u+1013904223u;ref[i]=(int16_t)(((int)(rand>>16)-32768)/4);rand=rand*1664525u+1013904223u;previous[i]=(int16_t)(((int)(rand>>16)-32768)/4);near[i]=(int16_t)(1800*sin(i*.112));raw[i]=pcm_clip(ref[i]*.5);clean[i]=pcm_clip(ref[i]*.12);}
    double before=0,after=0;for(int i=0;i<FRAME;i++)before+=(double)clean[i]*clean[i];
    if(residual_echo_guard(raw,ref,previous,clean)!=1)return 0;
    for(int i=0;i<FRAME;i++)after+=(double)clean[i]*clean[i];
    if(after>before*.01)return 0;
    // Real simultaneous near-end voice is not modified at all.
    for(int i=0;i<FRAME;i++){raw[i]=pcm_clip(ref[i]*.5+near[i]);clean[i]=pcm_clip(ref[i]*.12+near[i]);}
    memcpy(original,clean,sizeof clean);
    if(residual_echo_guard(raw,ref,previous,clean)!=2||memcmp(clean,original,sizeof clean))return 0;
    // Quiet independent component survives exact correlated subtraction.
    for(int i=0;i<FRAME;i++){near[i]=(int16_t)(30*sin(i*.112));raw[i]=pcm_clip(ref[i]*.5+near[i]);clean[i]=pcm_clip(previous[i]*.12+near[i]);}
    if(residual_echo_guard(raw,ref,previous,clean)!=1)return 0;
    double near_energy=0,cross=0;for(int i=0;i<FRAME;i++){near_energy+=(double)near[i]*near[i];cross+=(double)clean[i]*near[i];}
    if(near_energy<=0||cross/near_energy<.90||cross/near_energy>1.10)return 0;
    // No matched physical echo: independent PCM remains byte-identical.
    memset(ref,0,sizeof ref);memset(previous,0,sizeof previous);memcpy(clean,near,sizeof clean);memcpy(original,clean,sizeof clean);
    if(residual_echo_guard(raw,ref,previous,clean)==1||memcmp(clean,original,sizeof clean))return 0;
    return 1;
}
// Synthetic far-end, delayed echo, and independent near-end simultaneous
// speech-shaped signal. No hardware/device, recording or paid API required.
int focus_aec_verify(void){
    FocusAEC*a=focus_aec_new();if(!a)return 0;focus_aec_begin_calibration(a);
    FocusAECCalibration cal={0};
    int16_t far[FRAME],near[FRAME],clean[FRAME],history[FRAME]={0};
    double ein=0,eout=0,cross=0,nearEnergy=0,filtered=0;uint32_t rand=317;
    for(int frame=0;frame<220;frame++){
        for(int i=0;i<FRAME;i++){rand=rand*1664525u+1013904223u;double white=((int32_t)(rand>>16)-32768)/32768.0;filtered=.65*filtered+.35*white;far[i]=(int16_t)(filtered*17000);}
        double t=100.0+frame*.02;focus_aec_reference(a,far,FRAME,t);
        for(int i=0;i<FRAME;i++){double nv=(frame>=180)?3500*sin((frame*FRAME+i)*.071):0;near[i]=(int16_t)(.65*history[i]+nv);}
        focus_aec_process(a,near,t,clean);
        if(frame>=120&&frame<175)for(int i=0;i<FRAME;i++){ein+=(double)near[i]*near[i];eout+=(double)clean[i]*clean[i];}
        // Preprocessor adds one frame of algorithmic delay: correlate with
        // previous near tone phase instead of assuming zero delay.
        if(frame==174){cal=focus_aec_finish_calibration(a);focus_aec_clear_reference(a);}
        if(frame>=190){for(int i=0;i<FRAME;i++){double nv=3500*sin(((frame-1)*FRAME+i)*.071);cross+=clean[i]*nv;nearEnergy+=nv*nv;}}
        memcpy(history,far,sizeof history);
    }
    focus_aec_free(a);
    fprintf(stderr,"AEC3 test1 usable=%d frames=%u attenuation=%.2f cross=%.3f delay=%u corr=%.3f\n",cal.usable,cal.matched_frames,cal.attenuation_db,cross/nearEnergy,cal.delay_ms,cal.correlation);
    if(!(cal.usable&&cal.matched_frames>=25&&cal.attenuation_db>=5&&fabs(cross/nearEnergy)>.15))return 0;
    a=focus_aec_new();if(!a)return 0;
    enum { LONG_DELAY=RATE*5/4, RING=LONG_DELAY+FRAME };
    int16_t *delay=calloc(RING,sizeof(int16_t));if(!delay){focus_aec_free(a);return 0;}
    double before=0,after=0,nearCross=0,independent=0;
    for(int frame=0;frame<220;frame++){
        for(int i=0;i<FRAME;i++){rand=rand*1664525u+1013904223u;far[i]=(int16_t)(((int32_t)(rand>>16)-32768)/2);delay[(frame*FRAME+i)%RING]=far[i];}
        double t=200.0+frame*.02;focus_aec_reference(a,far,FRAME,t);
        for(int i=0;i<FRAME;i++){int j=frame*FRAME+i-LONG_DELAY;double x=j>=0?delay[j%RING]*.55:0;double nv=frame>185?5000*sin((frame*FRAME+i)*.047):0;near[i]=(int16_t)(x+nv);}
        focus_aec_process(a,near,t,clean);
        if(frame>=140&&frame<180)for(int i=0;i<FRAME;i++){before+=(double)near[i]*near[i];after+=(double)clean[i]*clean[i];}
        if(frame>=195)for(int i=0;i<FRAME;i++){double nv=5000*sin(((frame-1)*FRAME+i)*.047);nearCross+=clean[i]*nv;independent+=nv*nv;}
    }
    unsigned ms=focus_aec_delay_ms(a);free(delay);focus_aec_free(a);
    fprintf(stderr,"AEC3 test2 delay=%u attenuation=%.2f cross=%.3f\n",ms,10*log10(before/fmax(after,1)),nearCross/independent);
    if(!(ms>=1245&&ms<=1255&&before>0&&after/before<.30&&fabs(nearCross/independent)>.15))return 0;
    // Weak acoustic return (about 25 dB below the local signal), with
    // a non-grid delay, room reflection and unrelated ambient noise.
    // The test requires a real measured path, not a lowered success bar.
    for(int variant=0;variant<2;variant++){
    a=focus_aec_new();if(!a)return 0;focus_aec_begin_calibration(a);
    enum { WEAK_DELAY=2261, WEAK_RING=4096 };
    int16_t weakHistory[WEAK_RING]={0};double sm=0,lo=0;
    for(int frame=0;frame<300;frame++){
        for(int i=0;i<FRAME;i++){
            rand=rand*1664525u+1013904223u;double white=((int32_t)(rand>>16)-32768)/32768.0;
            sm=.84*sm+.16*white;lo=.72*lo+.28*sm;
            far[i]=(int16_t)(lo*13107);weakHistory[(frame*FRAME+i)%WEAK_RING]=far[i];
        }
        double t=300.0+frame*.02;focus_aec_reference(a,far,FRAME,t+variant*.30);
        for(int i=0;i<FRAME;i++){
            int j=frame*FRAME+i-WEAK_DELAY;
            rand=rand*1664525u+1013904223u;
            double noise=(((int32_t)(rand>>16)-32768)/32768.0)*12;
            double echo=j>=0?weakHistory[j%WEAK_RING]*.055:0;
            if(j>=31)echo+=weakHistory[(j-31)%WEAK_RING]*.015;
            near[i]=(int16_t)(echo+noise);
        }
        focus_aec_process(a,near,t,clean);
    }
    cal=focus_aec_finish_calibration(a);focus_aec_free(a);
    fprintf(stderr,"AEC3 test3 variant=%d usable=%d attenuation=%.2f corr=%.3f clock=%d\n",variant,cal.usable,cal.attenuation_db,cal.correlation,cal.clock_offset_ms);
    if(!cal.usable||(!variant&&(cal.delay_ms<138||cal.delay_ms>145))||(variant&&(cal.clock_offset_ms>-155||cal.clock_offset_ms<-163||cal.delay_ms!=40)))return 0;
    }
    // No acoustic coupling: never report success from the test sound alone.
    a=focus_aec_new();if(!a)return 0;focus_aec_begin_calibration(a);
    for(int frame=0;frame<120;frame++){
        for(int i=0;i<FRAME;i++){
            rand=rand*1664525u+1013904223u;far[i]=(int16_t)(((int32_t)(rand>>16)-32768)/4);
            rand=rand*1664525u+1013904223u;near[i]=(int16_t)(((int32_t)(rand>>16)-32768)/120);
        }
        double t=400.0+frame*.02;focus_aec_reference(a,far,FRAME,t);focus_aec_process(a,near,t,clean);
    }
    cal=focus_aec_finish_calibration(a);focus_aec_free(a);
    if(cal.usable)return 0;
    // Realistic capture gain rising during a long loudspeaker-only turn,
    // a new engine clock offset after calibration, then independent speech.
    a=focus_aec_new();if(!a)return 0;focus_aec_begin_calibration(a);
    enum { ADAPT_DELAY=2261, ADAPT_RING=4096 };
    int16_t adaptHistory[ADAPT_RING]={0};double sm2=0,lo2=0;
    double raw=0,resid=0,voiceS=0,voiceC=0,voiceN=0,trackedGain=0;
    for(int phase=0;phase<2;phase++){
        if(phase){cal=focus_aec_finish_calibration(a);if(!cal.usable){focus_aec_free(a);return 0;}focus_aec_clear_reference(a);memset(adaptHistory,0,sizeof adaptHistory);}
        for(int frame=0;frame<(phase?420:240);frame++){
            for(int i=0;i<FRAME;i++){
                rand=rand*1664525u+1013904223u;double white=((int32_t)(rand>>16)-32768)/32768.0;
                sm2=.84*sm2+.16*white;lo2=.72*lo2+.28*sm2;
                far[i]=(int16_t)(lo2*16000);adaptHistory[(frame*FRAME+i)%ADAPT_RING]=far[i];
            }
            double t=500.0+phase*20+frame*.02;
            focus_aec_reference(a,far,FRAME,t+(phase?.10:0));
            double gain=phase?.10+.22*fmin(1.0,frame/280.0):.10;
            for(int i=0;i<FRAME;i++){
                int j=frame*FRAME+i-ADAPT_DELAY;
                double e=j>=0?adaptHistory[j%ADAPT_RING]*gain:0;
                if(j>=27)e+=adaptHistory[(j-27)%ADAPT_RING]*gain*.2;
                double tone=phase&&frame>=365?3500*sin((frame*FRAME+i)*.047):0;
                near[i]=pcm_clip(e+tone);
            }
            focus_aec_process(a,near,t,clean);
            if(phase&&frame>=170&&frame<340)for(int i=0;i<FRAME;i++){raw+=(double)near[i]*near[i];resid+=(double)clean[i]*clean[i];}
            if(phase&&frame==340)trackedGain=a->live_gain;
            if(phase&&frame>=390)for(int i=0;i<FRAME;i++){
                double angle=(frame*FRAME+i)*.047;
                voiceS+=clean[i]*3500*sin(angle);voiceC+=clean[i]*3500*cos(angle);voiceN+=3500.0*3500/2;
            }
        }
    }
    double atten=10*log10(fmax(raw,1)/fmax(resid,1)),preserved=hypot(voiceS,voiceC)/fmax(voiceN,1);
    fprintf(stderr,"AEC3 dynamic calibrated-clock test: locked=%d indexlag=%lld gain=%.2f attenuation=%.2f speech=%.3f\n",a->seq_locked,(long long)a->seq_lag,trackedGain,atten,preserved);
    int pass=a->seq_locked&&llabs(a->seq_lag-ADAPT_DELAY)<160&&trackedGain>1.2&&atten>=6&&preserved>.25;
    focus_aec_free(a);return pass;
}
