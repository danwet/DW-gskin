#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <Speech/Speech.h>
#import <CoreAudio/CoreAudio.h>
#import <AudioToolbox/AudioToolbox.h>
#import <stdatomic.h>
#import <math.h>
#import "phonic_aec.h"
#import "FishRealtime.h"
extern int focus_fish_allowed(void);
extern void focus_fish_event(const char *, unsigned);
#import "scherm_meekijken.h"

// All state and network callbacks are serialized on the main queue. The audio
// callback only converts/copies local PCM and never sends it directly.
extern void gskin_phonic_event(const char *);
extern void *focus_webrtc_noise_new(void);
extern void focus_webrtc_free(void *);
extern int focus_webrtc_denoise(void *,int16_t *);
extern void *focus_webrtc_output_new(void);
extern void focus_webrtc_output_free(void *);
extern size_t focus_webrtc_output_process(void *,const float *,size_t,float *,size_t);
extern size_t focus_webrtc_output_flush(void *,float *,size_t);
extern void focus_webrtc_output_discard(void *);
extern int focus_phonic_offer_allowed(void);
extern int focus_phonic_callback_allowed(void);
static _Atomic double meterRMS = -160, meterPeak = -160;
static _Atomic uint64_t nativeConnectionEpoch=0,lastSendPackets=0,lastSendBatchPackets=0,lastSendQueueOverflows=0;
static _Atomic double lastSendQueuePeak=0,lastSendCompletionMs=0,lastSendOverflowAgeMs=0;
static _Atomic int bufferedInput = 0;
// Persist only aggregate diagnostics from the last local call. Never record
// the user's microphone/voice or save PCM; remote calls do not affect this.
static _Atomic double lastReceivedPeak=0, lastMixerPeak=0;
static _Atomic uint64_t lastReceivedFrames=0,lastMixerFrames=0,lastMicFrames=0,lastSentFrames=0,lastMutedFrames=0,lastUserTurns=0,lastAudibleFrames=0,lastQuietFrames=0;
static _Atomic double lastMicPeak=0,lastCleanPeak=0,referenceShift=0,lastLiveGain=1,lastMaxGain=1,lastPlaybackGapMs=0;
static _Atomic uint64_t lastPlaybackGaps=0,lastNoiseGateFrames=0,lastIdleOutputFrames=0;
static _Atomic double lastNoiseGateGain=1,lastNoiseFloorDb=-65;
// Call lifetime numeric metadata only; independent of audio-graph restarts.
// No PCM, text, device identifier, or account details enter diagnostics.
static _Atomic double callRawPeak=0,callCleanPeak=0,callSentPeak=0,callInputPeak0=0,callInputPeak1=0;
static _Atomic uint64_t callInputCount0=0,callInputCount1=0,callInputChannels=0,callInputFormat=0,callConvertErrors=0,callChannelFallback=0;
static _Atomic uint64_t callRawSamples=0,callQueuedSamples=0,callCleanVoiceFrames=0,callRawVoiceFrames=0,callProviderTurns=0,callRouteRestarts=0,callCaptureBacklog=0;
static _Atomic uint64_t callResidualProjected=0,callIndependentFrames=0,callInterruptEcho=0,callInterruptNear=0,callInterruptUnknown=0;
static int callDbBucket(double peak){return (int)fmax(-160.,fmin(0.,5.*round(20.*log10(fmax(peak,1e-8))/5.)));}
static void resetCallAudioMetrics(void){atomic_store(&callInputPeak0,0);atomic_store(&callInputPeak1,0);atomic_store(&callInputCount0,0);atomic_store(&callInputCount1,0);atomic_store(&callInputChannels,0);atomic_store(&callInputFormat,0);atomic_store(&callConvertErrors,0);atomic_store(&callChannelFallback,0);atomic_store(&callRawPeak,0);atomic_store(&callCleanPeak,0);atomic_store(&callSentPeak,0);atomic_store(&callRawSamples,0);atomic_store(&callQueuedSamples,0);atomic_store(&callCleanVoiceFrames,0);atomic_store(&callRawVoiceFrames,0);atomic_store(&callProviderTurns,0);atomic_store(&callRouteRestarts,0);atomic_store(&callCaptureBacklog,0);atomic_store(&callResidualProjected,0);atomic_store(&callIndependentFrames,0);atomic_store(&callInterruptEcho,0);atomic_store(&callInterruptNear,0);atomic_store(&callInterruptUnknown,0);}
static _Atomic int lastStreamLocked=0,lastDenoiseActive=0,lastOutputDenoiseActive=0;
static _Atomic uint64_t lastOutputDenoiseFrames=0;
static _Atomic uint64_t lastReferenceFrames=0,lastAECFrames=0,localCaptureFrames=0,lastEchoDelayMs=0,lastEchoOnlyFrames=0,lastConfirmedInterrupts=0,lastCancelledInputs=0;
static uint64_t callMsBucket(double ms){return (uint64_t)fmin(300000.,fmax(0.,10.*round(ms/10.)));}
static NSDictionary *callAudioMetrics(BOOL running){return @{@"input0_db":@(callDbBucket(atomic_load(&callInputPeak0))),@"input1_db":@(callDbBucket(atomic_load(&callInputPeak1))),@"input0_count":@(atomic_load(&callInputCount0)),@"input1_count":@(atomic_load(&callInputCount1)),@"input_channels":@(atomic_load(&callInputChannels)),@"input_format":@(atomic_load(&callInputFormat)),@"convert_errors":@(atomic_load(&callConvertErrors)),@"channel_fallback":@(atomic_load(&callChannelFallback)),@"engine_running":@(running?1:0),@"raw_db":@(callDbBucket(atomic_load(&callRawPeak))),@"clean_db":@(callDbBucket(atomic_load(&callCleanPeak))),@"sent_db":@(callDbBucket(atomic_load(&callSentPeak))),@"raw_samples":@(atomic_load(&callRawSamples)),@"queued_samples":@(atomic_load(&callQueuedSamples)),@"clean_voice_frames":@(atomic_load(&callCleanVoiceFrames)),@"raw_voice_frames":@(atomic_load(&callRawVoiceFrames)),@"provider_turns":@(atomic_load(&callProviderTurns)),@"route_restarts":@(atomic_load(&callRouteRestarts)),@"capture_backlog":@(atomic_load(&callCaptureBacklog)),@"send_packets":@(atomic_load(&lastSendPackets)),@"send_batch_packets":@(atomic_load(&lastSendBatchPackets)),@"send_queue_peak":@((uint64_t)atomic_load(&lastSendQueuePeak)),@"send_completion_ms":@(callMsBucket(atomic_load(&lastSendCompletionMs))),@"send_overflow_age_ms":@(callMsBucket(atomic_load(&lastSendOverflowAgeMs))),@"send_overflows":@(atomic_load(&lastSendQueueOverflows)),@"confirmed_interrupts":@(atomic_load(&lastConfirmedInterrupts)),@"playback_gaps":@(atomic_load(&lastPlaybackGaps)),@"max_playback_gap_ms":@(callMsBucket(atomic_load(&lastPlaybackGapMs))),@"echo_only_frames":@(atomic_load(&lastEchoOnlyFrames)),@"reference_frames":@(atomic_load(&lastReferenceFrames)),@"projected_frames":@(atomic_load(&callResidualProjected)),@"independent_frames":@(atomic_load(&callIndependentFrames)),@"interrupt_echo":@(atomic_load(&callInterruptEcho)),@"interrupt_near":@(atomic_load(&callInterruptNear)),@"interrupt_unknown":@(atomic_load(&callInterruptUnknown))};}
static NSString *lastEchoMode;
static BOOL localVoiceTest=NO;
static NSString *calibrationState=@"idle", *calibrationMessage=@"";
static double calibrationDelay=0, calibrationAttenuation=0;
static unsigned calibrationFrames=0;
static NSString *lastLocalOutput, *lastDefaultOutput;
static void peakMax(_Atomic double *target,double value){double previous=atomic_load(target);while(value>previous&&!atomic_compare_exchange_weak(target,&previous,value)){} }
// Numeric peaks only; no source buffer is copied or retained for diagnostics.
typedef struct {double peak;uint64_t count;} FocusInputPeak;
static FocusInputPeak inputChannelPeak(AVAudioPCMBuffer*b,NSUInteger ch){
    FocusInputPeak r={0,0};if(ch>=b.format.channelCount||!b.frameLength)return r;
    NSUInteger stride=b.stride;if(!stride)return r;
    const float *f=b.floatChannelData?b.floatChannelData[ch]:NULL;
    const int16_t *i16=b.int16ChannelData?b.int16ChannelData[ch]:NULL;
    const int32_t *i32=b.int32ChannelData?b.int32ChannelData[ch]:NULL;
    if(!f&&!i16&&!i32)return r;
    for(AVAudioFrameCount i=0;i<b.frameLength;i++){NSUInteger j=(NSUInteger)i*stride;double x=f?fabs((double)f[j]):i16?fabs((double)i16[j])/32768.0:fabs((double)i32[j])/2147483648.0;if(isfinite(x)){r.count++;r.peak=fmax(r.peak,x);}}
    return r;
}
static BOOL pcmHasSignal(AVAudioPCMBuffer*b){const int16_t*s=b.int16ChannelData?b.int16ChannelData[0]:NULL;if(!s)return NO;for(AVAudioFrameCount i=0;i<b.frameLength;i++)if(s[i])return YES;return NO;}
static AVAudioConverterOutputStatus convertInput(AVAudioConverter*c,AVAudioPCMBuffer*b,AVAudioPCMBuffer*out){__block BOOL given=NO;NSError *e=nil;return [c convertToBuffer:out error:&e withInputFromBlock:^AVAudioBuffer*(AVAudioPacketCount wanted,AVAudioConverterInputStatus *status){if(given){*status=AVAudioConverterInputStatus_NoDataNow;return nil;}given=YES;*status=AVAudioConverterInputStatus_HaveData;return b;}];}
static AudioDeviceID defaultAudioDevice(AudioObjectPropertySelector selector){
    AudioDeviceID device=kAudioObjectUnknown;UInt32 size=sizeof(device);AudioObjectPropertyAddress addr={selector,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    return AudioObjectGetPropertyData(kAudioObjectSystemObject,&addr,0,NULL,&size,&device)==noErr?device:kAudioObjectUnknown;
}
static NSString *audioDeviceName(AudioDeviceID device){
    if(device==kAudioObjectUnknown)return @"Onbekend";
    CFStringRef label=NULL;UInt32 size=sizeof(label);AudioObjectPropertyAddress addr={kAudioObjectPropertyName,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    if(AudioObjectGetPropertyData(device,&addr,0,NULL,&size,&label)!=noErr||!label)return @"Onbekend";
    return CFBridgingRelease(label);
}
static AudioDeviceID nodeDevice(AVAudioIONode *node){
    AudioUnit unit=node.audioUnit;AudioDeviceID device=kAudioObjectUnknown;UInt32 size=sizeof(device);
    return unit&&AudioUnitGetProperty(unit,kAudioOutputUnitProperty_CurrentDevice,kAudioUnitScope_Global,0,&device,&size)==noErr?device:kAudioObjectUnknown;
}
// Change only this application's HAL unit. Never set either system default.
// The input bus is the actual bound hardware format; outputFormat can
// remain a stale 44.1 kHz client format after selecting 48 kHz USB audio.
static AVAudioFormat* captureHardwareFormat(AVAudioInputNode* node){return [node inputFormatForBus:0];}
static BOOL bindDevice(AVAudioIONode *node,AudioDeviceID expected){
    if(expected==kAudioObjectUnknown||!node.audioUnit)return NO;
    if(nodeDevice(node)==expected)return YES;
    OSStatus r=AudioUnitSetProperty(node.audioUnit,kAudioOutputUnitProperty_CurrentDevice,kAudioUnitScope_Global,0,&expected,sizeof(expected));
    return r==noErr&&nodeDevice(node)==expected;
}
static UInt32 transportType(AudioDeviceID device){
    UInt32 transport=0,size=sizeof(transport);AudioObjectPropertyAddress addr={kAudioDevicePropertyTransportType,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    if(device!=kAudioObjectUnknown)AudioObjectGetPropertyData(device,&addr,0,NULL,&size,&transport);return transport;
}
static BOOL compatibleDuplex(AudioDeviceID inDevice,AudioDeviceID outDevice){
    if(inDevice==kAudioObjectUnknown||outDevice==kAudioObjectUnknown)return NO;
    return inDevice==outDevice||(transportType(inDevice)==kAudioDeviceTransportTypeBuiltIn&&transportType(outDevice)==kAudioDeviceTransportTypeBuiltIn);
}
static NSString *engineOutputName(AVAudioEngine *engine){
    AudioDeviceID d=nodeDevice(engine.outputNode);
    return d!=kAudioObjectUnknown?audioDeviceName(d):[@"Systeemstandaard: " stringByAppendingString:audioDeviceName(defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice))];
}
static NSString *lastLocalInput;
// STS is a continuous PCM stream, including silence. A silent packet is
// transport, not evidence that the assistant is speaking. -55 dBFS leaves
// normal quiet syllables intact while ignoring zero/near-zero padding.
static BOOL audiblePCM(double peak){return peak>=.00178;}
static double audioHostSeconds(AVAudioTime*t){return t.isHostTimeValid?[AVAudioTime secondsForHostTime:t.hostTime]:NSProcessInfo.processInfo.systemUptime;}
static double extendPlayback(double now,double previous,double duration){return MAX(now,previous)+duration;}
static const double initialPlaybackBuffer=.14;
static BOOL needsPlaybackBuffer(double now,double previous){return previous<=0||now>previous;}

static double updateAudibleDeadline(double old,double scheduledEnd,BOOL audible){return audible?scheduledEnd:old;}
static AudioObjectPropertyAddress inputDefaultProperty(void){return (AudioObjectPropertyAddress){kAudioHardwarePropertyDefaultInputDevice,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};}
static AudioObjectPropertyAddress outputDefaultProperty(void){return (AudioObjectPropertyAddress){kAudioHardwarePropertyDefaultOutputDevice,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};}
// PCM16LE -> 24 kHz mono float, used by playback and the offline regression.
static AVAudioPCMBuffer *phonicPCMBuffer(NSData *data,double *peak){
    if(!data.length||data.length%2)return nil;
    AVAudioFrameCount n=(AVAudioFrameCount)(data.length/2); AVAudioFormat *format=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];
    AVAudioPCMBuffer *b=[[AVAudioPCMBuffer alloc]initWithPCMFormat:format frameCapacity:n];if(!b)return nil;b.frameLength=n;
    const uint8_t *bytes=data.bytes;float *out=b.floatChannelData[0];double p=0;
    for(AVAudioFrameCount j=0;j<n;j++){int16_t sample=(int16_t)((uint16_t)bytes[2*j]|((uint16_t)bytes[2*j+1]<<8));out[j]=(float)sample/32768.f;p=fmax(p,fabs(out[j]));}
    if(peak)*peak=p;return b;
}

static void emit(NSDictionary *event) {
    NSData *d = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
    if(d) gskin_phonic_event([[[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] UTF8String]);
}
static void onMain(void (^work)(void)) {
    if(NSThread.isMainThread) work(); else dispatch_async(dispatch_get_main_queue(), work);
}
static NSCalendar *utcCalendar(void) {
    NSCalendar *cal=[[NSCalendar alloc]initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
    cal.timeZone=[NSTimeZone timeZoneWithAbbreviation:@"UTC"];return cal;
}
static NSDate *cycleStart(NSDate *now,NSInteger resetDay) {
    NSCalendar *cal=utcCalendar();
    NSDateComponents *p=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:now];
    NSInteger days=[cal rangeOfUnit:NSCalendarUnitDay inUnit:NSCalendarUnitMonth forDate:now].length;
    if(p.day<MIN(resetDay,days)){
        p.day=1;NSDate *prev=[cal dateByAddingUnit:NSCalendarUnitMonth value:-1 toDate:[cal dateFromComponents:p] options:0];
        p=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:prev];
        days=[cal rangeOfUnit:NSCalendarUnitDay inUnit:NSCalendarUnitMonth forDate:prev].length;
    }
    p.day=MIN(MAX(1,resetDay),days);return [cal dateFromComponents:p];
}
static NSString *dayKey(NSString *account,NSDate *date) {
    NSDateFormatter *f=[NSDateFormatter new];f.locale=[NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    f.timeZone=[NSTimeZone timeZoneWithAbbreviation:@"UTC"];f.dateFormat=@"yyyy-MM-dd";
    return [NSString stringWithFormat:@"gskin.phonic.seconds.%@.%@",account,[f stringFromDate:date]];
}
static NSInteger used(NSString *account,NSInteger resetDay) {
    NSDate *now=NSDate.date;NSCalendar *cal=utcCalendar();
    NSDate *day=cycleStart(now,resetDay);NSInteger total=0;
    for(int i=0;i<32&&[day compare:now]!=NSOrderedDescending;i++){
        NSString *key=dayKey(account,day);
        total+=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:key]);
        total+=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:[key stringByAppendingString:@".preview"]]);
        day=[cal dateByAddingUnit:NSCalendarUnitDay value:1 toDate:day options:0];
    }
    return total;
}
// The safety reservation stays at full connection time. For the display,
 // count measured silence above the first ten seconds at 5% of the rate.
 // Older calls lack this breakdown and retain their original upper estimate.
static double silenceDiscount(double seconds){return .95*fmax(0,seconds-10);}
// Informational day meter. The existing full-time monthly reservation
// remains the independent safety budget; no daily cutoff is introduced.
static NSCalendar *amsterdamCalendar(void){
    NSCalendar *cal=[[NSCalendar alloc]initWithCalendarIdentifier:NSCalendarIdentifierGregorian];cal.timeZone=[NSTimeZone timeZoneWithName:@"Europe/Amsterdam"];return cal;
}
static NSDate *meterDayStart(NSDate*date){
    NSCalendar*cal=amsterdamCalendar();
    NSDate*start=[cal dateBySettingHour:5 minute:0 second:0 ofDate:date options:0];
    if([date compare:start]==NSOrderedAscending)start=[cal dateByAddingUnit:NSCalendarUnitDay value:-1 toDate:start options:0];
    return start;
}
static NSDate *meterDayNext(NSDate*start){return [amsterdamCalendar() dateByAddingUnit:NSCalendarUnitDay value:1 toDate:start options:0];}
static NSString*meterDayID(NSDate*start){return [NSString stringWithFormat:@"%.0f",start.timeIntervalSince1970];}
static NSString*meterKey(NSString*account){return [@"gskin.phonic.local-meter.v1." stringByAppendingString:account];}
static NSString*meterPolicyKey(NSString*account){return [@"gskin.phonic.daily-silence.v1." stringByAppendingString:account];}
static BOOL meterPolicy(NSString*account){id value=[NSUserDefaults.standardUserDefaults objectForKey:meterPolicyKey(account)];return value?[value boolValue]:YES;}
static NSString*topupKey(NSString*account){return [@"gskin.phonic.topups.v1." stringByAppendingString:account];}
static NSString*meterResetKey(NSString*account){return [@"gskin.phonic.reset-day.v1." stringByAppendingString:account];}
static NSInteger meterResetDay(NSString*account){NSInteger n=[NSUserDefaults.standardUserDefaults integerForKey:meterResetKey(account)];return n>=1&&n<=31?n:1;}
static void meterNoteReset(NSString*account,NSInteger reset){if(reset>=1&&reset<=31)[NSUserDefaults.standardUserDefaults setInteger:reset forKey:meterResetKey(account)];}
static NSDate*cycleNext(NSDate*now,NSInteger reset){
    NSCalendar*cal=utcCalendar();NSDate*start=cycleStart(now,reset);
    NSDateComponents*c=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth fromDate:start];c.day=1;
    NSDate*next=[cal dateByAddingUnit:NSCalendarUnitMonth value:1 toDate:[cal dateFromComponents:c] options:0];
    c=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth fromDate:next];c.day=MIN(reset,[cal rangeOfUnit:NSCalendarUnitDay inUnit:NSCalendarUnitMonth forDate:next].length);return [cal dateFromComponents:c];
}
static NSInteger purchasedSeconds(NSInteger cents){return cents*60/7;}
static NSInteger allocationDays(NSDate*now,NSDate*end){
    NSInteger count=0;for(NSDate*d=meterDayStart(now);[d compare:end]==NSOrderedAscending&&count<34;d=meterDayNext(d))count++;return MAX(1,count);
}
static NSArray*topupEntries(NSString*account){return [NSUserDefaults.standardUserDefaults arrayForKey:topupKey(account)]?:@[];}
static NSDictionary*topupSummary(NSArray*records,NSDate*now,NSInteger reset){
    NSInteger cents=0,seconds=0;
    NSDate*cycle=cycleStart(now,reset);
    for(NSDictionary*r in records){
        if(![r isKindOfClass:NSDictionary.class]||[r[@"cycle"] doubleValue]!=cycle.timeIntervalSince1970||[r[@"reset"] integerValue]!=reset)continue;
        NSInteger amount=[r[@"cents"] integerValue],n=[r[@"days"] integerValue];double start=[r[@"start"] doubleValue];
        if(amount<1||amount>50000||n<1||n>34||start<=0)continue;
        cents+=amount;seconds+=purchasedSeconds(amount);
    }
    return @{@"cents":@(cents),@"seconds":@(seconds)};
}
static NSString*meterLimitKey(NSString*account){return [@"gskin.phonic.meter-limit.v1." stringByAppendingString:account];}
static void meterNoteLimit(NSString*account,NSInteger limit){if(limit>=1&&limit<=428)[NSUserDefaults.standardUserDefaults setInteger:limit forKey:meterLimitKey(account)];}
static NSInteger meterLimit(NSString*account){NSInteger n=[NSUserDefaults.standardUserDefaults integerForKey:meterLimitKey(account)];return n>=1&&n<=428?n:400;}
static NSInteger remainingBudgetDays(NSDate*now,NSInteger reset){NSDate*cycle=cycleStart(now,reset),*anchor=meterDayStart(now);if([anchor compare:cycle]==NSOrderedAscending)anchor=meterDayNext(anchor);return allocationDays(anchor,cycleNext(now,reset));}
static NSInteger dynamicTarget(NSInteger base,NSInteger extra,double prior,NSInteger days){return (NSInteger)floor(fmax(0,base*60.0+extra-fmax(0,prior))/MAX(1,days));}
// Completed UTC-day safety counters are already actual or conservative crash reservations.
// The only extra interval is UTC midnight to local 05:00, drawn from the
// previous local budget day's measured UTC segment, never from today's usage.
static double meterPrior(NSString*account,NSDate*now,NSInteger reset,NSDictionary*ledger){
    NSDate*cycle=cycleStart(now,reset),*anchor=meterDayStart(now);if([anchor compare:cycle]!=NSOrderedDescending)return 0;
    NSCalendar*utc=utcCalendar();NSDate*utcDay=[utc startOfDayForDate:anchor];double prior=0;
    for(NSDate*d=cycle;[d compare:utcDay]==NSOrderedAscending;d=[utc dateByAddingUnit:NSCalendarUnitDay value:1 toDate:d options:0]){
        NSString*key=dayKey(account,d);prior+=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:key])+MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:[key stringByAppendingString:@".preview"]]);
    }
    NSString*segment=meterDayID(utcDay);
    for(NSString*k in ledger[@"days"]){if(k.doubleValue<anchor.timeIntervalSince1970)prior+=fmax(0,[ledger[@"days"][k][@"utc_conservative"][segment] doubleValue]);}
    return prior;
}
static double frozenPrior(NSMutableDictionary*records,NSDate*now,NSInteger reset,double(^measure)(void)){
    NSDate*cycle=cycleStart(now,reset),*anchor=meterDayStart(now);NSString*recordID=[NSString stringWithFormat:@"%@:%@:%ld",meterDayID(anchor),meterDayID(cycle),(long)reset];
    NSNumber*record=records[recordID];if([record isKindOfClass:NSNumber.class])return fmax(0,record.doubleValue);
    double prior=fmax(0,measure()); records[recordID]=@(prior);
    for(NSString*k in [records.allKeys copy])if(k.doubleValue<anchor.timeIntervalSince1970-3*86400)[records removeObjectForKey:k];return prior;
}
static NSInteger meterTargetWithLedger(NSString*account,NSDate*now,NSDictionary*ledger){
    NSInteger reset=meterResetDay(account),base=meterLimit(account);NSString*key=[@"gskin.phonic.daily-allocation.v2." stringByAppendingString:account];
    // Freeze the prior-day spend for the current day/period; a topup changes
    // only the available numerator. Never include new usage from this day.
    @synchronized(NSUserDefaults.standardUserDefaults){
        NSMutableDictionary*records=[[NSUserDefaults.standardUserDefaults dictionaryForKey:key] mutableCopy]?:[NSMutableDictionary new];NSUInteger before=records.count;
        __block BOOL measured=NO;double prior=frozenPrior(records,now,reset,^double{measured=YES;return meterPrior(account,now,reset,ledger);});
        if(measured||records.count!=before)[NSUserDefaults.standardUserDefaults setObject:records forKey:key];
        return dynamicTarget(base,[topupSummary(topupEntries(account),now,reset)[@"seconds"] integerValue],prior,remainingBudgetDays(now,reset));
    }
}
static NSInteger meterTarget(NSString*account,NSDate*now){return meterTargetWithLedger(account,now,[NSUserDefaults.standardUserDefaults dictionaryForKey:meterKey(account)]?:@{});}
static BOOL meterPausedFor(BOOL enabled,double seconds,NSInteger target){return enabled&&seconds>=target;}
static BOOL meterPaused(NSString*account,NSDate*now){
    NSDictionary*ledger=[NSUserDefaults.standardUserDefaults dictionaryForKey:meterKey(account)];
    return meterPausedFor(meterPolicy(account),[ledger[@"days"][meterDayID(meterDayStart(now))][@"conservative"] doubleValue],meterTarget(account,now));
}

