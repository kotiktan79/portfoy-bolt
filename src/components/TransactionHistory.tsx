import { useState, useEffect } from 'react';
import { TrendingUp, TrendingDown, Calendar } from 'lucide-react';
import { Transaction, getAllTransactions } from '../services/transactionService';
import { formatCurrency } from '../services/priceService';
import { getCurrencySymbol } from '../services/currencyService';
import { format } from 'date-fns';
import { usePortfolio } from '../contexts/PortfolioContext';
import { transactionAssetLabel } from '../lib/assetNames';

function transactionCurrency(tx: Transaction, holdingCurrency?: string | null): string {
  const raw = String(tx.currency || holdingCurrency || 'TRY').toUpperCase();
  if (raw === 'EURO') return 'EUR';
  if (raw === 'TL') return 'TRY';
  return raw;
}

export function TransactionHistory() {
  const { holdings } = usePortfolio();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const byId = new Map(holdings.map(h => [h.id, h]));

  useEffect(() => {
    loadTransactions();
  }, []);

  async function loadTransactions() {
    setLoading(true);
    const data = await getAllTransactions();
    setTransactions(data.slice(0, 10));
    setLoading(false);
  }

  if (loading) {
    return (
      <div className="bg-white dark:bg-gray-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-gray-800">
        <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Son İşlemler</h3>
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-slate-100 dark:bg-gray-800 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (transactions.length === 0) {
    return (
      <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
        <h3 className="text-lg font-semibold text-slate-900 mb-4">Son İşlemler</h3>
        <div className="text-center py-8 text-slate-500">
          <Calendar className="mx-auto mb-2" size={32} />
          <p>Henüz işlem kaydı yok</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
      <h3 className="text-lg font-semibold text-slate-900 mb-4">Son İşlemler</h3>
      <div className="space-y-3">
        {transactions.map((transaction) => {
          const holding = byId.get(transaction.holding_id);
          const ccy = transactionCurrency(transaction, holding?.currency);
          const mark = getCurrencySymbol(ccy);
          return (
          <div
            key={transaction.id}
            className="flex items-center justify-between p-3 bg-slate-50 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg ${
                  transaction.transaction_type === 'buy'
                    ? 'bg-green-100 text-green-600'
                    : 'bg-red-100 text-red-600'
                }`}
              >
                {transaction.transaction_type === 'buy' ? (
                  <TrendingUp size={20} />
                ) : (
                  <TrendingDown size={20} />
                )}
              </div>
              <div>
                <p className="font-medium text-slate-900">
                  {(() => {
                    const label = transactionAssetLabel(holding);
                    const side = transaction.transaction_type === 'buy' ? 'Alış' : 'Satış';
                    return `${side} · ${label.name}`;
                  })()}
                </p>
                <p className="text-sm text-slate-600">
                  {format(new Date(transaction.transaction_date), 'dd MMM yyyy, HH:mm')}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-semibold text-slate-900">
                {formatCurrency(transaction.quantity)} adet
              </p>
              <p className="text-sm text-slate-600">
                {formatCurrency(transaction.price)} {mark} × {transaction.quantity}
              </p>
              <p className="text-xs text-slate-500">
                Toplam: {formatCurrency(transaction.total_amount)} {mark}
              </p>
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}
