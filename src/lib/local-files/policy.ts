export type InputMode = 'file' | 'directory' | 'mixed'
type MemoryMode = 'recent' | 'directory' | 'prefer-directory'

export const localTools = {
	database: { input: 'file', memory: 'recent' },
	'version-control': { input: 'directory', memory: 'recent' },
	markdown: { input: 'mixed', memory: 'prefer-directory' },
	'codex-session': { input: 'mixed', memory: 'directory' }
} as const satisfies Record<string, { input: InputMode; memory: MemoryMode }>

export type LocalTool = keyof typeof localTools
export type EntryKind = 'file' | 'directory'

export function allowsKind(input: InputMode, kind: EntryKind) {
	return input === 'mixed' || input === kind
}

export function requireInput(input: InputMode, kind: EntryKind, count = 1) {
	if (allowsKind(input, kind) && (input === 'mixed' || count === 1)) return
	throw new Error(input === 'directory' ? '请选择或拖入一个文件夹。' : '请一次选择或拖入一个文件，不支持目录。')
}

export function bindsHandle(memory: MemoryMode, kind: EntryKind, previous?: EntryKind) {
	return memory !== 'recent' && (kind === 'directory' || (memory === 'prefer-directory' && previous !== 'directory'))
}
