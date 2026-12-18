import type { Inspection, SourceRef, ToolActivity, TraceEvent } from '@winrisef/codex-session/audit'

export type TraceTask = { file: File; event: TraceEvent } | { file: File; query: string } | { file: File; original: File; commands: SourceRef[] }
export type TraceReply = { lines: number[]; query: string } | { inspection: Inspection } | { commands: Blob } | { error: string; query?: string }

// Several nested commands can share one exec record. Feed that record to the SDK only once.
const commandTools = new Set(['exec_command', 'shell_command', 'local_shell_call'])
export function commandSources(tools: ToolActivity[]) {
	// A stored helper can be defined or overwritten in any earlier exec cell.
	const lines = new Map<number, SourceRef>()
	let lastNested = 0
	for (const tool of tools) {
		const ref = tool.sourceRefs[0]
		if (!ref || tool.origin === 'event' || !commandTools.has(tool.normalizedName)) continue
		lines.set(ref.line, ref)
		if (tool.origin === 'exec-nested') lastNested = Math.max(lastNested, ref.line)
	}
	if (lastNested) {
		for (const tool of tools) {
			const ref = tool.sourceRefs[0]
			if (tool.origin === 'direct' && tool.normalizedName === 'exec' && ref && ref.line < lastNested) lines.set(ref.line, ref)
		}
	}
	return [...lines.values()].sort((a, b) => a.byteStart - b.byteStart)
}

// Bound the number of simultaneous Blob slices, including for multi-GiB logs.
export async function* commandInput(file: File, refs: SourceRef[]) {
	const chunkSize = 1024 * 1024
	for (let i = 0; i < refs.length; i += 64) {
		const batch = new Blob(refs.slice(i, i + 64).flatMap(ref => [file.slice(ref.byteStart, ref.byteEnd), '\n']))
		for (let start = 0; start < batch.size; start += chunkSize) {
			yield new Uint8Array(await batch.slice(start, start + chunkSize).arrayBuffer())
		}
	}
}
