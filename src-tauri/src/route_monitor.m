#import <Foundation/Foundation.h>
#import <MapKit/MapKit.h>
#import <CoreLocation/CoreLocation.h>
#include <math.h>

// Native MapKit ETA only: no route geometry or traffic data is retained/profiled.
// This function runs on a blocking worker, dispatches Apple calls to the Cocoa
// main queue and returns only a verified numeric result. A timeout is a failure.
typedef struct { double seconden; double meters; } FocusRouteEta;
static NSMutableDictionary<NSString *, NSDictionary *> *bestemmingen;
static NSUInteger routeGeneration=0;
static NSString *normaliseer(NSString *s) {
    return [[s lowercaseString] stringByReplacingOccurrencesOfString:@"[^\\p{L}\\p{N}]" withString:@"" options:NSRegularExpressionSearch range:NSMakeRange(0,s.length)];
}
static BOOL controleerAdres(CLPlacemark *p, NSString *adres) {
    if (!p.location || !CLLocationCoordinate2DIsValid(p.location.coordinate) || !p.thoroughfare.length || !p.subThoroughfare.length || !p.locality.length) return NO;
    NSString *clean=normaliseer(adres);
    // Reject approximate/ambiguous geocodes: the entered street, house number
    // and either locality or postcode must be present in the returned address.
    NSString *straatNummer=normaliseer([p.thoroughfare stringByAppendingString:p.subThoroughfare]);
    NSString *plaats=normaliseer(p.locality);
    NSString *postcode=normaliseer(p.postalCode ?: @"");
    return [clean containsString:straatNummer] && ((plaats.length>1 && [clean containsString:plaats]) || (postcode.length>3 && [clean containsString:postcode]));
}
int focus_route_eta(double lat,double lon,const char *adres,double arrival,FocusRouteEta *out) {
    if (!out || !adres || [NSThread isMainThread]) return 0;
    NSString *location=[[NSString alloc] initWithUTF8String:adres];
    if (!location.length) return 0;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    __block FocusRouteEta result={0,0};
    __block BOOL ok=NO,afgelopen=NO;
    __block CLGeocoder *geocoder=nil;
    __block MKDirections *route=nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            NSUInteger generatie=routeGeneration;
            void (^finish)(BOOL,FocusRouteEta)=^(BOOL success,FocusRouteEta eta) {
                if (afgelopen) return;
                afgelopen=YES;ok=success;result=eta;
                dispatch_semaphore_signal(sem);
            };
            void (^calculate)(CLLocationCoordinate2D)=^(CLLocationCoordinate2D target) {
                if(afgelopen) return;
                if(generatie!=routeGeneration){finish(NO,(FocusRouteEta){0,0});return;}
                MKDirectionsRequest *req=[MKDirectionsRequest new];
                req.source=[[MKMapItem alloc] initWithPlacemark:[[MKPlacemark alloc] initWithCoordinate:CLLocationCoordinate2DMake(lat,lon)]];
                req.destination=[[MKMapItem alloc] initWithPlacemark:[[MKPlacemark alloc] initWithCoordinate:target]];
                req.transportType=MKDirectionsTransportTypeAutomobile;
                if(arrival>0) req.arrivalDate=[NSDate dateWithTimeIntervalSince1970:arrival];
                else req.departureDate=[NSDate date];
                route=[[MKDirections alloc] initWithRequest:req];
                [route calculateETAWithCompletionHandler:^(MKETAResponse *response,NSError *error) {
                    if (generatie!=routeGeneration || error || !response || !isfinite(response.expectedTravelTime) || response.expectedTravelTime<=0 || !isfinite(response.distance) || response.distance<0) {finish(NO,(FocusRouteEta){0,0});return;}
                    finish(YES,(FocusRouteEta){response.expectedTravelTime,response.distance});
                }];
            };
            if(!bestemmingen) bestemmingen=[NSMutableDictionary new];
            NSDate *now=[NSDate date];
            for(NSString *key in [bestemmingen.allKeys copy]) if([now timeIntervalSinceDate:bestemmingen[key][@"time"]] > 45*60) [bestemmingen removeObjectForKey:key];
            NSDictionary *cached=bestemmingen[location];
            if(cached) { calculate(CLLocationCoordinate2DMake([cached[@"lat"] doubleValue],[cached[@"lon"] doubleValue]));return; }
            geocoder=[CLGeocoder new];
            [geocoder geocodeAddressString:location completionHandler:^(NSArray<CLPlacemark *> *placemarks,NSError *error) {
                if(afgelopen)return;
                if(generatie!=routeGeneration){finish(NO,(FocusRouteEta){0,0});return;}
                // No guess at a first result when several addresses are found.
                if (error || placemarks.count!=1 || !controleerAdres(placemarks.firstObject,location)) {finish(NO,(FocusRouteEta){0,0});return;}
                CLLocationCoordinate2D c=placemarks.firstObject.location.coordinate;
                if (bestemmingen.count>=24) [bestemmingen removeAllObjects];
                bestemmingen[location]=@{@"time":now,@"lat":@(c.latitude),@"lon":@(c.longitude)};
                calculate(c);
            }];
        }
    });
    if (dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC))!=0) {
        dispatch_async(dispatch_get_main_queue(), ^{ if(!afgelopen){afgelopen=YES;[geocoder cancelGeocode];[route cancel];} });
        return 0;
    }
    if (ok) *out=result;
    return ok?1:0;
}
void focus_route_forget(void) {
    dispatch_async(dispatch_get_main_queue(), ^{routeGeneration++;[bestemmingen removeAllObjects];});
}

