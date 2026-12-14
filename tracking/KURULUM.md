# Giriş takibi kurulumu (Google Sheet)

Uygulama girişte kullanıcının adını sorar ve oturum kayıtlarını bir Google Sheet'e gönderir.
Sheet'i bir kez kurmak yeterli (yaklaşık 5 dakika).

1. Google Drive'da yeni bir Google Sheet aç, adını **HOD Dashboard Giriş Takibi** koy.
2. Menüden **Uzantılar > Apps Script**'i aç.
3. Açılan editördeki kodu tamamen sil, bu klasördeki `Code.gs` içeriğini yapıştır, **Kaydet**'e bas.
4. Sağ üstten **Dağıt > Yeni dağıtım**:
   - Tür: **Web uygulaması**
   - Şu kullanıcı olarak çalıştır: **Ben**
   - Erişimi olanlar: **Herkes**
5. **Dağıt**'a bas, Google izin isterse kendi hesabınla onayla
   ("Google bu uygulamayı doğrulamadı" uyarısında *Gelişmiş > ... adresine git*).
6. Çıkan **Web uygulaması URL'sini** (`https://script.google.com/macros/s/.../exec`) kopyala.
   Bu adresi `app.js` içindeki `LOG_URL` satırına yazıyoruz.

Kontrol: URL'yi tarayıcıda açınca "Hod Maden giriş takibi çalışıyor." yazmalı.

## Sheet'te ne görünür

- **Oturumlar**: her açılış için bir satır. Kullanıcı, giriş saati, son görülme, süre (dakika), cihaz, durum.
- **Log**: gelen tüm ham kayıtlar (açılış, dakikalık nabız, kapanış).

Süre, uygulama ekranda açıkken sayılır. Telefon kilitlenir ya da başka uygulamaya geçilirse oturum kapanır,
geri dönülünce yeni oturum başlar. Kapanış sinyali gelmezse süre son nabza (en fazla 1 dk sapma) göre kalır.

Not: Ad, kullanıcının kendi yazdığı addır; doğrulanmaz. Kodu değiştirirsen Apps Script'te
**Dağıt > Dağıtımları yönet > Düzenle > Yeni sürüm** ile güncelle, URL aynı kalır.
