'use client'

import { useEffect, useRef, useState, type DragEvent } from 'react'
import { fromFiles, fromHandle, permission, pickSource, readDrop, type LocalEntry, type LocalFile } from '@/lib/local-files/source'
import { loadSource, saveSource, saveSelectedPath, type SavedSource, loadRecentFiles, rememberRecentFile, updateRecentFiles, type RecentFile } from '@/lib/local-files/storage'

export type LocalWorkspace = { source: LocalEntry; savedId?: string; path?: string; automatic?: boolean }
export type SourceGuard = (action: () => Promise<void>, replacesDocument?: boolean) => void | Promise<unknown>
const runDirectly: SourceGuard = action => action()
const restored = (saved: SavedSource): LocalWorkspace => ({ source: fromHandle(saved.handle), savedId: saved.id, path: saved.path })
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function useLocalFiles(tool: string, rememberFiles = false, openSingleFile?: (file: File) => Promise<boolean>) {
	const singleFile = !!openSingleFile
	const selection = useRef(0)
	const openRef = useRef(openSingleFile)
	openRef.current = openSingleFile
	const [recent, setRecent] = useState<RecentFile[]>([])
	const sessionKey = 'toolbox-open:' + tool
	const [saved, setSaved] = useState<SavedSource | null>(null)
	const [current, setCurrent] = useState<LocalWorkspace | null>(null)
	const [busy, setBusy] = useState(true)
	const [error, setError] = useState('')
	const locked = useRef(true)

	useEffect(() => {
		let cancelled = false
		void (async () => {
			try {
				if (singleFile) {
					const files = await loadRecentFiles(tool)
					if (cancelled) return
					setRecent(files)
					const activeId = sessionStorage.getItem(sessionKey)
					const last = files.find(file => file.id === activeId)
					if (last && await permission(last.handle) === 'granted' && !cancelled) {
						const file = await last.handle.getFile()
						if (cancelled) return
						const opened = await openRef.current?.(file)
						if (opened && !cancelled && sessionStorage.getItem(sessionKey) === activeId) setCurrent(restored(last))
					}
					return
				}
				const source = await loadSource(tool)
				if (cancelled || !source) return
				setSaved(source)
				if ((await permission(source.handle)) === 'granted' && !cancelled) setCurrent({ ...restored(source), automatic: true })
			} catch {
				/* The remembered source remains available for an explicit retry. */
			} finally {
				if (!cancelled) {
					locked.current = false
					setBusy(false)
				}
			}
		})()
		return () => {
			cancelled = true
			selection.current++
		}
	}, [tool, singleFile, sessionKey])

	async function run(action: () => Promise<unknown>) {
		if (locked.current) return
		locked.current = true
		setBusy(true)
		setError('')
		try {
			await action()
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'AbortError')) setError(errorMessage(error))
		} finally {
			locked.current = false
			setBusy(false)
		}
	}

	async function adopt(source: LocalEntry, guard: SourceGuard) {
		if (singleFile) {
			if (source.kind !== 'file') throw new Error('请一次选择或拖入一个文件，不支持目录。')
			await openRecentSource(source)
			return
		}
		const handle = source.handle
		const remember = handle && (handle.kind === 'directory' || (rememberFiles && saved?.handle.kind !== 'directory'))
		const same = remember && saved && (await handle.isSameEntry(saved.handle).catch(() => false))
		const binding: SavedSource | null = remember ? (same ? { ...saved, handle } : { id: crypto.randomUUID(), handle }) : null
		await guard(
			async () => {
				if (binding) {
					try {
						const next = await saveSource(tool, binding)
						if (next) {
							setSaved(next)
							setCurrent(restored(next))
							return
						}
					} catch {
						setError('已打开，但浏览器无法记住此位置。')
					}
				}
				setCurrent({ source })
			},
			source.kind === 'file' || !!binding?.path
		)
	}

	async function openRecentSource(source: LocalFile) {
		const id = selection.current
		const file = await source.getFile()
		if (id !== selection.current || !await openRef.current?.(file)) return
		if (id !== selection.current) return
		setCurrent({ source })
		sessionStorage.removeItem(sessionKey)
		if (!source.handle) return
		try {
			const files = await rememberRecentFile(tool, source.handle)
			setRecent(files)
			if (id !== selection.current) return
			setCurrent({ source, savedId: files[0].id })
			sessionStorage.setItem(sessionKey, files[0].id)
		} catch {
			setError('数据库已打开，但未能保存到最近打开。')
		}
	}
	function openRecent(file: RecentFile) {
		return run(async () => {
			if (await permission(file.handle, 'read', true) !== 'granted') throw new Error('未获得读取权限，请重新打开或选择此文件。')
			await adopt(fromHandle(file.handle), runDirectly)
		})
	}
	async function removeRecent(id: string) {
		setError('')
		try {
			setRecent(await updateRecentFiles(tool, files => files.filter(file => file.id !== id)))
			if (sessionStorage.getItem(sessionKey) === id) sessionStorage.removeItem(sessionKey)
		} catch (error) {
			setError(errorMessage(error))
		}
	}
	function closeFile() {
		selection.current++
		setCurrent(null)
		setError('')
		sessionStorage.removeItem(sessionKey)
	}
	function pick(kind: LocalEntry['kind'], guard = runDirectly) {
		return run(async () => adopt(await pickSource(`toolbox-${tool}`, kind, 'read', !singleFile), guard))
	}
	function importFiles(files: File[], guard = runDirectly) {
		if (files.length) return run(async () => adopt(await fromFiles(files), guard))
	}
	function dropHandlers(guard = runDirectly) {
		return {
			onDragOver(event: DragEvent) {
				if (event.dataTransfer.types.includes('Files')) event.preventDefault()
			},
			onDrop(event: DragEvent) {
				if (!event.dataTransfer.types.includes('Files')) return
				event.preventDefault()
				// Capture the drop handles synchronously inside run, before any await.
				void run(async () => {
					const source = await readDrop(event.dataTransfer)
					if (!source) throw new Error('没有可读取的文件或目录')
					await adopt(source, guard)
				})
			}
		}
	}
	async function reopen(workspace: LocalWorkspace, guard: SourceGuard, request = false) {
		const handle = workspace.source.handle
		if (handle && (await permission(handle, 'read', request)) !== 'granted') throw new Error('未获得读取权限，请恢复访问或重新选择。')
		await guard(async () => setCurrent(workspace), workspace.source.kind === 'file' || !!workspace.path)
	}
	function restore(guard = runDirectly) {
		if (saved) return run(() => reopen(restored(saved), guard, true))
	}
	function refresh(guard = runDirectly, path?: string) {
		if (!current) return
		const source = current.source
		if (singleFile && source.kind === 'file') return run(async () => { await openRef.current?.(await source.getFile()) })
		const nextPath = path ?? (current.savedId === saved?.id ? saved?.path : current.path)
		return run(() => reopen({ ...current, path: nextPath, automatic: false }, guard))
	}
	function forget() {
		return run(async () => {
			await saveSource(tool, null)
			setSaved(null)
		})
	}

	async function rememberPath(workspace: LocalWorkspace, path: string) {
		if (!workspace.savedId || workspace.savedId !== saved?.id) return
		try {
			const next = await saveSelectedPath(tool, workspace.savedId, path)
			if (next) setSaved(previous => (previous?.id === next.id ? next : previous))
		} catch {
			setError('无法记住上次打开的文件。')
		}
	}

	return { singleFile, recent, openRecent, removeRecent, closeFile, saved, current, busy, error, setError, pick, importFiles, dropHandlers, restore, refresh, forget, rememberPath }
}
export type LocalAccess = ReturnType<typeof useLocalFiles>
