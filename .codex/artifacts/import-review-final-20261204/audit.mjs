import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const app='/software/ai-comic-drama/app';
const require=createRequire(app+'/package.json');
const {Client}=require('pg'),{parse}=require('dotenv');
const d='/software/ai-comic-drama/.codex/artifacts/import-review-final-20261204';
const bytes=await readFile(app+'/.env.local');const env=parse(bytes);
const db=new Client({connectionString:env.DATABASE_URL,statement_timeout:15000});
await db.connect();
try {
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const active=(await db.query(`SELECT
 (SELECT count(*) FROM "GenerationTask" WHERE status IN ('PENDING','PROCESSING'))::int generation,
 (SELECT count(*) FROM "GenerationTask" WHERE input->>'kind'='assistant_execution_run' AND (output->>'status' IN ('running','stopping') OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(output->'steps','[]'::jsonb)) s WHERE s->>'status' IN ('running','unknown'))))::int assistant_executions,
 (SELECT count(*) FROM "AssistantThread" WHERE "leaseExpiresAt">now())::int assistant_replies,
 (SELECT count(*) FROM "WorkflowRun" WHERE status IN ('PENDING','RUNNING'))::int workflows,
 (SELECT count(*) FROM "SvRun" WHERE status IN ('QUEUED','RUNNING','STOPPING') OR "leaseUntil">now())::int runs,
 (SELECT count(*) FROM "SvRunStep" WHERE status IN ('SUBMITTING','PROCESSING','UNKNOWN'))::int steps,
 (SELECT count(*) FROM "SvPublication" WHERE status IN ('SCHEDULED','CLAIMED','SUBMITTING','PROCESSING','NEEDS_RECONCILIATION') OR "leaseUntil">now())::int publications,
 (SELECT count(*) FROM "SvDiscoveryJob" WHERE status IN ('PENDING','RUNNING') OR "leaseUntil">now())::int discovery`)).rows[0];
 const counts=(await db.query(`SELECT (SELECT count(*) FROM "User")::int users,(SELECT count(*) FROM "Project")::int projects,(SELECT count(*) FROM "Scene")::int scenes,(SELECT count(*) FROM "CreditTransaction")::int credits,(SELECT count(*) FROM "UserAIConfig")::int configs,(SELECT count(*) FROM "Character")::int characters,(SELECT count(*) FROM "SvVideo")::int videos,(SELECT count(*) FROM "SvRun")::int runs,(SELECT count(*) FROM "SvPublication")::int publications,(SELECT count(*) FROM "SvAccount")::int accounts`)).rows[0];
 const migrations=(await db.query('SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY started_at')).rows;
 for(const m of migrations){if(m.rolled_back_at)continue;if(!m.finished_at)throw Error('unfinished migration '+m.migration_name);const sql=await readFile(app+'/prisma/migrations/'+m.migration_name+'/migration.sql');if(createHash('sha256').update(sql).digest('hex')!==m.checksum)throw Error('migration checksum mismatch '+m.migration_name);}
 const tables=(await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN ('SvAutomation','SvAutomationDay','SvAutomationItem','SvBrowserSession','SvBrowserJob') ORDER BY tablename`)).rows.map(r=>r.tablename);
 const state={at:new Date().toISOString(),active,counts,migrations,tables,envSha:createHash('sha256').update(bytes).digest('hex'),flags:{enabled:env.SHORT_VIDEO_ENABLED==='true',autoSubmit:env.SHORT_VIDEO_AUTO_SUBMIT_ENABLED==='true',browser:env.SHORT_VIDEO_BROWSER_ENABLED==='true',browserPublish:env.SHORT_VIDEO_BROWSER_PUBLISH_ENABLED==='true'},previousCommit:(await readFile(app+'/.git-commit','utf8')).trim()};
 if(tables.includes('SvBrowserJob')){state.active.browser_jobs=Number((await db.query(`SELECT count(*) FROM "SvBrowserJob" WHERE status IN ('PENDING','RUNNING','SUBMITTED','UNKNOWN')`)).rows[0].count);}
 state.worker=(await db.query('SELECT "heartbeatAt","leaseUntil",metadata FROM "SvWorker" WHERE id=$1', ['global'])).rows[0];
 await db.query('ROLLBACK');
 await writeFile(d+'/'+(process.argv.includes('--stopped')?'drained-audit.json':process.argv.includes('--after')?'after-audit.json':'latest-audit.json'),JSON.stringify(state,null,2),{mode:0o600});
 if(!process.argv.includes('--after')&&Object.values(state.active).some(v=>v!==0))throw Error('Active operations: '+JSON.stringify(state.active));
 if(state.flags.browser||state.flags.browserPublish)throw Error('Browser and public publishing must stay off');
 console.log(JSON.stringify({ok:true,active:state.active,counts,tables,appliedMigrations:migrations.length,flags:state.flags,previousCommit:state.previousCommit}));
} finally{await db.end();}
