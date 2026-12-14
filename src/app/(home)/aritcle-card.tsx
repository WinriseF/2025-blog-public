import Card from '@/components/card'
import { homePosition } from '@/lib/home-position'
import posts from '../../../public/blogs/index.json'
import cardStyles from '@/config/card-styles.json'
import { CARD_SPACING } from '@/consts'
import dayjs from 'dayjs'
import Link from 'next/link'
import { getBlogCover } from '@/lib/blog-cover'
import { OptimizedImage } from '@/components/optimized-image'

export default function ArticleCard() {
	const blog = posts.reduce((latest, post) => (post.date > latest.date ? post : latest), posts[0])
	const styles = cardStyles.articleCard
	const hiCardStyles = cardStyles.hiCard
	const socialButtonsStyles = cardStyles.socialButtons

	const position = homePosition(
		styles,
		hiCardStyles.width / 2 - socialButtonsStyles.width - CARD_SPACING - styles.width,
		hiCardStyles.height / 2 + CARD_SPACING
	)

	return (
		<Card order={styles.order} width={styles.width} height={styles.height} position={position} className='space-y-2 max-sm:static'>
			<h2 className='text-secondary text-sm'>最新文章</h2>

			{blog ? (
				<Link href={`/blog/${blog.slug}`} className='flex transition-opacity hover:opacity-80'>
					<OptimizedImage
						src={getBlogCover(blog.cover)}
						alt='cover'
						width={48}
						height={48}
						className='mr-3 h-12 w-12 shrink-0 rounded-xl border object-cover'
					/>
					<div className='flex-1'>
						<h3 className='line-clamp-1 text-sm font-medium'>{blog.title || blog.slug}</h3>
						{blog.summary && <p className='text-secondary mt-1 line-clamp-3 text-xs'>{blog.summary}</p>}
						<p className='text-secondary mt-3 text-xs'>{dayjs(blog.date).format('YYYY/M/D')}</p>
					</div>
				</Link>
			) : (
				<div className='flex h-[60px] items-center justify-center'>
					<span className='text-secondary text-xs'>暂无文章</span>
				</div>
			)}
		</Card>
	)
}
