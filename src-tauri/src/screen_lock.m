#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>
#include <stdbool.h>
extern void focus_screen_lock_changed(bool locked);
// Observers run on the main queue. Read current session on installation so a
// login-item launch while locked cannot start a background notification.
void focus_screen_lock_start(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSDistributedNotificationCenter *center = NSDistributedNotificationCenter.defaultCenter;
        [center addObserverForName:@"com.apple.screenIsLocked" object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note){ (void)note; focus_screen_lock_changed(true); }];
        [center addObserverForName:@"com.apple.screenIsUnlocked" object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note){ (void)note; focus_screen_lock_changed(false); }];
        NSDictionary *session = CFBridgingRelease(CGSessionCopyCurrentDictionary());
        // Missing lock key is normal when unlocked; missing session or another
        // active console is not a suitable place for spontaneous speech.
        BOOL locked = !session || [session[@"CGSSessionScreenIsLocked"] boolValue] || (session[@"kCGSessionOnConsoleKey"] && ![session[@"kCGSessionOnConsoleKey"] boolValue]);
        focus_screen_lock_changed(locked);
    });
}
