#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#include <math.h>
#include <stdbool.h>

extern void gskin_scherm_gewijzigd(void);

static NSString *const Weggewerkt = @"ToonWeggewerkt";
static NSString *const YouTubePopoutFrame = @"YouTubePopoutFrame";
static id schermwisselObserver;

// Herstel het ingebedde spelervenster na een schermwissel (bijv. monitor
// ontkoppelen). AppKit kan een kindvenster op het verdwenen scherm laten
// staan; opnieuw koppelen en tonen zet het weer op het actieve scherm.
void gskin_installeer_schermwissel(void) {
    @autoreleasepool {
        if (schermwisselObserver) return;
        schermwisselObserver = [NSNotificationCenter.defaultCenter
            addObserverForName:NSApplicationDidChangeScreenParametersNotification
            object:nil queue:NSOperationQueue.mainQueue
            usingBlock:^(NSNotification *melding __unused) {
                // AppKit verplaatst vensters vlak na de melding; geef het
                // even de tijd en herstel daarna nog een keer als vangnet.
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)),
                    dispatch_get_main_queue(), ^{ gskin_scherm_gewijzigd(); });
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)),
                    dispatch_get_main_queue(), ^{ gskin_scherm_gewijzigd(); });
            }];
    }
}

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

// Ingebedde speler tijdelijk klikbaar maken (wanneer de video vast zit en de
// bediening in beeld staat), daarna weer doorklikbaar naar het hoofdvenster.
void gskin_speler_muis(void *speler, bool aan) {
    @autoreleasepool {
        NSWindow *kind = (__bridge NSWindow *)speler;
        if (!kind) return;
        [kind setIgnoresMouseEvents:!aan];
    }
}

// Stuur een echte muisklik midden in het spelervenster. WebKit start video
// alleen na een gebruikersgebaar in dat venster; de play-knop van de kaart
// roept dit aan zodat de video net als in de popout start.
void gskin_speler_klik(void *speler) {
    @autoreleasepool {
        NSWindow *venster = (__bridge NSWindow *)speler;
        if (!venster || !venster.contentView) return;
        NSView *inhoud = venster.contentView;
        NSPoint punt = NSMakePoint(NSMidX(inhoud.bounds), NSMidY(inhoud.bounds));
        NSView *doel = [inhoud hitTest:punt] ?: inhoud;
        NSTimeInterval nu = NSProcessInfo.processInfo.systemUptime;
        NSEvent *neer = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:punt
            modifierFlags:0 timestamp:nu windowNumber:venster.windowNumber context:nil
            eventNumber:1 clickCount:1 pressure:1.0];
        NSEvent *op = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp location:punt
            modifierFlags:0 timestamp:nu + 0.05 windowNumber:venster.windowNumber context:nil
            eventNumber:1 clickCount:1 pressure:0.0];
        [doel mouseDown:neer];
        [doel mouseUp:op];
    }
}
