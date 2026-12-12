import styles from './bookshelf.module.css'
import { useEffect, useRef } from 'react'
import { FileInput, FilePlus2, FolderOpen } from 'lucide-react'
import { LocalFileBrowser } from '@/components/local-file-browser'
import { LocalPicker } from '@/components/local-file-actions'
import type { useLocalDocument } from '@/hooks/use-local-document'

type Local = ReturnType<typeof useLocalDocument>

export function ShelfActions({ local, onNew }: { local: Local; onNew: () => void }) {
	const { access } = local
	return (
		<div className={styles.actions}>
			<button className={styles.create} type='button' aria-label='新建文档' title='新建文档' onClick={onNew} disabled={access.busy}>
				<FilePlus2 size={18} aria-hidden />
			</button>
			<LocalPicker access={access} kind='file' inputLabel='选择文件' className={styles.openFile} accept='.md,.markdown,.txt,text/markdown,text/plain'>
				<FileInput size={16} />
				打开文件
			</LocalPicker>
			<LocalPicker access={access} kind='directory' inputLabel='选择目录' className={styles.action}>
				<FolderOpen size={16} />
				打开文件夹
			</LocalPicker>
			<FolderBrowser local={local} />
		</div>
	)
}

export function FolderBrowser({ local, compact = false }: { local: Local; compact?: boolean }) {
	const { access, browsing, setBrowsing } = local
	const container = useRef<HTMLDivElement>(null)
	const source = access.current?.source
	useEffect(() => {
		if (!browsing) return
		const close = (event: PointerEvent) => {
			if (!container.current?.contains(event.target as Node)) setBrowsing(false)
		}
		const escape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setBrowsing(false)
		}
		document.addEventListener('pointerdown', close)
		document.addEventListener('keydown', escape)
		return () => {
			document.removeEventListener('pointerdown', close)
			document.removeEventListener('keydown', escape)
		}
	}, [browsing, setBrowsing])
	if (source?.kind !== 'directory') return null
	const id = compact ? 'markdown-file-browser' : 'shelf-browser'
	return (
		<div ref={container} className={styles.browser}>
			<button
				type='button'
				className={compact ? 'hover:text-brand grid size-10 place-items-center rounded-lg' : styles.action}
				aria-label='浏览文件'
				title='浏览文件'
				aria-expanded={browsing}
				aria-controls={id}
				disabled={access.busy}
				onClick={() => setBrowsing(!browsing)}>
				{compact ? <FolderOpen size={18} /> : '浏览文件'}
			</button>
			<LocalFileBrowser id={id} source={source} open={browsing} onSelect={local.choose} reading={access.busy} recommended={/\.(md|markdown|mdown|mdx)$/i} />
		</div>
	)
}
