/**
 * The words X's web client puts on ads, copied from the translation files it publishes for each
 * interface language (`messages-logged-in-<language>.json`, read 2026-12-23).
 *
 * Copy new ones from there too. A guessed translation either never matches or matches what people
 * write. The keys are X's own language codes.
 */
export interface AdWording {
  /** "Ad" and "Promoted", as shown on a post. */
  post: readonly string[];
  /** "Paid partnership", in each spelling X uses. */
  partnership: readonly string[];
  /** "Promoted by …" under a trend, with `{name}` where the advertiser goes. */
  trend?: string;
  /** "Video will play after ad" and "Skip ad", as shown over a player. */
  video: readonly string[];
}

export const X_AD_WORDING: Readonly<Record<string, AdWording>> = {
  ar: {
    post: ["الإعلان", "مُروَّج"],
    partnership: ["شراكة مدفوعة"],
    trend: "مروج بواسطة {name}",
    video: ["سيتم تشغيل الفيديو بعد الإعلان", "تخطي الإعلان"]
  },
  bg: {
    post: ["Реклама", "Спонсорирано"],
    partnership: ["Платено партньорство"],
    trend: "Спонсорирано от {name}",
    video: ["Видеоклипът ще се възпроизведе след рекламата", "Пропускане на рекламата"]
  },
  bn: {
    post: ["বিজ্ঞাপন", "বিজ্ঞাপিত"],
    partnership: ["পেইড পার্টনারশিপ"],
    trend: "বিজ্ঞাপিত করেছেন {name}",
    video: ["বিজ্ঞাপনের পরে ভিডিও চালু হবে", "বিজ্ঞাপন এড়ান"]
  },
  ca: {
    post: ["Anunci", "Promocionat"],
    partnership: ["Col·laboració remunerada"],
    trend: "Promocionat per {name}",
    video: ["El vídeo es reproduirà després de l'anunci", "Omet l'anunci"]
  },
  cs: {
    post: ["Reklamy", "Sponzorováno"],
    partnership: ["Placené partnerství"],
    trend: "Sponzorovaný uživatelem {name}",
    video: ["Video se přehraje po reklamě", "Přeskočit reklamu"]
  },
  da: {
    post: ["Annonce", "Promoveret"],
    partnership: ["Betalt partnerskab"],
    trend: "promoveret af {name}",
    video: ["Videoen afspilles efter annoncen", "Spring annoncen over"]
  },
  de: {
    post: ["Anzeige", "Gesponsert"],
    partnership: ["Gesponserte Partnerschaft"],
    trend: "Gesponsert von {name}",
    video: ["Video wird nach der Anzeige abgespielt", "Werbung überspringen"]
  },
  el: {
    post: ["Διαφήμιση", "Προωθημένο"],
    partnership: ["Συνεργασία επί πληρωμή"],
    trend: "Προωθητική ενέργεια από {name}",
    video: ["Θα γίνει αναπαραγωγή του βίντεο μετά τη διαφήμιση", "Παράλειψη διαφήμισης"]
  },
  en: {
    post: ["Ad", "Promoted"],
    partnership: ["Paid partnership", "Paid Partnership"],
    trend: "Promoted by {name}",
    video: ["Video will play after ad", "Skip ad"]
  },
  es: {
    post: ["Anuncio", "Promocionado"],
    partnership: ["Colaboración pagada"],
    trend: "Promocionado por {name}",
    video: ["El vídeo se reproducirá después del anuncio", "Omitir anuncio"]
  },
  fa: {
    post: ["آگهی", "تبلیغی"],
    partnership: ["مشارکت پولی"],
    trend: "تبلیغی توسط {name}",
    video: ["ویدئو پس از آگهی پخش خواهد شد", "رد کردن تبلیغ"]
  },
  fi: {
    post: ["Mainos", "Mainostettu"],
    partnership: ["Maksettu kumppanuus"],
    trend: "Mainostajana {name}",
    video: ["Video näytetään mainoksen jälkeen", "Ohita mainos"]
  },
  fil: {
    post: ["Ad", "Na-promote"],
    partnership: ["May bayad na partnership", "May Bayad na Partnership"],
    trend: "Promoted ni {name}",
    video: ["Magpe-play ang video pagkatapos ng ad", "Laktawan ang ad"]
  },
  fr: {
    post: ["Publicités", "Sponsorisé"],
    partnership: ["Partenariat rémunéré"],
    trend: "Sponsorisé par {name}",
    video: ["La vidéo démarrera après la publicité", "Passer la pub"]
  },
  gu: {
    post: ["જાહેરાત", "બઢતી આપી"],
    partnership: ["સશુલ્ક ભાગીદારી"],
    trend: "{name} દ્વારા પ્રચાર કરાયેલું",
    video: ["જાહેરાત પછી વિડિયો ચાલશે", "જાહેરાત છોડો"]
  },
  he: {
    post: ["מודעה", "מקוּדם"],
    partnership: ["שותפות בתשלום"],
    trend: "מקוּדם על ידי {name}",
    video: ["הסרטון יוצג לאחר המודעה", "דילוג על המודעה"]
  },
  hi: {
    post: ["विज्ञापन", "प्रमोटेड"],
    partnership: ["पेड साझेदारी", "सशुल्क साझेदारी"],
    trend: "{name} द्वारा प्रचारित",
    video: ["वीडियो विज्ञापन के बाद चलेगा", "विज्ञापन स्किप करें"]
  },
  hr: {
    post: ["Oglas", "Sponzorirano"],
    partnership: ["Plaćeno partnerstvo"],
    trend: "Promovirano od {name}",
    video: ["Videozapis će se reproducirati nakon oglasa", "Preskoči oglas"]
  },
  hu: {
    post: ["Hirdetés", "Ajánlott"],
    partnership: ["Fizetett partnerség"],
    trend: "{name} ajánlásával",
    video: ["A videó lejátszása a hirdetés után indul", "Hirdetés kihagyása"]
  },
  id: {
    post: ["Iklan", "Dipromosikan"],
    partnership: ["Kemitraan berbayar", "Kemitraan Berbayar"],
    trend: "Dipromosikan oleh {name}",
    video: ["Video akan diputar setelah iklan", "Lewati iklan"]
  },
  it: {
    post: ["Annuncio", "Sponsorizzato"],
    partnership: ["Partnership a pagamento"],
    trend: "Sponsorizzato da {name}",
    video: ["Il video sarà riprodotto dopo l'Ad", "Salta Ad"]
  },
  ja: {
    post: ["広告", "プロモーション"],
    partnership: ["有料パートナーシップ"],
    trend: "プロモーション: {name}",
    video: ["動画は広告の後に再生されます", "広告をスキップ"]
  },
  kn: {
    post: ["ಜಾಹೀರಾತು", "ಪ್ರಾಯೋಜಿತ"],
    partnership: ["ಪಾವತಿಸಿದ ಪಾಲುದಾರಿಕೆ"],
    trend: "{name} ಪ್ರಚಾರ ಮಾಡಿದ್ದಾರೆ",
    video: ["ಜಾಹೀರಾತಿನ ನಂತರ ವೀಡಿಯೋ ಪ್ರಸಾರವಾಗುತ್ತದೆ", "ಜಾಹೀರಾತು ಬಿಟ್ಟುಬಿಡಿ"]
  },
  ko: {
    post: ["광고", "프로모션 중"],
    partnership: ["유료 파트너십"],
    trend: "{name} 프로모션",
    video: ["광고 후 동영상이 재생됩니다", "광고 건너뛰기"]
  },
  mr: {
    post: ["जाहिराती", "प्रमोटेड"],
    partnership: ["सशुल्क भागीदारी"],
    trend: "{name} द्वारे प्रमोट केलेले",
    video: ["जाहिरातीनंतर व्हिडिओ प्ले होईल", "जाहिरात वगळा"]
  },
  msa: {
    post: ["Iklan", "Dipromosikan"],
    partnership: ["Kerjasama berbayar", "Kerjasama Berbayar"],
    trend: "Dipromosikan oleh {name}",
    video: ["Video akan dimainkan selepas iklan", "Langkau iklan"]
  },
  nl: {
    post: ["Advertentie", "Promoted"],
    partnership: ["Betaald partnerschap"],
    trend: "Promoted door {name}",
    video: ["Video wordt afgespeeld na de advertentie", "Advertentie overslaan"]
  },
  no: {
    post: ["Annonse", "Promotert"],
    partnership: ["Betalt partnerskap"],
    trend: "Promotert av {name}",
    video: ["Videoen spilles av etter annonsen", "Hopp over annonse"]
  },
  pl: {
    post: ["Reklama", "Promowane"],
    partnership: ["Płatne partnerstwo"],
    trend: "Promowane treści przez {name}",
    video: ["Film rozpocznie się po reklamie", "Pomiń reklamę"]
  },
  pt: {
    post: ["Anúncio", "Promovido"],
    partnership: ["Parceria paga", "Parceria Paga"],
    trend: "Promovido por {name}",
    video: ["O vídeo será reproduzido após o anúncio", "Pular anúncio"]
  },
  ro: {
    post: ["Reclamă", "Promovat"],
    partnership: ["Parteneriat plătit"],
    trend: "Promovat de {name}",
    video: ["Videoclipul se va reda după reclamă", "Sari anunțul"]
  },
  ru: {
    post: ["Реклама", "Продвигается"],
    partnership: ["Оплачиваемое партнерство", "Платное партнерство"],
    trend: "Реклама от {name}",
    video: ["Воспроизведение видео начнется после рекламы", "Пропустить рекламу"]
  },
  sk: {
    post: ["Reklama", "Propagované"],
    partnership: ["Platené partnerstvo"],
    trend: "Propagované používateľom {name}",
    video: ["Video sa prehrá po reklame", "Preskočiť reklamu"]
  },
  sr: {
    post: ["Оглас", "Промовисано"],
    partnership: ["Плаћено партнерство"],
    trend: "Промовисан од {name}",
    video: ["Видео ће почети после огласа", "Прескочи оглас"]
  },
  sv: {
    post: ["Annons", "Marknadsförd"],
    partnership: ["Betalt partnerskap"],
    trend: "Marknadsförd av {name}",
    video: ["Videon spelas efter annonsen", "Hoppa över annons"]
  },
  ta: {
    post: ["விளம்பரம்", "விளம்பரப்படுத்தப்படுவது"],
    partnership: ["பணம் செலுத்திய பார்ட்னர்ஷிப்"],
    trend: "{name} ஆல் விளம்பரப்படுத்தப்பட்டது",
    video: ["விளம்பரத்திற்குப் பிறகு காணொளி தொடரும்", "விளம்பரத்தைத் தவிர்"]
  },
  th: {
    post: ["โฆษณา", "ประชาสัมพันธ์"],
    partnership: ["พันธมิตรแบบชำระเงิน"],
    trend: "ประชาสัมพันธ์โดย {name}",
    video: ["วิดีโอจะเล่นหลังโฆษณา", "ข้ามโฆษณา"]
  },
  tr: {
    post: ["Reklam", "Öne çıkarılan"],
    partnership: ["Ücretli iş ortaklığı", "Ücretli İş Ortaklığı"],
    trend: "{name} sponsorlu",
    video: ["Video reklamdan sonra oynatılacak", "Reklamı atla"]
  },
  uk: {
    post: ["Реклама", "Реклама"],
    partnership: ["Платне партнерство"],
    trend: "Просувається {name}",
    video: ["Відео буде відтворено після реклами", "Пропустити рекламу"]
  },
  ur: {
    post: ["اشتہار", "تشہیر شدہ"],
    partnership: [],
    video: ["اشتہار کے بعد ویڈیو چلے گی"]
  },
  vi: {
    post: ["Quảng cáo", "Được quảng bá"],
    partnership: ["Quan hệ đối tác trả phí", "Hợp tác trả phí"],
    trend: "Được quảng bá bởi {name}",
    video: ["Video sẽ phát sau quảng cáo", "Bỏ qua quảng cáo"]
  },
  "zh-cn": {
    post: ["广告", "推荐"],
    partnership: ["付费合作"],
    trend: "推广人 {name}",
    video: ["视频将在广告后播放", "跳过广告"]
  },
  "zh-tw": {
    post: ["廣告", "推廣"],
    partnership: ["付費合作關係"],
    trend: "由 {name} 推廣",
    video: ["影片將在廣告之後播放", "跳過廣告"]
  }
};

