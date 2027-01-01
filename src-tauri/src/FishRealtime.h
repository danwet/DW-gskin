#import <Foundation/Foundation.h>
// Isolated manual voice comparison; no conversation text, raw PCM or keys persisted.
@interface FocusFishRealtime : NSObject
@property(nonatomic,readonly) BOOL ready,opened,closed;
@property(nonatomic,readonly) NSString *voice;
@property(nonatomic,readonly) double openedAt;
- (instancetype)initWithVoice:(NSString*)voice;
- (instancetype)initWithVoice:(NSString*)voice samStyle:(BOOL)samStyle;
- (NSDictionary*)sessionUpdate;
- (NSDictionary*)audioAppend:(NSData*)audio;
- (NSDictionary*)handle:(NSDictionary*)event monotonic:(double)now;
- (NSUInteger)finishAt:(double)now;
@end
