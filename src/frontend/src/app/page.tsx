import { HomeNavbar } from '@/components/home/HomeNavbar';
import { HeroSection } from '@/components/home/HeroSection';
import { StickyFeatureShowcase } from '@/components/home/StickyFeatureShowcase';
import { ChatAssistantFooter } from '@/components/home/ChatAssistantFooter';
import { PageFlipWrapper } from '@/components/home/PageFlipWrapper';
import { WholePageFlipWidget } from '@/components/home/WholePageFlipWidget';

export default function HomePage() {
  return (
    <PageFlipWrapper pageType="home">
      <div className="min-h-dvh bg-background text-foreground selection:bg-primary selection:text-primary-foreground transition-colors">
        <HomeNavbar />

        {/* 3D Whole Page Flip widget on the right screen edge (hidden until hover) */}
        <WholePageFlipWidget />

        <main id="main-content">
          <HeroSection />
          <StickyFeatureShowcase />
        </main>
        <ChatAssistantFooter />
      </div>
    </PageFlipWrapper>
  );
}
