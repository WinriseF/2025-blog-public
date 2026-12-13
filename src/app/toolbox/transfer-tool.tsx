'use client'

import { useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Clipboard, Copy, Download, Eye, EyeOff, File as FileIcon, FolderUp, Globe2, Link as LinkIcon, LockKeyhole, Network, QrCode, RotateCcw, Send, Settings, X } from 'lucide-react'
import * as QRCode from 'qrcode'
import { toast } from 'sonner'
import { FileInput, fileDropHighlight } from '@/components/ui/file-dropzone'
import { useFileDrop } from '@/hooks/use-file-drop'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { cn } from '@/lib/utils'
import { downloadUrl } from '@/lib/download-blob'
import { messageSize, type MessageDraft } from '@/lib/transfer-message'
import { createRelayTransfer, openRelayTransfer, type OpenedRelayTransfer } from '@/lib/transfer-relay'
import {
	TRANSFER_CODE_PATTERN,
	TRANSFER_FILE_LIMIT_LABEL,
	TRANSFER_LIMITS,
	type TransferCreateResponse
} from '@/lib/transfer-types'
import { LanTransferTool } from './lan-transfer-tool'
import { ImageStrip, MessageComposer } from './transfer-message'

type TransferToolProps = {
	initialCode?: string
}

type Mode = 'relay' | 'lan'
type Direction = 'send' | 'receive'

const expireFormatter = new Intl.DateTimeFormat('zh-CN', {
	dateStyle: 'short',
	timeStyle: 'short',
	hour12: false
})
const transferApiBase = (process.env.NEXT_PUBLIC_TRANSFER_API_BASE || '').replace(/\/+$/, '')
const emptyDraft: MessageDraft = { text: '', images: [] }
const primaryButtonClass = 'inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-sm font-semibold text-bg transition-colors hover:bg-brand/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButtonClass = 'inline-flex items-center justify-center gap-2 rounded-xl border border-brand/20 px-3 py-2 text-sm transition-colors hover:border-brand/40 hover:text-brand disabled:opacity-50'

function TransferPasswordField({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (value: string) => void; placeholder: string }) {
	const [visible, setVisible] = useState(false)
	return (
		<div className='min-w-0 flex-1'>
			<label htmlFor={id} className='mb-2 block text-sm font-medium'>读取密码</label>
			<div className='relative'>
				<LockKeyhole size={18} aria-hidden='true' className='text-secondary pointer-events-none absolute top-1/2 left-4 -translate-y-1/2' />
				<input id={id} type={visible ? 'text' : 'password'} value={value} onChange={event => onChange(event.target.value)} required minLength={TRANSFER_LIMITS.minPasswordLength} autoComplete='new-password' placeholder={placeholder} className='h-12 w-full rounded-xl border border-brand/20 bg-bg/30 pr-12 pl-11 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/10' />
				<button type='button' onClick={() => setVisible(value => !value)} aria-label={visible ? '隐藏密码' : '显示密码'} aria-pressed={visible} className='text-secondary absolute top-1/2 right-1 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg hover:text-brand'>
					{visible ? <EyeOff size={18} /> : <Eye size={18} />}
				</button>
			</div>
		</div>
	)
}

function normalizeCode(value: string) {
	return value.trim().toUpperCase()
}

function transferApiUrl(action: string) {
	if (!transferApiBase) throw new Error('未配置 Edge Functions API 地址，暂不能使用中转站')
	return `${transferApiBase}/api/transfer/${action}`
}

