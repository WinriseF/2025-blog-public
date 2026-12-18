import type { TimelineFileReport, TimelineFile, TimelineFilter, createTimeline } from '@winrisef/codex-session'
import type { CachedSession, ParseCoverage, SessionBatchSource, SessionCollectionFilters, SessionSummary } from './types'
import { MiB } from './storage'

export type Timeline = Awaited<ReturnType<typeof createTimeline>>
export const UNKNOWN_PROJECT = '__unknown_project__'

export function normalizeProjectKey(cwd?: string | null) {
	const normalized = cwd?.trim().replace(/\\/g, '/').replace(/\/+$/, '')
	if (!normalized) return UNKNOWN_PROJECT
	return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized
}

export function projectLabel(key: string) {
	if (key === UNKNOWN_PROJECT) return '未知项目'
	return key.split('/').filter(Boolean).at(-1) ?? key
}

export function localDateKey(timestamp?: string | Date) {
	if (!timestamp) return
	const date = typeof timestamp === 'string' ? new Date(timestamp) : timestamp
	if (Number.isNaN(date.getTime())) return
	return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export const emptyCoverage: ParseCoverage = { opaqueExecs: 0, partialExecs: 0, unlinkedContinuations: 0, unlinkedResults: 0, truncatedFields: 0 }
export const coverageKeys = Object.keys(emptyCoverage) as (keyof ParseCoverage)[]

// Keep steps and turns in the Worker. Only this card is needed for the virtual list.
export function sessionCard(source: SessionBatchSource, entry: TimelineFile, report: TimelineFileReport): SessionSummary {
	const { lineCount, recordCount, scope, stepCount, warningCount, reasoningShareOfOutput, toolRequestRate } = report
	const coverage = { ...emptyCoverage }
	for (const key of coverageKeys) coverage[key] = report[key]
	const { file, key } = source
	let primary = normalizeProjectKey(entry.cwd)
	const projects = new Map([[primary, 0]])
	const models = new Set(entry.models)
	for (const step of entry.samples) {
		if (step.model) models.add(step.model)
		if (!step.cwd || step.cwd === entry.cwd) continue
		const project = normalizeProjectKey(step.cwd)
		if (project === UNKNOWN_PROJECT) continue
		const count = (projects.get(project) ?? 0) + 1
		projects.set(project, count)
		if (!entry.cwd && count > (projects.get(primary) ?? 0)) primary = project
	}
	if (projects.size > 1) projects.delete(UNKNOWN_PROJECT)
	return {
		key,
		primary,
		projectKeys: [...projects.keys()],
		source: { name: file.name, lastModified: file.lastModified, size: file.size, lineCount, recordCount },
		meta: { startedAt: entry.startedAt ?? undefined, endedAt: entry.endedAt ?? undefined, model: entry.model ?? undefined, models: [...models] },
		tokens: entry.total ?? undefined,
		scope,
		requestCount: stepCount,
		warningCount,
		coverage,
		activity: { reasoningShareOfOutput: reasoningShareOfOutput ?? undefined, toolRequestRate: toolRequestRate ?? undefined }
	}
}

function strings(value: unknown) {
	return Array.isArray(value) && value.every(item => typeof item === 'string')
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

// Validate the display card before mutating the resident index. The SDK validates the timeline entry on put.
export function restoreCard(db: Timeline, { key, file }: SessionBatchSource, hit?: CachedSession) {
	const card = hit?.card
	const entry = hit?.entry
	if (!card || !entry || card.key !== key || entry.id !== key || entry.size !== file.size) return
	const { source, meta, activity, coverage } = card
	if (!source || source.name !== file.name || source.size !== file.size || source.lastModified !== file.lastModified) return
	if (!meta || !activity || !coverage || !strings(meta.models) || !strings(card.projectKeys) || typeof card.primary !== 'string') return
	if (![meta.model, meta.startedAt, meta.endedAt].every(value => value === undefined || typeof value === 'string')) return
	if (![activity.reasoningShareOfOutput, activity.toolRequestRate, card.tokens].every(value => value === undefined || Number.isFinite(value))) return
	if (![source.lineCount, source.recordCount, card.warningCount, card.requestCount].every(isCount)) return
	if (!coverageKeys.every(field => isCount(coverage[field]))) return
	if (card.requestCount !== entry.samples?.length || card.tokens !== (entry.total ?? undefined)) return
	try {
		db.put(entry)
		return card
	} catch {
		return undefined
	}
}

export function queryCollection(db: Timeline, { projectKey, model, fileSize, dateFrom, dateTo, order = 'newest' }: SessionCollectionFilters) {
	const base: TimelineFilter = { project: projectKey, model, ...(fileSize === 'underMiB' ? { maxBytes: MiB } : { minBytes: fileSize }) }
	const filter = { ...base, dateFrom, dateTo }
	const metrics = db.query(filter)
	const chart = dateFrom || dateTo ? db.query(base).daily : metrics.daily
	const rank = (by: typeof order) => {
		const ids: string[] = []
		for (let offset = 0; offset < metrics.sourceIds.length; offset += 1000)
			for (const item of db.storageRanking({ ...filter, order: by, offset, limit: 1000 })) ids.push(item.sourceId)
		return ids
	}
	const largest = rank('largest')
	return { metrics, chart, projectKey, model, fileSize, order, largest, ordered: order === 'largest' ? largest : rank(order) }
}

export type CollectionView = ReturnType<typeof queryCollection>
