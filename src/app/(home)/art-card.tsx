import Card from '@/components/card'
import { homePosition } from '@/lib/home-position'
import cardStyles from '@/config/card-styles.json'
import siteContent from '@/config/site-content.json'
import { CARD_SPACING } from '@/consts'
import Link from 'next/link'
import { getAssetUrl } from '@/lib/asset-url'
import { OptimizedImage } from '@/components/optimized-image'

export default function ArtCard() {
	const styles = cardStyles.artCard
	const hiCardStyles = cardStyles.hiCard

	const position = homePosition(styles, -styles.width / 2, -hiCardStyles.height / 2 - styles.height - CARD_SPACING)

	const artImages = siteContent.artImages ?? []
	const currentId = siteContent.currentArtImageId
	const currentArt = (currentId ? artImages.find(item => item.id === currentId) : undefined) ?? artImages[0]
	const artUrl = getAssetUrl(currentArt?.url || '/images/art/74c41a55ffa3f0d4.webp')

	return (
		<Card className='p-2 max-sm:static max-sm:translate-0' order={styles.order} width={styles.width} height={styles.height} position={position}>
			<Link href='/pictures' prefetch={false} className='relative block h-full w-full'>
				<OptimizedImage loading='eager' fetchPriority='high' src={artUrl} alt='wall art' fill className='rounded-[32px] object-cover' />
			</Link>
		</Card>
	)
}
