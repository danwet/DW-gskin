#import <WebKit/WebKit.h>
#import <objc/runtime.h>

@interface GskinBeeldInBeeld : NSObject <WKScriptMessageHandler>
@property (nonatomic, strong) WKFrameInfo *videovak;
@end

static NSString *videoID(WKFrameInfo *vak) {
    NSURL *url = vak.request.URL;
    if (vak.isMainFrame || ![url.scheme isEqualToString:@"https"] ||
        !([url.host isEqualToString:@"www.youtube.com"] || [url.host isEqualToString:@"www.youtube-nocookie.com"]) || ![url.path hasPrefix:@"/embed/"]) return nil;
    return [url.path substringFromIndex:7];
}

@implementation GskinBeeldInBeeld
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)melding {
    if (videoID(melding.frameInfo)) self.videovak = melding.frameInfo;
}
@end

static char koppeling;

void gskin_installeer_beeld_in_beeld(void *pointer) {
    WKWebView *webview = (__bridge WKWebView *)pointer;
    GskinBeeldInBeeld *bediening = [GskinBeeldInBeeld new];
    objc_setAssociatedObject(webview, &koppeling, bediening, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    WKContentWorld *wereld = WKContentWorld.defaultClientWorld;
    WKUserContentController *inhoud = webview.configuration.userContentController;
    [inhoud addScriptMessageHandler:bediening contentWorld:wereld name:@"gskinVideoSpeelt"];
    NSString *script = @"if ((location.origin === 'https://www.youtube.com' || location.origin === 'https://www.youtube-nocookie.com') && /^\\/embed\\/[\\w-]{11}$/.test(location.pathname)) {"
        "document.addEventListener('playing', event => { if (event.target instanceof HTMLVideoElement) "
        "window.webkit.messageHandlers.gskinVideoSpeelt.postMessage('playing'); }, true); }";
    [inhoud addUserScript:[[WKUserScript alloc] initWithSource:script injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                             forMainFrameOnly:NO inContentWorld:wereld]];
}

void gskin_open_beeld_in_beeld(void *pointer, const char *video, void *context, void (*klaar)(void *, bool)) {
    WKWebView *webview = (__bridge WKWebView *)pointer;
    GskinBeeldInBeeld *bediening = objc_getAssociatedObject(webview, &koppeling);
    WKFrameInfo *vak = bediening.videovak;
    if (![videoID(vak) isEqualToString:[NSString stringWithUTF8String:video]]) {
        klaar(context, false);
        return;
    }
    // WKWebView bedient de HTMLVideoElement van de speler in zijn eigen frame.
    // De bestaande video, bediening en afspeeltijd blijven in WebKit aanwezig.
    [webview callAsyncJavaScript:@"const video = document.querySelector('video');"
         "if (!video?.webkitSupportsPresentationMode?.('picture-in-picture')) return false;"
         "video.webkitSetPresentationMode('picture-in-picture');"
         "for (let i=0; i<10 && video.webkitPresentationMode!=='picture-in-picture'; i++) "
         "await new Promise(resolve => setTimeout(resolve, 70));"
         "return video.webkitPresentationMode === 'picture-in-picture';"
                    arguments:@{} inFrame:vak inContentWorld:WKContentWorld.defaultClientWorld
            completionHandler:^(id resultaat, NSError *fout) {
                klaar(context, !fout && [resultaat isEqual:@YES]);
            }];
}
