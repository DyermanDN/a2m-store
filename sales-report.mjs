import ExcelJS from 'exceljs';
import { addSheet, styleSheet } from './inventory-report.mjs';

const channels = new Map([['LIVE', 'Live'], ['PRESENCIAL', 'Presencial'], ['OTRO', 'Otro']]);
const currency = '"S/ "#,##0.00';
const limaDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'medium'
});

export async function buildSalesReport(sales, from, to) {
  const book = new ExcelJS.Workbook();
  book.creator = 'A2M';
  const summaryCols = [
    ['channel', 'Canal', 22], ['count', 'Ventas', 15], ['units', 'Unidades', 16], ['amount', 'Importe (S/)', 20]
  ];
  const detailCols = [
    ['date', 'Fecha y hora (Lima)', 25], ['advisor', 'Vendido por', 28], ['channel', 'Canal', 17],
    ['name', 'Perfume', 42], ['size', 'Presentación (ml)', 21], ['units', 'Cantidad', 13],
    ['price', 'Precio unitario (S/)', 22], ['amount', 'Importe (S/)', 18], ['id', 'Referencia de venta', 40]
  ];
  const advisorCols = [
    ['name', 'Vendido por', 34], ['count', 'Ventas', 15],
    ['units', 'Unidades', 16], ['amount', 'Importe (S/)', 20]
  ];
  const productCols = [
    ['name', 'Perfume', 42], ['units', 'Unidades', 16],
    ['amount', 'Importe (S/)', 20], ['code', 'Código catálogo', 34]
  ];
  const summary = addSheet(book, 'Resumen', summaryCols);
  const detail = addSheet(book, 'Detalle de ventas', detailCols);
  const advisorSheet = addSheet(book, 'Por asesor', advisorCols);
  const productSheet = addSheet(book, 'Más vendidos', productCols);
  const period = from && to ? `Del ${from} al ${to}`
    : from ? `Desde ${from}` : to ? `Hasta ${to}` : 'Historial completo';
  const subtitle = `Ventas del equipo A2M · ${period} (Lima)`;
  styleSheet(summary, 'Ventas por canal', subtitle, summaryCols.map(col => col[1]),
    'Incluye ventas registradas por el equipo. Excluye las anuladas.');
  styleSheet(detail, 'Perfumes vendidos', subtitle, detailCols.map(col => col[1]),
    'Cada fila corresponde a un perfume de una venta. La referencia permite agrupar sus líneas.');
  styleSheet(advisorSheet, 'Ventas por asesor', subtitle, advisorCols.map(col => col[1]),
    'Ordenado por importe total. Cada venta se cuenta una sola vez.');
  styleSheet(productSheet, 'Perfumes más vendidos', subtitle, productCols.map(col => col[1]),
    'Ordenado por unidades vendidas. Se suman todas las presentaciones de cada perfume.');

  const totals = new Map([...channels.keys()].map(key => [key, { count: 0, units: 0, cents: 0 }]));
  const advisors = new Map();
  const products = new Map();
  for (const sale of sales) {
    const channel = channels.get(sale.canal);
    const subtotal = totals.get(sale.canal);
    const advisorKey = sale.vendedor_id ?? sale.vendedor;
    if (!advisors.has(advisorKey)) advisors.set(advisorKey, { count: 0, units: 0, cents: 0 });
    const advisor = advisors.get(advisorKey);
    const saleCents = Math.round(Number(sale.total_soles) * 100);
    advisor.name = sale.vendedor;
    advisor.count += 1;
    advisor.cents += saleCents;
    subtotal.count += 1;
    subtotal.cents += saleCents;
    // Excel dates have no time zone. Encode the Lima wall-clock time as UTC for display.
    const date = new Date(limaDate.format(new Date(sale.created_at)).replace(' ', 'T') + 'Z');
    for (const item of sale.items) {
      subtotal.units += item.cantidad;
      advisor.units += item.cantidad;
      const cents = Math.round(Number(item.precio_unitario_soles) * 100);
      const productKey = item.producto || item.nombre;
      if (!products.has(productKey)) products.set(productKey, { units: 0, cents: 0 });
      const product = products.get(productKey);
      product.name = item.nombre;
      product.code = item.producto;
      product.units += item.cantidad;
      product.cents += cents * item.cantidad;
      detail.addRow({
        date, advisor: sale.vendedor, channel, name: item.nombre,
        size: item.ml, units: item.cantidad, price: cents / 100,
        amount: cents * item.cantidad / 100, id: sale.id
      });
    }
  }

  const total = { count: 0, units: 0, cents: 0 };
  for (const [key, group] of totals) {
    total.count += group.count;
    total.units += group.units;
    total.cents += group.cents;
    summary.addRow({ channel: channels.get(key), ...group, amount: group.cents / 100 });
  }
  const totalRow = summary.addRow({ channel: 'Total', ...total, amount: total.cents / 100 });
  totalRow.font = { bold: true };
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECE3D8' } };
  summary.getColumn('amount').numFmt = currency;
  detail.getColumn('price').numFmt = currency;
  detail.getColumn('amount').numFmt = currency;
  detail.getColumn('date').numFmt = 'dd/mm/yyyy hh:mm';
  detail.autoFilter = { from: { row: 4, column: 1 }, to: { row: detail.rowCount, column: detailCols.length } };
  const advisorRows = [...advisors.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, 'es'));
  const productRows = [...products.values()].sort((a, b) =>
    b.units - a.units || b.cents - a.cents || a.name.localeCompare(b.name, 'es'));
  for (const [sheet, rows] of [[advisorSheet, advisorRows], [productSheet, productRows]]) {
    for (const row of rows) sheet.addRow({ ...row, amount: row.cents / 100 });
    if (!rows.length) sheet.addRow(['Sin ventas en este período']);
    sheet.getColumn('amount').numFmt = currency;
  }
  return book.xlsx.writeBuffer();
}
