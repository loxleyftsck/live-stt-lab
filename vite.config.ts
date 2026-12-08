import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'STT_ADAPTER_');
  const proxy = {
    ...(env.STT_ADAPTER_A_URL ? { '/api/adapter-a': { target: env.STT_ADAPTER_A_URL, ws: true } } : {}),
    ...(env.STT_ADAPTER_B_URL ? { '/api/adapter-b': { target: env.STT_ADAPTER_B_URL, ws: true } } : {}),
  };
  return { plugins: [react(), tailwindcss()], server: { proxy }, preview: { proxy } };
});
