#import <Foundation/Foundation.h>
// Only invoked on the main queue during an authenticated local call.
BOOL focus_screen_active(void);
NSString *focus_screen_answer_token(void);
BOOL focus_screen_answer_allowed(NSString *token);
void focus_screen_stop(void);
void focus_screen_set_owner(NSString *owner);
void focus_screen_forget(void);
void focus_screen_tool(NSDictionary *parameters, void (^reply)(NSDictionary *), void (^analyse)(NSString *, NSString *, NSString *, BOOL));
