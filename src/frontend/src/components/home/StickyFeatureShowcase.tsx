'use client';

import { useRef, useState } from 'react';
import { motion, AnimatePresence, useScroll, useMotionValueEvent } from 'framer-motion';
import clsx from 'clsx';
import Image from 'next/image';
import LottiePlayer from '@/components/LottiePlayer';
import Anamorphic3DMeeting from './Anamorphic3DMeeting';
import animDataAdv1 from '@/public/images/Person writing credentials.json';
import animDataAdv2 from '@/public/images/Person2.json';
import animDataAdv3 from '@/public/images/Champion.json';
import { useLanguageStore } from '@/lib/store/useLanguageStore';

const ADV_ANIMATIONS = [null, animDataAdv1, animDataAdv2, animDataAdv3];

// Scatter & Assemble animation variants
const scatterVariants = {
  hidden: (custom: { x: number; y: number; r: number; delay?: number }) => ({
    opacity: 0,
    x: custom.x,
    y: custom.y,
    rotate: custom.r,
    scale: 0.8,
    filter: 'blur(6px)',
  }),
  visible: (custom: { x: number; y: number; r: number; delay?: number }) => ({
    opacity: 1,
    x: 0,
    y: 0,
    rotate: 0,
    scale: 1,
    filter: 'blur(0px)',
    transition: {
      type: 'spring' as const,
      stiffness: 75,
      damping: 14,
      mass: 0.9,
      delay: custom?.delay || 0,
    },
  }),
  exit: (custom: { x: number; y: number; r: number }) => ({
    opacity: 0,
    x: custom.x * -0.5,
    y: custom.y * -0.5,
    rotate: custom.r * -0.5,
    scale: 0.8,
    filter: 'blur(6px)',
    transition: { duration: 0.35, ease: 'anticipate' as const },
  }),
};

export function StickyFeatureShowcase() {
  const { t } = useLanguageStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const ADVANTAGES = [
    {
      prefix: t.landing.layer1Title,
      title: t.landing.layer1Title,
      description: t.landing.layer1Desc,
      tag: 'Data Sovereignty',
      tagColor:
        'bg-blue-100 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900',
    },
    {
      prefix: t.landing.layer2Title,
      title: t.landing.layer2Title,
      description: t.landing.layer2Desc,
      tag: 'Zero-touch Pipeline',
      tagColor:
        'bg-cyan-100 dark:bg-cyan-950/40 text-cyan-600 dark:text-cyan-400 border-cyan-200 dark:border-cyan-900',
    },
    {
      prefix: t.landing.layer3Title,
      title: t.landing.layer3Title,
      description: t.landing.layer3Desc,
      tag: 'Process Gate & Local AI',
      tagColor:
        'bg-amber-100 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-900',
    },
  ];

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end end'],
  });

  useMotionValueEvent(scrollYProgress, 'change', (latest) => {
    if (latest < 0.25) setActiveIndex(0);
    else if (latest < 0.5) setActiveIndex(1);
    else if (latest < 0.75) setActiveIndex(2);
    else setActiveIndex(3);
  });

  return (
    <section
      ref={containerRef}
      className="relative h-[380vh] bg-background overflow-clip transition-colors"
    >
      <div className="sticky top-0 h-dvh w-full flex items-center justify-center p-6 z-10 overflow-hidden">
        <div className="container mx-auto w-full max-w-[1060px] h-full max-h-[620px] flex relative z-10">
          <div className="flex-1 relative h-full">
            <AnimatePresence mode="wait">
              {activeIndex === 0 && (
                <motion.div
                  key="slide-0"
                  className="absolute inset-0 flex items-center justify-center p-2"
                >
                  {/* Full Open 3D Anamorphic Meeting Stage (No Box Container) */}
                  <motion.div
                    custom={{ x: 0, y: -20, r: 0, delay: 0 }}
                    variants={scatterVariants}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="w-full h-full relative overflow-visible flex items-center justify-center will-change-transform"
                  >
                    <Anamorphic3DMeeting />
                  </motion.div>
                </motion.div>
              )}

              {/* === SLIDES 1, 2, 3: ADVANTAGES === */}
              {[1, 2, 3].includes(activeIndex) && (
                <motion.div
                  key={`slide-adv-${activeIndex}`}
                  className="absolute inset-0 flex flex-col p-4 items-center justify-center"
                >
                  {/* Decorative big background text */}
                  <motion.div
                    custom={{ x: 0, y: -200, r: 0 }}
                    variants={scatterVariants}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="absolute top-10 left-1/2 -translate-x-1/2 text-center w-full px-10"
                  >
                    <h2 className="text-3xl md:text-4xl font-bold text-foreground tracking-tight leading-tight mb-2">
                      {t.landing.protocolSectionTitle}
                    </h2>
                    <p className="text-sm text-muted-foreground max-w-xl mx-auto">
                      {t.landing.protocolSectionSubtitle}
                    </p>
                  </motion.div>

                  <div className="w-full max-w-[980px] flex flex-col md:flex-row items-center gap-12 mt-20 relative z-10">
                    {/* Left: Lottie Animation */}
                    <motion.div
                      custom={{ x: -300, y: 0, r: -8 }}
                      variants={scatterVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="w-full md:w-1/2 relative flex items-center justify-center"
                    >
                      <div className="relative z-10 w-full bg-card rounded-3xl border border-border p-10 flex items-center justify-center">
                        <div className="w-[260px] h-[260px] flex items-center justify-center">
                          <LottiePlayer
                            animationData={ADV_ANIMATIONS[activeIndex]}
                            loop={true}
                            className="w-full h-full"
                          />
                        </div>
                      </div>
                    </motion.div>

                    {/* Right: Clean Typography */}
                    <motion.div
                      custom={{ x: 300, y: 0, r: 8 }}
                      variants={scatterVariants}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="w-full md:w-1/2 flex flex-col justify-center"
                    >
                      <span className="text-xs font-mono font-medium text-primary mb-3">
                        {ADVANTAGES[activeIndex - 1].tag}
                      </span>

                      <h3 className="text-3xl font-bold text-foreground mb-4 leading-tight tracking-tight">
                        {ADVANTAGES[activeIndex - 1].title}
                      </h3>

                      <p className="text-sm text-muted-foreground leading-relaxed mb-6 max-w-[55ch]">
                        {ADVANTAGES[activeIndex - 1].description}
                      </p>

                      <span className="text-xs font-medium text-muted-foreground">
                        {t.landing.uptimeBadge}
                      </span>
                    </motion.div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
