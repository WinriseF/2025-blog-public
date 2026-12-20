import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync, zstdCompressSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { createTimeline } from '@winrisef/codex-session'
import { importSessions } from '../../src/lib/codex-session/import-sessions'
import { fingerprint, packStatistics, unpackStatistics, maxEntryBytes } from '../../src/lib/codex-session/statistics-codec'
import { evictionPlan } from '../../src/lib/codex-session/statistics-cache'

const log = readFileSync(new URL('./fixtures/basic-rollout.jsonl', import.meta.url), 'utf8')
const file = (data: BlobPart, name = 'rollout.jsonl', lastModified = 42) => new File([data], name, { lastModified })

it('checks file identity plus head, middle and tail without depending on directory paths', async () => {
	const body = new Uint8Array(100000)
	const id = await fingerprint(file(body))
	expect(await fingerprint(file(body))).toBe(id)
	expect(await fingerprint(file(body, 'other.jsonl'))).not.toBe(id)
	expect(await fingerprint(file(body, 'rollout.jsonl', 43))).not.toBe(id)
	for (const i of [0, 50000, 99999]) {
		body[i] = 1
		expect(await fingerprint(file(body))).not.toBe(id)
		body[i] = 0
	}
	expect(await fingerprint(file('abc'))).not.toBe(await fingerprint(file('abd')))
})

it.each(['jsonl', 'jsonl.gz', 'jsonl.zst'])('restores %s under new paths with no conversation data and identical totals', async ext => {
	const input = file(ext.endsWith('gz') ? gzipSync(log) : ext.endsWith('zst') ? zstdCompressSync(log) : log, 'a.' + ext)
	const id = await fingerprint(input)
	const db = await createTimeline()
	try {
		const cold = await importSessions(db, [{ key: 'original-root/a.' + ext, file: input }], new Map(), () => {})
		const metrics = db.query()
		const bytes = await packStatistics(id, cold.changed[0])
		expect(bytes).toBeDefined()
		const decoded = gunzipSync(new Uint8Array(bytes!)).toString()
		for (const forbidden of ['创建一个示例文件', 'echo hello', 'original-root', 'Process exited', 'custom_tool_call']) expect(decoded).not.toContain(forbidden)
		expect(await unpackStatistics('other', 'a', bytes!)).toBeUndefined()
		expect(await unpackStatistics(id, 'a', new ArrayBuffer(maxEntryBytes + 1))).toBeUndefined()
		const key = 'month/a.' + ext
		const item = await unpackStatistics(id, key, bytes!)
		db.clear()
		const warm = await importSessions(db, [{ key, file: input }], new Map([[key, item!]]), () => {})
		expect(warm.hits).toBe(1)
		expect(warm.changed).toHaveLength(0)
		expect(db.query().sourceIds).toEqual([key])
		expect(db.query().total).toEqual(metrics.total)
		expect(db.query().daily).toEqual(metrics.daily)
		expect(db.query().performance).toEqual(metrics.performance)
		expect(db.query().activity).toEqual(metrics.activity)
	} finally {
		db.dispose()
	}
})

it('evicts older non-active files first and enforces the ceiling even if all entries are active', () => {
	const rows = Array.from({ length: 19 }, (_, i) => ({ id: String(i), bytes: 1000000, used: i }))
	expect(evictionPlan(rows.slice(0, 18), new Set()).size).toBe(0)
	expect([...evictionPlan(rows, new Set(['0', '1']))]).toEqual(['2', '3', '4', '5'])
	expect([...evictionPlan(rows, new Set(rows.map(r => r.id)))]).toEqual(['0', '1', '2', '3'])
})

it('loads the previous object format and rejects structurally damaged compact rows', async () => {
	const input = file(log)
	const source = { key: 'a', file: input }
	const db = await createTimeline()
	try {
		const {
			changed: [item]
		} = await importSessions(db, [source], new Map(), () => {})
		const id = await fingerprint(input)
		const compressed = (v: unknown) => new Uint8Array(gzipSync(JSON.stringify(v))).buffer
		const legacy = await unpackStatistics(id, 'a', compressed({ format: 1, id, ...item }))
		expect(legacy?.card.source).toEqual(item.card.source)
		expect(legacy?.entry.samples).toEqual(item.entry.samples)
		const encoded = JSON.parse(gunzipSync(new Uint8Array((await packStatistics(id, item))!)).toString())
		expect(encoded.entry.samples[0]).toHaveLength(15)
		encoded.entry.samples[0].pop()
		await expect(unpackStatistics(id, 'a', compressed(encoded))).rejects.toThrow()
	} finally {
		db.dispose()
	}
})
