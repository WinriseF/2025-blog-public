import type { SelectMenuOption } from '@/components/ui/select-menu'
import { IMAGE_FORMAT_META } from '@/lib/image-compress/sniff'
import type { ImageCompressionOptions, ImageFormat, ImageOutputMode } from '@/lib/image-compress/types'
import { CompressionField, imagePresets } from './compression-controls'

const formats = Object.keys(IMAGE_FORMAT_META) as ImageFormat[]
export const imageAccept = [...Object.values(IMAGE_FORMAT_META).flatMap(({ mime, extension }) => [mime, '.' + extension]), '.jpeg'].join(',')
export const imageHint = formats.map(format => IMAGE_FORMAT_META[format].label).join(' · ')

const OUTPUTS: readonly SelectMenuOption<ImageOutputMode>[] = [
	{ value: 'keep', label: '保持原格式' },
	{ value: 'auto', label: '自动选择' },
	...formats.map(value => ({ value, label: IMAGE_FORMAT_META[value].label }))
]

const COMPATIBILITY: readonly SelectMenuOption<ImageCompressionOptions['compatibility']>[] = [
	{ value: 'compatible', label: '优先兼容与速度' },
	{ value: 'smallest', label: '优先最小体积' }
]

export function ImageOptions({
	value,
	disabled,
	onChange
}: {
	value: ImageCompressionOptions
	disabled: boolean
	onChange: (next: ImageCompressionOptions) => void
}) {
	const update = (patch: Partial<ImageCompressionOptions>) => onChange({ ...value, ...patch })
	const extra = value.output === 'auto' || value.output === 'jpeg'
	return (
		<section className='space-y-3'>
			<div className={`grid gap-3 sm:gap-4 ${extra ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} min-[370px]:max-sm:grid-cols-2`}>
				<CompressionField
					title='压缩方案'
					ariaLabel='图片压缩方案'
					options={imagePresets}
					value={value.preset}
					disabled={disabled}
					onChange={preset => update({ preset })}
				/>
				<CompressionField
					title='输出格式'
					ariaLabel='选择图片输出格式'
					options={OUTPUTS}
					value={value.output}
					disabled={disabled}
					onChange={output => update({ output })}
					hint={value.output === 'png' ? '优先尝试有损调色板压缩，原 PNG 也可无损优化。' : undefined}
				/>
				{value.output === 'auto' && (
					<div className='max-sm:col-span-full'>
						<CompressionField
							title='自动策略'
							ariaLabel='选择自动格式策略'
							options={COMPATIBILITY}
							value={value.compatibility}
							disabled={disabled}
							onChange={compatibility => update({ compatibility })}
						/>
					</div>
				)}
				{value.output === 'jpeg' && (
					<label className='text-primary font-medium max-sm:col-span-full'>
						透明背景填充
						<span className='border-border bg-article mt-1.5 flex h-11 items-center gap-3 rounded-lg border px-3'>
							<input
								type='color'
								value={value.jpegBackground}
								disabled={disabled}
								onChange={event => update({ jpegBackground: event.target.value })}
								className='size-7 cursor-pointer border-0 bg-transparent p-0'
							/>
							<span className='text-secondary font-mono text-xs'>{value.jpegBackground}</span>
						</span>
					</label>
				)}
			</div>
			{value.output !== 'jpeg' && (
				<label className='flex min-h-10 cursor-pointer items-center gap-2.5'>
					<input
						type='checkbox'
						checked={value.stripMetadata}
						disabled={disabled}
						onChange={event => update({ stripMetadata: event.target.checked })}
						className='accent-brand size-4 shrink-0'
					/>
					<span className='flex flex-wrap items-baseline gap-x-3 gap-y-1'>
						<span className='text-primary font-medium'>移除拍摄信息</span>
						<span className='text-secondary text-xs'>清除拍摄时间、设备和定位等信息，文件可能略大。</span>
					</span>
				</label>
			)}
		</section>
	)
}
