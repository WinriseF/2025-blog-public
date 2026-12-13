import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

type FileDropOptions = {
	onFiles: (files: File[]) => void
	disabled?: boolean
	onDirectoryDrop?: () => void
}

// Tools that need directory handles still use readDrop in the original drop event.
export function useFileDrop({ onFiles, disabled, onDirectoryDrop }: FileDropOptions) {
	// Crossing nested children changes depth without changing the highlight.
	const depth = useRef(0)
	const [dragging, setDragging] = useState(false)
	const reset = useCallback(() => {
		depth.current = 0
		setDragging(false)
	}, [])

	useEffect(() => {
		if (!dragging) return
		if (disabled) return reset()
		window.addEventListener('blur', reset)
		window.addEventListener('drop', reset)
		return () => {
			window.removeEventListener('blur', reset)
			window.removeEventListener('drop', reset)
		}
	}, [dragging, disabled, reset])

	const dropProps = {
		onDragEnter(event: DragEvent) {
			if (disabled || !hasFiles(event)) return
			depth.current += 1
			if (depth.current === 1) setDragging(true)
		},
		onDragLeave() {
			if (!depth.current) return
			depth.current -= 1
			if (!depth.current) setDragging(false)
		},
		onDragOver(event: DragEvent) {
			if (!hasFiles(event)) return
			event.preventDefault()
			event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
		},
		onDrop(event: DragEvent) {
			reset()
			if (!hasFiles(event)) return
			event.preventDefault()
			if (disabled) return
			const { files, items } = event.dataTransfer
			if (onDirectoryDrop && Array.from(items).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
				onDirectoryDrop()
				return
			}
			if (files.length) onFiles(Array.from(files))
		}
	}
	return { dragging, dropProps }
}
