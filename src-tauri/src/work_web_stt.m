// Independent, fileless recognition of a deliberately recorded remote buffer.
// Never touches the Mac microphone, local wake-word recognizer or playback.
#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <Speech/Speech.h>

@interface FocusRemoteRecognition : NSObject
@property(nonatomic,strong) SFSpeechRecognizer *recognizer;
@property(nonatomic,strong) SFSpeechRecognitionTask *task;
@property(nonatomic,strong) dispatch_semaphore_t done;
@property(nonatomic,copy) NSString *result;
@property(nonatomic) BOOL closed;
@end
@implementation FocusRemoteRecognition
@end

int focus_work_web_stt_available(void){
    @autoreleasepool{
    // Permission must have been granted to Focus locally already; this remote
    // path must never show an OS prompt or use cloud recognition.
    if(SFSpeechRecognizer.authorizationStatus!=SFSpeechRecognizerAuthorizationStatusAuthorized)return 0;
    SFSpeechRecognizer *r=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"nl-NL"]];
    return r&&r.supportsOnDeviceRecognition&&r.isAvailable?1:0;
    }
}

static void finish(FocusRemoteRecognition *s,NSString *result){
    @synchronized(s){if(s.closed)return;s.closed=YES;s.result=result;dispatch_semaphore_signal(s.done);}
}

int focus_work_web_stt(const int16_t *samples,size_t count,char *out,size_t cap){
    @autoreleasepool{
        if(!samples||count<1600||count>240000||!out||cap<2||NSThread.isMainThread)return 0;
        if(SFSpeechRecognizer.authorizationStatus!=SFSpeechRecognizerAuthorizationStatusAuthorized)return 0;
        // Copy caller buffer before dispatch; no pointer escapes this operation.
        NSData *bytes=[NSData dataWithBytes:samples length:count*sizeof(int16_t)];
        FocusRemoteRecognition *state=[FocusRemoteRecognition new];state.done=dispatch_semaphore_create(0);
        dispatch_async(dispatch_get_main_queue(),^{
            @synchronized(state){if(state.closed)return;}
            if(SFSpeechRecognizer.authorizationStatus!=SFSpeechRecognizerAuthorizationStatusAuthorized){finish(state,nil);return;}
            state.recognizer=[[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"nl-NL"]];
            if(!state.recognizer||!state.recognizer.supportsOnDeviceRecognition||!state.recognizer.isAvailable){finish(state,nil);return;}
            AVAudioFormat *format=[[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16 sampleRate:16000 channels:1 interleaved:YES];
            AVAudioPCMBuffer *buffer=[[AVAudioPCMBuffer alloc] initWithPCMFormat:format frameCapacity:(AVAudioFrameCount)count];
            if(!buffer||!buffer.int16ChannelData){finish(state,nil);return;}
            buffer.frameLength=(AVAudioFrameCount)count;memcpy(buffer.int16ChannelData[0],bytes.bytes,bytes.length);
            SFSpeechAudioBufferRecognitionRequest *request=[SFSpeechAudioBufferRecognitionRequest new];
            request.requiresOnDeviceRecognition=YES;request.shouldReportPartialResults=NO;request.taskHint=SFSpeechRecognitionTaskHintDictation;
            state.task=[state.recognizer recognitionTaskWithRequest:request resultHandler:^(SFSpeechRecognitionResult *r,NSError *error){
                // Only a completed transcript may become a Hermes question.
                if(r.isFinal&&r.bestTranscription.formattedString.length)finish(state,r.bestTranscription.formattedString);
                else if(error)finish(state,nil);
            }];
            if(!state.task){finish(state,nil);return;}
            [request appendAudioPCMBuffer:buffer];[request endAudio];
        });
        if(dispatch_semaphore_wait(state.done,dispatch_time(DISPATCH_TIME_NOW,20*NSEC_PER_SEC))!=0){finish(state,nil);}
        NSString *result;@synchronized(state){result=state.result;}
        dispatch_async(dispatch_get_main_queue(),^{[state.task cancel];state.task=nil;state.recognizer=nil;});
        if(!result.length||result.length>2400)return 0;
        const char *utf8=result.UTF8String;if(!utf8||strlen(utf8)>=cap)return 0;
        memcpy(out,utf8,strlen(utf8)+1);return 1;
    }
}
