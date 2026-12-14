import cardStyles from '@/config/card-styles.json'
import ArtCard from './art-card'
import ArticleCard from './aritcle-card'
import HiCard from './hi-card'
import SocialButtons from './social-buttons'
import LikePosition from './like-position'
import DesktopCards from './desktop-cards'

export default function Home() {
	return (
		<div className='max-sm:flex max-sm:flex-col max-sm:items-center max-sm:gap-6 max-sm:pt-28 max-sm:pb-20'>
			{cardStyles.artCard?.enabled !== false && <ArtCard />}
			{cardStyles.hiCard?.enabled !== false && <HiCard />}
			{cardStyles.socialButtons?.enabled !== false && <SocialButtons />}
			{cardStyles.articleCard?.enabled !== false && <ArticleCard />}
			{cardStyles.likePosition?.enabled !== false && <LikePosition />}
			<DesktopCards />
		</div>
	)
}
