# Ana sayfa önce / sonra

Önce: güncel main `9de718e` (PR #39 dahil). Sonra: `codex/home-redesign`.

Gerçek App/HomePage bileşenleri, Chrome, 390 × 844 ve 1440 × 1100 görünüm boyutları; açık/koyu tema. Dosyalar tüm sayfayı içerir. Ortak Layout ve telefon alt menüsü de görüntülerdedir.

Tarih 5 Aralık 2026'ya sabitlendi. İki sürüm aynı örnek holdings, daily_reports, günlük akış ve maaş girdileriyle çalıştırıldı. Supabase bellek içi istemciyle değiştirildi; dış ağ istekleri engellendi. Canlı portföy verisi değildir; canlı veritabanına yazılmadı.

Görsel veri: portföy+kasa 6.268.000 TL / 50 EUR kuru = €125.360; günlük piyasa −€749, akış −€12.502, toplam −€13.251; son resmi rapor 4 Aralık, aylık €1.234,56. Maaş paneli her iki sürümde aynı örnek girdileri mevcut hesap fonksiyonlarıyla gösterir. Yeni grafikte yalnız daily_reports.wealth_eur örnek serisi vardır.

Her boyut/temada 1A, 3A, 1Y ve Tümü düğmeleri, tema değişimi ve /holdings#holdings bağlantısı tarayıcıda kontrol edildi. Yeni ana sayfada document genişliği görünüm genişliğine eşitti (390 ve 1440 px); yatay taşma yoktu. Tarayıcı hatası görülmedi.

`before-*` önce, `after-*` sonra.
