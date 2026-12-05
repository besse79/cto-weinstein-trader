import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const scanner=readFileSync(new URL('../app/api/scanner/route.ts',import.meta.url),'utf8');
test('scanner binds excluded symbols as one PostgreSQL text-array parameter',()=>{
 assert.match(scanner,/symbol = ANY\(\$1::text\[\]\)/);
 assert.match(scanner,/\[excluded\]/);
 assert.doesNotMatch(scanner,/\[\.\.\.excluded\]/);
});

test('MKD research includes excluded symbols as blocked inventory rows',()=>{
 assert.match(scanner,/excluded=mkdEnabled\?\[\]:EXCLUDED_SYMBOLS/);
 assert.match(scanner,/if\(mkdEnabled&&!blocked\)/);
 assert.match(scanner,/blocked\?'SOURCE_POLICY_BLOCKED'/);
});
