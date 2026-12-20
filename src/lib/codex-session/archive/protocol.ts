import type { SessionCompressionScan, SessionParseResult, TraceEvent } from '../types'
import type { Edits, Prepared, Check, breakdown, Plan } from '@winrisef/codex-session/audit'

export type ArchiveRequest = { id: number; task: Task }
export type ArchiveResponse = { id: number; reply: Reply; preview: boolean }

export type Task =
	| { type: 'cancel' }
	| { type: 'scan'; file: File }
	| { type: 'prepare'; edits: Edits }
	| { type: 'inspect'; sequence: number; image?: number }
	| { type: 'verify'; baseline: SessionParseResult; blob: Blob; gzip: boolean }
	| { type: 'gzip' }
	| { type: 'markdown'; events: TraceEvent[] }

export type Preview = { before: string; after: string; image?: string }

export type Reply =
	| { type: 'scan'; decodedBytes: number; scan: SessionCompressionScan; stats: ReturnType<typeof breakdown>; plans: Record<'audit' | 'deep', Plan> }
	| { type: 'progress'; bytes: number }
	| { type: 'prepared'; value: Prepared }
	| { type: 'preview'; value: Preview }
	| { type: 'verified'; checks: Check[]; blob: Blob; gzip: boolean }
	| { type: 'download'; blob: Blob; suffix: string }
	| { type: 'error'; message: string }
