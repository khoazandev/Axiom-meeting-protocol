'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import LottiePlayer from '@/components/LottiePlayer';
import animationData from '@/public/images/Monday Ahed.json';
import { AxiomIcon } from '@/components/AxiomLogo';
import { FlagLanguageSwitcher } from './FlagLanguageSwitcher';
import { useLanguageStore } from '@/lib/store/useLanguageStore';

export function HeroSection() {
  const { t } = useLanguageStore();

  return (
    <section className="relative pt-28 pb-0 overflow-visible bg-background transition-colors">
      <div className="container mx-auto px-6 relative z-10 flex flex-col items-center max-w-4xl">
        {/* Language Selection */}
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="mb-6 flex items-center justify-center"
        >
          <FlagLanguageSwitcher />
        </motion.div>

        {/* Display Headline */}
        <motion.h1
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08 }}
          className="text-center text-4xl md:text-[54px] font-bold text-foreground leading-[1.1] tracking-tight mb-5"
        >
          {t.landing.heroTitle1}
          <br />
          {t.landing.heroTitle2}
        </motion.h1>

        {/* Concise Description (Constrained Measure) */}
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.16 }}
          className="text-center text-[15px] text-muted-foreground max-w-[60ch] mb-9 leading-relaxed"
        >
          {t.landing.heroDescription}
        </motion.p>

        {/* Focused CTA Hierarchy */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.22 }}
          className="flex flex-wrap items-center justify-center gap-3 mb-10 z-20"
        >
          <Link
            href="/member"
            className="flex items-center h-11 px-6 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold transition-all active:scale-[0.98]"
          >
            {t.landing.enterRoomBtn}
          </Link>
          <Link
            href="/docs"
            className="flex items-center h-11 px-5 rounded-xl border border-border text-sm font-medium text-foreground bg-card hover:bg-muted transition-colors"
          >
            {t.landing.docsBtn}
          </Link>
          <a
            href="https://github.com/khoazandev/Axiom-meeting-protocol"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center h-11 px-4 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            {t.landing.githubBtn}
          </a>
        </motion.div>

        {/* Clean Central Visual (No Cluttered Floating Icons) */}
        <div className="relative w-full h-[290px] flex justify-center mt-2">
          <div className="relative z-10 w-[260px] flex items-end justify-center pb-4">
            <LottiePlayer
              animationData={animationData}
              loop={true}
              className="w-[240px] h-auto max-h-[240px]"
            />
          </div>
        </div>
      </div>

      {/* ── Clean Workspace Preview Frame ── */}
      <div className="relative z-20 mx-auto max-w-[1060px] -mt-8 px-6">
        <div className="bg-card rounded-t-3xl border border-border overflow-hidden min-h-[360px] shadow-sm">
          <div className="flex items-center border-b border-border h-14 px-6 justify-between">
            <div className="flex items-center gap-2">
              <AxiomIcon size={18} />
              <span className="font-semibold text-sm text-foreground">Axiom</span>
            </div>
            <div className="text-xs text-muted-foreground">{t.landing.searchMeetingMockup}</div>
          </div>

          <div className="flex h-[310px]">
            <div className="hidden sm:flex w-[220px] border-r border-border flex-col p-4 gap-2">
              <div className="px-3.5 py-2.5 bg-muted rounded-xl text-xs font-semibold text-foreground">
                {t.landing.manageMeetingsMockup}
              </div>
              <div className="flex items-center justify-between px-3.5 py-2 text-xs text-muted-foreground">
                <span>{t.landing.allMeetingsMockup}</span>
                <span className="font-mono text-[11px]">12</span>
              </div>
            </div>

            <div className="flex-1 p-7 bg-background/50">
              <div className="flex gap-8 text-xs pb-4 border-b border-border">
                <span className="text-muted-foreground font-medium">
                  {t.landing.allMeetingsMockup}
                </span>
                <span className="text-foreground font-semibold border-b-2 border-primary pb-4 -mb-[17px]">
                  {t.landing.myMeetingsMockup}
                </span>
                <span className="text-muted-foreground font-medium">
                  {t.landing.workspacesMockup}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-6">
                <div className="h-[170px] bg-card border border-border rounded-2xl p-5 flex flex-col justify-between">
                  <div className="w-10 h-10 bg-muted rounded-xl" />
                  <div className="space-y-2">
                    <div className="h-3.5 bg-muted rounded w-28" />
                    <div className="h-2.5 bg-muted/70 rounded w-16" />
                  </div>
                </div>
                <div className="h-[170px] bg-card border border-border rounded-2xl p-5 flex flex-col justify-between">
                  <div className="w-10 h-10 bg-muted rounded-xl" />
                  <div className="space-y-2">
                    <div className="h-3.5 bg-muted rounded w-32" />
                    <div className="h-2.5 bg-muted/70 rounded w-20" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
