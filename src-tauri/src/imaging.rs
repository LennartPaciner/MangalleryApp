use image::{imageops::FilterType, metadata::Orientation, DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::io::Cursor;

/// Maximale Kantenlänge der gespeicherten Bilder
const MAX_DIM: u32 = 2000;
/// Manga-Seiten: nur die Breite begrenzen, damit lange Seiten (Webtoons) lesbar bleiben
const MANGA_MAX_WIDTH: u32 = 2000;
/// Größte Kantenlänge, die WebP speichern kann
const WEBP_MAX_DIM: u32 = 16383;
const QUALITY: f32 = 80.0;

/// Wofür ein Bild aufbereitet wird
#[derive(Clone, Copy, PartialEq)]
pub enum Layout {
    /// Galerie: längere Kante höchstens `MAX_DIM`
    Gallery,
    /// Manga-Seite: Breite höchstens `MANGA_MAX_WIDTH`, Höhe nur durch WebP begrenzt
    Manga,
}

/// Vorschaubilder decken mindestens diese Fläche ab (Kacheln nutzen object-fit: cover)
const THUMB_MIN_WIDTH: u32 = 400;
const THUMB_MIN_HEIGHT: u32 = 600;
const THUMB_QUALITY: f32 = 75.0;

/// Für die Datenbank aufbereitetes Bild
pub struct ProcessedImage {
    pub mime: &'static str,
    pub data: Vec<u8>,
    pub thumb: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Dekodiert eine Bilddatei, skaliert sie je nach `layout` herunter und komprimiert sie als WebP.
/// Ist das Original bereits klein genug und nicht größer als das WebP, wird es unverändert
/// übernommen (vermeidet erneute verlustbehaftete Kompression).
pub fn process(original: &[u8], layout: Layout) -> Result<ProcessedImage, String> {
    let reader = ImageReader::new(Cursor::new(original))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let format = reader.format().ok_or("Unbekanntes Bildformat")?;
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);

    let (max_width, max_height) = match layout {
        Layout::Gallery => (MAX_DIM, MAX_DIM),
        Layout::Manga => (MANGA_MAX_WIDTH, WEBP_MAX_DIM),
    };
    let fits = img.width() <= max_width && img.height() <= max_height;
    if !fits {
        img = img.resize(max_width, max_height, FilterType::Lanczos3);
    }

    let webp = encode_webp(&img, QUALITY)?;
    let keep_original = fits && orientation == Orientation::NoTransforms && original.len() <= webp.len();
    let (mime, data) = match (keep_original, mime_of(format)) {
        (true, Some(mime)) => (mime, original.to_vec()),
        _ => ("image/webp", webp),
    };

    Ok(ProcessedImage {
        mime,
        data,
        thumb: encode_webp(&thumbnail(&img, layout), THUMB_QUALITY)?,
        width: img.width(),
        height: img.height(),
    })
}

/// Verkleinert so weit, dass das Bild die Mindestfläche gerade noch abdeckt (nie vergrößern).
/// Sehr lange Manga-Seiten (Webtoons) zeigen nur ihren oberen Teil im Kachelformat.
fn thumbnail(img: &DynamicImage, layout: Layout) -> DynamicImage {
    let tile_height = img.width() as u64 * THUMB_MIN_HEIGHT as u64 / THUMB_MIN_WIDTH as u64;
    if layout == Layout::Manga && img.height() as u64 > tile_height * 2 {
        return thumbnail(&img.crop_imm(0, 0, img.width(), tile_height as u32), layout);
    }
    let (w, h) = (img.width() as f64, img.height() as f64);
    let scale = (THUMB_MIN_WIDTH as f64 / w).max(THUMB_MIN_HEIGHT as f64 / h);
    if scale >= 1.0 {
        return img.clone();
    }
    img.thumbnail_exact((w * scale).round() as u32, (h * scale).round() as u32)
}

fn encode_webp(img: &DynamicImage, quality: f32) -> Result<Vec<u8>, String> {
    let mut config = webp::WebPConfig::new().map_err(|_| "WebP-Konfiguration fehlgeschlagen")?;
    config.quality = quality;
    config.method = 6; // langsamste, aber kompakteste Kodierung
    config.use_sharp_yuv = 1; // schärfere Farbkanten

    let (w, h) = (img.width(), img.height());
    let memory = if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        webp::Encoder::from_rgba(&rgba, w, h).encode_advanced(&config)
    } else {
        let rgb = img.to_rgb8();
        webp::Encoder::from_rgb(&rgb, w, h).encode_advanced(&config)
    }
    .map_err(|e| format!("WebP-Kodierung fehlgeschlagen: {e:?}"))?;

    Ok(memory.to_vec())
}

fn mime_of(format: ImageFormat) -> Option<&'static str> {
    match format {
        ImageFormat::Jpeg => Some("image/jpeg"),
        ImageFormat::Png => Some("image/png"),
        ImageFormat::WebP => Some("image/webp"),
        _ => None,
    }
}

