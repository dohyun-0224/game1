import { defineConfig } from 'vite';

// GitHub Pages에서 /game1/ 경로로 열리므로 상대 경로로 빌드한다.
export default defineConfig({ base: './' });
