import { useEffect, useRef, useState } from 'react';

export function ExcelDownloadButton({ pdfName, createWorkbook }: { pdfName: string; createWorkbook: () => Promise<Blob> }) {
	const pending = useRef<AbortController | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	useEffect(() => () => pending.current?.abort(), []);

	const download = async () => {
		if (pending.current) return;
		const controller = new AbortController();
		pending.current = controller;
		setBusy(true);
		setError('');
		try {
			const workbook = await createWorkbook();
			if (controller.signal.aborted) return;
			const url = URL.createObjectURL(workbook);
			const link = document.createElement('a');
			link.href = url;
			link.download = pdfName.replace(/\.pdf$/i, '.xlsx');
			document.body.appendChild(link);
			link.click();
			link.remove();
			window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
		} catch {
			if (!controller.signal.aborted) setError('No se pudo preparar el archivo de Excel. Intenta de nuevo.');
		} finally {
			if (!controller.signal.aborted) {
				pending.current = null;
				setBusy(false);
			}
		}
	};

	return (
		<>
			<button type="button" className="secondary-button" disabled={busy} onClick={() => void download()}>
				{busy ? 'Preparando Excel…' : 'Descargar Excel'}
			</button>
			{error && <span role="alert">{error}</span>}
		</>
	);
}