/** Wording from X's older client that its current files no longer hold. */
const OLDER_LABELS = [
  "Sponsored",
  "Patrocinado",
  "Publicité",
  "Bezahlte Partnerschaft",
  "タイアップ",
  "프로모션",
  "إعلان",
  "מקודם"
];
const OLDER_TREND_PREFIXES = [
  "Sponsored by",
  "Patrocinado por",
  "プロモーション",
  "프로모션",
  "مُروَّج بواسطة",
  "מקודם על ידי"
];

const wordings = Object.values(X_AD_WORDING);

export const AD_LABELS: ReadonlySet<string> = new Set([
  ...wordings.flatMap(({ post, partnership }) => [...post, ...partnership]),
  ...OLDER_LABELS
]);

export const VIDEO_AD_LINES: ReadonlySet<string> = new Set(wordings.flatMap(({ video }) => video));

const trendParts = wordings.flatMap(({ trend }) => (trend ? [trend.split("{name}") as [string, string]] : []));

/**
 * Wordings that start before the advertiser's name. Chinese in Taiwan puts words on both sides, and
 * its first one alone ("由") also starts ordinary topics, so both ends have to match.
 */
const TREND_OPENINGS: readonly (readonly [string, string])[] = [
  ...trendParts.filter(([before]) => before.trim()).map(([before, end]) => [before.trim(), end.trim()] as const),
  ...OLDER_TREND_PREFIXES.map((before) => [before, ""] as const)
];
/** Languages that name the advertiser first. "신인 그룹 프로모션" could also be the topic itself. */
const TREND_SUFFIXES: readonly string[] = trendParts.filter(([before]) => !before.trim()).map(([, end]) => end.trim());

export function isPromotedTrendLine(line: string): boolean {
  return TREND_OPENINGS.some(([before, end]) => line.startsWith(before) && line.endsWith(end));
}

/** Only good enough beside other evidence that the trend is an ad. */
export function endsLikePromotedTrend(line: string): boolean {
  return TREND_SUFFIXES.some((suffix) => line.endsWith(suffix));
}

/** X writes Norwegian, Malay and Filipino under its own codes; a page may carry the standard ones. */
const X_LANGUAGE: Readonly<Record<string, string>> = { nb: "no", ms: "msa", tl: "fil", iw: "he", in: "id" };

/** Languages with all three labels. Urdu has no translation for "Paid partnership" yet. */
const COVERED: ReadonlySet<string> = new Set(
  Object.entries(X_AD_WORDING).flatMap(([code, entry]) =>
    entry.post.length > 1 && entry.partnership.length > 0 ? [code.split("-")[0] ?? code] : []
  )
);

export function hasAdLabels(language: string): boolean {
  return COVERED.has(X_LANGUAGE[language] ?? language);
}
