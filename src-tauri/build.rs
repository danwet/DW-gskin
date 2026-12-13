fn main() {
    println!("cargo:rerun-if-changed=src/vensterknoppen.m");
    println!("cargo:rerun-if-changed=src/beeld_in_beeld.m");
    println!("cargo:rerun-if-changed=src/weergavevoorkeur.m");
    println!("cargo:rerun-if-changed=src/briefing_spraak.m");
    cc::Build::new()
        .file("src/briefing_spraak.m")
        .file("src/vensterknoppen.m")
        .file("src/beeld_in_beeld.m")
        .file("src/weergavevoorkeur.m")
        .flag("-fobjc-arc")
        .compile("gskin_vensterknoppen");
    println!("cargo:rustc-link-lib=framework=CoreImage");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=AVFoundation");
    tauri_build::build();
}
