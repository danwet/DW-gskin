#import <AppKit/AppKit.h>
#import <CoreImage/CoreImage.h>
#import <objc/runtime.h>

@interface GskinVensterstip : NSView
@end

@implementation GskinVensterstip

- (NSView *)hitTest:(NSPoint)punt { return nil; }

- (void)drawRect:(NSRect)beschadigd {
    CGFloat diameter = MIN(14.0, MIN(NSWidth(self.bounds), NSHeight(self.bounds))) - 1.0;
    NSRect kader = NSMakeRect(NSMidX(self.bounds) - diameter / 2, NSMidY(self.bounds) - diameter / 2,
                             diameter, diameter);
    // Meng met het dashboardcanvas, ook als het gekozen dashboardthema
    // afwijkt van het AppKit-thema van het venster.
    NSColor *inkt = [NSColor colorWithSRGBRed:0.46 green:0.46 blue:0.48 alpha:1.0];
    NSBezierPath *stip = [NSBezierPath bezierPathWithOvalInRect:kader];
    [[inkt colorWithAlphaComponent:0.048] setFill];
    [stip fill];
    [[inkt colorWithAlphaComponent:0.26] setStroke];
    stip.lineWidth = 0.65;
    [stip stroke];
}

@end

@interface GskinVensterknoppen : NSObject
@property (nonatomic, weak) NSWindow *venster;
@property (nonatomic, weak) NSView *titelvlak;
@property (nonatomic, strong) NSTrackingArea *tracking;
@property (nonatomic, strong) CIFilter *transparant;
@property (nonatomic, strong) NSArray<GskinVensterstip *> *stippen;
@property (nonatomic, strong) NSMapTable<NSButton *, NSValue *> *laatstePosities;
@end

@implementation GskinVensterknoppen

- (NSArray<NSButton *> *)knoppen {
    NSMutableArray<NSButton *> *knoppen = [NSMutableArray arrayWithCapacity:3];
    for (NSWindowButton soort = NSWindowCloseButton; soort <= NSWindowZoomButton; soort++) {
        NSButton *knop = [self.venster standardWindowButton:soort];
        if (knop) [knoppen addObject:knop];
    }
    return knoppen;
}

- (void)toonKleur:(BOOL)kleur {
    for (NSButton *knop in [self knoppen]) {
        // De AppKit-knop houdt zijn eigen actie, hitgebied en toegankelijkheid.
        knop.contentFilters = kleur ? @[] : @[self.transparant];
    }
    for (GskinVensterstip *stip in self.stippen) stip.hidden = kleur;
}

- (void)plaatsTracking:(NSNotification *)melding {
    NSArray<NSButton *> *knoppen = [self knoppen];
    NSView *titelvlak = knoppen.firstObject.superview;
    BOOL titelvlakGewijzigd = self.titelvlak != titelvlak || self.stippen.count != knoppen.count;
    if (self.tracking) [self.titelvlak removeTrackingArea:self.tracking];
    self.tracking = nil;
    self.titelvlak = titelvlak;
    if (titelvlakGewijzigd) {
        for (GskinVensterstip *stip in self.stippen) [stip removeFromSuperview];
        NSMutableArray<GskinVensterstip *> *stippen = [NSMutableArray arrayWithCapacity:knoppen.count];
        for (NSButton *knop in knoppen) {
            GskinVensterstip *stip = [[GskinVensterstip alloc] initWithFrame:NSZeroRect];
            stip.accessibilityElement = NO;
            [titelvlak addSubview:stip positioned:NSWindowAbove relativeTo:knop.superview == titelvlak ? knop : nil];
            [stippen addObject:stip];
        }
        self.stippen = stippen;
    }
    if (!titelvlak) return;

    NSRect gebied = NSZeroRect;
    for (NSUInteger i = 0; i < knoppen.count; i++) {
        NSButton *knop = knoppen[i];
        NSPoint positie = knop.frame.origin;
        NSValue *laatste = [self.laatstePosities objectForKey:knop];
        // AppKit kan de knoppen bij herindeling terugzetten. Voeg de marge
        // alleen toe op assen die sinds de vorige plaatsing veranderd zijn.
        if (!laatste || positie.x != laatste.pointValue.x) positie.x += 2.0;
        if (!laatste || positie.y != laatste.pointValue.y) positie.y += knop.superview.isFlipped ? 2.0 : -2.0;
        [knop setFrameOrigin:positie];
        [self.laatstePosities setObject:[NSValue valueWithPoint:knop.frame.origin] forKey:knop];
        NSRect kader = [titelvlak convertRect:knop.bounds fromView:knop];
        self.stippen[i].frame = kader;
        gebied = NSUnionRect(gebied, kader);
    }
    gebied = NSInsetRect(gebied, -4, -4);
    NSTrackingAreaOptions opties = NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow;
    NSPoint muis = [titelvlak convertPoint:self.venster.mouseLocationOutsideOfEventStream fromView:nil];
    BOOL hover = self.venster.isKeyWindow && NSPointInRect(muis, gebied);
    if (hover) opties |= NSTrackingAssumeInside;
    self.tracking = [[NSTrackingArea alloc] initWithRect:gebied options:opties owner:self userInfo:nil];
    [titelvlak addTrackingArea:self.tracking];
    [self toonKleur:hover];
}

- (void)mouseEntered:(NSEvent *)event { [self toonKleur:YES]; }
- (void)mouseExited:(NSEvent *)event { [self toonKleur:NO]; }

@end

void gskin_vergrendel_verhouding(void *pointer, double breedte, double hoogte) {
    NSWindow *venster = (__bridge NSWindow *)pointer;
    if (!venster) return;
    if (breedte <= 0 || hoogte <= 0) { venster.contentResizeIncrements = NSMakeSize(1, 1); return; }
    venster.contentAspectRatio = NSMakeSize(breedte, hoogte);
}

void gskin_vensterknoppen(void *pointer) {
    NSWindow *venster = (__bridge NSWindow *)pointer;
    GskinVensterknoppen *knoppen = [GskinVensterknoppen new];
    knoppen.venster = venster;
    knoppen.laatstePosities = [NSMapTable weakToStrongObjectsMapTable];
    knoppen.transparant = [CIFilter filterWithName:@"CIColorMatrix"];
    [knoppen.transparant setValue:[CIVector vectorWithX:0 Y:0 Z:0 W:0] forKey:@"inputAVector"];
    static char koppeling;
    objc_setAssociatedObject(venster, &koppeling, knoppen, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [knoppen plaatsTracking:nil];
    for (NSNotificationName naam in @[NSWindowDidResizeNotification, NSWindowDidBecomeKeyNotification,
          NSWindowDidResignKeyNotification, NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification]) {
        [NSNotificationCenter.defaultCenter addObserver:knoppen selector:@selector(plaatsTracking:) name:naam object:venster];
    }
}