static NSString*meterISO(NSDate*d){return [[[NSISO8601DateFormatter alloc]init] stringFromDate:d];}
static NSMutableDictionary*meterLoad(NSString*account,NSDate*now){
    NSDictionary*stored=[NSUserDefaults.standardUserDefaults dictionaryForKey:meterKey(account)];
    if([stored[@"since"] isKindOfClass:NSNumber.class]&&[stored[@"days"] isKindOfClass:NSDictionary.class])return [stored mutableCopy];
    return [@{@"since":@(now.timeIntervalSince1970),@"days":@{}} mutableCopy];
}
// One monotonic interval into one or two local-day buckets. Silence
// discount belongs only to its actual discounted tail, not the whole turn.
static NSArray<NSString*>*meterAddDynamic(NSMutableDictionary*ledger,NSDate*from,double elapsed,double discountFrom,BOOL preview,NSInteger(^target)(NSDate*)){
    if(!isfinite(elapsed)||elapsed<=0||elapsed>600||!isfinite(discountFrom))return @[];
    NSMutableArray<NSString*>*crossings=[NSMutableArray new];
    NSMutableDictionary*days=[ledger[@"days"] mutableCopy];if(!days)days=[NSMutableDictionary new];
    double offset=0;
    while(offset<elapsed){
        NSDate*at=[from dateByAddingTimeInterval:offset],*anchor=meterDayStart(at);
        NSDate*utcAnchor=[utcCalendar() startOfDayForDate:at],*utcNext=[utcCalendar() dateByAddingUnit:NSCalendarUnitDay value:1 toDate:utcAnchor options:0];
        double length=fmin(elapsed-offset,fmin([meterDayNext(anchor) timeIntervalSinceDate:at],[utcNext timeIntervalSinceDate:at]));if(length<=0)break;
        double discount=.95*fmax(0,offset+length-fmax(offset,discountFrom));
        NSString*id=meterDayID(anchor);NSDictionary*old=days[id];
        double conservative=[old[@"conservative"] doubleValue]+length;
        NSInteger goal=target?target(at):840;BOOL notice=[old[@"notice"] boolValue];NSInteger noticeTarget=[old[@"notice_target"] integerValue];if(!notice&&conservative>=goal){notice=YES;noticeTarget=goal;[crossings addObject:id];}
        NSMutableDictionary*updated=old?[old mutableCopy]:[NSMutableDictionary new];updated[@"connected"]=@([old[@"connected"] doubleValue]+(preview?0:length));updated[@"estimated"]=@([old[@"estimated"] doubleValue]+(preview?length:fmax(0,length-discount)));updated[@"conservative"]=@(conservative);updated[@"notice"]=@(notice);updated[@"notice_target"]=@(noticeTarget);NSMutableDictionary*utc=[old[@"utc_conservative"] mutableCopy]?:[NSMutableDictionary new];NSString*utcID=meterDayID(utcAnchor);utc[utcID]=@([utc[utcID] doubleValue]+length);updated[@"utc_conservative"]=utc;days[id]=updated;ledger[@"days"]=days;
        offset+=length;
    }
    for(NSString*key in [days.allKeys copy])if(key.doubleValue<from.timeIntervalSince1970-62*86400)[days removeObjectForKey:key];
    ledger[@"days"]=days;return crossings;
}
static NSArray<NSString*>*meterAdd(NSMutableDictionary*ledger,NSDate*from,double elapsed,double discountFrom,BOOL preview){return meterAddDynamic(ledger,from,elapsed,discountFrom,preview,nil);}
static void meterRecord(NSString*account,NSDate*from,double elapsed,double discountFrom,BOOL preview){
    if(!account.length||!from||elapsed<=0)return;
    NSMutableDictionary*ledger=meterLoad(account,from);NSArray<NSString*>*crossings=meterAddDynamic(ledger,from,elapsed,discountFrom,preview,^NSInteger(NSDate*d){return meterTargetWithLedger(account,d,ledger);});
    [NSUserDefaults.standardUserDefaults setObject:ledger forKey:meterKey(account)];
    // Persist before emitting. The status exposes the same day identifier
    // if the WebView missed this one event; never start a voice connection.
    for(NSString*day in crossings){NSDate*start=[NSDate dateWithTimeIntervalSince1970:day.doubleValue];emit(@{@"type":@"daily_budget_crossed",@"account":account,@"notice_id":day,@"daily_reset_at":meterISO(meterDayNext(start)),@"daily_conservative_seconds":ledger[@"days"][day][@"conservative"],@"daily_target_seconds":ledger[@"days"][day][@"notice_target"],@"daily_silence_enabled":@(meterPolicy(account)),@"daily_auto_speech_paused":@(meterPaused(account,NSDate.date))});}
}
static NSString *usageAdjustmentKey(NSString*key,NSString*kind){return [NSString stringWithFormat:@"%@.%@",key,kind];}
static double usageAdjustments(NSString*account,NSInteger resetDay,NSString*kind){
    NSDate *now=NSDate.date;NSCalendar *cal=utcCalendar();NSDate *day=cycleStart(now,resetDay);double total=0;
    for(int i=0;i<32&&[day compare:now]!=NSOrderedDescending;i++){
        total+=fmax(0,[NSUserDefaults.standardUserDefaults doubleForKey:usageAdjustmentKey(dayKey(account,day),kind)]);
        day=[cal dateByAddingUnit:NSCalendarUnitDay value:1 toDate:day options:0];
    }
    return total;
}
// Stop a session at the UTC day boundary; there is never a reservation
// straddling a possible monthly reset.
static NSInteger untilMidnight(void){
    NSCalendar*cal=utcCalendar();NSDate*now=NSDate.date;
    NSDate*next=[cal dateByAddingUnit:NSCalendarUnitDay value:1 toDate:[cal startOfDayForDate:now] options:0];
    return MAX(1,(NSInteger)floor([next timeIntervalSinceDate:now]));
}

static BOOL wakePhrase(NSString *s) {
    NSString *clean=[[s stringByFoldingWithOptions:NSDiacriticInsensitiveSearch locale:[NSLocale localeWithLocaleIdentifier:@"nl_NL"]] lowercaseString];
    NSArray *parts=[clean componentsSeparatedByCharactersInSet:[[NSCharacterSet letterCharacterSet] invertedSet]];
    NSMutableArray *words=[NSMutableArray new];
    for(NSString *p in parts) if(p.length) [words addObject:p];
    if(words.count<2) return NO;
    for(NSUInteger i=1;i<words.count;i++)if([@[@"hey",@"he",@"hee",@"hay",@"hi"] containsObject:words[i-1]]&&[words[i] isEqualToString:@"sam"])return YES;
    return NO;
}

