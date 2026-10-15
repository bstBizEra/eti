import 'dotenv/config';
import pg from 'pg';
import { migrate } from './migrations.js';
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for migrations.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await migrate(pool);
  console.log('Database migrations applied.');
} finally {
  await pool.end();
}
