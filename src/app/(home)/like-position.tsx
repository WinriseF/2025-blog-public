'use client'

import LikeButton from '@/components/like-button'
import { ANIMATION_DELAY, CARD_SPACING } from '@/consts'
import { homePosition } from '@/lib/home-position'
import cardStyles from '@/config/card-styles.json'

export default function LikePosition() {
	const styles = cardStyles.likePosition
	const hiCardStyles = cardStyles.hiCard
	const socialButtonsStyles = cardStyles.socialButtons
	const musicCardStyles = cardStyles.musicCard
	const shareCardStyles = cardStyles.shareCard

	const position = homePosition(
		styles,
		hiCardStyles.width / 2 - socialButtonsStyles.width + shareCardStyles.width + CARD_SPACING,
		hiCardStyles.height / 2 + CARD_SPACING + socialButtonsStyles.height + CARD_SPACING + musicCardStyles.height + CARD_SPACING
	)

	return (
		<div className='absolute max-sm:static' style={position}>
			<LikeButton delay={cardStyles.shareCard.order * ANIMATION_DELAY * 1000} />
		</div>
	)
}
