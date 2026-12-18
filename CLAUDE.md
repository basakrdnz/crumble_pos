# CLAUDE.md – Crumble POS

Bu dosya `CRUMBLE_POS_PLAN.md`'nin özetidir ve oturumlar arası hafızadır. **Tek doğru kaynak plan dosyasıdır.**
Çelişki görürsen plana uy. Planda olmayan bir ayrıntıda **varsayım yapma, dur ve kullanıcıya sor.**

## Bağlam

- Crumble Cafe (Ankara, Çankaya): tek şube, tek kasa PC. Narpos'un yerine geçecek.
- Yazarkasa/mali entegrasyon **yok**. Sistem sadece kayıt ve takip yapar. Kart ödemesi ayrı POS cihazından alınır, sistem "nakit/kart" diye kaydeder.
- Geliştirici: Başak. **İletişim Türkçe.** Kod, değişken ve tablo adları **İngilizce**. Arayüz metinleri **Türkçe**. Para birimi TL.

## Uygulamalar ve yetki

- **Kasa (PC, Windows):** Satış, hesap, vardiya, katalog, kroki. Girişte **tek sabit ortak şifre** sorulur, kullanıcı adı yok, rol yok. Şifre yerelde bcrypt/argon2 hash olarak saklanır ve ayarlardan eski şifre sorularak değiştirilir. "Kim açtı/kim değiştirdi" tutulmaz.
- **Yönetim (mobil):** Sadece ortaklar, e-posta + şifre (Supabase Auth). Salt okunur, **tek istisna menü (2026-10-30 kararı):** telefondan ürün **fiyatı değiştirilir, ürün eklenir ve silinir (soft delete)**. Kategori ve diğer alanlar kasada kalır. Değişiklik kasaya senkronla düşer; aynı üründe en son yapılan kazanır (`updated_at`). Açık hesaplardaki satırlar etkilenmez (satış anı fiyatı saklı). "Son senkron: HH:MM" gösterir.
- **Bulut kimliği:** Kasa, Supabase'e tek bir cihaz kullanıcısıyla bağlanır (`app_metadata.role = 'device'`, ayrı `devices` tablosu yok). Bu, kasa şifresinden ayrıdır. Ortaklar `partners` tablosundan tanınır. **Service role anahtarı hiçbir istemciye konmaz.**

## Teknoloji (kesin)

- pnpm workspaces monorepo, TypeScript, **Node 22 LTS**, **Vitest**.
- Kasa: Electron + React + Vite (`electron-vite`), SQLite (`better-sqlite3`), sadece Windows, fare/klavye odaklı.
- Bulut: Supabase (Postgres, Auth, Realtime, RLS). Mobil: Expo + expo-router.
- Ortak kod: `packages/shared` (tipler, para, hesaplar, rapor mantığı).
- **Offline-önce:** Kasa önce SQLite'a yazar, sonra outbox ile buluta push eder. İnternet yokken hiçbir işlem engellenmez. Satış, ödeme, vardiya **tek yönlü** (kasa → bulut); fark çıkarsa **kasa doğrudur**. **İstisna: ürünler** telefondan da değişebildiği için kasa buluttaki daha yeni ürün değişikliklerini çeker (son yazan kazanır). Bunun dışında pull sadece yeni kurulum veya geri yüklemede.

## Kurallar (hata önleme)

- **Para:** Integer **kuruş**, asla float kullanma. Gösterim `1.234,50 ₺` (`formatTL`).
- **ID:** UUID, kasada üretilir. **Zaman:** DB'de UTC (`timestamptz`), ekranda Europe/Istanbul.
- **Silme yok:** Hiçbir kayıt fiziksel silinmez. Katalog (ürün/kategori/masa/bölüm) `deleted_at` ile soft delete edilir.
- **Değişmezlik (DB trigger ile zorunlu, hem SQLite hem Supabase):**
  - `payments`, `refunds` (ve geçmiş kaydı olan `catalog_changes`) sadece eklenir.
  - `tabs`: sadece `status, closed_at, closed_shift_id, total, table_id, customer_name`, indirim alanları değişir. Kapanınca (`paid`/`void`) donar.
  - `tab_items`: hesap açıkken sadece `quantity`, indirim, `is_comp`, `note`, `voided_at`, `void_reason` değişir. Hesap kapanınca donar.
  - `shifts`: sadece `closed_at, counted_cash, expected_cash, cash_difference, notes`. Kapanınca donar.
  - Kapanmış satıştaki hata **iade kaydıyla** düzeltilir.
