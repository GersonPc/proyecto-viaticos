import writeXlsxFile, {
	type Cell,
	type FileContent,
	type Image as SheetImage,
	type Row,
	type Sheet,
} from 'write-excel-file/universal-single-thread';
import { liquidationTotals, type LiquidationData } from './liquidation';
import {
	dateStamp,
	expenseCents,
	expenseRows,
	imageFuelCost,
	kilometerCost,
	toCents,
	totalKilometers,
	totalsForDates,
	transferValues,
	tripDates,
	validDecimal,
	type RequestForm,
} from './request';
import type { RequestDetail } from './workflow';

function currency(cents: number): Cell {
	return { value: cents / 100, format: '"Q" #,##0.00' };
}

function enteredAmount(value: string): Cell {
	return validDecimal(value) ? currency(toCents(value)) : value || null;
}

function dateCell(value: string): Cell {
	const stamp = dateStamp(value);
	return Number.isFinite(stamp) ? { value: new Date(stamp), format: 'dd/mm/yyyy' } : value || null;
}

function header(labels: string[]): Row {
	return labels.map((value) => ({ value, fontWeight: 'bold', backgroundColor: '#EAF4E8', alignVertical: 'center', height: 22 }));
}

function worksheet(sheet: string, widths: number[], data: Row[]): Sheet<FileContent> {
	return { sheet, data, columns: widths.map((width) => ({ width })), stickyRowsCount: 1, showGridLines: false };
}

function summarySheet(title: string, fields: [string, Cell][]): Sheet<FileContent> {
	const rows = fields.map(([label, cell]): Row => [
		{ value: label, fontWeight: 'bold', alignVertical: 'center', height: 18 },
		typeof cell === 'string'
			? { value: cell, wrap: true, alignVertical: 'center', height: Math.min(390, 18 * Math.ceil((cell.length || 1) / 72)) }
			: cell,
	]);
	return worksheet(title, [33, 86], [header(['Campo', 'Valor']), ...rows]);
}

async function embedImage(src: string, anchor: SheetImage['anchor'], maxWidth: number, maxHeight: number): Promise<SheetImage> {
	const image = new Image();
	image.src = src;
	await image.decode();
	const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
	let content = await (await fetch(src)).blob();
	if (content.type === 'image/webp') {
		const canvas = document.createElement('canvas');
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('No se pudo preparar la imagen.');
		context.drawImage(image, 0, 0);
		const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
		if (!png) throw new Error('No se pudo convertir la imagen.');
		content = png;
	}
	return {
		content,
		contentType: content.type,
		width: Math.max(1, Math.round(image.naturalWidth * scale)),
		height: Math.max(1, Math.round(image.naturalHeight * scale)),
		dpi: 96,
		anchor,
		offsetX: 4,
		offsetY: 4,
	};
}

async function appendSignature(sheet: Sheet<FileContent>, signature: string) {
	if (!signature) return;
	const image = await embedImage(signature, { row: sheet.data.length + 1, column: 2 }, 200, 72);
	sheet.data.push([{ value: 'Firma del colaborador', fontWeight: 'bold', height: Math.ceil((image.height + 8) * 0.75) }]);
	sheet.images = [image];
}

async function imageSheet(title: string, labels: string[], widths: number[], attachments: { src: string; cells: Row }[]) {
	const sheet = worksheet(title, [9, ...widths, 67], [header(['N.º', ...labels, 'Imagen'])]);
	const images: SheetImage[] = [];
	for (const [index, attachment] of attachments.entries()) {
		const image = await embedImage(attachment.src, { row: index + 2, column: labels.length + 2 }, 440, 430);
		sheet.data.push([{ value: index + 1, height: Math.max(22, Math.ceil((image.height + 8) * 0.75)) }, ...attachment.cells]);
		images.push(image);
	}
	sheet.images = images;
	return sheet;
}

