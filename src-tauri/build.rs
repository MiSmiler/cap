use ico::{IconDir, IconDirEntry, IconImage, ResourceType};
use std::{fs, io};

// Temporary folded paper hat. Keep generated binaries out of the source tree.
fn placeholder_icon() -> io::Result<()> {
    let mut icons = IconDir::new(ResourceType::Icon);
    for size in [16, 32, 48, 64, 128, 256] {
        let mut pixels = Vec::new();
        for row in 0..size {
            for col in 0..size {
                let x = (col as f32 + 0.5) / size as f32 - 0.5;
                let y = (row as f32 + 0.5) / size as f32;
                let shade = if (0.59..0.8).contains(&y) && x.abs() < 0.48 - (y - 0.59) * 0.64 {
                    51
                } else if y < 0.59 && x.abs() < y - 0.16 {
                    if x < 0.0 { 88 } else { 150 }
                } else {
                    0
                };
                pixels.extend([shade, shade, shade, if shade == 0 { 0 } else { 255 }]);
            }
        }
        let image = IconImage::from_rgba_data(size, size, pixels);
        icons.add_entry(IconDirEntry::encode_as_png(&image)?);
    }
    fs::create_dir_all("gen/icons")?;
    let mut bytes = Vec::new();
    icons.write(&mut bytes)?;
    let png = icons.entries().last().unwrap().data();
    for (name, data) in [("icon.ico", bytes.as_slice()), ("icon.png", png)] {
        let path = format!("gen/icons/{name}");
        if fs::read(&path).as_deref().ok() != Some(data) {
            fs::write(path, data)?;
        }
    }
    Ok(())
}

fn main() {
    placeholder_icon().expect("Failed to generate the temporary app icon");
    tauri_build::build()
}
