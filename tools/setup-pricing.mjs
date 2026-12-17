import { pool, pricingSchema } from '../db-postgres.mjs';

try {
  await pool.query(pricingSchema);
  console.log('Precios y pedidos mayoristas preparados.');
} finally {
  await pool.end();
}
