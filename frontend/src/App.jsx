// Router root - 2 shells (HQ + Field) + Login
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import Login from './components/Login.jsx';
import SsoCallback from './components/SsoCallback.jsx';
import HqShell from './components/HqShell.jsx';
import ToastContainer from './components/Toast.jsx';
import { ConfirmProvider } from './components/Confirm.jsx';
import FieldShell from './components/FieldShell.jsx';
import ControlCenter from './hq/GuidedDashboard.jsx';
import ProjectOverview from './hq/ProjectOverview.jsx';
import ProgressDetail from './hq/ProgressDetail.jsx';
import Issues from './hq/Issues.jsx';
import IssueDetail from './hq/IssueDetail.jsx';
import ReviewQueue from './hq/ReviewQueue.jsx';
import Submittals from './hq/Submittals.jsx';
import RfiDrawings from './hq/RfiDrawings.jsx';
import Correspondence from './hq/Correspondence.jsx';
import Progress from './hq/Progress.jsx';
import Procurement from './hq/Procurement.jsx';
import Quality from './hq/Quality.jsx';
import Manpower from './hq/Manpower.jsx';
import QaInspections from './hq/QaInspections.jsx';
import Attention from './hq/Attention.jsx';
import Payment from './hq/Payment.jsx';
import DataReadiness from './hq/DataReadiness.jsx';
import Suspensions from './hq/Suspensions.jsx';
import PlanChange from './hq/PlanChange.jsx';
import Assistant from './hq/Assistant.jsx';
import EntityExplorer from './hq/EntityExplorer.jsx';
import CommandCenter from './hq/CommandCenter.jsx';
import BimLibrary from './hq/BimLibrary.jsx';
// BIM viewer lazy: three + web-ifc (~1MB) must never join the main bundle.
const BimViewer = lazy(() => import('./hq/BimViewer.jsx'));
import OTDPage from './hq/OTDPage.jsx';
import OTDPage_css from './hq/OTDPage.css?inline';
import DataCatalogTable, { DataCatalogHub } from './hq/DataCatalog.jsx';

import FieldHome from './field/FieldHome.jsx';
import DailyReportForm from './components/DailyReportForm.jsx';
import DailyReportForm_css from './components/DailyReportForm.css?inline';
import { FieldMaterial, FieldManpower, FieldIssue, FieldReview } from './field/FieldStubs.jsx';
import Settings from './governance/Settings.jsx';
import Approval from './governance/Approval.jsx';
import { t } from './i18n/index.js';
import { getToken } from './api/index.js';
import UploadWizard from './components/UploadWizard.jsx';
import NotFound from './components/NotFound.jsx';
import { SETTINGS_LEGACY_PATHS } from './governance/settings-pages.js';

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

