import { AdminShell, ago } from "@/components/admin/AdminShell";
import { LtiUrl } from "@/components/admin/LtiForms";
import { PasswordSignInSwitch, ScimTokenButton, SsoSettingsForm } from "@/components/admin/SsoForms";
import { requireOwner } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { orgSettings } from "@/lib/org";
import { roleGroups } from "@/lib/role-groups";
import { SCIM_BASE } from "@/lib/scim";
import { SSO_CALLBACK, SSO_START, ssoConfigured } from "@/lib/sso";
import { revokeScimTokenAction } from "../sso-actions";

export const metadata = { title: "Single sign-on · Admin" };

export default async function SsoAdmin() {
  const user = await requireOwner();
  const org = await orgSettings();
  const g = roleGroups(org);
  const [ssoMembers, scimMembers, groups] = await Promise.all([
    prisma.user.count({ where: { ssoSubject: { not: null } } }),
    prisma.user.count({ where: { scimManaged: true } }),
    prisma.scimGroup.findMany({ orderBy: { displayName: "asc" }, select: { id: true, displayName: true, _count: { select: { members: true } } } }),
  ]);
  const on = ssoConfigured(org);
  return (
    <AdminShell
      user={user}
      active="sso"
      title="Single sign-on"
      intro="Let people sign in with your identity provider (JumpCloud, Okta, Entra ID, Google Workspace and other OpenID Connect providers), and have it create, update and suspend accounts with SCIM."
    >
      <div className={`card flex flex-wrap items-center gap-x-6 gap-y-1 p-4 text-sm ${on ? "" : "bg-canvas"}`}>
        <p>
          Single sign-on is <strong>{on ? "on" : "off"}</strong>
          {on && org.ssoPasswordSignIn === "owners" && " (passwords: owners only)"}.
        </p>
        <p className="text-ink-2">{ssoMembers} {ssoMembers === 1 ? "member has" : "members have"} signed in with it</p>
        <p className="text-ink-2">{scimMembers} provisioned by SCIM</p>
      </div>
      <PasswordSignInSwitch ownersOnly={org.ssoPasswordSignIn === "owners"} ssoOn={on} />
      <div className="card p-5">
        <h2 className="text-[15px] font-semibold">Details for your provider</h2>
        <p className="mt-1 text-sm text-ink-2">In JumpCloud’s OIDC app: the redirect URI goes in <b>Redirect URIs</b>, the login URL in <b>Login URL</b> (so the app’s tile in the User Portal signs people in), and the grant type is Authorization Code.</p>
        <div className="mt-3">
          <LtiUrl label="Redirect URI" value={SSO_CALLBACK} />
          <LtiUrl label="Login URL (app tile)" value={SSO_START} />
        </div>
      </div>
      <SsoSettingsForm
        v={{
          ssoEnabled: org.ssoEnabled,
          ssoIssuer: org.ssoIssuer ?? "",
          ssoClientId: org.ssoClientId ?? "",
          hasSecret: Boolean(org.ssoClientSecret),
          ssoAuthMethod: org.ssoAuthMethod,
          ssoScopes: org.ssoScopes,
          ssoButtonLabel: org.ssoButtonLabel,
          ssoAutoCreate: org.ssoAutoCreate,
          ssoDefaultRole: org.ssoDefaultRole,
          ssoGroupsClaim: org.ssoGroupsClaim,
          groups: { OWNER: g.OWNER ?? [], EDITOR: g.EDITOR ?? [], VIEWER: g.VIEWER ?? [] },
        }}
      />
      <div className="card p-5">
        <h2 className="text-[15px] font-semibold">Provisioning (SCIM 2.0)</h2>
        <p className="mt-1 text-sm text-ink-2">
          Your provider creates members before their first sign-in, keeps names and emails up to date, and suspends people it removes (their courses stay). Groups it pushes set roles through the mapping above. In JumpCloud: the app’s <b>Provisioning</b> tab, SCIM API 2.0, with this base URL and the token as a Bearer token.
        </p>
        <div className="mt-3">
          <LtiUrl label="Base URL" value={SCIM_BASE} />
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-3">
          <ScimTokenButton has={Boolean(org.scimTokenHash)} />
          {org.scimTokenHash && (
            <form action={revokeScimTokenAction}>
              <button className="btn-ghost h-9 border border-line px-3 text-[13px] text-red-700 hover:bg-red-50">Revoke the token</button>
            </form>
          )}
        </div>
        {org.scimTokenHash && (
          <p className="mt-2 text-[12.5px] text-ink-3">
            Current token {org.scimTokenPrefix}… made {ago(org.scimTokenCreatedAt)}.
          </p>
        )}
        {groups.length > 0 && (
          <div className="mt-4">
            <h3 className="text-[13px] font-semibold text-ink-2">Groups from your provider</h3>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {groups.map((x) => (
                <li key={x.id} className="rounded-full border border-line px-2.5 py-0.5 text-[12.5px]">
                  {x.displayName} <span className="text-ink-3">· {x._count.members}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
