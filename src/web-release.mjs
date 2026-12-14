import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, lstatSync} from 'node:fs';
import {join} from 'node:path';

function requireRelease(ok, message) {
  if (!ok) throw Error(message);
}

export function checkWebPolicy(env) {
  for (const [key, value] of Object.entries({
    NODE_ENV:'production', MKD_READ_ONLY_ENABLED:'true',
    WEINSTEIN_MKD_PAPER_ENABLED:'true', WEINSTEIN_PAPER_ONLY_MODE:'true',
    BROKER_ENABLED:'false', LIVE_EXECUTION_AUTHORIZED:'false'
  })) requireRelease(env[key] === value, 'Invalid web policy: ' + key);
  for (const key of ['DATABASE_URL', 'APP_TOKEN', 'MKD_API_URL', 'WEINSTEIN_RESEARCH_CACHE', 'WEINSTEIN_PORTFOLIO_ARCHIVE'])
    requireRelease(env[key]?.trim(), 'Missing web setting: ' + key);
}

export function checkRoutes(paths, prerender) {
  for (const route of ['dashboard', 'paper-candidates', 'scanner', 'portfolio-archive', 'portfolio-backtest']) {
    requireRelease(paths['/api/' + route + '/route'], 'Missing runtime API: ' + route);
  }
  for (const routes of [prerender.routes, prerender.dynamicRoutes]) {
    requireRelease(!Object.keys(routes).some(path => path.startsWith('/api/')), 'Prerendered API');
  }
}

export function checkPackages(lock, installed) {
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path || entry.optional && !installed.packages[path]) continue;
    const found = installed.packages[path];
    requireRelease(found && found.version === entry.version && entry.integrity &&
      found.integrity === entry.integrity, 'Dependency mismatch: ' + path);
  }
  for (const path of Object.keys(installed.packages))
    requireRelease(Object.hasOwn(lock.packages, path), 'Unexpected dependency: ' + path);
}

// Hash the immutable application, installed dependency index and Next output.
// Keep the expected digest outside both the web root and the data mounts.
export function webDigest(root, sha) {
  const read = path => readFileSync(join(root, path), 'utf8');
  const json = path => JSON.parse(read(path));
  requireRelease(/^[0-9a-f]{40}$/.test(sha) && read('.next/BUILD_ID').trim() === sha,
    'Wrong Next build ID');
  checkRoutes(json('.next/server/app-paths-manifest.json'), json('.next/prerender-manifest.json'));
  checkPackages(json('package-lock.json'), json('node_modules/.package-lock.json'));
  const hash = createHash('sha256');
  function add(path) {
    const file = join(root, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) add(path + '/' + name);
    } else {
      requireRelease(stat.isFile(), 'Unexpected release entry: ' + path);
      const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
      hash.update(JSON.stringify([path, digest]) + '\n');
    }
  }
  for (const path of ['app','lib','src','scripts/start-paper-web.sh','scripts/verify-paper-web.mjs',
    'package.json','package-lock.json','next.config.mjs','node_modules/.package-lock.json']) add(path);
  for (const name of readdirSync(join(root,'.next')).sort()) {
    if (name !== 'cache' && name !== 'trace') add('.next/' + name);
  }
  return hash.digest('hex');
}
