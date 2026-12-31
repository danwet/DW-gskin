#import "../src-tauri/src/route_monitor.m"
#include <assert.h>
@interface FixturePlace:NSObject
@property(nonatomic,copy) NSString *locality,*subAdministrativeArea,*administrativeArea,*country,*ISOcountryCode,*thoroughfare,*subThoroughfare,*postalCode;
@property(nonatomic,strong) CLLocation *location;
@end
@implementation FixturePlace
@end
static CLPlacemark *make(NSString *city,NSString *area,NSString *country,double lat,double lon){FixturePlace *p=[FixturePlace new];p.locality=city;p.subAdministrativeArea=area;p.administrativeArea=area;p.country=country;p.ISOcountryCode=country;p.location=[[CLLocation alloc]initWithLatitude:lat longitude:lon];return (CLPlacemark*)p;}
// Run locally with clang -fobjc-arc -framework Foundation -framework CoreLocation -framework MapKit scripts/verify-public-route-place.m -o /tmp/focus-route-place-test
// Default is entirely synthetic. --public-antwerpen requests just the public city name, never GPS or directions.
int main(int argc,char **argv){@autoreleasepool{
 CLPlacemark *a=make(@"Voorbeeldstad",@"Regio A",@"Land A",52,4),*b=make(@"Andere Stad",@"Regio A",@"Land A",53,5),*c=make(@"Voorbeeldstad",@"Regio B",@"Land B",50,6),*d=make(@"Voorbeeldstad",@"Regio A",@"Land A",52.0001,4.0001);
 int st=0;NSString *label=nil; assert(publiekePlaatsKies(@[b,a],@"Voorbeeldstad",@"routeplaats",&label,&st)==a&&st==1);
 assert(!publiekePlaatsKies(@[a,c],@"Voorbeeldstad",@"routeplaats",&label,&st)&&st==5);
 assert(publiekePlaatsKies(@[a,c],@"Voorbeeldstad in Land A",@"routeplaats",&label,&st)==a&&st==1);
 assert(publiekePlaatsKies(@[a,c],@"Voorbeeldstad in Land A",@"stad",&label,&st)==a&&st==1);
 assert(publiekePlaatsKies(@[a,d],@"Voorbeeldstad",@"routeplaats",&label,&st)==a&&st==1);
 assert(!publiekePlaatsKies(@[a],@"Niet de plaats",@"routeplaats",&label,&st)&&st==2);
 puts("Synthetic exact municipality, distinct ambiguity, qualifier and duplicate proof green.");
 if(argc!=2)return 0;
 const char *query=NULL,*level="routeplaats";if(!strcmp(argv[1],"--public-antwerpen"))query="Antwerpen";else if(!strcmp(argv[1],"--public-antwerpen-be"))query="Antwerpen in België";else if(!strcmp(argv[1],"--public-hasselt-be")){query="Hasselt in België";level="stad";}else return 0;
 __block BOOL done=NO;__block int status=0;dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{FocusMapPlace p={0};char name[256]={0};status=focus_map_public_place(query,level,&p,name,sizeof name);printf("Actual Focus public place status=%d label=%s center=%.5f %.5f\n",status,name,p.lat,p.lon);dispatch_async(dispatch_get_main_queue(),^{done=YES;});});
 NSDate* end=[NSDate dateWithTimeIntervalSinceNow:13];while(!done&&[end timeIntervalSinceNow]>0)[[NSRunLoop currentRunLoop]runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.1]];
 return done&&status==1?0:1;
}}
