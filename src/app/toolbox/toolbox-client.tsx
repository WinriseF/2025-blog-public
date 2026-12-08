'use client'

import Link from 'next/link'
import { PageViewCount } from '@/components/page-view-count'
import { ArrowUpRight, Banknote, Database, DraftingCompass, FileArchive, FileJson2, FileText, GitCompareArrows, ImageIcon, KeyRound, Ruler, ScanFace, ScanText, Send } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { INIT_DELAY } from '@/consts'

const tools = [
	{
		href: '/t',
		label: '快传',
		desc: '公网中转 / 局域网互传',
		tone: 'from-sky-400/20 via-emerald-300/10 to-transparent',
		icon: Send
	},
	{
		href: '/toolbox/compress',
		label: '媒体压缩',
		desc: '图片 / 视频本地压缩',
		tone: 'from-teal-400/20 via-cyan-300/10 to-transparent',
		icon: ImageIcon
	},
	{
		href: '/toolbox/zip',
		label: '压缩包工具',
		desc: '本地 ZIP 打包 / 解压',
		tone: 'from-amber-400/20 via-orange-300/10 to-transparent',
		icon: FileArchive
	},
	{
		href: '/toolbox/markdown',
		label: 'Markdown 查看器',
		desc: '本地预览 .md 文件',
		tone: 'from-amber-300/20 via-lime-200/10 to-transparent',
		icon: FileText
	},
	{
		href: '/toolbox/face-mask',
		label: '图片打码与标注',
		desc: '遮挡敏感区域，添加箭头、文字或裁剪图片',
		tone: 'from-rose-300/25 via-pink-200/10 to-transparent',
		icon: ScanFace
	},
	{
		href: '/toolbox/ocr',
		label: '文本提取',
		desc: '图片 / PDF 转可编辑文字',
		tone: 'from-cyan-400/20 via-amber-200/10 to-transparent',
		icon: ScanText
	},
	{
		href: '/toolbox/password',
		label: '随机密码',
		desc: '字符 / 口令 / PIN',
		tone: 'from-violet-400/25 via-cyan-300/10 to-transparent',
		icon: KeyRound
	},
	{
		href: '/toolbox/version-control',
		label: '版本控制器',
		desc: '只读 Git / SVN 历史与差异工作台',
		tone: 'from-emerald-400/25 via-sky-300/10 to-transparent',
		icon: GitCompareArrows
	},
	{
		href: '/toolbox/codex-session',
		label: 'Codex 对话解析器',
		desc: '本地解析GPT Session',
		tone: 'from-sky-400/25 via-violet-300/10 to-transparent',
		icon: FileJson2
	},
	{
		href: '/toolbox/database',
		label: '数据库查看器',
		desc: '浏览表结构 / 查询数据',
		tone: 'from-sky-400/20 via-teal-300/10 to-transparent',
		icon: Database
	},
	{
		href: '/toolbox/currency',
		label: '汇率换算',
		desc: '常用货币换算',
		tone: 'from-emerald-400/20 via-teal-300/10 to-transparent',
		icon: Banknote
	},
	{
		href: '/toolbox/ruler',
		label: '屏幕尺子',
		desc: '实物校准 / 毫米刻度 / 双点测量',
		tone: 'from-emerald-400/20 via-amber-200/10 to-transparent',
		icon: Ruler
	},
	{
		href: '/toolbox/protractor',
		label: '量角器',
		desc: '桌面悬浮测角 / 相机取景',
		tone: 'from-cyan-400/20 via-amber-200/10 to-transparent',
		icon: DraftingCompass
	}
]

export function ToolboxClient() {
	const shouldReduceMotion = useReducedMotion()

	return (
		<main className='mx-auto max-w-[1180px] px-6 pt-28 pb-12 text-sm max-sm:px-4 max-sm:pt-24'>
			<motion.header
				initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
				animate={{ opacity: 1, y: 0 }}
				transition={{ delay: INIT_DELAY }}
				className='max-w-2xl'>
				<p className='text-secondary text-xs tracking-[0.22em] uppercase'>Toolbox</p>
				<h1 className='text-primary mt-2 text-3xl font-semibold tracking-normal max-sm:text-2xl'>客户端工具箱</h1>
				<PageViewCount scope='toolbox' />
			</motion.header>

			<section className='mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4'>
				{tools.map(({ href, label, desc, tone, icon: Icon }, index) => (
					<motion.div
						key={href}
						initial={shouldReduceMotion ? false : { opacity: 0, y: 18 }}
						animate={{ opacity: 1, y: 0 }}
						whileTap={shouldReduceMotion ? undefined : { scale: 0.985 }}
						transition={{ delay: INIT_DELAY + index * 0.06 }}>
						<Link
							href={href}
							className='group border-border bg-article hover:border-brand/45 relative flex min-h-[170px] flex-col overflow-hidden rounded-lg border p-5 shadow-[0_18px_60px_-42px_var(--color-primary)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_70px_-46px_var(--color-brand)]'>
							<span className={`pointer-events-none absolute inset-x-0 top-0 h-28 bg-linear-to-br ${tone}`} />
							<span className='via-border pointer-events-none absolute inset-x-5 top-16 h-px bg-linear-to-r from-transparent to-transparent' />
							<span className='relative flex items-start justify-between gap-4'>
								<span className='border-brand/25 bg-brand/5 text-brand group-hover:border-brand/55 group-hover:bg-brand/10 group-hover:text-brand flex size-12 items-center justify-center rounded-lg border transition duration-300'>
									<Icon size={22} />
								</span>
								<span className='text-secondary group-hover:text-primary border-border bg-background/40 flex size-9 items-center justify-center rounded-full border transition'>
									<ArrowUpRight size={16} />
								</span>
							</span>
							<span className='relative mt-7 block text-lg font-semibold'>{label}</span>
							<span className='text-secondary relative mt-2 block text-sm'>{desc}</span>
						</Link>
					</motion.div>
				))}
			</section>
		</main>
	)
}
