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

// Speel lokaal gegenereerde Sam-audio af, onafhankelijk van browserautoplay.
int gskin_sam_audio(int opdracht, const char *identiteit, const unsigned char *audio, size_t lengte, double snelheid, double *gemiddeld, double *piek) {
    static AVAudioPlayer *speler;
    static NSString *actieveSleutel;
    __block int toestand = 2;
    if (gemiddeld) *gemiddeld = -160.0;
    if (piek) *piek = -160.0;
    void (^werk)(void) = ^{
        NSString *sleutel = identiteit ? @(identiteit) : nil;
        if (opdracht == 1 && audio && lengte) {
            [speler stop];
            NSError *fout = nil;
            speler = [[AVAudioPlayer alloc] initWithData:[NSData dataWithBytes:audio length:lengte] error:&fout];
            actieveSleutel = sleutel;
            speler.enableRate = YES;
            speler.meteringEnabled = YES;
            speler.rate = snelheid;
            toestand = speler && [speler prepareToPlay] && [speler play] ? 1 : 4;
        } else if (!sleutel || [actieveSleutel isEqualToString:sleutel]) {
            if (opdracht == 2) { [speler stop]; speler = nil; actieveSleutel = nil; }
            else {
                toestand = speler.isPlaying ? 1 : 2;
                if (toestand == 1 && (gemiddeld || piek)) {
                    [speler updateMeters];
                    for (NSUInteger kanaal = 0; kanaal < speler.numberOfChannels; kanaal++) {
                        if (gemiddeld) *gemiddeld = fmax(*gemiddeld, [speler averagePowerForChannel:kanaal]);
                        if (piek) *piek = fmax(*piek, [speler peakPowerForChannel:kanaal]);
                    }
                }
            }
        }
    };
    if ([NSThread isMainThread]) werk();
    else dispatch_sync(dispatch_get_main_queue(), werk);
    return toestand;
}
