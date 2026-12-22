import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    AutoImport({
      resolvers: [ElementPlusResolver()],
      imports: ['vue', 'vue-router', 'pinia', 'vue-i18n'],
      dts: 'src/auto-imports.d.ts',
    }),
    Components({
      resolvers: [ElementPlusResolver()],
      dts: 'src/components.d.ts',
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true, // 监听 0.0.0.0，允许局域网设备访问
    // 本地用 Cloudflare / ngrok 等穿透时 Host 会变；否则 Vite 拦截并提示 allowedHosts
    allowedHosts: true,
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3410',
        changeOrigin: true,
      },
      // MCP Streamable HTTP：Cloudflare 等穿透打到 Vite 时需转发到后端（勿被 SPA 吃成 404）
      '/mcp': {
        target: 'http://127.0.0.1:3410',
        changeOrigin: true,
        // 显式保留鉴权头，避免部分客户端／代理丢 Authorization
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, req) => {
            const auth = req.headers.authorization
            if (auth) proxyReq.setHeader('authorization', auth)
            const apiKey = req.headers['x-api-key']
            if (apiKey) {
              proxyReq.setHeader(
                'x-api-key',
                Array.isArray(apiKey) ? String(apiKey[0]) : String(apiKey),
              )
            }
          })
        },
      },
      // 房间图 / 附件：与生产 Nginx /files/ 一致，转发到后端静态目录
      '/files': {
        target: 'http://127.0.0.1:3410',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 4173,
  },
})
