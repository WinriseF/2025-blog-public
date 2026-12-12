'use client'

import { useState } from 'react'
import { FileArchive, FileVideo, Image as ImageIcon } from 'lucide-react'
import { SelectMenu } from '@/components/ui/select-menu'
import { ImageCompressPanel } from './image-compress-panel'
import { VideoCompressPanel } from './video-compress-panel'
import { OfficeCompressPanel } from './office-compress-panel'

const modes = [
	{ value: 'image', label: '图片压缩', icon: ImageIcon },
	{ value: 'video', label: '视频压缩', icon: FileVideo },
	{ value: 'office', label: 'Office 压缩', icon: FileArchive }
] as const

export function MediaCompressTool() {
	const [mode, setMode] = useState<(typeof modes)[number]['value']>('image')
	const Icon = modes.find(item => item.value === mode)!.icon

	return (
		<>
			<header className='mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-5'>
				<h1 className='text-primary text-xl font-semibold sm:text-2xl'>媒体压缩</h1>
				<SelectMenu ariaLabel='压缩类型' value={mode} options={modes} onChange={setMode} className='w-40' leading={<Icon size={17} className='text-brand' />} />
			</header>
			{/* Keep jobs and selected settings alive when switching modes. */}
			<div hidden={mode !== 'image'}>
				<ImageCompressPanel active={mode === 'image'} />
			</div>
			<div hidden={mode !== 'video'}>
				<VideoCompressPanel />
			</div>
			<div hidden={mode !== 'office'}>
				<OfficeCompressPanel />
			</div>
		</>
	)
}
