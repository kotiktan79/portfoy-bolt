import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileBottomNav from './MobileBottomNav';
import DesktopSidebar from './DesktopSidebar';
import { DESKTOP_NAV, MOBILE_PRIMARY_NAV, MORE_NAV } from '../lib/appNav';
import { readFileSync } from 'node:fs';

vi.mock('./AuthGate', () => ({ signOut: () => {} }));

describe('sade gezinme', () => {
  it('mobil alt çubuk en fazla 5 sekmedir ve Daha fazla içerir', () => {
    render(<MobileBottomNav onNavigate={() => {}} currentPage="home" />);
    const nav = screen.getByRole('navigation', { name: 'Alt menü' });
    expect(nav.querySelectorAll('button')).toHaveLength(5);
    expect(MOBILE_PRIMARY_NAV).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Daha fazla' })).toBeInTheDocument();
    expect(screen.getByText('Pozisyonlar')).toBeInTheDocument();
    expect(screen.getByText('Performans')).toBeInTheDocument();
  });

  it('Daha fazla tüm kalan rotaları açar', () => {
    const onNavigate = vi.fn();
    render(<MobileBottomNav onNavigate={onNavigate} currentPage="home" />);
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla' }));
    for (const item of MORE_NAV) {
      expect(screen.getByRole('button', { name: item.label })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Canlı' }));
    expect(onNavigate).toHaveBeenCalledWith('live');
    fireEvent.click(screen.getByRole('button', { name: 'Daha fazla' }));
    expect(screen.getByRole('button', { name: 'Çıkış yap' })).toBeInTheDocument();
  });

  it('masaüstü kenar çubuğu tüm ana rotaları listeler', () => {
    render(<MemoryRouter><DesktopSidebar /></MemoryRouter>);
    for (const item of DESKTOP_NAV) {
      expect(screen.getByRole('link', { name: item.label })).toHaveAttribute('href', item.path);
    }
  });

  it('mevcut sayfa rotaları durur', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    for (const path of ['/', '/holdings', '/ai-advisor', '/allocation', '/performance', '/daily-report', '/live', '/research', '/projection', '/olcu', '/romanya-ev']) {
      expect(app).toContain(`path="${path}"`);
    }
  });
});
