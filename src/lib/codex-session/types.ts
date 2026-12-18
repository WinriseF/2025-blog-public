import type { SessionOrder, TimelineFile, TimelineMetrics } from '@winrisef/codex-session'
import type { ApiCostEstimate, PerformanceMetrics, SessionSource, SessionTokenUsage, SessionParseResult } from '@winrisef/codex-session/audit'
import type { CollectionView } from './collection'

export type * from '@winrisef/codex-session/audit'
export type DetailResult = SessionParseResult & { cost?: ApiCostEstimate; performanceMetrics: PerformanceMetrics }
export type SessionSummary = {
	key: string
	relativePath?: string
	source: SessionSource
	primary: string
	projectKeys: string[]
	meta: { startedAt?: string; endedAt?: string; model?: string; models: string[] }
	activity: { reasoningShareOfOutput?: number; toolRequestRate?: number }
	tokens?: number
	scope: SessionTokenUsage['scope']
	requestCount: number
	warningCount: number
}
export type CachedSession = { card: SessionSummary; entry: TimelineFile }
export type SessionBatchFailure = { key: string; name: string; relativePath?: string; message: string }
export type SessionBatchResult = { sessions: SessionSummary[]; failures: SessionBatchFailure[]; view: CollectionView }
export type SessionBatchSource = { key: string; file: File; handle?: FileSystemFileHandle; relativePath?: string }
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

export type ParserWorkerRequest =
	| { type: 'parse'; id: number; file: File }
	| { type: 'parse-batch'; id: number; sources: SessionBatchSource[]; cacheId?: string }
	| { type: 'query'; id: number; filters: SessionCollectionFilters }
	| { type: 'cancel'; id: number }

export type ParserWorkerResponse =
	| { type: 'progress'; id: number; bytesRead: number }
	| {
			type: 'batch-progress'
			id: number
			completedFiles: number
			totalFiles: number
			currentName: string
			bytesRead: number
			totalBytes: number
			records: number
			reusedFiles: number
			decoded?: number
	  }
	| { type: 'success'; id: number; result: DetailResult; snapshot: File }
	| { type: 'batch-success'; id: number; result: SessionBatchResult }
	| { type: 'view'; id: number; view: CollectionView }
	| { type: 'error'; id: number; message: string }
