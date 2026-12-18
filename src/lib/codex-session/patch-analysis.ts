import type { FilePatch } from './types'

export type PatchInput = Pick<FilePatch, 'path' | 'oldPath' | 'operation' | 'diff'>

function headerPath(prefix: 'a' | 'b', path: string) {
	return `${prefix}/${path.replace(/\\/g, '/').replace(/[\r\n]/g, '')}`
}

function patchHeaders(input: PatchInput) {
	const oldPath = input.operation === 'create' ? '/dev/null' : headerPath('a', input.oldPath ?? input.path)
	const newPath = input.operation === 'delete' ? '/dev/null' : headerPath('b', input.path)
	return `--- ${oldPath}\n+++ ${newPath}`
}

export function normalizeCodexPatch(input: PatchInput) {
	const diff = input.diff?.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
	if (!diff?.trim()) return
	if (/^--- .+\n\+\+\+ /m.test(diff)) return diff

	const hunkStart = diff.search(/^@@ /m)
	if (hunkStart >= 0) return `${patchHeaders(input)}\n${diff.slice(hunkStart)}`

	const lines = diff.split('\n').filter(line => line !== '\\ No newline at end of file')
	if (input.operation === 'create' && lines.length && lines.every(line => line.startsWith('+'))) {
		return `${patchHeaders(input)}\n@@ -0,0 +1,${lines.length} @@\n${diff}`
	}
	if (input.operation === 'delete' && lines.length && lines.every(line => line.startsWith('-'))) {
		return `${patchHeaders(input)}\n@@ -1,${lines.length} +0,0 @@\n${diff}`
	}
}
