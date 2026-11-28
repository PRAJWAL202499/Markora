import QRCode from 'qrcode';
import { useMemo } from 'react';

export function AttendanceQr({ token }: { token: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create([{ data: new TextEncoder().encode(token), mode: 'byte' }], { errorCorrectionLevel: 'M' });
    const size = modules.size, quiet = 4, paths: string[] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (modules.get(y, x)) paths.push('M' + (x + quiet) + ' ' + (y + quiet) + 'h1v1h-1z');
    }
    return { size: size + 2 * quiet, path: paths.join('') };
  }, [token]);
  return <svg className="attendance-qr" role="img" aria-label="Live attendance QR" viewBox={'0 0 ' + size + ' ' + size} shapeRendering="crispEdges">
    <title>Live attendance QR</title><rect width="100%" height="100%" fill="#fff" /><path d={path} fill="#000" />
  </svg>;
}