export default function App() {
  return (
    <ConfirmProvider>
    <style>{OTDPage_css}</style>
    <style>{DailyReportForm_css}</style>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/change-password" element={<Login />} />
        <Route path="/sso/callback" element={<SsoCallback />} />
        <Route path="/upload" element={<Protected><UploadPage /></Protected>} />
        <Route path="/field/login" element={<Login />} />

        {/* HQ shell */}
        <Route path="/hq" element={<Protected><HqShell /></Protected>}>
          <Route index element={<ControlCenter />} />
          <Route path="data" element={<DataCatalogHub />} />
          <Route path="data/tables/:dataset" element={<DataCatalogTable />} />
          <Route path="data-readiness" element={<DataReadiness />} />
          <Route path="suspensions" element={<Suspensions />} />
          <Route path="plan-change" element={<PlanChange />} />
          <Route path="projects" element={<ProjectsList />} />
          <Route path="projects/:id" element={<ProjectOverview />} />
          <Route path="progress" element={<ProgressDetail />} />
          <Route path="construction" element={<Progress />} />
          <Route path="shop" element={<LegacyRedirect to="/hq/submittals" />} />
          <Route path="submittals" element={<Submittals />} />
          <Route path="rfis" element={<RfiDrawings />} />
          <Route path="correspondences" element={<Correspondence />} />
          <Route path="materials" element={<LegacyRedirect to="/hq/procurement" />} />
          <Route path="procurement" element={<Procurement />} />
          <Route path="manpower" element={<Manpower />} />
          <Route path="qa" element={<QaInspections />} />
          <Route path="quality" element={<Quality />} />
          <Route path="payment" element={<Payment />} />
          <Route path="issues" element={<Issues />} />
          <Route path="attention" element={<Attention />} />
          <Route path="issues/item" element={<IssueDetail />} />
          <Route path="daily-report" element={<HQDailyReport />} />
          <Route path="uploads" element={<ReviewQueue />} />
          <Route path="notifications" element={<LegacySettings section="notifications" />} />
          <Route path="master-data" element={<LegacySettings section="master-data" />} />
          <Route path="master-data/edit" element={<LegacySettings section="master-data/edit" />} />
          <Route path="approval" element={<Approval />} />
          <Route path="approval-chains" element={<LegacySettings section="approval-chains" />} />
          <Route path="health-config" element={<LegacySettings section="health-config" />} />
          <Route path="ops" element={<LegacySettings section="ops" />} />
          <Route path="security" element={<LegacySettings section="security" />} />
          <Route path="data-security" element={<LegacySettings section="data-security" />} />
          <Route path="backups" element={<LegacySettings section="backups" />} />
          <Route path="assistant" element={<Assistant />} />
          <Route path="command" element={<CommandCenter />} />
          <Route path="explorer" element={<EntityExplorer />} />
          <Route path="bim" element={<BimLibrary />} />
          <Route path="bim/:uploadId" element={<Suspense fallback={<div className="empty">{t('app.loading_3d')}</div>}><BimViewer /></Suspense>} />
          <Route path="settings/*" element={<Settings />} />
          <Route path="ai-config" element={<LegacySettings section="ai-config" />} />
          <Route path="audit" element={<LegacySettings section="audit" />} />
          <Route path="legal-templates" element={<LegacySettings section="legal-templates" />} />
          <Route path="otd" element={<OTDPage />} />
          {/* URL lạ trong khu HQ phải nói "không tìm thấy", không đẩy người
              đang đăng nhập về màn đăng nhập (bookmark cũ → tưởng bị đăng
              xuất). Trang 404 render bên trong shell nên vẫn còn menu. */}
          <Route path="*" element={<NotFound home="/hq" />} />
        </Route>

        {/* Field shell */}
        <Route path="/field" element={<Protected><FieldShell /></Protected>}>
          <Route index element={<FieldHome />} />
          <Route path="home" element={<FieldHome />} />
          <Route path="wbs" element={<FieldWbs />} />
          <Route path="daily-progress" element={<LegacyRedirect to="/field/daily-report" />} />
          <Route path="daily-report" element={<DailyReportForm />} />
          <Route path="material" element={<FieldMaterial />} />
          <Route path="manpower" element={<FieldManpower />} />
          <Route path="issue" element={<FieldIssue />} />
          <Route path="review/:id" element={<FieldReview />} />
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
    </BrowserRouter>
    <ToastContainer />
    </ConfirmProvider>
  );
}

function UploadPage() {
  const nav = useNavigate();
  const goReview = (r) => nav(r?.bulk ? '/hq/uploads' : '/hq/projects', { replace: true });
  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {/* onClose used to be window.history.back(), which — with the button
          labelled "Xong — sang review queue" — sent the user to the previous
          page instead of the queue, and could navigate straight out of the app
          when /upload was opened by URL. Closing the wizard returns to the
          review queue, which is what the label promises. */}
      <UploadWizard open={true} onClose={() => goReview({ bulk: true })} onDone={goReview} startBulk={true} />
    </div>
  );
}
