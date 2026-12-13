#import <Foundation/Foundation.h>
#include <stdbool.h>

static NSString *const Weggewerkt = @"ToonWeggewerkt";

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
