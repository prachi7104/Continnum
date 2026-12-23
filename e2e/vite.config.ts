// The app's own Vite setup, plus a second path that leads to the scripted recheck API.
import { mergeConfig } from 'vite';
import app from '../vite.config.ts';

export default mergeConfig(app, {
  server: { proxy: { '/recheck': { target: 'http://127.0.0.1:18788', changeOrigin: false, rewrite: (path: string) => path.replace('/recheck', '') } } },
});
