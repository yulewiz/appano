// Every word of the window. English is the source, the type makes a missing Turkish line an error.
const en = {
  all: 'All apps', apps: '{n} app|{n} apps', today: 'Today', versions: 'Versions', downloads: 'Downloads', reviews: 'Reviews', connections: 'Connections',
  fresh: 'Data from {t}', never: 'No data yet', refresh: 'Refresh', refreshing: 'Refreshing…', broken: '{n} connection needs you|{n} connections need you', done: 'Up to date',
  waiting: 'Waiting for you', nothing: 'Nothing waits for you.', open: 'Open', see: 'See',
  tRejected: '{a} {v} was rejected', tApproved: '{a} {v} is approved', tHalted: '{a} {v} is paused', tLive: '{a} {v} is live', tRolling: '{a} {v} is rolling out', tInReview: '{a} {v} is in review', tStars: '{a}: {n} star|{a}: {n} stars', tNew: '{a}: {n} new review|{a}: {n} new reviews', tReviews: '{a}: {n} review without a reply|{a}: {n} reviews without a reply', tConn: '{s} could not be read',
  approvedNote: 'It waits for you to release it.', rejectedNote: 'The reason is in {s}.', haltedNote: 'The rollout is stopped.', worst: 'Lowest rating: {n} stars|Lowest rating: {n} stars',
  app: 'App', store: 'Store', onWay: 'On its way', version: 'Version', last7: 'Last 7 days in', last14: 'Last 14 days', noWay: 'nothing on its way', notGiven: 'not connected',
  inStore: 'In the store now', history: 'History', share: 'Open to', created: 'Created', shareNote: '{n}% of people', wholeNote: 'everyone', playShare: 'Play does not say',
  preparing: 'Preparing', submitted: 'Submitted', in_review: 'In review', rejected: 'Rejected', approved: 'Approved', rolling_out: 'Rolling out', live: 'Live', halted: 'Paused', replaced: 'Replaced', unknown: 'Unknown',
  sinceFor: '{s} for {t}', noVersions: 'Nothing is on its way.',
  days: '{n} days', total: 'Downloads', average: 'Per day', best: 'best day {n}', before: 'the {n} days before: {m}', lastIn: 'Last day in', lastNote: 'Stores give downloads late.', allStores: 'All stores', allCountries: 'All countries', previous: 'Previous period', countries: 'Countries', other: 'Other', notYet: 'not in yet', totalOf: 'Total',
  chartNote: 'Pale or empty days at the end: a store has not given that day yet.', release: 'version', noDownloads: 'No downloads to show yet', noDownloadsYet: 'The stores have not given a day yet. The Connections page says where it stands.', noDownloadsNote: 'App Store Connect needs your vendor number, Google Play needs the report address. Both are read only.',
  open_: 'Without a reply', everything: 'All', low: '1 to 3 stars', noReviews: 'No review here.', yourReply: 'Your reply', replyThere: 'Reply in {s}', playWeek: 'Google Play only gives reviews of the last week that have text. Appano keeps every one it has seen.', stars: '{n} of 5 stars',
  connect: 'Connect', connected: 'Connected', disconnect: 'Disconnect', sure: 'Disconnect {s}? Its numbers are deleted from this device. Nothing changes in your store account.', cancel: 'Cancel', checking: 'Checking…', readOnly: 'Appano can only read. The key stays on this device.', optional: 'optional', chooseFile: 'Choose the file', needs: 'You need: {l}',
  releases_: 'versions', reviews_: 'reviews', installs_: 'downloads', firstTitle: 'Connect your first store', firstNote: 'Appano reads your versions, reviews and downloads. It cannot change anything.', capMissing: 'needs one more field', complete: 'Fill in', edit: 'Edit', playRight: 'Downloads need the right “View app information” for all apps. If you have just given it, Google may take up to a day to apply it.', save: 'Save',
  eAuth: 'the key was not accepted', ePermission: 'the key has no permission for this', eQuota: 'the store asked us to wait', eNetwork: 'no connection', eMissing: 'needs one more field', eSchema: 'the store changed its answer, Appano needs an update',
  card: 'Release card', cardOpen: 'Card', cardFirst: 'First day|First {n} days', cardDownloads: 'downloads', cardBefore: '{m} the day before|{m} in the {n} days before', cardThan: 'than the day before|than the {n} days before', cardUpdates: 'Updated', cardPhones: 'phone so far|phones so far', cardReviews: 'New reviews', cardStars: '{n} stars on average', cardNoReview: 'none so far', percent: '{n}%',
  cardPrev: 'Day before|{n} days before', cardNext: 'Day after|{n} days after', diff: 'Difference', cardNone: 'The day this version came out is not known. Type it and the card fills in.', cardWait: 'The store has not given a whole day after the release yet.', cardNoNumbers: 'This store has not given downloads for these days.',
  cardSoFar: 'Only one whole day has passed, so one day is compared with one day.|{n} whole days have passed, so {n} days are compared with {n} days.', cardFew: 'The daily number is small: a difference like this may be chance.', cardNear: 'In the same days came: {l}. These numbers do not tell which one made the difference.', cardAlone: 'No other version came out in these days, but the store has its own ups and downs.',
  dayUser: 'You typed the release day.', dayStore: 'The release day is from the store page.', daySeen: 'Appano saw it go live.', dayReport: 'The release day is the first day this version shows up in Apple’s sales report. Apple cuts its days in Pacific time.',
  copyPicture: 'Copy picture', copied: 'Picture copied', notCopied: 'The picture could not be copied', hideNumbers: 'Hide the numbers', day_: 'Release day', close: 'Close',
  sinceTitle: 'Since you last looked', sinceNone: 'Nothing new since you last looked, {t}.', sinceDown: '{a}: {n} download|{a}: {n} downloads', sinceMore: 'And {n} more thing|And {n} more things', tChanged: '{a}: a review changed', starsTo: 'From {x} to {y} stars', wordsTo: 'The words changed, the stars stayed at {y}', changedChip: 'Changed', wasUntil: 'Before {d}',
  demoTry: 'Look around with made up apps', demoNote: 'These apps and numbers are made up.', demoLeave: 'Connect my own', usual: 'The middle of the last {n} reviews: {t}.', firsts: 'Firsts and records', firstsFrom: 'Counted per store, from {d} on: older days are not here.', mPlace: 'First download from {p}', mTotal: 'Download number {n}', mWeek: 'Best week: {n} downloads', mDay: 'Best day: {n} downloads', mReview: 'First review: {p}',
  mOpen: 'Open Appano', mQuit: 'Quit Appano', mAbout: 'About Appano', mHide: 'Hide Appano', mOthers: 'Hide Others', mAll: 'Show All', mEdit: 'Edit', mUndo: 'Undo', mRedo: 'Redo', mCut: 'Cut', mCopy: 'Copy', mPaste: 'Paste', mSelect: 'Select All', mWindow: 'Window', mSmall: 'Minimize', mClose: 'Close Window', justNow: 'just now', min: '{n} minute|{n} minutes', hour: '{n} hour|{n} hours', day: '{n} day|{n} days', ago: '{t} ago', yesterday: 'yesterday', error: 'Something went wrong. Try again.',
};
export type Key = keyof typeof en;
const tr: Record<Key, string> = {
  all: 'Bütün ürünler', apps: '{n} ürün', today: 'Bugün', versions: 'Sürümler', downloads: 'İndirmeler', reviews: 'Yorumlar', connections: 'Bağlantılar',
  fresh: 'Veri: {t}', never: 'Henüz veri yok', refresh: 'Yenile', refreshing: 'Yenileniyor…', broken: '{n} bağlantı seni bekliyor', done: 'Güncel',
  waiting: 'Seni bekleyenler', nothing: 'Seni bekleyen bir şey yok.', open: 'Aç', see: 'Bak',
  tRejected: '{a} {v} reddedildi', tApproved: '{a} {v} onaylandı', tHalted: '{a} {v} durduruldu', tLive: '{a} {v} yayında', tRolling: '{a} {v} kademeli açılıyor', tInReview: '{a} {v} incelemeye alındı', tStars: '{a}: {n} yıldız', tNew: '{a}: {n} yeni yorum', tReviews: '{a}: {n} cevapsız yorum', tConn: '{s} okunamadı',
  approvedNote: 'Yayınlaman bekleniyor.', rejectedNote: 'Gerekçesi {s} sayfasında.', haltedNote: 'Kademeli yayın durmuş.', worst: 'En düşük puan: {n} yıldız',
  app: 'Ürün', store: 'Mağaza', onWay: 'Yoldaki sürüm', version: 'Sürüm', last7: 'Gelen son 7 gün', last14: 'Son 14 gün', noWay: 'yolda sürüm yok', notGiven: 'bağlı değil',
  inStore: 'Şu an mağazada', history: 'Geçmiş', share: 'Kime açık', created: 'Oluşturuldu', shareNote: '%{n}', wholeNote: 'herkese', playShare: 'Play söylemiyor',
  preparing: 'Hazırlanıyor', submitted: 'Gönderildi', in_review: 'İncelemede', rejected: 'Reddedildi', approved: 'Onaylandı', rolling_out: 'Kademeli açılıyor', live: 'Yayında', halted: 'Durduruldu', replaced: 'Yerini yenisi aldı', unknown: 'Bilinmiyor',
  sinceFor: '{s}, {t} oldu', noVersions: 'Yolda sürüm yok.',
  days: '{n} gün', total: 'İndirme', average: 'Günde ortalama', best: 'en iyi gün {n}', before: 'önceki {n} gün: {m}', lastIn: 'Gelen son gün', lastNote: 'Mağazalar indirmeyi geç verir.', allStores: 'Bütün mağazalar', allCountries: 'Bütün ülkeler', previous: 'Önceki dönem', countries: 'Ülkeler', other: 'Diğer', notYet: 'henüz gelmedi', totalOf: 'Toplam',
  chartNote: 'Sondaki soluk ya da boş günler: mağaza o günü henüz vermedi.', release: 'sürüm', noDownloads: 'Gösterecek indirme yok', noDownloadsYet: 'Mağazalar henüz bir gün vermedi. Nerede kaldığını Bağlantılar sayfası söyler.', noDownloadsNote: 'App Store Connect için satıcı numaran, Google Play için rapor adresi gerekiyor. İkisi de yalnız okunur.',
  open_: 'Cevapsız', everything: 'Hepsi', low: '1-3 yıldız', noReviews: 'Burada yorum yok.', yourReply: 'Cevabın', replyThere: '{s} sayfasında cevapla', playWeek: 'Google Play yalnız son haftanın yazılı yorumlarını verir. Appano gördüğü her yorumu saklar.', stars: '5 üzerinden {n} yıldız',
  connect: 'Bağla', connected: 'Bağlı', disconnect: 'Bağlantıyı kaldır', sure: '{s} bağlantısı kaldırılsın mı? Sayıları bu cihazdan silinir. Mağaza hesabında hiçbir şey değişmez.', cancel: 'Vazgeç', checking: 'Deneniyor…', readOnly: 'Appano yalnız okuyabilir. Anahtar bu cihazda kalır.', optional: 'isteğe bağlı', chooseFile: 'Dosyayı seç', needs: 'Gerekenler: {l}',
  releases_: 'sürümler', reviews_: 'yorumlar', installs_: 'indirmeler', firstTitle: 'İlk mağazanı bağla', firstNote: 'Appano sürümlerini, yorumlarını ve indirmelerini okur. Hiçbir şeyi değiştiremez.', capMissing: 'bir alan eksik', complete: 'Tamamla', edit: 'Düzenle', playRight: 'İndirmeler için hesaba bütün uygulamalarda “Uygulama bilgilerini görüntüleme” izni gerekir. Yeni verdiysen Google’ın işletmesi bir günü bulabilir.', save: 'Kaydet',
  eAuth: 'anahtar kabul edilmedi', ePermission: 'anahtarın buna yetkisi yok', eQuota: 'mağaza biraz beklememizi istedi', eNetwork: 'internet bağlantısı yok', eMissing: 'bir alan eksik', eSchema: 'mağaza cevabının biçimini değiştirmiş, Appano güncellenmeli',
  card: 'Sürüm karnesi', cardOpen: 'Karnesi', cardFirst: 'İlk gün|İlk {n} gün', cardDownloads: 'indirme', cardBefore: 'bir önceki gün {m}|önceki {n} günde {m}', cardThan: 'bir önceki güne göre|önceki {n} güne göre', cardUpdates: 'Güncelleyen', cardPhones: 'telefon, şimdiye kadar', cardReviews: 'Yeni yorum', cardStars: 'ortalama {n} yıldız', cardNoReview: 'henüz yok', percent: '%{n}',
  cardPrev: 'Önceki gün|Önceki {n} gün', cardNext: 'Sonraki gün|Sonraki {n} gün', diff: 'Fark', cardNone: 'Bu sürümün çıktığı gün bilinmiyor. Günü yazarsan karne dolar.', cardWait: 'Mağaza, yayından sonraki tam bir günü henüz vermedi.', cardNoNumbers: 'Bu mağaza o günlerin indirmesini vermedi.',
  cardSoFar: 'Üstünden bir tam gün geçti, bir günle bir gün karşılaştırıldı.|Üstünden {n} tam gün geçti, eşit sayıda gün karşılaştırıldı.', cardFew: 'Günlük sayı küçük, bu kadar fark rastlantı da olabilir.', cardNear: 'Aynı günlerde çıkanlar: {l}. Farkın hangisinden geldiği bu sayılardan anlaşılmaz.', cardAlone: 'Aynı günlerde başka sürüm çıkmadı, yine de mağazanın kendi iniş çıkışı bu farkın içinde.',
  dayUser: 'Yayın gününü sen yazdın.', dayStore: 'Yayın günü mağaza sayfasından.', daySeen: 'Yayına girdiğini Appano gördü.', dayReport: 'Yayın günü, bu sürümün Apple’ın satış raporunda ilk göründüğü gün. Apple günleri Pasifik saatiyle keser.',
  copyPicture: 'Görseli kopyala', copied: 'Görsel kopyalandı', notCopied: 'Görsel kopyalanamadı', hideNumbers: 'Sayıları gizle', day_: 'Yayın günü', close: 'Kapat',
  sinceTitle: 'Son bakışından beri', sinceNone: 'Son bakışından beri yeni bir şey yok ({t}).', sinceDown: '{a}: {n} indirme', sinceMore: 'Ve {n} şey daha', tChanged: '{a}: bir yorum değişti', starsTo: 'Yıldızı {x} iken {y} oldu', wordsTo: 'Yazısı değişti, yıldızı yine {y}', changedChip: 'Değişenler', wasUntil: '{d} gününden önceki hâli',
  demoTry: 'Örnek verilerle dene', demoNote: 'Bu uygulamalar ve sayılar uydurma.', demoLeave: 'Kendiminkini bağla', usual: 'Önceki {n} incelemenin ortası: {t}.', firsts: 'İlkler ve rekorlar', firstsFrom: 'Her mağaza ayrı, {d} gününden beri sayılıyor: daha eskisi burada yok.', mPlace: '{p}: ilk indirme', mTotal: '{n}. indirme', mWeek: 'En iyi hafta: {n} indirme', mDay: 'En iyi gün: {n} indirme', mReview: '{p}: ilk yorum',
  mOpen: 'Appano’yu Aç', mQuit: 'Appano’dan Çık', mAbout: 'Appano Hakkında', mHide: 'Appano’yu Gizle', mOthers: 'Diğerlerini Gizle', mAll: 'Tümünü Göster', mEdit: 'Düzen', mUndo: 'Geri Al', mRedo: 'Yinele', mCut: 'Kes', mCopy: 'Kopyala', mPaste: 'Yapıştır', mSelect: 'Tümünü Seç', mWindow: 'Pencere', mSmall: 'Simge Durumuna Küçült', mClose: 'Pencereyi Kapat', justNow: 'az önce', min: '{n} dakika', hour: '{n} saat', day: '{n} gün', ago: '{t} önce', yesterday: 'dün', error: 'Bir şey ters gitti. Yeniden dene.',
};
export const LANGS = { en, tr };
/** Words the native menus need. src-tauri/src/lib.rs asks for them by these names. */
export const MENU = (Object.keys(en) as Key[]).filter((k) => /^m[A-Z]/.test(k) && !/^m(Place|Total|Week|Day|Review)$/.test(k)).concat('refresh');

