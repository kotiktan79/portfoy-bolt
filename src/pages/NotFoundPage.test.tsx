import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import NotFoundPage from './NotFoundPage';

describe('bilinmeyen rota', () => {
  it('Türkçe 404 ve ana sayfa bağlantısı gösterir', () => {
    render(<MemoryRouter><NotFoundPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Sayfa bulunamadı' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ana sayfaya dön' })).toHaveAttribute('href', '/');
  });

  it('App catch-all rotası tanımlı', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toContain('path="*"');
    expect(app).toContain('NotFoundPage');
  });
});
