#import <Foundation/Foundation.h>
#import <MapKit/MapKit.h>
#import <CoreLocation/CoreLocation.h>
#include <math.h>
#import <os/log.h>

// Native MapKit requests: scheduled route monitoring and explicit work-map
// requests return same-response local geometry, never persisted.
// Both run on a blocking worker and dispatch Apple calls to the Cocoa main queue.
typedef struct { double seconden; double meters; } FocusRouteEta;
typedef struct { double lat; double lon; } FocusRoutePoint;
static NSMutableDictionary<NSString *, NSDictionary *> *bestemmingen;
static NSUInteger routeGeneration=0;
static NSString *normaliseer(NSString *s) {
    return [[s lowercaseString] stringByReplacingOccurrencesOfString:@"[^\\p{L}\\p{N}]" withString:@"" options:NSRegularExpressionSearch range:NSMakeRange(0,s.length)];
}
static NSString *schoonAdres(NSString *s) {
    return [s stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}
static NSString *huisnummerSleutel(NSString *s) {
    // Preserve slash and hyphen separators: 12/2 must never equal 122.
    return [[s lowercaseString] stringByReplacingOccurrencesOfString:@"\\s+" withString:@"" options:NSRegularExpressionSearch range:NSMakeRange(0,s.length)];
}
static NSString *landCode(NSString *s) {
    NSString *n=normaliseer(s);
    if([@[@"nederland",@"netherlands",@"nl"] containsObject:n])return @"NL";
    if([@[@"belgië",@"belgie",@"belgium",@"be"] containsObject:n])return @"BE";
    return nil;
}
// Dutch natural address notation, e.g. "Examplelaan 100 in Voorbeeldstad".
// Normalize only an explicit house-number/locality separator, so the exact
// street/number/postcode/city checks below apply equally to both forms.
static NSString *routeAdresVorm(NSString *adres) {
    NSString *s=schoonAdres(adres);
    NSRegularExpression *re=[NSRegularExpression regularExpressionWithPattern:@"^(.+?\\s+[0-9][\\p{L}0-9/-]*(?:\\s+[\\p{L}])?)\\s*,?\\s+in\\s+(.+)$" options:NSRegularExpressionCaseInsensitive error:NULL];
    return [re stringByReplacingMatchesInString:s options:0 range:NSMakeRange(0,s.length) withTemplate:@"$1, $2"];
}
// Match the entered components, not substrings of the entire address. If an
// explicit postcode is present it must match, even if the locality matches.
// A different municipal locality is acceptable only on an exact postcode.
static BOOL controleerAdresDelen(NSString *adres,NSString *straat,NSString *nummer,NSString *plaats,NSString *postcode,NSString *land) {
    if(!adres.length||!straat.length||!nummer.length)return NO;
    NSArray<NSString*> *delen=[routeAdresVorm(adres) componentsSeparatedByString:@","];if(delen.count<2)return NO;
    NSString *eerste=schoonAdres(delen.firstObject);
    NSRange n=[eerste rangeOfString:@"\\s+[0-9][\\p{L}0-9/-]*(?:\\s+[\\p{L}])?$" options:NSRegularExpressionSearch];
    if(n.location==NSNotFound||n.location==0)return NO;
    NSString *gevraagdeStraat=schoonAdres([eerste substringToIndex:n.location]);
    NSString *gevraagdNummer=schoonAdres([eerste substringFromIndex:n.location]);
    if(![normaliseer(gevraagdeStraat) isEqualToString:normaliseer(straat)]||![huisnummerSleutel(gevraagdNummer) isEqualToString:huisnummerSleutel(nummer)])return NO;
    NSMutableArray<NSString*> *rest=[[delen subarrayWithRange:NSMakeRange(1,delen.count-1)] mutableCopy];
    NSString *verwachtLand=landCode(rest.lastObject);if(verwachtLand){[rest removeLastObject];if(![verwachtLand isEqualToString:[land uppercaseString]])return NO;}
    NSString *stad=schoonAdres([rest componentsJoinedByString:@" "]);
    NSString *zipPat=[verwachtLand isEqualToString:@"BE"]?@"\\b[1-9][0-9]{3}\\b":@"\\b[1-9][0-9]{3}\\s*[A-Za-z]{2}\\b";
    NSRange zip=[stad rangeOfString:zipPat options:NSRegularExpressionSearch];
    if(zip.location!=NSNotFound){NSString *gevraagd=[stad substringWithRange:zip];if(!postcode.length||![normaliseer(gevraagd) isEqualToString:normaliseer(postcode)])return NO;return YES;}
    return plaats.length>0&&normaliseer(stad).length>0&&[normaliseer(stad) isEqualToString:normaliseer(plaats)];
}
// Fixture entry point: only pure address comparison, never a geocoder call.
int focus_route_address_matches(const char *adres,const char *straat,const char *nummer,const char *plaats,const char *postcode,const char *land){
    if(!adres||!straat||!nummer||!plaats||!postcode||!land)return 0;
    return controleerAdresDelen([NSString stringWithUTF8String:adres],[NSString stringWithUTF8String:straat],[NSString stringWithUTF8String:nummer],[NSString stringWithUTF8String:plaats],[NSString stringWithUTF8String:postcode],[NSString stringWithUTF8String:land])?1:0;
}
static BOOL controleerAdres(CLPlacemark *p, NSString *adres) {
    return p.location&&CLLocationCoordinate2DIsValid(p.location.coordinate)&&controleerAdresDelen(adres,p.thoroughfare,p.subThoroughfare,p.locality,p.postalCode,p.ISOcountryCode);
}
static int focus_route_request(double lat,double lon,const char *adres,CLLocationCoordinate2D target,double arrival,FocusRouteEta *out,FocusRoutePoint *punten,size_t capacity,size_t *count) {
    if (!out || (!adres&&!CLLocationCoordinate2DIsValid(target)) || [NSThread isMainThread]) return 0;
    BOOL geometry=punten && count;
    if(geometry){*count=0;if(capacity<2||capacity>16384)return 0;}
    NSString *location=adres?[[NSString alloc] initWithUTF8String:adres]:nil;
    if (adres&&!location.length) return 0;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    __block FocusRouteEta result={0,0};
    __block NSData *resultPoints=nil;
    __block int status=0;
    __block BOOL afgelopen=NO;
    __block CLGeocoder *geocoder=nil;
    __block MKDirections *route=nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            NSUInteger generatie=routeGeneration;
            void (^finish)(int,FocusRouteEta)=^(int code,FocusRouteEta eta) {
                if (afgelopen) return;
                afgelopen=YES;status=code;result=eta;
                dispatch_semaphore_signal(sem);
            };
            void (^calculate)(CLLocationCoordinate2D)=^(CLLocationCoordinate2D target) {
                if(afgelopen) return;
                if(generatie!=routeGeneration){finish(-6,(FocusRouteEta){0,0});return;}
                MKDirectionsRequest *req=[MKDirectionsRequest new];
                req.source=[[MKMapItem alloc] initWithPlacemark:[[MKPlacemark alloc] initWithCoordinate:CLLocationCoordinate2DMake(lat,lon)]];
                req.destination=[[MKMapItem alloc] initWithPlacemark:[[MKPlacemark alloc] initWithCoordinate:target]];
                req.transportType=MKDirectionsTransportTypeAutomobile;
                if(arrival>0) req.arrivalDate=[NSDate dateWithTimeIntervalSince1970:arrival];
                else req.departureDate=[NSDate date];
                route=[[MKDirections alloc] initWithRequest:req];
                if(geometry) {
                    req.requestsAlternateRoutes=NO;
                    [route calculateDirectionsWithCompletionHandler:^(MKDirectionsResponse *response,NSError *error) {
                        if(afgelopen)return;
                        MKRoute *best=response.routes.firstObject;
                        NSUInteger n=best.polyline.pointCount;
                        if(generatie!=routeGeneration){finish(-6,(FocusRouteEta){0,0});return;}
                        if(error||!best){finish(-4,(FocusRouteEta){0,0});return;}
                        if(n<2||n>capacity||!isfinite(best.expectedTravelTime)||best.expectedTravelTime<=0||!isfinite(best.distance)||best.distance<=0){finish(-5,(FocusRouteEta){0,0});return;}
                        NSMutableData *coords=[NSMutableData dataWithLength:n*sizeof(CLLocationCoordinate2D)];
                        [best.polyline getCoordinates:coords.mutableBytes range:NSMakeRange(0,n)];
                        const CLLocationCoordinate2D *c=coords.bytes;
                        NSMutableData *data=[NSMutableData dataWithLength:n*sizeof(FocusRoutePoint)];
                        FocusRoutePoint *dst=data.mutableBytes;
                        for(NSUInteger i=0;i<n;i++){
                            if(!CLLocationCoordinate2DIsValid(c[i]) || !isfinite(c[i].latitude) || !isfinite(c[i].longitude)){finish(-5,(FocusRouteEta){0,0});return;}
                            dst[i]=(FocusRoutePoint){c[i].latitude,c[i].longitude};
                        }
                        resultPoints=data;
                        finish(1,(FocusRouteEta){best.expectedTravelTime,best.distance});
                    }];
                } else {
                    [route calculateETAWithCompletionHandler:^(MKETAResponse *response,NSError *error) {
                        if(generatie!=routeGeneration){finish(-6,(FocusRouteEta){0,0});return;}
                        if(error||!response){finish(-4,(FocusRouteEta){0,0});return;}
                        if(!isfinite(response.expectedTravelTime)||response.expectedTravelTime<=0||!isfinite(response.distance)||response.distance<0){finish(-5,(FocusRouteEta){0,0});return;}
                        finish(1,(FocusRouteEta){response.expectedTravelTime,response.distance});
                    }];
                }
            };
            if(!location){calculate(target);return;}
            if(!bestemmingen) bestemmingen=[NSMutableDictionary new];
            NSDate *now=[NSDate date];
            for(NSString *key in [bestemmingen.allKeys copy]) if([now timeIntervalSinceDate:bestemmingen[key][@"time"]] > 45*60) [bestemmingen removeObjectForKey:key];
            NSDictionary *cached=bestemmingen[location];
            if(cached) { calculate(CLLocationCoordinate2DMake([cached[@"lat"] doubleValue],[cached[@"lon"] doubleValue]));return; }
            geocoder=[CLGeocoder new];
            [geocoder geocodeAddressString:routeAdresVorm(location) completionHandler:^(NSArray<CLPlacemark *> *placemarks,NSError *error) {
                if(afgelopen)return;
                if(generatie!=routeGeneration){finish(-6,(FocusRouteEta){0,0});return;}
                // Multiple geocoder candidates are harmless if, and only if,
                // exactly one matches the complete entered address. Never pick
                // the first approximate result or silently change destination.
                if(error){finish(-1,(FocusRouteEta){0,0});return;}
                CLPlacemark *exact=nil;NSUInteger aantal=0;
                for(CLPlacemark *p in placemarks)if(controleerAdres(p,location)){exact=p;aantal++;}
                if(aantal!=1){finish(aantal==0?-2:-3,(FocusRouteEta){0,0});return;}
                CLLocationCoordinate2D c=exact.location.coordinate;
                if (bestemmingen.count>=24) [bestemmingen removeAllObjects];
                bestemmingen[location]=@{@"time":now,@"lat":@(c.latitude),@"lon":@(c.longitude)};
                calculate(c);
            }];
        }
    });
    if (dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC))!=0) {
        dispatch_async(dispatch_get_main_queue(), ^{ if(!afgelopen){afgelopen=YES;[geocoder cancelGeocode];[route cancel];} });
        return -7;
    }
    if (status==1) {
        if(geometry){
            size_t n=resultPoints.length/sizeof(FocusRoutePoint);
            if(n<2||n>capacity)return -5;
            memcpy(punten,resultPoints.bytes,n*sizeof(FocusRoutePoint));*count=n;
        }
        *out=result;
    }
    return status;
}
int focus_route_eta(double lat,double lon,const char *adres,double arrival,FocusRouteEta *out){
    return focus_route_request(lat,lon,adres,kCLLocationCoordinate2DInvalid,arrival,out,NULL,0,NULL);
}
int focus_route_work_polyline(double lat,double lon,const char *adres,FocusRouteEta *out,FocusRoutePoint *punten,size_t capacity,size_t *count){
    return focus_route_request(lat,lon,adres,kCLLocationCoordinate2DInvalid,0,out,punten,capacity,count);
}
int focus_route_eta_polyline(double lat,double lon,const char *adres,double arrival,FocusRouteEta *out,FocusRoutePoint *punten,size_t capacity,size_t *count){
    return focus_route_request(lat,lon,adres,kCLLocationCoordinate2DInvalid,arrival,out,punten,capacity,count);
}
int focus_route_place_polyline(double lat,double lon,double targetLat,double targetLon,FocusRouteEta *out,FocusRoutePoint *punten,size_t capacity,size_t *count){
    return focus_route_request(lat,lon,NULL,CLLocationCoordinate2DMake(targetLat,targetLon),0,out,punten,capacity,count);
}
void focus_route_forget(void) {
    dispatch_async(dispatch_get_main_queue(), ^{routeGeneration++;[bestemmingen removeAllObjects];});
}

