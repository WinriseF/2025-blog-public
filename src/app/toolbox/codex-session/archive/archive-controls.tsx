import { useEffect, useRef } from 'react'
import { Check, Download, X } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import type { SessionCompressionRecord as Entry, SessionCompressionRuleId as Rule } from '@/lib/codex-session/types'
import { rules, deepRules } from '@/lib/codex-session/archive/rules'
import { formatBytes } from '../format'
import type { Archive } from './use-archive'
import css from './archive.module.css'

export function Review({ archive }: { archive: Archive }) {
	const ref = useRef<HTMLDialogElement>(null)
	useEffect(() => {
		ref.current?.showModal()
	}, [])
	const { verified, draft } = archive
	if (!verified) return null
	const differences = verified.checks.filter(c => !c.equal)
	const blocked = !!differences.length && draft?.preset === 'audit'
	return (
		<dialog className={css.review} ref={ref} onCancel={archive.dismiss} aria-label='归档检查'>
			<div className={css.line}>
				<h2>归档检查</h2>
				<button onClick={archive.dismiss} aria-label='关闭检查'>
					<X size={18} />
				</button>
			</div>
			<p className={differences.length ? css.warning : css.good}>
				{blocked
					? '审计结果有变化，已暂停导出。请返回调整或选择自定义。'
					: differences.length
						? '以下项目有变化，请核对后再下载。'
						: '副本已重新解析，审计检查通过。'}
			</p>
			<table>
				<thead>
					<tr>
						<th>检查项</th>
						<th>原始</th>
						<th>精简后</th>
						<th>对比</th>
					</tr>
				</thead>
				<tbody>
					{verified.checks.map(check => (
						<tr key={check.label}>
							<td>{check.label}</td>
							<td>{check.before}</td>
							<td>{check.after}</td>
							<td>{check.equal ? <Check className={css.good} size={14} /> : <span className={css.warning}>第 {check.difference} 项</span>}</td>
						</tr>
					))}
				</tbody>
			</table>
			<p>
				已删除 {archive.prepared?.report.droppedRecords} 条，改写 {archive.prepared?.report.rewrittenRecords}{' '}
				条。保留的内嵌媒体已核对。外部文件不随副本保存，不保证完整脱敏或可用 Codex Resume。
			</p>
			<div className={css.line}>
				<button onClick={archive.dismiss}>返回调整</button>
				<button disabled={blocked} className={css.primary} onClick={archive.download}>
					<Download size={15} />
					{differences.length ? '仍然下载' : '下载副本'} · {formatBytes(verified.blob.size)}
				</button>
			</div>
		</dialog>
	)
}

const thresholdOptions = [8, 16, 32, 64, 128, 256].map(n => ({ value: String(n * 1024), label: n + ' KiB' }))

export function RulePanel({ archive, scope }: { archive: Archive; scope: Entry[] }) {
	const { draft } = archive
	if (!draft) return null
	const { options } = draft
	return (
		<section className={css.rules}>
			<div className={css.line}>
				<b>批量调整 · 当前筛选内 {scope.length} 条</b>
				<button disabled={!scope.length} onClick={() => archive.restore(scope)}>
					保留筛选内记录
				</button>
			</div>
			<div className={css.grid}>
				{[...deepRules, 'redact' as Rule].map(rule => {
					const targets = scope.filter(row => row.actions.includes(rule))
					if (!targets.length) return null
					const n = targets.filter(row => draft.plan.get(row.sequence)?.includes(rule)).length
					return (
						<label key={rule} title={rules[rule][1]}>
							<input
								type='checkbox'
								checked={n === targets.length}
								ref={node => {
									if (node) node.indeterminate = n > 0 && n < targets.length
								}}
								onChange={e => archive.change(rule, e.target.checked, targets)}
							/>
							{rules[rule][0]}{' '}
							<small>
								{n}/{targets.length}
							</small>
						</label>
					)
				})}
			</div>
			{scope.some(r => r.longest) && (
				<div className={css.fields}>
					<div className={css.threshold}>
						工具输出超过
						<SelectMenu
							compact
							ariaLabel='工具输出超过'
							value={String(options.threshold)}
							options={thresholdOptions}
							onChange={value => {
								const threshold = Number(value)
								archive.settings({ threshold, head: threshold * 0.75, tail: threshold * 0.25 })
							}}
						/>
					</div>
					{(['head', 'tail'] as const).map(k => (
						<label key={k}>
							保留{k === 'head' ? '开头' : '结尾'}{' '}
							<input
								type='number'
								min='0'
								max={options.threshold / 1024}
								value={options[k] / 1024}
								onChange={e =>
									archive.settings({
										...options,
										[k]: Math.max(0, Math.min(options.threshold - options[k === 'head' ? 'tail' : 'head'], Math.round(Number(e.target.value)) * 1024))
									})
								}
							/>{' '}
							KiB
						</label>
					))}
				</div>
			)}
			<p>只缩短超过阈值的文本。脱敏仅处理可识别的常见凭据，分享前请核对图片、路径和正文。</p>
		</section>
	)
}
