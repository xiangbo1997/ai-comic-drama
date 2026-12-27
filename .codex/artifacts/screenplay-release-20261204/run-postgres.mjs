import {createRequire} from 'node:module';import{readFileSync}from'node:fs';import{spawnSync}from'node:child_process';
const require=createRequire('/software/ai-comic-drama/app/package.json');
const env=require('dotenv').parse(readFileSync('/software/ai-comic-drama/.codex/artifacts/screenplay-release-20261204/.env.test'));
const result=spawnSync('pnpm',['exec','vitest','run','--config','vitest.postgres.config.ts',...process.argv.slice(2)],{cwd:'/software/ai-comic-drama/app',env:{...process.env,...env},stdio:'inherit'});process.exit(result.status??1);
