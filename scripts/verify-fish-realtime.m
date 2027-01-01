#import "FishRealtime.h"
#define CHECK(x) do{if(!(x)){NSLog(@"FAIL line %d",__LINE__);return 1;}}while(0)
#define KIND(e,k) [[e objectForKey:@"kind"] isEqual:k]
int main(){@autoreleasepool{
NSString *voice=@"2321552f1b0d4120b89e59a108bfa9d7";
CHECK(![[FocusFishRealtime alloc]initWithVoice:@"default"]);
FocusFishRealtime *f=[[FocusFishRealtime alloc]initWithVoice:voice];
NSData *silence=[NSMutableData dataWithLength:640];
CHECK(![f audioAppend:silence]);CHECK(KIND(([f handle:@{@"type":@"session.created"} monotonic:100]),@"send"));
NSDictionary *update=[f sessionUpdate];
FocusFishRealtime *styled=[[FocusFishRealtime alloc]initWithVoice:voice samStyle:YES];NSString *styledPrompt=[styled sessionUpdate][@"session"][@"instructions"];CHECK([styledPrompt containsString:@"gevat, zelfstandig en een beetje ondeugend"]);CHECK(![update[@"session"][@"instructions"] containsString:@"ondeugend"]);CHECK([styledPrompt containsString:@"geen toegang tot Focus"]);CHECK([[styled sessionUpdate][@"session"][@"tools"] count]==0);CHECK(KIND(([f handle:@{@"type":@"session.updated",@"session":update[@"session"]} monotonic:100.2]),@"ready"));
CHECK([[f audioAppend:silence][@"type"] isEqual:@"input_audio_buffer.append"]);CHECK(![f audioAppend:[NSData data]]);
CHECK(KIND(([f handle:@{@"type":@"input_audio_buffer.speech_started"} monotonic:102]),@"interrupt"));
CHECK(KIND(([f handle:@{@"type":@"input_audio_buffer.speech_stopped"} monotonic:103]),@"thinking"));
CHECK(KIND(([f handle:@{@"type":@"response.created",@"response":@{@"id":@"response1"}} monotonic:104]),@"thinking"));
NSDictionary *audio=@{@"type":@"response.output_audio.delta",@"response_id":@"response1",@"delta":[silence base64EncodedStringWithOptions:0]};
CHECK(KIND(([f handle:audio monotonic:104.1]),@"audio")); // speaking while mic still streams
CHECK([f audioAppend:silence]);
CHECK(KIND(([f handle:@{@"type":@"input_audio_buffer.speech_started"} monotonic:104.2]),@"interrupt"));
CHECK(KIND(([f handle:audio monotonic:104.3]),@"ignore"));
CHECK(KIND(([f handle:@{@"type":@"response.done",@"response":@{@"id":@"response1",@"status":@"cancelled"}} monotonic:104.4]),@"ignore"));
CHECK(KIND(([f handle:@{@"type":@"input_audio_buffer.speech_stopped"} monotonic:105]),@"thinking"));
CHECK(KIND(([f handle:@{@"type":@"response.created",@"response":@{@"id":@"response2"}} monotonic:106]),@"thinking"));
CHECK(KIND(([f handle:audio monotonic:106.1]),@"ignore"));
CHECK(KIND(([f handle:@{@"type":@"response.output_audio.delta",@"response_id":@"response2",@"delta":[silence base64EncodedStringWithOptions:0]} monotonic:106.2]),@"audio"));
CHECK(KIND(([f handle:@{@"type":@"response.done",@"response":@{@"id":@"response2",@"status":@"completed"}} monotonic:106.3]),@"drain"));
CHECK(KIND(([f handle:@{@"type":@"response.function_call_arguments.done"} monotonic:107]),@"fail"));
CHECK([f finishAt:114.01]==15);CHECK([f finishAt:119]==15);CHECK(![f audioAppend:silence]);
FocusFishRealtime *bad=[[FocusFishRealtime alloc]initWithVoice:voice];CHECK([bad finishAt:500]==0);
FocusFishRealtime *wrong=[[FocusFishRealtime alloc]initWithVoice:voice];[wrong handle:@{@"type":@"session.created"} monotonic:0];CHECK(KIND(([wrong handle:@{@"type":@"session.updated",@"session":@{}} monotonic:1]),@"fail"));CHECK([wrong finishAt:1.02]==2);
NSLog(@"PASS full duplex protocol, stale playback cancellation, exact negotiated config, no tools, independent connection billing");return 0;}}
