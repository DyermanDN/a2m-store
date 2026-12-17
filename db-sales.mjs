import { pool } from './db-postgres.mjs';
import { unitPrice, wholesaleMinimum } from './pricing.js';

export const salesSchema = `
  CREATE TABLE IF NOT EXISTS ventas_internas (
    id UUID PRIMARY KEY,
    vendedor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    vendedor TEXT NOT NULL,
    canal TEXT NOT NULL CHECK (canal IN ('LIVE', 'PRESENCIAL', 'OTRO')),
    total_soles NUMERIC(12, 2) NOT NULL DEFAULT 0,
    items JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE ventas_internas
    ADD COLUMN IF NOT EXISTS anulada_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS anulada_por TEXT;
  ALTER TABLE ventas_internas ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON ventas_internas FROM PUBLIC;
  CREATE INDEX IF NOT EXISTS ventas_internas_fecha ON ventas_internas (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS ventas_internas_vendedor_fecha
    ON ventas_internas (vendedor_id, created_at DESC, id DESC);
`;

export class SalesError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function createStaffSale(user, body) {
  const { id, canal, items } = body ?? {};
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      !['LIVE', 'PRESENCIAL', 'OTRO'].includes(canal) ||
      !Array.isArray(items) || !items.length || items.length > 40) {
    throw new SalesError(400, 'Selecciona un canal y agrega entre 1 y 40 líneas de venta.');
  }

  for (const item of items) {
    if (!item || typeof item.producto !== 'string' || !item.producto || item.producto.length > 200 ||
        !Number.isInteger(item.ml) || item.ml < 1 || item.ml > 100000 ||
        !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 999) {
      throw new SalesError(400, 'Revisa el perfume, la presentación y la cantidad de cada línea.');
    }
  }
  const quantities = new Map();
  for (const item of items) {
    quantities.set(item.producto, (quantities.get(item.producto) ?? 0) + item.cantidad);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const staff = await client.query('SELECT rol FROM usuarios WHERE id = $1 FOR SHARE', [user.id]);
    if (!['ADMIN', 'ASESOR'].includes(staff.rows[0]?.rol)) {
      throw new SalesError(403, 'Tu cuenta no tiene acceso al panel.');
    }
    const inserted = await client.query(`
      INSERT INTO ventas_internas (id, vendedor_id, vendedor, canal)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (id) DO NOTHING
    `, [id, user.id, user.nombres || `DNI ${user.dni}`, canal]);
    if (!inserted.rowCount) {
      const { rows: [sale] } = await client.query('SELECT * FROM ventas_internas WHERE id = $1', [id]);
      if (sale.vendedor_id !== user.id || sale.canal !== canal || sale.items.length !== items.length ||
          !sale.items.every((line, index) => {
            const item = items[index];
            return line.producto === item.producto && line.ml === item.ml && line.cantidad === item.cantidad;
          })) {
        throw new SalesError(409, 'Ya se utilizó este identificador para otra venta.');
      }
      await client.query('COMMIT');
      return sale;
    }

    const { rows: products } = await client.query(`
      SELECT id, nombre, precio_soles, precio_mayor_soles, sizes, tamanio_ml, stock, agotado, activo
      FROM productos WHERE id = ANY($1::text[]) ORDER BY id COLLATE "C" FOR UPDATE
    `, [[...quantities.keys()]]);
    const byId = new Map(products.map(product => [product.id, product]));
    for (const [productId, quantity] of quantities) {
      const product = byId.get(productId);
      if (!product?.activo) throw new SalesError(409, 'Uno de los perfumes ya no está disponible.');
      const available = product.agotado ? 0 : product.stock;
      if (available < quantity) {
        throw new SalesError(409, `Stock insuficiente para ${product.nombre}. Disponibles: ${available}.`);
      }
    }

    let totalCents = 0;
    const wholesale = items.reduce((sum, item) => sum + item.cantidad, 0) >= wholesaleMinimum;
    const lines = items.map(item => {
      const product = byId.get(item.producto);
      const sizes = Array.isArray(product.sizes) && product.sizes.length
        ? product.sizes
        : [{ ml: product.tamanio_ml || 100 }];
      const sizeIndex = sizes.findIndex(size => Number(size.ml) === item.ml);
      if (sizeIndex === -1) throw new SalesError(409, 'Una presentación cambió. Vuelve a elegirla.');
      const price = sizeIndex === 0 ? product.precio_soles : (sizes[sizeIndex].price ?? product.precio_soles);
      const cents = Math.round(unitPrice(price, product.precio_soles, product.precio_mayor_soles, wholesale) * 100);
      if (!Number.isSafeInteger(cents) || cents < 0) throw new SalesError(409, 'El precio de una presentación no es válido.');
      totalCents += cents * item.cantidad;
      return {
        producto: product.id, nombre: product.nombre, ml: item.ml,
        cantidad: item.cantidad, precio_unitario_soles: (cents / 100).toFixed(2)
      };
    });
    if (totalCents > 999999999999) throw new SalesError(400, 'El total supera el máximo permitido.');

    for (const [product, quantity] of quantities) {
      await client.query(`
        UPDATE productos SET stock = stock - $1, agotado = (stock = $1), updated_at = NOW()
        WHERE id = $2
      `, [quantity, product]);
    }
    const { rows: [sale] } = await client.query(`
      UPDATE ventas_internas SET items = $2, total_soles = $3 WHERE id = $1 RETURNING *
    `, [id, JSON.stringify(lines), (totalCents / 100).toFixed(2)]);
    await client.query('COMMIT');
    return sale;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listStaffSales(user, page, status = 'todas', { from = null, to = null, advisor = null } = {}) {
  const ownSales = user.rol === 'ASESOR';
  const { rows } = await pool.query(`
    SELECT id, vendedor, canal, total_soles, items, created_at, anulada_at, anulada_por FROM ventas_internas
    WHERE ($2 = 'todas' OR ($2 = 'anuladas' AND anulada_at IS NOT NULL)
      OR ($2 = 'vigentes' AND anulada_at IS NULL))
      AND ($3::date IS NULL OR created_at >= ($3::date::timestamp AT TIME ZONE 'America/Lima'))
      AND ($4::date IS NULL OR created_at < (($4::date + 1)::timestamp AT TIME ZONE 'America/Lima'))
      AND ($5::integer IS NULL OR vendedor_id = $5)
      AND ($6::text IS NULL OR (vendedor_id IS NULL AND vendedor = $6))
    ORDER BY created_at DESC, id DESC LIMIT 21 OFFSET $1
  `, [page * 20, status, from, to, ownSales ? user.id : advisor?.id ?? null,
    ownSales ? null : advisor?.name ?? null]);
  return { ventas: rows.slice(0, 20), hayMas: rows.length > 20 };
}

export async function listHistorySellers() {
  const { rows } = await pool.query(`
    SELECT DISTINCT ON (vendedor_id, CASE WHEN vendedor_id IS NULL THEN vendedor END)
      vendedor_id, vendedor
    FROM ventas_internas
    ORDER BY vendedor_id, CASE WHEN vendedor_id IS NULL THEN vendedor END, created_at DESC, id DESC
  `);
  return rows.map(row => ({
    key: row.vendedor_id === null ? 'nombre:' + row.vendedor : 'id:' + row.vendedor_id,
    name: row.vendedor
  })).sort((a, b) => a.name.localeCompare(b.name, 'es') || a.key.localeCompare(b.key));
}

export async function listReportableStaffSales({ from, to, advisor }) {
  const { rows } = await pool.query(`
    SELECT id, vendedor_id, vendedor, canal, total_soles, items, created_at
    FROM ventas_internas
    WHERE anulada_at IS NULL
      AND ($1::date IS NULL OR created_at >= ($1::date::timestamp AT TIME ZONE 'America/Lima'))
      AND ($2::date IS NULL OR created_at < (($2::date + 1)::timestamp AT TIME ZONE 'America/Lima'))
      AND ($3::integer IS NULL OR vendedor_id = $3)
      AND ($4::text IS NULL OR (vendedor_id IS NULL AND vendedor = $4))
    ORDER BY created_at, id
  `, [from, to, advisor?.id ?? null, advisor?.name ?? null]);
  return rows;
}

export async function cancelStaffSale(user, id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [staff] } = await client.query('SELECT rol FROM usuarios WHERE id = $1 FOR SHARE', [user.id]);
    if (!['ADMIN', 'ASESOR'].includes(staff?.rol)) {
      throw new SalesError(403, 'Tu cuenta no tiene acceso al panel.');
    }
    const { rows: [sale] } = await client.query('SELECT * FROM ventas_internas WHERE id = $1 FOR UPDATE', [id]);
    if (!sale || (staff.rol !== 'ADMIN' && sale.vendedor_id !== user.id)) {
      throw new SalesError(404, 'No se encontró la venta en tu historial.');
    }
    if (sale.anulada_at) {
      await client.query('COMMIT');
      return sale;
    }

    const quantities = new Map();
    for (const item of sale.items) {
      quantities.set(item.producto, (quantities.get(item.producto) ?? 0) + item.cantidad);
    }
    const { rows: products } = await client.query(`
      SELECT id FROM productos WHERE id = ANY($1::text[])
      ORDER BY id COLLATE "C" FOR UPDATE
    `, [[...quantities.keys()]]);
    if (products.length !== quantities.size) {
      throw new SalesError(409, 'No se pudo anular: un perfume de la venta fue eliminado del catálogo.');
    }
    for (const product of products) {
      await client.query(`
        UPDATE productos SET stock = stock + $1,
          agotado = CASE WHEN stock = 0 THEN false ELSE agotado END,
          updated_at = NOW()
        WHERE id = $2
      `, [quantities.get(product.id), product.id]);
    }
    const { rows: [cancelled] } = await client.query(`
      UPDATE ventas_internas SET anulada_at = NOW(), anulada_por = $2 WHERE id = $1 RETURNING *
    `, [id, user.nombres || `DNI ${user.dni}`]);
    await client.query('COMMIT');
    return cancelled;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listAdvisors() {
  const { rows } = await pool.query("SELECT dni, nombres FROM usuarios WHERE rol = 'ASESOR' ORDER BY nombres, dni");
  return rows;
}

export async function setAdvisor(dni, enabled) {
  if (typeof dni !== 'string' || !/^\d{8}$/.test(dni) || typeof enabled !== 'boolean') {
    throw new SalesError(400, 'Ingresa un DNI de 8 dígitos.');
  }
  const result = await pool.query(`
    UPDATE usuarios SET rol = $2, updated_at = NOW()
    WHERE dni = $1 AND COALESCE(rol, 'CLIENTE') IN ('CLIENTE', 'ASESOR')
    RETURNING dni, nombres
  `, [dni, enabled ? 'ASESOR' : 'CLIENTE']);
  if (!result.rowCount) throw new SalesError(404, 'No se encontró una cuenta de asesor o cliente con ese DNI.');
  return result.rows[0];
}
