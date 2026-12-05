# Ana sayfanın shadcn/ui bileşenleri

Card ve Button, resmi shadcn/ui `shadcn@2.3.0` etiketi altındaki `apps/www/registry/new-york/ui/` kaynaklarından alınmıştır (MIT, LICENSE.txt). Tailwind 3 için resmi önerilen CLI sürümü package.json içinde tam `2.3.0` olarak sabittir; lockfile commit edilir. CSS tokenları mevcut slate açık/koyu sınıflarına, Button boyutu 44px dokunma hedefine uyarlandı. Kullanılmayan bileşenler kurulmadı. Global CSS, Tailwind yapılandırması ve diğer sayfaların UI kiti değiştirilmedi.

Kaynak: https://github.com/shadcn-ui/ui/tree/shadcn%402.3.0/apps/www/registry/new-york/ui
Kurulum: https://v3.shadcn.com/docs/installation/vite

Eklenen doğrudan paketler: shadcn 2.3.0 (yalnız geliştirme), @radix-ui/react-slot 1.1.2, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 2.6.0. class-variance-authority Apache-2.0 lisanslıdır; diğer doğrudan paketler MIT lisanslıdır. Wealthfolio/Ghostfolio veya başka bir portföy uygulamasından kod alınmadı.
