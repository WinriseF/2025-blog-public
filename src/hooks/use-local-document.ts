'use client'

import { toast } from 'sonner'
import { useState } from 'react'
import { useLocalFiles, type LocalWorkspace, type SourceGuard } from './use-local-files'
import { canRenameFile, fileAt, renameLocalFile, supportsPicker, type LocalDirectory, type LocalFile } from '@/lib/local-files/source'

export type DocumentSelection = { workspace: LocalWorkspace; path: string; entry: LocalFile }

export type DocumentLocation = { selected: DocumentSelection | null; current: LocalWorkspace | null }

export function useLocalDocument(
	onFile: (file: File, selection: DocumentSelection, signal: AbortSignal, anchor?: string) => Promise<void>,
	onImport: (source: LocalDirectory, signal: AbortSignal) => Promise<void>,
	reading: boolean,
	guard: SourceGuard,
	resume?: DocumentLocation
) {
	const [selected, setSelected] = useState<DocumentSelection | null>(resume?.selected ?? null)
	const [browsing, setBrowsing] = useState(false)

	async function read(workspace: LocalWorkspace, path: string, entry: LocalFile, signal: AbortSignal, anchor?: string) {
		const file = await entry.getFile()
		signal.throwIfAborted()
		await onFile(file, { workspace, path, entry }, signal, anchor)
		signal.throwIfAborted()
		setSelected({ workspace, path, entry })
		setBrowsing(false)
	}

	async function openWorkspace(workspace: LocalWorkspace, signal: AbortSignal) {
		const { source, path } = workspace
		if (source.kind === 'file') return read(workspace, source.name, source, signal)
		// A folder dropped into the reader can be browsed without replacing the active document.
		if (!path && (!reading || source.selectedFiles)) {
			await onImport(source, signal)
			setBrowsing(false)
			// Importing books leaves the current document and its workspace intact.
			return false
		}
		if (path) {
			try {
				await read(workspace, path, await fileAt(source, path), signal)
				return
			} catch (error) {
				signal.throwIfAborted()
				toast.error(error instanceof Error ? error.message : String(error))
			}
		}
		// A remembered document can disappear while the folder itself is still usable.
		setBrowsing(true)
	}

	const access = useLocalFiles('markdown', openWorkspace, guard, resume)

	function choose(workspace: LocalWorkspace | null | undefined, path: string, entry?: LocalFile, anchor?: string) {
		if (!workspace) return
		void access.run(signal =>
			guard(async () => {
				await read(workspace, path, entry ?? (await fileAt(workspace.source, path)), signal, anchor)
				await access.rememberPath(workspace, path)
			})
		)
	}
	function refresh() {
		void access.refresh(selected?.path, selected?.workspace)
	}

	const handle = selected?.entry.handle
	const canRename =
		canRenameFile(handle) && (selected?.workspace.source.kind === 'directory' ? !!selected.workspace.source.handle : supportsPicker('directory'))
	function rename(name: string) {
		if (!selected || !canRenameFile(handle) || name === selected.entry.name) return
		return access.run(async signal => {
			const { workspace } = selected
			const entry = await renameLocalFile(handle, workspace.source, selected.path, name)
			const path = selected.path.slice(0, selected.path.lastIndexOf('/') + 1) + name
			const next = { ...workspace, source: workspace.source.kind === 'file' ? entry : workspace.source, path }
			if (!signal.aborted) {
				setSelected({ entry, path, workspace: next })
				access.setCurrent(current => (current?.source === workspace.source ? next : current))
				setBrowsing(false)
			}
			await access.rememberPath(next, path)
		})
	}

	return {
		access,
		selected,
		browsing,
		setBrowsing,
		refresh,
		canRename,
		rename,
		restoreLocation(location: DocumentLocation) {
			access.setCurrent(location.current)
			setSelected(location.selected)
			setBrowsing(false)
		},
		choose: (path: string, entry: LocalFile) => choose(access.current, path, entry),
		follow: (path: string, anchor?: string) => choose(selected?.workspace, path, undefined, anchor)
	}
}
