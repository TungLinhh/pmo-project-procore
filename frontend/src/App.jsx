// Router root - 2 shells (HQ + Field) + Login
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import Login from './components/Login.jsx';
import SsoCallback from './components/SsoCallback.jsx';
import HqShell from './components/HqShell.jsx';
import ToastContainer from './components/Toast.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { NavigationHistoryProvider } from './components/NavigationHistory.jsx';
import { ConfirmProvider } from './components/Confirm.jsx';
import FieldShell from './components/FieldShell.jsx';
import NotFound from './components/NotFound.jsx';
import { t } from './i18n/index.js';
import { getToken } from './api/index.js';
import { SETTINGS_LEGACY_PATHS } from './governance/settings-pages.js';
// OTDPage.jsx / DailyReportForm.jsx do not import their own stylesheet, so the
// inline CSS has to stay in the main bundle. Move these imports into those
// files (and drop the <style> tags below) once they own their CSS.
import OTDPage_css from './hq/OTDPage.css?inline';
import DailyReportForm_css from './components/DailyReportForm.css?inline';

// Route-level code splitting: shells/login/redirect helpers stay eager for
// first paint + auth; every screen loads with its route chunk. lazy() needs a
// default export, so named-export screens go through lazyNamed.
const lazyNamed = (loader, name) => lazy(() => loader().then((m) => ({ default: m[name] })));

const ControlCenter = lazy(() => import('./hq/GuidedDashboard.jsx'));
const ProjectOverview = lazy(() => import('./hq/ProjectOverview.jsx'));
const ProgressDetail = lazy(() => import('./hq/ProgressDetail.jsx'));
const Issues = lazy(() => import('./hq/Issues.jsx'));
const IssueDetail = lazy(() => import('./hq/IssueDetail.jsx'));
const ReviewQueue = lazy(() => import('./hq/ReviewQueue.jsx'));
const Submittals = lazy(() => import('./hq/Submittals.jsx'));
const RfiDrawings = lazy(() => import('./hq/RfiDrawings.jsx'));
const Correspondence = lazy(() => import('./hq/Correspondence.jsx'));
const Progress = lazy(() => import('./hq/Progress.jsx'));
const Procurement = lazy(() => import('./hq/Procurement.jsx'));
const Quality = lazy(() => import('./hq/Quality.jsx'));
const Manpower = lazy(() => import('./hq/Manpower.jsx'));
const QaInspections = lazy(() => import('./hq/QaInspections.jsx'));
const Attention = lazy(() => import('./hq/Attention.jsx'));
const Payment = lazy(() => import('./hq/Payment.jsx'));
const DataReadiness = lazy(() => import('./hq/DataReadiness.jsx'));
const Suspensions = lazy(() => import('./hq/Suspensions.jsx'));
const PlanChange = lazy(() => import('./hq/PlanChange.jsx'));
const Assistant = lazy(() => import('./hq/Assistant.jsx'));
const EntityExplorer = lazy(() => import('./hq/EntityExplorer.jsx'));
const CommandCenter = lazy(() => import('./hq/CommandCenter.jsx'));
const BimLibrary = lazy(() => import('./hq/BimLibrary.jsx'));
// BIM viewer lazy: three + web-ifc (~1MB) must never join the main bundle.
const BimViewer = lazy(() => import('./hq/BimViewer.jsx'));
const OTDPage = lazy(() => import('./hq/OTDPage.jsx'));
const DataCatalogTable = lazy(() => import('./hq/DataCatalog.jsx'));
const DataCatalogHub = lazyNamed(() => import('./hq/DataCatalog.jsx'), 'DataCatalogHub');
const Settings = lazy(() => import('./governance/Settings.jsx'));
const Approval = lazy(() => import('./governance/Approval.jsx'));

const FieldHome = lazy(() => import('./field/FieldHome.jsx'));
const DailyReportForm = lazy(() => import('./components/DailyReportForm.jsx'));
const FieldMaterial = lazyNamed(() => import('./field/FieldStubs.jsx'), 'FieldMaterial');
const FieldManpower = lazyNamed(() => import('./field/FieldStubs.jsx'), 'FieldManpower');
const FieldIssue = lazyNamed(() => import('./field/FieldStubs.jsx'), 'FieldIssue');
const FieldReview = lazyNamed(() => import('./field/FieldStubs.jsx'), 'FieldReview');
const UploadWizard = lazy(() => import('./components/UploadWizard.jsx'));

