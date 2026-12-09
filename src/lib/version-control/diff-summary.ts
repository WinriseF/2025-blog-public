import type { DiffFile } from './types'

export function summarizeDiffFiles(files: DiffFile[]) {
	let filesAdded = 0
	let filesDeleted = 0
	let filesRenamed = 0
	let filesConflicted = 0
	let insertions = 0
	let deletions = 0
	for (const file of files) {
		if (file.status === 'Added') filesAdded += 1
		if (file.status === 'Deleted') filesDeleted += 1
		if (file.status === 'Conflicted') filesConflicted += 1
		if (file.status === 'Renamed') filesRenamed += 1
		insertions += file.additions
		deletions += file.deletions
	}
	return {
		filesChanged: files.length,
		filesAdded,
		filesModified: files.length - filesAdded - filesDeleted - filesRenamed - filesConflicted,
		filesDeleted,
		filesRenamed,
		filesConflicted,
		insertions,
		deletions
	}
}

export function isSelectableFile(file: DiffFile) {
	return !file.isBinary && !file.exportTooLarge && file.nodeKind !== 'dir'
}
