import { createContext } from 'react';

export const NavigationHistoryContext = createContext({
  canGoBack: false,
  previousEntry: null,
  activePanel: null,
  panelDepth: 0,
  pushPanel: () => () => {},
  popPanel: () => false,
  goBack: () => {},
  setEntryLabel: () => {},
});

const ROUTE_LABEL_KEYS = [
  [/^\/hq\/?$/, 'nav.control_center'],
  [/^\/hq\/command/, 'nav.command'],
  [/^\/hq\/attention/, 'nav.attention'],
  [/^\/hq\/issues\/item/, 'issdetail.h1'],
  [/^\/hq\/issues/, 'nav.issues'],
  [/^\/hq\/submittals/, 'nav.submittals'],
  [/^\/hq\/rfis/, 'nav.rfis'],
  [/^\/hq\/correspondences/, 'nav.correspondences'],
  [/^\/hq\/procurement/, 'nav.materials'],
  [/^\/hq\/construction/, 'nav.construction'],
  [/^\/hq\/daily-report/, 'workspace.daily_log'],
  [/^\/hq\/manpower/, 'nav.manpower'],
  [/^\/hq\/quality/, 'nav.quality'],
  [/^\/hq\/qa/, 'nav.qa'],
  [/^\/hq\/progress/, 'workspace.schedule'],
  [/^\/hq\/payment/, 'nav.payment'],
  [/^\/hq\/assistant/, 'nav.assistant'],
  [/^\/hq\/plan-change/, 'planner.title'],
  [/^\/hq\/suspensions/, 'susp.title'],
  [/^\/hq\/approval/, 'nav.approval'],
  [/^\/hq\/data\/tables\//, 'data.tab_catalog'],
  [/^\/hq\/data-readiness/, 'readiness.title'],
  [/^\/hq\/data/, 'workspace.data'],
  [/^\/hq\/uploads/, 'nav.uploads'],
  [/^\/hq\/explorer/, 'nav.explorer'],
  [/^\/hq\/bim\/[^/]+/, 'nav.bim'],
  [/^\/hq\/bim/, 'nav.bim'],
  [/^\/hq\/otd/, 'nav.progress'],
  [/^\/hq\/projects\/[^/]+/, 'nav.projects'],
  [/^\/hq\/settings/, 'ux.settings'],
  [/^\/field\/daily-report/, 'nav.daily_report'],
  [/^\/field\/material/, 'nav.materials'],
  [/^\/field\/manpower/, 'nav.manpower'],
  [/^\/field\/issue/, 'nav.issues'],
  [/^\/field\/review\//, 'fld.home_title'],
  [/^\/field/, 'fld.home_title'],
];

export function routeLabelKey(pathname) {
  for (const [pattern, key] of ROUTE_LABEL_KEYS) {
    if (pattern.test(pathname || '')) return key;
  }
  return 'nav.control_center';
}
