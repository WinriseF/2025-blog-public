import { ASSET_ORIGIN } from '@/lib/asset-url'

export default function Head() {
	return (
		<head>
			<link rel='manifest' href='/manifest.json' />
			<link rel='preconnect' href={ASSET_ORIGIN} crossOrigin='anonymous' />
			<link rel='dns-prefetch' href={ASSET_ORIGIN} />
		</head>
	)
}
