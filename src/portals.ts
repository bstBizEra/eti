import type { Role } from '../shared/contracts';

// One role-scoped application with a path per portal (UX blueprint, Phase 0 step 3).
// A portal's path is a navigation home, not an access control: the API and database
// policies decide what each role may read. In-portal screens keep their hash routes
// until each portal is rebuilt, so existing deep links and QR verify links still work.
export type PortalId = 'app' | 'agency' | 'insurer' | 'hospital' | 'gov' | 'border' | 'admin';

export type Portal = {
  id: PortalId;
  path: `/${PortalId}`;
  name: string;
  // live: served by the current workspace. planned: placeholder until its phase ships.
  status: 'live' | 'planned';
  phase: string;
};

export const portals: Record<PortalId, Portal> = {
  app: { id: 'app', path: '/app', name: 'Traveller', status: 'live', phase: 'Phase 1' },
  agency: { id: 'agency', path: '/agency', name: 'Agency', status: 'live', phase: 'Phase 2' },
  insurer: { id: 'insurer', path: '/insurer', name: 'Insurer', status: 'live', phase: 'Phase 2' },
  hospital: {
    id: 'hospital',
    path: '/hospital',
    name: 'Hospital',
    status: 'planned',
    phase: 'Phase 2',
  },
  gov: { id: 'gov', path: '/gov', name: 'Government', status: 'live', phase: 'Phase 4' },
  border: { id: 'border', path: '/border', name: 'Border', status: 'planned', phase: 'Phase 2' },
  admin: {
    id: 'admin',
    path: '/admin',
    name: 'Administration',
    status: 'planned',
    phase: 'Phase 2',
  },
};

// Every role maps to exactly one home portal. Record<Role, …> makes the type checker
// reject a new role that has no portal.
const homes: Record<Role, PortalId> = {
  customer: 'app',
  preparer: 'agency',
  submitter: 'agency',
  insurer: 'insurer',
  tourism: 'gov',
  security: 'gov',
  admin: 'admin',
  staff: 'admin',
  finance: 'admin',
  hospital: 'hospital',
  gov_ministry: 'gov',
  gov_department: 'gov',
  gov_province: 'gov',
  gov_district: 'gov',
  border: 'border',
};

// Roles the current workspace serves. Every other role sees a placeholder for its
// portal and makes no case requests (the API also refuses them).
const workspaceRoles: ReadonlySet<Role> = new Set<Role>([
  'customer',
  'preparer',
  'submitter',
  'insurer',
  'tourism',
  'security',
]);
export const workspaceReady = (role: Role) => workspaceRoles.has(role);

export const portalForRole = (role: Role): Portal => portals[homes[role]];

export const portalForPath = (pathname: string): Portal | undefined =>
  Object.values(portals).find((p) => pathname === p.path || pathname.startsWith(p.path + '/'));

// Move the address bar to the signed-in role's portal, keeping the in-portal hash route.
// Uses replaceState so Back does not return to a portal the role cannot use.
export function enterPortal(role: Role) {
  const home = portalForRole(role);
  if (portalForPath(location.pathname)?.id !== home.id)
    history.replaceState(history.state, '', home.path + location.search + location.hash);
  return home;
}

export function leavePortal() {
  if (location.pathname !== '/') history.replaceState(history.state, '', '/' + location.hash);
}
