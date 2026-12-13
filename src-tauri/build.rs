fn main() {
    println!("cargo:rerun-if-changed=src/vensterknoppen.m");
    println!("cargo:rerun-if-changed=src/beeld_in_beeld.m");
    println!("cargo:rerun-if-changed=src/weergavevoorkeur.m");
    cc::Build::new()
        .file("src/vensterknoppen.m")
        .file("src/beeld_in_beeld.m")
        .file("src/weergavevoorkeur.m")
        .flag("-fobjc-arc")
        .compile("gskin_vensterknoppen");
    println!("cargo:rustc-link-lib=framework=CoreImage");
    println!("cargo:rustc-link-lib=framework=WebKit");
    tauri_build::build();
}
