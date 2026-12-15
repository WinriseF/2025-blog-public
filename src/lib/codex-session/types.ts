import type { SessionOrder, StorageMetrics } from './storage'

export type SourceRef = {
	line: number
	byteStart: number
	byteEnd: number
}

export type SessionSource = {
	name: string
	size: number
	lastModified: number
	recordCount: number
	lineCount: number
}

export type SessionMetadata = {
	id?: string
	cwd?: string
	startedAt?: string
	endedAt?: string
	model?: string
	models: string[]
	cliVersion?: string
	gitBranch?: string
	forkedFromId?: string
	isSubagent: boolean
}

export type DiagnosticSeverity = 'info' | 'warning' | 'error'

export type ParseDiagnostic = {
	id: string
	severity: DiagnosticSeverity
	code: string
	message: string
	sourceRef?: SourceRef
	processId?: string
}

export type EventStatus = 'pending' | 'running' | 'completed' | 'failed' | 'interrupted' | 'unknown'

export type ShellDialect = 'powershell' | 'bash' | 'cmd' | 'generic'
export type ShellParseStatus = 'complete' | 'partial' | 'opaque'
export type CommandConfidence = 'confirmed' | 'partial'
export type CommandCategory = 'git' | 'docker' | 'package' | 'build' | 'runtime' | 'search' | 'file' | 'network' | 'system' | 'other'

export type ParsedCommand = {
	id: string
	name: string
	normalizedName: string
	subcommand?: string
	category: CommandCategory
	summary: string
	raw: string
	start: number
	end: number
	depth: number
	parentId?: string
	confidence: CommandConfidence
	inLoop: boolean
	conditional: boolean
	inPipeline: boolean
}

export type ShellAnalysis = {
	dialect: ShellDialect
	status: ShellParseStatus
	commands: ParsedCommand[]
	errorCount: number
	structuralIssue?: string
	notes: string[]
}

export type ProcessRun = {
	id: string
	sequence: number
	callId?: string
	parentCallId?: string
	turnId?: string
	timestamp?: string
	toolName?: string
	command: string
	argv?: string[]
	executionMode?: 'shell' | 'argv'
	cwd?: string
	shellHint?: string
	status: EventStatus
	exitCode?: number
	output?: string
	sessionId?: string
	cellId?: string
	continuationCallIds: string[]
	sourceRefs: SourceRef[]
	analysis?: ShellAnalysis
}

export type FileReadOccurrence = {
	id: string
	sequence: number
	timestamp?: string
	callId?: string
	status: EventStatus
	sourceRef?: SourceRef
}

export type FileRead = {
	key: string
	path: string
	count: number
	occurrences: FileReadOccurrence[]
}

export type FileChangeOperation = 'create' | 'modify' | 'move' | 'delete'

export type FilePatch = {
	id: string
	sequence: number
	timestamp?: string
	callId?: string
	operation: FileChangeOperation
	path: string
	oldPath?: string
	diff?: string
	diffMode: 'parsed' | 'fragment' | 'missing'
	additions: number
	deletions: number
	sourceRef?: SourceRef
}

export type FileChange = {
	key: string
	path: string
	originalPaths: string[]
	operations: FileChangeOperation[]
	patches: FilePatch[]
	additions: number
	deletions: number
}

export type FileAudit = {
	reads: FileRead[]
	changes: FileChange[]
	readOperations: number
	searchOperations: number
	patchAttempts: number
	failedPatchAttempts: number
}

export type TokenUsageNumbers = {
	input: number
	freshInput: number
	cachedInput: number
	cacheWriteInput: number
	output: number
	reasoningOutput: number
	total: number
}

export type TokenUsageSample = TokenUsageNumbers & {
	responseOnly?: true
	id: string
	sequence: number
	timestamp?: string
	turnId?: string
	cwd?: string
	model?: string
	contextWindow?: number
	sourceRef: SourceRef
}

export type SessionTokenUsage = {
	status: 'available' | 'missing' | 'invalid'
	scope: 'session' | 'possibly-inherited'
	total?: TokenUsageNumbers
	totalSource?: 'cumulative' | 'samples'
	complete?: boolean
	contextWindow?: number
	samples: TokenUsageSample[]
}

