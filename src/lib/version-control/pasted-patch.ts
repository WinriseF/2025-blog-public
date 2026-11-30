import { applyPatch, parsePatch, reversePatch, type StructuredPatch } from 'diff'
import type { DiffFile, PreviewContent } from './types'
import type { WorkspaceFileSource } from './repository-data-source'
import { validateWorkspacePath } from './browser-directory'

export type PatchEntry = DiffFile & { patch: string; delta: StructuredPatch }

export async function readPatchFile(file: File) {
	const text = await file.text()
	if (!/\.md$/i.test(file.name) || text.startsWith('diff --git ')) return text
	const { marked } = await import('marked')
	const blocks: string[] = []
	marked.walkTokens(marked.lexer(text), token => {
		if (token.type === 'code' && /^(diff|patch)$/i.test(token.lang ?? '')) blocks.push(token.text + '\n')
	})
	return blocks.join('')
}

export function parsePastedPatch(text: string): PatchEntry[] {
	if (!text.startsWith('diff --git ')) throw new Error('请粘贴完整的 git diff 输出')
	return text.replace(/\r\n/g, '\n').split(/^(?=diff --git )/m).map((patch, fileId) => {
		const [delta] = parsePatch(patch)
		if (!delta?.oldFileName || !delta.newFileName) throw new Error('补丁缺少文件路径')
		const added = delta.isCreate || delta.oldFileName === '/dev/null'
		const deleted = delta.isDelete || delta.newFileName === '/dev/null'
		const path = deleted ? delta.oldFileName.replace(/^a\//, '') : delta.newFileName.replace(/^b\//, '')
		const oldPath = delta.isRename || delta.isCopy ? delta.oldFileName.replace(/^a\//, '') : null
		let additions = 0
		let deletions = 0
		for (const hunk of delta.hunks) {
			for (const line of hunk.lines) {
				if (line.startsWith('+')) additions++
				if (line.startsWith('-')) deletions++
			}
		}
		return {
			fileId, path, oldPath, patch, delta, additions, deletions,
			status: added ? 'Added' : deleted ? 'Deleted' : delta.isCopy ? 'Copied' : oldPath ? 'Renamed' : 'Modified',
			isBinary: !!delta.isBinary || /^GIT binary patch$/m.test(patch), groups: [],
			isSubmodule: false, previewTooLarge: false, exportTooLarge: false, hasConflictViews: false
		}
	})
}

// jsdiff can relocate a hunk. Only use local context at the pasted line numbers.
function applyAtOriginalLines(text: string, patch: StructuredPatch) {
	const lines = text.split('\n')
	for (const hunk of patch.hunks) {
		let i = hunk.oldStart - 1
		if (!hunk.oldLines) return false
		for (const line of hunk.lines) {
			if ((line[0] === ' ' || line[0] === '-') && lines[i++] !== line.slice(1)) return false
		}
	}
	return applyPatch(text, patch)
}

export async function pastedPreview(entry: PatchEntry, source: Pick<WorkspaceFileSource, 'openRepositoryFile'>, mode: 'full' | 'patch'): Promise<PreviewContent> {
	if (mode === 'patch') return { original: entry.patch, modified: '', mode }
	const read = async (path: string) => {
		validateWorkspacePath(path)
		return (await source.openRepositoryFile(path)).content.replace(/\r\n/g, '\n')
	}
	const { delta, path, oldPath } = entry
	const reverse = reversePatch({ ...delta, isCopy: false })
	if (entry.status === 'Added' || entry.status === 'Deleted') {
		const added = entry.status === 'Added'
		const content = applyPatch('', added ? delta : reverse)
		if (content !== false) return { original: added ? '' : content, modified: added ? content : '', mode }
	}
	// Either side may be on disk. Build the other side in memory for the existing viewer.
	const current = await read(path).catch(() => undefined)
	if (current !== undefined) {
		const original = applyAtOriginalLines(current, reverse)
		if (original !== false) return { original, modified: current, mode }
	}
	const previous = oldPath ? await read(oldPath).catch(() => undefined) : current
	if (previous !== undefined) {
		const modified = applyAtOriginalLines(previous, delta)
		if (modified !== false) return { original: previous, modified, mode }
	}
	throw new Error('本地文件与补丁无法对应，可切回「仅变更」查看。')
}
