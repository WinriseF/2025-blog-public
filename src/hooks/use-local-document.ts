'use client'

import { toast } from 'sonner'
import { useState } from 'react'
import { useLocalFiles, type LocalWorkspace, type SourceGuard } from './use-local-files'
import { fileAt, type LocalFile } from '@/lib/local-files/source'

type Selection = { workspace: LocalWorkspace; path: string; entry: LocalFile }

export type DocumentLocation = { selected: Selection | null; current: LocalWorkspace | null }

export function useLocalDocument(
	onFile: (file: File, entry: LocalFile, signal: AbortSignal, anchor?: string) => Promise<void>,
	guard: SourceGuard,
	resume?: DocumentLocation
) {
	const [selected, setSelected] = useState<Selection | null>(resume?.selected ?? null)
	const [browsing, setBrowsing] = useState(false)

	async function read(workspace: LocalWorkspace, path: string, entry: LocalFile, signal: AbortSignal, anchor?: string) {
		const file = await entry.getFile()
		signal.throwIfAborted()
		await onFile(file, entry, signal, anchor)
		signal.throwIfAborted()
		setSelected({ workspace, path, entry })
		setBrowsing(false)
	}

	const access = useLocalFiles('markdown', async (workspace, signal) => {
		const { source, path } = workspace
		if (source.kind === 'file') return read(workspace, source.name, source, signal)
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
	}, guard, resume)

	function choose(workspace: LocalWorkspace | null | undefined, path: string, entry?: LocalFile, anchor?: string) {
		if (!workspace) return
		void access.run(signal => guard(async () => {
			await read(workspace, path, entry ?? await fileAt(workspace.source, path), signal, anchor)
			await access.rememberPath(workspace, path)
		}))
	}
	function refresh() {
		void access.refresh(selected?.path, selected?.workspace)
	}

	return {
		access, selected, browsing, setBrowsing, refresh,
		restoreLocation(location: DocumentLocation) {
			access.setCurrent(location.current)
			setSelected(location.selected)
			setBrowsing(false)
		},
		choose: (path: string, entry: LocalFile) => choose(access.current, path, entry),
		follow: (path: string, anchor?: string) => choose(selected?.workspace, path, undefined, anchor)
	}
}
