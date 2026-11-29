'use client'

import { useEffect, useRef, useState } from 'react'
import type { LocalAccess, LocalWorkspace, SourceGuard } from './use-local-files'
import { fileAt, type LocalFile } from '@/lib/local-files/source'

type Selection = { workspace: LocalWorkspace; path: string; entry: LocalFile }

export function useLocalDocument(
	access: LocalAccess,
	onFile: (file: File, entry: LocalFile, signal: AbortSignal) => void | Promise<void>,
	guard?: SourceGuard
) {
	const [selected, setSelected] = useState<Selection | null>(null)
	const [browsing, setBrowsing] = useState(false)
	const [reading, setReading] = useState(false)
	const operation = useRef<AbortController | null>(null)
	const latest = useRef({ access, onFile })
	latest.current = { access, onFile }

	async function load(workspace: LocalWorkspace, path: string, entry?: LocalFile) {
		operation.current?.abort()
		const controller = new AbortController()
		operation.current = controller
		setReading(true)
		try {
			const target = entry ?? (await fileAt(workspace.source, path))
			const file = await target.getFile()
			controller.signal.throwIfAborted()
			await latest.current.onFile(file, target, controller.signal)
			controller.signal.throwIfAborted()
			setSelected({ workspace, path, entry: target })
			setBrowsing(false)
			void latest.current.access.rememberPath(workspace, path)
		} catch (error) {
			if (!controller.signal.aborted) {
				latest.current.access.setError(error instanceof Error ? error.message : String(error))
				if (workspace.source.kind === 'directory') setBrowsing(true)
			}
		} finally {
			if (operation.current === controller) setReading(false)
		}
	}

	useEffect(() => {
		const workspace = access.current
		if (!workspace) return
		if (workspace.source.kind === 'file') void load(workspace, workspace.source.name, workspace.source)
		else if (workspace.path) void load(workspace, workspace.path)
		else {
			setBrowsing(true)
			setReading(false)
		}
		return () => {
			operation.current?.abort()
		}
	}, [access.current])

	function choose(path: string, entry: LocalFile) {
		const workspace = access.current
		if (!workspace) return
		const action = () => {
			access.setError('')
			return load(workspace, path, entry)
		}
		void (guard ? guard(action) : action())
	}
	function refresh() {
		const path = selected?.workspace === access.current ? selected.path : undefined
		void access.refresh(guard, path)
	}
	function close() {
		operation.current?.abort()
		setSelected(null)
		setReading(false)
		setBrowsing(false)
	}

	return { selected, browsing, setBrowsing, reading, choose, refresh, close }
}
