#import <AppKit/AppKit.h>
#if __has_include(<AppKit/NSGlassEffectView.h>)
#import <AppKit/NSGlassEffectView.h>
#endif
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#if __has_include(<ScreenCaptureKit/SCContentSharingPicker.h>)
#import <Vision/Vision.h>
#import <VideoToolbox/VideoToolbox.h>
#import <math.h>
#import "scherm_meekijken.h"

// One user-selected source, one frame per second. No files, audio capture,
// persistent recording, automatic picker acceptance or network destinations.
API_AVAILABLE(macos(14.0))
@interface FocusScreen : NSObject <SCStreamOutput,SCStreamDelegate,NSTableViewDataSource,NSTableViewDelegate,NSWindowDelegate>
@property(nonatomic,strong) SCStream *stream;
@property(nonatomic,strong) NSTimer *timer;
@property(nonatomic,copy) void (^opening)(NSDictionary *);
@property(nonatomic,strong) NSMutableOrderedSet<NSString*> *lines;
@property(nonatomic,copy) NSString *jpeg;
@property(nonatomic,copy) NSString *answerToken;
@property(nonatomic) NSUInteger epoch;
@property(nonatomic) BOOL active;
@property(nonatomic,strong) dispatch_queue_t frames;
@property(nonatomic,strong) NSPanel *panel;
@property(nonatomic,strong) NSTableView *table;
@property(nonatomic,strong) NSButton *shareButton;
@property(nonatomic,copy) NSArray<NSDictionary *> *choices;
- (void)selectFilter:(SCContentFilter *)filter;

@end
// Borderless only in appearance: it remains a normal accessible, keyboardable
// nonactivating utility window, not a WebView or a relocated Focus dashboard.
@interface FocusSharePanel : NSPanel
@end
@implementation FocusSharePanel
- (BOOL)canBecomeKeyWindow {return YES;}
- (void)cancelOperation:(id)sender {[self close];}
@end
static FocusScreen *sharing;
// Last deliberately selected, already captured frame. RAM only; no recording
// continues after hangup, no image is persisted or sent to Phonic.
static NSString *screenOwner,*cachedOwner,*cachedJPEG,*cachedOCR;
static NSDate *cachedAt;
static NSTimer *cacheExpiry;
static void clearCache(void){[cacheExpiry invalidate];cacheExpiry=nil;cachedOwner=nil;cachedJPEG=nil;cachedOCR=nil;cachedAt=nil;}
static void rememberFrame(NSString *jpeg,NSString *ocr){
    if(!screenOwner.length||!jpeg.length)return;clearCache();cachedOwner=screenOwner;cachedJPEG=[jpeg copy];cachedOCR=[ocr copy]?:@"";cachedAt=NSDate.date;
    cacheExpiry=[NSTimer scheduledTimerWithTimeInterval:3600 repeats:NO block:^(NSTimer *timer){if(cacheExpiry==timer)clearCache();}];
}
static BOOL cacheValid(void){if(!cachedAt||-[cachedAt timeIntervalSinceNow]>=3600||![screenOwner isEqual:cachedOwner]){clearCache();return NO;}return cachedJPEG.length>0;}

