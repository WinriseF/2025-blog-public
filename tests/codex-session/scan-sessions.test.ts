import { expect, it, vi } from 'vitest'
import { scanSessions } from '../../src/lib/codex-session/scan-sessions'
import type { LocalDirectory, LocalEntry, LocalFile } from '../../src/lib/local-files/source'

function directory(name: string, children: LocalEntry[]): LocalDirectory {
	return {
		name,
		kind: 'directory',
		async *entries() {
			yield* children
		}
	}
}
function log(name: string, getFile: LocalFile['getFile'] = async () => new File(['{}'], name)): LocalFile {
	return { name, kind: 'file', getFile }
}

it('visits nested date directories with bounded concurrency, preserving relative names and failures', async () => {
	let active = 0,
		peak = 0
	const ignored = vi.fn()
	const days = Array.from({ length: 30 }, (_, day) =>
		directory(
			String(day),
			Array.from({ length: 12 }, (_, i) => {
				const name = 's' + i + '.jsonl' + ['', '.gz', '.zst'][i % 3]
				return log(name, async () => {
					peak = Math.max(peak, ++active)
					await Promise.resolve()
					active--
					return new File(['{}'], name)
				})
			})
		)
	)
	const root = directory('root', [
		directory('11', days),
		log('notes.txt', ignored),
		log('bad.jsonl', async () => {
			throw new Error('stale')
		})
	])
	const progress = vi.fn()
	const result = await scanSessions(root, new AbortController().signal, progress)
	expect(result.sources).toHaveLength(360)
	expect(result.files.size).toBe(360)
	expect(result.files.get('11/29/s11.jsonl.zst')?.name).toBe('s11.jsonl.zst')
	expect(result.failures).toEqual([{ key: 'bad.jsonl', message: 'stale' }])
	expect(peak).toBeGreaterThan(1)
	expect(peak).toBeLessThanOrEqual(8)
	expect(result.ignoredFiles).toBe(1)
	expect(ignored).not.toHaveBeenCalled()
	expect(progress).toHaveBeenCalledWith(1)
})

it('does not warm up the SDK for unrelated files, and honours cancellation before opening logs', async () => {
	const controller = new AbortController()
	const progress = vi.fn()
	await scanSessions(directory('root', [log('notes.txt')]), controller.signal, progress)
	expect(progress).not.toHaveBeenCalled()
	const read = vi.fn()
	await expect(scanSessions(log('a.jsonl', read), controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' })
	expect(read).not.toHaveBeenCalled()
})

it('retries a transient NotReadableError while acquiring a dropped file', async () => {
	const read = vi
		.fn()
		.mockRejectedValueOnce(new DOMException('stale', 'NotReadableError'))
		.mockResolvedValue(new File(['{}'], 'a.jsonl'))
	const result = await scanSessions(log('a.jsonl', read), new AbortController().signal, () => {})
	expect(result.failures).toHaveLength(0)
	expect(result.sources).toHaveLength(1)
	expect(read).toHaveBeenCalledTimes(2)
})
