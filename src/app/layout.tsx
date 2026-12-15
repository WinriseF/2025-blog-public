import '@/styles/globals.css'

import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { PageView } from '@/components/page-view'
import Layout from '@/layout'
import { RouteTransition } from '@/layout/route-transition'
import Head from '@/layout/head'
import siteContent from '@/config/site-content.json'
import { getTimeThemeInitScript } from '@/lib/time-theme'

const averia = localFont({
	src: './fonts/averia-gruesa-libre-latin.woff2',
	weight: '400',
	display: 'swap',
	preload: false,
	variable: '--font-averia-local'
})

const {
	meta: { title, description },
	theme
} = siteContent

export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false }

export const metadata: Metadata = {
	title,
	description,
	openGraph: {
		title,
		description
	},
	twitter: {
		title,
		description
	}
}

const htmlStyle = {
	cursor: 'url(/images/cursor.svg) 2 1, auto',
	'--color-brand': theme.colorBrand,
	'--color-primary': theme.colorPrimary,
	'--color-secondary': theme.colorSecondary,
	'--color-brand-secondary': theme.colorBrandSecondary,
	'--color-bg': theme.colorBg,
	'--color-border': theme.colorBorder,
	'--color-card': theme.colorCard,
	'--color-article': theme.colorArticle
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	return (
		<html lang='en' className={averia.variable} data-scroll-behavior='smooth' suppressHydrationWarning style={htmlStyle}>
			<Head />

			<body>
				<script dangerouslySetInnerHTML={{ __html: getTimeThemeInitScript() }} />
				<script
					dangerouslySetInnerHTML={{
						__html: `
					if (/windows|win32/i.test(navigator.userAgent)) {
						document.documentElement.classList.add('windows');
					}
					if (location.pathname === '/') {
						// Hold the prerendered cards until hydration, but release them if the app fails to load.
						document.documentElement.classList.add('home-starting');
						setTimeout(() => document.documentElement.classList.remove('home-starting'), 1500);
					}
		      `
					}}
				/>

				<PageView />
				<RouteTransition>
					<Layout>{children}</Layout>
				</RouteTransition>
			</body>
		</html>
	)
}
