import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** QR-код генерується в браузері (npm qrcode), без зовнішніх сервісів. */
export function QrCode({ text, size = 180 }: { text: string; size?: number }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toString(text, {
      type: 'svg',
      width: size - 20,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0D1117', light: '#FFFFFF' },
    })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [text, size]);
  return (
    <div
      role="img"
      aria-label={`QR-код: ${text}`}
      data-testid="qr-code"
      style={{
        width: size,
        height: size,
        background: '#FFFFFF',
        borderRadius: 10,
        padding: 10,
        boxSizing: 'border-box',
        alignSelf: 'center',
      }}
      // SVG згенеровано локально з нашого ж рядка адреси
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}
