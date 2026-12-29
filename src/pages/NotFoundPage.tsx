import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-md text-center space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wider text-slate-400">404</p>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Sayfa bulunamadı</h1>
        <p className="text-sm text-slate-600 dark:text-gray-300">
          Bu adres uygulamada yok. Ana sayfadan devam edebilirsiniz.
        </p>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          Ana sayfaya dön
        </Link>
      </div>
    </div>
  );
}
