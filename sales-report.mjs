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
  const summary = addSheet(book, 'Resumen', summaryCols);
  const detail = addSheet(book, 'Detalle de ventas', detailCols);
  const subtitle = `Ventas del equipo A2M · Del ${from} al ${to} (Lima)`;
  styleSheet(summary, 'Ventas por canal', subtitle, summaryCols.map(col => col[1]),
    'Incluye ventas registradas por el equipo. Excluye las anuladas.');
  styleSheet(detail, 'Perfumes vendidos', subtitle, detailCols.map(col => col[1]),
    'Cada fila corresponde a un perfume de una venta. La referencia permite agrupar sus líneas.');

  const totals = new Map([...channels.keys()].map(key => [key, { count: 0, units: 0, cents: 0 }]));
  for (const sale of sales) {
    const channel = channels.get(sale.canal);
    const subtotal = totals.get(sale.canal);
    subtotal.count += 1;
    subtotal.cents += Math.round(Number(sale.total_soles) * 100);
    // Excel dates have no time zone. Encode the Lima wall-clock time as UTC for display.
    const date = new Date(limaDate.format(new Date(sale.created_at)).replace(' ', 'T') + 'Z');
    for (const item of sale.items) {
      subtotal.units += item.cantidad;
      const cents = Math.round(Number(item.precio_unitario_soles) * 100);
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
  return book.xlsx.writeBuffer();
}