static void mainQueue(dispatch_block_t task){if(NSThread.isMainThread)task();else dispatch_async(dispatch_get_main_queue(),task);}
static NSDictionary *unavailable(NSString *reason){return @{@"beschikbaar":@NO,@"reden":reason};}
@implementation FocusScreen
- (void)end:(NSString *)reason {
    self.epoch++; self.active=NO;self.answerToken=nil;
    [self.timer invalidate];self.timer=nil;
    SCStream *stream=self.stream;self.stream=nil;
    if(stream){[stream removeStreamOutput:self type:SCStreamOutputTypeScreen error:NULL];[stream stopCaptureWithCompletionHandler:nil];}
    [self dismissPanel];
    if(self.jpeg.length)rememberFrame(self.jpeg,[self.lines.array componentsJoinedByString:@"\n"]);
    [self.lines removeAllObjects];self.jpeg=nil;
    void (^reply)(NSDictionary *)=self.opening;self.opening=nil;
    if(reply)reply(unavailable(reason?:@"Schermdelen beëindigd."));
}
- (void)dismissPanel {
    NSPanel *panel=self.panel;self.panel=nil;
    panel.delegate=nil;[panel orderOut:nil];[panel close];
    self.table=nil;self.shareButton=nil;self.choices=nil;
}
- (void)windowWillClose:(NSNotification *)notification {
    if(notification.object==self.panel){self.panel=nil;[self end:@"Schermdelen geannuleerd."];}
}
- (void)cancelChoice:(id)sender {[self end:@"Schermdelen geannuleerd."];}
- (NSInteger)numberOfRowsInTableView:(NSTableView *)tableView {return self.choices.count;}
- (NSView *)tableView:(NSTableView *)tableView viewForTableColumn:(NSTableColumn *)column row:(NSInteger)row {
    NSDictionary *choice=self.choices[row];
    NSTableCellView *cell=[[NSTableCellView alloc]initWithFrame:NSMakeRect(0,0,350,48)];
    NSImageView *icon=[[NSImageView alloc]initWithFrame:NSMakeRect(10,9,30,30)];icon.image=choice[@"icon"];icon.imageScaling=NSImageScaleProportionallyDown;[cell addSubview:icon];
    NSTextField *title=[NSTextField labelWithString:choice[@"title"]?:@""];title.frame=NSMakeRect(51,24,285,18);title.font=[NSFont systemFontOfSize:13 weight:0.30];title.lineBreakMode=NSLineBreakByTruncatingTail;[cell addSubview:title];
    NSTextField *sub=[NSTextField labelWithString:choice[@"subtitle"]?:@""];sub.frame=NSMakeRect(51,5,285,17);sub.font=[NSFont systemFontOfSize:11];sub.textColor=NSColor.secondaryLabelColor;sub.lineBreakMode=NSLineBreakByTruncatingTail;[cell addSubview:sub];
    cell.textField=title;cell.imageView=icon;return cell;
}
- (void)tableViewSelectionDidChange:(NSNotification *)notification {self.shareButton.enabled=self.table.selectedRow>=0;}
- (void)shareChoice:(id)sender {
    NSInteger index=self.table.selectedRow;if(!self.active||index<0||(NSUInteger)index>=self.choices.count)return;
    id source=self.choices[index][@"source"];
    SCContentFilter *filter=nil;
    if([source isKindOfClass:SCWindow.class])filter=[[SCContentFilter alloc]initWithDesktopIndependentWindow:source];
    else if([source isKindOfClass:SCDisplay.class])filter=[[SCContentFilter alloc]initWithDisplay:source excludingWindows:@[]];
    if(!filter){[self end:@"Dit venster is niet beschikbaar."];return;}
    clearCache();[self dismissPanel];[self selectFilter:filter];
}
- (void)presentChoices:(SCShareableContent *)content {
    if(!self.active||!self.opening)return;
    NSMutableArray *choices=[NSMutableArray new];
    // Metadata only; previews of unselected windows are never captured.
    for(SCWindow *window in content.windows){
        SCRunningApplication *owner=window.owningApplication;
        if(!owner||!window.isOnScreen||window.windowLayer!=0||window.frame.size.width<120||window.frame.size.height<80)continue;
        NSString *name=owner.applicationName?:@"Venster";
        NSString *title=window.title.length?window.title:name;
        NSImage *icon=[NSRunningApplication runningApplicationWithProcessIdentifier:owner.processID].icon?:[NSImage imageWithSystemSymbolName:@"macwindow" accessibilityDescription:nil];
        [choices addObject:@{@"title":title,@"subtitle":name,@"icon":icon?:[NSImage new],@"source":window}];
        if(choices.count>=40)break;
    }
    NSInteger displayIndex=1;for(SCDisplay *display in content.displays){
        NSString *title=content.displays.count==1?@"Hele scherm":[NSString stringWithFormat:@"Scherm %ld",(long)displayIndex++];
        NSImage *icon=[NSImage imageWithSystemSymbolName:@"display" accessibilityDescription:nil];
        [choices addObject:@{@"title":title,@"subtitle":@"Alles wat zichtbaar is op dit scherm",@"icon":icon?:[NSImage new],@"source":display}];
    }
    if(!choices.count){[self end:@"Geen deelbare vensters gevonden."];return;}
    self.choices=choices;
    CGFloat width=410,height=MIN(415,MAX(250,158+choices.count*49));
    FocusSharePanel *panel=[[FocusSharePanel alloc]initWithContentRect:NSMakeRect(0,0,width,height) styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
    panel.opaque=NO;panel.backgroundColor=NSColor.clearColor;panel.hasShadow=YES;panel.floatingPanel=YES;panel.level=NSFloatingWindowLevel;panel.hidesOnDeactivate=NO;panel.releasedWhenClosed=NO;panel.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorFullScreenAuxiliary;panel.delegate=self;
    NSView *body=[[NSView alloc]initWithFrame:NSMakeRect(0,0,width,height)];
#if __has_include(<AppKit/NSGlassEffectView.h>)
    if(@available(macOS 26.0,*)){
        NSGlassEffectView *glass=[[NSClassFromString(@"NSGlassEffectView") alloc]initWithFrame:body.frame];glass.cornerRadius=24;glass.style=NSGlassEffectViewStyleRegular;glass.contentView=body;panel.contentView=glass;
    }else
#endif
    {NSVisualEffectView *glass=[[NSVisualEffectView alloc]initWithFrame:body.frame];glass.material=NSVisualEffectMaterialPopover;glass.blendingMode=NSVisualEffectBlendingModeBehindWindow;glass.state=NSVisualEffectStateActive;glass.wantsLayer=YES;glass.layer.cornerRadius=24;glass.layer.masksToBounds=YES;[glass addSubview:body];panel.contentView=glass;}
    NSTextField *heading=[NSTextField labelWithString:@"Laat Sam even meekijken"];heading.frame=NSMakeRect(22,height-46,366,24);heading.font=[NSFont systemFontOfSize:19 weight:0.30];[body addSubview:heading];
    NSTextField *subtitle=[NSTextField labelWithString:@"Kies één venster of scherm • maximaal 45 sec."];subtitle.frame=NSMakeRect(22,height-67,366,18);subtitle.font=[NSFont systemFontOfSize:12];subtitle.textColor=NSColor.secondaryLabelColor;[body addSubview:subtitle];
    NSScrollView *scroll=[[NSScrollView alloc]initWithFrame:NSMakeRect(20,65,width-40,height-145)];scroll.drawsBackground=NO;scroll.hasVerticalScroller=YES;scroll.autohidesScrollers=YES;scroll.borderType=NSNoBorder;
    NSTableView *table=[[NSTableView alloc]initWithFrame:scroll.bounds];table.headerView=nil;table.backgroundColor=NSColor.clearColor;table.rowHeight=48;table.intercellSpacing=NSMakeSize(0,1);table.style=NSTableViewStyleInset;table.allowsEmptySelection=YES;table.allowsMultipleSelection=NO;table.delegate=self;table.dataSource=self;
    NSTableColumn *column=[[NSTableColumn alloc]initWithIdentifier:@"bron"];column.width=width-45;[table addTableColumn:column];scroll.documentView=table;[body addSubview:scroll];
    NSButton *cancel=[NSButton buttonWithTitle:@"Annuleer" target:self action:@selector(cancelChoice:)];cancel.bezelStyle=NSBezelStyleRounded;cancel.frame=NSMakeRect(width-202,19,88,36);cancel.keyEquivalent=@"\033";[body addSubview:cancel];
    NSButton *share=[NSButton buttonWithTitle:@"Deel" target:self action:@selector(shareChoice:)];share.bezelStyle=NSBezelStyleRounded;share.frame=NSMakeRect(width-107,19,87,36);share.enabled=NO;share.keyEquivalent=@"\r";[body addSubview:share];
    NSTextField *privacy=[NSTextField labelWithString:@"Alleen op deze Mac"];privacy.frame=NSMakeRect(22,28,185,19);privacy.font=[NSFont systemFontOfSize:11];privacy.textColor=NSColor.secondaryLabelColor;[body addSubview:privacy];
    self.panel=panel;self.table=table;self.shareButton=share;[table reloadData];
    NSPoint mouse=NSEvent.mouseLocation;NSScreen *screen=NSScreen.mainScreen;for(NSScreen *candidate in NSScreen.screens){if(NSPointInRect(mouse,candidate.frame)){screen=candidate;break;}}
    NSRect visible=screen.visibleFrame;[panel setFrameOrigin:NSMakePoint(NSMidX(visible)-width/2,NSMidY(visible)-height/2)];
    [panel orderFrontRegardless];[panel makeKeyWindow];[panel makeFirstResponder:table];
}
- (void)open:(void (^)(NSDictionary *))reply {
    if(self.active){reply(@{@"beschikbaar":@YES,@"status":@"Er wordt al een bron gedeeld of gekozen. Vraag gericht wat de gebruiker wil weten."});return;}
    // Only on a spoken request; the owner must grant system access themselves.
    if(!CGPreflightScreenCaptureAccess()&&!CGRequestScreenCaptureAccess()){
        reply(unavailable(@"Geef Focus eerst schermopnametoegang in macOS Systeeminstellingen > Privacy en beveiliging > Scherm- en systeemaudio-opname. Open Focus zo nodig opnieuw."));return;
    }
    self.active=YES;self.epoch++;self.answerToken=NSUUID.UUID.UUIDString;self.opening=reply;self.lines=[NSMutableOrderedSet new];
    self.frames=dispatch_queue_create("focus.screen.ocr",DISPATCH_QUEUE_SERIAL);
    __weak FocusScreen *weak=self;NSUInteger epoch=self.epoch;
    self.timer=[NSTimer scheduledTimerWithTimeInterval:25 repeats:NO block:^(NSTimer *t){FocusScreen *s=weak;if(s.epoch==epoch)[s end:@"Geen scherm of venster gekozen."];}];
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content,NSError *error){mainQueue(^{FocusScreen *s=weak;if(!s.active||s.epoch!=epoch)return;if(error||!content){[s end:@"Geef Focus toegang tot schermopname en probeer opnieuw."];return;}[s presentChoices:content];});}];
}
- (void)selectFilter:(SCContentFilter *)filter {
    mainQueue(^{
        if(!self.active||self.stream||!self.opening)return;
        [self.timer invalidate];self.timer=nil;
        SCStreamConfiguration *cfg=[SCStreamConfiguration new];
        CGSize size=filter.contentRect.size;
        CGFloat scale=MIN(filter.pointPixelScale,1920.0/MAX(1,MAX(size.width,size.height)));
        cfg.width=MAX(2,(NSInteger)floor(size.width*scale));cfg.height=MAX(2,(NSInteger)floor(size.height*scale));
        cfg.minimumFrameInterval=CMTimeMake(1,1);cfg.queueDepth=3;cfg.showsCursor=NO;cfg.capturesAudio=NO;
        self.stream=[[SCStream alloc] initWithFilter:filter configuration:cfg delegate:self];
        NSError *err=nil;if(![self.stream addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:self.frames error:&err]){[self end:@"Schermbeeld niet beschikbaar."];return;}
        NSUInteger epoch=self.epoch;__weak FocusScreen *weak=self;
        self.timer=[NSTimer scheduledTimerWithTimeInterval:45 repeats:NO block:^(NSTimer *t){FocusScreen *s=weak;if(s.epoch==epoch){NSString *token=s.answerToken;[s end:nil];s.answerToken=token;}}];
        [self.stream startCaptureWithCompletionHandler:^(NSError *error){mainQueue(^{FocusScreen *s=weak;if(!s.active||s.epoch!=epoch)return;if(error){[s end:@"Schermdelen niet toegestaan of mislukt."];return;}void (^reply)(NSDictionary *)=s.opening;s.opening=nil;if(reply)reply(@{@"beschikbaar":@YES,@"status":@"Meekijken gestart. Laat de gebruiker scrollen; zeg dat je meeleest. Gebruik vraag voor concrete vragen. Delen stopt automatisch binnen 45 seconden."});});}];
    });
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {mainQueue(^{if(stream==self.stream)[self end:@"Schermdelen gestopt."];});}
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(SCStreamOutputType)type {
    if(type!=SCStreamOutputTypeScreen||!CMSampleBufferIsValid(sampleBuffer))return;
    NSArray *attachments=(__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sampleBuffer,NO);
    NSNumber *status=attachments.firstObject[SCStreamFrameInfoStatus];
    if(status&&status.integerValue!=SCFrameStatusComplete)return;
    CVPixelBufferRef pixel=CMSampleBufferGetImageBuffer(sampleBuffer);if(!pixel)return;
    @autoreleasepool {
        CGImageRef image=NULL;if(VTCreateCGImageFromCVPixelBuffer(pixel,NULL,&image)!=noErr||!image)return;
        VNRecognizeTextRequest *request=[VNRecognizeTextRequest new];request.recognitionLevel=VNRequestTextRecognitionLevelAccurate;request.usesLanguageCorrection=YES;
        VNImageRequestHandler *handler=[[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
        [handler performRequests:@[request] error:NULL];
        NSMutableArray<NSString *> *fresh=[NSMutableArray new];
        for(VNRecognizedTextObservation *observation in request.results){VNRecognizedText *candidate=[observation topCandidates:1].firstObject;NSString *text=[candidate.string stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];if(text.length>1&&text.length<=1000)[fresh addObject:text];}
        // OCR retains the original resolution; visual inference gets a much smaller copy.
        size_t w=CGImageGetWidth(image),h=CGImageGetHeight(image);double factor=fmin(1.0,960.0/fmax(w,h));
        size_t smallW=MAX(1,(size_t)round(w*factor)),smallH=MAX(1,(size_t)round(h*factor));
        CGColorSpaceRef colors=CGColorSpaceCreateDeviceRGB();
        CGContextRef context=CGBitmapContextCreate(NULL,smallW,smallH,8,smallW*4,colors,(CGBitmapInfo)kCGImageAlphaNoneSkipLast);CGColorSpaceRelease(colors);
        CGImageRef compact=NULL;if(context){CGContextSetInterpolationQuality(context,kCGInterpolationHigh);CGContextDrawImage(context,CGRectMake(0,0,smallW,smallH),image);compact=CGBitmapContextCreateImage(context);CGContextRelease(context);}
        NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithCGImage:compact?:image];if(compact)CGImageRelease(compact);CGImageRelease(image);
        NSData *bytes=[bitmap representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@0.65}];
        NSString *jpeg=bytes.length<=550000?[bytes base64EncodedStringWithOptions:0]:nil;
        mainQueue(^{if(!self.active||self.stream!=stream)return;self.jpeg=jpeg;for(NSString *line in fresh){if(![self.lines containsObject:line])[self.lines addObject:line];}while(self.lines.count>180||[self.lines.array componentsJoinedByString:@"\n"].length>14000)[self.lines removeObjectAtIndex:0];});
    }
}
@end
// Fictitious cache test in the separate Rust test process: never opens a real stream.
int focus_screen_cache_verify(void){@autoreleasepool {focus_screen_set_owner(@"fictional-a");rememberFrame(@"fake-image",@"fake-text");if(!cacheValid()||![cachedOCR isEqual:@"fake-text"])return 1;cachedAt=[NSDate dateWithTimeIntervalSinceNow:-3601];if(cacheValid()||cachedJPEG)return 2;rememberFrame(@"another-fake",@"test");focus_screen_set_owner(@"fictional-b");if(cacheValid()||cachedJPEG)return 3;rememberFrame(@"fake-b",@"test");focus_screen_forget();if(cacheValid()||cachedJPEG)return 4;return 0;}}
BOOL focus_screen_active(void){if(@available(macOS 14.0,*))return sharing.active;return NO;}
NSString *focus_screen_answer_token(void){if(@available(macOS 14.0,*))return sharing.answerToken;return nil;}
BOOL focus_screen_answer_allowed(NSString *token){return token.length&&[token isEqual:focus_screen_answer_token()];}
void focus_screen_stop(void){if(@available(macOS 14.0,*)){[sharing end:nil];sharing=nil;}}
void focus_screen_set_owner(NSString *owner){if(![screenOwner isEqual:owner]){focus_screen_stop();clearCache();screenOwner=[owner copy];}}
void focus_screen_forget(void){focus_screen_stop();clearCache();screenOwner=nil;}
void focus_screen_tool(NSDictionary *params,void (^reply)(NSDictionary *),void (^analyse)(NSString *,NSString *,NSString *,BOOL)){
    if(@available(macOS 14.0,*)){
        NSString *action=[params[@"actie"] isKindOfClass:NSString.class]?params[@"actie"]:@"";
        if([action isEqual:@"start"]){if(!sharing)sharing=[FocusScreen new];[sharing open:reply];return;}
        if([action isEqual:@"stop"]){focus_screen_stop();reply(@{@"beschikbaar":@YES,@"status":@"Schermdelen gestopt; het laatst gekozen beeld blijft tijdelijk lokaal beschikbaar."});return;}
        if([action isEqual:@"vergeet"]){focus_screen_stop();clearCache();reply(@{@"beschikbaar":@YES,@"status":@"Het vorige schermbeeld is gewist."});return;}
        if([action isEqual:@"vraag"]&&sharing.active&&sharing.stream&&!sharing.jpeg.length){reply(unavailable(@"Het eerste schermbeeld wordt nog gelezen. Vraag het zo nog eens."));return;}
        if([action isEqual:@"vraag"]&&sharing.active&&sharing.stream&&sharing.jpeg.length){NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";if(vraag.length>0&&vraag.length<=400){analyse(vraag,[sharing.lines.array componentsJoinedByString:@"\n"],sharing.jpeg,NO);return;}}
        if([action isEqual:@"vraag"]&&cacheValid()){NSString *vraag=[params[@"vraag"] isKindOfClass:NSString.class]?params[@"vraag"]:@"";if(vraag.length&&vraag.length<=400){analyse(vraag,cachedOCR,cachedJPEG,YES);return;}}
        reply(unavailable(@"Geen recent gedeeld schermbeeld beschikbaar. Vraag de gebruiker om eerst een venster of scherm te delen."));
    }else reply(unavailable(@"Schermdelen vereist macOS 14 of nieuwer."));
}

#else
#import "scherm_meekijken.h"
int focus_screen_cache_verify(void){return 0;}
BOOL focus_screen_active(void){return NO;}
NSString *focus_screen_answer_token(void){return nil;}
BOOL focus_screen_answer_allowed(NSString *token){return NO;}
void focus_screen_stop(void){}
void focus_screen_set_owner(NSString *owner){}
void focus_screen_forget(void){}
void focus_screen_tool(NSDictionary *parameters,void (^reply)(NSDictionary *),void (^analyse)(NSString *,NSString *,NSString *,BOOL)){reply(@{@"beschikbaar":@NO,@"reden":@"De Mac-build mist de vereiste ScreenCaptureKit-versie."});}
#endif
