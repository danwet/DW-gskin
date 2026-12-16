#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#include <math.h>
#include <stdbool.h>

static NSString *const Weggewerkt = @"ToonWeggewerkt";
static NSString *const YouTubePopoutFrame = @"YouTubePopoutFrame";

bool gskin_lees_weggewerkt(void) {
    @autoreleasepool {
        return [NSUserDefaults.standardUserDefaults boolForKey:Weggewerkt];
    }
}

void gskin_bewaar_weggewerkt(bool toon) {
    @autoreleasepool {
        [NSUserDefaults.standardUserDefaults setBool:toon forKey:Weggewerkt];
    }
}


// Onthoud de positie en grootte van het laatste YouTube-popoutvenster in
// AppKit-punten, zodat een nieuw popoutvenster precies daar terugkomt.
void gskin_bewaar_youtube_popout_frame(void *pointer) {
    @autoreleasepool {
        NSWindow *venster = (__bridge NSWindow *)pointer;
        if (!venster || venster.isMiniaturized) return;
        NSRect frame = venster.frame;
        if (!isfinite(frame.origin.x) || !isfinite(frame.origin.y) ||
            !isfinite(frame.size.width) || !isfinite(frame.size.height) ||
            frame.size.width < 1.0 || frame.size.height < 1.0) return;
        [NSUserDefaults.standardUserDefaults setObject:NSStringFromRect(frame) forKey:YouTubePopoutFrame];
    }
}

void gskin_herstel_youtube_popout_frame(void *pointer) {
    @autoreleasepool {
        NSWindow *venster = (__bridge NSWindow *)pointer;
        if (!venster) return;
        NSString *waarde = [NSUserDefaults.standardUserDefaults stringForKey:YouTubePopoutFrame];
        if (!waarde.length) return;
        NSRect frame = NSRectFromString(waarde);
        if (!isfinite(frame.origin.x) || !isfinite(frame.origin.y) ||
            !isfinite(frame.size.width) || !isfinite(frame.size.height) ||
            frame.size.width < 240.0 || frame.size.height < 135.0) return;
        BOOL zichtbaar = NO;
        for (NSScreen *scherm in NSScreen.screens) {
            NSRect overlap = NSIntersectionRect(frame, scherm.visibleFrame);
            if (overlap.size.width >= 80.0 && overlap.size.height >= 45.0) {
                zichtbaar = YES;
                break;
            }
        }
        if (!zichtbaar) return;
        [venster setFrame:frame display:YES];
    }
}