// One-shot physical Mac position. Core Location chooses available device
// signals; no guessed IP location or saved home address is used.
typedef struct { double lat; double lon; double nauwkeurigheid; double age_seconds; } FocusRouteLocation;
// Native acceptance remains at the existing precision and age thresholds.
// A fixture can exercise this exact gate without asking Core Location.
int focus_route_location_sample_valid(double lat,double lon,double accuracy,double age){return isfinite(lat)&&isfinite(lon)&&CLLocationCoordinate2DIsValid(CLLocationCoordinate2DMake(lat,lon))&&isfinite(accuracy)&&accuracy>=0&&accuracy<=1700&&isfinite(age)&&fabs(age)<=120;}

@interface FocusRouteLocator : NSObject<CLLocationManagerDelegate>
@property(nonatomic,strong) CLLocationManager *manager;
@property(nonatomic,copy) void (^voltooid)(int,FocusRouteLocation);
@property(nonatomic) BOOL gevraagd;
@property(nonatomic) BOOL toestemmingGevraagd;
@property(nonatomic) BOOL toestemmingVragen;
@property(nonatomic) BOOL transientLogged;
@property(nonatomic) BOOL restarted;
@end
@implementation FocusRouteLocator
-(void)stopManager {
    self.manager.delegate=nil;
    [self.manager stopUpdatingLocation];
    self.manager=nil;
}
-(void)stop {
    [self stopManager];
    self.voltooid=nil;
}
-(void)finish:(int)ok fix:(FocusRouteLocation)fix {
    void (^done)(int,FocusRouteLocation)=self.voltooid;
    [self stop]; if(done)done(ok,fix);
}
-(void)start {
    self.gevraagd=NO;
    self.manager=[CLLocationManager new];
    self.manager.desiredAccuracy=kCLLocationAccuracyHundredMeters;
    self.manager.delegate=self;
    [self locationManagerDidChangeAuthorization:self.manager];
}
-(void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    if(manager!=self.manager)return;
    switch(manager.authorizationStatus){
        case kCLAuthorizationStatusAuthorized:
            if(!self.gevraagd){
                self.gevraagd=YES;
                [manager startUpdatingLocation];
                CLLocation *existing=manager.location;
                if(existing)[self locationManager:manager didUpdateLocations:@[existing]];
                if(self.toestemmingVragen&&!self.restarted&&self.manager==manager){
                    __weak FocusRouteLocator *pending=self;
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,6*NSEC_PER_SEC),dispatch_get_main_queue(),^{
                        FocusRouteLocator *locator=pending;
                        if(!locator||locator.manager!=manager||manager.authorizationStatus!=kCLAuthorizationStatusAuthorized)return;
                        locator.restarted=YES;
                        [locator stopManager];
                        os_log_info(OS_LOG_DEFAULT,"Focus location status: retry");
                        [locator start];
                    });
                }
            }
            break;
        case kCLAuthorizationStatusNotDetermined:
            if(!self.toestemmingVragen){[self finish:2 fix:(FocusRouteLocation){0,0,0,0}];return;}
            if(!self.toestemmingGevraagd){self.toestemmingGevraagd=YES;[manager requestWhenInUseAuthorization];}break;
        default: [self finish:2 fix:(FocusRouteLocation){0,0,0,0}];
    }
}
// Keep collecting samples until the first valid fix or the shared deadline.
-(void)logTransient:(const char *)reason manager:(CLLocationManager *)manager {
    if(manager!=self.manager)return;
    if(!self.transientLogged){self.transientLogged=YES;os_log_info(OS_LOG_DEFAULT,"Focus location status: %{public}s",reason);}
}
-(void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    if(manager!=self.manager)return;
    CLLocation *point=nil;double age=0;const char *reason="invalid";
    for(CLLocation *candidate in locations){
        double candidateAge=candidate.timestamp?-[candidate.timestamp timeIntervalSinceNow]:NAN;
        if(!focus_route_location_sample_valid(candidate.coordinate.latitude,candidate.coordinate.longitude,candidate.horizontalAccuracy,candidateAge)){
            if(!isfinite(candidate.horizontalAccuracy)||candidate.horizontalAccuracy<0||candidate.horizontalAccuracy>1700)reason="poor_accuracy";else if(!isfinite(candidateAge)||fabs(candidateAge)>120)reason="stale_sample";continue;
        }
        if(!point||candidate.horizontalAccuracy<point.horizontalAccuracy||(candidate.horizontalAccuracy==point.horizontalAccuracy&&fabs(candidateAge)<fabs(age))){point=candidate;age=candidateAge;}
    }
    if(!point){[self logTransient:reason manager:manager];return;}
    os_log_info(OS_LOG_DEFAULT,"Focus location status: confirmed");
    // Reduce precision here, before returning even to the local WebView.
    [self finish:YES fix:(FocusRouteLocation){round(point.coordinate.latitude*1000)/1000,round(point.coordinate.longitude*1000)/1000,point.horizontalAccuracy+100,fabs(age)}];
}
-(void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    if(manager!=self.manager)return;
    if(error.code==kCLErrorLocationUnknown||error.code==kCLErrorNetwork){
        [self logTransient:error.code==kCLErrorNetwork?"temporarily_offline":"temporarily_unknown" manager:manager];
        return;
    }
    os_log_info(OS_LOG_DEFAULT,"Focus location status: %{public}s",error.code==kCLErrorDenied?"permission_denied":"other_error");
    [self finish:error.code==kCLErrorDenied?2:0 fix:(FocusRouteLocation){0,0,0,0}];
}
@end
static int focus_route_location_impl(FocusRouteLocation *out,BOOL prompt) {
    if(!out||[NSThread isMainThread])return 0;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    __block FocusRouteLocation fix={0,0,0,0};
    __block int ok=0;
    __block FocusRouteLocator *locator=nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        locator=[FocusRouteLocator new];locator.toestemmingVragen=prompt;
        locator.voltooid=^(int success,FocusRouteLocation result){fix=result;ok=success;locator=nil;dispatch_semaphore_signal(sem);};
        [locator start];
    });
    if(dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC))!=0) {
        os_log_info(OS_LOG_DEFAULT,"Focus location status: timeout");
        dispatch_async(dispatch_get_main_queue(), ^{[locator stop];locator=nil;});
        return 0;
    }
    if(ok==1)*out=fix;
    return ok;
}
int focus_route_location(FocusRouteLocation *out){return focus_route_location_impl(out,YES);}
// Explicit remote-owner map fallback: never prompt or open home mic/screen.
int focus_route_location_remote(FocusRouteLocation *out){return focus_route_location_impl(out,NO);}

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

