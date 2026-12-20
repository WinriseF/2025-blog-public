import type { timelineSnapshot } from '@winrisef/codex-session'
import type { Timeline } from './collection'
import type { SessionBatchSource } from './types'
import { isCompressedLog } from './sdk'

function matchesPrefix(prefix: Uint8Array, bytes: Uint8Array) {
	for (let i = 0; i < prefix.length; i++) if (prefix[i] !== bytes[i]) return false
	return true
}

// Keep one active writer. A file handle doesn't guarantee append-only writes.
// Retain a bounded immutable prefix and compare it byte-for-byte before appending.
export class LiveSession {
	private current?: { key: string; reader: ReturnType<Timeline['follow']>; prefix: Uint8Array }
	constructor(
		private db: Timeline,
		private snapshot: typeof timelineSnapshot
	) {}
	get key() {
		return this.current?.key
	}
	clear() {
		this.current?.reader.dispose()
		this.current = undefined
	}
	async read({ file, key }: SessionBatchSource) {
		if (isCompressedLog(file.name) || file.size > 32 * 1024 ** 2) {
			this.clear()
			return
		}
		const bytes = new Uint8Array(await file.arrayBuffer())
		const previous = this.current
		if (previous && (previous.key !== key || previous.prefix.length >= bytes.length || !matchesPrefix(previous.prefix, bytes))) this.clear()
		const reader = this.current?.reader ?? this.db.follow(key)
		const offset = reader.bytesRead
		this.current = { key, reader, prefix: bytes }
		try {
			const analysis = await reader.append(offset, bytes.subarray(offset))
			if (!analysis) {
				this.clear()
				return
			}
			return { ...this.snapshot(key, analysis), offset }
		} catch {
			this.clear()
		}
	}
}
