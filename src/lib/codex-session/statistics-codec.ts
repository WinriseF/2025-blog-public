import type { CachedSession } from './types'

// The root and relative path can change between drops. Never store these paths
// or any sampled bytes. Bump the format when the cached statistics change.
const format = 2
const fingerprintVersion = 1
const sample = 4096
export const maxEntryBytes = 2_000_000
const maxDecodedBytes = 32_000_000

export async function fingerprint(file: File) {
	const header = JSON.stringify([fingerprintVersion, process.env.CODEX_SESSION_PATH, file.name, file.size, file.lastModified])
	const middle = Math.floor((file.size - sample) / 2)
	const chunks = file.size <= sample * 3 ? [file] : [file.slice(0, sample), file.slice(middle, middle + sample), file.slice(-sample)]
	return hashBytes(await new Blob([header, ...chunks]).arrayBuffer())
}

export async function hashBytes(bytes: ArrayBuffer) {
	const digest = await crypto.subtle.digest('SHA-256', bytes)
	return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

// Avoid parsing the same property names thousands of times. TimelineFile
// samples contain only counters, timing, model and project attribution.
type Sample = CachedSession['entry']['samples'][number]
// This order is part of the v2 cache format. Both directions use it.
const columns = [
	'input',
	'freshInput',
	'cachedInput',
	'cacheWriteInput',
	'output',
	'reasoningOutput',
	'total',
	'spanMs',
	'toolCallCount',
	'toolExecutionCount',
	'timedToolExecutionCount',
	'toolDurationMs',
	'timestamp',
	'cwd',
	'model'
] as const satisfies readonly (keyof Sample)[]

function packSample(sample: Sample) {
	return columns.map(key => sample[key])
}

function unpackSample(row: unknown): Sample {
	if (!Array.isArray(row) || row.length !== columns.length) throw new Error('Invalid statistics row')
	const sample: Record<string, unknown> = {}
	for (let i = 0; i < columns.length; i++) sample[columns[i]] = row[i]
	// restoreCard validates the counters and the SDK checks the entry on put.
	return sample as Sample
}

export async function packStatistics(id: string, { card, entry, usage }: CachedSession) {
	// Only the SDK's timeline statistics and list card. Optional cost buckets are
	// validated against the current catalog and timezone on each restore.
	const json = JSON.stringify({
		format,
		id,
		usage,
		card: { ...card, key: '', estimate: undefined },
		entry: { ...entry, id: '', samples: entry.samples.map(packSample) }
	})
	if (json.length > maxDecodedBytes) return
	const body = new TextEncoder().encode(json)
	if (body.byteLength > maxDecodedBytes) return
	const gzip = new Response(body).body!.pipeThrough(new CompressionStream('gzip'))
	const buffer = await new Response(gzip).arrayBuffer()
	if (buffer.byteLength <= maxEntryBytes) return buffer
}

export async function unpackStatistics(id: string, key: string, data: ArrayBuffer): Promise<CachedSession | undefined> {
	if (!(data instanceof ArrayBuffer) || data.byteLength > maxEntryBytes) return
	const reader = new Response(data).body!.pipeThrough(new DecompressionStream('gzip')).getReader()
	const decoder = new TextDecoder('utf-8', { fatal: true })
	let json = ''
	let length = 0
	for (;;) {
		const { done, value } = await reader.read()
		if (done) break
		length += value.byteLength
		if (length > maxDecodedBytes) {
			await reader.cancel()
			return
		}
		json += decoder.decode(value, { stream: true })
	}
	const decoded = JSON.parse(json + decoder.decode())
	if (decoded.id !== id || !decoded.card || !Array.isArray(decoded.entry?.samples)) return
	if (decoded.format === format) {
		if (decoded.entry.samples.length !== decoded.card.requestCount) return
		decoded.entry.samples = decoded.entry.samples.map(unpackSample)
	} else if (decoded.format !== 1) return
	decoded.card.key = key
	decoded.entry.id = key
	return { card: decoded.card, entry: decoded.entry, usage: decoded.usage }
}