// Silence/end-of-task and transient recognizer failures are ordinary during
// all-day local listening. Preserve the user's enabled intent; back off when
// repeatedly unavailable, without opening a paid session.
static NSTimeInterval wakeRetryDelay(NSInteger failures){return failures>=4?30.0:2.0;}
static BOOL offerActuallyPlayed(BOOL offered,BOOL sent,BOOL interrupted,BOOL providerEnded,BOOL rendered,NSUInteger pending){
    return offered&&!sent&&!interrupted&&providerEnded&&rendered&&pending==0;
}
static NSString *safeCloseCause(NSString*reason,NSString*explicitCause){
    if(explicitCause.length)return explicitCause;
    if([reason isEqual:@"De spraakbuffer raakte vol. Probeer opnieuw."])return @"send_queue_full";
    if([reason isEqual:@"Phonic-verbinding gesloten."]||[reason isEqual:@"Verbinding met Phonic onderbroken."])return @"transport";
    if([reason isEqual:@"Phonic heeft de sessie geweigerd. Controleer de sleutel en stem."])return @"provider_rejected";
    if([reason isEqual:@"Phonic reageert niet."])return @"provider_timeout";
    if([reason isEqual:@"Audioverbinding liep achter."])return @"audio_overflow";
    if([reason isEqual:@"Audioapparaat tijdens toestemmingsvraag gewijzigd."])return @"offer_audio_route";
    if(reason.length)return @"local_error";
    return @"closed";
}
// Documented Phonic error contains optional error.code and param_errors.
// Never retain or forward message text, parameter values or raw field names.
static NSString *safeWorkProviderCause(NSDictionary *event){
    NSDictionary *params=[event[@"param_errors"] isKindOfClass:NSDictionary.class]?event[@"param_errors"]:nil;
    BOOL voice=NO,model=NO,tools=NO;
    for(id raw in params){
        if(![raw isKindOfClass:NSString.class])continue;
        NSString *field=[(NSString*)raw lowercaseString];
        if([field isEqual:@"voice"]||[field hasPrefix:@"voice."]||[field hasPrefix:@"voice["])voice=YES;
        if([field isEqual:@"model"]||[field hasPrefix:@"model."])model=YES;
        if([field isEqual:@"tools"]||[field hasPrefix:@"tools."]||[field hasPrefix:@"tools["]||[field isEqual:@"tool_schema"])tools=YES;
    }
    if(tools)return @"provider_config_tools";if(voice)return @"provider_config_voice";if(model)return @"provider_config_model";
    if(params.count)return @"provider_config";
    NSDictionary *err=[event[@"error"] isKindOfClass:NSDictionary.class]?event[@"error"]:nil;
    NSString *code=[err[@"code"] isKindOfClass:NSString.class]?err[@"code"]:@"";
    if(code.length==4&&[code rangeOfCharacterFromSet:NSCharacterSet.decimalDigitCharacterSet.invertedSet].location==NSNotFound){NSInteger n=code.integerValue;if((n>=4100&&n<=4108)||(n>=4300&&n<=4323))return @"provider_config";}
    return @"provider_rejected";
}
// Exact documented tool ACK and literal say text. Only a matching tool
// completion can release the already local-approved speech response.
static BOOL workAudioPermitted(BOOL work,BOOL gate,BOOL handoff){return !handoff&&(!work||gate);}
static BOOL workAckMatches(NSString *pending,NSString *expectedName,NSDictionary *event){
    NSDictionary *tool=[event[@"tool"] isKindOfClass:NSDictionary.class]?event[@"tool"]:nil;
    return pending.length&&[event[@"tool_call_id"] isEqual:pending]&&[tool[@"name"] isEqual:expectedName];
}
static NSString *workLiteralText(NSDictionary *answer){
    if(![answer[@"beschikbaar"] respondsToSelector:@selector(boolValue)]||![answer[@"beschikbaar"] boolValue]||![answer[@"antwoord"] isKindOfClass:NSString.class])return @"Mijn lokale assistent kon deze vraag nu niet beantwoorden.";
    NSString *text=[answer[@"antwoord"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if(!text.length)return @"Mijn lokale assistent heeft geen antwoord gegeven.";
    if(text.length<=1000)return text;
    // Preserve the literal available prefix and be honest about the bound;
    // never cut a surrogate/composed character or silently claim completeness.
    NSUInteger cut=900;NSRange last=[text rangeOfComposedCharacterSequenceAtIndex:cut-1];if(NSMaxRange(last)>cut)cut=last.location;
    if(!cut)return @"Mijn antwoord is te lang om in één keer voor te lezen. Vraag gerust gerichter.";
    NSString *prefix=[text substringToIndex:cut];NSRange space=[prefix rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet options:NSBackwardsSearch];
    if(space.location!=NSNotFound&&space.location>600)prefix=[prefix substringToIndex:space.location];
    return [prefix stringByAppendingString:@" … Mijn antwoord is langer; vraag gerust door."];
}
int gskin_phonic_verify_work_reply(void){
    // Ordinary direct Phonic audio is allowed; only a pending local tool
    // closes the remote-specific gate, until a confirmed say starts.
    if(!workAudioPermitted(YES,YES,NO)||workAudioPermitted(YES,NO,YES)||workAudioPermitted(YES,NO,NO)||!workAudioPermitted(YES,YES,NO)||!workAudioPermitted(NO,NO,NO))return 4;
    NSDictionary *ack=@{@"tool_call_id":@"fixture",@"tool":@{@"name":@"hermes_raadpleeg"}};
    if(!workAckMatches(@"fixture",@"hermes_raadpleeg",ack)||workAckMatches(@"other",@"hermes_raadpleeg",ack)||workAckMatches(@"fixture",@"hermes_raadpleeg",@{@"tool_call_id":@"fixture",@"tool":@{@"name":@"other"}}))return 1;
    if(!workAckMatches(@"fixture",@"internet_zoek",@{@"tool_call_id":@"fixture",@"tool":@{@"name":@"internet_zoek"}})||workAckMatches(@"fixture",@"internet_zoek",ack))return 5;
    if(![workLiteralText(@{@"beschikbaar":@YES,@"antwoord":@"Ja?"}) isEqual:@"Ja?"]||workLiteralText(@{@"beschikbaar":@NO}).length<1)return 2;
    NSString *longText=[@"x" stringByPaddingToLength:2000 withString:@"x" startingAtIndex:0];if(workLiteralText(@{@"beschikbaar":@YES,@"antwoord":longText}).length>1000)return 3;
    return 0;
}
static BOOL wakeRetryCurrent(NSUInteger expected,NSUInteger current,BOOL armed,BOOL live,BOOL connecting){
    return expected==current&&armed&&!live&&!connecting;
}

// CoreAudio can synchronously wait inside AVAudioEngine.inputNode or HAL
// startup. Keep the wake-only graph entirely on one worker, separate from the
// existing live/dictation/calibration graph. Main owns intent/generation only.
@interface FocusWakeCapture : NSObject {
    atomic_bool _cancelled;
    atomic_bool _accepting;
}
@property(nonatomic,strong) AVAudioEngine *engine;
@property(nonatomic,strong) AVAudioInputNode *input;
@property(nonatomic,copy) AudioObjectPropertyListenerBlock inputListener;
@property AudioDeviceID device;
@property BOOL tapInstalled;
- (void)cancel;
- (BOOL)cancelled;
- (void)accept;
- (BOOL)accepting;
@end
@implementation FocusWakeCapture
- (instancetype)init {if((self=[super init])){atomic_init(&_cancelled,false);atomic_init(&_accepting,false);}return self;}
- (void)cancel {atomic_store(&_cancelled,true);atomic_store(&_accepting,false);}
- (BOOL)cancelled {return atomic_load(&_cancelled);}
- (void)accept {atomic_store(&_accepting,true);}
- (BOOL)accepting {return !atomic_load(&_cancelled)&&atomic_load(&_accepting);}
@end
static dispatch_queue_t wakeHardwareQueue(void){
    static dispatch_queue_t queue;static dispatch_once_t once;
    dispatch_once(&once,^{queue=dispatch_queue_create("focus.wake.hardware",DISPATCH_QUEUE_SERIAL);});
    return queue;
}
// Release only nodes we actually installed on this app's graph. Never
// access a lazy input/output node during teardown or change system devices.
static void releaseAudioGraph(AVAudioEngine *engine,AVAudioNode *inputTap,AVAudioNode *mixerTap,AVAudioPlayerNode *player,AVAudioInputNode *voiceNode){
    if(!engine)return;
    [player stop];[engine stop];
    if(inputTap){@try{[inputTap removeTapOnBus:0];}@catch(NSException *e){}}
    if(mixerTap&&mixerTap!=inputTap){@try{[mixerTap removeTapOnBus:0];}@catch(NSException *e){}}
    if(player){@try{if([engine.attachedNodes containsObject:player]){[engine disconnectNodeOutput:player];[engine detachNode:player];}}@catch(NSException *e){}}
    if(voiceNode){@try{if(voiceNode.isVoiceProcessingEnabled){NSError *error=nil;[voiceNode setVoiceProcessingEnabled:NO error:&error];}}@catch(NSException *e){}}
    @try{[engine reset];}@catch(NSException *e){}
}
static void releaseWakeGraph(FocusWakeCapture *capture){
    if(capture.inputListener){AudioObjectPropertyAddress addr=inputDefaultProperty();AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject,&addr,dispatch_get_main_queue(),capture.inputListener);capture.inputListener=nil;}
    releaseAudioGraph(capture.engine,capture.tapInstalled?capture.input:nil,nil,nil,nil);capture.tapInstalled=NO;capture.input=nil;capture.engine=nil;
}

// Official STS audio_chunk limit: at most 40 ms, with 20 ms frames
// recommended. Keep original input cadence, coalesce only two already queued
// adjacent audio frames under backlog, never across a control boundary.
// Pending 48×20ms plus at most one in-flight 40ms packet = one
// second of bounded audio. Short transport stalls may catch up; a
// sustained stall still closes explicitly, never drops or reorders speech.
static const NSUInteger phonicSendMaxUnits=48,phonicInputFrameBytes=640;
static BOOL addPhonicSendUnit(NSMutableArray *queue,id unit){
    if(queue.count>=phonicSendMaxUnits)return NO;
    if([unit isKindOfClass:NSData.class]&&[(NSData*)unit length]!=phonicInputFrameBytes)return NO;
    if(![unit isKindOfClass:NSData.class]&&![unit isKindOfClass:NSDictionary.class])return NO;
    [queue addObject:unit];return YES;
}
static id takePhonicSendUnit(NSMutableArray *queue){
    id first=queue.firstObject;if(!first)return nil;[queue removeObjectAtIndex:0];
    if([first isKindOfClass:NSData.class]&&[queue.firstObject isKindOfClass:NSData.class]){
        NSMutableData *pair=[first mutableCopy];[pair appendData:queue.firstObject];[queue removeObjectAtIndex:0];return pair;
    }
    return first;
}
// A dedicated FIFO per physical socket. The main thread only does a bounded
// in-memory enqueue; base64/JSON and send completion never depend on the
// UI, AEC or the provider receive callback. No audio is silently dropped.
@interface FocusPhonicSender : NSObject
- (instancetype)initWithSocket:(NSURLSessionWebSocketTask*)socket failure:(void(^)(void))failure;
- (NSInteger)enqueue:(id)unit; // 1 accepted, 0 already closing, -1 bounded overflow
- (void)drain;
- (void)close;
@end
@implementation FocusPhonicSender {
    NSURLSessionWebSocketTask *_socket;
    void(^_failure)(void);
    dispatch_queue_t _worker;
    NSLock *_lock;
    NSMutableArray *_pending;
    BOOL _closed,_scheduled,_inFlight;
    double _inFlightAt;
}
- (instancetype)initWithSocket:(NSURLSessionWebSocketTask*)socket failure:(void(^)(void))failure{
    if((self=[super init])){_socket=socket;_failure=[failure copy];_worker=dispatch_queue_create("focus.phonic.send",DISPATCH_QUEUE_SERIAL);_lock=[NSLock new];_pending=[NSMutableArray new];}return self;
}
- (NSInteger)enqueue:(id)unit {
    [_lock lock];
    if(_closed){[_lock unlock];return 0;}
    if(!addPhonicSendUnit(_pending,unit)){double age=_inFlightAt?fmax(0.,(NSProcessInfo.processInfo.systemUptime-_inFlightAt)*1000.):0.;[_lock unlock];peakMax(&lastSendOverflowAgeMs,age);atomic_fetch_add(&lastSendQueueOverflows,1);return -1;}
    peakMax(&lastSendQueuePeak,(double)_pending.count);
    BOOL kick=!_scheduled&&!_inFlight;if(kick)_scheduled=YES;[_lock unlock];
    if(kick)dispatch_async(_worker,^{[self drain];});
    return 1;
}
- (void)close {
    [_lock lock];_closed=YES;[_pending removeAllObjects];[_lock unlock];
}
- (void)fail {
    [_lock lock];BOOL notify=!_closed;_closed=YES;[_pending removeAllObjects];[_lock unlock];
    if(notify&&_failure)_failure();
}
- (void)drain {
    [_lock lock];_scheduled=NO;
    if(_closed||_inFlight||!_pending.count){[_lock unlock];return;}
    id unit=takePhonicSendUnit(_pending);_inFlight=YES;_inFlightAt=NSProcessInfo.processInfo.systemUptime;[_lock unlock];
    NSDictionary *message=[unit isKindOfClass:NSData.class]?@{@"type":@"audio_chunk",@"audio":[(NSData*)unit base64EncodedStringWithOptions:0]}:unit;
    NSData *encoded=[NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    if(!encoded){[self fail];return;}
    [_lock lock];BOOL stopped=_closed;[_lock unlock];if(stopped)return;
    double sentAt=NSProcessInfo.processInfo.systemUptime;
    BOOL batched=[unit isKindOfClass:NSData.class]&&[(NSData*)unit length]==2*phonicInputFrameBytes;
    NSString *text=[[NSString alloc]initWithData:encoded encoding:NSUTF8StringEncoding];if(!text){[self fail];return;}
    // No lock around the network API: hangup never waits for the driver.
    [_socket sendMessage:[[NSURLSessionWebSocketMessage alloc]initWithString:text] completionHandler:^(NSError *err){
        dispatch_async(self->_worker,^{
            [self->_lock lock];BOOL closed=self->_closed;self->_inFlight=NO;self->_inFlightAt=0;
            if(!closed)self->_scheduled=YES;[self->_lock unlock];
            if(closed)return;if(err){[self fail];return;}
            atomic_fetch_add(&lastSendPackets,1);if(batched)atomic_fetch_add(&lastSendBatchPackets,1);
            peakMax(&lastSendCompletionMs,(NSProcessInfo.processInfo.systemUptime-sentAt)*1000);
            [self drain];
        });
    }];
}
@end

@interface GskinPhonic : NSObject <NSURLSessionTaskDelegate>
@property BOOL armed,live,ready,ending,speechEnded,wakeStopped,connecting,dictating,remote,workLive,workAnswerAllowed;
@property(nonatomic,strong) FocusFishRealtime *fish;
@property BOOL fishRearm;
@property unsigned remoteVoiceRun;
@property uint64_t workCaptureFrames,workVoiceFrames,workProviderTurns;
@property double workMicPeak;
@property BOOL workEndVetoLogged;
@property uint64_t workLiveId;
@property(nonatomic,copy) NSString *workSayId,*workSayText,*workSayName;
@property BOOL workSayInFlight,workAudioSeen;
@property NSUInteger workSaySerial;
@property(nonatomic,copy) NSString *activeAccount;
@property(nonatomic,copy) NSString *dictationText;
@property NSUInteger generation, playGeneration, audioGeneration;
@property AudioDeviceID inputDevice,outputDevice;
@property BOOL routeRefreshQueued,userSpeaking,awaitingReply,calibrating,keepTrainedAEC;
@property BOOL offerQuestion,offerSent,offerInterrupted,offerRendered;
@property NSUInteger offerPending;
@property(nonatomic,copy) NSString *closeCause;
@property FocusAEC *trainedAEC;
@property AudioDeviceID trainedInputDevice,trainedOutputDevice;
@property(nonatomic,strong) NSTimer *idleListenTimer;
@property NSTimeInterval lastLocalVoiceAt,lastCaptureAt,zeroCaptureSince;
@property NSTimeInterval lastResidualEchoAt,lastIndependentAt;
@property BOOL interactiveCaptureGuard,wakeTriggered,captureHasNonzero,readyCaptureNonzero,zeroRecoveryAttempted,zeroRecoveryRequested;
@property unsigned localVoiceRun,rawVoiceRun;
@property double rawVoiceFloor;
@property(nonatomic,strong) NSMapTable<AVAudioPCMBuffer*,NSNumber*> *pendingStarts;
@property(nonatomic,copy) AudioObjectPropertyListenerBlock routeListener;
@property(nonatomic,strong) AVAudioEngine *playbackEngine;
@property(nonatomic,strong) NSMutableArray<AVAudioPCMBuffer*> *pendingBuffers;
@property NSInteger pendingFrames, reserved, usedBefore, limitSeconds;
@property NSTimeInterval playbackDeadline, audibleDeadline, lastAudioChunkAt;
@property NSTimeInterval billingOpened,billingSilenceSince;
@property NSTimeInterval meterTick;
@property(nonatomic,strong) NSDate *meterWall;
@property double billingDiscount;
@property(nonatomic,strong) NSTimer *playbackWatchdog;
@property(nonatomic,strong) NSString *budgetKey;
@property(nonatomic,strong) NSDate *started;
@property(nonatomic,strong) AVAudioEngine *engine;
@property(nonatomic,strong) AVAudioInputNode *captureTapNode,*voiceProcessingNode;
@property(nonatomic,strong) AVAudioMixerNode *mixerTapNode;
@property(nonatomic,strong) FocusWakeCapture *wakeCapture;
@property NSUInteger wakeHardwareWork;
@property BOOL wakeDeferred;
@property(nonatomic,strong) AVAudioPlayerNode *player;
@property(nonatomic,strong) SFSpeechRecognizer *recognizer;
@property(nonatomic,strong) SFSpeechAudioBufferRecognitionRequest *recognitionRequest;
@property(nonatomic,strong) SFSpeechRecognitionTask *recognitionTask;
@property(nonatomic,strong) NSURLSession *session;
@property(nonatomic,strong) NSURLSessionWebSocketTask *socket;
@property(nonatomic,strong) NSTimer *timer, *wakeTimer;
@property(nonatomic,strong) NSMutableSet<NSString*> *pendingTools;
@property(nonatomic,copy) NSString *screenOpeningTool;
@property(nonatomic,strong) NSDictionary *screenHandoff;
- (void)beginToolWait:(NSString *)tid kind:(NSString *)kind timeout:(double)timeout;
@property(nonatomic,strong) FocusPhonicSender *sender;
@property(nonatomic,strong) NSMutableData *micFrames;
@property BOOL echoEnabled;
@property FocusAEC *softwareAEC;
@property FocusNoiseGate captureGate;
@property void *captureNoiseProcessor;
@property void *outputNoiseProcessor;
@property(nonatomic,strong) AVAudioPCMBuffer *idlePrefix;
@property NSTimeInterval idlePrefixTime;
@property double micFrameTime;
@property BOOL sayWelcomePending,sayWelcomeAwaiting,callbackCall,callbackResumed;
@property NSInteger toolCount,totalToolCount,wakeFailures;
@property NSMutableSet<NSString*> *assignmentToolKeys;
@property NSString *assignmentPromptID;
@property BOOL assignmentPromptRendered;
@property(nonatomic,copy) NSString *state;
- (void)arm:(BOOL)enabled;
- (void)start:(NSString *)key config:(NSDictionary *)config account:(NSString *)account limit:(NSInteger)limit resetDay:(NSInteger)resetDay remote:(BOOL)remote offer:(BOOL)offer wakeWanted:(BOOL)wakeWanted sayWelcome:(BOOL)sayWelcome;
- (void)stop:(BOOL)rearm reason:(NSString *)reason;
- (void)toolOutput:(NSDictionary *)output;
- (void)dictate:(BOOL)start;
- (void)beginWake;
- (void)scheduleWakeRetry:(NSString *)message;
- (void)cancelWakeCapture;
- (void)wakeHardwareFinished;
- (void)waitForWakeRelease:(NSUInteger)generation until:(NSTimeInterval)deadline completion:(void(^)(BOOL))completion;
- (void)watchAudioRoute;
- (void)refreshAudioRoute;
- (BOOL)startAudio;
- (void)schedulePCM:(AVAudioPCMBuffer*)buffer audible:(BOOL)audible;
- (void)checkPlaybackDrain;
- (void)confirmOfferPlayback;
- (void)confirmAssignmentPromptPlayback;
- (void)finishOutputNoise;
- (void)calibrate;
- (void)waitForCalibrationCapture:(NSUInteger)generation until:(NSTimeInterval)deadline;
- (void)finishCalibration:(NSString*)error;
- (void)waitForCapture:(NSUInteger)generation until:(NSTimeInterval)deadline then:(void(^)(void))open;
- (void)checkExactZeroCapture;
- (void)updateIdleListenTimer;
- (void)armIdleListenTimer:(NSTimeInterval)delay;
- (BOOL)localSpeechRecently;
- (void)billingSync;
@end

@implementation GskinPhonic
static const NSTimeInterval idleListenSeconds=8.0;
// Only interactive local and authenticated work-live calls receive the
// genuine input speech veto; remote one-shot announcements still end normally.
static BOOL keepCallForSpeech(BOOL remote,BOOL workLive,BOOL userSpeaking,BOOL recentVoice){return (!remote||workLive)&&(userSpeaking||recentVoice);}
static BOOL canIdleListen(BOOL live,BOOL ready,BOOL remote,BOOL ending,BOOL userSpeaking,NSString *phase){
    return live&&ready&&!remote&&!ending&&!userSpeaking&&[phase isEqualToString:@"listening"];
}
// Local speech activity is a safety veto, not a second turn detector. It
// neither changes the audio sent to Phonic nor interrupts its response.
static BOOL localSpeechEvidence(const int16_t *samples,double noiseFloor,unsigned *run){
    double sum=0,peak=0;for(int i=0;i<320;i++){double v=fabs((double)samples[i]/32768.);sum+=v*v;peak=fmax(peak,v);}
    double rms=sqrt(sum/320.);
    double threshold=fmax(.0018,fmin(.005,2.0*noiseFloor));
    BOOL voice=rms>=threshold||(peak>=.012&&rms>=.0009);
    *run=voice?MIN(*run+1,8):0;
    return (voice&&*run>=2)||(peak>=.018&&rms>=.0012);
}
// Raw capture is only a local idle-safety fallback outside playback, never
// a provider VAD or interrupt signal. Adapt to stable room noise and require
// sustained energy above its floor to avoid keeping silence open.
static BOOL localRawVoice(const int16_t *samples,double *floor,unsigned *run){
    double sum=0;for(int i=0;i<320;i++){double v=(double)samples[i]/32768.;sum+=v*v;}
    double rms=sqrt(sum/320.),baseline=fmax(.0007,*floor);
    BOOL voice=rms>fmax(.0028,baseline*3.0);
    *run=voice?MIN(*run+1,8):0;
    // Slowly converge even on persistent energy (e.g. fan or stationary
    // music), so the raw fallback cannot hold a silent room indefinitely.
    *floor=voice?baseline*.995+rms*.005:baseline*.965+rms*.035;
    return voice&&*run>=3;
}
// Exact zeros can be a quiet input or a stalled path. Try one local rebuild
// first. A manually requested call can then use a flowing stream of silence.
static BOOL captureReadyForCall(BOOL guarded,uint64_t frames,BOOL nonzero){return frames>0&&(!guarded||nonzero);}
static BOOL captureReadyAfterRetry(BOOL automatic,BOOL attempted,uint64_t frames){return !automatic&&attempted&&frames>0;}
static BOOL zeroRecoveryAllowed(BOOL guarded,BOOL attempted,uint64_t frames,BOOL nonzero){return guarded&&!attempted&&frames>0&&!nonzero;}
static BOOL zeroRecoveryCurrent(NSUInteger generation,NSUInteger current,NSUInteger graph,NSUInteger currentGraph,BOOL live,BOOL ready,BOOL socket){return generation==current&&graph==currentGraph&&live&&!ready&&!socket;}
static NSTimeInterval localIdleRemaining(NSTimeInterval now,NSTimeInterval voiceAt){
    return voiceAt>0?fmax(0,idleListenSeconds-(now-voiceAt)):0;
}
- (BOOL)localSpeechRecently {
    return self.lastLocalVoiceAt>0&&NSProcessInfo.processInfo.systemUptime-self.lastLocalVoiceAt<.45;
}
- (void)armIdleListenTimer:(NSTimeInterval)delay {
    NSUInteger g=self.generation;__weak GskinPhonic* weak=self;
    self.idleListenTimer=[NSTimer scheduledTimerWithTimeInterval:fmax(.05,delay) repeats:NO block:^(NSTimer*t){
        GskinPhonic*p=weak;if(!p||p.generation!=g||p.idleListenTimer!=t)return;p.idleListenTimer=nil;
        if(!canIdleListen(p.live,p.ready,p.remote&&!p.workLive,p.ending,p.userSpeaking,p.state)||focus_screen_active()||p.screenHandoff)return;
        NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
        // Missing capture is not silence. Give the existing route recovery a
        // bounded chance; report an audio error rather than a false idle close.
        if(!p.remote&&(!p.lastCaptureAt||now-p.lastCaptureAt>.45)){
            if(p.lastCaptureAt&&now-p.lastCaptureAt>2.0){[p stop:YES reason:@"De standaardmicrofoon levert geen audio meer. Controleer het audiopad."];return;}
            [p armIdleListenTimer:.25];return;
        }
        NSTimeInterval remaining=localIdleRemaining(now,p.lastLocalVoiceAt);
        if(remaining>0){[p armIdleListenTimer:remaining];return;}
        p.closeCause=@"idle_timeout";[p stop:YES reason:nil];
    }];
}
- (void)updateIdleListenTimer {
    BOOL waiting=canIdleListen(self.live,self.ready,self.remote&&!self.workLive,self.ending,self.userSpeaking,self.state)&&!focus_screen_active()&&!self.screenHandoff;
    if(!waiting){[self.idleListenTimer invalidate];self.idleListenTimer=nil;return;}
    if(!self.idleListenTimer)[self armIdleListenTimer:idleListenSeconds];
}
- (void)syncDailyUsage:(BOOL)force {
    if(self.fish)return;
    if(!self.live||!self.billingOpened||!self.meterWall||!self.activeAccount.length)return;
    double now=NSProcessInfo.processInfo.systemUptime,elapsed=now-self.meterTick;
    if(elapsed<=0||(!force&&elapsed<1.0))return;
    // Flush once per second or at real speech/terminal transitions, not every PCM packet.
    double discountFrom=self.billingSilenceSince?fmax(0,self.billingSilenceSince+10-self.meterTick):elapsed;
    meterRecord(self.activeAccount,self.meterWall,elapsed,discountFrom,NO);
    self.meterWall=[self.meterWall dateByAddingTimeInterval:elapsed];self.meterTick=now;
}
- (void)billingSync {
    if(self.fish)return;
    BOOL silent=self.ready&&!self.userSpeaking&&![self.state isEqual:@"speaking"];
    [self syncDailyUsage:(silent!=(self.billingSilenceSince>0))];
    if(!self.live||!self.ready||!self.billingOpened)return;
    double now=NSProcessInfo.processInfo.systemUptime;
    if(silent){if(!self.billingSilenceSince)self.billingSilenceSince=now;}
    else if(self.billingSilenceSince){self.billingDiscount+=silenceDiscount(now-self.billingSilenceSince);self.billingSilenceSince=0;}
}
- (void)emitWorkEvent:(NSDictionary*)event {
    if(self.workLive&&self.workLiveId){NSMutableDictionary *tagged=[event mutableCopy];tagged[@"remote_id"]=@(self.workLiveId);emit(tagged);}
    else emit(event);
}
- (void)workStage:(NSString*)stage {if(self.workLive)[self emitWorkEvent:@{@"type":@"work_live_stage",@"stage":stage}];}
- (void)startWorkSay:(NSString*)text {
    if(!self.live||!self.workLive||!text.length||text.length>1000)return;
    self.workSayInFlight=YES;self.workAudioSeen=NO;self.workAnswerAllowed=YES;self.awaitingReply=YES;
    [self send:@{@"type":@"say",@"text":text,@"interruptible":@YES}];[self workStage:@"say_queued"];
    NSUInteger g=self.generation,serial=++self.workSaySerial;__weak GskinPhonic*weak=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;
        if(p&&p.live&&p.workLive&&p.generation==g&&p.workSaySerial==serial&&p.workSayInFlight&&!p.workAudioSeen){[p workStage:@"say_timeout"];p.closeCause=@"provider_timeout";[p stop:YES reason:@"Phonic leverde geen spraak op tijd."];}
    });
}
- (void)setPhase:(NSString*)phase message:(NSString*)message {
    BOOL same=[self.state isEqualToString:phase];self.state=phase;
    [self billingSync];[self updateIdleListenTimer];
    if(self.fish){focus_fish_event(phase.UTF8String,0);return;}
    if(same&&!message.length)return;
    NSMutableDictionary *event=[@{@"type":@"state",@"state":phase,@"message":message?:@"",@"active":@(self.live),@"armed":@(self.armed),@"remote":@(self.remote)} mutableCopy];
    if(!self.remote)event[@"callback"]=@(self.callbackCall&&self.live);
    if(self.workLive&&!self.live&&[phase isEqual:@"error"])event[@"cause"]=[message isEqual:@"Lokale Phonic-maandlimiet bereikt."]?@"budget_limit":safeCloseCause(message,nil);
    [self emitWorkEvent:event];
}
- (void)stopAudio {
    [self cancelWakeCapture];
    self.audioGeneration++; self.playGeneration++; self.routeRefreshQueued=NO;self.idlePrefix=nil;self.idlePrefixTime=0;
    if(self.captureNoiseProcessor){focus_webrtc_free(self.captureNoiseProcessor);self.captureNoiseProcessor=NULL;}
    if(self.outputNoiseProcessor){focus_webrtc_output_free(self.outputNoiseProcessor);self.outputNoiseProcessor=NULL;}
    if(self.routeListener){
        AudioObjectPropertyAddress input=inputDefaultProperty(),output=outputDefaultProperty();
        AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject,&input,dispatch_get_main_queue(),self.routeListener);
        AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject,&output,dispatch_get_main_queue(),self.routeListener);
        self.routeListener=nil;
    }
    [self.wakeTimer invalidate]; self.wakeTimer=nil;
    @autoreleasepool {
        // Stop both unique graphs before releasing the recognition request;
        // invalidate stale callbacks above, remove only truly installed taps,
        // detach/reset the player and release process-local CoreAudio objects.
        if(self.playbackEngine==self.engine){
            releaseAudioGraph(self.engine,self.captureTapNode,self.mixerTapNode,self.player,self.voiceProcessingNode);
        }else{
            releaseAudioGraph(self.engine,self.captureTapNode,nil,nil,self.voiceProcessingNode);
            releaseAudioGraph(self.playbackEngine,nil,self.mixerTapNode,self.player,nil);
        }
        self.captureTapNode=nil;self.mixerTapNode=nil;self.voiceProcessingNode=nil;self.engine=nil;self.playbackEngine=nil;self.player=nil;self.echoEnabled=NO;
        [self.recognitionRequest endAudio];[self.recognitionTask cancel];
        self.recognitionRequest=nil;self.recognitionTask=nil;self.recognizer=nil;
    }
    self.micFrames=nil;self.pendingBuffers=nil;self.pendingStarts=nil;self.pendingFrames=0;
    [self.playbackWatchdog invalidate];self.playbackWatchdog=nil;self.playbackDeadline=0;self.audibleDeadline=0;self.lastAudioChunkAt=0;
    if(self.softwareAEC&&self.keepTrainedAEC){
        focus_aec_free(self.trainedAEC);self.trainedAEC=self.softwareAEC;self.trainedInputDevice=self.inputDevice;self.trainedOutputDevice=self.outputDevice;focus_aec_clear_reference(self.trainedAEC);
    }else focus_aec_free(self.softwareAEC);
    self.softwareAEC=NULL;self.keepTrainedAEC=NO;self.micFrameTime=0;
    self.inputDevice=kAudioObjectUnknown;self.outputDevice=kAudioObjectUnknown;
    atomic_store(&meterRMS,-160);atomic_store(&meterPeak,-160);
}
- (void)watchAudioRoute {
    if(self.routeListener)return;
    __weak GskinPhonic *weak=self;NSUInteger audioGeneration=self.audioGeneration;
    self.routeListener=^(UInt32 count,const AudioObjectPropertyAddress *addresses){
        GskinPhonic *p=weak;if(!p||p.audioGeneration!=audioGeneration||p.routeRefreshQueued)return;
        p.routeRefreshQueued=YES;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,250*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
            GskinPhonic *q=weak;if(!q||q.audioGeneration!=audioGeneration)return;
            q.routeRefreshQueued=NO;[q refreshAudioRoute];
        });
    };
    AudioObjectPropertyAddress input=inputDefaultProperty(),output=outputDefaultProperty();
    AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject,&input,dispatch_get_main_queue(),self.routeListener);
    AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject,&output,dispatch_get_main_queue(),self.routeListener);
}
// Rendered time, not the pending completion callback, determines the
// consumed prefix on a route restart. Never requeue already rendered samples.
static AVAudioFrameCount playedPrefix(double now,double start,AVAudioFrameCount count){
    if(!isfinite(now)||!isfinite(start)||start<=0||now<=start)return 0;
    return (AVAudioFrameCount)fmin((double)count,floor((now-start)*24000.));
}
static AVAudioPCMBuffer *unplayedSuffix(AVAudioPCMBuffer *b,AVAudioFrameCount consumed){
    if(!b||consumed>=b.frameLength)return nil;
    if(!consumed)return b;
    AVAudioFrameCount n=b.frameLength-consumed;
    AVAudioPCMBuffer *suffix=[[AVAudioPCMBuffer alloc]initWithPCMFormat:b.format frameCapacity:n];
    if(!suffix||!suffix.floatChannelData||!b.floatChannelData)return nil;
    suffix.frameLength=n;memcpy(suffix.floatChannelData[0],b.floatChannelData[0]+consumed,n*sizeof(float));return suffix;
}
- (void)refreshAudioRoute {
    if(self.remote)return;
    AudioDeviceID currentInput=defaultAudioDevice(kAudioHardwarePropertyDefaultInputDevice),currentOutput=defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice);
    BOOL inputChanged=currentInput!=self.inputDevice;BOOL forcedZero=self.zeroRecoveryRequested;self.zeroRecoveryRequested=NO;
    if(self.calibrating){if(inputChanged||currentOutput!=self.outputDevice||!self.engine.isRunning||!self.playbackEngine.isRunning)[self finishCalibration:@"Audioapparaat tijdens kalibratie gewijzigd. Probeer opnieuw."];return;}
    if(self.live){
        if(!forcedZero&&!inputChanged&&currentOutput==self.outputDevice&&self.engine.isRunning&&self.playbackEngine.isRunning)return;
        // Never repeat a partly played automatic question after a route
        // rebuild: the old buffer may have already played several samples.
        // Leave the notification pending and let the existing bounded offer
        // retry mechanism decide whether to try again, after complete close.
        if(self.offerQuestion&&!self.offerSent){[self stop:YES reason:@"Audioapparaat tijdens toestemmingsvraag gewijzigd."];return;}
        // Keep only bounded, unplayed audio buffers. Old playback callbacks
        // are invalidated; the conversation socket and budget stay intact.
        atomic_fetch_add(&callRouteRestarts,1);
        NSMutableArray<AVAudioPCMBuffer*> *remaining=[NSMutableArray new];BOOL ended=self.speechEnded;
        double now=NSProcessInfo.processInfo.systemUptime;
        for(AVAudioPCMBuffer *b in self.pendingBuffers){NSNumber *start=[self.pendingStarts objectForKey:b];
            // Every scheduled PCM has a start; if unexpectedly absent, do not
            // replay a potentially already rendered buffer from scratch.
            if(!start)continue;
            AVAudioPCMBuffer *suffix=unplayedSuffix(b,playedPrefix(now,start.doubleValue,b.frameLength));if(suffix)[remaining addObject:suffix];
        }
        [self stopAudio];
        if(![self startAudio]){[self stop:YES reason:@"De nieuwe standaardmicrofoon of luidspreker kon niet starten."];return;}
        self.speechEnded=ended;
        for(AVAudioPCMBuffer *b in remaining){double peak=0;for(AVAudioFrameCount i=0;i<b.frameLength;i++)peak=fmax(peak,fabs(b.floatChannelData[0][i]));[self schedulePCM:b audible:audiblePCM(peak)];}
        if(!remaining.count&&!self.ending&&(ended||[self.state isEqual:@"speaking"]))[self setPhase:self.awaitingReply?@"thinking":@"listening" message:nil];
        if(!remaining.count&&self.ending)[self stop:YES reason:nil];
    }else if(self.dictating&&inputChanged){[self finishDictation:@"Je standaardmicrofoon is gewijzigd. Spreek verder wanneer je opnieuw begint."];}
    else if(self.armed&&!self.connecting&&inputChanged){[self beginWake];}
}
- (void)micPermission:(void(^)(BOOL))completion {
    AVAuthorizationStatus s=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if(s==AVAuthorizationStatusAuthorized) completion(YES);
    else if(s==AVAuthorizationStatusNotDetermined)
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted){onMain(^{completion(granted);});}];
    else completion(NO);
}
- (void)wakeHardwareFinished {
    if(self.wakeHardwareWork)self.wakeHardwareWork--;
    if(!self.wakeHardwareWork&&self.wakeDeferred){self.wakeDeferred=NO;if(self.armed&&!self.live&&!self.connecting)[self beginWake];}
}
- (void)cancelWakeCapture {
    self.wakeDeferred=NO;
    FocusWakeCapture *capture=self.wakeCapture;if(!capture)return;
    self.wakeCapture=nil;[capture cancel];self.wakeHardwareWork++;
    __weak GskinPhonic *weak=self;
    dispatch_async(wakeHardwareQueue(), ^{
        @autoreleasepool {releaseWakeGraph(capture);}
        dispatch_async(dispatch_get_main_queue(),^{[weak wakeHardwareFinished];});
    });
}
- (void)waitForWakeRelease:(NSUInteger)generation until:(NSTimeInterval)deadline completion:(void(^)(BOOL))completion {
    if(generation!=self.generation)return;
    if(!self.wakeHardwareWork){completion(YES);return;}
    if(NSProcessInfo.processInfo.systemUptime>=deadline){completion(NO);return;}
    __weak GskinPhonic *weak=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,25*NSEC_PER_MSEC),dispatch_get_main_queue(),^{[weak waitForWakeRelease:generation until:deadline completion:completion];});
}
- (void)scheduleWakeRetry:(NSString *)message {
    ++self.generation;[self stopAudio];self.wakeFailures=MIN(4,self.wakeFailures+1);
    NSTimeInterval delay=wakeRetryDelay(self.wakeFailures);
    if(message.length||self.wakeFailures>=4)[self setPhase:@"error" message:message.length?message:@"Lokale wake-wordherkenning tijdelijk niet beschikbaar. Focus probeert het over 30 seconden opnieuw."];
    NSUInteger g=self.generation;__weak GskinPhonic *weak=self;
    self.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:delay repeats:NO block:^(NSTimer*t){
        GskinPhonic*p=weak;if(p&&wakeRetryCurrent(g,p.generation,p.armed,p.live,p.connecting))[p beginWake];
    }];
}
- (void)beginWake {
    if(!self.armed||self.live||self.connecting||self.dictating||self.calibrating||localVoiceTest) return;
    // A revoked permission is permanent until the owner explicitly restores
    // it. Never request it again in the background or use cloud recognition.
    if([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]!=AVAuthorizationStatusAuthorized||
        SFSpeechRecognizer.authorizationStatus!=SFSpeechRecognizerAuthorizationStatusAuthorized){
        [self stopAudio];self.armed=NO;[self setPhase:@"error" message:@"Geef Focus microfoon- en lokale spraakherkenningstoegang in macOS."];return;
    }
    [self stopAudio];
    NSUInteger g=++self.generation;
    if(self.wakeHardwareWork){
        // No queued new setup while the previous HAL call or teardown is
        // outstanding; completing that one worker operation resumes wake.
        self.wakeDeferred=YES;__weak GskinPhonic *weak=self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.generation==g&&p.wakeDeferred&&p.wakeHardwareWork)[p setPhase:@"error" message:@"De lokale microfoon wacht op CoreAudio. Focus blijft beschikbaar."];});
        return;
    }
    // Wake-word only: use a local Dutch model if installed, otherwise the
    // local English model for the two-word phrase "Hey Sam". This does not
    // alter Dutch Phonic conversations or local Dutch dictation.
    self.recognizer=nil;BOOL localModel=NO;
    for(NSString *locale in @[@"nl-NL",@"nl-BE",@"en-US"]){
        SFSpeechRecognizer *candidate=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:locale]];
        if(candidate.supportsOnDeviceRecognition){localModel=YES;if(candidate.isAvailable){self.recognizer=candidate;break;}}
    }
    if(!self.recognizer) {
        if(localModel){[self scheduleWakeRetry:@"Het lokale wake-model is tijdelijk niet beschikbaar. Focus probeert het opnieuw."];return;}
        self.armed=NO;[self setPhase:@"error" message:@"Geen lokale herkenner voor Hey Sam beschikbaar. Gebruik de gespreksknop."];return;
    }
    SFSpeechAudioBufferRecognitionRequest *req=[SFSpeechAudioBufferRecognitionRequest new];
    req.requiresOnDeviceRecognition=YES;req.shouldReportPartialResults=YES;
    req.contextualStrings=@[@"Hey Sam",@"Hé Sam"];
    FocusWakeCapture *capture=[FocusWakeCapture new];self.wakeCapture=capture;self.wakeHardwareWork++;
    __weak GskinPhonic *weak=self;
    // The watchdog reports a hung driver without retrying it or blocking UI.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.generation==g&&p.wakeCapture==capture&&p.wakeHardwareWork)[p setPhase:@"error" message:@"De lokale microfoon wacht op CoreAudio. Focus blijft beschikbaar."];});
    dispatch_async(wakeHardwareQueue(), ^{
        @autoreleasepool {
            NSString *failure=nil;
            @try{
                if(!capture.cancelled){
                    capture.engine=[AVAudioEngine new];capture.input=capture.engine.inputNode;
                    capture.device=defaultAudioDevice(kAudioHardwarePropertyDefaultInputDevice);
                    if(!bindDevice(capture.input,capture.device))failure=@"De standaardmicrofoon kon niet worden gekoppeld. Focus probeert het opnieuw.";
                    AVAudioFormat *format=failure?nil:captureHardwareFormat(capture.input);
                    if(!failure&&(format.sampleRate<8000||format.channelCount==0))failure=@"Geen microfoon beschikbaar. Focus probeert het opnieuw.";
                    if(!failure&&!capture.cancelled){
                        __weak FocusWakeCapture *weakCapture=capture;
                        [capture.input installTapOnBus:0 bufferSize:2048 format:format block:^(AVAudioPCMBuffer*b,AVAudioTime*t){if(weakCapture.accepting)[req appendAudioPCMBuffer:b];}];
                        capture.tapInstalled=YES;
                        [capture.engine prepare];NSError *err=nil;
                        if(!capture.cancelled&&![capture.engine startAndReturnError:&err])failure=@"Microfoon kon niet starten. Focus probeert het opnieuw.";
                        if(!failure&&!capture.cancelled){
                            // Only input-default changes affect this wake graph.
                            capture.inputListener=^(UInt32 count,const AudioObjectPropertyAddress*addresses){
                                GskinPhonic*p=weak;if(p&&p.generation==g&&p.wakeCapture==weakCapture&&wakeRetryCurrent(g,p.generation,p.armed,p.live,p.connecting))[p beginWake];
                            };
                            AudioObjectPropertyAddress addr=inputDefaultProperty();
                            AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject,&addr,dispatch_get_main_queue(),capture.inputListener);
                        }
                    }
                }
            }@catch(NSException*e){failure=@"Microfoon is bezet. Focus probeert het opnieuw.";}
            dispatch_async(dispatch_get_main_queue(), ^{
                GskinPhonic*p=weak;if(!p)return;
                [p wakeHardwareFinished];
                if(p.wakeCapture!=capture||capture.cancelled||!wakeRetryCurrent(g,p.generation,p.armed,p.live,p.connecting))return;
                if(failure){[p scheduleWakeRetry:failure];return;}
                if([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]!=AVAuthorizationStatusAuthorized||SFSpeechRecognizer.authorizationStatus!=SFSpeechRecognizerAuthorizationStatusAuthorized){p.armed=NO;[p stopAudio];[p setPhase:@"error" message:@"Geef Focus microfoon- en lokale spraakherkenningstoegang in macOS."];return;}
                p.inputDevice=capture.device;p.recognitionRequest=req;
                p.recognitionTask=[p.recognizer recognitionTaskWithRequest:req resultHandler:^(SFSpeechRecognitionResult *r,NSError *error) {
                    NSString *s=r.bestTranscription.formattedString;BOOL hit=s.length&&wakePhrase(s);
                    onMain(^{
                        GskinPhonic*q=weak;
                        if(!q||g!=q.generation||!q.armed||q.live||capture.cancelled)return;
                        if(hit){
                            NSUInteger wakeGeneration=++q.generation;[q stopAudio];q.wakeFailures=0;q.connecting=YES;
                            [q setPhase:@"wake" message:nil];emit(@{@"type":@"wake"});
                            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,8*NSEC_PER_SEC),dispatch_get_main_queue(),^{if(q.generation==wakeGeneration&&q.armed&&q.connecting&&!q.live){q.connecting=NO;[q beginWake];}});
                        }else if(error||r.isFinal){
                            if(r&&!error)q.wakeFailures=0;[q scheduleWakeRetry:nil];
                        }
                    });
                }];
                if(capture.cancelled||p.wakeCapture!=capture||p.generation!=g)return;
                [capture accept];
                NSString*wakeModel=[p.recognizer.locale.localeIdentifier hasPrefix:@"en"]?@"Hey Sam gebruikt het lokale Engelse wake-model; het gesprek blijft Nederlands.":nil;
                [p setPhase:@"armed" message:wakeModel];
                p.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:50 repeats:NO block:^(NSTimer*t){GskinPhonic*q=weak;if(q&&wakeRetryCurrent(g,q.generation,q.armed,q.live,q.connecting))[q beginWake];}];
            });
        }
    });
}
- (void)arm:(BOOL)enabled {
    if(self.calibrating){self.armed=enabled;return;}
    if(!enabled){self.armed=NO; [self stop:NO reason:nil];return;}
    if(self.dictating){self.armed=enabled;return;}
    if(self.live||self.connecting){self.armed=YES;return;}
    if(self.armed&&(self.recognitionTask||self.wakeTimer.isValid||self.wakeCapture||self.wakeDeferred))return;
    self.armed=YES; self.wakeFailures=0; NSUInteger g=++self.generation;
    [self micPermission:^(BOOL ok){
        if(!self.armed||g!=self.generation)return;
        if(!ok){self.armed=NO;[self setPhase:@"error" message:@"Geef Focus microfoontoegang in macOS."];return;}
        void (^speech)(SFSpeechRecognizerAuthorizationStatus)=^(SFSpeechRecognizerAuthorizationStatus s){
            onMain(^{if(!self.armed||g!=self.generation)return;
                if(s!=SFSpeechRecognizerAuthorizationStatusAuthorized){self.armed=NO;[self setPhase:@"error" message:@"Geef Focus toestemming voor lokale spraakherkenning."];return;}
                [self beginWake];
            });
        };
        SFSpeechRecognizerAuthorizationStatus s=SFSpeechRecognizer.authorizationStatus;
        if(s==SFSpeechRecognizerAuthorizationStatusNotDetermined)[SFSpeechRecognizer requestAuthorization:speech]; else speech(s);
    }];
}
- (void)finishDictation:(NSString *)message {
    if(!self.dictating)return;
    self.dictating=NO; ++self.generation;
    NSString *text=self.dictationText?:@"";self.dictationText=nil;
    [self stopAudio];
    emit(@{@"type":@"dictation",@"active":@NO,@"text":text,@"message":message?:@""});
    if(self.armed)[self beginWake];else [self setPhase:@"idle" message:nil];
}
- (void)dictate:(BOOL)start {
    if(!start){
        if(!self.dictating)return;
        if(!self.recognitionRequest){[self finishDictation:nil];return;}
        [self.engine stop];if(self.captureTapNode){@try{[self.captureTapNode removeTapOnBus:0];}@catch(NSException *e){}self.captureTapNode=nil;}
        [self.recognitionRequest endAudio];
        NSUInteger g=self.generation;__weak GskinPhonic* weak=self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,1200*NSEC_PER_MSEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.dictating&&p.generation==g)[p finishDictation:nil];});
        return;
    }
    if(self.live||self.connecting||self.dictating||self.calibrating){
        emit(@{@"type":@"dictation",@"active":@NO,@"message":@"De microfoon wordt al gebruikt."});return;
    }
    ++self.generation;[self stopAudio];self.dictating=YES;self.dictationText=@"";
    NSUInteger g=self.generation;
    emit(@{@"type":@"dictation",@"active":@YES,@"text":@""});
    [self micPermission:^(BOOL ok){
        if(!self.dictating||g!=self.generation)return;
        if(!ok){[self finishDictation:@"Microfoontoegang ontbreekt."];return;}
        void (^speech)(SFSpeechRecognizerAuthorizationStatus)=^(SFSpeechRecognizerAuthorizationStatus auth){
            onMain(^{
                if(!self.dictating||g!=self.generation)return;
                if(auth!=SFSpeechRecognizerAuthorizationStatusAuthorized){[self finishDictation:@"Geef toestemming voor lokale spraakherkenning."];return;}
                [self waitForWakeRelease:g until:NSProcessInfo.processInfo.systemUptime+3 completion:^(BOOL released){
                if(!released){[self finishDictation:@"De lokale wake-microfoon reageert niet. Probeer opnieuw."];return;}
                self.recognizer=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"nl-NL"]];
                if(!self.recognizer.supportsOnDeviceRecognition){[self finishDictation:@"Lokale Nederlandse spraakherkenning is niet beschikbaar. Typ het feit handmatig."];return;}
                self.engine=[AVAudioEngine new];AVAudioInputNode* node=self.engine.inputNode;self.inputDevice=defaultAudioDevice(kAudioHardwarePropertyDefaultInputDevice);
                if(!bindDevice(node,self.inputDevice)){[self finishDictation:@"De standaardmicrofoon kon niet worden gekoppeld."];return;}
                AVAudioFormat* fmt=captureHardwareFormat(node);
                if(fmt.sampleRate<8000||fmt.channelCount==0){[self finishDictation:@"Geen microfoon beschikbaar."];return;}
                SFSpeechAudioBufferRecognitionRequest *req=[SFSpeechAudioBufferRecognitionRequest new];
                req.requiresOnDeviceRecognition=YES;req.shouldReportPartialResults=YES;self.recognitionRequest=req;
                __weak GskinPhonic* weak=self;
                self.recognitionTask=[self.recognizer recognitionTaskWithRequest:req resultHandler:^(SFSpeechRecognitionResult *r,NSError *error){
                    NSString *text=r.bestTranscription.formattedString;
                    onMain(^{GskinPhonic *p=weak;if(!p||!p.dictating||p.generation!=g)return;
                        if(text.length){p.dictationText=[text substringToIndex:MIN(text.length,1600)];emit(@{@"type":@"dictation",@"active":@YES,@"text":p.dictationText});}
                        if(r.isFinal||error)[p finishDictation:p.dictationText.length?nil:@"Geen spraak herkend. Probeer opnieuw."];
                    });
                }];
                @try{[node installTapOnBus:0 bufferSize:2048 format:fmt block:^(AVAudioPCMBuffer *b,AVAudioTime*t){[req appendAudioPCMBuffer:b];}];self.captureTapNode=node;}
                @catch(NSException *e){[self finishDictation:@"Microfoon bezet."];return;}
                NSError *err=nil;[self.engine prepare];if(![self.engine startAndReturnError:&err]){[self finishDictation:@"Microfoon kon niet starten."];return;}
                [self watchAudioRoute];self.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:45 repeats:NO block:^(NSTimer*t){GskinPhonic *p=weak;if(p&&p.dictating&&p.generation==g)[p finishDictation:nil];}];
                }];
            });
        };
        SFSpeechRecognizerAuthorizationStatus status=SFSpeechRecognizer.authorizationStatus;
        if(status==SFSpeechRecognizerAuthorizationStatusNotDetermined)[SFSpeechRecognizer requestAuthorization:speech];else speech(status);
    }];
}
- (void)sendUnit:(id)unit {
    if(!self.sender||!self.socket)return;
    NSInteger result=[self.sender enqueue:unit];
    if(result<0){self.closeCause=@"send_queue_full";[self stop:YES reason:@"De spraakbuffer raakte vol. Probeer opnieuw."];}
}
- (void)send:(NSDictionary*)object {if(self.fish&&![object[@"type"] isEqual:@"session.update"])return;[self sendUnit:object];}
- (void)sendPCM:(NSData*)pcm {if(self.fish){if(!focus_fish_allowed()){[self stop:NO reason:nil];return;}NSDictionary*m=[self.fish audioAppend:pcm];if(m)[self sendUnit:m];return;}[self sendUnit:pcm];}
- (BOOL)startAudio {
    atomic_store(&lastReceivedPeak,0);atomic_store(&lastMixerPeak,0);atomic_store(&lastReceivedFrames,0);atomic_store(&lastMixerFrames,0);
    atomic_store(&lastMicFrames,0);atomic_store(&lastSentFrames,0);atomic_store(&lastMutedFrames,0);atomic_store(&lastMicPeak,0);atomic_store(&lastUserTurns,0);atomic_store(&lastAudibleFrames,0);atomic_store(&lastQuietFrames,0);atomic_store(&lastReferenceFrames,0);atomic_store(&lastAECFrames,0);atomic_store(&lastCleanPeak,0);atomic_store(&localCaptureFrames,0);atomic_store(&lastEchoDelayMs,0);atomic_store(&lastEchoOnlyFrames,0);atomic_store(&lastPlaybackGaps,0);atomic_store(&lastPlaybackGapMs,0);atomic_store(&lastNoiseGateFrames,0);atomic_store(&lastIdleOutputFrames,0);atomic_store(&lastNoiseGateGain,1);atomic_store(&lastNoiseFloorDb,-65);FocusNoiseGate gate;focus_noise_gate_reset(&gate);self.captureGate=gate;self.captureNoiseProcessor=self.calibrating?NULL:focus_webrtc_noise_new();atomic_store(&lastDenoiseActive,self.captureNoiseProcessor?1:0);self.outputNoiseProcessor=self.calibrating?NULL:focus_webrtc_output_new();atomic_store(&lastOutputDenoiseActive,self.outputNoiseProcessor?1:0);atomic_store(&lastOutputDenoiseFrames,0);atomic_store(&lastLiveGain,1);atomic_store(&lastMaxGain,1);atomic_store(&lastStreamLocked,0);atomic_store(&lastConfirmedInterrupts,0);atomic_store(&lastCancelledInputs,0);
    self.captureHasNonzero=NO;self.zeroCaptureSince=0;self.lastResidualEchoAt=0;self.lastIndependentAt=0;
    lastDefaultOutput=audioDeviceName(defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice));lastLocalOutput=nil;
    self.inputDevice=defaultAudioDevice(kAudioHardwarePropertyDefaultInputDevice);self.outputDevice=defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice);
    lastLocalInput=nil;
    self.engine=[AVAudioEngine new]; self.player=[AVAudioPlayerNode new];self.pendingBuffers=[NSMutableArray new];self.pendingStarts=[NSMapTable strongToStrongObjectsMapTable];
    AVAudioInputNode *input=self.engine.inputNode;
    // VPIO uses a coupled capture/playback unit. For independent USB, HDMI,
    // Bluetooth or AirPlay endpoints use separate HAL engines so the output
    // is never silently switched to the mic's device or Continuity mic.
    self.echoEnabled=NO;
    if(!self.calibrating&&compatibleDuplex(self.inputDevice,self.outputDevice)){
        NSError *voiceErr=nil;self.echoEnabled=[input setVoiceProcessingEnabled:YES error:&voiceErr];
        if(self.echoEnabled&&nodeDevice(input)==self.inputDevice&&nodeDevice(self.engine.outputNode)==self.outputDevice){self.playbackEngine=self.engine;self.voiceProcessingNode=input;}
        else{releaseAudioGraph(self.engine,nil,nil,nil,input);self.echoEnabled=NO;self.engine=[AVAudioEngine new];input=self.engine.inputNode;}
    }
    if(!self.playbackEngine){
        if(!bindDevice(input,self.inputDevice))return NO;
        self.playbackEngine=[AVAudioEngine new];
        if(!bindDevice(self.playbackEngine.outputNode,self.outputDevice))return NO;
    }
    self.micFrames=[NSMutableData new];self.micFrameTime=0;
    if(!self.echoEnabled){
        if(!self.calibrating&&self.trainedAEC&&self.trainedInputDevice==self.inputDevice&&self.trainedOutputDevice==self.outputDevice){self.softwareAEC=self.trainedAEC;self.trainedAEC=NULL;self.keepTrainedAEC=YES;focus_aec_clear_reference(self.softwareAEC);}
        else self.softwareAEC=focus_aec_new();
        if(!self.softwareAEC)return NO;
    }
    AVAudioFormat *hardware=captureHardwareFormat(input);
    AVAudioFormat *inputPCM=[[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16 sampleRate:16000 channels:1 interleaved:YES];
    AVAudioFormat *outputPCM=[[AVAudioFormat alloc] initStandardFormatWithSampleRate:24000 channels:1];
    if(hardware.sampleRate<8000||!hardware.channelCount)return NO;
    __block AVAudioConverter *converter=[[AVAudioConverter alloc]initFromFormat:hardware toFormat:inputPCM];
    const BOOL channelRecovery=self.interactiveCaptureGuard&&!self.ready&&!self.calibrating&&hardware.channelCount==2;
    __block BOOL convertedSignal=NO,channelTried=NO;__block unsigned channelMismatch=0;
    if(!converter)return NO;
    [self.playbackEngine attachNode:self.player];[self.playbackEngine connect:self.player to:self.playbackEngine.mainMixerNode format:outputPCM];
    NSUInteger gen=self.generation,ag=self.audioGeneration;__weak GskinPhonic *weak=self;
    // Capture the actual local mix (not network packets): it contains exactly
    // what passes through the selected speaker, including gaps and interruption.
    AVAudioFormat *mixFormat=[self.playbackEngine.mainMixerNode outputFormatForBus:0];
    __block AVAudioConverter *refConverter=self.softwareAEC?[[AVAudioConverter alloc]initFromFormat:mixFormat toFormat:inputPCM]:nil;
    if(self.softwareAEC&&!refConverter)return NO;
    atomic_store(&referenceShift,-.035);
    @try {
        [input installTapOnBus:0 bufferSize:1024 format:hardware block:^(AVAudioPCMBuffer *b,AVAudioTime *t){
            if(atomic_fetch_add(&bufferedInput,1)>=3){atomic_fetch_sub(&bufferedInput,1);atomic_fetch_add(&callCaptureBacklog,1);return;}
            AVAudioFrameCount cap=(AVAudioFrameCount)ceil(b.frameLength*16000.0/hardware.sampleRate)+32;
            AVAudioPCMBuffer *converted=[[AVAudioPCMBuffer alloc]initWithPCMFormat:inputPCM frameCapacity:cap];
            FocusInputPeak ch0=inputChannelPeak(b,0),ch1=inputChannelPeak(b,1);
            AVAudioConverterOutputStatus s=convertInput(converter,b,converted);
            BOOL usable=s!=AVAudioConverterOutputStatus_Error&&converted.frameLength&&converted.int16ChannelData;
            BOOL signal=usable&&pcmHasSignal(converted),fallback=NO;
            // Only recover a proven conversion mismatch before an intentional
            // local call opens any socket. Never substitute for physical silence.
            if(channelRecovery&&!convertedSignal&&!channelTried&&usable&&!signal&&fmax(ch0.peak,ch1.peak)>.001){
                if(++channelMismatch>=3){channelTried=YES;NSUInteger channel=ch1.peak>ch0.peak?1:0;
                    AVAudioConverter *mapped=[[AVAudioConverter alloc]initFromFormat:hardware toFormat:inputPCM];
                    if(mapped){mapped.downmix=NO;mapped.channelMap=@[@(channel)];AVAudioPCMBuffer *candidate=[[AVAudioPCMBuffer alloc]initWithPCMFormat:inputPCM frameCapacity:cap];
                        AVAudioConverterOutputStatus result=convertInput(mapped,b,candidate);
                        if(result!=AVAudioConverterOutputStatus_Error&&candidate.frameLength&&pcmHasSignal(candidate)){converter=mapped;converted=candidate;s=result;signal=YES;fallback=YES;}}
                }
            }else channelMismatch=0;
            convertedSignal|=signal;
            BOOL conversionError=s==AVAudioConverterOutputStatus_Error;uint64_t channels=b.format.channelCount,format=b.format.commonFormat;
            NSData *data=(s!=AVAudioConverterOutputStatus_Error && converted.frameLength && converted.int16ChannelData)?
                [NSData dataWithBytes:converted.int16ChannelData[0] length:converted.frameLength*2]:nil;
            double time=audioHostSeconds(t);
            onMain(^{atomic_fetch_sub(&bufferedInput,1);GskinPhonic *p=weak;
                if(p&&gen==p.generation&&ag==p.audioGeneration&&p.live&&!p.calibrating&&!p.ending&&!p.screenHandoff){
                    atomic_store(&callInputChannels,channels);atomic_store(&callInputFormat,format);atomic_fetch_add(&callInputCount0,ch0.count);atomic_fetch_add(&callInputCount1,ch1.count);peakMax(&callInputPeak0,ch0.peak);peakMax(&callInputPeak1,ch1.peak);if(conversionError)atomic_fetch_add(&callConvertErrors,1);if(fallback)atomic_fetch_add(&callChannelFallback,1);
                }
                if(data&&p&&gen==p.generation&&ag==p.audioGeneration&&(p.live||p.calibrating)&&!p.ending&&!p.screenHandoff) {
                    atomic_fetch_add(&localCaptureFrames,data.length/2);p.lastCaptureAt=NSProcessInfo.processInfo.systemUptime;
                    const int16_t *samples=data.bytes;double micPeak=0;
                    for(NSUInteger i=0;i<data.length/2;i++)micPeak=fmax(micPeak,fabs((double)samples[i])/32768.0);
                    if(!p.calibrating){
                        atomic_fetch_add(&callRawSamples,data.length/2);peakMax(&callRawPeak,micPeak);
                        if(micPeak>0){p.captureHasNonzero=YES;p.zeroCaptureSince=0;if(p.ready)p.readyCaptureNonzero=YES;}
                        else if(!p.zeroCaptureSince)p.zeroCaptureSince=p.lastCaptureAt;
                    }
                    if(!p.ready&&!p.calibrating)return;
                    // The official STS contract rejects >40ms frames. Send
                    // exactly 20ms (320 x Int16 samples) even if Core Audio's
                    // hardware callback has a different frame count.
                    [p checkPlaybackDrain];
                    atomic_fetch_add(&lastMicFrames,data.length/2);peakMax(&lastMicPeak,micPeak);
                    if(!p.micFrames.length)p.micFrameTime=time;
                    else if(fabs(time-(p.micFrameTime+(double)p.micFrames.length/32000.0))>.12){[p.micFrames setLength:0];p.micFrameTime=time;}
                    [p.micFrames appendData:data];
                    while(p.micFrames.length>=640 && (p.live||p.calibrating)){
                        NSData *frame=[p.micFrames subdataWithRange:NSMakeRange(0,640)];NSData *rawFrame=frame;
                        [p.micFrames replaceBytesInRange:NSMakeRange(0,640) withBytes:NULL length:0];
                        if(p.softwareAEC){int16_t cleaned[320];focus_aec_process(p.softwareAEC,frame.bytes,p.micFrameTime,cleaned);
                            if(!p.calibrating&&!p.remote&&p.audibleDeadline>0){
                                int residual=focus_aec_residual_echo(p.softwareAEC,frame.bytes,p.micFrameTime,cleaned);
                                double observed=NSProcessInfo.processInfo.systemUptime;
                                if(residual==1){atomic_fetch_add(&callResidualProjected,1);p.lastResidualEchoAt=observed;}
                                else if(residual==2){atomic_fetch_add(&callIndependentFrames,1);p.lastIndependentAt=observed;}
                            }
                            atomic_store(&lastEchoDelayMs,focus_aec_delay_ms(p.softwareAEC));atomic_store(&lastEchoOnlyFrames,focus_aec_echo_only_frames(p.softwareAEC));double gain=focus_aec_live_gain(p.softwareAEC);atomic_store(&lastLiveGain,gain);peakMax(&lastMaxGain,gain);atomic_store(&lastStreamLocked,focus_aec_stream_locked(p.softwareAEC));double pk=0;for(int i=0;i<320;i++)pk=fmax(pk,fabs((double)cleaned[i])/32768.0);peakMax(&lastCleanPeak,pk);atomic_fetch_add(&lastAECFrames,320);
                            // Process continuously, including the acoustic tail.
                            // The full-duplex mic is never held closed.
                            frame=[NSData dataWithBytes:cleaned length:sizeof cleaned];}
                        p.micFrameTime+=.02;
                        if(!p.calibrating){
                            int16_t gated[320];memcpy(gated,frame.bytes,sizeof gated);double cleanPeak=0;for(int i=0;i<320;i++)cleanPeak=fmax(cleanPeak,fabs((double)gated[i])/32768.);peakMax(&callCleanPeak,cleanPeak);
                            // The idle safety veto precedes denoise and the noise
                            // gate: they can erase low-volume real speech. Keep
                            // the duplex AEC and outgoing samples unchanged.
                            BOOL playing=[p.state isEqual:@"speaking"]||p.audibleDeadline>0;
                            if(!playing||p.userSpeaking){
                                unsigned run=p.localVoiceRun;BOOL cleanVoice=localSpeechEvidence(gated,p.captureGate.floor,&run);p.localVoiceRun=run;
                                BOOL rawVoice=NO;
                                if(!playing){unsigned rawRun=p.rawVoiceRun;double floor=p.rawVoiceFloor;rawVoice=localRawVoice(rawFrame.bytes,&floor,&rawRun);p.rawVoiceFloor=floor;p.rawVoiceRun=rawRun;}else p.rawVoiceRun=0;
                                if(cleanVoice)atomic_fetch_add(&callCleanVoiceFrames,1);if(rawVoice)atomic_fetch_add(&callRawVoiceFrames,1);
                                if(cleanVoice||rawVoice)p.lastLocalVoiceAt=NSProcessInfo.processInfo.systemUptime;
                            }else{p.localVoiceRun=0;p.rawVoiceRun=0;}
                            if(p.captureNoiseProcessor&&!focus_webrtc_denoise(p.captureNoiseProcessor,gated))atomic_store(&lastDenoiseActive,0);

                            FocusNoiseGate gate=p.captureGate;double gain=focus_noise_gate_process(&gate,gated,p.userSpeaking);p.captureGate=gate;
                            atomic_store(&lastNoiseGateGain,gain);atomic_store(&lastNoiseFloorDb,20*log10(fmax(gate.floor,1e-8)));
                            if(gain<.8)atomic_fetch_add(&lastNoiseGateFrames,320);
                            double sentPeak=0;for(int i=0;i<320;i++)sentPeak=fmax(sentPeak,fabs((double)gated[i])/32768.);peakMax(&callSentPeak,sentPeak);atomic_fetch_add(&callQueuedSamples,320);
                            frame=[NSData dataWithBytes:gated length:sizeof gated];
                            [p sendPCM:frame];atomic_fetch_add(&lastSentFrames,320);if(!p.live)break;
                        }
                    }
                }
            });
        }];self.captureTapNode=input;
        AVAudioMixerNode *mixer=self.playbackEngine.mainMixerNode;
        [mixer installTapOnBus:0 bufferSize:1024 format:nil block:^(AVAudioPCMBuffer*b,AVAudioTime*t){
            if(!b.floatChannelData||!b.frameLength)return;
            double sum=0,peak=0;NSUInteger n=b.frameLength;float *samples=b.floatChannelData[0];
            for(NSUInteger i=0;i<n;i++){double x=samples[i];sum+=x*x;peak=fmax(peak,fabs(x));}
            atomic_store(&meterRMS,20*log10(fmax(sqrt(sum/n),1e-8)));
            atomic_store(&meterPeak,20*log10(fmax(peak,1e-8)));peakMax(&lastMixerPeak,peak);atomic_fetch_add(&lastMixerFrames,n);
            if(refConverter){
                // Bound callback backlog independently of the capture stream.
                static _Atomic int bufferedReference=0;
                if(atomic_fetch_add(&bufferedReference,1)>=4){atomic_fetch_sub(&bufferedReference,1);return;}
                if(![refConverter.inputFormat isEqual:b.format])refConverter=[[AVAudioConverter alloc]initFromFormat:b.format toFormat:inputPCM];
                if(!refConverter){atomic_fetch_sub(&bufferedReference,1);return;}
                AVAudioFrameCount cap=(AVAudioFrameCount)ceil(b.frameLength*16000.0/b.format.sampleRate)+32;
                AVAudioPCMBuffer *pcm=[[AVAudioPCMBuffer alloc]initWithPCMFormat:inputPCM frameCapacity:cap];
                __block BOOL given=NO;NSError *e=nil;
                AVAudioConverterOutputStatus result=[refConverter convertToBuffer:pcm error:&e withInputFromBlock:^AVAudioBuffer*(AVAudioPacketCount wanted,AVAudioConverterInputStatus *status){if(given){*status=AVAudioConverterInputStatus_NoDataNow;return nil;}given=YES;*status=AVAudioConverterInputStatus_HaveData;return b;}];
                NSData *reference=result!=AVAudioConverterOutputStatus_Error&&pcm.frameLength&&pcm.int16ChannelData?[NSData dataWithBytes:pcm.int16ChannelData[0] length:pcm.frameLength*2]:nil;
                double time=audioHostSeconds(t)+atomic_load(&referenceShift);
                onMain(^{atomic_fetch_sub(&bufferedReference,1);GskinPhonic*p=weak;if(reference&&p&&gen==p.generation&&ag==p.audioGeneration&&p.softwareAEC){focus_aec_reference(p.softwareAEC,reference.bytes,reference.length/2,time);atomic_fetch_add(&lastReferenceFrames,reference.length/2);}});
            }
        }];self.mixerTapNode=mixer;
    } @catch(NSException *e) { return NO; }
    NSError *error=nil;[self.engine prepare];if(![self.engine startAndReturnError:&error])return NO;
    if(self.playbackEngine!=self.engine){[self.playbackEngine prepare];if(![self.playbackEngine startAndReturnError:&error])return NO;}
    if(nodeDevice(input)!=self.inputDevice||nodeDevice(self.playbackEngine.outputNode)!=self.outputDevice)return NO;
    if([input outputFormatForBus:0].sampleRate!=hardware.sampleRate||[input outputFormatForBus:0].channelCount!=hardware.channelCount)return NO;
    lastLocalInput=audioDeviceName(nodeDevice(input));lastLocalOutput=engineOutputName(self.playbackEngine);lastEchoMode=self.echoEnabled?@"Apple Voice Processing":self.keepTrainedAEC?@"Gekalibreerde lokale WebRTC AEC3":@"Lokale WebRTC AEC3";
    atomic_store(&referenceShift,-.035);
    [self.player play];[self watchAudioRoute];return YES;
}
- (void)play:(NSString*)encoded {
    if(!encoded.length||encoded.length>500000)return;
    if(self.remote){
        NSData *bytes=[[NSData alloc]initWithBase64EncodedString:encoded options:0];double peak=0;
        if(!phonicPCMBuffer(bytes,&peak))return;
        if(audiblePCM(peak)){
            self.awaitingReply=NO;self.speechEnded=NO;
            if(self.workLive&&!self.workAudioSeen){self.workAudioSeen=YES;[self workStage:@"first_pcm"];}
            [self setPhase:@"speaking" message:nil];
        }
        [self emitWorkEvent:@{@"type":@"remote_audio",@"audio":encoded}];return;
    }
    if(!self.player)return;
    NSData *d=[[NSData alloc]initWithBase64EncodedString:encoded options:0];double peak=0;AVAudioPCMBuffer *b=phonicPCMBuffer(d,&peak);if(!b)return;
    NSInteger n=b.frameLength;
    peakMax(&lastReceivedPeak,peak);atomic_fetch_add(&lastReceivedFrames,n);
    // Clean the actual live provider stream before it reaches the existing
    // jitter buffer. The microphone, duplex AEC and raw stem tests are unchanged.
    if(self.outputNoiseProcessor){
        AVAudioPCMBuffer *filtered=[[AVAudioPCMBuffer alloc]initWithPCMFormat:b.format frameCapacity:b.frameLength+240];
        size_t count=filtered?focus_webrtc_output_process(self.outputNoiseProcessor,b.floatChannelData[0],b.frameLength,filtered.floatChannelData[0],filtered.frameCapacity):SIZE_MAX;
        if(count==SIZE_MAX){focus_webrtc_output_free(self.outputNoiseProcessor);self.outputNoiseProcessor=NULL;atomic_store(&lastOutputDenoiseActive,0);}
        else{
            if(!count)return;
            filtered.frameLength=(AVAudioFrameCount)count;b=filtered;n=b.frameLength;peak=0;
            for(NSInteger i=0;i<n;i++)peak=fmax(peak,fabs(b.floatChannelData[0][i]));
            atomic_fetch_add(&lastOutputDenoiseFrames,n);
        }
    }
    double sum=0;for(NSInteger i=0;i<n;i++){double v=b.floatChannelData[0][i];sum+=v*v;}
    double rms=sqrt(sum/MAX(1,n));
    BOOL audible=audiblePCM(peak)&&(peak>=.010||rms>=.0025);
    if(audible)atomic_fetch_add(&lastAudibleFrames,n);else atomic_fetch_add(&lastQuietFrames,n);
    [self checkPlaybackDrain];if(!self.live)return;
    // Do not play provider hiss during idle. Keep up to one very short
    // low-level prefix in RAM so a real quiet onset is not thrown away.
    double now=NSProcessInfo.processInfo.systemUptime;
    if(!audible&&!self.audibleDeadline){
        atomic_fetch_add(&lastIdleOutputFrames,n);
        if(audiblePCM(peak)&&n<=1920){self.idlePrefix=b;self.idlePrefixTime=now;}else{self.idlePrefix=nil;self.idlePrefixTime=0;}
        return;
    }
    if(self.pendingFrames+n>24000*5){[self stop:YES reason:@"Audioverbinding liep achter."];return;}
    if(audible){
        self.sayWelcomeAwaiting=NO;self.speechEnded=NO;self.awaitingReply=NO;[self setPhase:@"speaking" message:nil];
        if(!self.audibleDeadline&&self.idlePrefix&&now-self.idlePrefixTime<.12)[self schedulePCM:self.idlePrefix audible:NO];
        self.idlePrefix=nil;self.idlePrefixTime=0;
    }
    [self schedulePCM:b audible:audible];
}
- (void)finishOutputNoise {
    if(self.remote||!self.outputNoiseProcessor||!self.player||!self.audibleDeadline)return;
    AVAudioFormat *format=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];
    AVAudioPCMBuffer *tail=[[AVAudioPCMBuffer alloc]initWithPCMFormat:format frameCapacity:480];
    if(!tail)return;
    size_t n=focus_webrtc_output_flush(self.outputNoiseProcessor,tail.floatChannelData[0],tail.frameCapacity);
    if(!n||n==SIZE_MAX)return;tail.frameLength=(AVAudioFrameCount)n;
    double peak=0;for(size_t i=0;i<n;i++)peak=fmax(peak,fabs(tail.floatChannelData[0][i]));
    [self schedulePCM:tail audible:audiblePCM(peak)];
}
- (void)confirmOfferPlayback {
    if(!offerActuallyPlayed(self.offerQuestion,self.offerSent,self.offerInterrupted,self.speechEnded,self.offerRendered,self.offerPending))return;
    if(!focus_phonic_offer_allowed())return;
    self.offerSent=YES;
    emit(@{@"type":@"offer_playback_complete",@"account":self.activeAccount?:@""});
}
- (void)confirmAssignmentPromptPlayback {
    if(self.fish)return;
    if(self.remote||!self.assignmentPromptID||!self.assignmentPromptRendered||!self.speechEnded||self.pendingFrames>0)return;
    NSString *prompt=self.assignmentPromptID;self.assignmentPromptID=nil;self.assignmentPromptRendered=NO;
    emit(@{@"type":@"assignment_prompt_played",@"account":self.activeAccount?:@"",@"confirmation_id":prompt});
}
- (void)schedulePCM:(AVAudioPCMBuffer*)buffer audible:(BOOL)audible {
    if(!self.player||!buffer)return;NSInteger n=buffer.frameLength;
    [self.pendingBuffers addObject:buffer];self.pendingFrames+=n;
    BOOL trackOffer=self.offerQuestion&&!self.offerSent&&audible;if(trackOffer)self.offerPending++;
    NSString *trackAssignment=audible?self.assignmentPromptID:nil;
    NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
    // Keep a small amount of queued audio ahead of the live timeline. A
    // jitter buffer is inserted only on a fresh / genuinely drained queue,
    // never at every packet. Buffer samples are local zeros, no network audio.
    if(needsPlaybackBuffer(now,self.playbackDeadline)){
        double gap=self.playbackDeadline>0?now-self.playbackDeadline:0;
        if(gap>.015&&self.lastAudioChunkAt>0&&now-self.lastAudioChunkAt<.75&&audible){
            atomic_fetch_add(&lastPlaybackGaps,1);peakMax(&lastPlaybackGapMs,gap*1000);
        }
        AVAudioFrameCount padFrames=(AVAudioFrameCount)(24000*initialPlaybackBuffer);
        AVAudioPCMBuffer *pad=[[AVAudioPCMBuffer alloc]initWithPCMFormat:buffer.format frameCapacity:padFrames];
        if(pad&&pad.floatChannelData){
            pad.frameLength=padFrames;memset(pad.floatChannelData[0],0,padFrames*sizeof(float));
            [self.player scheduleBuffer:pad completionHandler:nil];self.playbackDeadline=now+initialPlaybackBuffer;
        }
        // Gentle edge on the first audible chunk after silence or starvation.
        if(audible&&buffer.floatChannelData){
            AVAudioFrameCount fade=MIN(buffer.frameLength,120);
            for(AVAudioFrameCount i=0;i<fade;i++)buffer.floatChannelData[0][i]*=(float)i/MAX(1,fade);
        }
    }
    [self.pendingStarts setObject:@(MAX(now,self.playbackDeadline)) forKey:buffer];
    self.playbackDeadline=extendPlayback(now,self.playbackDeadline,(double)n/24000.0);
    self.audibleDeadline=updateAudibleDeadline(self.audibleDeadline,self.playbackDeadline,audible);
    if(audible)self.lastAudioChunkAt=now;
    if(!self.playbackWatchdog){
        __weak GskinPhonic* weak=self;
        self.playbackWatchdog=[NSTimer scheduledTimerWithTimeInterval:.05 repeats:YES block:^(NSTimer*t){[weak checkPlaybackDrain];}];
    }
    NSUInteger g=self.generation,pg=self.playGeneration;__weak GskinPhonic *weak=self;
    [self.player scheduleBuffer:buffer completionCallbackType:AVAudioPlayerNodeCompletionDataPlayedBack completionHandler:^(AVAudioPlayerNodeCompletionCallbackType type){
        onMain(^{GskinPhonic *p=weak;if(!p||p.generation!=g||p.playGeneration!=pg||![p.pendingBuffers containsObject:buffer])return;
            [p.pendingBuffers removeObjectIdenticalTo:buffer];[p.pendingStarts removeObjectForKey:buffer];p.pendingFrames=MAX(0,p.pendingFrames-n);
            if(trackOffer&&p.offerPending){p.offerPending--;p.offerRendered=YES;[p confirmOfferPlayback];}
            if(trackAssignment&&[p.assignmentPromptID isEqual:trackAssignment])p.assignmentPromptRendered=YES;[p confirmAssignmentPromptPlayback];
            if(!p.pendingFrames){if(p.ending){[p stop:YES reason:nil];}else [p checkPlaybackDrain];}
        });
    }];
}
// Do not leave a separate-device microphone muted forever if AVAudioPlayerNode
// omits its final DataPlayedBack completion, or Phonic omits the turn end.
// A monotonic deadline accounts for every queued sample, plus presentation
// latency and a short safety margin. We never stop or truncate playback here.
static BOOL playbackDrainDue(double now,double deadline,double lastChunk,double latency,BOOL ended){
    return deadline>0&&now>=deadline+MAX(0,latency)+.25&&now>=lastChunk+(ended?.10:.35);
}
- (void)checkPlaybackDrain {
    if(self.remote||!self.live||(!self.playbackDeadline&&!self.audibleDeadline))return;
    double now=NSProcessInfo.processInfo.systemUptime;
    double latency=MAX(0,self.playbackEngine.outputNode.presentationLatency);
    // The last *audible* packet determines the speech tail. Continuous silent
    // output must never extend the microphone mute or the speaking indicator.
    if(playbackDrainDue(now,self.audibleDeadline,self.lastAudioChunkAt,latency,self.speechEnded)){
        self.audibleDeadline=0;self.lastAudioChunkAt=0;
        if(!self.ending&&[self.state isEqual:@"speaking"])[self setPhase:self.awaitingReply?@"thinking":@"listening" message:nil];
    }
    if(self.playbackDeadline>0&&now>=self.playbackDeadline+latency+.25){
        [self.pendingBuffers removeAllObjects];[self.pendingStarts removeAllObjects];self.pendingFrames=0;
        self.playbackDeadline=0;
        if(self.ending){[self stop:YES reason:nil];return;}
    }
    if(!self.playbackDeadline&&!self.audibleDeadline){[self.playbackWatchdog invalidate];self.playbackWatchdog=nil;}
}
- (void)interrupt {
    self.assignmentPromptID=nil;self.assignmentPromptRendered=NO;
    if(self.offerQuestion&&!self.offerSent)self.offerInterrupted=YES;
    if(self.remote){[self emitWorkEvent:@{@"type":@"remote_interrupt"}];return;}
    self.playGeneration++;self.idlePrefix=nil;self.idlePrefixTime=0;if(self.outputNoiseProcessor)focus_webrtc_output_discard(self.outputNoiseProcessor);[self.player stop];[self.pendingBuffers removeAllObjects];[self.pendingStarts removeAllObjects];self.pendingFrames=0;self.playbackDeadline=0;self.audibleDeadline=0;self.lastAudioChunkAt=0;[self.playbackWatchdog invalidate];self.playbackWatchdog=nil;[self.player play];
    atomic_store(&meterRMS,-160);atomic_store(&meterPeak,-160);
}
- (void)receive {
    NSURLSessionWebSocketTask *socket=self.socket; if(!socket)return;
    __weak GskinPhonic *weak=self;
    [socket receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage *msg,NSError *err){
        onMain(^{
            GskinPhonic *p=weak; if(!p||p.socket!=socket)return;
            if(err){[p stop:YES reason:p.fish?@"Fish-verbinding gesloten.":@"Phonic-verbinding gesloten."];return;}
            NSData *data=msg.string?[msg.string dataUsingEncoding:NSUTF8StringEncoding]:msg.data;
            NSDictionary *j=data.length<1024*1024?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
            if(p.fish){
                if(!focus_fish_allowed()||![j isKindOfClass:NSDictionary.class]){[p stop:NO reason:@"Fish-test afgesloten."];return;}
                NSDictionary *action=[p.fish handle:j monotonic:NSProcessInfo.processInfo.systemUptime];NSString*kind=action[@"kind"];
                if([kind isEqual:@"fail"]){[p stop:YES reason:@"Fish-testconfiguratie of protocol geweigerd."];return;}
                if([kind isEqual:@"send"])[p send:action[@"message"]];
                else if([kind isEqual:@"ready"]){p.ready=YES;[p setPhase:@"listening" message:nil];}
                else if([kind isEqual:@"interrupt"]){p.userSpeaking=YES;p.awaitingReply=NO;[p interrupt];[p setPhase:@"listening" message:nil];}
                else if([kind isEqual:@"thinking"]){p.userSpeaking=NO;p.awaitingReply=YES;[p setPhase:@"thinking" message:nil];}
                else if([kind isEqual:@"audio"]){[p play:action[@"delta"]];}
                else if([kind isEqual:@"drain"]){p.awaitingReply=NO;[p finishOutputNoise];p.speechEnded=YES;if(!p.pendingFrames)[p setPhase:@"listening" message:nil];else [p checkPlaybackDrain];}
                [p receive];return;
            }
            if([j isKindOfClass:NSDictionary.class]){
                NSString *type=j[@"type"];
                if([type isEqual:@"conversation_created"]){
                    NSString *cid=j[@"conversation_id"];
                    if([cid isKindOfClass:NSString.class]&&cid.length<=100)emit(@{@"type":@"conversation_created",@"account":p.activeAccount?:@"",@"id":cid});
                }
                else if([type isEqual:@"ready_to_start_conversation"]){
                    BOOL firstReady=!p.ready;p.ready=YES;
                    if(firstReady&&p.sayWelcomePending){
                        p.sayWelcomePending=NO;p.sayWelcomeAwaiting=YES;p.awaitingReply=YES;
                        [p send:@{@"type":@"say",@"text":p.callbackCall?@"De verbinding viel weg. Waar waren we gebleven?":@"Ja?",@"interruptible":@YES}];
                        if(p.live)[p setPhase:@"thinking" message:nil];
                        NSUInteger g=p.generation;__weak GskinPhonic*weak=p;
                        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*q=weak;if(q&&q.live&&q.generation==g&&q.sayWelcomeAwaiting){q.closeCause=@"provider_timeout";[q stop:YES reason:@"Phonic leverde geen begroeting op tijd."];}});
                    }else if(firstReady)[p setPhase:@"listening" message:(p.remote||p.echoEnabled||p.softwareAEC)?nil:@"Echo-onderdrukking niet beschikbaar."];
                }
                else if([type isEqual:@"assistant_started_speaking"]){if(!p.remote&&!p.screenHandoff)emit(@{@"type":@"dialogue_assistant_start",@"account":p.activeAccount?:@""});}
                else if([type isEqual:@"audio_chunk"]||[type isEqual:@"audio_chunk_response"]){if(workAudioPermitted(p.workLive,p.workAnswerAllowed,p.screenHandoff!=nil)&&[j[@"audio"] isKindOfClass:NSString.class]){if([j[@"text"] isKindOfClass:NSString.class]&&[j[@"text"] length]<=2000&&[j[@"text"] length]){if(p.remote)[p emitWorkEvent:@{@"type":@"remote_text",@"text":j[@"text"]}];else emit(@{@"type":@"dialogue_assistant_text",@"account":p.activeAccount?:@"",@"text":j[@"text"]});}[p play:j[@"audio"]];}}
                else if([type isEqual:@"user_started_speaking"]){
                    if(p.screenHandoff){[p receive];return;}p.sayWelcomeAwaiting=NO;p.userSpeaking=YES;[p billingSync];[p updateIdleListenTimer];if(!p.remote){atomic_fetch_add(&lastUserTurns,1);atomic_fetch_add(&callProviderTurns,1);}else if(p.workLive)p.workProviderTurns++;
                    // Voice activity can be echo, noise or a backchannel.
                    // A tentative event is not the documented interrupted_response.
                    // Keep the queued audio and real speaking animation until
                    // Phonic confirms the turn interruption.
                    [p emitWorkEvent:@{@"type":@"brain_input_start",@"account":p.activeAccount?:@""}];
                    if(![p.state isEqual:@"speaking"])[p setPhase:@"listening" message:nil];
                }
                else if([type isEqual:@"input_text"]){
                    NSString *fragment=j[@"text"];if([fragment isKindOfClass:NSString.class]&&fragment.length&&fragment.length<=1600)[p emitWorkEvent:@{@"type":@"brain_input_text",@"account":p.activeAccount?:@"",@"text":fragment}];
                }
                else if([type isEqual:@"interrupted_response"]){
                    if(p.screenHandoff){[p receive];return;}
                    if(!p.remote){
                        atomic_fetch_add(&lastConfirmedInterrupts,1);
                        double now=NSProcessInfo.processInfo.systemUptime;
                        // Numeric correlation only: neither category proves
                        // words or changes the documented provider interrupt.
                        if(p.lastIndependentAt>0&&now-p.lastIndependentAt<=.65)atomic_fetch_add(&callInterruptNear,1);
                        else if(p.lastResidualEchoAt>0&&now-p.lastResidualEchoAt<=.65)atomic_fetch_add(&callInterruptEcho,1);
                        else atomic_fetch_add(&callInterruptUnknown,1);
                    }
                    if(!p.remote)emit(@{@"type":@"dialogue_interrupted",@"account":p.activeAccount?:@"",@"text":[j[@"text"] isKindOfClass:NSString.class]?j[@"text"]:@""});
                    if(p.workLive){p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=YES;}[p interrupt];[p setPhase:p.userSpeaking?@"listening":@"thinking" message:nil];
                }
                else if([type isEqual:@"user_finished_speaking"]){if(p.screenHandoff||(p.workLive&&p.workSayInFlight&&!p.userSpeaking)){[p receive];return;}BOOL completedUserTurn=p.userSpeaking;p.userSpeaking=NO;p.awaitingReply=YES;if(completedUserTurn){p.toolCount=0;[p.assignmentToolKeys removeAllObjects];}[p emitWorkEvent:@{@"type":@"brain_input_done",@"account":p.activeAccount?:@""}];if(p.callbackCall&&!p.callbackResumed&&atomic_load(&callProviderTurns)>0){p.callbackResumed=YES;emit(@{@"type":@"call_callback_resumed",@"account":p.activeAccount?:@""});}[p billingSync];if(![p.state isEqual:@"speaking"])[p setPhase:@"thinking" message:nil];}
                else if([type isEqual:@"input_cancelled"]||[type isEqual:@"assistant_chose_not_to_respond"]){
                    if(p.screenHandoff||(p.workLive&&p.workSayInFlight&&[type isEqual:@"assistant_chose_not_to_respond"])){[p receive];return;}if([type isEqual:@"input_cancelled"]){if(!p.remote)atomic_fetch_add(&lastCancelledInputs,1);[p emitWorkEvent:@{@"type":@"brain_input_cancel",@"account":p.activeAccount?:@""}];}
                    p.userSpeaking=NO;p.awaitingReply=NO;[p billingSync];
                    if([p.state isEqual:@"speaking"]){[p updateIdleListenTimer];}else [p setPhase:@"listening" message:nil];
                }
                else if([type isEqual:@"assistant_finished_speaking"]){if(!p.remote)emit(@{@"type":@"dialogue_assistant_finished",@"account":p.activeAccount?:@""});[p finishOutputNoise];
                    if(p.remote&&(!p.workLive||p.workAudioSeen))[p emitWorkEvent:@{@"type":@"remote_speech_ended"}];
                    if(p.workLive&&p.workAudioSeen){p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=YES;p.awaitingReply=NO;[p workStage:@"speech_finished"];}
                    p.speechEnded=YES;[p confirmOfferPlayback];[p confirmAssignmentPromptPlayback];if(p.remote||!p.pendingFrames)[p setPhase:p.awaitingReply?@"thinking":@"listening" message:nil];else [p checkPlaybackDrain];}
                else if([type isEqual:@"assistant_ended_conversation"]){
                    if(p.screenHandoff||keepCallForSpeech(p.remote,p.workLive,p.userSpeaking,[p localSpeechRecently])){
                        if(p.workLive&&!p.workEndVetoLogged){p.workEndVetoLogged=YES;[p workStage:@"end_veto_speech"];}
                        [p receive];return;
                    }p.closeCause=@"provider_ended";p.ending=YES;[p updateIdleListenTimer];NSUInteger g=p.generation;
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),dispatch_get_main_queue(),^{if(p.generation==g&&p.ending&&!p.pendingFrames)[p stop:YES reason:nil];});
                }
                else if([type isEqual:@"tool_call"]){
                    NSString *tid=j[@"tool_call_id"], *name=j[@"tool_name"];
                    if([tid isKindOfClass:NSString.class]&&tid.length<=128){
                        BOOL screen=([name isEqual:@"scherm_meekijken"]||[name isEqual:@"scherm_vraag"])&&!p.remote;
                        BOOL publicInfo=[name isEqual:@"internet_zoek"]&&!p.remote;
                        BOOL cachedNews=[name isEqual:@"nieuws_klaargelegd"]&&!p.remote;
                        BOOL consent=[name isEqual:@"bewaarde_meldingen_lezen"]&&!p.remote;
                        BOOL hue=[name isEqual:@"hue_bedien"]&&!p.remote;
                        BOOL plan=[name isEqual:@"focus_plannen"]&&(!p.remote||p.workLive);
                        BOOL notes=[name isEqual:@"focus_notitie"]&&!p.remote;
                        BOOL assignmentDecision=[name isEqual:@"opdracht_beslis"]&&(!p.remote||p.workLive);
                        if(assignmentDecision)[p emitWorkEvent:@{@"type":@"assignment_decision_stage",@"stage":@"received",@"account":p.activeAccount?:@""}];
                        BOOL publicForm=[name isEqual:@"openbaar_formulier"]&&!p.remote;
                        BOOL location=([name isEqual:@"locatie_raadpleeg"]||[name isEqual:@"reistijd_werk"])&&!p.remote;
                        BOOL placeRoute=[name isEqual:@"route_plaats_kaart"]&&!p.remote;
                        BOOL workRoute=placeRoute||([name isEqual:@"route_werk_kaart"]&&!p.remote);
                        // The service can commit a turn slightly early. A
                        // detached job must not turn an ongoing question into
                        // an involuntary hangup.
                        BOOL detach=publicInfo||workRoute||([name isEqual:@"scherm_vraag"]&&!p.remote);
                        if((detach&&(p.userSpeaking||[p localSpeechRecently]))||((hue||plan||notes||assignmentDecision)&&p.userSpeaking)){
                            if(assignmentDecision)[p emitWorkEvent:@{@"type":@"assignment_decision_stage",@"stage":@"speech_in_progress",@"account":p.activeAccount?:@""}];
                            [p send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"De gebruiker praat nog. Wacht tot hij is uitgesproken en probeer het daarna opnieuw."}}];
                            [p receive];return;
                        }

                        BOOL kaart=[name isEqual:@"kaart_bedien"]&&!p.remote;
                        BOOL workHermes=[name isEqual:@"hermes_raadpleeg"]&&p.remote&&p.workLive;
                        BOOL workPublic=[name isEqual:@"internet_zoek"]&&p.remote&&p.workLive;
                        BOOL workFocus=[name isEqual:@"focus_overzicht"]&&p.remote&&p.workLive;
                        BOOL recall=[name isEqual:@"melding_herhaal"]&&(!p.remote||p.workLive);
                        if([p.pendingTools containsObject:tid]){[p receive];return;}
                        if(assignmentDecision){
                            NSDictionary *ap=[j[@"parameters"] isKindOfClass:NSDictionary.class]?j[@"parameters"]:@{};
                            NSString *action=[ap[@"actie"] isKindOfClass:NSString.class]?ap[@"actie"]:@"";
                            NSString *reference=[ap[@"referentie"] isKindOfClass:NSString.class]?ap[@"referentie"]:@"";
                            NSString *key=[NSString stringWithFormat:@"%@|%@",action,reference];
                            if([p.assignmentToolKeys containsObject:key]){
                                [p send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":@{@"beschikbaar":@YES,@"status":@"already_handled",@"speak_once":@NO,@"wait_for_user":@YES,@"antwoord":@"Deze keuze wordt al verwerkt. Wacht op de gebruiker."}}];
                                [p receive];return;
                            }
                            if(action.length<=24&&reference.length<=24)[p.assignmentToolKeys addObject:key];
                        }
                        if(p.screenHandoff||(p.workLive&&!workHermes&&!workFocus&&!plan&&!workPublic&&!assignmentDecision&&!recall)||(![name isEqual:@"focus_overzicht"]&&![name isEqual:@"brein_raadpleeg"]&&!screen&&!publicInfo&&!cachedNews&&!publicForm&&!location&&!workRoute&&!kaart&&!hue&&!consent&&!workHermes&&!plan&&!workPublic&&!notes&&!assignmentDecision&&!recall)||++p.toolCount>8||++p.totalToolCount>64){
                            if(assignmentDecision)[p emitWorkEvent:@{@"type":@"assignment_decision_stage",@"stage":@"tool_limit",@"account":p.activeAccount?:@""}];
                            [p send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Niet beschikbaar."}}];
                        }
                        else {
                            [p.pendingTools addObject:tid];
                            NSDictionary *params=[j[@"parameters"] isKindOfClass:NSDictionary.class]?j[@"parameters"]:@{};
                            if(assignmentDecision){
                                NSString *action=[params[@"actie"] isKindOfClass:NSString.class]?params[@"actie"]:@"";
                                NSString *ref=[params[@"referentie"] isKindOfClass:NSString.class]?params[@"referentie"]:@"";
                                if(params.count==2&&([@[@"opnieuw",@"afsluiten",@"resultaat"] containsObject:action]||(!p.remote&&[@[@"memo",@"mondeling",@"herzien"] containsObject:action]))&&ref.length<=24&&ref.length>0){
                                    if(p.workLive){p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=NO;p.workSayName=name;[p beginToolWait:tid kind:@"work_hermes" timeout:52];}
                                    else [p beginToolWait:tid kind:@"local_tool" timeout:14];
                                    [p emitWorkEvent:@{@"type":@"assignment_decision_stage",@"stage":@"dispatch",@"account":p.activeAccount?:@""}];
                                    [p emitWorkEvent:@{@"type":@"assignment_decision",@"id":tid,@"account":p.activeAccount?:@"",@"parameters":params,@"generation":@(p.generation)}];
                                }else {[p emitWorkEvent:@{@"type":@"assignment_decision_stage",@"stage":@"invalid_shape",@"account":p.activeAccount?:@""}];[p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige opdrachtreferentie."}}];}
                            }else if(notes){
                                [p beginToolWait:tid kind:@"local_tool" timeout:52];emit(@{@"type":@"notes_voice",@"id":tid,@"account":p.activeAccount?:@"",@"parameters":params,@"generation":@(p.generation)});
                            }else if(plan){
                                if(p.workLive){p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=NO;[p beginToolWait:tid kind:@"work_focus" timeout:33];}
                                else [p beginToolWait:tid kind:@"local_tool" timeout:33];
                                [p emitWorkEvent:@{@"type":@"agenda_voice",@"id":tid,@"account":p.activeAccount?:@"",@"parameters":params,@"generation":@(p.generation)}];
                            }else if(recall){
                                if(!params.count&&!p.userSpeaking){
                                    p.workSayInFlight=NO;p.workAudioSeen=NO;p.workSayName=name;
                                    if(p.workLive)p.workAnswerAllowed=NO;
                                    [p beginToolWait:tid kind:@"melding_recall" timeout:8];
                                    [p emitWorkEvent:@{@"type":@"melding_recall",@"id":tid,@"account":p.activeAccount?:@"",@"generation":@(p.generation)}];
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige herhaalvraag."}}];
                            }else if(workFocus){
                                NSString *category=[params[@"categorie"] isKindOfClass:NSString.class]?params[@"categorie"]:@"";
                                NSString *period=[params[@"periode"] isKindOfClass:NSString.class]?params[@"periode"]:@"";
                                if(params.count==2&&[@[@"agenda",@"taken",@"mail",@"facturen",@"weer",@"team",@"opdrachten",@"spraakgebruik"] containsObject:category]&&[@[@"vandaag",@"morgen",@"open"] containsObject:period]){
                                    p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=NO;
                                    [p beginToolWait:tid kind:@"work_focus" timeout:[category isEqual:@"weer"]?28:4];
                                    [p emitWorkEvent:@{@"type":@"work_focus",@"id":tid,@"account":p.activeAccount?:@"",@"parameters":params,@"generation":@(p.generation)}];
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige bronvraag."}}];
                            }else if(workPublic){
                                NSString *mode=[params[@"modus"] isKindOfClass:NSString.class]?params[@"modus"]:@"";
                                NSString *query=[params[@"zoekterm"] isKindOfClass:NSString.class]?params[@"zoekterm"]:@"";
                                NSString *question=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                if(params.count==3&&[@[@"nieuws",@"web",@"verkeer",@"weer"] containsObject:mode]&&query.length<=360&&question.length<=800&&!p.userSpeaking){
                                    p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=NO;p.workSayName=name;[p beginToolWait:tid kind:@"work_hermes" timeout:52];[p workStage:@"tool_accepted"];
                                    [p emitWorkEvent:@{@"type":@"work_hermes",@"id":tid,@"account":p.activeAccount?:@"",@"modus":mode,@"zoekterm":query,@"vraag":question,@"generation":@(p.generation)}];
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige openbare zoekvraag."}}];
                            }else if(workHermes){
                                NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                if(params.count==1&&vraag.length&&vraag.length<=2400){
                                    p.workSayInFlight=NO;p.workAudioSeen=NO;p.workAnswerAllowed=NO;p.workSayName=name;[p beginToolWait:tid kind:@"work_hermes" timeout:52];[p workStage:@"tool_accepted"];
                                    [p emitWorkEvent:@{@"type":@"work_hermes",@"id":tid,@"account":p.activeAccount?:@"",@"vraag":vraag,@"generation":@(p.generation)}];
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige vraag."}}];
                            }else if(screen){
                                NSUInteger g=p.generation;__weak GskinPhonic *weak=p;
                                NSMutableDictionary *screenParams=[params mutableCopy];if([name isEqual:@"scherm_vraag"])screenParams[@"actie"]=@"vraag";
                                if([screenParams[@"actie"] isEqual:@"start"])p.screenOpeningTool=tid;
                                if([screenParams[@"actie"] isEqual:@"vergeet"])emit(@{@"type":@"research_screen_forget",@"account":p.activeAccount?:@""});
                                focus_screen_tool(screenParams,^(NSDictionary *answer){GskinPhonic *q=weak;if(!q||!q.live||q.generation!=g)return;if([q.screenOpeningTool isEqual:tid])q.screenOpeningTool=nil;[q toolOutput:@{@"id":tid,@"output":answer}];[q updateIdleListenTimer];},^(NSString *vraag,NSString *tekst,NSString *jpeg,BOOL cached){GskinPhonic *q=weak;if(!q||!q.live||q.generation!=g||q.screenHandoff)return;
                                    // The provider uttered one acknowledgment. Let queued audio
                                    // drain and gate mic and extra speech during local analysis.
                                    [q beginToolWait:tid kind:@"screen_analysis" timeout:45];focus_screen_stop();
                                    emit(@{@"type":@"screen_question",@"account":q.activeAccount?:@"",@"id":tid,@"vraag":vraag,@"tekst":tekst,@"jpeg":jpeg,@"cached":@(cached),@"modus":[screenParams[@"modus"] isEqual:@"tekst"]?@"tekst":@"beeld",@"generation":@(g)});
                                    q.ending=YES;if(!q.pendingFrames){[q stop:YES reason:nil];return;}[q checkPlaybackDrain];

                                });
                                [p updateIdleListenTimer];
                            }else if(hue){
                                if(params.count==3){[p beginToolWait:tid kind:@"local_tool" timeout:17];emit(@{@"type":@"hue_tool",@"account":p.activeAccount?:@"",@"id":tid,@"parameters":params});}
                                else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige Hue-opdracht."}}];
                            }else if(consent){
                                if(!params.count&&!p.userSpeaking){[p beginToolWait:tid kind:@"local_tool" timeout:4];emit(@{@"type":@"melding_toestemming_tool",@"account":p.activeAccount?:@"",@"id":tid});}
                                else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Wacht op een duidelijke bevestiging."}}];
                            }else if(cachedNews){
                                NSString *reference=[params[@"verwijzing"] isKindOfClass:NSString.class]?params[@"verwijzing"]:nil;
                                if(params.count==1&&reference&&reference.length<=360){[p beginToolWait:tid kind:@"local_tool" timeout:4];emit(@{@"type":@"news_cache_tool",@"account":p.activeAccount?:@"",@"id":tid,@"verwijzing":reference});}
                                else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Noem een geldig nieuws-onderwerp of volgnummer."}}];
                            }else if(publicInfo){
                                NSString *mode=[params[@"modus"] isKindOfClass:NSString.class]?params[@"modus"]:@"";
                                NSString *query=[params[@"zoekterm"] isKindOfClass:NSString.class]?params[@"zoekterm"]:@"";
                                NSString *question=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                NSString *noteTitle=[params[@"notitie_titel"] isKindOfClass:NSString.class]?params[@"notitie_titel"]:@"";
                                // A blank general-news lookup also stays in the
                                // live conversation: the specialist already fetched it.
                                if([mode isEqual:@"nieuws"]&&![query stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length){
                                    [p beginToolWait:tid kind:@"local_tool" timeout:4];emit(@{@"type":@"news_cache_tool",@"account":p.activeAccount?:@"",@"id":tid});
                                }else if(!p.screenHandoff&&([mode isEqual:@"nieuws"]||[mode isEqual:@"web"]||[mode isEqual:@"verkeer"]||[mode isEqual:@"weer"])&&query.length<=360&&question.length<=800&&noteTitle.length<=240){
                                    [p beginToolWait:tid kind:@"internet_question" timeout:46];
                                    emit(@{@"type":@"internet_question",@"account":p.activeAccount?:@"",@"id":tid,@"modus":mode,@"zoekterm":query,@"vraag":question,@"notitie_titel":noteTitle,@"generation":@(p.generation)});
                                    // The acknowledgement audio must finish locally before
                                    // a normal close. The Rust task no longer needs this socket.
                                    p.ending=YES;
                                    if(!p.pendingFrames){[p stop:YES reason:nil];return;}
                                    [p checkPlaybackDrain];

                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige publieke zoekvraag."}}];
                            }else if(publicForm){
                                NSData *packed=[NSJSONSerialization dataWithJSONObject:params options:0 error:nil];
                                if(packed&&packed.length<=5000){
                                    [p beginToolWait:tid kind:@"form_question" timeout:46];
                                    emit(@{@"type":@"form_question",@"account":p.activeAccount?:@"",@"id":tid,@"parameters":params,@"generation":@(p.generation)});
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige openbare formuliervraag."}}];
                            }else if(workRoute){
                                if(!params.count){
                                    [p beginToolWait:tid kind:@"work_route_question" timeout:50];
                                    emit(@{@"type":@"work_route_question",@"account":p.activeAccount?:@"",@"public_place":@(placeRoute)});
                                    // Keep the new background operation independent from
                                    // this socket and drain only the already spoken ack.
                                    p.ending=YES;if(!p.pendingFrames){[p stop:YES reason:nil];return;}[p checkPlaybackDrain];
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Werkroute heeft geen parameters nodig."}}];
                            }else if(location){
                                if(!params.count){BOOL work=[name isEqual:@"reistijd_werk"];[p beginToolWait:tid kind:@"location_question" timeout:work?40:35];emit(@{@"type":@"location_question",@"account":p.activeAccount?:@"",@"id":tid,@"modus":work?@"werk":@"plaats",@"generation":@(p.generation)});}
                                else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Locatievraag heeft geen parameters nodig."}}];
                            }else if(kaart){
                                NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                NSString *context=[params[@"context"] isKindOfClass:NSString.class]?params[@"context"]:@"";
                                if(vraag.length>0&&vraag.length<=400&&([context isEqual:@"direct"]||[context isEqual:@"nieuws"]||[context isEqual:@"verkeer"])){
                                    [p beginToolWait:tid kind:@"local_tool" timeout:20];emit(@{@"type":@"kaart_tool",@"id":tid,@"vraag":vraag,@"context":context,@"voorstel":@{@"actie":[params[@"actie"] isKindOfClass:NSString.class]?params[@"actie"]:@"onduidelijk",@"waarde":[params[@"waarde"] isKindOfClass:NSString.class]?params[@"waarde"]:@"",@"niveau":[params[@"niveau"] isKindOfClass:NSString.class]?params[@"niveau"]:@"stad",@"aan":@([params[@"aan"] respondsToSelector:@selector(boolValue)]?[params[@"aan"] boolValue]:YES)}});
                                }else [p toolOutput:@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Ongeldige kaartopdracht."}}];
                            }else if([name isEqual:@"brein_raadpleeg"]){
                                if(!p.remote)[p beginToolWait:tid kind:@"local_tool" timeout:4];
                                NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                emit(@{@"type":@"brain_tool",@"account":p.activeAccount?:@"",@"id":tid,@"vraag":vraag});
                            } else {if(!p.remote)[p beginToolWait:tid kind:@"local_tool" timeout:([params[@"categorie"] isEqual:@"afval"]||[params[@"categorie"] isEqual:@"weer"])?28:4];emit(@{@"type":@"tool",@"id":tid,@"parameters":params});}
                        }
                    }
                }
                else if([type isEqual:@"tool_call_output_processed"]&&(p.workLive||[p.workSayName isEqual:@"melding_herhaal"])){
                    if(workAckMatches(p.workSayId,p.workSayName,j)){
                        BOOL failed=([j[@"timed_out"] respondsToSelector:@selector(boolValue)]&&[j[@"timed_out"] boolValue])||([j[@"error_message"] isKindOfClass:NSString.class]&&[j[@"error_message"] length]);
                        NSString *literal=failed?@"Mijn lokale antwoord is niet op tijd verwerkt. Probeer het nog eens.":p.workSayText;
                        p.workSayId=nil;p.workSayText=nil;p.screenHandoff=nil;[p workStage:failed?@"output_ack_failed":@"output_ack"];
                        if(p.workLive)[p startWorkSay:literal];
                        else if(literal.length){p.awaitingReply=YES;[p setPhase:@"thinking" message:nil];[p send:@{@"type":@"say",@"text":literal,@"interruptible":@YES}];[p updateIdleListenTimer];}
                    }
                }
                else if([type isEqual:@"tool_call_interrupted"]){if([j[@"tool_call_id"] isKindOfClass:NSString.class]){NSString *tid=j[@"tool_call_id"];if((p.workLive||[p.workSayName isEqual:@"melding_herhaal"])&&[p.workSayId isEqual:tid]){[p workStage:@"tool_interrupted"];p.workSayId=nil;p.workSayText=nil;p.screenHandoff=nil;if(p.workLive){p.closeCause=@"provider_timeout";[p stop:YES reason:@"Phonic onderbrak het lokale antwoord."];return;}p.awaitingReply=NO;[p setPhase:@"listening" message:nil];[p updateIdleListenTimer];[p receive];return;}[p.pendingTools removeObject:tid];if([p.screenHandoff[@"id"] isEqual:tid]){BOOL work=[p.screenHandoff[@"type"] isEqual:@"work_hermes"];BOOL workFocus=[p.screenHandoff[@"type"] isEqual:@"work_focus"];p.screenHandoff=nil;[p.micFrames setLength:0];p.awaitingReply=NO;if(work){p.workAnswerAllowed=YES;p.workSayInFlight=NO;p.workAudioSeen=NO;[p workStage:@"tool_interrupted"];[p emitWorkEvent:@{@"type":@"work_hermes_cancel",@"id":tid,@"generation":@(p.generation)}];}else if(workFocus){p.workAnswerAllowed=YES;[p emitWorkEvent:@{@"type":@"work_focus_cancel",@"id":tid,@"generation":@(p.generation)}];}else emit(@{@"type":@"screen_cancelled",@"account":p.activeAccount?:@"",@"generation":@(p.generation)});[p setPhase:@"listening" message:nil];[p updateIdleListenTimer];}if([p.screenOpeningTool isEqual:tid]){p.screenOpeningTool=nil;focus_screen_stop();[p updateIdleListenTimer];}}}
                else if([type isEqual:@"error"]){if(p.workLive)p.closeCause=safeWorkProviderCause(j);[p stop:YES reason:@"Phonic heeft de sessie geweigerd. Controleer de sleutel en stem."];return;}
            }
            [p receive];
        });
    }];
}
// Acknowledgement audio already queued is allowed to drain. While a tool
// runs, no further spontaneous audio or mic frames reach the other side.
// A local deadline produces one failure result rather than a silent hang.
- (void)beginToolWait:(NSString *)tid kind:(NSString *)kind timeout:(double)timeout {
    self.screenHandoff=@{@"type":kind,@"id":tid};[self.micFrames setLength:0];
    self.userSpeaking=NO;self.awaitingReply=YES;[self updateIdleListenTimer];[self finishOutputNoise];
    if(!self.pendingFrames)[self setPhase:@"thinking" message:nil];
    NSUInteger g=self.generation;__weak GskinPhonic *weak=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(timeout*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
        GskinPhonic *p=weak;if(!p||!p.live||p.generation!=g||![p.screenHandoff[@"id"] isEqual:tid]||![p.screenHandoff[@"type"] isEqual:kind])return;
        BOOL analysis=![kind isEqual:@"local_tool"];
        if([kind isEqual:@"work_hermes"])[p emitWorkEvent:@{@"type":@"work_hermes_cancel",@"id":tid,@"generation":@(g)}];else if([kind isEqual:@"work_focus"])[p emitWorkEvent:@{@"type":@"work_focus_cancel",@"id":tid,@"generation":@(g)}];else if(analysis)emit(@{@"type":@"screen_cancelled",@"account":p.activeAccount?:@"",@"generation":@(g)});
        NSMutableDictionary *failure=[@{@"id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"De informatiebron reageerde niet op tijd."}} mutableCopy];
        if(analysis)failure[@"screen_generation"]=@(g);
        [p toolOutput:failure];
    });
}
static BOOL toolResultMatches(NSDictionary *pending,NSString *tid,id resultGeneration,NSUInteger generation){
    BOOL waiting=[pending[@"id"] isEqual:tid];
    BOOL analysis=waiting&&![pending[@"type"] isEqual:@"local_tool"];
    if(resultGeneration)return analysis&&[resultGeneration isKindOfClass:NSNumber.class]&&[resultGeneration unsignedIntegerValue]==generation;
    return !analysis;
}
- (void)toolOutput:(NSDictionary*)output {
    NSString *tid=output[@"id"];
    if(!self.live||![tid isKindOfClass:NSString.class]||![self.pendingTools containsObject:tid])return;
    BOOL waiting=[self.screenHandoff[@"id"] isEqual:tid];
    if(!toolResultMatches(self.screenHandoff,tid,output[@"screen_generation"],self.generation))return;
    NSDictionary *answer=output[@"output"]?:@{@"beschikbaar":@NO};
    if(!self.remote&&[answer[@"status"] isEqual:@"needs_choice"]&&[answer[@"confirmation_id"] isKindOfClass:NSString.class]&&[answer[@"confirmation_id"] length]==32){
        self.assignmentPromptID=answer[@"confirmation_id"];self.assignmentPromptRendered=NO;
    }
    if(waiting&&((self.workLive&&[self.screenHandoff[@"type"] isEqual:@"work_hermes"])||[self.screenHandoff[@"type"] isEqual:@"melding_recall"])){
        // Do not open the audio gate on a queued tool result. Await the
        // documented matching provider ACK, then request exact literal speech.
        self.workSayId=tid;self.workSayText=workLiteralText(answer);self.workAnswerAllowed=NO;
        self.screenHandoff=@{@"id":tid,@"type":@"work_say_ack"};[self.pendingTools removeObject:tid];
        [self send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":answer}];[self workStage:@"output_queued"];
        NSUInteger g=self.generation;__weak GskinPhonic*weak=self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;
            if(p&&p.live&&(p.workLive||[p.workSayName isEqual:@"melding_herhaal"])&&p.generation==g&&[p.workSayId isEqual:tid]){[p workStage:@"output_ack_timeout"];p.workSayId=nil;p.workSayText=nil;p.closeCause=@"provider_timeout";[p stop:YES reason:@"Phonic bevestigde het lokale antwoord niet op tijd."];}
        });
        return;
    }
    if(waiting){if(self.workLive&&[self.screenHandoff[@"type"] isEqual:@"work_focus"])self.workAnswerAllowed=YES;self.screenHandoff=nil;[self.micFrames setLength:0];self.awaitingReply=YES;[self setPhase:@"thinking" message:nil];[self updateIdleListenTimer];}
    [self.pendingTools removeObject:tid];
    if([output[@"screen_answer"] boolValue]&&!focus_screen_answer_allowed(output[@"screen_token"]))answer=@{@"beschikbaar":@NO,@"reden":@"Schermdelen is gestopt."};
    [self send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":answer}];
}
// Do not open a billed Phonic session merely because CoreAudio said the
// engine started. Demand a real converted input buffer first, without
// retaining audio or sending any of it before explicit session readiness.
- (void)waitForCapture:(NSUInteger)generation until:(NSTimeInterval)deadline then:(void(^)(void))open {
    if(self.generation!=generation||!self.live)return;
    uint64_t frames=atomic_load(&localCaptureFrames);
    if(captureReadyForCall(self.interactiveCaptureGuard,frames,self.captureHasNonzero)){open();return;}
    if(NSProcessInfo.processInfo.systemUptime>=deadline){
        if(zeroRecoveryAllowed(self.interactiveCaptureGuard,self.zeroRecoveryAttempted,frames,self.captureHasNonzero)){
            // No provider socket exists yet. Rebind the current default route
            // once, invalidating every old tap/callback before reopening it.
            self.zeroRecoveryAttempted=YES;atomic_fetch_add(&callRouteRestarts,1);
            [self stopAudio];
            // Let the just-disposed HAL graph release on the run loop before
            // allocating another one. This remains an unpaid explicit call.
            NSUInteger graph=self.audioGeneration;__weak GskinPhonic*weak=self;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                GskinPhonic*p=weak;if(!p||!zeroRecoveryCurrent(generation,p.generation,graph,p.audioGeneration,p.live,p.ready,p.socket!=nil))return;
                if(![p startAudio]){[p stop:YES reason:@"De standaardmicrofoon kon niet opnieuw starten."];return;}
                [p waitForCapture:generation until:NSProcessInfo.processInfo.systemUptime+1.5 then:open];
            });return;
        }
        BOOL automatic=self.wakeTriggered||self.callbackCall;
        if(captureReadyAfterRetry(automatic,self.zeroRecoveryAttempted,frames)){open();return;}
        if(automatic){
            self.closeCause=@"idle_timeout";
            [self stop:YES reason:nil];
        }else{
            [self stop:YES reason:@"De standaardmicrofoon levert geen audio. Controleer het audiopad."];
        }
        return;
    }
    __weak GskinPhonic*weak=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,25*NSEC_PER_MSEC),dispatch_get_main_queue(),^{[weak waitForCapture:generation until:deadline then:open];});
}
// Rare case: the preflight had a real sample, but the live graph afterward
// supplied nothing but exact zeros. Recover within the existing idle window;
// do not extend it or restart for normal quiet pauses after actual input.
- (void)checkExactZeroCapture {
    if(!self.interactiveCaptureGuard||!self.live||!self.ready||self.remote||self.readyCaptureNonzero||self.userSpeaking||self.screenHandoff||self.ending||![self.state isEqual:@"listening"]||!self.zeroCaptureSince)return;
    double elapsed=NSProcessInfo.processInfo.systemUptime-self.zeroCaptureSince;
    if(elapsed<4.0||self.zeroRecoveryAttempted)return;
    self.zeroRecoveryAttempted=YES;self.zeroRecoveryRequested=YES;[self refreshAudioRoute];
}
- (void)startFish:(NSString*)token voice:(NSString*)voice duration:(unsigned)duration samStyle:(BOOL)samStyle {
    if((duration!=60&&duration!=180&&duration!=300)||self.live||self.connecting||self.dictating||self.calibrating||localVoiceTest||!focus_fish_allowed()){focus_fish_event("busy",0);return;}
    FocusFishRealtime *protocol=[[FocusFishRealtime alloc]initWithVoice:voice samStyle:samStyle];if(!protocol){focus_fish_event("error",0);return;}
    self.fish=protocol;self.fishRearm=self.armed;self.armed=NO;self.remote=NO;self.workLive=NO;self.activeAccount=nil;self.offerQuestion=NO;self.sayWelcomeAwaiting=NO;self.sayWelcomePending=NO;self.screenHandoff=nil;self.assignmentPromptID=nil;self.assignmentPromptRendered=NO;self.pendingTools=nil;self.interactiveCaptureGuard=YES;
    self.live=YES;self.connecting=YES;self.ready=NO;self.ending=NO;self.userSpeaking=NO;self.awaitingReply=NO;self.lastLocalVoiceAt=0;self.lastCaptureAt=0;self.speechEnded=NO;NSUInteger g=++self.generation;[self stopAudio];[self setPhase:@"connecting" message:nil];
    [self micPermission:^(BOOL ok){if(!self.fish||self.generation!=g)return;if(!ok||!focus_fish_allowed()){[self stop:YES reason:@"Microfoontoegang ontbreekt."];return;}
        [self waitForWakeRelease:g until:NSProcessInfo.processInfo.systemUptime+3 completion:^(BOOL released){if(!self.fish||self.generation!=g)return;if(!released||!focus_fish_allowed()||![self startAudio]){[self stop:YES reason:@"Audioapparaat niet beschikbaar."];return;}
            [self waitForCapture:g until:NSProcessInfo.processInfo.systemUptime+1.5 then:^{if(!self.fish||self.generation!=g)return;if(!focus_fish_allowed()){[self stop:YES reason:@"Fish-test geannuleerd."];return;}
                NSMutableURLRequest*r=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"wss://api.fish.audio/v1/realtime?model=realtime-1-mini"]];[r setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];NSOperationQueue*q=[NSOperationQueue new];q.maxConcurrentOperationCount=1;self.session=[NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration delegate:self delegateQueue:q];self.socket=[self.session webSocketTaskWithRequest:r];NSURLSessionWebSocketTask*socket=self.socket;__weak GskinPhonic*weak=self;self.sender=[[FocusPhonicSender alloc]initWithSocket:socket failure:^{onMain(^{GskinPhonic*p=weak;if(p&&p.fish&&p.socket==socket&&p.generation==g)[p stop:YES reason:@"Fish-verbinding onderbroken."];});}];double started=NSProcessInfo.processInfo.systemUptime;[self.socket resume];[self receive];
                self.timer=[NSTimer scheduledTimerWithTimeInterval:.25 repeats:YES block:^(NSTimer*t){GskinPhonic*p=weak;if(!p||!p.fish||p.generation!=g){[t invalidate];return;}double elapsed=NSProcessInfo.processInfo.systemUptime-started;if(!focus_fish_allowed()||elapsed>=duration){[p stop:YES reason:nil];return;}if(!p.ready&&elapsed>12){[p stop:YES reason:@"Fish reageert niet."];return;}if(!p.routeRefreshQueued)[p refreshAudioRoute];[p updateIdleListenTimer];}];
            }];
        }];
    }];
}
- (void)start:(NSString*)key config:(NSDictionary*)config account:(NSString*)account limit:(NSInteger)limit resetDay:(NSInteger)resetDay remote:(BOOL)remote offer:(BOOL)offer wakeWanted:(BOOL)wakeWanted sayWelcome:(BOOL)sayWelcome {
    if(self.live||self.dictating||self.calibrating)return;
    self.interactiveCaptureGuard=sayWelcome&&!remote&&!offer;self.captureHasNonzero=NO;self.readyCaptureNonzero=NO;self.zeroRecoveryAttempted=NO;self.zeroRecoveryRequested=NO;self.zeroCaptureSince=0;
    atomic_fetch_add(&nativeConnectionEpoch,1);self.sayWelcomePending=sayWelcome&&!remote;self.sayWelcomeAwaiting=NO;
    self.offerQuestion=offer&&!remote;self.offerSent=NO;self.offerInterrupted=NO;self.offerRendered=NO;self.offerPending=0;self.closeCause=nil;
    self.remote=remote;
    if(!remote)focus_screen_set_owner(account);
    self.activeAccount=account;
    self.connecting=YES; ++self.generation;[self stopAudio];
    meterNoteReset(account,resetDay);meterNoteLimit(account,limit);NSInteger extra=[topupSummary(topupEntries(account),NSDate.date,resetDay)[@"seconds"] integerValue];
    NSInteger consumed=used(account,resetDay), left=limit*60+extra-consumed;
    if(left<1){self.connecting=NO;self.armed=NO;[self setPhase:@"error" message:@"Lokale Phonic-maandlimiet bereikt."];return;}
    if(wakeWanted&&!remote)self.armed=YES;
    NSInteger maxSeconds=MIN(MIN(300,left),untilMidnight());if(remote&&[config[@"max_conversation_duration_sec"] isKindOfClass:NSNumber.class])maxSeconds=MIN(maxSeconds,MAX(1,[config[@"max_conversation_duration_sec"] integerValue]));self.limitSeconds=limit*60+extra;
    // Reserve conservatively before any provider connection; refund unused
    // seconds on normal exit. Crash cannot exceed the configured budget.
    self.budgetKey=dayKey(account,NSDate.date);self.usedBefore=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:self.budgetKey]);self.reserved=maxSeconds;
    [NSUserDefaults.standardUserDefaults setInteger:self.usedBefore+maxSeconds forKey:self.budgetKey];
    self.started=NSDate.date;self.billingOpened=0;self.billingDiscount=0;self.billingSilenceSince=0;self.live=YES;self.ready=NO;self.ending=NO;self.speechEnded=NO;self.userSpeaking=NO;self.awaitingReply=NO;self.lastLocalVoiceAt=0;self.lastCaptureAt=0;self.workCaptureFrames=0;self.workVoiceFrames=0;self.workProviderTurns=0;self.workMicPeak=0;self.workEndVetoLogged=NO;self.localVoiceRun=0;self.rawVoiceRun=0;self.rawVoiceFloor=.0007;
    self.pendingTools=[NSMutableSet new];[self.sender close];self.sender=nil;self.toolCount=0;self.totalToolCount=0;self.assignmentToolKeys=[NSMutableSet new];self.assignmentPromptID=nil;self.assignmentPromptRendered=NO;if(!remote)resetCallAudioMetrics();
    atomic_store(&lastSendQueuePeak,0);atomic_store(&lastSendCompletionMs,0);atomic_store(&lastSendOverflowAgeMs,0);atomic_store(&lastSendPackets,0);atomic_store(&lastSendBatchPackets,0);atomic_store(&lastSendQueueOverflows,0);
    [self setPhase:@"connecting" message:nil];
    NSUInteger g=self.generation;
    void (^connect)(BOOL)=^(BOOL ok){
        if(g!=self.generation||!self.live)return;
        if(!ok){[self stop:NO reason:@"Microfoontoegang ontbreekt."];return;}
        void (^readyForAudio)(BOOL)=^(BOOL released){
        if(!released){[self stop:YES reason:@"De lokale wake-microfoon reageert niet. Probeer opnieuw wanneer CoreAudio beschikbaar is."];return;}
        if(!self.remote&&![self startAudio]){[self stop:YES reason:@"Audioapparaat kon niet starten."];return;}
        void (^open)(void)=^{
        if(g!=self.generation||!self.live)return;
        if(self.callbackCall&&!focus_phonic_callback_allowed()){[self stop:YES reason:@"Terugbelpoging verlopen."];return;}
        NSMutableURLRequest *r=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"wss://api.phonic.ai/v1/sts/ws"]];
        [r setValue:[@"Bearer " stringByAppendingString:key] forHTTPHeaderField:@"Authorization"];
        // Receive callbacks still enter main explicitly; send completions
        // are delivered on this independent delegate queue instead.
        NSOperationQueue *delegates=[NSOperationQueue new];delegates.maxConcurrentOperationCount=1;
        self.session=[NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration delegate:self delegateQueue:delegates];
        self.socket=[self.session webSocketTaskWithRequest:r];NSURLSessionWebSocketTask *socket=self.socket;
        __weak GskinPhonic *weakSender=self;
        self.sender=[[FocusPhonicSender alloc]initWithSocket:socket failure:^{onMain(^{GskinPhonic*p=weakSender;if(p&&p.socket==socket&&p.generation==g&&p.live)[p stop:YES reason:@"Verbinding met Phonic onderbroken."];});}];
        self.billingOpened=NSProcessInfo.processInfo.systemUptime;self.meterTick=self.billingOpened;self.meterWall=NSDate.date;[self.socket resume];
        NSMutableDictionary *c=[config mutableCopy];c[@"max_conversation_duration_sec"]=@(maxSeconds);
        [self send:c];[self receive];
        __weak GskinPhonic *weak=self;
        self.timer=[NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer*t){
            GskinPhonic *p=weak;if(!p||g!=p.generation||!p.live){[t invalidate];return;}
            double elapsed=-p.started.timeIntervalSinceNow;
            if(elapsed>=maxSeconds){p.closeCause=@"duration_limit";[p stop:YES reason:nil];}
            else if(!p.ready&&elapsed>12){[p stop:YES reason:@"Phonic reageert niet."]; }
            else if(!p.remote&&!p.routeRefreshQueued)[p refreshAudioRoute]; // local 1s fallback for device-change notification loss
            [p syncDailyUsage:NO];[p checkExactZeroCapture];[p updateIdleListenTimer]; // resume the normal eight-second limit after explicit screen sharing
        }];
        };
        if(self.remote)open();else [self waitForCapture:g until:NSProcessInfo.processInfo.systemUptime+1.5 then:open];
        };
        if(self.remote)readyForAudio(YES);else [self waitForWakeRelease:g until:NSProcessInfo.processInfo.systemUptime+3 completion:readyForAudio];
    };
    if(self.remote)connect(YES);else [self micPermission:connect];
}
- (void)stop:(BOOL)rearm reason:(NSString *)reason {
    if(self.fish){NSUInteger billed=[self.fish finishAt:NSProcessInfo.processInfo.systemUptime];BOOL restore=self.fishRearm&&rearm; ++self.generation;self.live=NO;self.ready=NO;self.connecting=NO;self.userSpeaking=NO;self.awaitingReply=NO;self.ending=NO;[self.idleListenTimer invalidate];self.idleListenTimer=nil;[self.timer invalidate];self.timer=nil;[self.sender close];self.sender=nil;NSURLSessionWebSocketTask *socket=self.socket;self.socket=nil;[socket cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];[self.session finishTasksAndInvalidate];self.session=nil;[self stopAudio];self.fish=nil;self.fishRearm=NO;self.armed=restore;self.state=@"idle";focus_fish_event(reason.length?"error":"ended",(unsigned)billed);if(restore)[self beginWake];return;}

    if(self.calibrating){self.armed=rearm&&self.armed;[self finishCalibration:@"Kalibratie gestopt."];return;}
    [self syncDailyUsage:YES];
    BOOL wasLive=self.live,engineRunning=self.engine.isRunning;NSString*cause=safeCloseCause(reason,self.closeCause);
    BOOL partialTurn=!self.remote&&self.ready&&(self.userSpeaking||([self localSpeechRecently]&&!self.awaitingReply));
    BOOL unfinished=(!self.remote||self.workLive)&&!self.offerQuestion&&self.ready&&!self.screenHandoff&&(self.userSpeaking||[self localSpeechRecently]||(self.awaitingReply&&!self.sayWelcomeAwaiting&&(self.workLive?self.workProviderTurns:atomic_load(&callProviderTurns))>0)||self.pendingTools.count>0);
    BOOL unfinishedTask=self.pendingTools.count>0;
    if(self.screenHandoff&&self.ending&&!reason.length)cause=@"tool_handoff";
    double now=NSProcessInfo.processInfo.systemUptime;
    double connected=self.billingOpened?fmax(0,now-self.billingOpened):0;
    double saved=self.billingDiscount+(self.billingSilenceSince?silenceDiscount(now-self.billingSilenceSince):0);
    if(self.dictating){self.armed=NO;[self finishDictation:nil];}
    NSString *finishedAccount=self.activeAccount?:@"";self.activeAccount=nil;
    ++self.generation;self.live=NO;self.ready=NO;self.connecting=NO;self.ending=NO;self.userSpeaking=NO;self.awaitingReply=NO;[self updateIdleListenTimer];
    [self.timer invalidate];self.timer=nil;
    atomic_fetch_add(&nativeConnectionEpoch,1);self.sayWelcomePending=NO;self.sayWelcomeAwaiting=NO;[self.sender close];self.sender=nil;
    NSURLSessionWebSocketTask *socket=self.socket;self.socket=nil;
    [socket cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
    [self.session finishTasksAndInvalidate];self.session=nil;self.pendingTools=nil;
    self.screenOpeningTool=nil;self.screenHandoff=nil;focus_screen_stop();
    [self stopAudio];
    if(self.reserved>0&&self.budgetKey.length) {
        NSInteger billed=MIN(self.reserved,MAX(0,(NSInteger)ceil(-self.started.timeIntervalSinceNow)));
        [NSUserDefaults.standardUserDefaults setInteger:self.usedBefore+billed forKey:self.budgetKey];
        NSString *setup=usageAdjustmentKey(self.budgetKey,@"unconnected"),*discount=usageAdjustmentKey(self.budgetKey,@"silence-discount");
        double setupSeconds=fmax(0,billed-connected);
        [NSUserDefaults.standardUserDefaults setDouble:[NSUserDefaults.standardUserDefaults doubleForKey:setup]+setupSeconds forKey:setup];
        [NSUserDefaults.standardUserDefaults setDouble:[NSUserDefaults.standardUserDefaults doubleForKey:discount]+fmin(saved,connected) forKey:discount];
    }
    self.reserved=0;self.budgetKey=nil;self.started=nil;self.meterWall=nil;self.meterTick=0;self.billingOpened=0;self.billingDiscount=0;self.billingSilenceSince=0;
    if(!rearm)self.armed=NO;
    if(wasLive){NSMutableDictionary *event=[@{@"type":@"ended",@"account":finishedAccount,@"remote":@(self.remote),@"message":reason?:@"",@"cause":cause} mutableCopy];if(!self.remote){event[@"audio_metrics"]=callAudioMetrics(engineRunning);event[@"partial_turn"]=@(partialTurn);event[@"unfinished_turn"]=@(unfinished);event[@"callback_call"]=@(self.callbackCall);event[@"callback_resumed"]=@(self.callbackResumed);event[@"unfinished_task"]=@(unfinishedTask);}else if(self.workLive){event[@"unfinished_turn"]=@(unfinished);event[@"unfinished_task"]=@(unfinishedTask);event[@"work_audio_metrics"]=@{@"frames":@(self.workCaptureFrames),@"voice":@(self.workVoiceFrames),@"turns":@(self.workProviderTurns),@"peak_db":@(callDbBucket(self.workMicPeak)),@"capture_age_ms":@(self.lastCaptureAt?(int)fmin(300000.,fmax(0.,100.*round((now-self.lastCaptureAt)*10.))):300000)};}[self emitWorkEvent:event];}
    self.offerQuestion=NO;self.offerSent=NO;self.offerPending=0;self.closeCause=nil;
    [self setPhase:reason.length?@"error":@"idle" message:reason];
    self.remote=NO;self.callbackCall=NO;self.workLive=NO;self.workLiveId=0;self.workAnswerAllowed=NO;self.remoteVoiceRun=0;self.workSayId=nil;self.workSayText=nil;self.workSayName=nil;self.workSayInFlight=NO;self.workAudioSeen=NO;
    if(rearm&&self.armed) {
        // Never retry the paid call itself. Keep the error visible but resume
        // only local, permission-checked wake listening, like after hangup.
        NSUInteger g=self.generation;__weak GskinPhonic *weak=self;
        NSTimeInterval delay=reason.length?2.0:1.0;
        self.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:delay repeats:NO block:^(NSTimer*t){
            GskinPhonic*p=weak;if(p&&wakeRetryCurrent(g,p.generation,p.armed,p.live,p.connecting))[p beginWake];
        }];
    }
}
// Local, user-triggered calibration through the identical native capture and
// output route. No WebSocket, no provider call, no persisted audio.
- (void)calibrate {
    if(self.live||self.connecting||self.dictating||self.calibrating)return;
    ++self.generation;[self stopAudio];self.calibrating=YES;self.remote=NO;
    calibrationState=@"running";calibrationMessage=@"Kalibreert lokaal. Blijf even stil.";
    calibrationDelay=0;calibrationAttenuation=0;calibrationFrames=0;
    NSUInteger g=self.generation;[self setPhase:@"idle" message:@"Lokale echokalibratie actief."];
    [self micPermission:^(BOOL ok){
        if(!self.calibrating||g!=self.generation)return;
        [self waitForWakeRelease:g until:NSProcessInfo.processInfo.systemUptime+3 completion:^(BOOL released){
        if(!released||!ok||![self startAudio]||!self.softwareAEC){[self finishCalibration:@"Kalibratie kon de microfoon of uitvoer niet starten."];return;}
        focus_aec_begin_calibration(self.softwareAEC);
        [self waitForCalibrationCapture:g until:NSProcessInfo.processInfo.systemUptime+1.5];
        }];
    }];
}
- (void)waitForCalibrationCapture:(NSUInteger)generation until:(NSTimeInterval)deadline {
    if(!self.calibrating||self.generation!=generation)return;
    if(!atomic_load(&localCaptureFrames)){
        if(NSProcessInfo.processInfo.systemUptime>=deadline){[self finishCalibration:@"De microfoon leverde geen audio."];return;}
        __weak GskinPhonic*weak=self;dispatch_after(dispatch_time(DISPATCH_TIME_NOW,25*NSEC_PER_MSEC),dispatch_get_main_queue(),^{[weak waitForCalibrationCapture:generation until:deadline];});return;
    }
    AVAudioFormat*fmt=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];
    const AVAudioFrameCount frames=24000*6;AVAudioPCMBuffer*b=[[AVAudioPCMBuffer alloc]initWithPCMFormat:fmt frameCapacity:frames];b.frameLength=frames;
    // Quiet deterministic broadband noise with fade-in/out and a natural
    // low-pass spectral tilt; not speech or a persistent audio recording.
    uint32_t rng=563;double smooth=0,slow=0;
    for(AVAudioFrameCount i=0;i<frames;i++){rng=rng*1664525u+1013904223u;double white=((int32_t)(rng>>16)-32768)/32768.0;smooth=.84*smooth+.16*white;slow=.72*slow+.28*smooth;double level=MIN(1.0,MIN(i/2400.0,(frames-1-i)/2400.0));b.floatChannelData[0][i]=(float)(.40*level*slow);}
    [self.player scheduleBuffer:b atTime:nil options:0 completionHandler:nil];[self.player play];
    __weak GskinPhonic*weak=self;double wait=8.0+MIN(3.0,MAX(0,self.playbackEngine.outputNode.presentationLatency));
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(wait*NSEC_PER_SEC)),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.calibrating&&p.generation==generation)[p finishCalibration:nil];});
}
- (void)finishCalibration:(NSString*)error {
    if(!self.calibrating)return;
    FocusAECCalibration result=focus_aec_finish_calibration(self.softwareAEC);
    calibrationDelay=result.delay_ms;calibrationAttenuation=result.attenuation_db;calibrationFrames=result.matched_frames;
    if(error.length){calibrationState=@"failed";calibrationMessage=error;}
    else if(result.usable){self.keepTrainedAEC=YES;calibrationState=@"ready";calibrationMessage=[NSString stringWithFormat:@"Gekalibreerd: %d ms klokverschil, %.1f dB demping, %.0f%% overeenkomst. Test nu een gesprek.",result.clock_offset_ms,result.attenuation_db,result.correlation*100];}
    else{calibrationState=@"failed";calibrationMessage=[NSString stringWithFormat:@"Geen bruikbaar echoprofiel (%u meetframes, %.1f dB demping, %.0f%% overeenkomst).",result.matched_frames,result.attenuation_db,result.correlation*100];}
    self.calibrating=NO;++self.generation;[self stopAudio];
    if(self.armed)[self beginWake];else [self setPhase:@"idle" message:nil];
}
- (void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task willPerformHTTPRedirection:(NSHTTPURLResponse*)response newRequest:(NSURLRequest*)request completionHandler:(void (^)(NSURLRequest*))completionHandler {
    completionHandler(nil);
}
@end

static GskinPhonic *phonic;
static BOOL rearmAfterSleep=NO;
static GskinPhonic *instance(void) {
    if(!phonic){phonic=[GskinPhonic new];
        [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification*n){rearmAfterSleep=phonic.armed;[phonic stop:NO reason:nil];}];
        [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification*n){if(rearmAfterSleep){rearmAfterSleep=NO;[phonic arm:YES];}}];
    }return phonic;
}
// User-triggered, short local test through the same independent default-output
// graph. No microphone, provider, cloud request or system setting change.
int gskin_phonic_test_output(void){
    __block int result=0;
    void (^test)(void)=^{
        static AVAudioEngine *testEngine;static AVAudioPlayerNode *testPlayer;
        if(instance().live||instance().dictating||instance().calibrating||localVoiceTest||testEngine.isRunning){result=2;return;}
        AudioDeviceID device=defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice);
        AVAudioEngine *e=[AVAudioEngine new];AVAudioPlayerNode *player=[AVAudioPlayerNode new];
        if(!bindDevice(e.outputNode,device))return;
        AVAudioFormat *format=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];
        AVAudioPCMBuffer *buffer=[[AVAudioPCMBuffer alloc]initWithPCMFormat:format frameCapacity:9600];buffer.frameLength=9600;
        // Gentle faded test tone, -18 dBFS, 0.4 seconds, not a greeting.
        for(int j=0;j<9600;j++){double envelope=MIN(1.0,MIN(j/720.0,(9599-j)/720.0));buffer.floatChannelData[0][j]=(float)(.125*envelope*sin(2*M_PI*520*j/24000.0));}
        [e attachNode:player];[e connect:player to:e.mainMixerNode format:format];NSError *error=nil;
        [e prepare];if(![e startAndReturnError:&error]||nodeDevice(e.outputNode)!=device){[e stop];return;}
        testEngine=e;testPlayer=player;result=1;
        [player scheduleBuffer:buffer completionCallbackType:AVAudioPlayerNodeCompletionDataPlayedBack completionHandler:^(AVAudioPlayerNodeCompletionCallbackType type){onMain(^{if(testEngine==e){[testPlayer stop];[testEngine stop];testPlayer=nil;testEngine=nil;}});}];[player play];
        // Also bound the test if a remote/AirPlay device never calls back.
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,4*NSEC_PER_SEC),dispatch_get_main_queue(),^{if(testEngine==e){[testPlayer stop];[testEngine stop];testPlayer=nil;testEngine=nil;}});
    };if(NSThread.isMainThread)test();else dispatch_sync(dispatch_get_main_queue(),test);return result;
}
// No provider call here: only play already received voice-preview PCM.
static AVAudioEngine *voicePreviewEngine;
static AVAudioPlayerNode *voicePreviewPlayer;
static void finishVoicePreview(AVAudioEngine *expected){
    if(!voicePreviewEngine||(expected&&voicePreviewEngine!=expected))return;
    [voicePreviewPlayer stop];[voicePreviewEngine stop];voicePreviewPlayer=nil;voicePreviewEngine=nil;localVoiceTest=NO;
    GskinPhonic *p=instance();if(p.armed&&!p.live)[p beginWake];
}
void gskin_phonic_test_voice_stop(void){void (^stop)(void)=^{finishVoicePreview(nil);};if(NSThread.isMainThread)stop();else dispatch_sync(dispatch_get_main_queue(),stop);}
int gskin_phonic_test_voice_active(void){
    __block int active=0;void (^read)(void)=^{active=localVoiceTest?1:0;};
    if(NSThread.isMainThread)read();else dispatch_sync(dispatch_get_main_queue(),read);return active;
}
int gskin_phonic_test_voice(const uint8_t *pcm,size_t length){
    if(!pcm||!length||length>24000*2*8||length%2)return 0;
    NSData *data=[NSData dataWithBytes:pcm length:length];__block int result=0;
    void (^play)(void)=^{
        GskinPhonic*p=instance();if(p.live||p.connecting||p.dictating||p.calibrating||localVoiceTest)return;
        double peak=0;AVAudioPCMBuffer*b=phonicPCMBuffer(data,&peak);if(!b||!audiblePCM(peak))return;
        AudioDeviceID device=defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice);
        AVAudioEngine *e=[AVAudioEngine new];AVAudioPlayerNode *player=[AVAudioPlayerNode new];
        if(!bindDevice(e.outputNode,device))return;
        [e attachNode:player];[e connect:player to:e.mainMixerNode format:b.format];
        NSError *err=nil;[e prepare];if(![e startAndReturnError:&err]||nodeDevice(e.outputNode)!=device){[e stop];return;}
        localVoiceTest=YES;[p stopAudio];voicePreviewEngine=e;voicePreviewPlayer=player;result=1;
        void (^finish)(void)=^{finishVoicePreview(e);};
        [player scheduleBuffer:b completionCallbackType:AVAudioPlayerNodeCompletionDataPlayedBack completionHandler:^(AVAudioPlayerNodeCompletionCallbackType type){onMain(finish);}];
        [player play];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)((b.frameLength/24000.0+4)*NSEC_PER_SEC)),dispatch_get_main_queue(),finish);
    };if(NSThread.isMainThread)play();else dispatch_sync(dispatch_get_main_queue(),play);return result;
}
int gskin_phonic_calibrating(void){__block int result=0;void(^read)(void)=^{result=instance().calibrating?1:0;};if(NSThread.isMainThread)read();else dispatch_sync(dispatch_get_main_queue(),read);return result;}
int gskin_phonic_calibrate(void){__block int result=0;void(^start)(void)=^{GskinPhonic*p=instance();if(p.live||p.connecting||p.dictating||p.calibrating||localVoiceTest){result=2;return;}[p calibrate];result=1;};if(NSThread.isMainThread)start();else dispatch_sync(dispatch_get_main_queue(),start);return result;}
void gskin_brein_dictation(int start){onMain(^{[instance() dictate:start!=0];});}
void gskin_phonic_wake(int enabled){onMain(^{if(!enabled)rearmAfterSleep=NO;[instance() arm:enabled!=0];});}
static void start_phonic(const char *key,const char *config,const char *account,int limit,int resetDay,BOOL remote,BOOL work,uint64_t workId){
    NSString*k=key?@(key):@"";NSData*d=config?[@(config) dataUsingEncoding:NSUTF8StringEncoding]:nil;NSString*a=account?@(account):@"";
    NSDictionary*c=d?[NSJSONSerialization JSONObjectWithData:d options:0 error:nil]:nil;
    if(!k.length||!a.length||![c isKindOfClass:NSDictionary.class])return;
    BOOL offer=[c[@"focus_notification_offer"] boolValue],wakeWanted=[c[@"focus_rearm_wake"] boolValue],sayWelcome=[c[@"focus_live_say_welcome"] boolValue],callback=!remote&&[c[@"focus_live_callback"] boolValue];NSMutableDictionary*provider=[c mutableCopy];[provider removeObjectForKey:@"focus_notification_offer"];[provider removeObjectForKey:@"focus_rearm_wake"];[provider removeObjectForKey:@"focus_live_say_welcome"];[provider removeObjectForKey:@"focus_live_callback"];
    BOOL wakeTriggered=!remote&&[c[@"focus_wake_trigger"] boolValue];
    [provider removeObjectForKey:@"focus_wake_trigger"];
    onMain(^{if((offer&&!focus_phonic_offer_allowed())||(callback&&!focus_phonic_callback_allowed())){emit(@{@"type":@"state",@"state":@"idle",@"active":@NO,@"armed":@(instance().armed)});return;}GskinPhonic*p=instance();if(p.fish){return;}if(work&&(p.live||p.dictating||p.calibrating)){emit(@{@"type":@"state",@"state":@"error",@"active":@NO,@"remote":@YES,@"remote_id":@(workId),@"cause":@"local_busy"});return;}if(!p.live&&!p.dictating&&!p.calibrating)p.wakeTriggered=wakeTriggered;p.callbackCall=callback;p.callbackResumed=NO;[p setWorkLive:work];[p setWorkLiveId:workId];[p setWorkAnswerAllowed:work];[p setRemoteVoiceRun:0];[p setWorkSayId:nil];[p setWorkSayText:nil];[p setWorkSayInFlight:NO];[p setWorkAudioSeen:NO];[p start:k config:provider account:a limit:limit resetDay:resetDay remote:remote offer:offer wakeWanted:wakeWanted sayWelcome:sayWelcome];});
}
void gskin_fish_start(const char*token,const char*voice,unsigned duration,int samStyle){NSString*t=token?@(token):@"",*v=voice?@(voice):@"";onMain(^{[instance() startFish:t voice:v duration:duration samStyle:samStyle!=0];});}
void gskin_fish_stop(void){onMain(^{if(instance().fish)[instance() stop:YES reason:nil];});}
void gskin_phonic_start(const char *key,const char *config,const char *account,int limit,int resetDay){start_phonic(key,config,account,limit,resetDay,NO,NO,0);}
void gskin_phonic_remote_start(const char *key,const char *config,const char *account,int limit,int resetDay){start_phonic(key,config,account,limit,resetDay,YES,NO,0);}
void gskin_phonic_work_live_start(const char *key,const char *config,const char *account,int limit,int resetDay,uint64_t workId){start_phonic(key,config,account,limit,resetDay,YES,YES,workId);}
void gskin_phonic_remote_audio(const char *encoded){
    if(!encoded)return;NSString *audio=@(encoded);
    if(audio.length!=856)return; // 640 bytes mono PCM16, 20 ms at 16 kHz.
    NSData *pcm=[[NSData alloc]initWithBase64EncodedString:audio options:0];if(pcm.length!=640)return;
    uint64_t epoch=atomic_load(&nativeConnectionEpoch);
    static _Atomic int pending=0;
    if(atomic_fetch_add(&pending,1)>=8){atomic_fetch_sub(&pending,1);return;}
    onMain(^{atomic_fetch_sub(&pending,1);if(epoch!=atomic_load(&nativeConnectionEpoch))return;GskinPhonic*p=instance();if(p.remote&&p.live&&p.ready&&!p.ending){
        if(p.workLive){
            // Same silence safety veto as the local mic: real speech must not
            // be cut off. Never access or play the Mac microphone/speaker.
            int16_t samples[320];memcpy(samples,pcm.bytes,640);
            double peak=0;for(int i=0;i<320;i++)peak=fmax(peak,fabs((double)samples[i])/32768.);p.workMicPeak=fmax(p.workMicPeak,peak);p.workCaptureFrames++;p.lastCaptureAt=NSProcessInfo.processInfo.systemUptime;
            unsigned run=p.remoteVoiceRun;if(localSpeechEvidence(samples,.001,&run)){p.lastLocalVoiceAt=p.lastCaptureAt;p.workVoiceFrames++;}p.remoteVoiceRun=run;
            if(p.screenHandoff)return;
        }
        [p sendPCM:pcm];
    }});
}
void gskin_phonic_forget_screen(void){onMain(^{focus_screen_forget();});}
void gskin_phonic_stop(int rearm){onMain(^{if(!rearm)rearmAfterSleep=NO;[instance() stop:rearm!=0 reason:nil];});}
void gskin_phonic_tool(const char *payload){
    NSString*s=payload?@(payload):@"";NSDictionary*j=[NSJSONSerialization JSONObjectWithData:[s dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    if([j isKindOfClass:NSDictionary.class]){uint64_t epoch=atomic_load(&nativeConnectionEpoch);onMain(^{if(epoch==atomic_load(&nativeConnectionEpoch))[instance() toolOutput:j];});}
}
int gskin_phonic_used_seconds(const char *account,int resetDay){return (int)used(account?@(account):@"",resetDay);}
// A completed short HTTP example has no open conversational line. Estimate
// its audio duration separately; the official provider balance remains leading.
void gskin_phonic_record_preview_seconds(const char *account,int seconds){
    if(!account||seconds<=0||seconds>8)return;
    NSString *id=@(account);void(^record)(void)=^{
        NSDate*now=NSDate.date;NSString *key=dayKey(id,now);NSUserDefaults *defaults=NSUserDefaults.standardUserDefaults;
        // A separate key prevents a later live-session reservation from overwriting preview use.
        NSString *preview=usageAdjustmentKey(key,@"preview");[defaults setDouble:[defaults doubleForKey:preview]+seconds forKey:preview];
        meterRecord(id,[now dateByAddingTimeInterval:-seconds],seconds,seconds,YES);
    };if(NSThread.isMainThread)record();else dispatch_sync(dispatch_get_main_queue(),record);
}

// Native UI reads the estimated bill and real open-line time separately.
// An active reservation is not presented as already-spent minutes.
void gskin_phonic_usage(const char *account,int resetDay,double *connected,double *estimated){
    NSString *id=account?@(account):@"";
    void (^read)(void)=^{
        GskinPhonic*p=instance();double total=used(id,resetDay);
        double unconnected=usageAdjustments(id,resetDay,@"unconnected"),discount=usageAdjustments(id,resetDay,@"silence-discount");
        if(p.live&&p.reserved>0&&[p.activeAccount isEqual:id]){
            double now=NSProcessInfo.processInfo.systemUptime;
            double actual=p.billingOpened?fmax(0,now-p.billingOpened):0;
            total=total-p.reserved+fmin(actual,p.reserved);
            discount+=p.billingDiscount+(p.billingSilenceSince?silenceDiscount(now-p.billingSilenceSince):0);
        }
        double preview=usageAdjustments(id,resetDay,@"preview");
        double line=fmax(0,total-unconnected-preview);if(connected)*connected=line;
        if(estimated)*estimated=fmax(0,line-discount)+preview;
    };if(NSThread.isMainThread)read();else dispatch_sync(dispatch_get_main_queue(),read);
}
int gskin_phonic_automatic_budget_permitted(const char*account){return account&&!meterPaused(@(account),NSDate.date);}
void gskin_phonic_set_meter_limit(const char*account,int limit){if(account)meterNoteLimit(@(account),limit);}
void gskin_phonic_set_daily_policy(const char*account,int enabled){if(account)[NSUserDefaults.standardUserDefaults setBool:enabled!=0 forKey:meterPolicyKey(@(account))];}
int gskin_phonic_topup_seconds(const char*account,int reset){return account?(int)[topupSummary(topupEntries(@(account)),NSDate.date,reset)[@"seconds"] integerValue]:0;}
int gskin_phonic_register_topup(const char*account,const char*requestID,int cents,int reset){
    if(!account||!requestID||cents<1||cents>50000||reset<1||reset>31)return 0;
    NSString*owner=@(account),*rid=@(requestID);__block int result=0;
    void(^write)(void)=^{
        NSArray*old=topupEntries(owner);for(NSDictionary*r in old)if([r[@"id"] isEqual:rid]){result=[r[@"cents"] integerValue]==cents&&[r[@"reset"] integerValue]==reset?2:3;return;}
        NSDate*now=NSDate.date;NSDictionary*summary=topupSummary(old,now,reset);
        if(old.count>=200||[summary[@"cents"] integerValue]+cents>100000){result=4;return;}
        NSDictionary*entry=@{@"id":rid,@"cents":@(cents),@"reset":@(reset),@"cycle":@(cycleStart(now,reset).timeIntervalSince1970),@"start":@(meterDayStart(now).timeIntervalSince1970),@"days":@(allocationDays(now,cycleNext(now,reset)))};
        [NSUserDefaults.standardUserDefaults setObject:[old arrayByAddingObject:entry] forKey:topupKey(owner)];meterNoteReset(owner,reset);result=1;
    };if(NSThread.isMainThread)write();else dispatch_sync(dispatch_get_main_queue(),write);return result;
}
// One explicit, owner-authorized same-day import of proven post-ready
// samples strictly before the first meter measurement. Never touch month.
static int meterImportHistory(NSMutableDictionary*ledger,NSDate*now,uint64_t dayStart,uint64_t before,uint64_t samples,uint32_t calls,uint64_t first,uint64_t last){
    NSDate*start=meterDayStart(now);if((uint64_t)start.timeIntervalSince1970!=dayStart||before!=(uint64_t)[ledger[@"since"] doubleValue]||before<=dayStart+300||first<dayStart+300||last<first||last>=before||before>(uint64_t)now.timeIntervalSince1970||!samples||samples>26*3600*16000ull||!calls)return 0;
    NSMutableDictionary*days=[ledger[@"days"] mutableCopy];if(!days)return 0;NSString*key=meterDayID(start);NSMutableDictionary*d=days[key]?[days[key] mutableCopy]:[NSMutableDictionary new];
    if([d[@"history_imported"] boolValue])return 2;
    double minimum=samples/16000.;
    d[@"connected"]=@([d[@"connected"] doubleValue]+minimum);d[@"conservative"]=@([d[@"conservative"] doubleValue]+minimum);
    d[@"history_imported"]=@YES;d[@"history_minimum"]=@(minimum);d[@"history_first"]=@(first);d[@"history_last"]=@(last);d[@"history_calls"]=@(calls);
    days[key]=d;ledger[@"days"]=days;return 1;
}
int gskin_phonic_import_daily_history(const char*account,uint64_t dayStart,uint64_t before,uint64_t samples,uint32_t calls,uint64_t first,uint64_t last){
    if(!account)return 0;NSString*owner=@(account);__block int result=0;
    void(^write)(void)=^{
        NSDate*now=NSDate.date;NSMutableDictionary*ledger=meterLoad(owner,now);
        result=meterImportHistory(ledger,now,dayStart,before,samples,calls,first,last);
        if(result==1)[NSUserDefaults.standardUserDefaults setObject:ledger forKey:meterKey(owner)];
    };if(NSThread.isMainThread)write();else dispatch_sync(dispatch_get_main_queue(),write);return result;
}
static NSData*meterUsagePayload(NSDictionary*ledger,NSDictionary*topup,NSDate*now,int reset,BOOL enabled,BOOL paused){
    NSDate*start=meterDayStart(now);NSDictionary*day=ledger[@"days"][meterDayID(start)];
    return [NSJSONSerialization dataWithJSONObject:@{@"daily_connected_seconds":@(fmax(0,[day[@"connected"] doubleValue])),@"daily_day_start_epoch":@((uint64_t)start.timeIntervalSince1970),@"daily_coverage_since_epoch":@((uint64_t)[ledger[@"since"] doubleValue]),@"daily_historical_minimum_seconds":@(fmax(0,[day[@"history_minimum"] doubleValue])),@"daily_history_imported":@([day[@"history_imported"] boolValue]),@"daily_history_calls":@([day[@"history_calls"] integerValue]),@"daily_history_first_at":([day[@"history_imported"] boolValue]?(NSObject*)meterISO([NSDate dateWithTimeIntervalSince1970:[day[@"history_first"] doubleValue]]):NSNull.null),@"daily_history_last_at":([day[@"history_imported"] boolValue]?(NSObject*)meterISO([NSDate dateWithTimeIntervalSince1970:[day[@"history_last"] doubleValue]]):NSNull.null),@"daily_estimated_seconds":@(fmax(0,[day[@"estimated"] doubleValue])),@"daily_conservative_seconds":@(fmax(0,[day[@"conservative"] doubleValue])),@"daily_target_seconds":topup[@"target"],@"topup_registered_cents":topup[@"cents"],@"topup_registered_seconds":topup[@"seconds"],@"topup_next_reset_at":meterISO(cycleNext(now,reset)),@"daily_notice_id":([day[@"notice"] boolValue]?(NSObject*)meterDayID(start):NSNull.null),@"daily_silence_enabled":@(enabled),@"daily_auto_speech_paused":@(paused),@"daily_reset_at":meterISO(meterDayNext(start)),@"daily_usage_available_since":meterISO([NSDate dateWithTimeIntervalSince1970:[ledger[@"since"] doubleValue]]),@"usage_is_estimate":@YES} options:0 error:nil];
}
size_t gskin_phonic_daily_usage(const char*account,int reset,char*result,size_t capacity){
    if(!account||!result||capacity<2)return 0;NSString*id=@(account);__block NSData*data=nil;
    void(^read)(void)=^{
        GskinPhonic*p=instance();if([p.activeAccount isEqual:id])[p syncDailyUsage:YES];
        NSDate*now=NSDate.date;meterNoteReset(id,reset);NSMutableDictionary*topup=[topupSummary(topupEntries(id),now,reset) mutableCopy];NSMutableDictionary*ledger=meterLoad(id,now);topup[@"target"]=@(meterTargetWithLedger(id,now,ledger));
        [NSUserDefaults.standardUserDefaults setObject:ledger forKey:meterKey(id)];
        data=meterUsagePayload(ledger,topup,now,reset,meterPolicy(id),meterPaused(id,now));
    };if(NSThread.isMainThread)read();else dispatch_sync(dispatch_get_main_queue(),read);
    if(!data.length||data.length>=capacity)return 0;memcpy(result,data.bytes,data.length);result[data.length]=0;return data.length;
}
int gskin_phonic_verify_daily_meter(void){
    NSISO8601DateFormatter*f=[NSISO8601DateFormatter new];NSDate*before=[f dateFromString:@"2027-03-28T02:59:50Z"],*after=[f dateFromString:@"2027-03-28T03:00:10Z"];
    if(![meterISO(meterDayNext(meterDayStart(before))) isEqual:@"2027-03-28T03:00:00Z"]||![meterISO(meterDayStart(after)) isEqual:@"2027-03-28T03:00:00Z"])return 1;
    NSMutableDictionary*l=[@{@"since":@0,@"days":@{}} mutableCopy];meterAdd(l,before,20,10,NO);
    NSDictionary*a=l[@"days"][meterDayID(meterDayStart(before))],*b=l[@"days"][meterDayID(meterDayStart(after))];
    if(fabs([a[@"connected"] doubleValue]-10)>.001||fabs([a[@"estimated"] doubleValue]-10)>.001||fabs([b[@"connected"] doubleValue]-10)>.001||fabs([b[@"estimated"] doubleValue]-.5)>.001)return 2;
    meterAdd(l,after,5,5,YES);b=l[@"days"][meterDayID(meterDayStart(after))];if(fabs([b[@"estimated"] doubleValue]-5.5)>.001||fabs([b[@"connected"] doubleValue]-10)>.001||fabs([b[@"conservative"] doubleValue]-15)>.001)return 3;
    NSDate*fall=[f dateFromString:@"2027-10-31T03:59:59Z"];if(![meterISO(meterDayNext(meterDayStart(fall))) isEqual:@"2027-10-31T04:00:00Z"])return 4;
    NSMutableDictionary*notice=[@{@"since":@0,@"days":@{}} mutableCopy];
    if(meterAdd(notice,after,600,600,NO).count||meterAdd(notice,after,239,239,YES).count)return 5;
    NSArray*cross=meterAdd(notice,after,1,1,NO);if(cross.count!=1||![cross[0] isEqual:meterDayID(meterDayStart(after))])return 6;
    if(meterAdd(notice,after,30,30,NO).count)return 7;
    // Persisted ledger reload/next 05:00 cannot repeat the old day.
    NSMutableDictionary*restored=[notice mutableCopy];if(meterAdd(restored,after,1,1,NO).count)return 8;
    NSDate*next=meterDayNext(meterDayStart(after));if(meterAdd(restored,next,600,600,NO).count||meterAdd(restored,next,240,240,NO).count!=1)return 9;
    if(meterPausedFor(YES,839.9,840)||!meterPausedFor(YES,840,840)||meterPausedFor(NO,1000,840)||meterPausedFor(YES,840,900))return 10;
    NSDate*purchase=[f dateFromString:@"2027-01-29T10:00:00Z"];NSInteger reset=1,n=allocationDays(purchase,cycleNext(purchase,reset));
    NSDictionary*entry=@{@"cents":@1000,@"reset":@1,@"cycle":@(cycleStart(purchase,1).timeIntervalSince1970),@"start":@(meterDayStart(purchase).timeIntervalSince1970),@"days":@(n)};
    if(purchasedSeconds(1000)!=8571||n!=3)return 11;
    if([topupSummary(@[entry],purchase,1)[@"seconds"] integerValue]!=8571||[topupSummary(@[entry],cycleNext(purchase,1),1)[@"seconds"] integerValue]!=0)return 12;
    NSDate*histDay=meterDayStart(after),*histNow=[histDay dateByAddingTimeInterval:4000];uint64_t epoch=(uint64_t)histDay.timeIntervalSince1970,beforeEpoch=epoch+3000;
    NSMutableDictionary*h=[@{@"since":@(beforeEpoch),@"days":@{}} mutableCopy];
    if(meterImportHistory(h,histNow,epoch,beforeEpoch,32000,2,epoch+500,epoch+700)!=1||meterImportHistory(h,histNow,epoch,beforeEpoch,32000,2,epoch+500,epoch+700)!=2)return 13;
    NSDictionary*hh=h[@"days"][meterDayID(histDay)];if([hh[@"conservative"] doubleValue]!=2.0||[hh[@"history_minimum"] doubleValue]!=2.0||[hh[@"estimated"] doubleValue]!=0.)return 14;
    if(meterImportHistory(h,histNow,epoch,beforeEpoch+1,16000,1,epoch+500,epoch+700)!=0)return 15;
    NSData*payload=meterUsagePayload(h,@{@"target":@840,@"cents":@0,@"seconds":@0},histNow,1,YES,NO);
    NSDictionary*decoded=payload?[NSJSONSerialization JSONObjectWithData:payload options:0 error:nil]:nil;
    if(!decoded||payload.length>=2048||[decoded[@"daily_historical_minimum_seconds"] doubleValue]!=2.0||![decoded[@"daily_history_imported"] boolValue]||[decoded[@"daily_target_seconds"] integerValue]!=840||![decoded[@"daily_silence_enabled"] boolValue]||[decoded[@"daily_auto_speech_paused"] boolValue])return 16;
    NSDate*jan=[f dateFromString:@"2027-01-01T04:00:00Z"],*jan2=[f dateFromString:@"2027-01-02T04:00:00Z"],*feb=[f dateFromString:@"2027-02-01T04:00:00Z"];
    if(remainingBudgetDays(jan,1)!=31||remainingBudgetDays(jan2,1)!=30||remainingBudgetDays(feb,1)!=28)return 17;
    if(dynamicTarget(400,0,0,31)!=774||dynamicTarget(400,0,480,30)!=784||dynamicTarget(400,0,1200,30)!=760||dynamicTarget(400,8571,480,30)!=1069||dynamicTarget(400,0,25000,0)!=0)return 18;
    if(remainingBudgetDays([f dateFromString:@"2027-01-01T01:00:00Z"],1)!=31||remainingBudgetDays(after,1)!=4)return 19;
    NSMutableDictionary*alloc=[NSMutableDictionary new];
    if(frozenPrior(alloc,jan2,1,^double{return 480;})!=480||frozenPrior(alloc,[jan2 dateByAddingTimeInterval:3600],1,^double{return 900;})!=480||frozenPrior(alloc,meterDayNext(jan2),1,^double{return 1200;})!=1200||frozenPrior(alloc,feb,1,^double{return 0;})!=0)return 20;
    return 0;
}
void gskin_phonic_meter(double *rms,double *peak){if(rms)*rms=atomic_load(&meterRMS);if(peak)*peak=atomic_load(&meterPeak);}

// Copy only non-sensitive device labels and peak values; no recording or I/O.
size_t gskin_phonic_audio_diagnostics(char *result,size_t capacity){
    if(!result||capacity<2)return 0;__block NSData *data=nil;
    void (^read)(void)=^{
        data=[NSJSONSerialization dataWithJSONObject:@{
            @"calibration_state":calibrationState?:@"idle",@"calibration_message":calibrationMessage?:@"",@"calibration_delay_ms":@(calibrationDelay),@"calibration_attenuation_db":@(calibrationAttenuation),@"calibration_frames":@(calibrationFrames),
            @"default_output":audioDeviceName(defaultAudioDevice(kAudioHardwarePropertyDefaultOutputDevice)),
            @"default_input":audioDeviceName(defaultAudioDevice(kAudioHardwarePropertyDefaultInputDevice)),
            @"last_output":lastLocalOutput?:@"Nog niet gestart",@"last_input":lastLocalInput?:@"Nog niet gestart",@"last_default_output":lastDefaultOutput?:@"Nog niet gestart",
            @"received_frames":@(atomic_load(&lastReceivedFrames)),@"mixer_frames":@(atomic_load(&lastMixerFrames)),@"send_queue_peak":@(atomic_load(&lastSendQueuePeak)),@"send_completion_max_ms":@(atomic_load(&lastSendCompletionMs)),@"send_packets":@(atomic_load(&lastSendPackets)),@"send_batch_packets":@(atomic_load(&lastSendBatchPackets)),@"send_queue_overflows":@(atomic_load(&lastSendQueueOverflows)),
            @"mic_frames":@(atomic_load(&lastMicFrames)),@"sent_frames":@(atomic_load(&lastSentFrames)),@"muted_frames":@(atomic_load(&lastMutedFrames)),@"user_turns":@(atomic_load(&lastUserTurns)),@"audible_frames":@(atomic_load(&lastAudibleFrames)),@"quiet_frames":@(atomic_load(&lastQuietFrames)),@"mic_peak_db":@(20*log10(fmax(atomic_load(&lastMicPeak),1e-8))),@"echo_mode":lastEchoMode?:@"Nog niet gestart",@"reference_frames":@(atomic_load(&lastReferenceFrames)),@"aec_frames":@(atomic_load(&lastAECFrames)),@"clean_peak_db":@(20*log10(fmax(atomic_load(&lastCleanPeak),1e-8))),@"echo_delay_ms":@(atomic_load(&lastEchoDelayMs)),@"echo_only_frames":@(atomic_load(&lastEchoOnlyFrames)),@"echo_gain_correction":@(atomic_load(&lastLiveGain)),@"echo_gain_max":@(atomic_load(&lastMaxGain)),@"echo_stream_locked":@(atomic_load(&lastStreamLocked)),@"playback_gaps":@(atomic_load(&lastPlaybackGaps)),@"max_playback_gap_ms":@(atomic_load(&lastPlaybackGapMs)),@"noise_gate_frames":@(atomic_load(&lastNoiseGateFrames)),@"denoise_active":@(atomic_load(&lastDenoiseActive)),@"output_denoise_active":@(atomic_load(&lastOutputDenoiseActive)),@"output_denoise_frames":@(atomic_load(&lastOutputDenoiseFrames)),@"noise_gate_gain":@(atomic_load(&lastNoiseGateGain)),@"noise_floor_db":@(atomic_load(&lastNoiseFloorDb)),@"idle_output_frames":@(atomic_load(&lastIdleOutputFrames)),@"confirmed_interrupts":@(atomic_load(&lastConfirmedInterrupts)),@"cancelled_inputs":@(atomic_load(&lastCancelledInputs)),
            @"received_peak_db":@(20*log10(fmax(atomic_load(&lastReceivedPeak),1e-8))),@"mixer_peak_db":@(20*log10(fmax(atomic_load(&lastMixerPeak),1e-8)))
        } options:0 error:nil];
    };if(NSThread.isMainThread)read();else dispatch_sync(dispatch_get_main_queue(),read);
    if(!data.length||data.length>=capacity)return 0;memcpy(result,data.bytes,data.length);result[data.length]=0;return data.length;
}
// Apple's offline render mode never opens the actual speaker or microphone.
// A known synthetic PCM buffer verifies decode, mono->stereo conversion and
// the same player/mixer chain without using Phonic or producing sound.
static BOOL verifyOfflinePCM(void){
    NSMutableData *d=[NSMutableData dataWithLength:2400*2];uint8_t *bytes=d.mutableBytes;
    for(int i=0;i<2400;i++){int16_t x=(int16_t)(sin(i*.1)*8192);bytes[i*2]=(uint8_t)x;bytes[i*2+1]=(uint8_t)((uint16_t)x>>8);}
    double peak=0;AVAudioPCMBuffer *source=phonicPCMBuffer(d,&peak);if(!source||peak<.2||peak>.3)return NO;
    AVAudioEngine *e=[AVAudioEngine new];AVAudioPlayerNode *p=[AVAudioPlayerNode new];[e attachNode:p];[e connect:p to:e.mainMixerNode format:source.format];
    AVAudioFormat *out=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:48000 channels:2];NSError *err=nil;
    if(![e enableManualRenderingMode:AVAudioEngineManualRenderingModeOffline format:out maximumFrameCount:1024 error:&err])return NO;
    if(![e startAndReturnError:&err])return NO;[p scheduleBuffer:source atTime:nil options:0 completionHandler:nil];[p play];
    AVAudioPCMBuffer *rendered=[[AVAudioPCMBuffer alloc]initWithPCMFormat:e.manualRenderingFormat frameCapacity:1024];double renderedPeak=0;
    for(int i=0;i<6;i++){
        AVAudioEngineManualRenderingStatus status=[e renderOffline:1024 toBuffer:rendered error:&err];if(status==AVAudioEngineManualRenderingStatusError){[p stop];[e stop];return NO;}
        if(rendered.floatChannelData)for(AVAudioFrameCount j=0;j<rendered.frameLength;j++)renderedPeak=fmax(renderedPeak,fabs(rendered.floatChannelData[0][j]));
    }[p stop];[e stop];[e disableManualRenderingMode];return renderedPeak>.05;
}
int gskin_phonic_verify_send_queue(void){
    if(20*phonicSendMaxUnits+40!=1000||callMsBucket(498.0)!=500||callMsBucket(400000)!=300000)return 9;
    NSMutableArray *q=[NSMutableArray new];NSMutableData *a=[NSMutableData dataWithLength:640],*b=[NSMutableData dataWithLength:640],*c=[NSMutableData dataWithLength:640];
    memset(a.mutableBytes,1,640);memset(b.mutableBytes,2,640);memset(c.mutableBytes,3,640);
    NSDictionary *control=@{@"type":@"tool_call_output"};
    if(!addPhonicSendUnit(q,a)||!addPhonicSendUnit(q,b)||!addPhonicSendUnit(q,control)||!addPhonicSendUnit(q,c))return 1;
    NSData*pair=takePhonicSendUnit(q);NSMutableData*expected=[a mutableCopy];[expected appendData:b];if(pair.length!=1280||![pair isEqual:expected])return 2;
    if(![takePhonicSendUnit(q) isEqual:control]||![takePhonicSendUnit(q) isEqual:c]||takePhonicSendUnit(q))return 3;
    for(NSUInteger i=0;i<phonicSendMaxUnits;i++)if(!addPhonicSendUnit(q,i%2?a:b))return 4;
    if(addPhonicSendUnit(q,c)||q.count!=phonicSendMaxUnits)return 5;
    NSUInteger total=0;while(q.count){NSData*chunk=takePhonicSendUnit(q);if(chunk.length>1280) return 6;total+=chunk.length;}
    if(total!=phonicSendMaxUnits*640||addPhonicSendUnit(q,[NSMutableData dataWithLength:1280]))return 7;
    // A closed sender accepts no further controls or audio. No real socket.
    FocusPhonicSender*sender=[[FocusPhonicSender alloc]initWithSocket:nil failure:nil];[sender close];if([sender enqueue:control]!=0||[sender enqueue:a]!=0)return 8;
    return 0;
}
@interface FocusGraphCleanupFixture : NSObject
@property NSMutableArray<NSString*> *trace;
@property NSString *label;
@property NSSet *nodes;
@property BOOL voiceOn;
@end
@implementation FocusGraphCleanupFixture
- (void)stop{[self.trace addObject:[self.label stringByAppendingString:@":stop"]];}
- (void)reset{[self.trace addObject:[self.label stringByAppendingString:@":reset"]];}
- (void)removeTapOnBus:(NSUInteger)bus{[self.trace addObject:[self.label stringByAppendingString:@":tap"]];}
- (NSSet*)attachedNodes{return self.nodes;}
- (void)disconnectNodeOutput:(id)node{[self.trace addObject:[self.label stringByAppendingString:@":disconnect"]];}
- (void)detachNode:(id)node{[self.trace addObject:[self.label stringByAppendingString:@":detach"]];self.nodes=[NSSet set];}
- (BOOL)isVoiceProcessingEnabled{return self.voiceOn;}
- (BOOL)setVoiceProcessingEnabled:(BOOL)enabled error:(NSError**)error{self.voiceOn=enabled;[self.trace addObject:[self.label stringByAppendingString:@":voice-off"]];return YES;}
@end
int gskin_phonic_verify_graph_cleanup(void){
    NSMutableArray *trace=[NSMutableArray new];
    FocusGraphCleanupFixture*(^mock)(NSString*)=^FocusGraphCleanupFixture*(NSString*label){FocusGraphCleanupFixture*x=[FocusGraphCleanupFixture new];x.trace=trace;x.label=label;return x;};
    FocusGraphCleanupFixture*engine=mock(@"graph"),*input=mock(@"input"),*mixer=mock(@"mix"),*player=mock(@"player");
    engine.nodes=[NSSet setWithObject:player];input.voiceOn=YES;
    releaseAudioGraph((AVAudioEngine*)engine,(AVAudioNode*)input,(AVAudioNode*)mixer,(AVAudioPlayerNode*)player,(AVAudioInputNode*)input);
    if(![trace isEqual:@[@"player:stop",@"graph:stop",@"input:tap",@"mix:tap",@"graph:disconnect",@"graph:detach",@"input:voice-off",@"graph:reset"]]||input.voiceOn||engine.nodes.count)return 1;
    // Untapped, failed setup graph: must stop/reset without looking up any
    // uninstalled/lazy input/output node (fake has no such getters).
    [trace removeAllObjects];releaseAudioGraph((AVAudioEngine*)engine,nil,nil,nil,nil);
    if(![trace isEqual:@[@"graph:stop",@"graph:reset"]])return 2;
    if(!zeroRecoveryCurrent(3,3,7,7,YES,NO,NO)||zeroRecoveryCurrent(3,4,7,7,YES,NO,NO)||zeroRecoveryCurrent(3,3,7,8,YES,NO,NO)||zeroRecoveryCurrent(3,3,7,7,NO,NO,NO)||zeroRecoveryCurrent(3,3,7,7,YES,YES,NO)||zeroRecoveryCurrent(3,3,7,7,YES,NO,YES))return 3;
    return 0;
}
int gskin_phonic_verify(void){
    if(callDbBucket(0)!=-160||callDbBucket(.01)!=-40||callDbBucket(1)!=0||callDbBucket(2)!=0)return 62;
    if(captureReadyForCall(YES,320,NO)||!captureReadyForCall(YES,320,YES)||!captureReadyForCall(NO,320,NO)||captureReadyForCall(YES,0,YES)||!zeroRecoveryAllowed(YES,NO,320,NO)||zeroRecoveryAllowed(YES,YES,320,NO)||zeroRecoveryAllowed(YES,NO,320,YES)||zeroRecoveryAllowed(NO,NO,320,NO))return 64;
    if(!captureReadyAfterRetry(NO,YES,320)||captureReadyAfterRetry(NO,NO,320)||captureReadyAfterRetry(NO,YES,0)||captureReadyAfterRetry(YES,YES,320))return 65;
    if(!keepCallForSpeech(NO,NO,YES,NO)||!keepCallForSpeech(YES,YES,NO,YES)||!keepCallForSpeech(YES,YES,YES,NO)||keepCallForSpeech(YES,NO,YES,YES)||keepCallForSpeech(YES,YES,NO,NO))return 63;
    if(!wakePhrase(@"Hey Sam")||!wakePhrase(@"Hé Sam")||wakePhrase(@"voorbeeld Sam")||wakePhrase(@"hey Samuel"))return 1;
    if(wakeRetryDelay(0)!=2||wakeRetryDelay(3)!=2||wakeRetryDelay(4)!=30||wakeRetryDelay(99)!=30||
        !wakeRetryCurrent(7,7,YES,NO,NO)||wakeRetryCurrent(7,8,YES,NO,NO)||
        wakeRetryCurrent(7,7,NO,NO,NO)||wakeRetryCurrent(7,7,YES,YES,NO)||wakeRetryCurrent(7,7,YES,NO,YES))return 52;
    if(!offerActuallyPlayed(YES,NO,NO,YES,YES,0)||offerActuallyPlayed(YES,YES,NO,YES,YES,0)||
        offerActuallyPlayed(YES,NO,YES,YES,YES,0)||offerActuallyPlayed(YES,NO,NO,YES,YES,1)||
        offerActuallyPlayed(YES,NO,NO,NO,YES,0)||offerActuallyPlayed(YES,NO,NO,YES,NO,0))return 56;
    if(![safeCloseCause(@"Phonic-verbinding gesloten.",nil) isEqual:@"transport"]||
        ![safeCloseCause(nil,@"idle_timeout") isEqual:@"idle_timeout"])return 57;
    FocusWakeCapture *wakeFixture=[FocusWakeCapture new];if(wakeFixture.accepting||wakeFixture.cancelled)return 53;[wakeFixture accept];if(!wakeFixture.accepting)return 54;[wakeFixture cancel];[wakeFixture accept];if(wakeFixture.accepting||!wakeFixture.cancelled)return 55;
    NSCalendar *cal=utcCalendar();NSDateComponents*p=[NSDateComponents new];
    p.year=2027;p.month=2;p.day=12;p.hour=12;NSDate*date=[cal dateFromComponents:p];
    NSDateComponents*start=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:cycleStart(date,31)];
    if(start.year!=2027||start.month!=1||start.day!=31)return 2;
    p.day=28;date=[cal dateFromComponents:p];start=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:cycleStart(date,31)];
    if(start.month!=2||start.day!=28)return 3;
    if(!verifyOfflinePCM())return 4;
    if(playbackDrainDue(1.3,1.0,.9,.20,YES)||!playbackDrainDue(1.5,1.0,.9,.20,YES)||playbackDrainDue(1.35,1.0,1.2,0,NO)||!playbackDrainDue(1.6,1.0,1.2,0,NO))return 5;
    double end=1.0, audibleEnd=0;
    for(int i=0;i<20;i++){end=extendPlayback(1+i*.02,end,.02);audibleEnd=updateAudibleDeadline(audibleEnd,end,audiblePCM(.12));}
    double greetingEnd=audibleEnd;
    for(int i=0;i<800;i++){end=extendPlayback(1.40+i*.02,end,.02);audibleEnd=updateAudibleDeadline(audibleEnd,end,audiblePCM(.00003));}
    if(fabs(greetingEnd-1.4)>.001||audibleEnd!=greetingEnd||end<17||!playbackDrainDue(2.0,audibleEnd,1.38,.05,NO))return 6;
    int16_t voiceFrame[320]={0};unsigned voiceRun=0;
    if(localSpeechEvidence(voiceFrame,.0007,&voiceRun))return 13;
    for(int i=0;i<320;i++)voiceFrame[i]=(int16_t)(650*sin(i*.045));
    if(!localSpeechEvidence(voiceFrame,.0007,&voiceRun))return 14;
    if(fabs(localIdleRemaining(20,19)-7)>.001||localIdleRemaining(28,20)!=0||localIdleRemaining(10,0)!=0)return 15;
    for(int i=0;i<320;i++)voiceFrame[i]=12;
    if(localSpeechEvidence(voiceFrame,.0007,&voiceRun)||voiceRun!=0)return 16;
    double rawFloor=.0007;unsigned rawRun=0;for(int i=0;i<320;i++)voiceFrame[i]=0;
    if(localRawVoice(voiceFrame,&rawFloor,&rawRun))return 58;
    for(int i=0;i<320;i++)voiceFrame[i]=(int16_t)(160*sin(i*.045));
    if(localRawVoice(voiceFrame,&rawFloor,&rawRun)||localRawVoice(voiceFrame,&rawFloor,&rawRun)||!localRawVoice(voiceFrame,&rawFloor,&rawRun))return 59;
    if(playedPrefix(1.,1.,480)!=0||playedPrefix(1.0125,1.,480)<299||playedPrefix(1.03,1.,480)!=480)return 60;
    AVAudioFormat *fmt=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];AVAudioPCMBuffer *test=[[AVAudioPCMBuffer alloc]initWithPCMFormat:fmt frameCapacity:480];test.frameLength=480;
    for(int i=0;i<480;i++)test.floatChannelData[0][i]=(float)i/480.;AVAudioPCMBuffer *suffix=unplayedSuffix(test,300);
    if(!suffix||suffix.frameLength!=180||fabs(suffix.floatChannelData[0][0]-test.floatChannelData[0][300])>.0001||unplayedSuffix(test,480)!=nil)return 61;
    if(idleListenSeconds!=8||!canIdleListen(YES,YES,NO,NO,NO,@"listening")||canIdleListen(YES,YES,NO,NO,YES,@"listening")||canIdleListen(YES,YES,NO,NO,NO,@"thinking")||canIdleListen(YES,YES,NO,NO,NO,@"speaking")||canIdleListen(NO,YES,NO,NO,NO,@"listening"))return 7;
    if(!focus_aec_verify())return 8;
    if(!focus_noise_gate_verify())return 11;
    if(!needsPlaybackBuffer(1,0)||needsPlaybackBuffer(1.02,1.14)||!needsPlaybackBuffer(1.15,1.14)||fabs(extendPlayback(1.02,1.14,.02)-1.16)>.00001)return 10;
    NSDictionary *job=@{@"type":@"internet_question",@"id":@"tool-1"};
    if(!toolResultMatches(@{@"type":@"form_question",@"id":@"form-1"},@"form-1",@42,42)||toolResultMatches(@{@"type":@"form_question",@"id":@"form-1"},@"form-1",nil,42)||!toolResultMatches(job,@"tool-1",@42,42)||toolResultMatches(job,@"tool-1",@41,42)||toolResultMatches(job,@"tool-1",nil,42)||toolResultMatches(job,@"tool-2",@42,42)||!toolResultMatches(@{@"type":@"local_tool",@"id":@"tool-2"},@"tool-2",nil,42)||toolResultMatches(nil,@"tool-1",@42,42))return 12;
    if(silenceDiscount(9)!=0||silenceDiscount(10)!=0||fabs(silenceDiscount(20)-9.5)>.00001)return 9;
    return 0;
}
