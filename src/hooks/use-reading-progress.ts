import { useLayoutEffect } from 'react'
import { goToHeading, type EditorView } from '@winrisef/markdown-editor/outline'
import { changeBook, type Book } from '@/lib/markdown-library'

// CodeMirror compresses tall documents. A source offset remains meaningful when
// the virtual scroll range and the number of wrapped lines change.
export function useReadingProgress(flush: React.RefObject<(() => void) | null>, book: Book | undefined, getView: () => EditorView | null, anchor?: string) {
	useLayoutEffect(() => {
		if (!book) return
		let view: EditorView | null = null
		let last = { position: book.position, offset: book.offset, progress: book.progress }
		let timer: number | undefined, idle: number | undefined
		let ready = false
		function save() {
			clearTimeout(timer)
			clearTimeout(idle)
			timer = idle = undefined
			if (!ready || !view?.dom.isConnected || !book) return
			const length = view.state.doc.length
			const top = view.documentTop
			const bounds = view.contentDOM.getBoundingClientRect()
			const atEnd = window.scrollY > 0 && bounds.bottom <= window.innerHeight + 3
			const position = top >= 0 ? 0 : view.posAtCoords({ x: bounds.left + 2, y: 1 }, false)
			const offset = position ? Math.round(view.coordsAtPos(position)?.top ?? 0) : 0
			const progress = atEnd ? 1 : Math.min(0.99, position / Math.max(1, length))
			if (last.position === position && last.offset === offset && last.progress === progress) return
			last = { position, offset, progress }
			void changeBook(book.id, last)
		}
		function schedule() {
			if (!ready) return
			timer ??= window.setTimeout(save, 2000)
			clearTimeout(idle)
			idle = window.setTimeout(save, 300)
		}
		let frame = requestAnimationFrame(() => {
			view = getView()
			if (!view) return
			const pos = Math.min(view.state.doc.length, book.position)
			if (!anchor && (pos || book.progress === 1)) {
				goToHeading(view, book.progress === 1 ? view.state.doc.length : pos, false)
				frame = requestAnimationFrame(() => {
					const rect = view?.coordsAtPos(pos)
					if (book.progress === 1) window.scrollTo(0, document.documentElement.scrollHeight)
					else if (rect) window.scrollBy(0, rect.top - book.offset)
					ready = true
				})
			} else ready = true
		})
		flush.current = save
		window.addEventListener('scroll', schedule, { passive: true })
		window.addEventListener('pagehide', save)
		document.addEventListener('visibilitychange', save)
		return () => {
			flush.current = null
			cancelAnimationFrame(frame)
			save()
			window.removeEventListener('scroll', schedule)
			window.removeEventListener('pagehide', save)
			document.removeEventListener('visibilitychange', save)
		}
	}, [book, anchor])
}
