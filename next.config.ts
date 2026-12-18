import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants'
import { dependencies } from './package.json'
import { NextConfig } from 'next'

// The default ORT entry emits a 25+ MiB WASM asset; use its external-WASM build instead.
const onnxRuntimeExternalEntry = './node_modules/onnxruntime-web/dist/ort.min.mjs'
const sessionPath = `/wasm/codex-session/${dependencies['@winrisef/codex-session']}`
const compressedAssets = ['wasm', 'js'].map(ext => ({
	source: sessionPath + '/:asset(.+).' + ext,
	destination: sessionPath + '/:asset.' + ext + '.br',
	has: [{ type: 'header' as const, key: 'accept-encoding', value: '(?:.*,\\s*)?br(?:\\s*,.*)?' }],
	mime: ext === 'wasm' ? 'application/wasm' : 'text/javascript'
}))
const svgLoader = { loader: '@svgr/webpack', options: { svgo: true } }

const nextConfig: NextConfig = {
	env: { CODEX_SESSION_PATH: sessionPath },
	async rewrites() {
		return { beforeFiles: compressedAssets.map(({ source, has, destination }) => ({ source, has, destination })) }
	},
	async headers() {
		return [
			{ source: sessionPath + '/:asset*', headers: [{ key: 'Vary', value: 'Accept-Encoding' }] },
			...compressedAssets.map(({ source, has, mime }) => ({
				source,
				has,
				headers: [
					{ key: 'Content-Encoding', value: 'br' },
					{ key: 'Content-Type', value: mime }
				]
			}))
		]
	},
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
		scrollRestoration: false,
		serverSourceMaps: false
	},
	turbopack: {
		resolveAlias: {
			'onnxruntime-web': onnxRuntimeExternalEntry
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

export default function config(phase: string) {
	// Keep native ESM imports and WASM URLs together, including lazy shell grammars.
	if (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER) {
		const output = 'public' + sessionPath
		if (phase === PHASE_PRODUCTION_BUILD || !existsSync(output + '/THIRD_PARTY_NOTICES.txt')) {
			const sdk = 'node_modules/@winrisef/codex-session'
			execFileSync(process.execPath, [sdk + '/scripts/build-static.mjs', output])
			for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt']) copyFileSync(path.join(sdk, file), path.join(output, file))
		}
	}
	return nextConfig
}