// One-shot physical Mac position. Core Location chooses available device
// signals; no guessed IP location or saved home address is used.
typedef struct { double lat; double lon; double nauwkeurigheid; } FocusRouteLocation;
@interface FocusRouteLocator : NSObject<CLLocationManagerDelegate>
@property(nonatomic,strong) CLLocationManager *manager;
@property(nonatomic,copy) void (^voltooid)(int,FocusRouteLocation);
@property(nonatomic) BOOL gevraagd;
@property(nonatomic) BOOL toestemmingGevraagd;
@end
@implementation FocusRouteLocator
-(void)stop {
    self.manager.delegate=nil;
    [self.manager stopUpdatingLocation];
    self.manager=nil;
    self.voltooid=nil;
}
-(void)finish:(int)ok fix:(FocusRouteLocation)fix {
    void (^done)(int,FocusRouteLocation)=self.voltooid;
    [self stop]; if(done)done(ok,fix);
}
-(void)start {
    self.manager=[CLLocationManager new];
    self.manager.desiredAccuracy=kCLLocationAccuracyHundredMeters;
    self.manager.delegate=self;
    [self locationManagerDidChangeAuthorization:self.manager];
}
-(void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    if(manager!=self.manager)return;
    switch(manager.authorizationStatus){
        case kCLAuthorizationStatusAuthorized:
            if(!self.gevraagd){self.gevraagd=YES;[manager requestLocation];}break;
        case kCLAuthorizationStatusNotDetermined:
            if(!self.toestemmingGevraagd){self.toestemmingGevraagd=YES;[manager requestWhenInUseAuthorization];}break;
        default: [self finish:2 fix:(FocusRouteLocation){0,0,0}];
    }
}
-(void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    CLLocation *point=locations.lastObject;
    if(manager!=self.manager)return;
    if(!point || !CLLocationCoordinate2DIsValid(point.coordinate) || point.horizontalAccuracy<0 || point.horizontalAccuracy>1700 || fabs([point.timestamp timeIntervalSinceNow])>120) {
        [self finish:NO fix:(FocusRouteLocation){0,0,0}];return;
    }
    // Reduce precision here, before returning even to the local WebView.
    [self finish:YES fix:(FocusRouteLocation){round(point.coordinate.latitude*1000)/1000,round(point.coordinate.longitude*1000)/1000,point.horizontalAccuracy+100}];
}
-(void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    if(manager==self.manager)[self finish:error.code==kCLErrorDenied?2:0 fix:(FocusRouteLocation){0,0,0}];
}
@end
int focus_route_location(FocusRouteLocation *out) {
    if(!out||[NSThread isMainThread])return 0;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    __block FocusRouteLocation fix={0,0,0};
    __block int ok=0;
    __block FocusRouteLocator *locator=nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        locator=[FocusRouteLocator new];
        locator.voltooid=^(int success,FocusRouteLocation result){fix=result;ok=success;locator=nil;dispatch_semaphore_signal(sem);};
        [locator start];
    });
    if(dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC))!=0) {
        dispatch_async(dispatch_get_main_queue(), ^{[locator stop];locator=nil;});
        return 0;
    }
    if(ok==1)*out=fix;
    return ok;
}

// Reverse geocoding is only called for an explicit current-location question.
// Drop the address/street, postcode, POI, and coordinate before returning.
int focus_route_place(double lat,double lon,char *plaats,size_t plaatsSize,char *land,size_t landSize) {
    if(!plaats||plaatsSize<2||!land||landSize<2||[NSThread isMainThread])return 0;
    plaats[0]=0;land[0]=0;
    __block NSString *stad=nil,*country=nil;
    __block BOOL klaar=NO;
    __block CLGeocoder *geocoder=nil;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    dispatch_async(dispatch_get_main_queue(), ^{
        NSUInteger generatie=routeGeneration;
        geocoder=[CLGeocoder new];
        CLLocation *local=[[CLLocation alloc] initWithLatitude:lat longitude:lon];
        [geocoder reverseGeocodeLocation:local completionHandler:^(NSArray<CLPlacemark *> *placemarks,NSError *error) {
            if(klaar)return;klaar=YES;
            if(!error&&generatie==routeGeneration&&placemarks.count){
                // If multiple results disagree, do not guess a locality.
                NSString *candidate=placemarks.firstObject.locality?:placemarks.firstObject.subAdministrativeArea;
                NSString *nation=placemarks.firstObject.country;
                BOOL consistent=candidate.length>0&&nation.length>0;
                for(CLPlacemark *p in placemarks){
                    NSString *other=p.locality?:p.subAdministrativeArea;
                    if(![candidate isEqualToString:other]||![nation isEqualToString:p.country]){consistent=NO;break;}
                }
                if(consistent){stad=[candidate copy];country=[nation copy];}
            }
            dispatch_semaphore_signal(sem);
        }];
    });
    if(dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_SEC))!=0) {
        dispatch_async(dispatch_get_main_queue(), ^{klaar=YES;[geocoder cancelGeocode];});
        return 0;
    }
    if(!stad.length||!country.length||![stad getCString:plaats maxLength:plaatsSize encoding:NSUTF8StringEncoding]||![country getCString:land maxLength:landSize encoding:NSUTF8StringEncoding]){plaats[0]=0;land[0]=0;return 0;}
    return 1;
}
