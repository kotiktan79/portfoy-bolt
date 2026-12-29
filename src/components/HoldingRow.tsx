import { ManualPriceWarning } from './ManualPriceWarning';
import { useState, useEffect, memo } from 'react';
import { Pencil, Trash2, TrendingUp, TrendingDown, Edit3, Lock, Wallet } from 'lucide-react';
import { Holding } from '../lib/supabase';
import { formatCurrency, formatCurrencyUSD, formatPercentage, getCachedUSDRate } from '../services/priceService';
import { BuySellModal } from './BuySellModal';
import { ManualPriceUpdateModal } from './ManualPriceUpdateModal';
import { getCurrencySymbol, getExchangeRate } from '../services/currencyService';
import { displayCurrency, nativeUnrealized } from '../lib/holdingPnl';
import { ASSET_TYPE_LABELS } from '../constants/assetTypes';
import { effectiveAssetType } from '../config/portfolioPolicy';
import { assetColor, fmtQty, fmtPrice } from '../lib/chartTheme';
import { moneyWithSymbol } from '../lib/moneyDisplay';
import { assetName } from '../lib/assetNames';
import { StaleBadge } from './StaleBadge';
import { holdingPriceDay, isHoldingPriceOld } from '../lib/freshness';
import { dayInTZ } from '../lib/eurPnl';

// Varlık tipi renk noktası — palet light/dark için farklı step kullanır,
// hook'suz CSS-only çözüm: iki nokta, biri light'ta biri dark'ta görünür.
function TypeDot({ assetType }: { assetType: string }) {
  return (
    <>
      <span className="inline-block w-2 h-2 rounded-full flex-shrink-0 dark:hidden" style={{ backgroundColor: assetColor(assetType, false) }} />
      <span className="hidden dark:inline-block w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: assetColor(assetType, true) }} />
    </>
  );
}

interface HoldingRowProps {
  holding: Holding;
  stalePrice?: boolean;
  onEdit: (holding: Holding) => void;
  onDelete: (id: string) => void;
  onTransactionComplete: () => void;
}