export type MetricSource = 'recorded' | 'correlated' | 'estimated'
export type ToolActivityCategory = 'shell' | 'file' | 'web' | 'mcp' | 'planning' | 'interaction' | 'collaboration' | 'other'
export type ToolActivityOrigin = 'direct' | 'exec-nested' | 'event'

export type ToolActivity = {
	continuationTargetId?: string
	id: string
	executionId: string
	sequence: number
	callId?: string
	parentCallId?: string
	turnId?: string
	name: string
	normalizedName: string
	category: ToolActivityCategory
	origin: ToolActivityOrigin
	logical: boolean
	status: EventStatus
	startedAt?: string
	endedAt?: string
	durationMs?: number
	durationSource?: MetricSource
	sourceRefs: SourceRef[]
}

export type RequestActivity = {
	id: string
	tokenSampleId: string
	sequence: number
	timestamp?: string
	startedAt?: string
	turnId?: string
	cwd?: string
	model?: string
	totalTokens: number
	outputTokens: number
	reasoningOutputTokens: number
	visibleOutputTokens: number
	reasoningShareOfOutput?: number
	spanMs?: number
	reasoningItemCount: number
	assistantMessageCount: number
	toolCallIds: string[]
	toolCallCount: number
	toolExecutionCount: number
	timedToolExecutionCount: number
	toolDurationMs: number
	sourceRef: SourceRef
}

export type ToolCategoryMetrics = {
	category: ToolActivityCategory
	callCount: number
	completedCount: number
	failedCount: number
	unknownCount: number
	timedCallCount: number
	durationMs: number
}

export type SessionActivityMetrics = {
	requestCount: number
	reasoningOutputTokens: number
	visibleOutputTokens: number
	reasoningShareOfOutput?: number
	toolRequestCount: number
	toolRequestRate?: number
	logicalToolCallCount: number
	toolExecutionCount: number
	timedToolExecutionCount: number
	toolDurationMs: number
	toolTimeCoverage?: number
	observedDurationMs: number
	toolTimeShare?: number
	nonToolDurationMs: number
}

export type SessionActivity = {
	requests: RequestActivity[]
	tools: ToolActivity[]
	categories: ToolCategoryMetrics[]
	metrics: SessionActivityMetrics
}

export type TurnPerformance = {
	id: string
	startedAt?: string
	firstResponseAt?: string
	endedAt?: string
	durationMs?: number
	durationSource?: MetricSource
	firstResponseLatencyMs?: number
	firstResponseSource?: MetricSource
	cwd?: string
	model?: string
	requestCount: number
	outputTokens: number
}

export type SessionPerformance = {
	turns: TurnPerformance[]
}

export type PerformanceMetrics = {
	turnCount: number
	firstResponseCount: number
	completedTurnCount: number
	requestCount: number
	outputTokens: number
	firstResponseAverageMs?: number
	firstResponseP50Ms?: number
	firstResponseP95Ms?: number
	averageTurnDurationMs?: number
	outputTokensPerSecond?: number
}

export type TraceKind =
	| 'result'
	| 'reasoning'
	| 'event'
	| 'token'
	| 'meta'
	| 'developer'
	| 'system'
	| 'context'
	| 'user'
	| 'assistant'
	| 'model'
	| 'tool'
	| 'subtool'
	| 'compact'
	| 'error'

export type TraceEvent = {
	id: string
	kind: TraceKind
	turn: number
	turnId?: string
	preview: string
	timestamp?: string
	refs: SourceRef[]
	tool?: ToolActivity
	step?: RequestActivity
	parentId?: string
}

export type SessionParseResult = {
	trajectory: TraceEvent[]
	source: SessionSource
	meta: SessionMetadata
	processes: ProcessRun[]
	fileAudit: FileAudit
	tokenUsage: SessionTokenUsage
	activity: SessionActivity
	performance: SessionPerformance
	diagnostics: ParseDiagnostic[]
}

export type SessionSummaryTokenSample = TokenUsageNumbers & {
	timestamp?: string
	turnId?: string
	cwd?: string
	model?: string
	spanMs?: number
	toolCallCount: number
	toolExecutionCount: number
	timedToolExecutionCount: number
	toolDurationMs: number
}