// Public place lookup for the user-requested map. This never uses the current Mac fix.
typedef struct {double lat;double lon;double radius;} FocusMapPlace;
// Accent-equivalence only for public labels. Keep private route/address
// validation above unchanged, and require a unique exact provider result.
static NSString *normaliseerPubliekePlaats(NSString *s){
    return normaliseer([s stringByFoldingWithOptions:NSDiacriticInsensitiveSearch locale:[NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"]]);
}
// Accept the provider's exact municipal locality (not a similarly named street
// or a province). Filter all candidates first; multiple distinct exact places
// remain ambiguous. Only geographically equivalent duplicate municipal entries
// can be coalesced, and the original provider coordinate is returned.
static BOOL publiekePlaatsKandidaat(CLPlacemark *p,NSArray<NSString*> *parts,NSString *n,NSString **label){
    NSString *primary=normaliseerPubliekePlaats(parts.firstObject);
    NSString *candidate=[n isEqualToString:@"land"]?p.country:p.locality;
    BOOL address=[n isEqualToString:@"routeplaats"]&&p.thoroughfare.length&&p.subThoroughfare.length;
    if(address){
        NSString *street=[NSString stringWithFormat:@"%@ %@",p.thoroughfare,p.subThoroughfare];
        NSString *addressCity=[street stringByAppendingFormat:@" %@",p.locality?:@""];
        BOOL matchesStreet=[normaliseerPubliekePlaats(street) isEqualToString:primary]&&parts.count>1;
        BOOL matchesCity=p.locality.length&&[normaliseerPubliekePlaats(addressCity) isEqualToString:primary];
        if(!(matchesStreet||matchesCity))return NO;
        candidate=parts.firstObject;
    }else if(![n isEqualToString:@"land"]&&(p.thoroughfare.length||p.subThoroughfare.length))return NO;
    if(!candidate.length||![normaliseerPubliekePlaats(candidate) isEqualToString:primary]||!p.location||!CLLocationCoordinate2DIsValid(p.location.coordinate))return NO;
    NSArray<NSString*> *region=@[normaliseerPubliekePlaats(p.locality?:@""),normaliseerPubliekePlaats(p.subAdministrativeArea?:@""),normaliseerPubliekePlaats(p.administrativeArea?:@""),normaliseerPubliekePlaats(p.country?:@""),normaliseerPubliekePlaats(p.ISOcountryCode?:@""),normaliseerPubliekePlaats(p.postalCode?:@""),normaliseerPubliekePlaats([NSString stringWithFormat:@"%@ %@",p.postalCode?:@"",p.locality?:@""])];
    for(NSUInteger i=1;i<parts.count;i++){NSString *part=normaliseerPubliekePlaats(parts[i]);if(!part.length||![region containsObject:part])return NO;}
    if(label)*label=candidate;
    return YES;
}
static NSArray<NSString*> *publiekeIdentiteit(CLPlacemark *p){
    return @[normaliseerPubliekePlaats(p.locality?:@""),normaliseerPubliekePlaats(p.subAdministrativeArea?:@""),normaliseerPubliekePlaats(p.administrativeArea?:@""),normaliseerPubliekePlaats(p.ISOcountryCode?:p.country?:@""),normaliseerPubliekePlaats(p.thoroughfare?:@""),normaliseerPubliekePlaats(p.subThoroughfare?:@"")];
}
static CLPlacemark *publiekePlaatsKies(NSArray<CLPlacemark*> *rows,NSString *q,NSString *n,NSString **label,int *status){
    NSArray<NSString*> *parts=[q componentsSeparatedByString:@","];
    CLPlacemark *chosen=nil;NSString *chosenLabel=nil;
    for(CLPlacemark *p in rows){
        NSString *candidate=nil;if(!publiekePlaatsKandidaat(p,parts,n,&candidate))continue;
        if(!chosen){chosen=p;chosenLabel=candidate;continue;}
        // Exact full identity and near-identical center only, never choose
        // between different towns merely because one is closer/popular.
        if(![publiekeIdentiteit(chosen) isEqual:publiekeIdentiteit(p)]||[chosen.location distanceFromLocation:p.location]>250.0){*status=5;return nil;}
    }
    if(!chosen&&parts.count==1&&[n isEqualToString:@"routeplaats"]){
        // Natural speech e.g. "Antwerpen in België": only accept a split
        // when the same returned candidate verifies both exact components.
        NSRange separator=[q rangeOfString:@" in " options:NSCaseInsensitiveSearch|NSBackwardsSearch];
        if(separator.location!=NSNotFound&&separator.location>0&&NSMaxRange(separator)<q.length){
            NSString *qualified=[NSString stringWithFormat:@"%@, %@",[q substringToIndex:separator.location],[q substringFromIndex:NSMaxRange(separator)]];
            return publiekePlaatsKies(rows,qualified,n,label,status);
        }
    }
    if(chosen){*label=chosenLabel;*status=1;}else *status=2;
    return chosen;
}
static int publiekePlaatsFout(NSError *error){
    if([error.domain isEqualToString:kCLErrorDomain]&&(error.code==kCLErrorGeocodeFoundNoResult||error.code==kCLErrorGeocodeFoundPartialResult))return 2;
    return 4;
}
int focus_map_public_place(const char *query,const char *level,FocusMapPlace *out,char *label,size_t size){
    if(!query||!level||!out||!label||size<2||[NSThread isMainThread])return 4;
    NSString *q=[[NSString alloc]initWithUTF8String:query],*n=[[NSString alloc]initWithUTF8String:level];if(!q.length||q.length>180)return 2;
    __block BOOL done=NO,ok=NO;__block int status=2;__block FocusMapPlace result={0,0,0};__block NSString *name=nil;
    __block CLGeocoder *geocoder=nil;__block MKLocalSearch *search=nil;
    dispatch_semaphore_t sem=dispatch_semaphore_create(0);
    dispatch_async(dispatch_get_main_queue(),^{
        void (^finish)(CLLocationCoordinate2D,NSString*,double)=^(CLLocationCoordinate2D c,NSString*title,double radius){if(done)return;done=YES;if(title.length&&CLLocationCoordinate2DIsValid(c)){ok=YES;name=[title copy];result=(FocusMapPlace){c.latitude,c.longitude,radius};}dispatch_semaphore_signal(sem);};
        CLLocationCoordinate2D invalid=kCLLocationCoordinate2DInvalid;
        if([n isEqualToString:@"locatie"]){
            MKLocalSearchRequest *req=[MKLocalSearchRequest new];req.naturalLanguageQuery=q;search=[[MKLocalSearch alloc]initWithRequest:req];
            [search startWithCompletionHandler:^(MKLocalSearchResponse *response,NSError *error){
                if(done)return;NSString *primary=normaliseer([[q componentsSeparatedByString:@","] firstObject]);NSMutableArray<MKMapItem*> *matches=[NSMutableArray new];
                for(MKMapItem *item in response.mapItems){NSString *candidate=normaliseer(item.name?:@"");if(primary.length&&[candidate isEqualToString:primary]){
                    BOOL qualified=YES;NSArray<NSString*> *parts=[q componentsSeparatedByString:@","];NSString *region=normaliseer([@[item.placemark.locality?:@"",item.placemark.administrativeArea?:@"",item.placemark.country?:@""] componentsJoinedByString:@" "]);
                    for(NSUInteger i=1;i<parts.count;i++){NSString *part=normaliseer(parts[i]);if(part.length&&![region containsString:part])qualified=NO;}
                    if(qualified)[matches addObject:item];}}
                if(error){status=publiekePlaatsFout(error);finish(invalid,nil,0);return;}if(matches.count!=1){if(matches.count>1)status=5;finish(invalid,nil,0);return;}MKMapItem *item=matches.firstObject;finish(item.placemark.coordinate,item.name,0);
            }];
        }else{
            geocoder=[CLGeocoder new];
            NSLocale *locale=[n isEqualToString:@"routeplaats"]?[NSLocale localeWithLocaleIdentifier:@"nl_NL"]:nil;
            [geocoder geocodeAddressString:q inRegion:nil preferredLocale:locale completionHandler:^(NSArray<CLPlacemark*> *rows,NSError *error){
                if(done)return;if(error){status=publiekePlaatsFout(error);finish(invalid,nil,0);return;}
                NSString *candidate=nil;CLPlacemark *p=publiekePlaatsKies(rows,q,n,&candidate,&status);
                if(!p){finish(invalid,nil,0);return;}
                double radius=[p.region isKindOfClass:CLCircularRegion.class]?((CLCircularRegion*)p.region).radius:0;finish(p.location.coordinate,candidate,radius);
            }];
        }
    });
    if(dispatch_semaphore_wait(sem,dispatch_time(DISPATCH_TIME_NOW,9*NSEC_PER_SEC))!=0){dispatch_async(dispatch_get_main_queue(),^{done=YES;[geocoder cancelGeocode];[search cancel];});return 3;}
    if(!ok)return status;if(![name getCString:label maxLength:size encoding:NSUTF8StringEncoding])return 4;*out=result;return 1;
}
