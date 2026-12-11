'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import Logo from '@/components/Logo';
import { useLanguageStore } from '@/lib/store/useLanguageStore';
import { SwingingLightPullCord } from './SwingingLightPullCord';

export function HomeNavbar() {
  const pathname = usePathname();
  const { t } = useLanguageStore();
  const getActiveTab = (): 'home' | 'docs' => {
    if (pathname.startsWith('/docs')) return 'docs';
    return 'home';
  };
  const [selectedTab, setSelectedTab] = useState<'home' | 'docs'>(getActiveTab);

  // Synchronize when route changes (adjust state during render, no effect)
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setSelectedTab(getActiveTab());
  }

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 h-16 bg-card/85 backdrop-blur-xl border-b border-border transition-colors">
      <div className="max-w-7xl mx-auto h-full px-6 sm:px-8 flex items-center justify-between relative">
        {/* Left: Logo */}
        <Link href="/" className="flex items-center gap-2 group shrink-0">
          <Logo size={32} showText={true} />
        </Link>

        {/* Center: Clean Text-Only Pill Nav */}
        <div className="hidden md:flex items-center absolute left-1/2 -translate-x-1/2 bg-background/90 border border-border rounded-full p-1">
          <Link
            href="/"
            onClick={() => setSelectedTab('home')}
            className={clsx(
              'relative px-5 py-1.5 rounded-full text-xs font-medium transition-colors duration-200 select-none',
              selectedTab === 'home'
                ? 'text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {selectedTab === 'home' && (
              <motion.div
                layoutId="nav-pill-active"
                className="absolute inset-0 bg-primary rounded-full"
                transition={{
                  type: 'spring',
                  stiffness: 420,
                  damping: 32,
                }}
              />
            )}
            <span className="relative z-10">{t.nav.home}</span>
          </Link>

          <Link
            href="/docs"
            onClick={() => setSelectedTab('docs')}
            className={clsx(
              'relative px-5 py-1.5 rounded-full text-xs font-medium transition-colors duration-200 select-none',
              selectedTab === 'docs'
                ? 'text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {selectedTab === 'docs' && (
              <motion.div
                layoutId="nav-pill-active"
                className="absolute inset-0 bg-primary rounded-full"
                transition={{
                  type: 'spring',
                  stiffness: 420,
                  damping: 32,
                }}
              />
            )}
            <span className="relative z-10">{t.nav.docs}</span>
          </Link>
        </div>

        {/* Right: Light Pull Cord & Sign In */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="pt-0.5 px-1 flex items-center justify-center">
            <SwingingLightPullCord />
          </div>

          <Link
            href="/login"
            className="flex h-8 items-center justify-center px-4 rounded-full bg-foreground hover:bg-foreground/90 text-xs font-semibold text-background transition-all active:scale-[0.98]"
          >
            {t.nav.login}
          </Link>
        </div>
      </div>
    </nav>
  );
}
