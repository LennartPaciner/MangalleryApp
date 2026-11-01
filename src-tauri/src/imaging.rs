use image::{imageops::FilterType, metadata::Orientation, DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::io::Cursor;

/// Maximale Kantenlänge der gespeicherten Bilder
const MAX_DIM: u32 = 2000;
const QUALITY: f32 = 80.0;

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

/// Dekodiert eine Bilddatei, skaliert sie auf max. 2000px und komprimiert sie als WebP.
/// Ist das Original bereits klein genug und nicht größer als das WebP, wird es unverändert
/// übernommen (vermeidet erneute verlustbehaftete Kompression).
pub fn process(original: &[u8]) -> Result<ProcessedImage, String> {
    let reader = ImageReader::new(Cursor::new(original))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let format = reader.format().ok_or("Unbekanntes Bildformat")?;
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);

    let fits = img.width() <= MAX_DIM && img.height() <= MAX_DIM;
    if !fits {
        img = img.resize(MAX_DIM, MAX_DIM, FilterType::Lanczos3);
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
        thumb: encode_webp(&thumbnail(&img), THUMB_QUALITY)?,
        width: img.width(),
        height: img.height(),
    })
}

/// Verkleinert so weit, dass das Bild die Mindestfläche gerade noch abdeckt (nie vergrößern)
fn thumbnail(img: &DynamicImage) -> DynamicImage {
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

