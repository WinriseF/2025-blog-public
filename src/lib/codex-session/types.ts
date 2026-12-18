import type { SessionOrder, TimelineFile, TimelineMetrics } from '@winrisef/codex-session'
import type { ApiCostEstimate, PerformanceMetrics, SessionSource, SessionTokenUsage, SessionParseResult, parseDetail } from '@winrisef/codex-session/audit'
import type { CollectionView } from './collection'

export type * from '@winrisef/codex-session/audit'
export type ParseCoverage = Awaited<ReturnType<typeof parseDetail>>['coverage']
export type DetailResult = SessionParseResult & {
	coverage: ParseCoverage
	cost?: ApiCostEstimate
	performanceMetrics: PerformanceMetrics
	commandStats: { count: number; successful: number; failed: number }
}
export type SessionSummary = {
	key: string
	source: SessionSource
	primary: string
	projectKeys: string[]
	meta: { startedAt?: string; endedAt?: string; model?: string; models: string[] }
	activity: { reasoningShareOfOutput?: number; toolRequestRate?: number }
	tokens?: number
	scope: SessionTokenUsage['scope']
	requestCount: number
	warningCount: number
	coverage: ParseCoverage
}
export type CachedSession = { card: SessionSummary; entry: TimelineFile }
export type SessionBatchFailure = { key: string; message: string }
export type SessionBatchResult = { sessions: SessionSummary[]; failures: SessionBatchFailure[]; view: CollectionView }
// The relative path uniquely identifies a file throughout scanning, caching and drill-down.
export type SessionBatchSource = { key: string; file: File; handle?: FileSystemFileHandle }
export type SessionCollectionFilters = {
	fileSize?: number | 'underMiB'
	order?: SessionOrder
	dateFrom?: string
	dateTo?: string
	projectKey?: string
	model?: string
}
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
	| { type: 'parse'; file: File }
	| { type: 'parse-batch'; sources: SessionBatchSource[]; cacheId?: string }
	| { type: 'query'; id: number; filters: SessionCollectionFilters }

export type ParserWorkerResponse =
	| { type: 'progress'; bytesRead: number }
	| ({ type: 'batch-progress'; completedFiles: number } & ImportProgress)
	| { type: 'success'; result: DetailResult; snapshot: File }
	| { type: 'batch-success'; result: SessionBatchResult }
	| { type: 'view'; id: number; view: CollectionView }
	| { type: 'error'; message: string }
