'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store/useAuthStore';

export default function CalendarRedirectPage() {
  const router = useRouter();
  const { user, token } = useAuthStore();

  useEffect(() => {
    if (!token) {
      router.replace('/login');
      return;
    }
    const role = user?.role;
    if (role === 'MANAGER') {
      router.replace('/manager?tab=meetings&view=calendar');
    } else if (role === 'OWNER' || role === 'ADMIN') {
      router.replace('/admin');
    } else {
      router.replace('/member?tab=meetings&view=calendar');
    }
  }, [user, token, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-3">
        <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-muted-foreground font-medium">
          Đang chuyển tiếp tới lịch trình...
        </p>
      </div>
    </div>
  );
}