function LegacySettings({section}) {const location=useLocation();const path=SETTINGS_LEGACY_PATHS[section]||'ai-models';return <Navigate replace to={`/hq/settings/${path}${location.search}`}/>;}

// Redirect URL cũ → màn v2 phải giữ query (project/filter). Đo 2026-12-07:
// `synthetic-walkthrough` đỏ ở `/hq/shop?project=1` vì Navigate trần làm rơi
// `?project=`, nên mở deep-link cũ ra "chưa chọn dự án".
function LegacyRedirect({ to }) {
  const location = useLocation();
  return <Navigate replace to={{ pathname: to, search: location.search }} />;
}

function FieldWbs() {
  // Q4: giữ redirect có chủ đích sang material; giữ nguyên query (project/filter)
  // để không mất ngữ cảnh khi mở URL cũ.
  const location = useLocation();
  return <Navigate replace to={{ pathname: '/field/material', search: location.search }} />;
}

function Protected({ children }) {
  const t = getToken();
  if (!t) return <Navigate to="/login" replace />;
  return children;
}

function ProjectsList() {
  const location = useLocation();
  return <Navigate replace to={`/hq/data/tables/projects${location.search}`} />;
}

// T31: tab nhật ký HQ dùng CHUNG form với field — HQ giữ breadcrumb/sidebar
// của HqShell (context picker duy nhất của shell); field giữ nav/offline riêng.
function HQDailyReport() {
  return (
    <>
      <div className="page-header"><h1>{t('nav.daily_report')}</h1></div>
      <DailyReportForm />
    </>
  );
}

function RouteFallback() {
  return (
    <div className="empty" role="status" aria-busy="true">
      {t('g.loading')}
    </div>
  );
}

// One Suspense per route instead of one around <Routes>: the shells keep their
// state (project picker, counts, sidebar) while only the screen chunk loads.
function Screen({ children }) {
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>;
}

