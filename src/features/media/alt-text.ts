/**
 * What X writes as a photo's description when nobody gave it one: its own word for "Image", in the
 * reader's language. Taken from the catalogs X publishes, plus the labels it puts on players.
 */
const PLACEHOLDERS = new Set([
  "embedded video", "video", "gif", "photo", "image", "الصورة", "изображение", "চিত্র", "imatge", "obrázek",
  "billede", "bild", "εικόνα", "imagen", "تصویر", "kuva", "larawan", "છબી", "תמונה", "छवि", "slika", "kép",
  "gambar", "immagine", "画像", "ಚಿತ್ರ", "이미지", "प्रतिमा", "imej", "afbeelding", "bilde", "zdjęcie", "imagem",
  "imagine", "obrázok", "слика", "படம்", "รูปภาพ", "resim", "зображення", "hình ảnh", "图像", "圖片"
]);

/** The description its author wrote, or "" when there isn't one. */
export function describedAlt(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  return PLACEHOLDERS.has(text.toLowerCase()) ? "" : text;
}
