#import "FishRealtime.h"
#import <math.h>
static NSString *s(id x){return [x isKindOfClass:NSString.class]?x:nil;}
static NSDictionary *d(id x){return [x isKindOfClass:NSDictionary.class]?x:nil;}
@implementation FocusFishRealtime {
    BOOL _ready,_opened,_closed,_speaking,_samStyle;
    NSString *_voice,*_response;
    NSMutableSet *_interrupted;
    double _openedAt;
    NSUInteger _duration;
}
- (instancetype)initWithVoice:(NSString*)voice {return [self initWithVoice:voice samStyle:NO];}
- (instancetype)initWithVoice:(NSString*)voice samStyle:(BOOL)samStyle {
    if(![voice isKindOfClass:NSString.class]||voice.length!=32||[voice rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]].location!=NSNotFound)return nil;
    if((self=[super init])){_voice=[voice copy];_samStyle=samStyle;_interrupted=[NSMutableSet new];}return self;
}
- (BOOL)ready{return _ready;} - (BOOL)opened{return _opened;} - (BOOL)closed{return _closed;}
- (NSString*)voice{return _voice;} - (double)openedAt{return _openedAt;}
- (NSDictionary*)sessionUpdate {
    NSString *base=@"Voer een natuurlijk, beknopt Nederlands gesprek. Dit is alleen een luister- en gespreksproef. Je hebt geen toegang tot Focus of persoonlijke informatie en voert geen opdrachten uit.";
    NSString *instructions=_samStyle?[base stringByAppendingString:@" Spreek warm, gevat, zelfstandig en een beetje ondeugend, zoals een vertrouwde gesprekspartner. Gebruik lichte humor waar die past. Wees direct, geen ja-knikker en geen klantenservicetoon. Luister tot de ander klaar is, spreek kort en natuurlijk, en neem initiatief binnen het gesprek zonder te ratelen of instructies onnodig te herhalen."]:base;
    return @{@"type":@"session.update",@"session":@{@"type":@"realtime",@"instructions":instructions,@"output_modalities":@[@"audio"],@"audio":@{@"input":@{@"format":@{@"type":@"audio/pcm",@"rate":@16000},@"turn_detection":@{@"type":@"semantic_vad",@"eagerness":@"low",@"create_response":@YES,@"interrupt_response":@YES}},@"output":@{@"format":@{@"type":@"audio/pcm",@"rate":@24000},@"voice":_voice}},@"tools":@[],@"tool_choice":@"none",@"fish":@{@"language":@"nl",@"clock":@"wall"}}};
}
- (NSDictionary*)audioAppend:(NSData*)audio {
    if(!_ready||_closed||![audio isKindOfClass:NSData.class]||!(audio.length==640||audio.length==1280))return nil;
    return @{@"type":@"input_audio_buffer.append",@"audio":[audio base64EncodedStringWithOptions:0]};
}
- (NSDictionary*)handle:(NSDictionary*)event monotonic:(double)now {
    if(_closed)return @{@"kind":@"ignore"};
    NSString *type=s(event[@"type"]);
    if([type isEqual:@"session.created"]){if(_opened||!isfinite(now)||now<0)return @{@"kind":@"fail"};_opened=YES;_openedAt=now;return @{@"kind":@"send",@"message":[self sessionUpdate]};}
    if([type isEqual:@"session.updated"]){NSDictionary *session=d(event[@"session"]),*audio=d(session[@"audio"]),*input=d(audio[@"input"]),*output=d(audio[@"output"]),*format=d(output[@"format"]),*inputFormat=d(input[@"format"]),*fish=d(session[@"fish"]);id rate=format[@"rate"],inputRate=inputFormat[@"rate"],tools=session[@"tools"];NSDictionary *turn=d(input[@"turn_detection"]);
        if(!_opened||_ready||![_voice isEqual:s(output[@"voice"])]||![s(format[@"type"]) isEqual:@"audio/pcm"]||![s(inputFormat[@"type"]) isEqual:@"audio/pcm"]||![rate isKindOfClass:NSNumber.class]||[rate integerValue]!=24000||![inputRate isKindOfClass:NSNumber.class]||[inputRate integerValue]!=16000||![s(fish[@"language"]) isEqual:@"nl"]||![tools isKindOfClass:NSArray.class]||[tools count]!=0||![s(session[@"tool_choice"]) isEqual:@"none"]||![s(turn[@"type"]) isEqual:@"semantic_vad"]||![turn[@"create_response"] isEqual:@YES]||![turn[@"interrupt_response"] isEqual:@YES]||![s(fish[@"clock"]) isEqual:@"wall"]||![session[@"output_modalities"] isEqual:@[@"audio"]]||(input[@"transcription"]&&input[@"transcription"]!=NSNull.null))return @{@"kind":@"fail"};
        _ready=YES;return @{@"kind":@"ready"};}
    if([type isEqual:@"error"]||[type hasPrefix:@"response.function_call"]||([type isEqual:@"response.output_item.added"]&&[s(d(event[@"item"])[@"type"]) isEqual:@"function_call"]))return @{@"kind":@"fail"};
    if(!_ready)return @{@"kind":@"ignore"};
    if([type isEqual:@"input_audio_buffer.speech_started"]){_speaking=YES;if(_response){if(_interrupted.count>=128)return @{@"kind":@"fail"};[_interrupted addObject:_response];_response=nil;}return @{@"kind":@"interrupt"};}
    if([type isEqual:@"input_audio_buffer.speech_stopped"]){_speaking=NO;return @{@"kind":@"thinking"};}
    if([type isEqual:@"response.created"]){NSString *rid=s(d(event[@"response"])[@"id"]);if(!rid.length||rid.length>128||_response)return @{@"kind":@"fail"};if(_speaking){if(_interrupted.count>=128)return @{@"kind":@"fail"};[_interrupted addObject:rid];return @{@"kind":@"ignore"};}_response=[rid copy];return @{@"kind":@"thinking"};}
    if([type isEqual:@"response.output_audio.delta"]){NSString *rid=s(event[@"response_id"]),*delta=s(event[@"delta"]);if(!_response||![_response isEqual:rid]||[_interrupted containsObject:rid]||_speaking)return @{@"kind":@"ignore"};if(!delta.length||delta.length>262144)return @{@"kind":@"fail"};NSData *pcm=[[NSData alloc]initWithBase64EncodedString:delta options:0];if(!pcm.length||pcm.length%2)return @{@"kind":@"fail"};return @{@"kind":@"audio",@"delta":delta};}
    if([type isEqual:@"response.done"]){NSDictionary *response=d(event[@"response"]);NSString *rid=s(response[@"id"]),*status=s(response[@"status"]);if([_interrupted containsObject:rid?:@""])return @{@"kind":@"ignore"};if(!_response||![_response isEqual:rid])return @{@"kind":@"ignore"};_response=nil;if(![status isEqual:@"completed"]&&![status isEqual:@"cancelled"])return @{@"kind":@"fail"};return @{@"kind":@"drain"};}
    return @{@"kind":@"ignore"};
}
- (NSUInteger)finishAt:(double)now {if(_closed)return _duration;_closed=YES;_ready=NO;_response=nil;_duration=_opened&&isfinite(now)?(NSUInteger)ceil(fmax(0,fmin(300,now-_openedAt))):0;return _duration;}
@end