export async function createRequestWorkbook(form: RequestForm): Promise<Blob> {
	const { request, account } = form;
	const dates = tripDates(request);
	const totals = totalsForDates(request, dates);
	const expenses = expenseRows(request).filter((row) => row.label.trim());
	const transfer = transferValues(form);
	const summary = summarySheet('Solicitud', [
		['Colaborador', form.person.name],
		['Fecha de solicitud', dateCell(request.date)],
		['Salida', dateCell(request.departureDate)],
		['Regreso', dateCell(request.returnDate)],
		['Días de viaje', dates.length],
		['Destinos', request.destinations.join(', ')],
		['Clientes', request.clients.join(', ')],
		['Tickets de servicio', request.serviceTickets.join(', ')],
		['Tickets de proyecto', request.projectTickets.join(', ')],
		['Concepto', request.concept],
		['Kilómetros', totalKilometers(request)],
		['Combustible', currency(kilometerCost(request))],
		['Detalle de herramientas', request.toolsDetail],
		['Detalle de reparaciones', request.repairsDetail],
		['Monto solicitado', currency(totals.grandTotal)],
	]);
	const costs = worksheet(
		'Gastos por día',
		[16, ...expenses.map(({ label }) => Math.max(16, label.length + 2)), 18],
		[
			header(['Fecha', ...expenses.map(({ label }) => label), 'Total']),
			...dates.map((date) => [
				dateCell(date),
				...expenses.map(({ id }) => currency(expenseCents(request, date, id))),
				currency(totals.byDate[date]),
			]),
			['Total', ...expenses.map(({ id }) => currency(totals.byRow[id])), currency(totals.grandTotal)],
		],
	);
	const payment = summarySheet('Transferencia', [
		['Fecha', dateCell(request.date)],
		['Beneficiario', transfer.beneficiary],
		['Concepto', transfer.concept],
		['Banco', account.bank],
		['Tipo de cuenta', account.type],
		['Número de cuenta', account.number],
		['Titular', transfer.accountHolder],
		['Solicitado por', transfer.requestedBy],
		['Preparado por', transfer.preparedBy],
		['Monto', currency(totals.grandTotal)],
	]);
	await appendSignature(payment, transfer.signature);
	const sheets = [summary, costs, payment];
	if (request.images.length) {
		sheets.push(
			await imageSheet(
				'Mapas y cotizaciones',
				['Tipo', 'Fecha', 'Archivo', 'Kilómetros', 'Monto'],
				[18, 16, 40, 14, 16],
				request.images.map((image) => ({
					src: image.src,
					cells: [
						image.kind === 'route' ? 'Ruta' : 'Insumos',
						dateCell(image.date),
						{ value: image.name, wrap: true },
						image.kind === 'route' ? toCents(image.kilometers) / 100 : null,
						image.kind === 'route' ? currency(imageFuelCost(image)) : enteredAmount(image.price),
					],
				})),
			),
		);
	}
	return writeXlsxFile(sheets, { fontFamily: 'Calibri', fontSize: 11 }).toBlob();
}

export async function createLiquidationWorkbook(detail: RequestDetail, data: LiquidationData): Promise<Blob> {
	const { item, snapshot } = detail;
	const totals = liquidationTotals(data, item.totalCents);
	const summary = summarySheet('Liquidación', [
		['Colaborador', item.name],
		['Departamento', data.department],
		['Fecha de liquidación', dateCell(data.date)],
		['Salida', dateCell(item.departureDate)],
		['Regreso', dateCell(item.returnDate)],
		['Clientes', item.summary.clients.join(', ')],
		['Tickets de servicio', item.summary.serviceTickets.join(', ')],
		['Tickets de proyecto', item.summary.projectTickets.join(', ')],
		['Monto autorizado', currency(item.totalCents)],
		['Total de gastos', currency(totals.expenses)],
		['IDP', currency(totals.idp)],
		['Base', currency(totals.base)],
		['IVA', currency(totals.iva)],
		['Reintegro a TECNASA', currency(Math.max(0, totals.balance))],
		['Reintegro adjunto', currency(totals.refunded)],
		['Pendiente de reintegrar', currency(totals.outstandingRefund)],
		['Saldo a favor del colaborador', currency(totals.employeeDue)],
		['Observaciones', data.notes],
	]);
	await appendSignature(summary, snapshot.signature);
	const receipts = worksheet(
		'Comprobantes',
		[9, 16, 15, 18, 24, 18, 34, 42, 16, 15, 15, 15],
		[
			header(['N.º', 'Tipo', 'Fecha', 'Serie', 'Número DTE', 'NIT', 'Proveedor', 'Concepto', 'Valor', 'IDP', 'Base', 'IVA']),
			...data.receipts.map((receipt, index): Row => [
				index + 1,
				receipt.kind === 'invoice' ? 'Factura' : 'Reintegro',
				dateCell(receipt.date),
				receipt.series,
				receipt.dte,
				receipt.nit,
				receipt.issuer,
				receipt.concept,
				enteredAmount(receipt.amount),
				enteredAmount(receipt.idp),
				enteredAmount(receipt.base),
				enteredAmount(receipt.iva),
			]),
		],
	);
	const sheets = [summary, receipts];
	if (data.receipts.length) {
		sheets.push(
			await imageSheet(
				'Imágenes de comprobantes',
				['Tipo', 'Archivo'],
				[16, 44],
				data.receipts.map((receipt) => ({
					src: receipt.src,
					cells: [receipt.kind === 'invoice' ? 'Factura' : 'Reintegro', { value: receipt.name, wrap: true }],
				})),
			),
		);
	}
	return writeXlsxFile(sheets, { fontFamily: 'Calibri', fontSize: 11 }).toBlob();
}
