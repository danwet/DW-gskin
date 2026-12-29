import {readFileSync,writeFileSync} from 'node:fs';
import ts from 'typescript';
const source=new URL('../lib/mobiele-sam.ts',import.meta.url),target=new URL('../src-tauri/src/mobile-sam/transport.js',import.meta.url);
const generated='// Generated from lib/mobiele-sam.ts by scripts/generate-private-sam.mjs. Do not edit.\n'+ts.transpileModule(readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,removeComments:false}}).outputText;
if(process.argv.includes('--check')){if(readFileSync(target,'utf8')!==generated)throw Error('Private Sam transport differs from shared source');}else writeFileSync(target,generated);
