import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CloudAuthForm } from './CloudAuthForm';

describe('akses pemulihan kata sandi', () => {
  it.each(['signup', 'signin'] as const)('menampilkan tombol pemulihan tanpa mengirim form di tab %s', (mode) => {
    const html = renderToStaticMarkup(
      <CloudAuthForm initialMode={mode} onAuthenticated={async () => null} submitLabel={{ signup: 'Daftar', signin: 'Masuk' }} />,
    );
    expect(html).toMatch(/<button\b[^>]*type="button"[^>]*>Lupa kata sandi\?<\/button>/);
  });
});
