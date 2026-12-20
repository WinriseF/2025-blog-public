import type { TimelineFile, TimelineMetrics } from '@winrisef/codex-session'
import type { analyzeDetail, ConversationPage } from '@winrisef/codex-session/audit'
import type { Bucket, CollectionView, SessionSummary, SessionCollectionFilters } from '@winrisef/codex-session/analytics'
export type * from '@winrisef/codex-session/audit'
export type { SessionSummary, ParseCoverage, SessionCollectionFilters } from '@winrisef/codex-session/analytics'
type Audit = Awaited<ReturnType<typeof analyzeDetail>>
export type DetailResult = Audit['result'] & Omit<Audit, 'result'>
export type CachedSession = {
	card: SessionSummary
	entry: TimelineFile
	usage?: { version: string; rows: Bucket[] }
}
export type SessionBatchFailure = { key: string; message: string }
export type CacheReport = { count: number; bytes: number; hits: number; memory: number; parsed: number; recovered?: number; unavailable?: boolean }
export type SessionBatchResult = { cache?: CacheReport; sessions: SessionSummary[]; failures: SessionBatchFailure[]; view: CollectionView }
// The relative path uniquely identifies a file throughout scanning, caching and drill-down.
export type SessionBatchSource = { key: string; file: File; handle?: FileSystemFileHandle }
export type TokenTimeBucket = TimelineMetrics['daily'][number]
export type SessionCollectionAnalytics = TimelineMetrics

export type ImportProgress = {
	currentName: string
	bytesRead: number
	totalBytes: number
	decoded?: number
	completedFiles?: number
	totalFiles?: number
	records?: number
	reusedFiles?: number
	scanning?: boolean
}

export type ParserWorkerRequest =
	| { type: 'prepare' }
	| { type: 'parse'; file: File; preview?: boolean }
	| { type: 'read-page'; file?: File }
	| { type: 'parse-batch'; sources: SessionBatchSource[]; force?: boolean; filters?: SessionCollectionFilters }
	| { type: 'query'; id: number; filters: SessionCollectionFilters }

export type ParserWorkerResponse =
	| { type: 'reread'; key: string; reply: MessagePort }
	| { type: 'page'; page: ConversationPage }
	| { type: 'progress'; bytesRead: number }
	| ({ type: 'batch-progress'; completedFiles: number } & ImportProgress)
	| { type: 'success'; snapshot?: File; result: DetailResult }
	| { type: 'batch-preview'; result: SessionBatchResult; id: number }
	| { type: 'batch-success'; result: SessionBatchResult }
	| { type: 'view'; id: number; view: CollectionView }
	| { type: 'error'; message: string; stale?: boolean }
