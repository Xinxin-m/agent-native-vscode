import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {uiLabels} from './src/usage/labels';
export default defineConfig({plugins:[react(),uiLabels()],base:'./',build:{outDir:'../extension/media',emptyOutDir:false,rollupOptions:{input:{boot:'src/native/boot.ts',prepared:'src/native/prepared.ts',document:'src/native/document.ts',review:'src/native/review.tsx',pdf:'src/native/pdf.ts',map:'src/native/map.ts'},output:{entryFileNames:'[name].js',chunkFileNames:chunk=>chunk.name==='main'?'main.js':'[name]-[hash].js',assetFileNames:'[name][extname]'}}}});
