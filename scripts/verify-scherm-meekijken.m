// Fictieve pagina: use the same local Apple Vision/JPEG path as screen sharing.
#import <AppKit/AppKit.h>
#import <Vision/Vision.h>
int main(){@autoreleasepool {
    NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:1000 pixelsHigh:600 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];[NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap]];
    [NSColor.whiteColor setFill];NSRectFill(NSMakeRect(0,0,1000,600));NSDictionary *attrs=@{NSFontAttributeName:[NSFont systemFontOfSize:38],NSForegroundColorAttributeName:NSColor.blackColor};
    [@"Fictieve bibliotheek De Wilg" drawAtPoint:NSMakePoint(40,460) withAttributes:attrs];[@"De bibliotheek opent op dinsdag." drawAtPoint:NSMakePoint(40,350) withAttributes:attrs];[@"De toegang is gratis." drawAtPoint:NSMakePoint(40,260) withAttributes:attrs];[NSGraphicsContext restoreGraphicsState];
    VNRecognizeTextRequest *r=[VNRecognizeTextRequest new];r.recognitionLevel=VNRequestTextRecognitionLevelAccurate;VNImageRequestHandler *h=[[VNImageRequestHandler alloc]initWithCGImage:bitmap.CGImage options:@{}];[h performRequests:@[r] error:NULL];NSMutableArray *lines=[NSMutableArray new];for(VNRecognizedTextObservation *o in r.results){NSString *line=[o topCandidates:1].firstObject.string;if(line)[lines addObject:line];}
    NSData *jpg=[bitmap representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@0.65}];NSDictionary *out=@{@"image":[jpg base64EncodedStringWithOptions:0],@"ocr":[lines componentsJoinedByString:@"\n"]};NSData *data=[NSJSONSerialization dataWithJSONObject:out options:0 error:NULL];fwrite(data.bytes,1,data.length,stdout);
}}
