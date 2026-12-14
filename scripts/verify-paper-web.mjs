import {accessSync, constants, statSync} from 'node:fs';
import {join} from 'node:path';
import {checkWebPolicy, webDigest} from '../src/web-release.mjs';

const env = process.env;
const digest = webDigest(process.cwd(), env.WEINSTEIN_WEB_SHA);
if (process.argv[2] === '--digest') {
  console.log(digest);
} else {
  if (digest !== env.WEINSTEIN_WEB_DIGEST) throw Error('Invalid web artifact digest');
  checkWebPolicy(env);
  for (const file of [join(env.WEINSTEIN_RESEARCH_CACHE, 'latest.json'), env.WEINSTEIN_PORTFOLIO_ARCHIVE]) {
    accessSync(file, constants.R_OK);
    if (!statSync(file).isFile()) throw Error('Invalid research mount');
  }
  console.log('Verified PAPER web', env.WEINSTEIN_WEB_SHA);
}
