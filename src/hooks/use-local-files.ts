'use client'

import { toast } from 'sonner'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { localTools, requireInput, type EntryKind, type LocalTool } from '@/lib/local-files/policy'
import { fromFiles, fromHandle, permission, pickSource, readDrop, type LocalDirectory, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { clearLegacySessionBinding, loadRecentFiles, rememberRecentFile, updateRecentFiles, type SavedSource } from '@/lib/local-files/storage'

export type LocalWorkspace<S extends LocalEntry = LocalEntry> = { source: S; path?: string }
export type SourceGuard = (action: () => Promise<void>, replacesDocument?: boolean) => void | Promise<unknown>
const directly: SourceGuard = action => action()
const restored = (saved: SavedSource): LocalWorkspace => ({ source: fromHandle(saved.handle), path: saved.path })
type SourceByInput = { file: LocalFile; directory: LocalDirectory; mixed: LocalEntry }
type ToolSource<T extends LocalTool> = SourceByInput[(typeof localTools)[T]['input']]
type OpenReason = 'select' | 'recent' | 'auto' | 'refresh'

export function useLocalFiles<T extends LocalTool>(
	tool: T,
	onOpen: (workspace: LocalWorkspace<ToolSource<T>>, signal: AbortSignal, automatic: boolean) => void | boolean | Promise<void | boolean>,
	guard: SourceGuard = directly,
	resume?: { current: LocalWorkspace | null }
) {
	const { input, memory } = localTools[tool]
	const sessionKey = 'toolbox-open:' + tool
	const [recent, setRecent] = useState<SavedSource[]>([])
	const [current, setCurrent] = useState<LocalWorkspace | null>(resume?.current ?? null)
	const [busy, setBusy] = useState(true)
	const operation = useRef<AbortController | null>(null)
	const callbacks = useRef({ onOpen, guard })
	callbacks.current = { onOpen, guard }

	async function run(action: (signal: AbortSignal) => void | Promise<unknown>) {
		if (operation.current) return
		const controller = new AbortController()
		operation.current = controller
		setBusy(true)
		try {
			await action(controller.signal)
		} catch (error) {
			if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError'))
				toast.error(error instanceof Error ? error.message : String(error))
		} finally {
			if (operation.current === controller) {
				operation.current = null
				setBusy(false)
			}
		}
	}

	async function open(workspace: LocalWorkspace, reason: OpenReason, signal: AbortSignal) {
		const { source } = workspace
		const { handle } = source
		requireInput(input, source.kind)
		if (handle && reason !== 'select') {
			const granted = await permission(handle, 'read', reason === 'recent')
			if (granted !== 'granted') {
				if (reason === 'auto') return
				throw new Error('未获得读取权限，请恢复访问或重新选择。')
			}
		}
		// Probe the root before a workspace switch can discard a draft. Never walk its children here.
		if (source.kind === 'directory' && source.handle) for await (const _ of source.entries()) break

		signal.throwIfAborted()
		await callbacks.current.guard(async () => {
			signal.throwIfAborted()
			// requireInput above narrows the runtime source to this tool's declared input.
			const accepted = await callbacks.current.onOpen(workspace as LocalWorkspace<ToolSource<T>>, signal, reason === 'auto')
			if (accepted === false) return
			signal.throwIfAborted()
			if (memory === 'recent' && (reason === 'select' || reason === 'recent')) {
				try {
					const files = handle ? await rememberRecentFile(tool, handle) : null
					if (files) setRecent(files)
					signal.throwIfAborted()
					if (files) sessionStorage.setItem(sessionKey, files[0].id)
					else sessionStorage.removeItem(sessionKey)
				} catch {
					signal.throwIfAborted()
					sessionStorage.removeItem(sessionKey)
					toast.warning('已打开，但浏览器无法记住此位置。')
				}
			}
			signal.throwIfAborted()
			setCurrent(workspace)
		}, source.kind === 'file' || !!workspace.path)
	}

	useEffect(() => {
		void run(async signal => {
			if (memory === 'session') return clearLegacySessionBinding().catch(() => {})
			if (memory !== 'recent') return
			const files = await loadRecentFiles(tool)
			signal.throwIfAborted()
			setRecent(files)
			const active = sessionStorage.getItem(sessionKey)
			const last = files.find(file => file.id === active)
			if (last && !resume) await open(restored(last), 'auto', signal)
		})
		return () => {
			operation.current?.abort()
			operation.current = null
		}
	}, [tool])

	function pick(kind: EntryKind) {
		return run(async signal => open({ source: await pickSource('toolbox-' + tool, kind, input) }, 'select', signal))
	}
	function importFiles(files: File[]) {
		if (files.length) return run(async signal => open({ source: await fromFiles(files, input) }, 'select', signal))
	}
	const dropHandlers = {
		onDragOver(event: DragEvent) {
			if (event.dataTransfer.types.includes('Files')) event.preventDefault()
		},
		onDrop(event: DragEvent) {
			if (!event.dataTransfer.types.includes('Files')) return
			event.preventDefault()
			void run(async signal => {
				const source = await readDrop(event.dataTransfer, input, tool === 'codex-session' ? 'entry' : 'handle')
				if (!source) throw new Error('没有可读取的文件或目录')
				await open({ source }, 'select', signal)
			})
		}
	}
	function openRecent(file: SavedSource) {
		return run(signal => open(restored(file), 'recent', signal))
	}
	function refresh(path?: string, workspace = current) {
		if (workspace) return run(signal => open({ ...workspace, path: path ?? workspace.path }, 'refresh', signal))
	}
	async function removeRecent(id: string) {
		try {
			setRecent(await updateRecentFiles(tool, files => files.filter(file => file.id !== id)))
			if (sessionStorage.getItem(sessionKey) === id) sessionStorage.removeItem(sessionKey)
		} catch {
			toast.error('无法移除最近打开记录。')
		}
	}
	function closeFile() {
		operation.current?.abort()
		setCurrent(null)
		sessionStorage.removeItem(sessionKey)
	}

	return { run, input, memory, recent, openRecent, removeRecent, closeFile, current, setCurrent, busy, pick, importFiles, dropHandlers, refresh }
}
export type LocalAccess = ReturnType<typeof useLocalFiles>
