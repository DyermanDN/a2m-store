import { pool } from '../db-postgres.mjs';
import { salesSchema } from '../db-sales.mjs';

try {
  await pool.query(salesSchema);
  console.log('Registro de ventas de A2M preparado.');
} finally {
  await pool.end();
}
