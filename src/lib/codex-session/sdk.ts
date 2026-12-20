// Native module URLs preserve the SDK's relative WASM and lazy module imports.
function load<T>(entry: string): Promise<T> {
	const url = new URL(process.env.CODEX_SESSION_PATH + '/' + entry, self.location.origin).href
	return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)
}

export const loadSession = () => load<typeof import('@winrisef/codex-session')>('index.js')
export const loadAudit = () => load<typeof import('@winrisef/codex-session/audit')>('audit/index.js')
export const loadAnalytics = () => load<typeof import('@winrisef/codex-session/analytics')>('audit/analytics.js')
export const isSessionLog = (name: string) => /\.jsonl(?:\.(?:gz|zst))?$/i.test(name)
export const isCompressedLog = (name: string) => /\.(gz|zst)$/i.test(name)

const messages: Record<string, string> = {
	NO_CODEX_RECORDS: '文件中没有可识别的 Codex Session 记录',
	DECOMPRESSION_FAILED: '日志解压失败，请检查文件格式和完整性',
	RESOURCE_LIMIT: '日志超出分析容量限制',
	INPUT_READ: '日志读取失败，文件可能正在写入，请刷新或重新选择',
	WASM_RUNTIME: '分析模块运行异常，请刷新页面后重试',
	WASM_INIT: '无法加载 Session 分析模块，请刷新页面后重试',
	SOURCE_MISMATCH: '日志内容已更改，请重新分析'
}
export function sessionError(error: unknown) {
	const message = error instanceof Error ? error.message : 'Session 解析失败'
	return Object.hasOwn(messages, message) ? messages[message] : message
}
