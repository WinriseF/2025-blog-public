import { createContext, useCallback, useContext } from 'react'
import DOMPurify from 'dompurify'

export function sanitizeMarkdownHtml(html: string) {
	return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style'], FORBID_ATTR: ['srcset'] })
}

type BindImage = (image: HTMLImageElement, href: string) => void | (() => void)
export const MarkdownImageSource = createContext<BindImage>((image, href) => { image.src = href })

// Bind sources in an inert fragment before inserting it into the document.
// Editable hosts restore this fragment on blur and release it on focus/unmount.
export function mountPreview(host: HTMLElement, html: string, bind: BindImage) {
	if (!html.includes('<img')) { host.innerHTML = html; return }
	const template = document.createElement('template')
	template.innerHTML = html
	const releases: (() => void)[] = []
	for (const image of template.content.querySelectorAll<HTMLImageElement>('img[src]')) {
		const href = image.getAttribute('src')!
		image.removeAttribute('src')
		const release = bind(image, href)
		if (release) releases.push(release)
	}
	host.replaceChildren(template.content)
	return () => releases.forEach(release => release())
}

export function InlineHtml({ html }: { html: string }) {
	const bind = useContext(MarkdownImageSource)
	const ref = useCallback((host: HTMLSpanElement | null) => {
		if (host) return mountPreview(host, html, bind)
	}, [html, bind])
	return <span ref={ref} />
}
