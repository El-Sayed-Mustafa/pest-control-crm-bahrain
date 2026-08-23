const { Client } = require('pg');
if (!process.env.PG_TASK_PASSWORD) throw new Error('PG_TASK_PASSWORD is required.');
const db = new Client({
  host:'aws-0-ap-northeast-2.pooler.supabase.com',port:5432,database:'postgres',
  user:'postgres.rtmninsbqilqoenognzn',password:process.env.PG_TASK_PASSWORD,
  ssl:{rejectUnauthorized:false},connectionTimeoutMillis:25000
});
(async()=>{
  await db.connect();
  try {
    const id=(await db.query(`select customer_id from public.crm_customers order by created_date desc nulls last limit 1`)).rows[0].customer_id;
    const started=Date.now();
    const result=await db.query(`select public.crm_customer_profile($1) as profile`,[id]);
    console.log(JSON.stringify({milliseconds:Date.now()-started,bytes:JSON.stringify(result.rows[0].profile).length}));
    const plan=await db.query(`explain (analyze,buffers,format text) select public.crm_customer_profile($1)`,[id]);
    console.log(plan.rows.map(r=>r['QUERY PLAN']).join('\n'));
  } finally { await db.end(); }
})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
