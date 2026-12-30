#import <AVFoundation/AVFoundation.h>
#include <math.h>

@interface GskinBriefingSpraak : NSObject <AVSpeechSynthesizerDelegate>
@property(nonatomic, strong) AVSpeechSynthesizer *speler;
@property(nonatomic, strong) AVSpeechUtterance *bericht;
@property(nonatomic, copy) NSString *sleutel;
@property(nonatomic) int toestand;
@end

@implementation GskinBriefingSpraak
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synth didStartSpeechUtterance:(AVSpeechUtterance *)bericht {
    if (self.bericht == bericht) self.toestand = 1;
}
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synth didFinishSpeechUtterance:(AVSpeechUtterance *)bericht {
    if (self.bericht != bericht) return;
    self.bericht = nil;
    self.toestand = 2;
}
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synth didCancelSpeechUtterance:(AVSpeechUtterance *)bericht {
    if (self.bericht != bericht) return;
    self.bericht = nil;
    self.toestand = 4;
}
@end

// Rust calls the bridge via the protected local server. AVSpeechSynthesizer
// and its delegate share the main queue.
int gskin_briefing_spraak(int opdracht, const char *identiteit, const char *tekst) {
    static GskinBriefingSpraak *spraak;
    __block int toestand = 2;
    void (^werk)(void) = ^{
        NSString *sleutel = identiteit ? @(identiteit) : nil;
        if (opdracht == 1) {
            if (!spraak) {
                spraak = [GskinBriefingSpraak new];
                spraak.speler = [AVSpeechSynthesizer new];
                spraak.speler.delegate = spraak;
            }
            spraak.bericht = nil;
            [spraak.speler stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
            spraak.sleutel = sleutel;
            // Vraag bij iedere briefing eerst de actuele systeemstem op.
            AVSpeechSynthesisVoice *stem = [AVSpeechSynthesisVoice voiceWithLanguage:nil];
            if (![stem.language hasPrefix:@"nl-"]) stem = [AVSpeechSynthesisVoice voiceWithLanguage:@"nl-NL"];
            if (!stem) stem = [AVSpeechSynthesisVoice voiceWithLanguage:@"nl-BE"];
            if (!stem || ![stem.language hasPrefix:@"nl-"]) {
                toestand = spraak.toestand = 3;
                return;
            }
            spraak.bericht = [AVSpeechUtterance speechUtteranceWithString:@(tekst)];
            spraak.bericht.voice = stem;
            toestand = spraak.toestand = 0;
            [spraak.speler speakUtterance:spraak.bericht];
        } else if (!sleutel || [spraak.sleutel isEqualToString:sleutel]) {
            if (opdracht == 2) {
                spraak.bericht = nil;
                spraak.sleutel = nil;
                [spraak.speler stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
                spraak.toestand = 2;
            } else {
                toestand = spraak.toestand;
            }
        }
    };
    if ([NSThread isMainThread]) werk();
    else dispatch_sync(dispatch_get_main_queue(), werk);
    return toestand;
}

// Keep playback ownership and completion on AppKit's main queue. A lost
// player, interrupted decode or explicit stop is not a successful briefing.
static int samCompletion(int state,BOOL matches,BOOL success){return matches&&state==1?(success?2:4):state;}
@interface GskinSamAudio : NSObject <AVAudioPlayerDelegate>
@property(nonatomic,strong) AVAudioPlayer *speler;
@property(nonatomic,copy) NSString *sleutel;
@property int toestand;
@property NSTimeInterval stilSinds;
@end
@implementation GskinSamAudio
- (void)audioPlayerDidFinishPlaying:(AVAudioPlayer*)player successfully:(BOOL)flag {
    self.toestand=samCompletion(self.toestand,player==self.speler,flag);
}
- (void)audioPlayerDecodeErrorDidOccur:(AVAudioPlayer*)player error:(NSError*)error {
    self.toestand=samCompletion(self.toestand,player==self.speler,NO);
}
@end
int gskin_sam_audio_verify_completion(void){
    if(samCompletion(1,YES,YES)!=2||samCompletion(1,YES,NO)!=4)return 1;
    if(samCompletion(1,NO,YES)!=1||samCompletion(3,YES,YES)!=3||samCompletion(4,YES,YES)!=4||samCompletion(2,YES,YES)!=2)return 2;
    return 0;
}
int gskin_sam_audio(int opdracht, const char *identiteit, const unsigned char *audio, size_t lengte, double snelheid, double *gemiddeld, double *piek) {
    static GskinSamAudio *sam;
    __block int toestand = 4;
    if (gemiddeld) *gemiddeld = -160.0;
    if (piek) *piek = -160.0;
    void (^werk)(void) = ^{
        NSString *sleutel = identiteit ? @(identiteit) : nil;
        if(!sam){sam=[GskinSamAudio new];sam.toestand=4;}
        if (opdracht == 1 && audio && lengte && sleutel.length) {
            sam.speler.delegate=nil;[sam.speler stop];sam.speler=nil;
            sam.sleutel=sleutel;sam.toestand=4;sam.stilSinds=0;
            NSError *fout=nil;
            AVAudioPlayer *speler=[[AVAudioPlayer alloc] initWithData:[NSData dataWithBytes:audio length:lengte] error:&fout];
            if(!speler)return;
            sam.speler=speler;speler.delegate=sam;
            speler.enableRate=YES;speler.meteringEnabled=YES;speler.rate=snelheid;
            sam.toestand=1;
            if(![speler prepareToPlay]||![speler play])sam.toestand=4;
            toestand=sam.toestand;
        } else if (sam.sleutel&&(!sleutel||[sam.sleutel isEqualToString:sleutel])) {
            if (opdracht == 2) {
                if(sam.toestand==1)sam.toestand=3;
                sam.speler.delegate=nil;[sam.speler stop];sam.speler=nil;
            }else if(sam.toestand==1){
                // Delegate is the only success signal. If the device stops
                // without a callback, allow brief callback delivery, then fail.
                if(sam.speler.isPlaying){
                    sam.stilSinds=0;
                    if(gemiddeld||piek){
                        [sam.speler updateMeters];
                        for(NSUInteger kanaal=0;kanaal<sam.speler.numberOfChannels;kanaal++){
                            if(gemiddeld)*gemiddeld=fmax(*gemiddeld,[sam.speler averagePowerForChannel:kanaal]);
                            if(piek)*piek=fmax(*piek,[sam.speler peakPowerForChannel:kanaal]);
                        }
                    }
                }else{
                    NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
                    if(!sam.stilSinds)sam.stilSinds=now;
                    if(now-sam.stilSinds>1.0)sam.toestand=4;
                }
            }
            toestand=sam.toestand;
        }
    };
    if ([NSThread isMainThread]) werk();
    else dispatch_sync(dispatch_get_main_queue(), werk);
    return toestand;
}
