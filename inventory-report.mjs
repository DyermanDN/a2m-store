import ExcelJS from 'exceljs';

const categoryLabels = new Map([
  ['arabe', 'Árabes'], ['disenador', 'Diseñador'], ['nicho', 'Nicho'], ['decant', 'Decants']
]);
const lowStock = 3;

export function addSheet(book, name, columns) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] });
  sheet.columns = columns.map(([key, , width]) => ({ key, width }));
  return sheet;
}

export function styleSheet(sheet, title, subtitle, headers, note) {
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.mergeCells(2, 1, 2, headers.length);
  sheet.mergeCells(3, 1, 3, headers.length);
  sheet.getCell('A1').value = title;
  sheet.getCell('A1').font = { bold: true, size: 18, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF211B18' } };
  sheet.getRow(1).height = 34;
  sheet.getCell('A2').value = subtitle;
  sheet.getCell('A3').value = note;
  sheet.getCell('A3').alignment = { wrapText: true, vertical: 'middle' };
  sheet.getRow(3).height = 28;
  sheet.getRow(4).values = headers;
  sheet.getRow(4).height = 23;
  sheet.getRow(4).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF59473B' } };
  });
}

export async function buildInventoryReport(products, capturedAt = new Date()) {
  const book = new ExcelJS.Workbook();
  book.creator = 'A2M';
  book.created = capturedAt;
  const date = new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima'
  }).format(capturedAt);
  const summaryColumns = [
    ['category', 'Categoría', 26], ['count', 'Perfumes', 14], ['stock', 'Stock registrado', 20],
    ['available', 'Unidades a la venta', 22], ['low', 'Stock bajo', 14],
    ['soldOut', 'Agotados', 14], ['inactive', 'Inactivos', 14], ['paused', 'Pausados', 14]
  ];
  const detailColumns = [
    ['category', 'Categoría', 18], ['name', 'Perfume', 40], ['brand', 'Marca', 24],
    ['sizes', 'Presentaciones (ml)', 22], ['stock', 'Stock registrado', 19],
    ['available', 'Unidades a la venta', 22], ['price', 'Precio base (S/)', 19],
    ['status', 'Estado', 15], ['id', 'Código catálogo', 30]
  ];
  const summary = addSheet(book, 'Resumen', summaryColumns);
  const detail = addSheet(book, 'Inventario', detailColumns);
  styleSheet(summary, 'Inventario por categoría', `Catálogo A2M · ${date} (Lima)`, summaryColumns.map(column => column[1]),
    'Stock bajo: de 1 a 3 unidades a la venta. Los perfumes inactivos y pausados aparecen por separado.');
  styleSheet(detail, 'Detalle de inventario', `Catálogo A2M · ${date} (Lima)`, detailColumns.map(column => column[1]),
    'Stock por perfume, compartido entre presentaciones. El precio base corresponde al catálogo.');

  const empty = () => ({ count: 0, stock: 0, available: 0, low: 0, soldOut: 0, inactive: 0, paused: 0 });
  const totals = empty();
  const groups = new Map();
  for (const product of products) {
    const category = categoryLabels.get(product.categoria) ?? (product.categoria || 'Sin categoría');
    const stock = Number(product.stock);
    const available = product.activo && !product.agotado ? Math.max(0, stock) : 0;
    let status = 'Disponible';
    if (!product.activo) status = 'Inactivo';
    else if (stock <= 0) status = 'Agotado';
    else if (product.agotado) status = 'Pausado';
    else if (available <= lowStock) status = 'Stock bajo';

    if (!groups.has(category)) groups.set(category, empty());
    for (const group of [groups.get(category), totals]) {
      group.count += 1;
      group.stock += stock;
      group.available += available;
      if (status === 'Agotado') group.soldOut += 1;
      else if (status === 'Pausado') group.paused += 1;
      else if (status === 'Inactivo') group.inactive += 1;
      else if (status === 'Stock bajo') group.low += 1;
    }

    const sizes = Array.isArray(product.sizes) ? product.sizes.map(size => size.ml).filter(Boolean) : [];
    const row = detail.addRow({
      category, name: product.nombre, brand: product.marca,
      sizes: sizes.length ? sizes.join(' / ') : (product.tamanio_ml || ''),
      stock, available, price: Number(product.precio_soles), status, id: product.id
    });
    if (status === 'Stock bajo' || status === 'Agotado') {
      row.getCell('status').font = { bold: true, color: { argb: 'FF944321' } };
    }
  }
  detail.getColumn('price').numFmt = '"S/ "#,##0.00';
  detail.autoFilter = { from: { row: 4, column: 1 }, to: { row: detail.rowCount, column: detailColumns.length } };
  for (const [category, group] of groups) summary.addRow({ category, ...group });
  const total = summary.addRow({ category: 'Total', ...totals });
  total.font = { bold: true };
  total.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECE3D8' } };
  return book.xlsx.writeBuffer();
}
