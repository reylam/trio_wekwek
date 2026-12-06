import { Suspense, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import { ToastProvider } from '@/components/ui/Toast';
import { WalkthroughProvider } from '@/components/walkthrough/WalkthroughContext';
import { lazyWithRetry } from '@/lib/lazyWithRetry';
import {
  scheduleStaticAssetPreload,
  useGlobalSmoothImages,
} from '@/lib/imagePreloader';
import { resolveRoleLoginPath } from '@/lib/authRouting';
import type { UserRole } from '@/types';

const WalkthroughOverlay = lazyWithRetry(
  () => import('@/components/walkthrough/WalkthroughOverlay'),
);

const PublicLayout = lazyWithRetry(() => import('@/components/layout/PublicLayout'));
const PublicHomePage = lazyWithRetry(() => import('@/pages/feat-public/PublicHomePage'));
const PublicGreenZonesPage = lazyWithRetry(
  () => import('@/pages/feat-public/PublicGreenZonesPage'),
);
const PublicPklGuidePage = lazyWithRetry(
  () => import('@/pages/feat-public/PublicPklGuidePage'),
);
const PublicAboutPage = lazyWithRetry(
  () => import('@/pages/feat-public/PublicAboutPage'),
);
const PublicTimelinePage = lazyWithRetry(
  () => import('@/pages/feat-public/PublicTimelinePage'),
);
const PortalEntryPage = lazyWithRetry(
  () => import('@/pages/feat-login/PortalEntryPage'),
);
const LoginPage = lazyWithRetry(() => import('@/pages/feat-login/LoginPage'));

const SatpolLayout = lazyWithRetry(() => import('@/components/layout/SatpolLayout'));
const CctvListPage = lazyWithRetry(() => import('@/pages/feat-cctv/CctvListPage'));
const CctvLivePage = lazyWithRetry(() => import('@/pages/feat-cctv/CctvLivePage'));
const RegionalMapPage = lazyWithRetry(() => import('@/pages/feat-maps/RegionalMapPage'));
const ReportsListPage = lazyWithRetry(() => import('@/pages/feat-reports/ReportsListPage'));
const ReportDetailPage = lazyWithRetry(() => import('@/pages/feat-reports/ReportDetailPage'));
const ProfilePage = lazyWithRetry(() => import('@/pages/feat-profile/ProfilePage'));
const SatpolGetHelpPage = lazyWithRetry(
  () => import('@/pages/feat-help/SatpolGetHelpPage'),
);

const DinasLayout = lazyWithRetry(() => import('@/components/layout/DinasLayout'));
const DinasDashboardPage = lazyWithRetry(
  () => import('@/pages/feat-dinas-dashboard/DinasDashboardPage'),
);
const ValidationListPage = lazyWithRetry(
  () => import('@/pages/feat-validation/ValidationListPage'),
);
const ValidationSplitPage = lazyWithRetry(
  () => import('@/pages/feat-validation/ValidationSplitPage'),
);
const RelocationSitesPage = lazyWithRetry(
  () => import('@/pages/feat-relocation/RelocationSitesPage'),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 60_000,
      gcTime: 10 * 60_000,
    },
  },
});

function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <div className="flex items-center gap-3 rounded-2xl border border-accent/60 bg-white px-5 py-3.5 text-sm font-semibold text-primary shadow-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Memuat halaman PATRA...</span>
      </div>
    </div>
  );
}

function RequireRole({
  role,
  children,
}: {
  role: UserRole;
  children: JSX.Element;
}) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to={resolveRoleLoginPath(role)} replace />;
  if (user.role !== role) {
    return (
      <Navigate
        to={user.role === 'SATPOL_PP' ? '/satpol/cctv' : '/dinas/dashboard'}
        replace
      />
    );
  }
  return children;
}

function GuestOnly({ children }: { children: JSX.Element }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (user) {
    return (
      <Navigate
        to={user.role === 'SATPOL_PP' ? '/satpol/cctv' : '/dinas/dashboard'}
        replace
      />
    );
  }
  return children;
}

export default function App() {
  useGlobalSmoothImages();
  useEffect(() => {
    scheduleStaticAssetPreload();
  }, []);

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <ToastProvider>
              <WalkthroughProvider>
                <Suspense fallback={<FullPageLoader />}>
                  <Routes>
                    {/* Portal Publik Transparansi SDG 16 (Tanpa Login) */}
                    <Route element={<PublicLayout />}>
                      <Route path="/" element={<PublicHomePage />} />
                      <Route path="/zona-hijau" element={<PublicGreenZonesPage />} />
                      <Route path="/panduan-pkl" element={<PublicPklGuidePage />} />
                      <Route path="/panduan-pkl/:section" element={<PublicPklGuidePage />} />
                      <Route path="/timeline" element={<PublicTimelinePage />} />
                      <Route path="/tentang" element={<PublicAboutPage />} />
                    </Route>

                    <Route
                      path="/login"
                      element={
                        <GuestOnly>
                          <PortalEntryPage />
                        </GuestOnly>
                      }
                    />
                    <Route
                      path="/login/satpol"
                      element={
                        <GuestOnly>
                          <LoginPage portalRole="SATPOL_PP" />
                        </GuestOnly>
                      }
                    />
                    <Route
                      path="/login/sudin"
                      element={
                        <GuestOnly>
                          <LoginPage portalRole="DINAS_UMKM" />
                        </GuestOnly>
                      }
                    />

                    {/* Portal Satpol PP (Region-Locked,|Hanya 3 Menu Inti) */}
                    <Route
                      path="/satpol"
                      element={
                        <RequireRole role="SATPOL_PP">
                          <SatpolLayout />
                        </RequireRole>
                      }
                    >
                      <Route index element={<Navigate to="cctv" replace />} />
                      <Route path="cctv" element={<CctvListPage />} />
                      <Route path="cctv/:cameraId" element={<CctvLivePage />} />
                      <Route path="peta" element={<RegionalMapPage />} />
                      <Route path="laporan" element={<ReportsListPage />} />
                      <Route path="laporan/:reportId" element={<ReportDetailPage />} />
                      <Route path="profile" element={<ProfilePage />} />
                    </Route>

                    <Route
                      path="/satpol/help"
                      element={
                        <RequireRole role="SATPOL_PP">
                          <SatpolGetHelpPage />
                        </RequireRole>
                      }
                    />

                    {/* Portal Dinas UMKM (Region-Locked,|Hanya 3 Menu Inti) */}
                    <Route
                      path="/dinas"
                      element={
                        <RequireRole role="DINAS_UMKM">
                          <DinasLayout />
                        </RequireRole>
                      }
                    >
                      <Route index element={<Navigate to="dashboard" replace />} />
                      <Route path="dashboard" element={<DinasDashboardPage />} />
                      <Route path="validasi" element={<ValidationListPage />} />
                      <Route path="validasi/:reportId" element={<ValidationSplitPage />} />
                      <Route path="lokasi-binaan" element={<RelocationSitesPage />} />
                      <Route path="profile" element={<ProfilePage />} />
                    </Route>

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
                <Suspense fallback={null}>
                  <WalkthroughOverlay />
                </Suspense>
              </WalkthroughProvider>
            </ToastProvider>
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
