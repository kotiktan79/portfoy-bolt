# Dört ekranın önce / sonra görüntüleri

Önce: main `a179dda`. Sonra: bu PR'ın arayüzü.

Gerçek React bileşenleri, Chrome, 1280 × 1000 görünüm, 5 Aralık 2026 sabit tarihi ve her iki sürümde aynı örnek veriler kullanıldı. Yerel önizlemede Supabase bellek içi istemciyle değiştirildi; dış ağ istekleri engellendi. Canlı portföyün ekran görüntüleri değildir. Maaş panelindeki veri yok mesajı örnek veri ortamından kaynaklanır ve iki sürümde de aynıdır.

- `home`: ana sayfada Türkiye evi kartı ve eski fiyat sayacı. Portföy toplamı her iki sürümde 6.268.000 TL; evin 3.400.000 TL değeri eklenmez.
- `daily`: toplam −€13.251, para akışı −€12.502, piyasa etkisi −€749.
- `stale`: tablo ve kart görünümü. REVOLUT-ROBO 12.11, TR-EUROBOND-2Y 15.11, US900123CL22 20.11; KAPALI'nın adedi 0.
- `rebalance`: Nakit satırı EURO €7.000 + USD €1.800. Hedef, bant ve öneriler aynı.
- `allocation`: dağılım tablosunda aynı nakit içeriği; toplam ve oranlar aynı.

Dosya adlarındaki `before` önceyi, `after` sonrayı gösterir.
