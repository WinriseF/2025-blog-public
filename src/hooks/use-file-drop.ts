import { useEffect, useState, type DragEvent } from 'react'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

// Directory-aware tools use readDrop to capture file system handles instead.
export function useFileDrop(onFiles: (files: File[]) => void, disabled = false) {
	// Entering a child fires another dragenter before the parent's dragleave.
	const [depth, setDepth] = useState(0)
	const dragging = depth > 0

	useEffect(() => {
		if (!dragging) return
		const reset = () => setDepth(0)
		if (disabled) return reset()
		window.addEventListener('blur', reset)
		window.addEventListener('drop', reset)
		return () => {
			window.removeEventListener('blur', reset)
			window.removeEventListener('drop', reset)
		}
	}, [dragging, disabled])

	const dropProps = {
		onDragEnter(event: DragEvent) {
			if (!disabled && hasFiles(event)) setDepth(value => value + 1)
		},
		onDragLeave() {
			setDepth(value => Math.max(0, value - 1))
		},
		onDragOver(event: DragEvent) {
			if (!hasFiles(event)) return
			event.preventDefault()
			event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
		},
		onDrop(event: DragEvent) {
			setDepth(0)
			if (!hasFiles(event)) return
			event.preventDefault()
			if (!disabled && event.dataTransfer.files.length) onFiles(Array.from(event.dataTransfer.files))
		}
	}
	return { dragging, dropProps }
}
