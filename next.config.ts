import path from 'node:path'
import { NextConfig } from 'next'

// The default ORT entry emits a 25+ MiB WASM asset; use its external-WASM build instead.
const onnxRuntimeExternalEntry = './node_modules/onnxruntime-web/dist/ort.min.mjs'
const browserNodeStub = './src/lib/codex-session/browser-node-stub.ts'
const svgLoader = { loader: '@svgr/webpack', options: { svgo: true } }

const nextConfig: NextConfig = {
	devIndicators: false,
	reactStrictMode: false,
	reactCompiler: true,
	pageExtensions: ['ts', 'tsx', 'js', 'jsx', 'md', 'mdx'],
	typescript: {
		ignoreBuildErrors: false
	},
	outputFileTracingIncludes: {
		'/toolbox/database/runtime/**/*': ['./node_modules/@sqlite.org/sqlite-wasm/dist/index.mjs', './node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm']
	},
	experimental: {
		scrollRestoration: false
	},
	turbopack: {
		resolveAlias: {
			'onnxruntime-web': onnxRuntimeExternalEntry,
			'fs/promises': { browser: browserNodeStub },
			module: { browser: browserNodeStub }
		},
		rules: {
			'*.svg': {
				condition: { path: /(^|\/)src\/svgs\// },
				loaders: [svgLoader],
				as: '*.js'
			}
		}
	},
	webpack: config => {
		config.resolve.alias = {
			...config.resolve.alias,
			'onnxruntime-web$': path.resolve(onnxRuntimeExternalEntry)
		}
		config.resolve.fallback = {
			...config.resolve.fallback,
			fs: false,
			'fs/promises': false,
			module: false
		}

		config.module.rules.push({
			test: /\.svg$/i,
			include: path.resolve('src/svgs'),
			use: [svgLoader]
		})

		return config
	},

	async redirects() {
		return [
			{
				source: '/zh',
				destination: '/',
				permanent: true
			},
			{
				source: '/en',
				destination: '/',
				permanent: true
			}
		]
	}
}

export default nextConfig