- **Senkron:** Outbox sırayla gönderilir, UUID ile **idempotent**. Satış/ödeme/vardiya sadece eklenir. Katalogda **son yazan kazanır** (`updated_at`).
- **Satış ekranı (2026-10-27, 2026-10-29 güncel):** Serbest tutar satırı **yok**, her satır bir ürüne bağlı. Sepetteki satıra tıklanınca yan kolonda işlemler açılır: Adet, Fiyat, not, Satırı çıkar. **Satır indirimi ve ikram yok.** Ödeme penceresi yok: sepetin altında **Nakit ödendi (F11)** ve **Kartla ödendi (F12)**. Karma ödeme, "alınan" ve "para üstü" yok. Kısmi ödemede önce tutar yazılır, sonra yöntem seçilir. Yan kolonda telefon tuşları gibi bir sayı tuş takımı bulunur (fare ile tıklanır, klavyeden de yazılabilir; ekran dokunmatik değil). Fiyatı değiştir sadece o satırı etkiler, menü fiyatı değişmez. `list_price` saklanır, `unit_price <> list_price` olan satır raporda işaretli görünür ve fark raporlanır.
- **İndirim:** Sadece **sepete** ve sadece **tam sayı yüzde** (`tabs.discount_percent` 1–100). Hazır %10 ve %15, ayrıca elle yazılan yüzde. Satır indirimi kodu eski kayıtlar için durur, kasa artık yazmaz. Yüzde indirim kuruşa **aşağı** yuvarlanır. Satır indirimi satır toplamından düşer. Sepet indirimi, satır indirimleri düşüldükten sonraki ara toplama uygulanır ve satırlara **dağıtılmaz**. Hesap toplamı = satır toplamları − sepet indirimi. Ürün raporları (2026-12-12, kullanıcı: "indirim girdiğim ürünler indirimli görünmüyor") her satırı **sepet indirimi payı düşülmüş** tutarla sayar (`productReport` → `line.amount`, satıra düşen pay `ProductRow.discount`, `calc/sold.ts`); ürün toplamı = ödenen tutar. Telefonda ürünün altında "X ₺ indirim", toplam indirim "İndirimler (tutarlara dahil)" bilgi satırı. Önceden ürünler indirimsiz sayılıp sepet indirimi ayrı kalem olarak düşülüyordu. Hesap içinde sepet indirimi yine satırlara yazılmaz (kasa/veri değişmedi, sadece rapor).
- **İkram (2026-10-29: kullanılmıyor):** Kasada ikram yok. `is_comp` alanı ve hesabı eski kayıtlar için kalır; raporlar sadece 0'dan büyükse gösterir.
- **Rapor günü:** Vardiyanın **açılış tarihi**. Ödeme ve iade toplamları (tahsilat: nakit/kart, beklenen nakit), ödemenin/iadenin yapıldığı vardiyaya (`shift_id`) yazılır.
- **Ciro (kullanıcı kararı 2026-11-23, 2026-11-21 kuralının yerine):** Ciro = o vardiyada **alınan para** (nakit + kart − iade). Açık hesap **ödendiği günün** cirosuna girer, tamamıyla ("bir gün 400, bugün 400 alıp bugün öderse bugüne 800"); ödenmemiş açık hesap hiçbir günün cirosunda görünmez; kısmi ödeme alındığı güne yazılır. Satış adedi = o vardiyada ödenip kapanan hesaplar; ürün raporu = o dönemde ödenen hesapların kalemleri (ne zaman eklendiklerinden bağımsız). Saat bazlı raporlar ödeme saatine göre. Kod: `shiftSummary.revenue`, `periodTotals`, `periodSales` (ödemeler), `periodLines` (ödenen hesapların satırları, `sold.ts` sepet indirimi payını verir), bulutta `private.day_revenue` = ödemeler − iadeler (`20261123000016_revenue_by_payment.sql`, 0015'i geri alır; "ortalamanın üstü/ay rekoru" yine ödemede kontrol edilir). 2026-11-21'de bir gün "ürünün alındığı güne" kuralı uygulanmıştı (0015), kullanıcı mantık hatası olduğunu söyledi.
- **Kasa sayımı yok (2026-10-29):** Açılış kasası sorulmaz (0), kapanışta sayılan nakit ve fark yok. **Beklenen nakit** = açılış kasası (0) + nakit ödemeler − nakit iadeler, bilgi olarak saklanır. Eski sayımlı vardiyalar geçerli kalır.
- **Gün sonu:** Her açık hesap (yarım hızlı satış dahil) için karar: nakit, kart, **devret** veya iptal. Hepsine karar verilmeden kapanmaz (`closeShift({ carryOverTabIds })`, DB katmanında zorunlu). En çok satanlar yönetim uygulamasında.
- **void ve refund farkı:** `void` = hiç ödeme alınmamış hesabın iptalidir. `refund` = ödemesi alınmış satışın tamamının veya bir kısmının geri ödenmesidir. Kısmi ödemesi olan hesap void edilemez, önce iade yapılır.
- Satış tamamlama ve hesap kapatma anlarında bir `onSaleCompleted` olay noktası bırak (ileride yazıcı ve çekmece buraya bağlanacak).

## Veri modeli (özet, ayrıntı plan §8)

`categories`, `products` (+`description`, `needs_price_check`), `floor_plans`, `tables` (shape: circle/square/rectangle/rounded_rectangle/hearth), `shifts`, `tabs` (tek sipariş varlığı; ayrı `sales` tablosu yok; satış = `paid` tab; kind: quick/table/named), `tab_items` (`name_snapshot`, `unit_price` satış anını saklar), `payments`, `refunds`, `catalog_changes` (kullanıcı alanı yok), `partners`, `outbox` (sadece yerel). Hesap toplamı hesaplanır, kapanışta `tabs.total` olarak dondurulur.

## Menü içe aktarma (Faz 1)

Kaynak repo kökündeki `crumble_menu_seed.csv` (Google Doc `Crumble_Menu_Kasim2026_v2`'den üretildi; plan 83 der ama dosyada 84 ürün vardı; 2026-10-30'da 20 tek tek bitki çayı satırı çıkarıldı, 64 ürün, 8 kategori; 2026-11-03'te "Hazır İçecekler" (su, kola, Powerade…) ve "Paketli Ürünler" (bar) eklendi, şimdi **74 ürün**, 10 kategori). Bunlar vitrin gibi QR menüde fiyatsız. Çalışan kasaya yeni ürünler sadece ekleme dosyasıyla girilir (`crumble_menu_ekleme_2026-11-03.csv`); ana CSV'yi tekrar içe aktarmak, kasada silinmiş veya adı değişmiş ürünleri geri getirir. Sütunlar: `kategori, urun, fiyat_tl, durum, not`.
- **2026-11-03'ten beri menünün kaynağı kasa ve bulut, CSV değil.** Kullanıcı kafe kasasında menüyü yeniden düzenledi: 11 kategori (Kahve, Aromalı Kahve, Çay ve Diğer Sıcaklar, Soğuk İçecekler (hazır içecekler dahil), Paketli Ürünler, Kış İçecekleri, Detox ve Matcha (Cool Lime, Berry Hibiskus dahil), Granola ve Çorba, Kase ve Makarna, Teşhir (eski "Varsa Kap! (Vitrin)"), Tost ve Baget), 84 ürün; yeni ürünler (Soda, Meyveli Soda, Cappy, Biscolata, Wafer Master, glutensiz krakerler, Waffle, Çiçek Böreği). `crumble_menu_seed.csv` eski kaldı, çalışan kasaya bir daha içe aktarılmaz.
- `fiyat_tl` × 100 → kuruş.
- Sıcak/buzlu ve boy seçenekleri ayrı ürün olarak, isim aynen aktarılır.
- `fiyat_belirlenecek` → pasif, fiyat 0.
- `teyit_edilecek` → aktif ve `needs_price_check = true` ("teyit edilecek" rozeti). Fiyat kaydedilince rozet kalkar.
- `not` → `products.description`.
- İçe aktarma önizleme gösterir ve onay alır.

## Fazlar

0. **İskelet** ✅ (bkz. aşağıdaki durum). Kabul: Electron headless + Expo web açılır, ikisi de `shared`'dan import eder.
1. **Katalog ve içe aktarma** ✅ CRUD, toplu fiyat tablosu, CSV içe aktarma, `catalog_changes`. Kabul `e2e/faz1-catalog.e2e.ts` ile gösterildi.
2. **Vardiya ve hızlı satış** ✅ (kabul: `test/sales.test.ts` örnek gün + `e2e/faz2-sale.e2e.ts`). Vardiya aç/kapat, satış ekranı, satır işlemleri paneli + sayı tuş takımı, fiyatı değiştir, indirim (%10/%15/elle), ikram, nakit/kart/karma ödeme (F12), Esc iptal, F3 yeni hesap. Kabul: örnek gün simülasyonunda beklenen nakit, elle yapılan hesapla aynı çıkar.
3. **Hesap ve kroki** ✅ (kabul: `test/tabs.test.ts` + `e2e/faz3-tabs.e2e.ts`). İsimle/masa hesabı, taşıma, kısmi/toplu ödeme, kroki gösterimi ve editörü, çoklu bölüm. Başlangıçta boş kroki. Kabul: masa → hesap → ürün → kısmi ödeme → kapat.
4. **İptal/iade** ✅ (kabul: `test/refunds.test.ts` + `e2e/faz4-refunds.e2e.ts`). Satır ve satış iadesi, kapanış toplamlarına yansıması.
5. **Senkron** ✅ (kabul: `test/sync.integration.test.ts` gerçek Postgres + `e2e/faz5-sync.e2e.ts`). Outbox, push, offline davranış, durum göstergesi. Migration'lar kullanıcıyla birlikte Supabase projesine uygulandı (2026-10-30, `supabase/README.md`). Kabul: offline'da yapılan 20 satış, bağlantı gelince buluta **tam bir kez** düşer.
6. **Mobil** ✅ (kabul: `apps/pos-desktop/e2e/faz6-mobile.e2e.ts`). Giriş, Bugün, Satışlar, Ürün raporu, Vardiyalar, Raporlar, Değişiklik Geçmişi. Kabul: kasadaki satış birkaç saniyede mobilde görünür.
7. **Cilalama** ✅ (`e2e/faz7-maintenance.e2e.ts`). Windows installer, günlük yerel `.sqlite` yedeği, kısayol listesi, hata günlüğü.
- **Tasarım yenileme** ✅ (2026-10-29, `e2e/tasarim.e2e.ts`). G2 Orman paleti, sol ray, S2 satış düzeni, P2 ödeme butonları, "Günaydın." girişi. Tasarım planı: Design artifact "Crumble POS Tasarım Planı" (https://claude.ai/artifact/RT83SYTbT3SNzaT5TSEyMC). Kroki görselleri ve şömine sonra.
8. **(Sonra) Ortak satış görünümü:** Crumble online siparişleri + kasa satışları (bkz. açık konu 9–10).

**MVP dışı:** Stok düzenleme ve sayımı (ileride, planı ayrıca çıkarılacak), yazıcı/çekmece, barkod, stok/reçete, paket servis, ürün varyasyonu/ekstra (sıcak/buzlu sonraki sürümde gelecek; o zaman `tab_items.product_id` eski ürüne bağlı kalacak), ürün bazlı hesap bölme, kişi bazlı giriş/roller, mali entegrasyon, mobilde düzenleme (menüde fiyat/ekle/sil hariç, 2026-10-30).

## Çalışma kuralları

- Her seferinde **tek faz**. Faz sonunda çalışır halde bırak, kabul maddesini test et ve göster, sonra dur.
- Para ve vardiya nakit hesabı için birim testi (`packages/shared`). Senkron ve vardiya kapanışı için entegrasyon testi.
- Belirsizse dur ve sor, uydurma.

## Açık konular (kullanıcıya sorulacak)

1. ~~Kroki~~ Yapıldı (2026-10-30): kullanıcının çizimine göre "Salon", 8 masa, 2 numara şömine önü. Kasa krokide gösterilmez. Görünüm A (sade kartlar).
2. Bekleyen fiyatlar: ~~Çıtır Kurabiye ve Vişneli Parmak Kurabiye~~ (2026-11-03 kasada girildi: 120 ₺ / 80 ₺); Elmalı Kurabiye ve üç börek "teyit edilecek" rozetinde olabilir (kasada "Fiyat doğru").
3. ~~Devir mi, zorunlu kapatma mı?~~ Plan §5.4'e göre kapanışta sorulur: açık hesaplar listelenir, "Hesaplara dön" veya "Sonraki vardiyaya devret". Devredilen hesabın ödemesi ödendiği vardiyaya yazılır.
4. ~~Ortak sayısı~~ Herkes aynı hesaba aynı şifreyle giriyor. E-posta kurulumda girilecek.
5. ~~Supabase projesi~~ Kuruldu (2026-10-30, bkz. uygulama notları). Expo/Apple/Google hesapları hâlâ sorulacak.
6. ~~Uygulama simgesi~~ Karar (2026-11-02): kasa ve telefon aynı simge, G2 koyu yeşil zemin + Gloock beyaz "C" (kullanıcı beğendi). Gerçek logo gelirse ikisi birlikte değişir.
7. ~~Kasa şifresi~~ Karar (2026-10-30): otomatik kilit yok. Şifre baştan **1010**, ilk kurulumda sorulmaz, ayarlardan değiştirilebilir. Unutulursa geliştirici koddan sıfırlar, sıfırlama akışı yok.
8. ~~Yüzde indirim küsuratlı olabilir mi?~~ Hayır: sadece tam sayı yüzde, hazır %10/%15 + elle.
9. ~~Mimari karar~~ **Karar (2026-10-28): İki sistem ayrı kalır.** Bu proje (kasa + Supabase + Expo yönetim) planlandığı gibi devam eder. Kullanıcının müşteri uygulaması `basakrdnz/crumble` (Flutter + Firebase, kendi yönetim bölümü var) da kendi yolunda devam eder. Yapıları değiştirilmez. İleride iki taraftaki satışları birlikte görmek için bir köprü kurulacak (plan Faz 8). Öneri: Crumble'daki tamamlanmış siparişler bir Cloud Function ile Supabase'deki `online_orders` tablosuna tek yönlü kopyalanır. Henüz kesin değil.
10. **Faz 8'de netleşecek:** Ortak görünüm hangi uygulamada olacak, ürünler iki menü arasında nasıl eşleşecek? Ayrıca online ödenmiş sipariş teslim edilirken kasada tekrar satış girilmemeli, yoksa ciro iki kez sayılır.
11. ~~Kroki şekilleri~~ Yapıldı (2026-10-30): yeni şekil `hearth` (şömine önü yarım daire, üstünde "🔥 Şömine"). SQLite v5 + `20261030000009_hearth_shape.sql`.
12. ~~Mobil G2 tasarımı~~ Yapıldı (2026-10-30): B1 (koyu yeşil üst alan) + M1 (beyaz alt sekme), kıyaslar ve saat analizi.
13. ~~Bitki çayları~~ Yapıldı (2026-10-30): satışta sadece "Bitki Çayı (Küçük/Büyük)", kutudaki "i" sadece bilgi penceresi açar. Çeşitler kullanıcıdan (Chado, 250 g): Yılbaşı Çayı, Turmeric Chai, Digestea, Immuni-Tea, Rooibos Chai, Calm Tea. İçerikler Chado ürün sayfalarından, Ayarlar → Bitki çayı bilgisi'nden düzenlenir (`src/db/teaInfo.ts`, `settings` tablosu, senkronlanmaz). Immuni-Tea'nin türü bilinmiyor, kullanıcı için önemli değil.
14. ~~Telefondan menü~~ Yapıldı (2026-10-30): fiyat, ürün ekle, ürün sil; çakışmada en son yapılan kazanır. Ayrıntı aşağıda "Mobil yenileme ve telefondan menü".

## Git akışı

- `main` korunur, doğrudan commit atılmaz. Her iş kendi dalında geliştirilir ve PR ile `main`'e birleştirilir. **Kullanıcı kararı (2026-11-02): testler ve CI yeşilse PR'ı onay beklemeden birleştir** ("birleştir hep"). PR'ı yine kullanıcıya göster.
- Faz 0 dalı: `claude/exciting-lovelace-2jp3ev`.

## Uygulama notları (Faz 0'da alınan teknik kararlar)

- Repo kökü = planın kök klasörü. `packages/` ve `apps/` doğrudan kökte.
- `.npmrc`: `node-linker=hoisted` (Metro/React Native ve Electron paketleme için düz `node_modules`).
- `@crumble/shared` derlenmeden TS kaynağı olarak tüketilir (`exports: ./src/index.ts`). Electron main/preload'da bundle'a dahil edilir (`electron.vite.config.ts` → `externalizeDeps.exclude`). Metro bunu kendisi transpile eder.
- **better-sqlite3 rebuild:** Plan §3 bir rebuild adımı istiyordu, ama gerek kalmadı. v13 Node-API kullanıyor ve `win32-x64` dahil hazır binary ile geliyor. Node-API ABI-kararlı olduğu için Electron'da yeniden derleme gerekmez (`pos:smoke` bunu doğrular). `pnpm-workspace.yaml` → `ignoredBuiltDependencies: better-sqlite3`. İleride Node-API olmayan bir native modül eklenirse `@electron/rebuild` gerekir (header'lar `electronjs.org`'dan iner).
- Expo SDK 58, React 19.3, RN 0.88. Paket eklerken `npx expo install` kullan (bulut oturumunda `EXPO_OFFLINE=1` gerekebilir). Rotalar `apps/manager-mobile/app/` altında. Uygulama adı şimdilik "Crumble Yönetim", ikonlar Expo şablonundan.
- Supabase SQL (`supabase/migrations`), **2026-10-30'da kullanıcının Supabase projesine (`crumble`, Europe) `setup.sql` ile uygulandı** (9 migration). Kasa cihazı `kasa@crumble.local` (device), ortak hesabı `ortak@crumble.local` (partners). Proje oluştururken "Automatically expose new tables" açık bırakıldı: migration'lar Supabase'in varsayılan tablo izinlerine (stub'daki `alter default privileges`) dayanıyor, RLS ve revoke'larla daraltıyor.
  - `private` şeması: `is_device()` (JWT `app_metadata.role`), `is_partner()` (security definer) ve trigger fonksiyonları.
  - Birebir aynı içerikli (no-op) update her zaman serbest. Böylece senkronda yeniden gönderilen upsert idempotent kalır. Zaten var olan `tab_items` id'sinin yeniden insert'i de `ON CONFLICT` ile sorunsuz geçer. Faz 5'te insert-only tablolar için `ON CONFLICT DO NOTHING` kullan.
  - Şemada fazladan kısıtlar var: tek açık vardiya (partial unique index), `cash_difference = counted − expected`, `paid` ⇒ `closed_at`/`closed_shift_id`/`total` dolu, `void` ⇒ `closed_at`/`closed_shift_id` dolu, `tab_items.product_id` zorunlu, iade kalemi aynı hesaba ait (composite FK), iptal edilmiş kalem bir daha değişmez. Kullanıcı bunları onayladı.
  - `partners` de silinemez (kullanıcı: herkes tek ortak hesapla giriyor, kişi bazlı erişim kaldırmaya gerek yok). Sadece admin yönetir, API yazma yetkisi yok.
  - **Migration'lar artık uygulandı: mevcut migration'ları asla düzenleme, yeni migration ekle.** 2026-11-03'ten itibaren yeni migration main'e birleşince `.github/workflows/supabase-migrate.yml` (`supabase/apply.sh`, secret `SUPABASE_DB_URL`) onu canlı projeye kendiliğinden uygular; uygulananlar `private.schema_migrations`'ta, 0011'e kadarkiler elle uygulandığı için ilk çalıştırmada sadece kaydedilir. Secret yoksa eski yol: kullanıcıya SQL Editor'de sadece o dosya verilir (`setup.sql` sadece yeni proje içindir).
  - `pnpm db:test` geçici yerel Postgres kümesinde stub + migration + `supabase/tests/db.test.sql` çalıştırır.
  - Yeni proje kurulumu için `supabase/setup.sql`: tüm migration'lar tek transaction'da (`supabase/bundle.sh` üretir). `db:test` dosya güncel değilse başarısız olur. Yeni migration ekleyince `supabase/bundle.sh` çalıştır.
- **Kasa kod yapısı (Faz 1):**
  - `src/db/schema.ts`: yerel SQLite şeması, Supabase ile aynı tablolar ve değişmezlik trigger'ları, ayrıca `outbox` ve `settings`. Migration'lar `PRAGMA user_version` ile sırayla uygulanır ve sadece eklenir.
  - `src/db/database.ts`: `insertRow`/`updateRow` her yazımda tam satırı outbox'a koyar. Bunlar her zaman `tx()` içinde çağrılır.
  - `src/db/*.ts`: iş kuralları (repository). Electron'dan bağımsızdır, Vitest ile bellek içi SQLite'ta test edilir (`test/`).
  - `src/api/contract.ts`: `PosApi` arayüzü. `server.ts` (ana süreç) ve `client.ts` (arayüz, Proxy) tek bir IPC kanalı üzerinden konuşur. Hatalar `{ok:false,error}` olarak döner.
  - `src/screens/`, `src/components/`: React arayüzü.
  - `e2e/`: Playwright (`playwright-core` `_electron`) ile gerçek uygulama testleri. `pnpm pos:e2e` build alıp çalıştırır. `CRUMBLE_SCREENSHOTS=<klasör>` verilirse ekran görüntüsü alınır.
  - `CRUMBLE_DB_PATH` veritabanı yolunu değiştirir (testler ve smoke testi geçici dosya kullanır). Varsayılan: Electron `userData/crumble.sqlite`.
  - Kendi kararım: içinde ürün olan kategori silinemez, önce ürünler taşınmalı veya silinmeli. Fiyatsız içe aktarılan pasif bir ürüne fiyat girilince otomatik aktif olur (plan §5.6). "Fiyat doğru" butonu fiyatı değiştirmeden rozeti kaldırır.
- **Satış (Faz 2):**
  - Hızlı satış, ilk ürün eklenince açılan `kind = quick` bir hesaptır. Uygulama çökerse yarım satış geri gelir. Sepetten çıkarılan satır iptal kaydı (`voided_at`) olarak kalır. "Satışı iptal et" (Esc) hesabı `void` yapar.
  - Hesap kuralları ve vardiya özeti `packages/shared/src/calc/` altında (`tabTotals`, `shiftSummary`), mobil raporlar da bunları kullanacak.
  - İptal toplamı = kapanan hesaplardaki iptal satırları + void hesapların tüm kalemleri. İkram ve iptal değeri satış fiyatından (`unit_price`) hesaplanır.
  - Kendi kararım: aynı ürüne tekrar tıklanınca sadece "düz" satırın (fiyatı, indirimi, ikramı ve notu değişmemiş) adedi artar, yoksa yeni satır açılır. Bir değişiklik hesabı alınmış ödemenin altına düşüremez. Tamamı ikram olan hesap ödeme alınmadan kapanır.
  - `onSaleCompleted` (`src/db/events.ts`), hesap `paid` olunca commit sonrası tetiklenir.
  - Kilit ana süreçte uygulanır: kilitliyken sadece `authStatus/unlock/lock` çalışır. Şifre yoksa `ensurePassword` 1010'u yazar (`DEFAULT_PASSWORD`, `src/db/auth.ts`), ilk kurulum ekranı yok.
- **Hesap ve kroki (Faz 3):**
  - Kroki mantığı `src/db/floor.ts`, çizim `src/components/FloorCanvas.tsx` (görünüm ve düzenleyici). Mantıksal tuval 1200×800 birim (`src/floor/constants.ts`). Ekranda ölçeklenir, sürükleme bırakınca kaydedilir.
  - Kendi kararlarım:
    - Bir masada aynı anda tek açık hesap olur. Taşıma sadece boş masaya yapılır.
    - Masaya tıklanınca hesap hemen değil, ilk ürün eklenince açılır.
    - İsimle açılan hesap bir masaya taşınabilir (`kind` named kalır). İsmi silinemez.
    - Yeni şekil ilk boş yere konur. Etiket ilk boş numara olur, kanepe için "Kanepe N".
    - Açık hesabı olan masa veya bölüm silinemez.
  - Rehber görsel sadece bu bilgisayarda tutulur (`settings` tablosunda data URL). Senkronlanmaz, `floor_plans.background_image_url` boş kalır.
  - Masa, bölüm ve şekil değişiklikleri de `catalog_changes`'e yazılır (konum, boyut, renk dahil).
  - F3 her ekrandan "İsimle hesap aç" penceresini açar (açık vardiya varken).
- **İade (Faz 4):**
  - `src/db/refunds.ts`, ekran `src/screens/Sales.tsx` (Satışlar: vardiya seç, satış detayı, iade).
  - İade, ödendiği yöntemle sınırlıdır (kartla ödenen nakit iade edilemez). Açık vardiyaya yazılır.
  - Satır iadesinin önerilen tutarı, satır toplamından sepet indirimi payı düşülerek bulunur (`lineNetAfterCartDiscount`). Kasiyer tuş takımıyla değiştirebilir.
  - Kısmi ödemesi olan açık hesap iptal edilince `refundAndVoid` alınan parayı iade edip hesabı void yapar (tek işlemde).
  - "void sadece net ödeme 0 iken" kuralı DB'de de var: SQLite migration v2 ve `supabase/migrations/20261028000004_void_rule.sql`.
- **Senkron (Faz 5), `src/sync/`:**
  - `engine.ts` outbox'ı `seq` sırasıyla gönderir. Aynı tablodan art arda gelenler tek istekte gider, aynı satır birden çok kez varsa son hali gönderilir.
  - Ödeme, iade ve geçmiş kayıtları `insert-ignore` (ON CONFLICT DO NOTHING) ile, diğerleri upsert ile yazılır.
  - İlk hatada durur, sıra bozulmaz. Hata türü: çevrimdışı (tekrar denenir) ya da reddedildi (ekranda "Senkron hatası").
  - `service.ts`: yazımdan 1,5 sn sonra gönderir. Hata olursa 10 sn'den başlayıp 5 dakikaya kadar artan aralıklarla dener, yoksa 60 sn'de bir. Her başarılı gönderimden sonra `device_status` tablosuna heartbeat yazar. 14 günden eski gönderilmiş satırlar silinir.
  - `supabase.ts`: supabase-js ile cihaz girişi (`app_metadata.role = 'device'` kontrolü), upsert ve geri yükleme okuması.
  - `cloud.ts`: ayarlar, cihaz şifresi saklanmaz. Oturum `settings` tablosunda `safeStorage` (DPAPI) ile şifreli tutulur.
  - `restore.ts`: boş kasaya geri yükleme, outbox'a yazmaz. Hesaplar önce açık eklenir, sonra son hallerine getirilir (trigger'lar için).
  - Testler: `test/pgCluster.ts` geçici Postgres açar (stub + tüm migration'lar). `test/pgTransport.ts`, PostgREST gibi `json_populate_recordset` ve cihaz rolüyle yazar. `e2e/fakeSupabase.ts` uygulamayı gerçek HTTP üzerinden buna bağlar. Postgres yoksa bu testler atlanır.
  - Yeni migration: `20261028000005_device_status.sql` (telefondaki "son senkron" için).
- **Mobil yönetim (Faz 6), `apps/manager-mobile`:**
  - expo-router: `app/(tabs)` altında Bugün/Satışlar/Ürünler/Raporlar/Diğer. Ayrıca `sale/[id]`, `shifts`, `history`, `settings`.
  - Supabase ayarları `.env` dosyasında (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, bkz. `.env.example`).
  - Sadece `partners` tablosunda olan hesap girebilir. Kontrol bitmeden uygulama ekranı açılmaz.
  - Raporlar telefonda hesaplanır: `@crumble/shared/src/reports` (`periodTotals`, `revenueSeries`, `hourlyActivity`, `productReport`), kasadaki vardiya özetiyle aynı kurallar. Rapor günü = vardiyanın açılış günü (İstanbul, sabit UTC+3).
  - Veri büyürse sunucu tarafı toplama (SQL view/RPC) düşünülebilir. Şimdilik sayfalı (1000) okuma yapılıyor.
  - Canlılık: Supabase Realtime (`20261028000006_realtime.sql` yayını) + 15 sn yoklama yedeği (`EXPO_PUBLIC_POLL_MS`). Yerel testte Realtime yok, E2E yoklamayla (3 sn) ölçüyor.
  - "Son senkron" bilgisi `device_status`'tan okunur, 10 dakikadan eskiyse uyarı renginde gösterilir.
  - Bildirimler (2026-11-03): bkz. "Telefona bildirim".
  - Not: RN'de `textTransform: 'uppercase'` Türkçe bilmez (i→I), kullanma.
  - E2E altyapısı: `e2e/fakeSupabase.ts`, Auth + PostgREST POST/GET alt kümesini gerçek Postgres'e cihaz/ortak rolüyle (RLS açık) çevirir. Gerçek PostgREST ikili dosyası indirilemedi (izin verilmedi), yerine bu kullanılıyor.
- **Cilalama (Faz 7):**
  - Veri klasörü sabit: `%APPDATA%\Crumble POS` (`app.setPath('userData')`). `CRUMBLE_DATA_DIR` bunu değiştirir (testler).
  - Günlük yedek `src/maintenance/backup.ts`: SQLite online backup ile alınır, açılışta ve saatte bir kontrol edilir. Gün sınırı İstanbul'a göre, son 30 yedek tutulur.
  - Hata günlüğü `src/maintenance/logger.ts`: günlük dosya, her kayıt tek satır.
    - Kaydedilenler: ana süreç yakalanmamış hataları, arayüz `error`/`unhandledrejection` olayları (`logRendererError`, kilitliyken de çalışır), senkron hata ve çevrimdışı geçişleri.
    - `dispatch` beklenmeyen hataları da kaydeder (`error.name !== 'Error'`). Kasiyere gösterilen düz `Error` mesajları kaydedilmez.
  - Tek örnek kilidi (`requestSingleInstanceLock`). Pencere maksimize açılır.
  - **"Haftada bir açılmıyor" (2026-12-03, kullanıcı):** açılışta (`start()`, `electron/main.ts`) bir hata olunca `unhandledRejection` sadece günlüğe yazıyordu, süreç penceresiz açık kalıyor ve kilidi tuttuğu için sonraki her açılış sessizce kapanıyordu. Artık: açılış hatası günlüğe "Kasa açılamadı" + hata kutusu + `app.exit(1)`; ikinci açılışta (`second-instance`) gizli/çökmüş pencere gösterilir/yenilenir, pencere yoksa `app.relaunch()`; ekran süreci çökerse (`render-process-gone`) 5 dk'da en çok 3 kez yeniden yüklenir; pencere 10 sn'de görünmezse yine gösterilir; SQLite `timeout: 10000` (kısa kilitlerde beklesin). Gerçek tetikleyici bilinmiyor, kullanıcıdan `%APPDATA%\Crumble POS\logs` istendi. E2E `e2e/acilis.e2e.ts`. Hata kutusu testlerde `CRUMBLE_CONFIRM_CLOSE=0` ile kapalı.
  - Paketleme `electron-builder.yml` (NSIS, x64). better-sqlite3 asar dışında, `npmRebuild: false`. Electron sürümü sabit (`45.0.0`, electron-builder sabit sürüm ister).
  - Sadece main'de `require` edilenler `dependencies`'te (better-sqlite3, bcryptjs, supabase-js). Bundle'a giren React ve `@crumble/shared` `devDependencies`'te.
  - Linux'ta paketlenmiş uygulama smoke testinden geçti. Windows paketinin içeriği doğrulandı (`Crumble POS.exe`, win32-x64 prebuild). NSIS kurulum dosyasının son adımı Linux'ta Wine istediği için kurulum dosyası **Windows'ta** `pnpm pos:dist` ile üretilir.
  - Kurulum dosyası GitHub Actions'ta üretilir (`.github/workflows/pos-windows.yml`, windows-latest): PR'larda ve `main`'de "Artifacts" altında `Crumble-POS-Kurulum` (30 gün), `kasa-v*` etiketinde GitHub Release. Önce Windows'ta typecheck ve birim testleri çalışır. İmzasız: Windows SmartScreen "Yine de çalıştır" ister.
  - Simge `apps/pos-desktop/build/icon.ico` (+ `icon.png`), telefondaki `assets/icon.png`'den üretildi; electron-builder exe ve kurulum için kullanır. Kökteki `.gitignore` `build/`'i yok sayar, bu klasör istisna.
- **Tasarım (2026-10-29):**
  - Renkler `src/styles.css` başındaki değişkenler (G2). Yeşil sadece ana eylem (Nakit), seçili satır/ürün ve raydaki aktif sayfa. Kahve/sarı ton kullanma.
  - Yazı tipleri pakette (`@fontsource-variable/manrope`, `@fontsource/gloock`), internetsiz çalışır. "CRUMBLE" ve "Günaydın." Gloock, gerisi Manrope.
  - Kabuk: `App.tsx` sol ray (88 px): sayfalar, senkron, vardiya saati, Kilitle. Uygulama menüsü yok (`Menu.setApplicationMenu(null)`), çünkü gizli menü F11'i tam ekrana bağlıyordu.
  - Satış: `ProductPicker` (arama F2, kategori çipleri, üründe sepetteki adet), `LineActions` (Adet/Fiyat + tuş takımı; satır seçili değilken sepet indirimi "Elle" veya kısmi ödeme tutarı), `Cart` (indirim segmenti, toplam), `TabWorkspace` (Nakit/Kart butonları, F11/F12/Esc). `PaymentDialog` silindi.
  - Sepetteki ürünün kutusunda altta tam genişlikte "− adet +" çubuğu (fiyat yerine). "−" o ürünün son satırını bir azaltır, 1'deyse satırı çıkarır (iptal kaydı).
  - Klavye dinleyicileri son render'ı ref ile okur (`keys.current`): pasif effect boyamadan sonra kaydolduğu için hızlı F12 eski tutarla ödeme gönderiyordu (E2E yakaladı).
  - Gün sonu `screens/Shift.tsx` (`DayEnd`): ödeme ve iptal hemen yapılır, devret ekranda tutulup `closeShift`'e verilir.
  - Hesap adı `tabTitle`: sayı etiketli masa "Masa 5", diğerleri olduğu gibi ("Kanepe 1", "Pencere").
  - Yeni migration: SQLite v3 (`shifts` tablosu yeniden kurulur; `migrate()` bunun için foreign key'leri işlem dışında kapatıp `foreign_key_check` yapar) ve `supabase/migrations/20261029000007_shift_without_count.sql`.
- **Mobil yenileme ve telefondan menü (2026-10-30):**
  - Tema `components/theme.ts` (G2), ortak parçalar `components/ui.tsx` (Screen, Stat, Delta, Segmented, Columns, HeatGrid…). Yazı tipleri `@expo-google-fonts/manrope` + `gloock`, `_layout.tsx`'te yüklenir.
  - Analiz `packages/shared/src/reports/analytics.ts`: saat bazlı her şey satış (hesap kapanış) saatine göre. Hafta pazartesi başlar. "Açık saat" = vardiya açılışı ile gün sonu arası (kafenin saatleri değişken). Yorum metni yok, sadece sayılar (kullanıcı). Ortalama masa süresi kaldırıldı; saat analizinde "Son 4 hafta" yerine "Bu ay".
  - Bugün: şu ana kadarki ciro, dün aynı saate ve geçen hafta aynı güne göre. 2026-12-03'ten beri (kullanıcı: "dün bu saatte" Raporlar'daki dünle tutmuyordu) `compareSoFar` Raporlar'la aynı kuralla: gün = vardiyanın açılış günü, ciro = ödemeler − iadeler (`periodSales`, kesim = şimdi − 1/7 gün). Önceden takvim gününe göre ve iadesiz hesaplıyordu. Raporlar: Özet / Saatler (ısı haritası, en yoğun/en ölü iki saat) / Ürünler (değişim, gün bölümleri) / Kıyas (gün/hafta/ay).
  - Menü: Ürünler → Menü (`components/Menu.tsx`). Telefon tabloya doğrudan yazmaz, `menu_set_price`, `menu_add_product`, `menu_delete_product` fonksiyonlarını çağırır (`20261030000008_mobile_menu.sql`, security definer, sadece ortak). Fonksiyonlar `catalog_changes`'e `source = 'mobile'` yazar. Fiyatı 0 olan pasif ürüne fiyat girilince aktif olur ve "teyit edilecek" kalkar.
  - Son yazan kazanır: buluttaki `products_last_writer_wins` trigger'ı, `updated_at`'i eski olan güncellemeyi yok sayar. Kasa `src/sync/pull.ts` ile `updated_at` imleci üzerinden ürünleri ve telefon değişikliklerini çeker (başarılı push sonrası ve boştayken 20 sn'de bir). Çekilenler outbox'a yazılmaz. Ekranlar `useCatalogVersion()` ile yenilenir. SQLite migration v4: `catalog_changes.source`.
  - Dikkat: telefon yazımında `updated_at` sunucu saatidir, kasada kasanın saati. Kasa saati ileri giderse kasadaki değişiklik haksız yere kazanabilir. Kasa saatinin otomatik ayarlı olması yeterli.
  - "kasaya gidiyor" rozeti yaklaşık: telefon değişikliği kasanın son heartbeat'inden yeniyse gösterilir.
  - E2E: `fakeSupabase.ts` `POST /rest/v1/rpc/<fn>` (sadece menü fonksiyonları) destekler. `faz6-mobile.e2e.ts` telefonda fiyat/ekle/sil yapıp kasada görünmesini ölçer (~20 sn).
- **Crumble salonu (2026-10-30):**
  - Yeni kasada ilk açılışta kroki kendiliğinden kurulur (`seedCrumbleFloor`, `src/floor/crumble.ts`, `electron/main.ts`). Bir kez çalışır (`settings.crumble_floor_seeded`), sonra editörde düzenlenir.
  - Satırlar sabit UUID ve sabit eski zamanla (`2026-10-30T00:00Z`) yazılır. Bulutta `floor_plans` ve `tables` için de son yazan kazanır trigger'ı var. Böylece yeni kurulumun dokunulmamış kopyası buluttaki düzenlemeyi ezmez.
  - Geri yükleme: sadece bu kroki varsa kasa hâlâ "boş" sayılır (`isLocalEmpty`). Bulutun kopyası yerel kopyanın üzerine yazılır, bulutun zaten bildiği satırlar kuyruktan çıkar.
  - Masalar Masa 1 boyutunda (210×110), sadece 2 (şömine önü) 220×115. Editörde yeni dikdörtgen de 210×110 gelir.
  - Görünüm A: beyaz kart "Masa N" + "Boş" ya da tutar ve açık kalma süresi (dk). Dolu masa yeşil. Yazı boyları tuval ölçeğine bağlı (`--s`).
  - E2E: `launchApp()` krokiyi kurmaz (`CRUMBLE_NO_FLOOR_SEED=1`). `tasarim.e2e.ts` `seedFloor: true` ile gerçek salonu kullanır.
- **Geçici kasada kullanıcı geri bildirimi (2026-11-02):**
  - Raydaki "Kroki" ve "Hesaplar" tek sayfa oldu: **Masa** (`FloorPlan.tsx`, başlık "Masalar"). Sağ panelde açık hesaplar ve "+ İsimle hesap aç (F3)". `Tabs.tsx` silindi; F3 bu sayfayı açar.
  - Sepet satırında "×": satırı hemen çıkarır (iptal kaydı, "Satırı çıkar" gibi).
  - Eklenen ürünün satırı kendiliğinden seçilir, işlem paneli (Adet/Fiyat/tuş takımı) açılır. Seçili satıra tekrar tıklamak paneli kapatmaz; sepetin boş alanı veya panelin × kapatır.
  - Kategori çipleri kaymaz, alt satıra geçer (hepsi görünür).
  - Gün sonu başlığı tarih gösterir: "2 Kasım 2026 Pazartesi · açılış 18:30" (`formatLongDate`).
  - Boş hesap (aktif satırı yok, ödeme yok; ör. ürün eklenip çıkarılan hızlı satış) gün sonunda karar istemez: `closeShift` onu kendiliğinden void yapar, gün sonu listesinde görünmez.
- **Kasada hesaplar (2026-11-05, kullanıcı geri bildirimi):**
  - Masa/isim hesabında sepetin üstünde yeşil bant (`TabBanner`, `TabScreen.tsx`): "MASA 5 · AÇIK HESAP", açılış, ne kadar süredir açık (`openFor`), ödeme varsa alınan/kalan. Hesap henüz açılmadıysa gri "YENİ HESAP".
  - Sepette ürünler birden fazla güne yayılınca günlerin arasında tarihli ayraç (`Cart.tsx`, `.cart-day`).
  - Yeni tur: hesap yeniden açılınca önceki kalemler donuk (`frozenLineIds`). Ürün kutusundaki "− adet +" sadece bu turu sayar, "+" eski satırın adedini artırmaz, yeni satır açar (`addProduct(…, frozenLineIds)`).
  - Hızlı satış: "Masaya aktar" / "İsme aktar" (`convertQuickTab`; kind quick → table/named, sadece açıkken; SQLite v7 + `20261104000014_quick_to_tab.sql`). Satır seçili değilken orta kolonda açık hesaplar listesi, tıklayınca hesap açılır (Sale içinde TabScreen).
  - İptal kuralı (kullanıcı): hızlı satışta çıkarılan satırlar ve "Sepeti boşalt" (eski "Satışı iptal et", tek onay) **iptal sayılmaz**: `shiftSummary` `kind = quick` olanları iptal toplamına katmaz, boşaltılan sepet Satışlar listelerinde (kasa ve telefon) görünmez. Masa/isim hesabında çıkarılan satır ve hesap iptali iptal sayılır; hesap iptali iki onaylı ("Hesap iptal edilsin mi?" → "Emin misin?").
  - Gün sonunda "İptal" yok, yerine "Hesabı gör" (`components/TabViewDialog.tsx`, günlere ayrılmış). Yanlış açılmış hesap, hesaba girilip iptal edilir. "Ürün bazlı rapor… yönetim uygulamasında" yazısı kaldırıldı.
  - Masa seçme penceresi (`MoveDialog`: Taşı ve Masaya aktar, 2026-11-12): masalar, hangilerinin dolu olduğu yüklenmeden gösterilmez; dolu masa yeşil dolu kutu, tıklanamaz, yazı yok (kullanıcı).
  - E2E: `e2e/kasa-hesaplar.e2e.ts`.
- **Günde tek vardiya ve takvim (2026-11-02):**
  - Aynı İstanbul gününde (vardiyanın açılış günü) ikinci vardiya açılmaz. Bugünün vardiyası kapatılmışsa "Vardiyayı aç" yerine "Bugünün vardiyasına devam et" çıkar (`getTodaysClosedShift`, `reopenShift`): kapanış alanları boşalır, satışlar aynı vardiyada toplanır, gün sonu tekrar alınır. "Sıfırla" yok (silme yok kuralı).
  - DB'de de zorunlu: kapanmış vardiya, kendisinden sonra açılmış vardiya yoksa yeniden açılabilir (SQLite v6 `shifts_frozen`, Supabase `20261102000010_shift_reopen.sql`). Başka değişiklik yine yasak. Migration 0010 kullanıcının projesine 2026-11-02'de uygulandı.
  - Testlerde ikinci vardiya için `nextDay(ctx)` (test saatini bir gün ileri alır).
  - Onaylar (2026-11-04, kullanıcı; gün yanlışlıkla Enter ile 3 kez yeniden açılıp kapanmıştı): "Gün sonunu al" → "Gün sonu alınsın mı? / Bugünün satışları kapanır." [Vazgeç][Gün sonunu al]. Kapanmış günde Vardiya ekranı "Gün sonu alındı · HH:MM", küçük ve seçili olmayan "Günü yeniden aç" → "Gün sonu zaten alındı / Yeniden açarsan gün sonunu tekrar alman gerekir." [Vazgeç][Yeniden aç]. `components/ConfirmDialog.tsx`: odak "Vazgeç"te, Enter/Esc onaylamaz. **Kasada ortaklar veya bildirimlerden bahsedilmez** (çalışanlar görür).
  - Vardiya açıkken pencere kapatılırsa uyarı: "Gün sonu alınmadı" → "Gün sonuna git" (Vardiya ekranına gider, `NAVIGATE_CHANNEL`) / "Yine de kapat". `electron/main.ts`; testlerde `CRUMBLE_CONFIRM_CLOSE=0` (launchApp varsayılanı).
  - Gün sonu başlığının yanında haftalık takvim (`components/WeekCalendar.tsx`, sadece görünüm): vardiya açılan günlerde yeşil tik, bugün çerçeveli; oklarla hafta, ay adının yanındaki oklarla ay değişir.
- **Yönetim uygulaması iPhone'a (2026-11-02):** Kullanıcılar iPhone, gerçek uygulama, Apple Developer hesabı var. TestFlight ile dağıtım (App Store'da herkese açık değil).
  - `apps/manager-mobile/eas.json` (profil `production`, Supabase adresi ve publishable key `env` içinde; ikisi de gizli değil), `app.json` → `ios.bundleIdentifier = com.crumble.yonetim`, `ITSAppUsesNonExemptEncryption: false`, telefon için (`supportsTablet: false`).
  - Geçici simge `assets/icon.png`: G2 koyu yeşil zemin, Gloock beyaz "C" (logo gelince değişecek).
  - `.github/workflows/mobile-ios.yml` (2026-11-03'ten beri `apps/manager-mobile`, `packages/shared` veya workflow main'de değişince kendiliğinden, etkileşimli kipte ve TestFlight'a gönderimle çalışır; elle de başlatılır; Claude'un GitHub uygulaması workflow başlatamıyor, 403): EAS'te iOS build + `--auto-submit` ile TestFlight. Secret'lar (2026-11-02 girildi): `EXPO_TOKEN`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `APPLE_TEAM_ID`; ilk çalıştırma "İlk sefer: Apple imza sertifikası" seçeneğiyle (EAS sertifikayı sadece etkileşimli modda üretir, sorular `script` ile ve 2 sn'de bir Enter gönderilerek varsayılanla geçilir); değişken `APPLE_TEAM_TYPE` (varsayılan INDIVIDUAL). Expo projesi kullanıcının hesabında açıldı: slug `crumble-yonetim`, `extra.eas.projectId = c577a5b3-048e-4268-a3cc-3fa9ef5ce6de` (app.json). `expo.name` ASCII olmalı ("Crumble Yonetim"): EAS hedef adını "ö"yü atarak (CrumbleYnetim), prebuild ise çevirerek (CrumbleYonetim) üretiyordu, "Could not find target" hatası. Telefonda görünen ad `ios.infoPlist.CFBundleDisplayName` = "Crumble Yönetim". App Store Connect'te uygulama kaydı "Crumble Yönetim" açıldı (2026-11-02), Apple ID `6829931111` → `eas.json` `submit.production.ios.ascAppId`.
- **Yönetim uygulaması Android'e (2026-11-04):** Bir ortağın telefonu Android. Aynı Expo kodu; `app.json` → `android.package = com.crumble.yonetim`, simge iPhone'dakiyle aynı (adaptive icon: zemin `#1E3A2B`, beyaz "C" `assets/android-icon-foreground.png`). Google Play yok: `eas.json` profili `android-apk` (APK, internal) ve `.github/workflows/mobile-android.yml` (main'de mobil değişince ve elle) EAS'te derler; kurulum linki çalışmanın özetinde ve expo.dev → Builds'te (hesap `basakrdnzs-team`). İmza anahtarı EAS'te (ilk build'de oluştu). Telefonda "bilinmeyen kaynaklara izin ver" gerekir. **Android bildirimleri henüz yok:** FCM (Firebase) gerekiyor, `google-services.json` + Expo'ya FCM V1 anahtarı; kullanıcının Crumble Firebase projesine Android uygulaması eklenerek yapılabilir.
- **Telefona bildirim (2026-11-03, kullanıcı isteği "abartmadan"):**
  - Gönderim veritabanından: `20261103000011_push_notifications.sql` trigger'ları `pg_net` ile Expo push servisine (`exp.host`) yazar. Sunucu kodu/Edge Function yok. Hata kasanın yazımını asla engellemez (uyarı olarak yutulur).
  - Türler: gün açıldı (vardiya eklendi), gün sonu (vardiya kapandı: ciro, satış sayısı, kasadaki nakit), ortalamanın üstü (bugünkü ciro son 30 günün açık günlerinin ortalamasını geçti, en az 5 gün geçmiş), ayın rekoru (ayın önceki en iyi gününü geçti, en az 3 gün geçmiş; rekor gelirse ortalama ayrıca gönderilmez). Gün sonu dışındakiler günde bir kez (`push_log`), gün sonu yeniden açılıp kapanınca tekrar gider; 2026-11-04'ten beri (`20261104000013_day_end_once.sql`) sadece rakamları o gün gönderilmiş bir gün sonundan farklıysa (kullanıcıya 2 dakikada 4 aynı gün sonu gelmişti). Geç gelen (kasa çevrimdışıydı) eski açılış/kapanış ve bugün olmayan ödemeler için bildirim yok. Ciro raporlarla aynı: vardiyanın açılış günü, ödemeler − iadeler.
  - Telefon: Diğer → Bildirimler (`app/notifications.tsx`) `push_log`'u listeler. `lib/push.ts`, girişten sonra varsayılan açık (iOS bir kez izin sorar), Ayarlar'dan kapatılır, çıkışta susturulur. Token `set_push_token()` ile yazılır (sadece ortak), `push_tokens` API'den okunmaz.
  - iOS için APNs anahtarı Expo'ya yüklenmeli (expo.dev → Credentials → iOS → Push key). `app.json` → `expo-notifications` `mode: production`.
  - Test: `supabase_stub.sql` sahte `net.http_post` (istekleri `net.calls`'a yazar), `db.test.sql` senaryosu `crumble.test_now` ile günü sabitler.
- **İki kasa koruması (2026-11-03):** Kafe PC'sine geçerken yeni kasa, eski kasanın açık gününü geri yükledi; ikisi aynı vardiyada çalıştı, bulut yenisinin yazımını reddetti ("Kapanmış vardiya değiştirilemez") ve senkronu durdu. Bulutta o günün tüm deneme vardiya/satışları kullanıcı isteğiyle silindi (SQL Editor, `truncate` shifts/tabs/tab_items/payments/refunds/push_log; menü ve kroki kaldı). Kurallar `src/sync/shiftGuard.ts`:
  - Geri yükleme bulutta açık vardiya varsa önce reddeder; ekran "Eski kasa bir daha kullanılmayacak mı?" diye sorar, evet derse açık vardiyaya burada devam edilir (`allowOpenShift`, eski kasa bozulduysa gerekli).
  - Vardiya açma: bulutta bu kasanın bilmediği açık vardiya varsa açtırmaz. "Bugünün vardiyasına devam et": bulutta başka açık ya da sonradan açılmış vardiya varsa izin vermez. İkisi de sadece bulut 5 sn içinde cevap verirse çalışır, çevrimdışı engel yok.
  - Senkron yine de bu tür bir redde takılırsa otomatik kurtarma yok, elle çözülür (bulutu sorgula, kasayı temiz kurup geri yükle).
- **Açık hesaplar telefondan (2026-11-04, kullanıcı kararları):** Diğer → Açık hesaplar ve Bugün'deki "Açık hesap" satırı → liste (açılış, kaç gündür açık, alınan, kalan); detay `app/tab/[id].tsx` (kalemler eklendikleri güne göre, ödemeler, istek geçmişi).
  - Telefon tablolara yazmaz: `tab_request()` ile `tab_requests`'e istek bırakır (`20261104000012_tab_requests.sql`). Türler: ödeme (tutar + nakit/kart sorulur; "Hepsi" kalanı doldurur), ad değiştirme, iptal (sadece hiç ödeme alınmamışsa; ödemeliyse önce kasada iade).
  - Kasa `src/sync/requests.ts` ile senkron turunda bekleyen istekleri çeker, kendi kurallarıyla uygular (`pay`/`setCustomerName`/`voidTab`; ödeme açık vardiyaya yazılır, vardiya kapalıysa reddedilir), push'tan sonra `tab_request_result()` ile done/rejected yazar. Ödemenin id'si isteğin id'si: iki kez uygulamak zararsız. Telefon "kasaya gidiyor / kasada yapıldı / yapılamadı" gösterir. Kasa ekranları `tabsVersion` (`useTabsVersion`) ile yenilenir; açık TabScreen telefonda kapanan hesaptan çıkar.
  - Kullanıcı: hesap düzenlemede sadece ad (ürün ekleme/çıkarma, adet yok).
  - Kasada gün kapalıyken (bulutta açık vardiya yok) telefonda "Ödeme al" ve "Hesabı iptal et" kapalı, "Kasada gün kapalı…" yazar (2026-11-21: devredilen hesaba gün sonundan sonra telefondan ödeme gönderilmiş, kasa "Açık vardiya yok" diye reddetmişti). Ad değiştirme serbest.
- **Mobil yenileme (2026-11-04):** `useLive` arka planda sessiz yeniler (spinner sadece aşağı çekince), yüklemeler üst üste binmez. RefreshControl uygulama renklerinde; Bugün'de yeşil zemin aşağı çekince de yeşil. Kullanıcı: yenileme göstergesi görünmüyordu (Bugün'de yeşil zemin önünü kapatıyordu, diğer ekranlarda saatin arkasında kalıyordu). Artık `Screen` kaydırma alanını durum çubuğunun altından başlatır, Bugün'ün yeşili şeffaf kaydırma alanının arkasında durur, gösterge en az 0,7 sn görünür. Bugün'de vardiya göstergesi (açıkken yeşil nabız, kapalıyken kırmızı; işlevsiz), 2026-11-04'ten beri `StatusCard` içinde.
- **Bugün'de ödenmemiş (2026-12-13, kullanıcı):** ciro rakamının altında "+X ₺ açık hesaplarda · bugün N ürün, ödenince ciroya girer ›" (`today-unpaid`, dokununca Açık hesaplar). `unpaidSince` (`packages/shared/src/reports/reports.ts`): bugün (İstanbul günü başından) hâlâ açık hesaplara eklenen, iptal edilmemiş satırların toplamı (satır toplamı, sepet indirimi öncesi). Ciroya, kıyaslara ve satış sayısına **girmez**. Yoğunluk zaten açık hesaplara eklenen ürünleri de sayıyordu.
- **Raporlar'da hesaba yazılan (2026-12-18, kullanıcı: "günün ekstra alınanları ama ödemesi gözükmeyenlerin de yeri olsun"):** Raporlar'da "Kasaya giren para"nın altında **Ödemesi alınmayan satışlar** kutusu (ilk adı "Hesaba yazılan, ödenmeyen") (`on-account`): dönemin vardiyaları açıkken hesaplara eklenen (iptal/ikram değil) ama parası bu dönemin cirosunda olmayan ürünler, satır toplamı (sepet indirimi öncesi). İki grup: **Hâlâ açık hesapta** (hesap başına, dokununca hesap detayı) ve **Sonradan ödendi** (başka vardiyada ödenmiş; ödendiği gün yazılır, dokununca satış). Void hesaplar yok. Ciro kuralı değişmedi. Kod `onAccount` (`packages/shared/src/reports/onAccount.ts`), veri `loadOnAccount` (vardiya aralığındaki `tab_items` + hesapları), PDF dökümünde de aynı bölüm (`periodStatement` → `account`). Ürün listesi "En çok satanlar, ödemesi alınmayanlarla beraber": her ürünün yanında küçük turuncu (`colors.unpaid`) "+N ödenmedi" (`onAccount.products`), sadece ödenmemiş olan ürünler de listede ("—"); sıralama ödenen + ödenmeyen adede göre. PDF ürün tablosunda "Ödenmedi" sütunu.
- **Ana ekran widget'ı (2026-12-15, kullanıcı; Design artifact https://claude.ai/artifact/KSbSNj5rX52oNrAWvYo6EB, iPhone):** `expo-widgets` + `@expo/ui` (SwiftUI). Tek widget "Crumble": küçük (ciro, dünle kıyas, satış, yoğunluk), orta (+ geçen hafta, hesap başı, açık hesapta, şu an), büyük (+ saat saat grafik, en çok satan 3 ürün), kilit ekranı (yuvarlak yoğunluk/satış, dikdörtgen, satır; **tutar yok**). Rakamlar `widgetProps` (`packages/shared/src/reports/widget.ts`, Bugün'le aynı kurallar, hazır metin); düzen `apps/manager-mobile/widgets/Crumble.tsx` ('widget' direktifi: içinde import/hook/dış sabit yok). **Gizli mod (kullanıcı):** ₺ tutarlar yıldızlı başlar, köşedeki göz düğmesi uygulamayı açmadan açar/kapatır (iOS 17 etkileşimli widget), widget'ın geri kalanı uygulamayı açar; uygulamadan yeni rakam gelince yine yıldızlı. Ayarlar → "Widget'ta tutarları gizle". Widget kendisi veri çekemez: `lib/widget.ts` Bugün her yüklendiğinde (rakam değiştiyse) ve iOS izin verdikçe `expo-background-task` ile gönderir; canlı değildir, köşedeki saat rakamın zamanı. Widget hedefi `com.crumble.yonetim.ExpoWidgetsTarget`, App Group `group.com.crumble.yonetim`; bunlar için imza profili gerektiği için GitHub Mac derlemesi artık etkileşimli kipte (Enter ile varsayılan cevaplar, `mobile-ios.yml`; Enter döngüsü `echo || exit 0` ile biter, yoksa derleme düşse de adım 2 saat asılı kalıyordu). **App Group EAS'in ASC API anahtarıyla oluşturulamıyor** ("Skipping capability identifier syncing… not using Cookies"): ilk derleme (2026-12-16, build 31) "profile doesn't support the group.com.crumble.yonetim App Group" ile düştü. Kullanıcı Apple Developer → Identifiers'ta App Group'u açıp iki App ID'ye (`com.crumble.yonetim`, `…ExpoWidgetsTarget`) bağlamalı; sonra EAS profilleri yeniler. Yeni modüller `buildFromSource`'ta. Android widget'ı yok.
- **Telefon gezinme (2026-11-21, kullanıcı):** Bugün'deki "Satış" kutusu Satışlar sekmesini açar.
- **Raporlar yeniden (2026-11-22, kullanıcı onayı; Design artifact https://claude.ai/artifact/8YPWcXWo5JLW5QdTsRYzYR):** `app/(tabs)/reports.tsx` tek sayfa, üstte Gün / Hafta / Ay, ‹ › ile her döneme gidilir, sekmeye her girişte bugün açılır. Özet/Saatler/Ürünler/Kıyas sekmeleri ve `months.tsx` kalktı (aylar listesi Ay görünümünde). Kıyas kuralı sabit ve hep tarihiyle yazılır: gün → geçen haftanın aynı günü, hafta → geçen hafta, ay → geçen ay; süren dönem öncekinin aynı uzunluğuyla ve aynı saate kadar (`periodSales(data, cutoff)`). Önceki dönemde vardiya yoksa "karşılaştıracak veri yok". Bölümler: ciro + kıyas, satış ve hesap başı (önceki değerle), kasaya giren para (kart, nakit, açık hesapta bekleyen), gün: saat saat ciro (kesikli çizgi geçen haftanın aynı günü), hafta: gün gün (dokununca gün), ay: hafta hafta ve gün gün (dokununca hafta), hafta/ay: "Ne zaman yoğunuz?" ısı haritası, en çok satanlar (önceki dönem adediyle, "Tümünü göster"), kategoriler, cirodan düşenler (her biri bir satır açıklamalı). "Bu hızla ay sonu" tahmini bilerek konmadı.
- **Hesap dökümü ve Aralık (2026-11-23, kullanıcı):** Telefonda açık hesap detayında "Hesap dökümünü paylaş (PDF)": `packages/shared/src/reports/tabStatement.ts` HTML üretir (gün gün, ürün ürün, ödemeler, toplam/ödenen/kalan; iptal satırlar yok), `lib/share.ts` `expo-print` ile PDF'e çevirip `expo-sharing` ile paylaşım menüsüne verir (dosya adı `Cimnastik-hesap-dokumu-2026-11-23.pdf` gibi; web'de yeni sekmede açılır). Raporlar'a dördüncü sekme **Aralık**: takvimden başlangıç ve bitiş seçilir (`components/RangePicker.tsx`, ‹ › ay ay, kasanın açık olduğu günler noktalı, hazır Son 7 gün / Son 30 gün / Bu ay / Geçen ay); kıyas aralıktan hemen önceki aynı uzunlukta dönem; ana ekrandaki ‹ › aralığı kendi uzunluğu kadar kaydırır. 1 gün → saat saat, ≤14 gün → gün gün (dokununca gün), daha uzun → hafta hafta + gün gün. Yeni yerel modüller (expo-print, expo-sharing, expo-file-system) yeni derleme ister. 2026-11-23: iPhone'da uygulama açılışta çöktü. Çökme kaydı (dyld "Symbol not found"): `expo-print` 58.0.9'un hazır derlenmiş iOS parçası (precompiled xcframework), kurulu `expo-modules-jsi` 58.0.20'den daha yeni bir sürüme karşı derlenmişti. Çözüm: `expo-print` 58.0.7 ve `expo-sharing` 58.0.20'ye sabitlendi (Expo 58.0.20'nin `bundledNativeModules` sürümleri, `~` yok) ve `apps/manager-mobile/package.json` → `expo.autolinking.buildFromSource` ile bu üç modül kaynaktan derleniyor. **Kural: Expo modülü eklerken/yükseltirken `bundledNativeModules.json`'daki sürümün üstüne çıkma; hazır parçalar çekirdekle aynı anda yayınlanmış olmalı.** Modüller sadece paylaşırken `import()` ile yüklenir, `expo-sharing` config eklentisi kullanılmaz. Expo ücretsiz planında aylık iOS derleme hakkı var (2026-11-23'te bitti, 1 Aralık'ta yenilenir).
- **Android senkron, rapor dökümü, dar ekran (2026-11-23, kullanıcı):**
  - Android telefonda bazen "kasa kapalı" ve yanlış/eksik rapor görünüyordu. Muhtemel sebep: uygulama arka planda uyurken Supabase oturum yenilemesi duruyor, süresi dolmuş oturumla okuma RLS yüzünden boş dönüyor ve gerçek sıfır gibi görünüyordu. Çözüm: `lib/supabase.ts` AppState ile `startAutoRefresh/stopAutoRefresh` (Supabase RN önerisi) ve `requireSession()` (geçerli oturum yoksa okuma yapılmaz, son veri kalır, hata yazılır); `useLive` uygulama öne gelince hemen yeniler. Tarih/saat biçimlendirme artık Intl değil, sabit UTC+3 ile elle (`lib/format.ts`; Android'in Intl'i saat dilimini yok sayabiliyor). **Kullanıcı sorunu yeni sürümde tekrar görürse ekran görüntüsü istenecek.**
  - Raporlar'da her dönem için "Bu raporu paylaş (PDF)": `packages/shared/src/reports/periodStatement.ts` (ciro, kıyas, kasaya giren para, gün gün tablo, ürünler, kategoriler, düşenler).
  - Dar ekran (Galaxy Z Fold kapak ekranı): `useNarrow()` (< 380 px) kutulardaki rakamları küçültür, tek satır + `adjustsFontSizeToFit`, `maxFontSizeMultiplier` 1.15. Kontrol: `CRUMBLE_STORE_SHOTS=<klasör> CRUMBLE_PHONE_WIDTH=344 npx vitest run -c vitest.e2e.config.mts e2e/store-screenshots.e2e.ts`.
- **App Store (2026-11-04, kullanıcı kararı):** Unlisted dağıtım (aramada yok, sadece link), incelemeciye ortak hesabı (şifreyi kullanıcı yazar). Adımlar ve metinler `apps/manager-mobile/store/app-store.md`, gizlilik politikası `store/gizlilik.md` (repo açık, GitHub adresi kullanılır). Ekran görüntüleri `store/screenshots/` (6,9", demo veri) `apps/pos-desktop/e2e/store-screenshots.e2e.ts` ile üretilir (sadece `CRUMBLE_STORE_SHOTS` verilince çalışır). Web'de alt sekme çubuğu iPhone'daki alt boşluk kadar yüksek (yoksa yazılar kırpılıyordu). Mağaza metinleri ve görselleri `.github/workflows/app-store-metadata.yml` (fastlane deliver, ASC anahtarı) ile kendiliğinden yüklenir; `mobile-ios.yml` `store/` değişince build almaz.
- **Kafe yoğunluğu (2026-11-04, kullanıcı isteği):** Bugün'de "Sakin / Hafif yoğun / Yoğun / Çok yoğun". Kullanıcı tasarım D'yi seçti (artifact https://claude.ai/artifact/5ELh2hsnYiSeKW6b2vf3Rs): ciro altında kıyas listesi (dün bu saatte, geçen hafta aynı gün; tutar + yüzde, 14 px), altında `StatusCard` (`BusyGauge` yarım daire kadran `react-native-svg` ile + seviye + son 30 dk sipariş sayısı + vardiya satırı), senkron üst satırda kalır. Renkler `colors.busy`: yeşil, sarımsı, koyu turuncu, kırmızı (kullanıcı isteği; "sarı ton kullanma" kuralının istisnası). Vardiya kapalıyken kadran boş, "vardiya açılınca görünür". Hesap `packages/shared/src/reports/busyness.ts`: son 30 dakikada eklenen kalemler (iptal satır ve void hesap hariç) adet × ağırlık. Ağırlık ürün adı ve kategoriden: yemek (tost, baget, makarna, kase, granola) 3, kahve/latte/matcha/sıcak çikolata, pasta ve vitrin (Teşhir), çorba 2, çay, waffle (hazır, kullanıcı 2026-11-04), hazır içecek, paketli ürün 1. Eşikler 12 / 30 / 50 puan. **Ağırlıklar ve eşikler benim tahminim, kullanıcı gerçek günlerde görüp ayarlatacak.** Aynı satırın adedi sonradan artarsa satırın ilk zamanında sayılır.
- **Yardım çağrısı (2026-11-28, kullanıcı isteği; Design artifact https://claude.ai/artifact/NatwDEiAxjDcJEu2gC5E8F):** Yoğunlukta çalışan kasadan ortakları çağırır.
  - Kasa: hızlı satışta sepet başlığında kırmızı çerçeveli "Yardım çağır" (`components/HelpButton.tsx`; sadece hızlı satışta, kısayol yok). Onay "Yardım çağrılsın mı? / Hemen haber gider." [Vazgeç][Evet, çağır] (`ConfirmDialog danger`). Çağrı **outbox'a girmez**, `callHelp` doğrudan `help_call()` RPC'sini çağırır (8 sn): internet yoksa "Gönderilemedi · Tekrar dene" (aynı id ile; ikinci bildirim gitmez), sıraya alınmaz (geç giden çağrı anlamsız). Sonra "Yardım çağrıldı · HH:MM" (3 sn'de bir `getHelpCall` yoklar) ve hemen "Tekrar çağır" (yeni çağrı; kullanıcı 2026-11-30: otomatik tekrar **istemiyor**, cevap gelmezse çalışan tekrar basar; "geliyor" durumunda da görünür), biri seçince "Başak geliyor · HH:MM" + kasada kısa iki notalı ses; 15 dk sonra normale döner. Durum modül içinde tutulur, sayfa değişince kaybolmaz. Kasa metinlerinde ortak/bildirim kelimesi yok.
  - Bulut `20261128000017_help_calls.sql`: `help_calls` (id, created_at, responder ∈ Nalan/Başak/Sevinç, responded_at; cevap bir kez yazılır, silinmez), `help_call(id)` sadece cihaz, `help_respond(id, isim, token)` sadece ortak, ilk cevap kazanır, cevabı döner. Bildirim `private.push_to_phones`: çağrıda `sound: 'yardim.wav'`, `priority: high`, `interruptionLevel: time-sensitive`, `data {type:'help_call', id}`; "X geliyor" diğer telefonlara normal sesle (cevaplayan telefonun token'ı hariç). `push_log` kinds `help_call`, `help_coming` (günde bir kez kuralı yok).
  - Telefon: bildirime dokununca ya da uygulama açıkken gelince `app/help/[id].tsx` (kırmızı tam ekran, "Kim geliyor?" Nalan/Başak/Sevinç geliyor, Kapat; cevaplanınca yeşil "Başak geliyor"). Bugün'de son 15 dk'daki çağrı kırmızı/yeşil kart. İsimler sabit `HELP_NAMES` (`lib/data.ts`), kişi bazlı giriş yok (herkes aynı ortak hesabı).
  - Telefon başına tercih (2026-11-30, kullanıcının annesi de uygulamayı kullanıyor, çağrı almamalı): Ayarlar → "Yardım çağrıları" anahtarı (`setHelpPush`, `lib/push.ts`; tercih AsyncStorage'da da tutulur, `setPush(true)` yeni token'a yeniden yazar). Bulut `20261130000018_help_push_choice.sql`: `push_tokens.help_enabled`, `set_help_push(token, açık)` sadece ortak; `push_to_phones` `help_call`/`help_coming`'i sadece `help_enabled` telefonlara gönderir, diğer bildirimler etkilenmez. Kapalı telefonda Bugün'deki çağrı kartı da görünmez.
  - Ses (2026-11-30, kullanıcı ses sayfasından seçti, artifact https://claude.ai/artifact/WtfwxK3sy95EvEpH1dXjhv): "Kesik bip", 10 sn, çağrı cihazı gibi üçlü bip 1,2 sn'de bir (`scripts/yardim-sound.mjs` üretir, 22,05 kHz). İlk sürüm 3,2 sn sakin çandı, "duyulmaz" dendi. `assets/sounds/yardim.wav`, `app.json` → `expo-notifications` `sounds`. **Ses değişikliği yeni iOS derlemesi ister.** Kilitli ekranı uygulama yanıp söndüremez (sadece bildirim ekranı bir kez yakar); kullanıcıya iPhone'un "Uyarılar için LED Flaş" ayarı önerildi. Gerçek "gelen arama" ekranı (CallKit + VoIP push) büyük iş, yapılmadı. iPhone sessizdeyken çalmaz (Critical Alerts Apple izni ister, alınmadı); "Zamana duyarlı" entitlement'ı da eklenmedi (derlemeyi riske atmamak için), alan şimdilik etkisiz. Android'e bildirim zaten yok (FCM).
  - E2E: `e2e/yardim.e2e.ts` (fakeSupabase artık dönen değeri olan RPC'lerin sonucunu 200 ile verir).
  - **Dikkat (2026-11-28):** repoda `SUPABASE_DB_URL` secret'ı yok, "Supabase migration" işi "nothing applied" uyarısıyla yeşil geçiyor. 0017 (ve büyük ihtimalle 0016) canlıya otomatik uygulanmadı; kullanıcıya SQL Editor'de 0016 (tekrar çalıştırılabilir), 0017 ve 0018 verildi. Telefon `help_calls` yokken Bugün'ü bozmaz (`loadRecentHelpCall` null döner) ve `help_calls` canlı kanalda değil (eksik tablo tüm Realtime kanalını düşürür).
- Henüz yapılmayanlar: `supabase/seed`.

## Kafe bilgisayarına kurulum (Windows, kullanıcının o bilgisayardaki Claude oturumuyla)

Kasa programı henüz kurulu değil (2026-11-01). Kullanıcı kafe PC'sine Claude kurup bu adımları ona yaptıracak:

**Durum (2026-11-03): Kasa artık kafe PC'sinde, geçici bilgisayar kullanılmıyor.** Kafe PC'sinde menü elle içe aktarıldı (ekleme CSV + ana CSV, 74 ürün, 10 kategori) ve 3 Kasım'da ilk gerçek vardiya açıldı. Bulutta kullanıcı isteğiyle eski deneme vardiyaları ve satışları silindi; buluttaki eski menü kopyası (aynı adlı, daha eski ürün/kategoriler) `deleted_at` ile gizlendi. Kafe kasasının yerel veritabanında 2–3 Kasım deneme vardiyaları kalmış olabilir (buluta gitmez). Aşağıdaki geçiş notları tarihçe içindir.

**Önce oku (2026-11-02):** Kafe PC'si bakımda. Kullanıcı kasayı **geçici olarak başka bir Windows bilgisayara** kurdu ve **gerçek Supabase projesine** bağlayıp **gerçek satış** için kullanıyor. Bulutta menü, kroki, satışlar ve vardiyalar var. Kafe PC'sine geçerken:
- Önce geçici bilgisayarda gün sonu alınır (açık hesap ve vardiya kalmaz), sol rayda "Senkron ✓" görülür, sonra o bilgisayarda kasa bir daha kullanılmaz.
- Kafe PC'sinde menüyü **içe aktarma** (5. adım). Bunun yerine bulut bağlantısından sonra **Buluttan geri yükle** yap; tüm geçmiş, menü ve kroki iner. İçe aktarmak buluta ikinci bir menü (farklı UUID'ler) gönderir, telefonda ürünler çift görünür. Geri yükleme sadece boş kasada çalışır; kendiliğinden gelen kroki engel değildir.
- Aynı anda iki kasa açık olmamalı: buluttaki "tek açık vardiya" kuralı ikinci kasanın vardiya gönderimini reddeder.

1. Kurulum dosyası: GitHub Actions → "Kasa Windows kurulum dosyası" son başarılı çalışma → Artifacts → `Crumble-POS-Kurulum` (zip içinde `Crumble-POS-Kurulum-<sürüm>.exe`). Kalıcı sürüm için `kasa-v*` etiketi → Releases. Kaynaktan derlemeye gerek yok.
2. `.exe` imzasız: SmartScreen'de "Ek bilgi → Yine de çalıştır". Kullanıcı başına kurulur, masaüstü kısayolu "Crumble POS". Veriler `%APPDATA%\Crumble POS` (kaldırınca silinmez).
3. Giriş şifresi **1010**. Kroki (Salon, 8 masa) ilk açılışta kendiliğinden gelir.
4. Ayarlar → Bulut bağlantısı: adres `https://oduorpefwbpsgzaociro.supabase.co`, publishable key (`sb_publishable_...`, `apps/manager-mobile/.env` ile aynı; kullanıcıda), e-posta `kasa@crumble.local`. **Cihaz şifresini kullanıcı kendisi yazar**, Claude şifre istemez/saklamaz. Sol rayda "Senkron ✓" görülmeli.
5. Ayarlar → Menü içe aktar: CSV dosya seçiciyle verilir, uygulamanın içinde yok. Repodaki `crumble_menu_seed.csv`'yi GitHub'dan indir (önizleme + onay). Sonra Vardiya aç ve bir deneme satışı yap; Supabase Table Editor'de `tabs`/`payments` satırı görünmeli.
6. Windows saatinin otomatik ayarlı olduğunu kontrol et (son yazan kazanır kuralı saate dayanır).
7. Yedekler `%APPDATA%\Crumble POS\backups`, hata günlüğü `...\logs` (Ayarlar → Yedek ve günlük).

## Komutlar

```
pnpm install | pnpm test | pnpm typecheck | pnpm db:test
pnpm pos:dev | pnpm pos:smoke | pnpm pos:e2e | pnpm mobile:web | pnpm mobile:smoke
```

Bulut (Linux) oturumunda `pos:smoke` xvfb ile ve `--no-sandbox` ile çalışır. `mobile:smoke` Playwright ister.
