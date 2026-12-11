import Sidebar from '@/components/docs/Sidebar';
import { HomeNavbar } from '@/components/home/HomeNavbar';
import DocToc from '@/components/docs/DocToc';

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col selection:bg-primary/15 selection:text-primary transition-colors">
      <HomeNavbar />

      {/* Main 3-column container */}
      <div className="flex-1 w-full max-w-[1600px] mx-auto pt-16 flex">
        {/* 1. Left Sidebar: Documentation Navigation (Mục lục tài liệu) */}
        <Sidebar />

        {/* 2. Center Content: Main Document (Nội dung tài liệu) */}
        <main className="flex-1 min-w-0 bg-card border-r border-border min-h-[calc(100dvh-4rem)] flex flex-col transition-colors">
          <div className="w-full max-w-4xl px-6 sm:px-10 lg:px-12 py-8 lg:py-10 flex-1">
            {children}
          </div>
        </main>

        {/* 3. Right Sidebar: In-Page Table of Contents (Mục lục trên trang này) */}
        <DocToc />
      </div>
    </div>
  );
}
