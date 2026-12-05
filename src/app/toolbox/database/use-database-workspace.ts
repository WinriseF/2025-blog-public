'use client'

import { toast } from 'sonner'
import { useEffect, useRef, useState } from 'react'
import { DatabaseClient, cleanDatabaseScratch } from '@/lib/database/client'
import { quoteIdentifier, type DatabaseInfo, type DatabaseObject, type QueryResult, type TableQuery, type TableStructure } from '@/lib/database/types'
import type { GridViewport } from './result-table'

type FilterDraft = { open: boolean; column: string; operator: NonNullable<TableQuery['filter']>['operator']; value: string }
type Document = {
	id: string
	kind: 'table' | 'sql'
	title: string
	mode: 'data' | 'structure' | 'sql'
	query: TableQuery
	previousOffsets: number[]
	structure: TableStructure | null
	result: QueryResult | null
	sql: string
	count: { key: string; value: number | bigint; elapsedMs: number } | null
	filter: FilterDraft
	viewport: GridViewport
	error: string
}
const emptyFilter: FilterDraft = { open: false, column: '', operator: 'contains', value: '' }
function createDocument(id: string, kind: Document['kind'], title: string, sql = ''): Document {
	return {
		id,
		kind,
		title,
		mode: kind === 'sql' ? 'sql' : 'data',
		query: { table: kind === 'table' ? title : '', offset: 0 },
		previousOffsets: [],
		structure: null,
		result: null,
		sql,
		count: null,
		filter: { ...emptyFilter },
		viewport: { top: 0, left: 0 },
		error: ''
	}
}

