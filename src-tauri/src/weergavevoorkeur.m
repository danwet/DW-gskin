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

bool gskin_herstel_youtube_popout_frame_indien(void *pointer) {
    @autoreleasepool {
        NSWindow *venster = (__bridge NSWindow *)pointer;
        if (!venster) return false;
        NSString *waarde = [NSUserDefaults.standardUserDefaults stringForKey:YouTubePopoutFrame];
        if (!waarde.length) return false;
        NSRect frame = NSRectFromString(waarde);
        if (!isfinite(frame.origin.x) || !isfinite(frame.origin.y) ||
            !isfinite(frame.size.width) || !isfinite(frame.size.height) ||
            frame.size.width < 240.0 || frame.size.height < 135.0) return false;
        BOOL zichtbaar = NO;
        for (NSScreen *scherm in NSScreen.screens) {
            NSRect overlap = NSIntersectionRect(frame, scherm.visibleFrame);
            if (overlap.size.width >= 80.0 && overlap.size.height >= 45.0) {
                zichtbaar = YES;
                break;
            }
        }
        if (!zichtbaar) return false;
        [venster setFrame:frame display:YES];
        return true;
    }
}

void gskin_herstel_youtube_popout_frame(void *pointer) {
    gskin_herstel_youtube_popout_frame_indien(pointer);
}

// Dezelfde speler-webview speelt eerst ingebed boven de kaart en verhuist
// daarna zonder herladen naar een zelfstandig popoutvenster.
void gskin_speler_koppel(void *speler, void *hoofd, bool ingebed) {
    @autoreleasepool {
        NSWindow *kind = (__bridge NSWindow *)speler;
        NSWindow *ouder = (__bridge NSWindow *)hoofd;
        if (!kind || !ouder) return;
        if (ingebed) {
            [ouder removeChildWindow:kind];
            [ouder addChildWindow:kind ordered:NSWindowAbove];
            [kind setLevel:NSFloatingWindowLevel];
            [kind setMovable:NO];
            [kind setHasShadow:NO];
            [kind setIgnoresMouseEvents:YES];
        } else {
            [ouder removeChildWindow:kind];
            [kind setLevel:NSFloatingWindowLevel];
            [kind setMovable:YES];
            [kind setHasShadow:YES];
            [kind setIgnoresMouseEvents:NO];
        }
    }
}


// Ingebedde speler: wel boven het hoofdvenster tonen, maar nooit de focus
// stelen (Tauri's show() doet makeKeyAndOrderFront en veroorzaakt anders een
// focuslus met het hoofdvenster).
void gskin_speler_toon(void *speler) {
    @autoreleasepool {
        NSWindow *kind = (__bridge NSWindow *)speler;
        if (!kind) return;
        [kind orderFront:nil];
    }
}

void gskin_speler_verberg(void *speler) {
    @autoreleasepool {
        NSWindow *kind = (__bridge NSWindow *)speler;
        if (!kind) return;
        [kind orderOut:nil];
    }
}


void gskin_speler_niveau(void *speler, bool boven) {
    @autoreleasepool {
        NSWindow *kind = (__bridge NSWindow *)speler;
        if (!kind) return;
        [kind setLevel:boven ? NSFloatingWindowLevel : NSNormalWindowLevel];
    }
}
