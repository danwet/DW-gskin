#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <Speech/Speech.h>
#import <stdatomic.h>
#import <math.h>

// All state and network callbacks are serialized on the main queue. The audio
// callback only converts/copies local PCM and never sends it directly.
extern void gskin_phonic_event(const char *);
static _Atomic double meterRMS = -160, meterPeak = -160;
static _Atomic int bufferedInput = 0;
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
        total+=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:dayKey(account,day)]);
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

@interface GskinPhonic : NSObject <NSURLSessionTaskDelegate>
@property BOOL armed,live,ready,ending,speechEnded,wakeStopped,connecting,dictating,remote;
@property(nonatomic,copy) NSString *activeAccount;
@property(nonatomic,copy) NSString *dictationText;
@property NSUInteger generation, playGeneration;
@property NSInteger pendingFrames, reserved, usedBefore, limitSeconds;
@property(nonatomic,strong) NSString *budgetKey;
@property(nonatomic,strong) NSDate *started;
@property(nonatomic,strong) AVAudioEngine *engine;
@property(nonatomic,strong) AVAudioPlayerNode *player;
@property(nonatomic,strong) SFSpeechRecognizer *recognizer;
@property(nonatomic,strong) SFSpeechAudioBufferRecognitionRequest *recognitionRequest;
@property(nonatomic,strong) SFSpeechRecognitionTask *recognitionTask;
@property(nonatomic,strong) NSURLSession *session;
@property(nonatomic,strong) NSURLSessionWebSocketTask *socket;
@property(nonatomic,strong) NSTimer *timer, *wakeTimer;
@property(nonatomic,strong) NSMutableSet<NSString*> *pendingTools;
@property(nonatomic,strong) NSMutableArray<NSString*> *sendQueue;
@property(nonatomic,strong) NSMutableData *micFrames;
@property BOOL echoEnabled;
@property BOOL sending;
@property NSInteger toolCount, wakeFailures;
@property(nonatomic,copy) NSString *state;
- (void)arm:(BOOL)enabled;
- (void)start:(NSString *)key config:(NSDictionary *)config account:(NSString *)account limit:(NSInteger)limit resetDay:(NSInteger)resetDay remote:(BOOL)remote;
- (void)stop:(BOOL)rearm reason:(NSString *)reason;
- (void)toolOutput:(NSDictionary *)output;
- (void)dictate:(BOOL)start;
@end