export function useDatabaseWorkspace() {
	const client = useRef<DatabaseClient | null>(null)
	const opening = useRef<DatabaseClient | null>(null)
	const task = useRef(0)
	const sqlSerial = useRef(0)
	const [info, setInfo] = useState<DatabaseInfo | null>(null)
	const [documents, setDocuments] = useState<Document[]>([])
	const [percent, setPercent] = useState<number | null>(null)
	const [activeId, setActiveId] = useState('')
	const active = documents.find(document => document.id === activeId)
	const [operation, setOperation] = useState<{ owner: string; kind: 'read' | 'count' } | null>(null)
	const busy = operation !== null
	const query = active?.query || { table: '', offset: 0 }
	const countKey = JSON.stringify([query.table, query.filter || null])
	function patch(id: string, changes: Partial<Document> | ((document: Document) => Partial<Document>)) {
		setDocuments(previous =>
			previous.map(document => (document.id === id ? { ...document, ...(typeof changes === 'function' ? changes(document) : changes) } : document))
		)
	}
	useEffect(() => {
		client.current = new DatabaseClient()
		return () => {
			task.current++
			opening.current?.dispose()
			client.current?.dispose()
			void cleanDatabaseScratch().catch(() => {})
		}
	}, [])
	async function perform(owner: string, work: (id: number) => Promise<void>, kind: 'read' | 'count' = 'read') {
		const id = ++task.current
		setOperation({ owner, kind })
		patch(owner, { error: '' })
		try {
			await work(id)
		} catch (e) {
			if (id === task.current) {
				const error = e instanceof Error ? e.message : '操作失败。'
				if (owner) patch(owner, { error })
				else toast.error(error)
			}
		} finally {
			if (id === task.current) setOperation(null)
		}
	}
	function invalidateCursor() {
		setDocuments(previous =>
			previous.map(document =>
				document.kind === 'sql' && document.result?.hasMore ? { ...document, result: { ...document.result, hasMore: false } } : document
			)
		)
	}
	function openTable({ name, definitionOnly }: DatabaseObject) {
		const document = createDocument(`table:${name}`, 'table', name)
		if (definitionOnly) document.mode = 'structure'
		setDocuments(previous => [...previous, document])
		setActiveId(document.id)
		invalidateCursor()
		void perform(document.id, async id => {
			const structure = await client.current!.call<TableStructure>({ type: 'structure', table: name })
			if (id !== task.current) return
			patch(document.id, { structure })
			if (definitionOnly) return
			const result = await client.current!.call<QueryResult>({ type: 'table', query: document.query })
			if (id === task.current) patch(document.id, { result })
		})
	}
	function resetDatabase() {
		setInfo(null)
		setDocuments([])
		setActiveId('')
		sqlSerial.current = 0
	}
	async function open(file: File) {
		const candidate = new DatabaseClient()
		opening.current?.dispose()
		opening.current = candidate
		let accepted = false
		await perform('', async id => {
			try {
				setPercent(null)
				const opened = await candidate.open(file, setPercent)
				if (id !== task.current) return
				client.current?.dispose()
				client.current = candidate
				accepted = true
				resetDatabase()
				setInfo(opened)
				const first = opened.objects.find(object => object.type === 'table') || opened.objects[0]
				if (first) openTable(first)
			} finally {
				if (!accepted) candidate.dispose()
				if (opening.current === candidate) { opening.current = null; setPercent(null) }
			}
		})
		return accepted
	}
	function browse(next: TableQuery, previousOffsets = next === active?.query ? active.previousOffsets : []) {
		if (busy || !active || active.kind !== 'table') return
		const owner = active.id
		invalidateCursor()
		void perform(owner, async id => {
			const result = await client.current!.call<QueryResult>({ type: 'table', query: next })
			if (id === task.current) patch(owner, { query: next, result, previousOffsets })
		})
	}
	function changePage(forward: boolean) {
		if (!active) return
		const history = active.previousOffsets
		const offset = forward ? active.result?.nextOffset : history.at(-1)
		if (offset !== undefined) browse({ ...query, offset }, forward ? [...history, query.offset] : history.slice(0, -1))
	}
	function selectTable(object: DatabaseObject) {
		const existing = documents.find(document => document.kind === 'table' && document.title === object.name)
		if (existing) setActiveId(existing.id)
		else if (!busy) openTable(object)
	}
	function countRows() {
		if (busy || !active || !query.table) return
		const owner = active.id
		invalidateCursor()
		void perform(
			owner,
			async id => {
				const result = await client.current!.call<QueryResult>({ type: 'count', query: { table: query.table, filter: query.filter } })
				const value = result.rows[0]?.[0]
				if (typeof value !== 'number' && typeof value !== 'bigint') throw new Error('未能取得行数统计结果。')
				if (id === task.current) patch(owner, { count: { key: countKey, value, elapsedMs: result.elapsedMs } })
			},
			'count'
		)
	}
	function showSql() {
		if (!info) return
		const serial = ++sqlSerial.current
		const document = createDocument(
			`sql:${serial}`,
			'sql',
			serial === 1 ? 'SQL 查询' : `SQL 查询 ${serial}`,
			query.table ? `SELECT *\nFROM ${quoteIdentifier(query.table)}\nLIMIT 200;` : 'SELECT name, type FROM sqlite_schema;'
		)
		setDocuments(previous => [...previous, document])
		setActiveId(document.id)
	}
	function run(statement: string) {
		if (busy || active?.kind !== 'sql') return
		const owner = active.id
		invalidateCursor()
		void perform(owner, async id => {
			const result = await client.current!.call<QueryResult>({ type: 'query', sql: statement })
			if (id === task.current) patch(owner, { result })
		})
	}
	function more() {
		if (busy || active?.kind !== 'sql' || !active.result?.hasMore) return
		const owner = active.id
		invalidateCursor()
		void perform(owner, async id => {
			const result = await client.current!.call<QueryResult>({ type: 'next' })
			if (id === task.current) patch(owner, document => ({ result: { ...result, rows: [...(document.result?.rows || []), ...result.rows] } }))
		})
	}
	function cancel() {
		task.current++
		if (opening.current) opening.current.dispose()
		else client.current?.cancel()
		toast.info('查询已取消。')
		setOperation(null)
		invalidateCursor()
	}
	function closeDocument(id: string) {
		if (operation?.owner === id) cancel()
		const index = documents.findIndex(document => document.id === id)
		const remaining = documents.filter(document => document.id !== id)
		setDocuments(previous => previous.filter(document => document.id !== id))
		if (activeId === id) setActiveId(remaining[Math.min(index, remaining.length - 1)]?.id || '')
	}
	function close() {
		task.current++
		opening.current?.dispose()
		client.current?.dispose()
		resetDatabase()
		setOperation(null)
		void cleanDatabaseScratch().catch(() => toast.info('临时文件将在下次打开数据库时清理。'))
	}
	return {
		info,
		percent,
		documents,
		activeId,
		activate: setActiveId,
		closeDocument,
		table: query.table,
		structure: active?.structure || null,
		tab: active?.mode || 'data',
		setTab: (mode: Document['mode']) => patch(activeId, { mode }),
		tableResult: active?.kind === 'table' ? active.result : null,
		sqlResult: active?.kind === 'sql' ? active.result : null,
		query,
		sql: active?.sql || '',
		setSql: (sql: string) => patch(activeId, { sql }),
		filter: active?.filter || emptyFilter,
		setFilter: (changes: Partial<FilterDraft>) => patch(activeId, document => ({ filter: { ...document.filter, ...changes } })),
		viewport: active?.viewport,
		busy,
		counting: operation?.kind === 'count',
		operationOwner: operation?.owner,
		rowCount: active?.count?.key === countKey ? active.count : null,
		error: active?.error || '',
		setError: (error: string) => patch(activeId, { error }),
		countRows,
		open,
		browse,
		changePage,
		pageNumber: (active?.previousOffsets.length ?? 0) + 1,
		selectTable,
		showSql,
		run,
		more,
		cancel,
		close
	}
}
