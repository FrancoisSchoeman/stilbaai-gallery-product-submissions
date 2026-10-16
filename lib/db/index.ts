import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema';

const poolConnection = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  // Each serverless instance has its own pool; shared MySQL hosts cap connections per user.
  connectionLimit: 3,
  queueLimit: 0,
  enableKeepAlive: true,
});

export const db = drizzle(poolConnection, { schema, mode: 'default' });
