const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

if (!process.env.PG_TASK_PASSWORD) throw new Error('PG_TASK_PASSWORD is required.');
const migration = process.argv[2];
if (!migration) throw new Error('Migration file is required.');

const db = new Client({
  host: 'aws-0-ap-northeast-2.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'postgres.rtmninsbqilqoenognzn',
  password: process.env.PG_TASK_PASSWORD,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 25000
});

(async () => {
  try {
    await db.connect();
    await db.query(fs.readFileSync(path.resolve(migration), 'utf8'));
    process.stdout.write(`Applied ${path.basename(migration)}\n`);
  } finally {
    await db.end();
  }
})().catch(error => {
  process.stderr.write(`${error.stack || error.message}\n`);
  if (error.position) process.stderr.write(`SQL position: ${error.position}\n`);
  if (error.where) process.stderr.write(`SQL context: ${error.where}\n`);
  process.exitCode = 1;
});
