import { toast } from 'sonner'
import { useCallback, useEffect, useRef, useState } from 'react'
import { downloadBlob } from '@/lib/download-blob'
import type { SessionCompressionRecord as Entry, SessionCompressionRuleId as Rule, SessionParseResult } from '@/lib/codex-session/types'
import type { ArchiveRequest, ArchiveResponse, Preview, Task, Reply } from '@/lib/codex-session/archive/protocol'
import type { Edits, Prepared } from '@winrisef/codex-session/audit'
import { choose, defaults, dropRules, setMedia, type Preset, type OutputOptions } from '@/lib/codex-session/archive/rules'

type Draft = Edits & { preset: Preset }
type Verified = Extract<Reply, { type: 'verified' }>

type Scan = Extract<Reply, { type: 'scan' }>
function newDraft(plans: Scan['plans'], preset: Preset): Draft {
	return { preset, options: defaults, keep: new Map(), plan: preset === 'custom' ? new Map() : plans[preset] }
}

export function useArchive(file: File, result: SessionParseResult) {
	const worker = useRef<Worker | null>(null)
	const active = useRef(0)
	const inspecting = useRef(0)
	const [reload, setReload] = useState(0)
	const [data, setData] = useState<Scan>()
	const scan = data?.scan
	const [draft, setDraft] = useState<Draft>()
	const [prepared, setPrepared] = useState<Prepared>()
	const [verified, setVerified] = useState<Verified>()
	const [preview, setPreview] = useState<Preview>()
	const [failed, setFailed] = useState(false)
	const fail = useCallback((message: string) => {
		setFailed(true)
		toast.error(message)
	}, [])
	const [busy, setBusy] = useState('正在分析')
	const [progress, setProgress] = useState(0)
	const rows = scan?.rows ?? []
	const name = file.name.replace(/\.jsonl$/i, '')
	const run = useCallback((task: Task) => {
		const isPreview = task.type === 'inspect'
		const channel = isPreview ? inspecting : active
		const id = ++channel.current
		if (isPreview) setPreview(undefined)
		else {
			setFailed(false)
			setBusy(task.type === 'scan' ? '正在分析' : task.type === 'prepare' ? '计算体积' : task.type === 'verify' ? '重新解析并检查' : '正在生成')
		}
		try {
			worker.current?.postMessage({ task, id } satisfies ArchiveRequest)
		} catch {
			setBusy('')
			fail('无法发送归档请求')
		}
	}, [fail])
	useEffect(() => {
		setProgress(0)
		setData(undefined)
		setDraft(undefined)
		setPrepared(undefined)
		setVerified(undefined)
		let current: Worker
		try {
			current = new Worker(new URL('../../../../lib/codex-session/archive/archive.worker.ts', import.meta.url), { type: 'module' })
		} catch {
			fail('无法启动归档处理器')
			setBusy('')
			return
		}
		worker.current = current
		current.onerror = () => {
			setBusy('')
			fail('归档处理失败，请重新分析')
		}
		current.onmessage = ({ data }: MessageEvent<ArchiveResponse>) => {
			const { reply, id } = data
			if (worker.current !== current || id !== (data.preview ? inspecting : active).current) return
			if (reply.type === 'progress') {
				setProgress(reply.bytes)
				return
			}
			if (!data.preview) setBusy('')
			switch (reply.type) {
				case 'scan': {
					setData(reply)
					setBusy('计算体积')
					setDraft(newDraft(reply.plans, 'audit'))
					break
				}
				case 'prepared':
					setPrepared(reply.value)
					break
				case 'preview':
					setPreview(reply.value)
					break
				case 'verified':
					setVerified(reply)
					break
				case 'download':
					downloadBlob(reply.blob, name + reply.suffix)
					break
				case 'error':
					fail(reply.message)
					break
			}
		}
		run({ type: 'scan', file })
		return () => {
			worker.current = null
			current.terminate()
		}
	}, [file, name, reload, run, fail])
	useEffect(() => {
		if (!draft) return
		const timer = setTimeout(() => run({ type: 'prepare', edits: draft }), 90)
		return () => clearTimeout(timer)
	}, [draft, run])

	function apply(next: Draft) {
		active.current++
		inspecting.current++
		setPrepared(undefined)
		setVerified(undefined)
		setPreview(undefined)
		setBusy('计算体积')
		setFailed(false)
		setDraft(next)
	}
	function preset(preset: Preset) {
		if (data) apply(preset === 'custom' && draft ? { ...draft, preset } : newDraft(data.plans, preset))
	}

	function edit(targets: Entry[], update: (row: Entry, plan: Edits['plan'], keep: Edits['keep']) => void) {
		if (!draft) return
		const plan = new Map(draft.plan)
		const keep = new Map(draft.keep)
		for (const row of targets) update(row, plan, keep)
		apply({ ...draft, plan, keep, preset: 'custom' })
	}

	function restore(targets: Entry[]) {
		edit(targets, (row, plan, keep) => {
			plan.delete(row.sequence)
			keep.delete(row.sequence)
		})
	}

	function change(rule: Rule, enabled: boolean, targets: Entry[]) {
		edit(targets, (row, plan, keep) => {
			if (!row.actions.includes(rule)) return
			choose(plan, row, rule, enabled)
			if (rule === 'inline-media' || dropRules.has(rule)) keep.delete(row.sequence)
			if (rule === 'inline-media' && !enabled) {
				const indices = row.media.map((_, i) => i)
				setMedia(plan, keep, row, indices, true)
			}
		})
	}

	function media(targets: Entry[], preserve: boolean, index?: number) {
		edit(targets, (row, plan, keep) => {
			const indices = index !== undefined ? [index] : row.media.flatMap((m, i) => (m.type.startsWith('image/') ? [i] : []))
			if (indices.length) setMedia(plan, keep, row, indices, preserve)
		})
	}
	function settings(options: OutputOptions) {
		if (!draft) return
		apply({ ...draft, options, preset: 'custom' })
	}
	function verify(gzip: boolean) {
		if (!prepared) return
		setVerified(undefined)
		run({ type: 'verify', blob: prepared.blob, gzip, baseline: { ...result, processes: result.processes.map(p => ({ ...p, output: undefined })) } })
	}
	return {
		scan,
		stats: data?.stats,
		rows,
		draft,
		prepared,
		verified,
		preview,
		progress,
		failed,
		busy,
		run,
		preset,
		restore,
		change,
		media,
		settings,
		verify,
		cancel: () => {
			active.current++
			worker.current?.postMessage({ id: active.current, task: { type: 'cancel' } } satisfies ArchiveRequest)
			setBusy('')
			if (!scan) toast.info('已取消分析')
		},
		reset: () => setReload(n => n + 1),
		dismiss: () => setVerified(undefined),
		download: () => verified && downloadBlob(verified.blob, name + '.audit-compact.jsonl' + (verified.gzip ? '.gz' : ''))
	}
}
export type Archive = ReturnType<typeof useArchive>
