'use client'

import { createRef, use, useCallback, useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import type { BundledLanguage } from 'shiki'
import { MarkdownEditor, codeBlocks, editableTables, MarkdownImageSource, sanitizeMarkdownHtml, renderedMarkdown, type EditorProps, type HighlightToken } from '@winrisef/markdown-editor'
import { MermaidDiagram } from '@/components/mermaid-diagram'
import { parseMarkdownHtml, useMarkdownRender } from '@/hooks/use-markdown-render'
import { getAssetUrl } from '@/lib/asset-url'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { fileAt, type LocalEntry } from '@/lib/local-files/source'
import '@winrisef/markdown-editor/style.css'
import './editor.css'

const renderHtml = (html: string) => parseMarkdownHtml(html, Picture)
const renderBlockHtml = (html: string) => renderHtml(sanitizeMarkdownHtml(html))

function Rendered({ source, disclosures }: { source: string; disclosures?: RefObject<boolean[] | null> }) {
	const { content } = useMarkdownRender(source, { worker: false, parseHtml: renderBlockHtml })
	const host = useRef<HTMLDivElement>(null)
	useLayoutEffect(() => {
		if (!content || !host.current || !disclosures) return
		const items = host.current.querySelectorAll('details')
		disclosures.current?.forEach((open, index) => {
			if (items[index]) items[index].open = open
		})
		return () => { disclosures.current = Array.from(items, item => item.open) }
	}, [content, disclosures])
	return disclosures ? <div ref={host}>{content}</div> : content
}
let katex: Promise<typeof import('katex')> | undefined
function Formula({ tex, ready }: { tex: string; ready: Promise<typeof import('katex')> }) {
	const { renderToString } = use(ready)
	const math = renderToString(tex, { throwOnError: false, displayMode: true, output: 'mathml' })
	return <span className='md-formula' dangerouslySetInnerHTML={{ __html: math }} />
}
type LocalDoc = { source: LocalEntry; path: string }
function bindImage(img: HTMLImageElement, href: string, local?: LocalDoc) {
	if (!href) return
	if (local?.source.kind !== 'directory' || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) {
		img.src = href.startsWith('//') ? href : getAssetUrl(href)
		return
	}
	let active = true, objectUrl = ''
	async function read({ source, path }: LocalDoc) {
		const base = new URL(path.split('/').map(encodeURIComponent).join('/'), 'https://local.invalid/')
		const entry = await fileAt(source, decodeURIComponent(new URL(href, base).pathname.slice(1)))
		const file = await entry.getFile()
		if (active) img.src = objectUrl = URL.createObjectURL(file)
	}
	void read(local).catch(() => { /* The image's alt text remains visible. */ })
	return () => {
		active = false
		if (objectUrl) URL.revokeObjectURL(objectUrl)
	}
}

function Picture({ src, alt = '', title }: { src: string; alt?: string; title?: string }) {
	const resolve = useContext(MarkdownImageSource)
	const ref = useCallback((img: HTMLImageElement | null) => {
		if (img) {
			img.removeAttribute('src')
			return resolve(img, src)
		}
	}, [resolve, src])
	return <img ref={ref} alt={alt} title={title} loading="lazy" decoding="async" />
}

const features = [
	editableTables,
	renderedMarkdown({
		image: (url, alt) => <Picture src={url} alt={alt} />,
		math: tex => <Formula tex={tex} ready={katex ??= import('katex')} />,
		markdown: source => <Rendered source={source} disclosures={/<details[\s>]/i.test(source) ? createRef<boolean[]>() : undefined} />
	}),
	codeBlocks({
		copy: copyToClipboard,
		fences: { mermaid: code => <MermaidDiagram chart={code} /> },
		async highlight(code, lang) {
			const { codeToTokens, stringifyTokenStyle } = await import('shiki')
			const { tokens } = await codeToTokens(code, { lang: lang as BundledLanguage, defaultColor: false, themes: { light: 'one-light', dark: 'github-dark' } })
			const spans: HighlightToken[] = []
			for (const row of tokens)
				for (const token of row) {
					if (token.content.length)
						spans.push({ from: token.offset, to: token.offset + token.content.length, style: stringifyTokenStyle(token.htmlStyle ?? {}) })
				}
			return spans
		}
	})
]

export default function ArticleEditor({ local, ...props }: Omit<EditorProps, 'features' | 'className'> & { local?: LocalDoc }) {
	const source = local?.source, path = local?.path
	const resolve = useCallback((img: HTMLImageElement, href: string) =>
		bindImage(img, href, source && path ? { source, path } : undefined), [source, path])
	return (
		<MarkdownImageSource.Provider value={resolve}>
			<MarkdownEditor {...props} features={features} className='prose' />
		</MarkdownImageSource.Provider>
	)
}