/** Connectors are written in English. Their labels and steps are translated here, a test keeps the list complete. */
export const CONNECTOR_TR: Record<string, string> = {
  'API key file (.p8)': 'API anahtar dosyası (.p8)', 'Vendor number': 'Satıcı numarası', 'Key ID': 'Key ID', 'Issuer ID': 'Issuer ID',
  'Only for downloads. App Store Connect, Payments and Financial Reports, top left.': 'Yalnız indirmeler için. App Store Connect, Ödemeler ve Mali Raporlar sayfasının sol üstünde.',
  'In App Store Connect open Users and Access, then Integrations.': 'App Store Connect’te Kullanıcılar ve Erişim, sonra Entegrasyonlar sayfasını aç.',
  'Create a new API key. For downloads it needs a role that can see sales reports.': 'Yeni bir API anahtarı oluştur. İndirmeler için satış raporlarını görebilen bir rol gerekir.',
  'Drop the .p8 file here and paste the two IDs.': 'İnen .p8 dosyasını burada seç, iki kimliği yapıştır.',
  'For downloads, add your vendor number.': 'İndirmeler için satıcı numaranı ekle.',
  'This is not a day': 'Bu bir gün değil.', 'This is not a private key file': 'Bu dosya bir anahtar dosyası değil.', 'The private key could not be read': 'Anahtar dosyası okunamadı.', 'This is not a key': 'Bu bir anahtar değil.', 'The keychain refused': 'Anahtar Zinciri izin vermedi.',
  'This is not a service account file': 'Bu dosya bir hizmet hesabı dosyası değil.', 'Google did not accept this service account': 'Google bu hizmet hesabını kabul etmedi.', 'This key does not see any app': 'Bu anahtar hiçbir uygulamayı görmüyor.',
  'Service account file (JSON)': 'Hizmet hesabı dosyası (JSON)', 'Package name': 'Paket adı', Track: 'Yayın kanalı', 'Report address': 'Rapor adresi',
  'For example com.example.notes': 'Örneğin com.example.notes', 'Empty means production.': 'Boş bırakırsan üretim kanalı.',
  'Only for downloads. Play Console, Play apps reports, Statistics, Copy Cloud Storage URI.': 'Yalnız indirmeler için. Play Console’da rapor indirme sayfası, İstatistikler, Cloud Storage adresini kopyala.',
  'In Google Cloud create a service account and download its JSON key.': 'Google Cloud’da bir hizmet hesabı oluştur, JSON anahtarını indir.',
  'In Play Console invite that account under Users and permissions.': 'Play Console’da Kullanıcılar ve izinler sayfasından bu hesabı davet et.',
  'Drop the JSON file here and type your package name.': 'JSON dosyasını burada seç, paket adını yaz.',
  'For downloads, give the account "View app information" for all apps and paste the report address.': 'İndirmeler için hesaba bütün uygulamalarda “Uygulama bilgilerini görüntüleme” izni ver ve rapor adresini yapıştır.',
};
export type Lang = keyof typeof LANGS;