export default function App() {
  return (
    <ConfirmProvider>
    <style>{OTDPage_css}</style>
    <style>{DailyReportForm_css}</style>
    <BrowserRouter>
      <NavigationHistoryProvider>
      <ErrorBoundary>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/change-password" element={<Login />} />
        <Route path="/sso/callback" element={<SsoCallback />} />
        <Route path="/upload" element={<Protected><Screen><UploadPage /></Screen></Protected>} />
        <Route path="/field/login" element={<Login />} />

        {/* HQ shell */}
        <Route path="/hq" element={<Protected><HqShell /></Protected>}>
          <Route index element={<Screen><ControlCenter /></Screen>} />
          <Route path="data" element={<Screen><DataCatalogHub /></Screen>} />
          <Route path="data/tables/:dataset" element={<Screen><DataCatalogTable /></Screen>} />
          <Route path="data-readiness" element={<Screen><DataReadiness /></Screen>} />
          <Route path="suspensions" element={<Screen><Suspensions /></Screen>} />
          <Route path="plan-change" element={<Screen><PlanChange /></Screen>} />
          <Route path="projects" element={<ProjectsList />} />
          <Route path="projects/:id" element={<Screen><ProjectOverview /></Screen>} />
          <Route path="progress" element={<Screen><ProgressDetail /></Screen>} />
          <Route path="construction" element={<Screen><Progress /></Screen>} />
          <Route path="shop" element={<LegacyRedirect to="/hq/submittals" />} />
          <Route path="submittals" element={<Screen><Submittals /></Screen>} />
          <Route path="rfis" element={<Screen><RfiDrawings /></Screen>} />
          <Route path="correspondences" element={<Screen><Correspondence /></Screen>} />
          <Route path="materials" element={<LegacyRedirect to="/hq/procurement" />} />
          <Route path="procurement" element={<Screen><Procurement /></Screen>} />
          <Route path="manpower" element={<Screen><Manpower /></Screen>} />
          <Route path="qa" element={<Screen><QaInspections /></Screen>} />
          <Route path="quality" element={<Screen><Quality /></Screen>} />
          <Route path="payment" element={<Screen><Payment /></Screen>} />
          <Route path="issues" element={<Screen><Issues /></Screen>} />
          <Route path="attention" element={<Screen><Attention /></Screen>} />
          <Route path="issues/item" element={<Screen><IssueDetail /></Screen>} />
          <Route path="daily-report" element={<Screen><HQDailyReport /></Screen>} />
          <Route path="uploads" element={<Screen><ReviewQueue /></Screen>} />
          <Route path="notifications" element={<LegacySettings section="notifications" />} />
          <Route path="master-data" element={<LegacySettings section="master-data" />} />
          <Route path="master-data/edit" element={<LegacySettings section="master-data/edit" />} />
          <Route path="approval" element={<Screen><Approval /></Screen>} />
          <Route path="approval-chains" element={<LegacySettings section="approval-chains" />} />
          <Route path="health-config" element={<LegacySettings section="health-config" />} />
          <Route path="ops" element={<LegacySettings section="ops" />} />
          <Route path="security" element={<LegacySettings section="security" />} />
          <Route path="data-security" element={<LegacySettings section="data-security" />} />
          <Route path="backups" element={<LegacySettings section="backups" />} />
          <Route path="assistant" element={<Screen><Assistant /></Screen>} />
          <Route path="command" element={<Screen><CommandCenter /></Screen>} />
          <Route path="explorer" element={<Screen><EntityExplorer /></Screen>} />
          <Route path="bim" element={<Screen><BimLibrary /></Screen>} />
          <Route path="bim/:uploadId" element={<Suspense fallback={<div className="empty">{t('app.loading_3d')}</div>}><BimViewer /></Suspense>} />
          <Route path="settings/*" element={<Screen><Settings /></Screen>} />
          <Route path="ai-config" element={<LegacySettings section="ai-config" />} />
          <Route path="audit" element={<LegacySettings section="audit" />} />
          <Route path="legal-templates" element={<LegacySettings section="legal-templates" />} />
          <Route path="otd" element={<Screen><OTDPage /></Screen>} />
          {/* URL lạ trong khu HQ phải nói "không tìm thấy", không đẩy người
              đang đăng nhập về màn đăng nhập (bookmark cũ → tưởng bị đăng
              xuất). Trang 404 render bên trong shell nên vẫn còn menu. */}
          <Route path="*" element={<NotFound home="/hq" />} />
        </Route>

        {/* Field shell */}
        <Route path="/field" element={<Protected><FieldShell /></Protected>}>
          <Route index element={<Screen><FieldHome /></Screen>} />
          <Route path="home" element={<Screen><FieldHome /></Screen>} />
          <Route path="wbs" element={<FieldWbs />} />
          <Route path="daily-progress" element={<LegacyRedirect to="/field/daily-report" />} />
          <Route path="daily-report" element={<Screen><DailyReportForm /></Screen>} />
          <Route path="material" element={<Screen><FieldMaterial /></Screen>} />
          <Route path="manpower" element={<Screen><FieldManpower /></Screen>} />
          <Route path="issue" element={<Screen><FieldIssue /></Screen>} />
          <Route path="review/:id" element={<Screen><FieldReview /></Screen>} />
          <Route path="*" element={<NotFound home="/field" homeLabel={t('app.not_found_home_field')} />} />
        </Route>

        {/* `/` và URL lạ ở cấp gốc: người đã có phiên vào thẳng bảng điều
            khiển thay vì bị ném về form đăng nhập. */}
        <Route path="/" element={<Navigate to={getToken() ? '/hq' : '/login'} replace />} />
        <Route
          path="*"
          element={
            <NotFound
              home={getToken() ? '/hq' : '/login'}
              homeLabel={getToken() ? undefined : t('app.not_found_login')}
            />
          }
        />
      </Routes>
      </ErrorBoundary>
      </NavigationHistoryProvider>
    </BrowserRouter>
    <ToastContainer />
    </ConfirmProvider>
  );
}

function UploadPage() {
  const nav = useNavigate();
  const goReview = (r) => nav(r?.bulk ? '/hq/uploads' : '/hq/projects', { replace: true });
  return (
    <div style={{ minHeight: '100dvh', background: 'var(--c-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {/* onClose used to be window.history.back(), which — with the button
          labelled "Xong — sang review queue" — sent the user to the previous
          page instead of the queue, and could navigate straight out of the app
          when /upload was opened by URL. Closing the wizard returns to the
          review queue, which is what the label promises. */}
      <UploadWizard open={true} onClose={() => goReview({ bulk: true })} onDone={goReview} startBulk={true} />
    </div>
  );
}