export type SessionSummary = {
	key: string
	relativePath?: string
	source: SessionSource
	meta: SessionMetadata
	tokenUsage: {
		status: SessionTokenUsage['status']
		scope: SessionTokenUsage['scope']
		total?: TokenUsageNumbers
		samples: SessionSummaryTokenSample[]
	}
	performance: SessionPerformance
	activity: SessionActivityMetrics
	projectKeys: string[]
	requestCount: number
	warningCount: number
}

export type SessionBatchFailure = {
	key: string
	name: string
	relativePath?: string
	message: string
}

export type SessionBatchResult = {
	sessions: SessionSummary[]
	failures: SessionBatchFailure[]
}

export type SessionBatchSource = {
	key: string
	file: File
	relativePath?: string
}

export type SessionCollectionFilters = {
	fileSize?: number | 'underMiB'
	order?: SessionOrder
	dateFrom?: string
	dateTo?: string
	projectKey?: string
	model?: string
}

export type TokenTimeBucket = TokenUsageNumbers & {
	key: string
	sessionCount: number
	unallocated: number
}

export type ProjectTokenBucket = TokenUsageNumbers & {
	key: string
	label: string
	sessionCount: number
	lastUsedAt?: string
	unallocated: number
}

export type SessionCollectionAnalytics = {
	storage: StorageMetrics
	fileProjects: { key: string; bytes: number; count: number }[]
	sessions: SessionSummary[]
	total: TokenUsageNumbers
	requestCount: number
	daily: TokenTimeBucket[]
	projects: ProjectTokenBucket[]
	performance: PerformanceMetrics
	activity: SessionActivityMetrics
	unallocatedTokens: number
	activeDays: number
}

export type SessionCompressionRuleId =
	| 'record'
	| 'conversation-user'
	| 'conversation-assistant'
	| 'conversation-tools'
	| 'compaction-history'
	| 'reasoning'
	| 'event-messages'
	| 'runtime-snapshots'
	| 'runtime-context'
	| 'internal-metadata'
	| 'duplicate-records'
	| 'rate-limits'
	| 'redact'
	| 'tool-outputs'
	| 'inline-media'

export type SessionCompressionRuleStat = {
	id: SessionCompressionRuleId
	affectedRecords: number
	occurrences: number
	candidateBytes: number
}

export type SessionCompressionScan = {
	rows: SessionCompressionRecord[]
	turnCount: number
	invalidRecords: number
	rules: SessionCompressionRuleStat[]
}

export type SessionCompressionSelection = {
	ruleId: SessionCompressionRuleId
	sequence: number
}

export type SessionCompressionRecordKind =
	| 'system'
	| 'developer'
	| 'user'
	| 'assistant'
	| 'reasoning'
	| 'tool-call'
	| 'tool-result'
	| 'context'
	| 'token'
	| 'event'
	| 'metadata'
	| 'compaction'
	| 'unknown'
	| 'invalid'

export type ArchiveMedia = { type: string; bytes: number; history: boolean }
export type SessionCompressionRecord = {
	media: ArchiveMedia[]
	longest?: number
	end: number
	sequence: number
	ref: SourceRef
	turn: number
	callId?: string
	toolName?: string
	mirrorOf?: number
	fields?: string[]
	mediaBytes: number
	id: string
	label: string
	detail?: string
	timestamp?: string
	byteSize: number
	kind: SessionCompressionRecordKind
	recordType?: string
	payloadType?: string
	line: number
	actions: SessionCompressionRuleId[]
}

export type SessionCompressionReport = {
	sourceBytes: number
	outputBytes: number
	sourceRecords: number
	outputRecords: number
	droppedRecords: number
	rewrittenRecords: number
	invalidRecords: number
	rules: SessionCompressionRuleStat[]
}

export type ParserWorkerRequest =
	{ type: 'parse'; id: number; file: File } | { type: 'parse-batch'; id: number; sources: SessionBatchSource[] } | { type: 'cancel'; id: number }

export type ParserWorkerResponse =
	| { type: 'progress'; id: number; bytesRead: number; records: number }
	| {
			type: 'batch-progress'
			id: number
			completedFiles: number
			totalFiles: number
			currentName: string
			bytesRead: number
			totalBytes: number
			records: number
	  }
	| { type: 'success'; id: number; result: SessionParseResult; snapshot: File }
	| { type: 'batch-success'; id: number; result: SessionBatchResult }
	| { type: 'error'; id: number; message: string }
