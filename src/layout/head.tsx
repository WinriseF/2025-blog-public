import { ASSET_ORIGIN } from '@/lib/asset-url'

export default function Head() {
	return (
		<head>
			<link rel='preload' as='image' type='image/webp' href='/images/transitions/planets.webp' fetchPriority='low' />
			<link rel='preload' as='image' type='image/webp' href='/images/transitions/sdo-sun.webp' fetchPriority='low' />

			<link rel='manifest' href='/manifest.json' />

			<link rel='icon' type='image/png' sizes='1024x1024' href='/favicon.png' />
			<link rel='apple-touch-icon' sizes='1024x1024' href='/favicon.png' />

			<link rel='preconnect' href={ASSET_ORIGIN} crossOrigin='anonymous' />
			<link rel='dns-prefetch' href={ASSET_ORIGIN} />

			<link rel='preconnect' href='https://fonts.googleapis.com' />
			<link rel='preconnect' href='https://fonts.gstatic.com' crossOrigin='anonymous' />

			<link href='https://fonts.googleapis.com/css2?family=Averia+Gruesa+Libre&display=swap' rel='stylesheet' />
		</head>
	)
}