export const HoldingRow = memo(function HoldingRow({ holding, stalePrice, onEdit, onDelete, onTransactionComplete }: HoldingRowProps) {
  const [showBuyModal, setShowBuyModal] = useState(false);
  const [showSellModal, setShowSellModal] = useState(false);
  const [showPriceUpdateModal, setShowPriceUpdateModal] = useState(false);
  // Kur gelmeden dolar rakamı basılmaz (null → formatCurrencyUSD '—' döner). Eskiden sabit
  // 46,70 ile ilk render'da %5 sapmalı tutar görünüyordu.
  const [usdRate, setUsdRate] = useState<number | null>(null);
  const [cashTRYRate, setCashTRYRate] = useState(1);
  const ccy = displayCurrency(holding);
  const native = nativeUnrealized({ ...holding, currency: ccy });
  const sym = getCurrencySymbol(ccy);

  const isCash = holding.asset_type === 'cash';

  useEffect(() => {
    let cancelled = false;
    getCachedUSDRate().then(rate => { if (!cancelled) setUsdRate(rate); });
    if (isCash && holding.symbol !== 'TRY') {
      getExchangeRate(holding.symbol, 'TRY').then(rate => { if (!cancelled) setCashTRYRate(rate || 1); });
    } else {
      setCashTRYRate(1);
    }
    return () => { cancelled = true; };
  }, [holding, isCash]);

  const isPositive = native.pnl >= 0;

  const getAssetTypeLabel = (type: string) => ASSET_TYPE_LABELS[effectiveAssetType(type, holding.symbol)] || type;

  if (isCash) {
    const tryValue = holding.quantity * cashTRYRate;
    const curSymbol = holding.symbol === 'TRY' ? '₺'
      : holding.symbol === 'USD' ? '$'
      : holding.symbol === 'EUR' ? '€'
      : holding.symbol === 'GBP' ? '£'
      : holding.symbol === 'RUB' ? '₽'
      : holding.symbol;

    return (
      <>
        <tr className="border-b border-brand-50 bg-brand-50/30 hover:bg-brand-50/60 transition-colors">
          <td className="px-3 md:px-5 py-3 md:py-4">
            <div className="flex items-center gap-2">
              <Wallet size={16} className="text-brand-500" />
              <div className="flex flex-col">
                <span className="font-semibold text-xs md:text-sm text-gray-900 dark:text-white">{curSymbol} {holding.symbol}</span>
                <span className="text-xs text-brand-500">Nakit</span>
              </div>
            </div>
          </td>
          <td className="px-3 md:px-5 py-3 md:py-4 text-right text-gray-500 text-xs md:text-sm hidden sm:table-cell">-</td>
          <td className="px-3 md:px-5 py-3 md:py-4 text-right text-gray-700 dark:text-gray-300 text-xs md:text-sm hidden md:table-cell">
            {holding.quantity.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </td>
          <td className="px-3 md:px-5 py-3 md:py-4 text-right">
            <div className="flex flex-col items-end">
              {holding.symbol !== 'TRY' ? (
                <>
                  <span className="font-semibold text-xs md:text-sm text-gray-900 dark:text-white">1 {holding.symbol}</span>
                  <span className="text-[10px] md:text-xs text-brand-600 whitespace-nowrap">= {moneyWithSymbol(cashTRYRate.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }), '₺')}</span>
                </>
              ) : (
                <span className="font-semibold text-xs md:text-sm text-gray-900 dark:text-white whitespace-nowrap">{moneyWithSymbol('1', '₺')}</span>
              )}
            </div>
          </td>
          <td className="px-3 md:px-5 py-3 md:py-4 text-right hidden lg:table-cell">
            <div className="flex flex-col items-end">
              <span className="font-bold text-sm text-gray-900 dark:text-white whitespace-nowrap">{moneyWithSymbol(tryValue.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), '₺')}</span>
              {holding.symbol !== 'TRY' && (
                <span className="text-xs text-brand-500">${formatCurrencyUSD(tryValue, usdRate)}</span>
              )}
            </div>
          </td>
          <td className="px-3 md:px-5 py-3 md:py-4 text-right">
            <span className="text-xs md:text-sm text-gray-400">-</span>
          </td>
          <td className="px-3 md:px-5 py-3 md:py-4">
            <div className="flex items-center justify-end gap-1 md:gap-2">
              <button
                onClick={() => onEdit(holding)}
                className="p-1.5 md:p-2 text-brand-600 hover:bg-brand-50 rounded-lg transition-colors"
                title="Düzenle"
              >
                <Pencil size={16} />
              </button>
              <button
                onClick={() => onDelete(holding.id)}
                className="p-1.5 md:p-2 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors"
                title="Sil"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </td>
        </tr>
      </>
    );
  }

  return (
    <>
      <tr className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
        {/* Varlik */}
        <td className="px-3 md:px-5 py-3 md:py-4">
          <div className="flex flex-col">
            <span className="font-semibold text-xs md:text-sm text-gray-900 dark:text-white flex flex-wrap items-center gap-1.5">
              <TypeDot assetType={effectiveAssetType(holding.asset_type, holding.symbol)} />
              {holding.symbol}
              {(stalePrice || isHoldingPriceOld(holding, dayInTZ(new Date()))) && <StaleBadge kind="price" priceDay={holdingPriceDay(holding)} />}
            </span>
            <span className="text-[10px] md:text-xs text-gray-500 dark:text-gray-400 pl-[14px]">{assetName(holding.symbol, holding.price_notes)} · {getAssetTypeLabel(holding.asset_type)}</span>
            {holding.price_notes && (
              <span className="text-[9px] text-gray-400 dark:text-gray-500">
                {holding.price_notes.includes('Binance') ? '\u2B21 Binance' :
                 holding.price_notes.includes('Revolut') ? '\u25C8 Revolut' :
                 ''}
              </span>
            )}
          </div>
        </td>
        {/* Alis Fiyati - hidden on mobile */}
        <td className="px-3 md:px-5 py-3 md:py-4 text-right text-xs md:text-sm tabular-nums text-gray-700 dark:text-gray-300 hidden sm:table-cell">
          {fmtPrice(holding.purchase_price)}
        </td>
        {/* Miktar - hidden on mobile */}
        <td className="px-3 md:px-5 py-3 md:py-4 text-right text-xs md:text-sm tabular-nums text-gray-700 dark:text-gray-300 hidden md:table-cell">
          {fmtQty(holding.quantity)}
        </td>
        {/* Guncel Fiyat */}
        <td className="px-3 md:px-5 py-3 md:py-4 text-right">
          <div className="flex items-center justify-end gap-1 md:gap-2">
            <div className="flex flex-col items-end">
              <div className="flex items-center gap-1">
                <span className="font-semibold text-xs md:text-sm tabular-nums text-gray-900 dark:text-white whitespace-nowrap">
                  {moneyWithSymbol(fmtPrice(holding.current_price), sym)}
                </span>
                {holding.manual_price && (
                  <Lock size={10} className="text-brand-600 md:hidden" />
                )}
                {holding.manual_price && (
                  <Lock size={12} className="text-brand-600 hidden md:inline" />
                )}
              </div>
              <ManualPriceWarning holding={holding} />
              {holding.manual_price && holding.manual_price_updated_at && (
                <span className="text-[10px] md:text-xs text-brand-600 hidden sm:block">
                  {new Date(holding.manual_price_updated_at).toLocaleDateString('tr-TR', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
              )}
              {holding.price_notes && (
                <span className="text-[10px] md:text-xs text-gray-500 italic max-w-[80px] md:max-w-[150px] truncate hidden sm:block" title={holding.price_notes}>
                  {holding.price_notes}
                </span>
              )}
            </div>
            <button
              onClick={() => setShowPriceUpdateModal(true)}
              className="p-1 text-gray-400 hover:text-brand-600 hover:bg-brand-50 rounded transition-colors hidden sm:inline-flex"
              title="Manuel Fiyat Güncelle"
            >
              <Edit3 size={14} />
            </button>
          </div>
        </td>
        {/* Toplam Deger - hidden on mobile */}
        <td className="px-3 md:px-5 py-3 md:py-4 text-right hidden lg:table-cell">
          <div className="flex flex-col items-end">
            <span className="font-bold text-sm text-gray-900 dark:text-white whitespace-nowrap">
              {moneyWithSymbol(formatCurrency(native.value), sym)}
            </span>
            {ccy === 'TRY' && (
              <span className="text-xs text-brand-600 dark:text-brand-400">
                ${formatCurrencyUSD(native.value, usdRate)}
              </span>
            )}
          </div>
        </td>
        {/* K/Z */}
        <td className="px-3 md:px-5 py-3 md:py-4 text-right">
          <div className="flex flex-col items-end">
            <span className={`font-bold text-xs md:text-sm tabular-nums whitespace-nowrap ${isPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
              {isPositive ? '+' : ''}{moneyWithSymbol(formatCurrency(native.pnl), sym)}
            </span>
            <span className={`text-[10px] md:text-xs font-semibold tabular-nums ${isPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
              {formatPercentage(native.pnlPercent)}
            </span>
          </div>
        </td>
        {/* Islemler */}
        <td className="px-2 md:px-5 py-3 md:py-4">
          <div className="flex items-center justify-end gap-0.5 md:gap-2">
            <button
              onClick={() => setShowBuyModal(true)}
              className="p-1.5 md:p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors"
              title="Alış Yap"
            >
              <TrendingUp size={15} className="md:hidden" />
              <TrendingUp size={18} className="hidden md:block" />
            </button>
            <button
              onClick={() => setShowSellModal(true)}
              className="p-1.5 md:p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
              title="Satış Yap"
            >
              <TrendingDown size={15} className="md:hidden" />
              <TrendingDown size={18} className="hidden md:block" />
            </button>
            <button
              onClick={() => onEdit(holding)}
              className="p-1.5 md:p-2 text-brand-600 hover:bg-brand-50 rounded-lg transition-colors hidden sm:inline-flex"
              title="Düzenle"
            >
              <Pencil size={18} />
            </button>
            <button
              onClick={() => onDelete(holding.id)}
              className="p-1.5 md:p-2 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors hidden sm:inline-flex"
              title="Sil"
            >
              <Trash2 size={18} />
            </button>
          </div>
        </td>
      </tr>

      {showBuyModal && (
        <BuySellModal
          holding={holding}
          type="buy"
          onClose={() => setShowBuyModal(false)}
          onComplete={() => {
            setShowBuyModal(false);
            onTransactionComplete();
          }}
        />
      )}

      {showSellModal && (
        <BuySellModal
          holding={holding}
          type="sell"
          onClose={() => setShowSellModal(false)}
          onComplete={() => {
            setShowSellModal(false);
            onTransactionComplete();
          }}
        />
      )}

      {showPriceUpdateModal && (
        <ManualPriceUpdateModal
          isOpen={showPriceUpdateModal}
          onClose={() => setShowPriceUpdateModal(false)}
          symbol={holding.symbol}
          currentPrice={holding.current_price}
          onUpdatePrice={async (_symbol, newPrice, notes) => {
            const { supabase } = await import('../lib/supabase');
            const { error } = await supabase
              .from('holdings')
              .update({
                current_price: newPrice,
                manual_price: true,
                manual_price_updated_at: new Date().toISOString(),
                price_notes: notes || null,
                updated_at: new Date().toISOString()
              })
              .eq('id', holding.id);

            if (error) throw error;
            onTransactionComplete();
          }}
        />
      )}
    </>
  );
});
