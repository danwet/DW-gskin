fn main() {
    println!("cargo:rerun-if-changed=src/vensterknoppen.m");
    println!("cargo:rerun-if-changed=src/screen_lock.m");
    println!("cargo:rerun-if-changed=src/beeld_in_beeld.m");
    println!("cargo:rerun-if-changed=src/weergavevoorkeur.m");
    println!("cargo:rerun-if-changed=src/route_monitor.m");
    println!("cargo:rerun-if-changed=src/briefing_spraak.m");
    println!("cargo:rerun-if-changed=src/phonic_audio.m");
    println!("cargo:rerun-if-changed=src/FishRealtime.m");
    println!("cargo:rerun-if-changed=src/FishRealtime.h");
    println!("cargo:rerun-if-changed=src/work_web_stt.m");
    println!("cargo:rerun-if-changed=src/scherm_meekijken.m");
    println!("cargo:rerun-if-changed=src/scherm_meekijken.h");
    println!("cargo:rerun-if-changed=src/phonic_aec.c");
    println!("cargo:rerun-if-changed=src/phonic_aec.h");
    println!("cargo:rerun-if-changed=vendor/speexdsp");
    cc::Build::new()
        .file("src/phonic_aec.c")
        .warnings(false)
        .opt_level(2)
        .compile("focus_aec");
    cc::Build::new()
        .file("src/briefing_spraak.m")
        .file("src/phonic_audio.m")
        .file("src/FishRealtime.m")
        .file("src/work_web_stt.m")
        .file("src/vensterknoppen.m")
        .file("src/beeld_in_beeld.m")
        .file("src/weergavevoorkeur.m")
        .file("src/route_monitor.m")
        .file("src/screen_lock.m")
        .flag("-fobjc-arc")
        .compile("gskin_vensterknoppen");
    // The old standalone Command Line Tools SDK predates the native sharing picker.
    let xcode_sdk=std::process::Command::new("xcrun").env("DEVELOPER_DIR","/Applications/Xcode.app/Contents/Developer").args(["--sdk","macosx","--show-sdk-path"]).output().ok().filter(|o|o.status.success()).map(|o|String::from_utf8_lossy(&o.stdout).trim().to_owned());
    let mut screen=cc::Build::new();screen.file("src/scherm_meekijken.m").flag("-fobjc-arc");
    if let Some(sdk)=xcode_sdk.filter(|s|std::path::Path::new(s).is_dir()){
        screen.flag("-isysroot").flag(&sdk);
        println!("cargo:rustc-link-search=framework={sdk}/System/Library/Frameworks");
    }
    screen.compile("focus_scherm_meekijken");
    println!("cargo:rustc-link-lib=framework=CoreImage");
    println!("cargo:rustc-link-lib=framework=CoreGraphics");
    println!("cargo:rustc-link-lib=framework=MapKit");
    println!("cargo:rustc-link-lib=framework=CoreLocation");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=AVFoundation");
    println!("cargo:rustc-link-lib=framework=CoreAudio");
    println!("cargo:rustc-link-lib=framework=AudioToolbox");
    println!("cargo:rustc-link-lib=framework=Speech");
    for framework in ["ScreenCaptureKit","Vision","VideoToolbox","CoreMedia","CoreVideo"] {println!("cargo:rustc-link-lib=framework={framework}");}
    tauri_build::build();
}