@implementation GskinPhonic
- (void)setPhase:(NSString*)phase message:(NSString*)message {
    if([self.state isEqualToString:phase] && !message.length) return;
    self.state=phase;
    emit(@{@"type":@"state",@"state":phase,@"message":message?:@"",
           @"active":@(self.live),@"armed":@(self.armed),@"remote":@(self.remote)});
}
- (void)stopAudio {
    [self.wakeTimer invalidate]; self.wakeTimer=nil;
    [self.recognitionRequest endAudio]; [self.recognitionTask cancel];
    self.recognitionRequest=nil; self.recognitionTask=nil; self.recognizer=nil;
    if(self.engine) {
        @try { [self.engine.inputNode removeTapOnBus:0]; } @catch(NSException *e) {}
        @try { if(self.player) [self.engine.mainMixerNode removeTapOnBus:0]; } @catch(NSException *e) {}
        [self.player stop]; [self.engine stop];
    }
    self.engine=nil; self.player=nil; self.micFrames=nil; self.pendingFrames=0; self.playGeneration++;
    atomic_store(&meterRMS,-160); atomic_store(&meterPeak,-160);
}
- (void)micPermission:(void(^)(BOOL))completion {
    AVAuthorizationStatus s=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if(s==AVAuthorizationStatusAuthorized) completion(YES);
    else if(s==AVAuthorizationStatusNotDetermined)
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted){onMain(^{completion(granted);});}];
    else completion(NO);
}
- (void)beginWake {
    if(!self.armed||self.live||self.connecting||self.dictating) return;
    [self stopAudio];
    NSUInteger g=++self.generation;
    self.recognizer=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"nl-NL"]];
    if(!self.recognizer.supportsOnDeviceRecognition) {
        [self setPhase:@"error" message:@"Lokale Nederlandse spraakherkenning is op deze Mac niet beschikbaar. Gebruik de gespreksknop."];
        self.armed=NO; return;
    }
    self.engine=[AVAudioEngine new];
    AVAudioInputNode* inNode=self.engine.inputNode;
    AVAudioFormat* format=[inNode outputFormatForBus:0];
    if(format.sampleRate<8000||format.channelCount==0){[self stopAudio];self.armed=NO;[self setPhase:@"error" message:@"Geen microfoon beschikbaar."];return;}
    SFSpeechAudioBufferRecognitionRequest* req=[SFSpeechAudioBufferRecognitionRequest new];
    // Fail closed: the wake stream must never reach an online recognizer.
    req.requiresOnDeviceRecognition=YES; req.shouldReportPartialResults=YES;
    req.contextualStrings=@[@"Hey Sam",@"Hé Sam"];
    self.recognitionRequest=req;
    __weak GskinPhonic *weak=self;
    self.recognitionTask=[self.recognizer recognitionTaskWithRequest:req resultHandler:^(SFSpeechRecognitionResult *r,NSError *error) {
        NSString *s=r.bestTranscription.formattedString;
        BOOL hit=s.length&&wakePhrase(s);
        onMain(^{
            GskinPhonic *p=weak;
            if(!p||g!=p.generation||!p.armed||p.live) return;
            if(hit) {
                ++p.generation; [p stopAudio]; p.wakeFailures=0; p.connecting=YES;
                [p setPhase:@"wake" message:nil];
                emit(@{@"type":@"wake"});
                // If the app cannot start a call, release the microphone and rearm.
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,8*NSEC_PER_SEC),dispatch_get_main_queue(),^{
                    if(p.connecting&&!p.live){p.connecting=NO; [p beginWake];}
                });
            } else if(error||r.isFinal) {
                if(r) p.wakeFailures=0; else p.wakeFailures++;
                ++p.generation; [p stopAudio];
                if(p.wakeFailures>=4){p.armed=NO;[p setPhase:@"error" message:@"Lokale wake-wordherkenning is gestopt. Probeer opnieuw in Agents."];return;}
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC),dispatch_get_main_queue(),^{if(p.armed&&!p.live&&!p.connecting)[p beginWake];});
            }
        });
    }];
    @try {
        [inNode installTapOnBus:0 bufferSize:2048 format:format block:^(AVAudioPCMBuffer *b,AVAudioTime *t){[req appendAudioPCMBuffer:b];}];
    } @catch(NSException *e) { [self stopAudio]; self.armed=NO;[self setPhase:@"error" message:@"Microfoon is bezet."];return; }
    NSError *err=nil; [self.engine prepare];
    if(![self.engine startAndReturnError:&err]){ [self stopAudio];self.armed=NO;[self setPhase:@"error" message:@"Microfoon kon niet starten."];return; }
    [self setPhase:@"armed" message:nil];
    self.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:50 repeats:NO block:^(NSTimer *t){
        GskinPhonic *p=weak;if(p&&p.generation==g&&p.armed&&!p.live&&!p.connecting)[p beginWake];
    }];
}
- (void)arm:(BOOL)enabled {
    if(!enabled){self.armed=NO; [self stop:NO reason:nil];return;}
    if(self.dictating){self.armed=enabled;return;}
    if(self.armed&&(self.live||self.connecting||self.recognitionTask))return;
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
        @try{[self.engine.inputNode removeTapOnBus:0];}@catch(NSException *e){}
        [self.engine stop];[self.recognitionRequest endAudio];
        NSUInteger g=self.generation;__weak GskinPhonic* weak=self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,1200*NSEC_PER_MSEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.dictating&&p.generation==g)[p finishDictation:nil];});
        return;
    }
    if(self.live||self.connecting||self.dictating){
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
                self.recognizer=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"nl-NL"]];
                if(!self.recognizer.supportsOnDeviceRecognition){[self finishDictation:@"Lokale Nederlandse spraakherkenning is niet beschikbaar. Typ het feit handmatig."];return;}
                self.engine=[AVAudioEngine new];AVAudioInputNode* node=self.engine.inputNode;AVAudioFormat* fmt=[node outputFormatForBus:0];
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
                @try{[node installTapOnBus:0 bufferSize:2048 format:fmt block:^(AVAudioPCMBuffer *b,AVAudioTime*t){[req appendAudioPCMBuffer:b];}];}
                @catch(NSException *e){[self finishDictation:@"Microfoon bezet."];return;}
                NSError *err=nil;[self.engine prepare];if(![self.engine startAndReturnError:&err]){[self finishDictation:@"Microfoon kon niet starten."];return;}
                self.wakeTimer=[NSTimer scheduledTimerWithTimeInterval:45 repeats:NO block:^(NSTimer*t){GskinPhonic *p=weak;if(p&&p.dictating&&p.generation==g)[p finishDictation:nil];}];
            });
        };
        SFSpeechRecognizerAuthorizationStatus status=SFSpeechRecognizer.authorizationStatus;
        if(status==SFSpeechRecognizerAuthorizationStatusNotDetermined)[SFSpeechRecognizer requestAuthorization:speech];else speech(status);
    }];
}
- (void)drain {
    if(self.sending||!self.socket||!self.sendQueue.count)return;
    self.sending=YES;
    NSString *text=self.sendQueue.firstObject;[self.sendQueue removeObjectAtIndex:0];
    NSURLSessionWebSocketTask *socket=self.socket;
    __weak GskinPhonic *weak=self;
    [socket sendMessage:[[NSURLSessionWebSocketMessage alloc]initWithString:text] completionHandler:^(NSError *err){
        onMain(^{GskinPhonic *p=weak;if(!p||socket!=p.socket)return;p.sending=NO;
            if(err){[p stop:YES reason:@"Verbinding met Phonic onderbroken."];return;}[p drain];
        });
    }];
}
- (void)send:(NSDictionary*)object {
    if(!self.socket)return;
    // At most about one second of input queued. No unbounded audio buffer.
    if(self.sendQueue.count>=25){[self stop:YES reason:@"De verbinding is te traag."];return;}
    NSData *d=[NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
    if(d){[self.sendQueue addObject:[[NSString alloc]initWithData:d encoding:NSUTF8StringEncoding]];[self drain];}
}
- (BOOL)startAudio {
    self.engine=[AVAudioEngine new]; self.player=[AVAudioPlayerNode new];
    AVAudioInputNode *input=self.engine.inputNode;
    // Native echo cancellation is important during duplex audio; it may be
    // unsupported for some input/output device combinations.
    NSError *voiceErr=nil; self.echoEnabled=[input setVoiceProcessingEnabled:YES error:&voiceErr];
    self.micFrames=[NSMutableData new];
    AVAudioFormat *hardware=[input outputFormatForBus:0];
    AVAudioFormat *inputPCM=[[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16 sampleRate:16000 channels:1 interleaved:YES];
    AVAudioFormat *outputPCM=[[AVAudioFormat alloc] initStandardFormatWithSampleRate:24000 channels:1];
    if(hardware.sampleRate<8000||!hardware.channelCount)return NO;
    AVAudioConverter *converter=[[AVAudioConverter alloc]initFromFormat:hardware toFormat:inputPCM];
    if(!converter)return NO;
    [self.engine attachNode:self.player];[self.engine connect:self.player to:self.engine.mainMixerNode format:outputPCM];
    NSUInteger gen=self.generation;__weak GskinPhonic *weak=self;
    @try {
        [input installTapOnBus:0 bufferSize:1024 format:hardware block:^(AVAudioPCMBuffer *b,AVAudioTime *t){
            if(atomic_fetch_add(&bufferedInput,1)>=3){atomic_fetch_sub(&bufferedInput,1);return;}
            AVAudioFrameCount cap=(AVAudioFrameCount)ceil(b.frameLength*16000.0/hardware.sampleRate)+32;
            AVAudioPCMBuffer *converted=[[AVAudioPCMBuffer alloc]initWithPCMFormat:inputPCM frameCapacity:cap];
            __block BOOL given=NO;NSError *e=nil;
            AVAudioConverterOutputStatus s=[converter convertToBuffer:converted error:&e withInputFromBlock:^AVAudioBuffer*(AVAudioPacketCount wanted,AVAudioConverterInputStatus *status){
                if(given){*status=AVAudioConverterInputStatus_NoDataNow;return nil;}
                given=YES;*status=AVAudioConverterInputStatus_HaveData;return b;
            }];
            NSData *data=(s!=AVAudioConverterOutputStatus_Error && converted.frameLength && converted.int16ChannelData)?
                [NSData dataWithBytes:converted.int16ChannelData[0] length:converted.frameLength*2]:nil;
            onMain(^{atomic_fetch_sub(&bufferedInput,1);GskinPhonic *p=weak;
                if(data&&p&&gen==p.generation&&p.live&&p.ready&&!p.ending) {
                    // The official STS contract rejects >40ms frames. Send
                    // exactly 20ms (320 x Int16 samples) even if Core Audio's
                    // hardware callback has a different frame count.
                    NSData *source=!p.echoEnabled&&p.pendingFrames>0?[NSMutableData dataWithLength:data.length]:data;
                    [p.micFrames appendData:source];
                    while(p.micFrames.length>=640 && p.live){
                        NSData *frame=[p.micFrames subdataWithRange:NSMakeRange(0,640)];
                        [p.micFrames replaceBytesInRange:NSMakeRange(0,640) withBytes:NULL length:0];
                        [p send:@{@"type":@"audio_chunk",@"audio":[frame base64EncodedStringWithOptions:0]}];
                    }
                }
            });
        }];
        [self.engine.mainMixerNode installTapOnBus:0 bufferSize:1024 format:nil block:^(AVAudioPCMBuffer*b,AVAudioTime*t){
            if(!b.floatChannelData||!b.frameLength)return;
            double sum=0,peak=0;NSUInteger n=b.frameLength;float *samples=b.floatChannelData[0];
            for(NSUInteger i=0;i<n;i++){double x=samples[i];sum+=x*x;peak=fmax(peak,fabs(x));}
            atomic_store(&meterRMS,20*log10(fmax(sqrt(sum/n),1e-8)));
            atomic_store(&meterPeak,20*log10(fmax(peak,1e-8)));
        }];
    } @catch(NSException *e) { return NO; }
    NSError *error=nil;[self.engine prepare];if(![self.engine startAndReturnError:&error])return NO;
    [self.player play];return YES;
}
- (void)play:(NSString*)encoded {
    if(!encoded.length||encoded.length>500000)return;
    if(self.remote){[self setPhase:@"speaking" message:nil];emit(@{@"type":@"remote_audio",@"audio":encoded});return;}
    if(!self.player)return;
    NSData *d=[[NSData alloc]initWithBase64EncodedString:encoded options:0];if(!d.length||d.length%2)return;
    NSInteger n=d.length/2;
    if(self.pendingFrames+n>24000*5){[self stop:YES reason:@"Audioverbinding liep achter."];return;}
    AVAudioFormat *format=[[AVAudioFormat alloc]initStandardFormatWithSampleRate:24000 channels:1];
    AVAudioPCMBuffer *b=[[AVAudioPCMBuffer alloc]initWithPCMFormat:format frameCapacity:(AVAudioFrameCount)n];
    b.frameLength=(AVAudioFrameCount)n;const int16_t *samples=d.bytes;float *out=b.floatChannelData[0];
    for(NSInteger j=0;j<n;j++)out[j]=(float)((int16_t)CFSwapInt16LittleToHost((uint16_t)samples[j]))/32768.0f;
    self.pendingFrames+=n; self.speechEnded=NO;
    NSUInteger g=self.generation, pg=self.playGeneration;__weak GskinPhonic *weak=self;
    [self setPhase:@"speaking" message:nil];
    [self.player scheduleBuffer:b completionCallbackType:AVAudioPlayerNodeCompletionDataPlayedBack completionHandler:^(AVAudioPlayerNodeCompletionCallbackType type){
        onMain(^{GskinPhonic *p=weak;if(!p||p.generation!=g||p.playGeneration!=pg)return;
            p.pendingFrames=MAX(0,p.pendingFrames-n);
            if(!p.pendingFrames){if(p.ending){[p stop:YES reason:nil];}else if(p.speechEnded)[p setPhase:@"listening" message:nil];}
        });
    }];
}
- (void)interrupt {
    if(self.remote){emit(@{@"type":@"remote_interrupt"});return;}
    self.playGeneration++;[self.player stop];self.pendingFrames=0;[self.player play];
    atomic_store(&meterRMS,-160);atomic_store(&meterPeak,-160);
}
- (void)receive {
    NSURLSessionWebSocketTask *socket=self.socket; if(!socket)return;
    __weak GskinPhonic *weak=self;
    [socket receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage *msg,NSError *err){
        onMain(^{
            GskinPhonic *p=weak; if(!p||p.socket!=socket)return;
            if(err){[p stop:YES reason:@"Phonic-verbinding gesloten."];return;}
            NSData *data=msg.string?[msg.string dataUsingEncoding:NSUTF8StringEncoding]:msg.data;
            NSDictionary *j=data.length<1024*1024?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
            if([j isKindOfClass:NSDictionary.class]){
                NSString *type=j[@"type"];
                if([type isEqual:@"conversation_created"]){
                    NSString *cid=j[@"conversation_id"];
                    if([cid isKindOfClass:NSString.class]&&cid.length<=100)emit(@{@"type":@"conversation_created",@"account":p.activeAccount?:@"",@"id":cid});
                }
                else if([type isEqual:@"ready_to_start_conversation"]){p.ready=YES;[p setPhase:@"listening" message:(p.remote||p.echoEnabled)?nil:@"Echo-onderdrukking niet beschikbaar; tijdens Sam haar spraak luistert de microfoon tijdelijk niet."]; }
                else if([type isEqual:@"audio_chunk"]||[type isEqual:@"audio_chunk_response"]){if([j[@"audio"] isKindOfClass:NSString.class])[p play:j[@"audio"]];}
                else if([type isEqual:@"user_started_speaking"]){[p interrupt];[p setPhase:@"listening" message:nil];}
                else if([type isEqual:@"user_finished_speaking"]){[p setPhase:@"thinking" message:nil];}
                else if([type isEqual:@"input_cancelled"]||[type isEqual:@"assistant_chose_not_to_respond"]){[p setPhase:@"listening" message:nil];}
                else if([type isEqual:@"assistant_finished_speaking"]){if(p.remote)emit(@{@"type":@"remote_speech_ended"});p.speechEnded=YES;if(!p.pendingFrames)[p setPhase:@"listening" message:nil];}
                else if([type isEqual:@"assistant_ended_conversation"]){
                    p.ending=YES;NSUInteger g=p.generation;
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),dispatch_get_main_queue(),^{if(p.generation==g&&p.ending&&!p.pendingFrames)[p stop:YES reason:nil];});
                }
                else if([type isEqual:@"tool_call"]){
                    NSString *tid=j[@"tool_call_id"], *name=j[@"tool_name"];
                    if([tid isKindOfClass:NSString.class]&&tid.length<=128){
                        if((![name isEqual:@"focus_overzicht"]&&![name isEqual:@"brein_raadpleeg"])||++p.toolCount>8)
                            [p send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":@{@"beschikbaar":@NO,@"reden":@"Niet beschikbaar."}}];
                        else {
                            [p.pendingTools addObject:tid];
                            NSDictionary *params=[j[@"parameters"] isKindOfClass:NSDictionary.class]?j[@"parameters"]:@{};
                            if([name isEqual:@"brein_raadpleeg"]){
                                NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";
                                emit(@{@"type":@"brain_tool",@"account":p.activeAccount?:@"",@"id":tid,@"vraag":vraag});
                            } else emit(@{@"type":@"tool",@"id":tid,@"parameters":params});
                        }
                    }
                }
                else if([type isEqual:@"tool_call_interrupted"]){if([j[@"tool_call_id"] isKindOfClass:NSString.class])[p.pendingTools removeObject:j[@"tool_call_id"]];}
                else if([type isEqual:@"error"]){[p stop:YES reason:@"Phonic heeft de sessie geweigerd. Controleer de sleutel en stem."];return;}
            }
            [p receive];
        });
    }];
}
- (void)toolOutput:(NSDictionary*)output {
    NSString *tid=output[@"id"];
    if(!self.live||![tid isKindOfClass:NSString.class]||![self.pendingTools containsObject:tid])return;
    [self.pendingTools removeObject:tid];
    [self send:@{@"type":@"tool_call_output",@"tool_call_id":tid,@"output":output[@"output"]?:@{@"beschikbaar":@NO}}];
}
- (void)start:(NSString*)key config:(NSDictionary*)config account:(NSString*)account limit:(NSInteger)limit resetDay:(NSInteger)resetDay remote:(BOOL)remote {
    if(self.live||self.dictating)return;
    self.remote=remote;
    self.activeAccount=account;
    self.connecting=YES; ++self.generation;[self stopAudio];
    NSInteger consumed=used(account,resetDay), left=limit*60-consumed;
    if(left<1){self.connecting=NO;self.armed=NO;[self setPhase:@"error" message:@"Lokale Phonic-maandlimiet bereikt."];return;}
    NSInteger maxSeconds=MIN(MIN(300,left),untilMidnight());self.limitSeconds=limit*60;
    // Reserve conservatively before any provider connection; refund unused
    // seconds on normal exit. Crash cannot exceed the configured budget.
    self.budgetKey=dayKey(account,NSDate.date);self.usedBefore=MAX(0,[NSUserDefaults.standardUserDefaults integerForKey:self.budgetKey]);self.reserved=maxSeconds;
    [NSUserDefaults.standardUserDefaults setInteger:self.usedBefore+maxSeconds forKey:self.budgetKey];
    self.started=NSDate.date;self.live=YES;self.ready=NO;self.ending=NO;self.speechEnded=NO;
    self.pendingTools=[NSMutableSet new];self.sendQueue=[NSMutableArray new];self.sending=NO;self.toolCount=0;
    [self setPhase:@"connecting" message:nil];
    NSUInteger g=self.generation;
    void (^connect)(BOOL)=^(BOOL ok){
        if(g!=self.generation||!self.live)return;
        if(!ok){[self stop:NO reason:@"Microfoontoegang ontbreekt."];return;}
        if(!self.remote&&![self startAudio]){[self stop:YES reason:@"Audioapparaat kon niet starten."];return;}
        NSMutableURLRequest *r=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"wss://api.phonic.ai/v1/sts/ws"]];
        [r setValue:[@"Bearer " stringByAppendingString:key] forHTTPHeaderField:@"Authorization"];
        self.session=[NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration delegate:self delegateQueue:NSOperationQueue.mainQueue];
        self.socket=[self.session webSocketTaskWithRequest:r];[self.socket resume];
        NSMutableDictionary *c=[config mutableCopy];c[@"max_conversation_duration_sec"]=@(maxSeconds);
        [self send:c];[self receive];
        __weak GskinPhonic *weak=self;
        self.timer=[NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer*t){
            GskinPhonic *p=weak;if(!p||g!=p.generation||!p.live){[t invalidate];return;}
            double elapsed=-p.started.timeIntervalSinceNow;
            if(elapsed>=maxSeconds){[p stop:YES reason:nil];}
            else if(!p.ready&&elapsed>12){[p stop:YES reason:@"Phonic reageert niet."]; }
        }];
    };
    if(self.remote)connect(YES);else [self micPermission:connect];
}
- (void)stop:(BOOL)rearm reason:(NSString *)reason {
    BOOL wasLive=self.live;
    if(self.dictating){self.armed=NO;[self finishDictation:nil];}
    NSString *finishedAccount=self.activeAccount?:@"";self.activeAccount=nil;
    ++self.generation;self.live=NO;self.ready=NO;self.connecting=NO;self.ending=NO;
    [self.timer invalidate];self.timer=nil;
    NSURLSessionWebSocketTask *socket=self.socket;self.socket=nil;
    [socket cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
    [self.session finishTasksAndInvalidate];self.session=nil;self.sendQueue=nil;self.sending=NO;self.pendingTools=nil;
    [self stopAudio];
    if(self.reserved>0&&self.budgetKey.length) {
        NSInteger billed=MIN(self.reserved,MAX(0,(NSInteger)ceil(-self.started.timeIntervalSinceNow)));
        [NSUserDefaults.standardUserDefaults setInteger:self.usedBefore+billed forKey:self.budgetKey];
    }
    self.reserved=0;self.budgetKey=nil;self.started=nil;
    if(!rearm)self.armed=NO;
    if(wasLive)emit(@{@"type":@"ended",@"account":finishedAccount,@"remote":@(self.remote),@"message":reason?:@""});
    [self setPhase:reason.length?@"error":@"idle" message:reason];
    self.remote=NO;
    if(rearm&&self.armed) {
        // Keep errors visible and require an explicit retry after a failed call.
        if(reason.length){self.armed=NO;emit(@{@"type":@"state",@"state":@"error",@"message":reason,@"active":@NO,@"armed":@NO});}
        else {NSUInteger g=self.generation;__weak GskinPhonic *weak=self;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC),dispatch_get_main_queue(),^{GskinPhonic*p=weak;if(p&&p.generation==g&&p.armed)[p beginWake];});
        }
    }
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
void gskin_brein_dictation(int start){onMain(^{[instance() dictate:start!=0];});}
void gskin_phonic_wake(int enabled){onMain(^{if(!enabled)rearmAfterSleep=NO;[instance() arm:enabled!=0];});}
static void start_phonic(const char *key,const char *config,const char *account,int limit,int resetDay,BOOL remote){
    NSString*k=key?@(key):@"";NSData*d=config?[@(config) dataUsingEncoding:NSUTF8StringEncoding]:nil;NSString*a=account?@(account):@"";
    NSDictionary*c=d?[NSJSONSerialization JSONObjectWithData:d options:0 error:nil]:nil;
    if(!k.length||!a.length||![c isKindOfClass:NSDictionary.class])return;
    onMain(^{[instance() start:k config:c account:a limit:limit resetDay:resetDay remote:remote];});
}
void gskin_phonic_start(const char *key,const char *config,const char *account,int limit,int resetDay){start_phonic(key,config,account,limit,resetDay,NO);}
void gskin_phonic_remote_start(const char *key,const char *config,const char *account,int limit,int resetDay){start_phonic(key,config,account,limit,resetDay,YES);}
void gskin_phonic_remote_audio(const char *encoded){
    if(!encoded)return;NSString *audio=@(encoded);
    if(audio.length!=856)return; // 640 bytes mono PCM16, 20 ms at 16 kHz.
    static _Atomic int pending=0;
    if(atomic_fetch_add(&pending,1)>=8){atomic_fetch_sub(&pending,1);return;}
    onMain(^{atomic_fetch_sub(&pending,1);GskinPhonic*p=instance();if(p.remote&&p.live&&p.ready&&!p.ending)[p send:@{@"type":@"audio_chunk",@"audio":audio}];});
}
void gskin_phonic_stop(int rearm){onMain(^{if(!rearm)rearmAfterSleep=NO;[instance() stop:rearm!=0 reason:nil];});}
void gskin_phonic_tool(const char *payload){
    NSString*s=payload?@(payload):@"";NSDictionary*j=[NSJSONSerialization JSONObjectWithData:[s dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    if([j isKindOfClass:NSDictionary.class])onMain(^{[instance() toolOutput:j];});
}
int gskin_phonic_used_seconds(const char *account,int resetDay){return (int)used(account?@(account):@"",resetDay);}
void gskin_phonic_meter(double *rms,double *peak){if(rms)*rms=atomic_load(&meterRMS);if(peak)*peak=atomic_load(&meterPeak);}

int gskin_phonic_verify(void){
    if(!wakePhrase(@"Hey Sam")||!wakePhrase(@"Hé Sam")||wakePhrase(@"voorbeeld Sam")||wakePhrase(@"hey Samuel"))return 1;
    NSCalendar *cal=utcCalendar();NSDateComponents*p=[NSDateComponents new];
    p.year=2027;p.month=2;p.day=12;p.hour=12;NSDate*date=[cal dateFromComponents:p];
    NSDateComponents*start=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:cycleStart(date,31)];
    if(start.year!=2027||start.month!=1||start.day!=31)return 2;
    p.day=28;date=[cal dateFromComponents:p];start=[cal components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay fromDate:cycleStart(date,31)];
    if(start.month!=2||start.day!=28)return 3;
    return 0;
}
