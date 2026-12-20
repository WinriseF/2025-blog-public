import priceCatalog from '@/config/codex-api-pricing.json'
import type { Edits, CachedEdit } from '@winrisef/codex-session/audit'
import { loadAudit, sessionError } from '../sdk'
import type { SessionCompressionScan } from '../types'
import type { ArchiveRequest, ArchiveResponse, Reply } from './protocol'

let file: File, scan: SessionCompressionScan, edits: Edits
const cache = new Map<number, CachedEdit>()
const controllers = new Map<string, AbortController>()

function clip(text: string) {
	const max = 6000
	if (text.length <= max * 2) return text
	return text.slice(0, max) + '\n… 中间内容已折叠 …\n' + text.slice(-max)
}

self.onmessage = async ({ data }: MessageEvent<ArchiveRequest>) => {
	const { task, id } = data
	const key = task.type === 'inspect' ? 'preview' : 'work'
	controllers.get(key)?.abort()
	if (task.type === 'cancel') return
	const ctrl = new AbortController()
	controllers.set(key, ctrl)
	const { signal } = ctrl
	const send = (reply: Reply) => {
		if (!signal.aborted) self.postMessage({ id, reply, preview: key === 'preview' } satisfies ArchiveResponse)
	}
	try {
		const { scanSessionCompression, prepare, openSessionFile, previewEdit, verifyPrepared, conversation, gzip, breakdown, presetPlan } = await loadAudit()
		signal.throwIfAborted()
		switch (task.type) {
			case 'scan':
				file = await openSessionFile(task.file, signal)
				signal.throwIfAborted()
				scan = await scanSessionCompression(file, p => send({ type: 'progress', bytes: p.bytesRead }), signal)
				send({
					type: 'scan',
					decodedBytes: file.size,
					scan,
					stats: breakdown(scan.rows, file.size),
					plans: { audit: presetPlan(scan.rows, 'audit'), deep: presetPlan(scan.rows, 'deep') }
				})
				break
			case 'prepare':
				edits = task.edits
				send({ type: 'prepared', value: await prepare(file, scan, task.edits, cache, signal) })
				break
			case 'inspect': {
				const row = scan.rows[task.sequence - 1]
				const { before, after, image } = await previewEdit(file, row, cache.get(row.sequence), task.image)
				send({ type: 'preview', value: { before: clip(before), after: after === undefined ? '删除整条记录' : clip(after), image } })
				break
			}
			case 'verify': {
				const checks = await verifyPrepared(task.baseline, file, task.blob, scan.rows, edits, cache, { signal, catalog: priceCatalog })
				send({ type: 'verified', checks, gzip: task.gzip, blob: task.gzip ? await gzip(task.blob, signal) : task.blob })
				break
			}
			case 'gzip':
				send({ type: 'download', blob: await gzip(file, signal), suffix: '.jsonl.gz' })
				break
			case 'markdown':
				send({ type: 'download', blob: await conversation(file, task.events, signal), suffix: '.md' })
				break
		}
	} catch (e) {
		send({ type: 'error', message: sessionError(e) })
	}
}
