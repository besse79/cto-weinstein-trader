import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {checkPackages, checkRoutes, checkWebPolicy, webDigest} from '../src/web-release.mjs';

const policy = {
  NODE_ENV:'production', MKD_READ_ONLY_ENABLED:'true',
  WEINSTEIN_MKD_PAPER_ENABLED:'true', WEINSTEIN_PAPER_ONLY_MODE:'true',
  BROKER_ENABLED:'false', LIVE_EXECUTION_AUTHORIZED:'false',
  DATABASE_URL:'example', APP_TOKEN:'placeholder', MKD_API_URL:'http://localhost', WEINSTEIN_RESEARCH_CACHE:'/data/weinstein',
  WEINSTEIN_PORTFOLIO_ARCHIVE:'/data/archive.json'
};
test('PAPER server refuses missing settings, broker, live mode and non-production launch', () => {
  checkWebPolicy(policy);
  for (const [key,value] of Object.entries(policy)) {
    assert.throws(() => checkWebPolicy({...policy,[key]:undefined}), new RegExp(key));
    if (value === 'true' || value === 'false')
      assert.throws(() => checkWebPolicy({...policy,[key]:String(value !== 'true')}), new RegExp(key));
  }
  assert.throws(() => checkWebPolicy({...policy,NODE_ENV:'development'}), /NODE_ENV/);
});

const paths = Object.fromEntries(['dashboard','paper-candidates','scanner','portfolio-archive',
  'portfolio-backtest'].map(route => ['/api/' + route + '/route', route + '/route.js']));
const prerender = {routes:{'/':{}}, dynamicRoutes:{}};
test('critical APIs stay present and no API may have a prerendered response', () => {
  checkRoutes(paths,prerender);
  for (const path of Object.keys(paths))
    assert.throws(() => checkRoutes({...paths,[path]:undefined},prerender), /Missing runtime API/);
  for (const map of ['routes','dynamicRoutes'])
    assert.throws(() => checkRoutes(paths,{...prerender,[map]:{'/api/scanner':{}}}), /Prerendered/);
});

const dep = {version:'1.0',integrity:'sha512-test'};
const lock = {packages:{'':{},next:dep,native:{...dep,optional:true}}};
const installed = {packages:{next:dep}};
test('dependency index must agree with lock including installed native packages', () => {
  checkPackages(lock,installed);
  assert.throws(() => checkPackages(lock,{packages:{}}), /Dependency/);
  assert.throws(() => checkPackages(lock,{packages:{next:dep,native:{...dep,integrity:'other'}}}), /native/);
  assert.throws(() => checkPackages(lock,{packages:{next:dep,extra:dep}}), /Unexpected/);
});

test('release digest rejects build ID drift and symlinks, detects changed assets and ignores caches', t => {
  const root = mkdtempSync(join(tmpdir(),'weinstein-web-'));
  t.after(() => rmSync(root,{force:true,recursive:true}));
  const put = (path,value) => {
    mkdirSync(dirname(join(root,path)),{recursive:true});
    writeFileSync(join(root,path),JSON.stringify(value));
  };
  for (const path of ['app/page.tsx','lib/db.ts','src/web-release.mjs','scripts/start-paper-web.sh',
    'scripts/verify-paper-web.mjs','package.json','next.config.mjs','.next/static/asset.js']) put(path,{});
  put('package-lock.json',lock);
  put('node_modules/.package-lock.json',installed);
  put('.next/server/app-paths-manifest.json',paths);
  put('.next/prerender-manifest.json',prerender);
  const sha='1'.repeat(40);
  writeFileSync(join(root,'.next/BUILD_ID'),sha);
  assert.throws(() => webDigest(root,'2'.repeat(40)), /build ID/);
  const digest = webDigest(root,sha);
  put('.next/cache/cache.json','temporary');
  put('.next/trace','trace');
  assert.equal(webDigest(root,sha),digest);
  put('.next/static/asset.js','changed');
  assert.notEqual(webDigest(root,sha),digest);
  symlinkSync('asset.js',join(root,'.next/static/link'));
  assert.throws(() => webDigest(root,sha), /Unexpected release entry/);
});