export function speaker(lang: Lang) {
  const t = (k: Key, v: Record<string, string | number> = {}): string => {
    const forms = LANGS[lang][k].split('|'), s = forms.length > 1 && v.n !== 1 ? forms[1] : forms[0];
    return s.replace(/\{(\w+)\}/g, (_, x) => (typeof v[x] === 'number' ? num(v[x] as number) : String(v[x] ?? '')));
  };
  const num = (n: number, digits = 0): string => n.toLocaleString(lang, { maximumFractionDigits: digits });
  const span = (ms: number): string => { const m = Math.max(0, Math.floor(ms / 60_000)); return m < 60 ? t('min', { n: Math.max(1, m) }) : m < 48 * 60 ? t('hour', { n: Math.floor(m / 60) }) : t('day', { n: Math.floor(m / 1440) }); };
  const date = (day: string, long = false): string => new Date(day.length === 10 ? `${day}T12:00:00Z` : day).toLocaleDateString(lang, { day: 'numeric', month: long ? 'long' : 'short', ...(day.length === 10 ? { timeZone: 'UTC' } : {}), ...(long ? { weekday: 'long' } : {}) });
  const time = (iso: string): string => new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  const names = new Intl.DisplayNames(lang, { type: 'region' }), langs = new Intl.DisplayNames(lang, { type: 'language' });
  const place = (p?: string): string => { try { return !p ? '' : /^[A-Z]{2}$/.test(p) ? names.of(p) ?? p : /^[a-z]{2,3}([-_].*)?$/.test(p) ? langs.of(p.replace('_', '-')) ?? p : p; } catch { return p ?? ''; } };
  const conn = (x: string): string => (lang === 'tr' ? CONNECTOR_TR[x] ?? x : x);
  return { t, num, span, date, time, place, conn, ago: (iso: string, now: string): string => { const ms = Date.parse(now) - Date.parse(iso); return ms < 90_000 ? t('justNow') : t('ago', { t: span(ms) }); } };
}