function formatBytes(value: number) {
	if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)}MB`
	if (value >= 1024) return `${Math.ceil(value / 1024)}KB`
	return `${value}B`
}

function fileSelectionError(files: File[]) {
	if (files.length > 1) return '每次只能发送一个文件'
	if (!files[0]?.size) return '请选择非空文件'
	if (files[0].size > TRANSFER_LIMITS.maxFileBytes) return `公网中转最多支持 ${TRANSFER_FILE_LIMIT_LABEL}`
}

function FileComposer({ file, busy, onChange }: { file: File | null; busy: boolean; onChange: (file: File | null) => void }) {
	const input = useRef<HTMLInputElement>(null)

	function selectFiles(files: File[]) {
		const error = fileSelectionError(files)
		if (error) toast.error(error)
		onChange(error ? null : files[0])
	}

	const picker = { onFiles: selectFiles, disabled: busy }
	const { dragging, dropProps } = useFileDrop(picker)
	const Icon = file ? FileIcon : FolderUp
	return (
		<div
			{...dropProps}
			data-dragging={dragging || undefined}
			className={cn(
				'flex min-h-[200px] flex-col items-center justify-center gap-5 rounded-2xl border border-dashed p-6 transition-colors sm:flex-row sm:gap-6 sm:px-8',
				dragging ? fileDropHighlight : 'border-brand/30 bg-brand/5'
			)}>
			<Icon size={file ? 44 : 48} aria-hidden className='shrink-0 text-brand' />
			<div className='min-w-0 w-full text-center sm:w-auto sm:flex-1 sm:border-l sm:border-brand/20 sm:pl-6 sm:text-left'>
				<p title={file?.name} className='truncate text-lg font-semibold sm:text-xl'>
					{dragging ? '松开以选择文件' : file?.name ?? '拖放文件到这里'}
				</p>
				<p className='text-secondary mt-2 text-sm'>{file && !dragging ? formatBytes(file.size) : '单个文件最大 ' + TRANSFER_FILE_LIMIT_LABEL}</p>
			</div>
			<FileInput ref={input} aria-label='选择要发送的文件' {...picker} />
			<div className='flex shrink-0 items-center gap-2'>
				<button type='button' onClick={() => input.current?.click()} className={primaryButtonClass}>
					{file ? '更换文件' : '选择文件'}
				</button>
				{file && (
					<button
						type='button'
						onClick={() => onChange(null)}
						aria-label='移除文件'
						className='text-secondary flex size-10 items-center justify-center rounded-xl hover:bg-brand/10 hover:text-brand'>
						<X size={18} />
					</button>
				)}
			</div>
		</div>
	)
}

export function TransferTool({ initialCode = '' }: TransferToolProps) {
	const [mode, setMode] = useState<Mode>('relay')
	const [direction, setDirection] = useState<Direction>(initialCode ? 'receive' : 'send')
	const [kind, setKind] = useState<'file' | 'message'>('file')
	const [draft, setDraft] = useState(emptyDraft)
	const bytes = useMemo(() => messageSize(draft), [draft])
	const [file, setFile] = useState<File | null>(null)
	const [password, setPassword] = useState('')
	const [openCode, setOpenCode] = useState(normalizeCode(initialCode))
	const [openPassword, setOpenPassword] = useState('')
	const [result, setResult] = useState<TransferCreateResponse | null>(null)
	const [qrDataUrl, setQrDataUrl] = useState('')
	const [qrError, setQrError] = useState('')
	const [received, setReceived] = useState<OpenedRelayTransfer | null>(null)
	const openedFile = received?.file
	const openedText = received?.text
	const [status, setStatus] = useState('')
	const [busy, setBusy] = useState(false)
	const activeTransfer = useRef<AbortController | null>(null)
	useEffect(() => () => {
		activeTransfer.current?.abort()
		activeTransfer.current = null
	}, [])

	useEffect(() => {
		const code = normalizeCode(initialCode)
		if (!code) return
		activeTransfer.current?.abort()
		activeTransfer.current = null
		setBusy(false)
		setReceived(null)
		setStatus('')
		setMode('relay')
		setDirection('receive')
		setOpenCode(code)
	}, [initialCode])

	useEffect(() => {
		if (typeof window === 'undefined') return
		const hash = window.location.hash.replace(/^#/, '')
		if (!hash) return
		const hashPassword = new URLSearchParams(hash).get('p')
		if (!hashPassword) return
		setMode('relay')
		setDirection('receive')
		setOpenPassword(hashPassword)
		window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
	}, [initialCode])

	useEffect(() => {
		return () => {
			void openedFile?.dispose()
		}
	}, [openedFile])

	const resultLink = result && typeof window !== 'undefined' ? `${window.location.origin}/t/${result.code}` : ''
	const privateResultLink = resultLink && password ? `${resultLink}#p=${encodeURIComponent(password)}` : ''

	useEffect(() => {
		setQrDataUrl('')
		setQrError('')
		if (!privateResultLink) return
		let cancelled = false
		QRCode.toDataURL(privateResultLink, {
			errorCorrectionLevel: 'M',
			margin: 2,
			width: 220,
			color: {
				dark: '#1f4b4d',
				light: '#ffffffff'
			}
		})
			.then(url => {
				if (!cancelled) setQrDataUrl(url)
			})
			.catch(() => {
				if (!cancelled) setQrError('二维码生成失败，可继续复制链接分享')
			})

		return () => {
			cancelled = true
		}
	}, [privateResultLink])

	async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
		event.preventDefault()
		if (activeTransfer.current) return
		const sending = direction === 'send'
		if (!sending && !TRANSFER_CODE_PATTERN.test(openCode)) return setStatus('请输入 6 位提取码')
		if (!sending && openPassword.length < TRANSFER_LIMITS.minPasswordLength) return setStatus(`密码至少 ${TRANSFER_LIMITS.minPasswordLength} 位`)

		const controller = new AbortController()
		const { signal } = controller
		activeTransfer.current = controller
		setBusy(true)
		setStatus('')
		toast.dismiss('relay-transfer')
		const onStatus = (message: string) => {
			if (!signal.aborted) setStatus(message)
		}
		try {
			if (sending) {
				const created = await createRelayTransfer({
					kind, ...draft, file, password, signal, onStatus,
					createUrl: transferApiUrl('create'),
					completeUrl: transferApiUrl('complete')
				})
				if (signal.aborted) return
				setResult(created)
				setOpenCode(created.code)
				setStatus('')
			} else {
				const opened = await openRelayTransfer({
					code: openCode, password: openPassword, signal, onStatus,
					metaUrl: `${transferApiUrl('meta')}?code=${encodeURIComponent(openCode)}`,
					openUrl: transferApiUrl('open'),
					receivedUrl: transferApiUrl('received')
				})
				if (signal.aborted) await opened.file?.dispose()
				else setReceived(opened)
			}
		} catch (error) {
			if (activeTransfer.current !== controller) return
			setStatus('')
			if (signal.aborted) toast.info(sending ? '传输已取消' : '传输已取消，已销毁的提取入口无法恢复', { id: 'relay-transfer' })
			else toast.error(error instanceof Error ? error.message : sending ? '创建失败' : '读取失败', { id: 'relay-transfer' })
		} finally {
			if (activeTransfer.current === controller) {
				activeTransfer.current = null
				setBusy(false)
			}
		}
	}

	const downloadQrCode = () => {
		if (!qrDataUrl || !result) return
		downloadUrl(`transfer-${result.code}.png`, qrDataUrl)
	}

	const canSend = kind === 'file' ? !!file : bytes > 0 && bytes <= TRANSFER_LIMITS.maxMessageBytes
	const switchContent = (
		<button type='button' onClick={() => { setKind(kind === 'file' ? 'message' : 'file'); setStatus('') }} className='inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-medium text-brand hover:underline'>
			{kind === 'file' ? <Clipboard size={18} /> : <FolderUp size={18} />}
			{kind === 'file' ? '发送图文' : '改为发送文件'}
		</button>
	)

	const sendSection = (
		<section aria-label='发送内容'>
			{result ? (
				<div className='space-y-6'>
					<div className='flex items-center gap-2 font-medium text-brand'><Check size={20} />发送完成</div>
					<div className='grid items-start gap-6 sm:grid-cols-[minmax(0,1fr)_150px]'>
						<div className='min-w-0 space-y-4'>
							<div>
								<p className='text-secondary mb-2 text-sm'>提取码</p>
								<div className='flex flex-wrap items-center gap-3'>
									<p className='font-mono text-3xl font-semibold tracking-[0.15em]'>{result.code}</p>
									<button type='button' onClick={() => void copyToClipboard(result.code, '提取码已复制')} className={secondaryButtonClass}><Copy size={15} />复制提取码</button>
								</div>
							</div>
							<p className='break-all text-sm text-secondary'>{resultLink}</p>
							<div className='flex flex-wrap gap-2'>
								<button type='button' onClick={() => void copyToClipboard(resultLink, '链接已复制')} className={secondaryButtonClass}><LinkIcon size={15} />复制链接</button>
								<button type='button' onClick={() => void copyToClipboard(privateResultLink, '含密码链接已复制')} className={secondaryButtonClass}><Copy size={15} />复制含密码链接</button>
							</div>
							<p className='text-secondary text-xs'>最晚清理时间：{expireFormatter.format(result.expireAt)}</p>
						</div>
						<div className='flex flex-col items-center gap-2'>
							<div className='flex size-[150px] items-center justify-center rounded-xl bg-white p-2'>
								{qrDataUrl ? (
									<img src={qrDataUrl} alt='包含读取密码的中转二维码' className='size-full' />
								) : (
									<div className='flex flex-col items-center gap-2 text-center text-xs text-slate-500'>
										<QrCode size={28} /><span>{qrError || '生成二维码中'}</span>
									</div>
								)}
							</div>
							<p className='text-secondary text-xs'>二维码包含读取密码</p>
							<button type='button' disabled={!qrDataUrl} onClick={downloadQrCode} className={secondaryButtonClass}><Download size={14} />下载二维码</button>
						</div>
					</div>
					<button type='button' onClick={() => {
						setResult(null)
						setFile(null)
						setDraft(emptyDraft)
						setPassword('')
						setKind('file')
						setStatus('')
					}} className='inline-flex items-center gap-2 text-sm font-medium text-brand'><RotateCcw size={16} />再次发送</button>
				</div>
			) : (
				<form onSubmit={handleSubmit}>
					<fieldset disabled={busy} className='min-w-0 space-y-6'>
						<div className='space-y-4'>
							{kind === 'file' ? (
								<FileComposer
									file={file}
									busy={busy}
									onChange={next => {
										setFile(next)
										setStatus('')
									}}
								/>
							) : (
								<MessageComposer draft={draft} setDraft={setDraft} bytes={bytes} busy={busy}>{switchContent}</MessageComposer>
							)}
							{kind === 'file' && switchContent}
						</div>
						<div className='flex flex-col gap-3 border-t border-brand/20 pt-5 sm:flex-row sm:items-end'>
							<TransferPasswordField id='relay-send-password' value={password} onChange={setPassword} placeholder='设置密码，至少 6 位' />
							<button type='submit' disabled={!canSend} className={primaryButtonClass + ' sm:min-w-32'}>{busy ? '发送中…' : '发送'}<ArrowUpRight size={18} /></button>
						</div>
					</fieldset>
				</form>
			)}
		</section>
	)

	const receiveSection = (
		<section aria-label='接收内容'>
			{received ? (
				<div className='space-y-5'>
					<div className='flex items-center gap-2 font-medium text-brand'><Check size={20} />接收完成</div>
					{openedText && (
						<>
							<textarea aria-label='接收到的文字' readOnly value={openedText} rows={3} className='field-sizing-content min-h-20 max-h-72 w-full resize-y rounded-2xl border border-brand/20 bg-bg/30 p-4 text-sm leading-6' />
							<button type='button' onClick={() => void copyToClipboard(openedText, '内容已复制')} className={secondaryButtonClass}><Copy size={15} />复制内容</button>
						</>
					)}
					{received.images && <ImageStrip images={received.images} />}
					{openedFile && (
						<div className='space-y-4'>
							{openedFile.isImage && <img src={openedFile.url} alt={openedFile.name} className='max-h-[320px] w-full rounded-xl bg-bg/30 object-contain' />}
							<div className='flex flex-wrap items-center gap-4 rounded-xl border border-brand/20 p-4'>
								<FileIcon size={28} aria-hidden='true' className='shrink-0 text-brand' />
								<div className='min-w-0 flex-1'>
									<p title={openedFile.name} className='truncate font-medium'>{openedFile.name}</p>
									<p className='text-secondary mt-1 text-sm'>{formatBytes(openedFile.size)}</p>
								</div>
								<button type='button' onClick={() => downloadUrl(openedFile.name, openedFile.url)} className={primaryButtonClass}><Download size={16} />下载</button>
							</div>
						</div>
					)}
					<div className='border-t border-brand/20 pt-5'>
						<button type='button' onClick={() => {
							setReceived(null)
							setOpenCode('')
							setOpenPassword('')
							setStatus('')
						}} className='inline-flex items-center gap-2 text-sm font-medium text-brand'><RotateCcw size={16} />再次接收</button>
					</div>
				</div>
			) : (
				<form onSubmit={handleSubmit}>
					<fieldset disabled={busy} className='min-w-0 space-y-6'>
						<div>
							<label htmlFor='relay-open-code' className='mb-2 block text-sm font-medium'>提取码</label>
							<input id='relay-open-code' value={openCode} onChange={event => setOpenCode(normalizeCode(event.target.value))} required maxLength={6} autoCapitalize='characters' autoComplete='off' spellCheck={false} placeholder='6 位提取码' className='h-16 w-full rounded-xl border border-brand/20 bg-bg/30 px-5 font-mono text-xl tracking-[0.3em] outline-none focus:border-brand focus:ring-2 focus:ring-brand/10' />
						</div>
						<div className='flex flex-col gap-3 sm:flex-row sm:items-end'>
							<TransferPasswordField id='relay-open-password' value={openPassword} onChange={setOpenPassword} placeholder='输入读取密码' />
							<button type='submit' className={primaryButtonClass}><ArrowDown size={18} />{busy ? '接收中…' : '接收并销毁入口'}</button>
						</div>
					</fieldset>
				</form>
			)}
		</section>
	)

	const relayView = (
		<div aria-hidden={mode === 'lan'} inert={mode === 'lan'} className={mode === 'lan' ? 'lan-session-underlay' : undefined}>
			<header className='flex flex-wrap items-center justify-between gap-x-6 gap-y-5'>
				<h1 className='flex items-center gap-3 text-2xl font-semibold tracking-normal'><Send size={30} aria-hidden='true' className='text-brand' />快传</h1>
				<div role='group' aria-label='传输方式' className='flex flex-wrap items-center gap-1 max-sm:w-full sm:gap-2'>
					<button type='button' aria-pressed={mode === 'relay'} onClick={() => setMode('relay')} className='flex min-h-10 items-center gap-2 rounded-full bg-brand/10 px-3 text-sm font-medium text-brand max-sm:gap-1.5 max-sm:px-2 max-sm:text-xs'><Globe2 size={17} />公网中转</button>
					<button type='button' disabled={busy} aria-pressed={mode === 'lan'} onClick={() => setMode('lan')} className='text-secondary flex min-h-10 items-center gap-2 rounded-full px-3 text-sm font-medium max-sm:gap-1.5 max-sm:px-2 max-sm:text-xs hover:bg-brand/5 hover:text-brand disabled:opacity-50'><Network size={17} />局域网互传</button>
					<Link href='/t/status' prefetch={false} aria-label='公网中转状态管理' title='公网中转状态管理' className='text-secondary ml-auto flex size-10 shrink-0 items-center justify-center rounded-lg sm:ml-2 sm:border-l sm:border-brand/20 hover:bg-brand/5 hover:text-brand'><Settings size={19} /></Link>
				</div>
			</header>

			<div role='group' aria-label='收发方式' className='mt-7 mb-6 grid w-full grid-cols-2 rounded-2xl bg-brand/10 p-1 sm:mt-8 sm:w-80'>
				{(['send', 'receive'] as const).map(view => (
					<button key={view} type='button' disabled={busy} aria-pressed={direction === view} onClick={() => { setDirection(view); setStatus('') }} className={'flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ' + (direction === view ? 'bg-article text-brand shadow-sm' : 'text-secondary hover:text-brand')}>
						{view === 'send' ? <ArrowUp size={19} /> : <ArrowDown size={19} />}{view === 'send' ? '发送' : '接收'}
					</button>
				))}
			</div>

			<div aria-busy={busy}>{direction === 'send' ? sendSection : receiveSection}</div>

			{status && (
				<div className='mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand/5 px-4 py-3 text-sm'>
					<p role='status' className='text-secondary min-w-0 break-words'>{status}</p>
					{busy && (
						<button type='button' onClick={() => {
							setStatus('正在取消传输...')
							activeTransfer.current?.abort()
						}} className={secondaryButtonClass}><X size={14} />取消传输</button>
					)}
				</div>
			)}
		</div>
	)

	const returnToRelay = () => {
		setMode('relay')
		window.history.replaceState(null, '', '/t')
	}

	if (mode !== 'lan') return relayView
	return (
		<>
			{relayView}
			<LanTransferTool onSwitchRelay={returnToRelay} onLeaveSession={returnToRelay} />
		</>
	)
}
