import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
export default defineConfig({root,build:{outDir:process.env.PROBE_OUT!,emptyOutDir:true,target:'safari17'},publicDir:false});
