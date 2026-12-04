'use client'

import { createContext, createRef, use, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { BundledLanguage } from 'shiki'
import { MarkdownEditor, codeBlocks, editableTables, renderedMarkdown, type EditorProps, type HighlightToken } from '@winrisef/markdown-editor'
import { MermaidDiagram } from '@/components/mermaid-diagram'
import { useMarkdownRender } from '@/hooks/use-markdown-render'
import { getAssetUrl } from '@/lib/asset-url'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { fileAt, type LocalEntry } from '@/lib/local-files/source'
import '@winrisef/markdown-editor/style.css'
import './editor.css'

function Rendered({ source, disclosures }: { source: string; disclosures?: RefObject<boolean[] | null> }) {
	const { content } = useMarkdownRender(source, { worker: false })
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
const LocalDocument = createContext<LocalDoc | undefined>(undefined)
function Picture({ href, alt }: { href: string; alt: string }) {
	const local = useContext(LocalDocument)
	const [url, setUrl] = useState('')

	const relative = !!local && local.source.kind === 'directory' && !/^(?:[a-z][\w+.-]*:|\/)/i.test(href)
	useEffect(() => {
		if (!relative || !local) return
		let valid = true,
			objectUrl = ''
		setUrl('')
		const root = new URL('https://local.invalid/')
		const read = async () => {
			const base = new URL(local.path.split('/').map(encodeURIComponent).join('/'), root)
			const path = decodeURIComponent(new URL(href, base).pathname.slice(1))
			return (await fileAt(local.source, path)).getFile()
		}
		void read()
			.then(file => {
				if (valid) {
					objectUrl = URL.createObjectURL(file)
					setUrl(objectUrl)
				}
			})
			.catch(() => {})
		return () => {
			valid = false
			if (objectUrl) URL.revokeObjectURL(objectUrl)
		}
	}, [relative, local?.source, local?.path, href])
	const src = relative ? url : getAssetUrl(href)
	return src ? (
		<img src={src} alt={alt} loading='lazy' decoding='async' className='h-auto max-w-full cursor-pointer transition-opacity hover:opacity-80' />
	) : (
		<span>{alt || href}</span>
	)
}

const features = [
	editableTables,
	renderedMarkdown({
		image: (url, alt) => <Picture href={url} alt={alt} />,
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
	return (
		<LocalDocument.Provider value={local}>
			<MarkdownEditor {...props} features={features} className='prose border-border rounded-xl border' />
		</LocalDocument.Provider>
	)
}
