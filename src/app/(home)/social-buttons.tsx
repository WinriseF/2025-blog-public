'use client'

import { homePosition } from '@/lib/home-position'
import GithubSVG from '@/svgs/github.svg'
import Link from 'next/link'
import { ANIMATION_DELAY, CARD_SPACING } from '@/consts'
import cardStyles from '@/config/card-styles.json'
import siteContent from '@/config/site-content.json'
import JuejinSVG from '@/svgs/juejin.svg'
import EmailSVG from '@/svgs/email.svg'
import { motion } from 'motion/react'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { StackMark } from '@/app/home/stack-mark'
import { ToolboxMark } from './toolbox-mark'

type SocialButtonType = 'github' | 'juejin' | 'email' | 'link'
const STACK_ENTRY_WIDTH = 64
const TOOLBOX_ENTRY_WIDTH = 64

interface SocialButtonConfig {
	id: string
	type: SocialButtonType
	value: string
	label?: string
	order: number
}

const sortedButtons = (siteContent.socialButtons as SocialButtonConfig[]).toSorted((a, b) => a.order - b.order)

export default function SocialButtons() {
	const styles = cardStyles.socialButtons
	const hiCardStyles = cardStyles.hiCard
	const width = styles.width + STACK_ENTRY_WIDTH + TOOLBOX_ENTRY_WIDTH
	const position = homePosition(styles, hiCardStyles.width / 2 - width, hiCardStyles.height / 2 + CARD_SPACING)

	const buttonMotion = (index: number) => ({
		style: { animationDelay: `${(styles.order - 1 + index) * ANIMATION_DELAY}s` },
		whileHover: { scale: 1.05 },
		whileTap: { scale: 0.95 }
	})

	const renderButton = (button: SocialButtonConfig, index: number) => {
		const commonProps = buttonMotion(index)
		switch (button.type) {
			case 'github':
				return (
					<motion.a
						key={button.id}
						href={button.value}
						target='_blank'
						{...commonProps}
						className='card-enter font-averia flex items-center gap-2 rounded-xl border bg-[#070707] px-3 py-2 text-xl text-white'
						style={{ ...commonProps.style, boxShadow: ' inset 0 0 12px rgba(255, 255, 255, 0.4)' }}>
						<GithubSVG />
						{button.label || 'Github'}
					</motion.a>
				)

			case 'juejin':
				return (
					<motion.a
						key={button.id}
						href={button.value}
						target='_blank'
						{...commonProps}
						className='card-enter card relative flex items-center gap-2 rounded-xl px-3 py-2.5 font-medium whitespace-nowrap'>
						<JuejinSVG className='h-6 w-6' />
						{button.label || '稀土掘金'}
					</motion.a>
				)

			case 'email':
				return (
					<motion.button
						key={button.id}
						onClick={() => void copyToClipboard(button.value, '邮箱已复制到剪贴板')}
						{...commonProps}
						className='card-enter card btn relative rounded-xl p-1.5'>
						<EmailSVG />
					</motion.button>
				)

			case 'link':
				return (
					<motion.a
						key={button.id}
						href={button.value}
						target='_blank'
						{...commonProps}
						className='card-enter card relative flex items-center gap-2 rounded-xl px-3 py-2.5 font-medium whitespace-nowrap'>
						{button.label || button.value}
					</motion.a>
				)

			default:
				return null
		}
	}

	return (
		<div className='absolute max-sm:static' style={position}>
			<div
				className='absolute top-0 left-0 flex flex-row-reverse items-center gap-3 max-sm:static max-sm:max-w-[calc(100vw-2rem)] max-sm:flex-wrap max-sm:justify-center'
				style={{ width }}>
				{sortedButtons.map(renderButton)}
				<motion.div className='card-enter' {...buttonMotion(sortedButtons.length)}>
					<Link
						href='/home'
						aria-label='打开墨栈登录页'
						title='墨栈'
						className='card relative flex h-12 w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-xl p-0'>
						<StackMark size={36} className='text-brand drop-shadow-[0_0_10px_var(--color-brand)]' />
					</Link>
				</motion.div>
				<motion.div className='card-enter' {...buttonMotion(sortedButtons.length)}>
					<Link
						href='/toolbox'
						aria-label='打开工具箱'
						title='工具箱'
						className='card group relative flex h-12 w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-xl p-0'>
						<ToolboxMark />
					</Link>
				</motion.div>
			</div>
		</div>
	)
}
