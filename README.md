# Hod Maden Satınalma Dashboard (PWA)

Telefona "Ana ekrana ekle" ile kurulan, Vendor Database Excel'inden beslenen satınalma takip sayfası.

- Veri `data/data.enc.json` içinde AES-GCM ile şifreli durur; tarayıcı şifreyi girince çözer.
  Teklif fiyatları (Offer Value) hiç dışarı aktarılmaz.
- Güncelleme: `build_pwa.py` Excel'i okur, şifreler ve `data/data.enc.json` dosyasını yeniden yazar; commit + push sonrası Pages yeniler.
