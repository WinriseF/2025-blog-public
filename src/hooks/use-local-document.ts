'use client'

import { toast } from 'sonner'
import { useState } from 'react'
import { useLocalFiles, type LocalWorkspace, type SourceGuard } from './use-local-files'
import { fileAt, type LocalFile } from '@/lib/local-files/source'

type Selection = { workspace: LocalWorkspace; path: string; entry: LocalFile }

export function useLocalDocument(
	onFile: (file: File, entry: LocalFile, signal: AbortSignal) => Promise<void>,
	guard: SourceGuard
) {
	const [selected, setSelected] = useState<Selection | null>(null)
	const [browsing, setBrowsing] = useState(false)

	async function read(workspace: LocalWorkspace, path: string, entry: LocalFile, signal: AbortSignal) {
		const file = await entry.getFile()
		signal.throwIfAborted()
		await onFile(file, entry, signal)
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
	}, guard)

	function choose(path: string, entry: LocalFile) {
		const workspace = access.current
		if (!workspace) return
		void access.run(signal => guard(async () => {
			await read(workspace, path, entry, signal)
			await access.rememberPath(workspace, path)
		}))
	}
	function refresh() {
		void access.refresh(selected?.workspace === access.current ? selected?.path : undefined)
	}

	return { access, selected, browsing, setBrowsing, choose, refresh }
}
