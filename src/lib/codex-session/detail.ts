import { readJsonlFile } from './jsonl-reader'
import { isAuditCommand } from './command-semantics'
import { FileEvidenceCollector } from './file-evidence'
import { parseCodexSession } from './parser'
import { analyzeShellProcesses, SHELL_WASM_PATH } from './shell-analysis'
import { projectDetailRecord } from './summary-parser'

export async function parseDetail(file: File, signal: AbortSignal, snapshot = false, progress?: Parameters<typeof readJsonlFile>[1]) {
	const parsed = await readJsonlFile(file, progress, signal, projectDetailRecord, snapshot ? 'snapshot' : 'original')
	signal.throwIfAborted()
	const result = parseCodexSession(
		{
			name: file.name,
			size: file.size,
			lastModified: file.lastModified,
			lineCount: parsed.lineCount
		},
		parsed.records
	)
	await analyzeShellProcesses(result.processes, new URL(SHELL_WASM_PATH, self.location.origin).href, signal)
	const fileEvidence = new FileEvidenceCollector(result.fileAudit)
	fileEvidence.addProcesses(result.processes)
	result.fileAudit = fileEvidence.result()
	for (const process of result.processes) if (process.analysis) process.analysis.commands = process.analysis.commands.filter(isAuditCommand)
	result.processes = result.processes.filter(process => process.analysis?.commands.length)
	let shellDiagnostics = 0
	for (const process of result.processes) {
		if (!process.analysis || process.analysis.status === 'complete') continue
		if (shellDiagnostics++ >= 20) continue
		result.diagnostics.push({
			id: `diagnostic-shell-${process.id}`,
			severity: process.analysis.status === 'opaque' || process.analysis.structuralIssue ? 'warning' : 'info',
			code: process.analysis.status === 'opaque' ? 'SHELL_PARSE_OPAQUE' : process.analysis.structuralIssue ? 'SHELL_STRUCTURE_ERROR' : 'SHELL_PARSE_FALLBACK',
			message: process.analysis.notes.join('；') || 'Shell 脚本只能部分解析',
			sourceRef: process.sourceRefs[0],
			processId: process.id
		})
	}
	if (shellDiagnostics > 20)
		result.diagnostics.push({
			id: 'diagnostic-shell-overflow',
			severity: 'info',
			code: 'SHELL_DIAGNOSTIC_SUMMARY',
			message: `另有 ${shellDiagnostics - 20} 个 Shell 批次只能部分解析`
		})
	return { result, snapshot: parsed.source }
}
