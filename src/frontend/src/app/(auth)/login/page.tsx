'use client';

import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { authApi, organizationApi } from '@/lib/api';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { useLanguageStore } from '@/lib/store/useLanguageStore';
import Logo from '@/components/Logo';
import AuthLivelyStage from '@/components/auth/AuthLivelyStage';
import { useThemeStore } from '@/lib/store/useThemeStore';
import { Sun, Moon } from 'lucide-react';

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setAuth = useAuthStore((state) => state.setAuth);
  const { t } = useLanguageStore();
  const { theme, setTheme } = useThemeStore();

  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [magicLoginProcessing, setMagicLoginProcessing] = useState(false);

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  // Check 1-click magic login token from Gmail
  useEffect(() => {
    const magicToken = searchParams.get('magic_token');
    const emailParam = searchParams.get('email');

    if (magicToken) {
      async function executeMagicLogin() {
        await Promise.resolve();
        try {
          setMagicLoginProcessing(true);
          setError(null);
          const tokens = await authApi.magicLogin(magicToken!, emailParam || undefined);
          useAuthStore.setState({ token: tokens.access_token });
          const user = await authApi.me();
          const organizations = await organizationApi.list();
          setAuth(user, tokens.access_token, organizations, organizations[0] || null);

          const role = (user.role ?? '').toUpperCase();
          if (role === 'OWNER' || role === 'ADMIN') {
            router.push('/admin');
          } else if (role === 'MANAGER') {
            router.push('/manager');
          } else {
            router.push('/member');
          }
        } catch (err: unknown) {
          setError(
            err instanceof Error
              ? err.message
              : 'Liên kết đăng nhập nhanh không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập bằng mật khẩu.'
          );
        } finally {
          setMagicLoginProcessing(false);
        }
      }
      executeMagicLogin();
    }
  }, [searchParams, router, setAuth]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const tokens = await authApi.login(email, password);
      useAuthStore.setState({ token: tokens.access_token });
      const user = await authApi.me();
      const organizations = await organizationApi.list();
      setAuth(user, tokens.access_token, organizations, organizations[0] || null);
      const role = (user.role ?? '').toUpperCase();
      if (role === 'OWNER' || role === 'ADMIN') {
        router.push('/admin');
      } else if (role === 'MANAGER') {
        router.push('/manager');
      } else if (role === 'MEMBER') {
        router.push('/member');
      } else {
        router.push('/member');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t.auth.loginError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col justify-between transition-colors">
      {/* Minimal Top Navbar */}
      <header className="axiom-shell-reading py-3.5 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2">
          <Logo size={30} showText={true} />
        </Link>

        <div className="flex items-center gap-3">
          <Link
            href="/docs"
            className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            {t.nav.docs}
          </Link>
          <Link
            href="/"
            className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            {(t.auth as Record<string, string>).backToHome || 'Trang chủ'}
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="w-8 h-8 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer shrink-0"
            title={theme === 'dark' ? 'Chế độ sáng' : 'Chế độ tối'}
            aria-label="Toggle Theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main
        id="main-content"
        className="axiom-shell-reading py-4 sm:py-6 flex-1 flex items-center justify-center"
      >
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Hero Stage */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <h1 className="text-3xl sm:text-4xl font-bold text-foreground leading-[1.15] tracking-tight">
              Cổng điều hành nội bộ
            </h1>

            <p className="mt-3 text-muted-foreground text-sm max-w-[50ch] leading-relaxed">
              Đăng nhập bằng tài khoản doanh nghiệp để truy cập phòng họp, quản lý công việc và kho
              tài liệu nội bộ.
            </p>

            <div className="hidden sm:block mt-6">
              <AuthLivelyStage mode="login" />
            </div>
          </div>

          {/* Right Login Card */}
          <div className="lg:col-span-5 w-full max-w-md mx-auto">
            <div className="bg-card border border-border rounded-2xl p-6 sm:p-7 shadow-sm">
              {magicLoginProcessing && (
                <div className="mb-4 p-3 rounded-xl bg-primary/10 border border-primary/20 flex items-center gap-2.5 text-xs text-primary">
                  <span className="w-3.5 h-3.5 border-2 border-primary/30 border-t-primary rounded-full animate-spin shrink-0" />
                  <span>Đang xác thực liên kết đăng nhập...</span>
                </div>
              )}

              <div className="mb-5">
                <h2 className="text-lg font-semibold text-foreground tracking-tight">Đăng nhập</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Nhập email và mật khẩu để tiếp tục
                </p>
              </div>

              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-4 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive"
                >
                  {error}
                </motion.div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1.5">
                    {(t.auth as Record<string, string>).emailLabel || 'Email'}
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@axiom.com"
                    className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-foreground">
                      {(t.auth as Record<string, string>).passwordLabel || 'Mật khẩu'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                    >
                      {showPassword ? t.auth.hide : t.auth.show}
                    </button>
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || magicLoginProcessing}
                  className="w-full py-2.5 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer active:scale-[0.99]"
                >
                  {loading ? t.auth.loginLoading : 'Đăng nhập'}
                </button>
              </form>

              {/* Quick Access Demo Accounts (Minimalist Text Buttons) */}
              <div className="mt-5 pt-4 border-t border-border space-y-2.5">
                <span className="text-[11px] font-medium text-muted-foreground block text-center">
                  Tài khoản mẫu
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(['admin', 'axiom.com'].join('@'));
                      setPassword('password123');
                    }}
                    className="py-2 rounded-xl border border-border hover:border-primary bg-background hover:bg-muted text-foreground text-xs font-medium transition-colors cursor-pointer"
                    title="Demo Owner Account"
                  >
                    Owner
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(['manager', 'axiom.com'].join('@'));
                      setPassword('password123');
                    }}
                    className="py-2 rounded-xl border border-border hover:border-primary bg-background hover:bg-muted text-foreground text-xs font-medium transition-colors cursor-pointer"
                    title="Demo Manager Account"
                  >
                    Manager
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(['member', 'axiom.com'].join('@'));
                      setPassword('password123');
                    }}
                    className="py-2 rounded-xl border border-border hover:border-primary bg-background hover:bg-muted text-foreground text-xs font-medium transition-colors cursor-pointer"
                    title="Demo Member Account"
                  >
                    Member
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="axiom-shell-reading py-4 text-center text-xs text-muted-foreground">
        Axiom Digital Enterprise OS
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center bg-background">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
