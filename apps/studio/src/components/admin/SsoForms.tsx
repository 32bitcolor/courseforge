"use client";

import { KeyRound, Plus } from "lucide-react";
import { startTransition, useActionState, useOptimistic } from "react";
import { createGatewayClientAction, createScimTokenAction, saveSsoAction, setPasswordSignInAction, type SsoState } from "@/app/admin/sso-actions";
import { LtiUrl } from "./LtiForms";

export type SsoValues = {
  ssoEnabled: boolean;
  ssoIssuer: string;
  ssoClientId: string;
  hasSecret: boolean;
  ssoAuthMethod: string;
  ssoScopes: string;
  ssoButtonLabel: string;
  ssoAutoCreate: boolean;
  ssoDefaultRole: string;
  ssoGroupsClaim: string;
  groups: { OWNER: string[]; EDITOR: string[]; VIEWER: string[] };
};

const Err = ({ state }: { state: SsoState }) =>
  state?.error ? (
    <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {state.error}
    </p>
  ) : null;

export function SsoSettingsForm({ v }: { v: SsoValues }) {
  const [state, action, pending] = useActionState<SsoState, FormData>(saveSsoAction, undefined);
  return (
    // Submitted by hand rather than with action=: React resets a form after its action, which would throw away
    // what the owner typed whenever a save is refused (e.g. the provider didn't answer).
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-5"
    >
      <div className="card p-5">
        <h2 className="text-[15px] font-semibold">Sign-in provider (OpenID Connect)</h2>
        <p className="mt-1 text-sm text-ink-2">From your provider’s OIDC app. For JumpCloud: SSO Applications → Custom OIDC app; the issuer is <code className="font-mono text-[12.5px]">https://oauth.id.jumpcloud.com/</code> and the client authentication is “Client secret post”.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="sso-issuer">Issuer URL</label>
            <input className="field" id="sso-issuer" name="ssoIssuer" defaultValue={v.ssoIssuer} placeholder="https://oauth.id.jumpcloud.com/" />
          </div>
          <div>
            <label className="label" htmlFor="sso-client">Client ID</label>
            <input className="field font-mono" id="sso-client" name="ssoClientId" defaultValue={v.ssoClientId} autoComplete="off" />
          </div>
          <div>
            <label className="label" htmlFor="sso-secret">Client secret</label>
            <input className="field font-mono" id="sso-secret" name="ssoClientSecret" type="password" autoComplete="new-password" placeholder={v.hasSecret ? "Saved: leave empty to keep it" : ""} />
          </div>
          <div>
            <label className="label" htmlFor="sso-auth">Client authentication</label>
            <select className="field" id="sso-auth" name="ssoAuthMethod" defaultValue={v.ssoAuthMethod}>
              <option value="client_secret_post">Client secret post (JumpCloud)</option>
              <option value="client_secret_basic">Client secret basic</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sso-scopes">Scopes</label>
            <input className="field" id="sso-scopes" name="ssoScopes" defaultValue={v.ssoScopes} />
          </div>
          <div>
            <label className="label" htmlFor="sso-label">Button label</label>
            <input className="field" id="sso-label" name="ssoButtonLabel" defaultValue={v.ssoButtonLabel} placeholder="Sign in with JumpCloud" />
          </div>
        </div>
        <div className="mt-4 space-y-2 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" name="ssoAutoCreate" defaultChecked={v.ssoAutoCreate} className="mt-1" />
            <span>
              Create an account the first time someone signs in, as
              <select name="ssoDefaultRole" defaultValue={v.ssoDefaultRole} aria-label="Role for new accounts" className="field ml-1.5 inline-block h-7 w-auto py-0 text-[13px]">
                <option value="EDITOR">editor</option>
                <option value="VIEWER">viewer</option>
              </select>
              <span className="block text-[12.5px] text-ink-3">Otherwise only people already added (by hand or by SCIM) can sign in. Matching is by email.</span>
            </span>
          </label>
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" name="ssoEnabled" defaultChecked={v.ssoEnabled} /> Single sign-on is on
          </label>
        </div>
      </div>

      <div className="card p-5">
        <h2 className="text-[15px] font-semibold">Roles from groups</h2>
        <p className="mt-1 text-sm text-ink-2">
          Members in these provider groups get the role, the highest one winning; members in none of them keep their role. Groups come from SCIM, or from the ID token’s <code className="font-mono text-[12.5px]">{v.ssoGroupsClaim || "groups"}</code> claim at sign-in (in JumpCloud, turn on “Include group attribute” in the OIDC app). One group per line. The last owner is never demoted.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {(["OWNER", "EDITOR", "VIEWER"] as const).map((r) => (
            <div key={r}>
              <label className="label" htmlFor={`groups-${r}`}>{r.charAt(0) + r.slice(1).toLowerCase()}s</label>
              <textarea className="field min-h-20 py-2" id={`groups-${r}`} name={`groups${r}`} defaultValue={v.groups[r].join("\n")} placeholder={r === "OWNER" ? "CourseForge Admins" : r === "EDITOR" ? "Instructional Design" : "Reviewers"} />
            </div>
          ))}
        </div>
        <div className="mt-3 max-w-xs">
          <label className="label" htmlFor="sso-claim">Groups claim (OIDC)</label>
          <input className="field" id="sso-claim" name="ssoGroupsClaim" defaultValue={v.ssoGroupsClaim} />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button className="btn-primary h-10" disabled={pending}>
          {pending ? "Checking the provider…" : "Save"}
        </button>
        {state?.saved && (
          <p role="status" className="text-sm text-emerald-800">
            Saved.
          </p>
        )}
      </div>
      <Err state={state} />
    </form>
  );
}

/** Whether people other than owners may still use a password once single sign-on is on. Saves as soon as it's flipped. */
export function PasswordSignInSwitch({ ownersOnly, ssoOn }: { ownersOnly: boolean; ssoOn: boolean }) {
  const [state, action, pending] = useActionState<SsoState, boolean>((_, next) => setPasswordSignInAction(next), undefined);
  const [on, setOn] = useOptimistic(ownersOnly && ssoOn);
  return (
    <div className="card p-5">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block text-[15px] font-semibold">Only owners can sign in with a password</span>
          <span className="mt-1 block text-sm text-ink-2">
            {ssoOn
              ? on
                ? "Everyone else signs in with single sign-on; the password form is tucked behind a link for owners, so you can still get in if the provider is down. Password resets go to owners only."
                : "Anyone with a password can still use it alongside single sign-on. Turn this on once single sign-on works, to make it the only way in for everyone but owners."
              : "Available once single sign-on is on. Until then, everyone signs in with their password."}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={on}
          disabled={!ssoOn || pending}
          onChange={(e) => {
            const next = e.target.checked;
            startTransition(() => {
              setOn(next);
              action(next);
            });
          }}
        />
        <span aria-hidden className={`relative mt-1 h-5 w-9 shrink-0 rounded-full transition peer-focus-visible:ring-4 peer-focus-visible:ring-accent/25 peer-disabled:opacity-50 ${on ? "bg-accent" : "bg-black/20"}`}>
          <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
        </span>
      </label>
      {state?.saved && !pending && (
        <p role="status" className="mt-2 text-[12.5px] text-emerald-800">
          Saved.
        </p>
      )}
      <Err state={state} />
    </div>
  );
}

export function ScimTokenButton({ has }: { has: boolean }) {
  const [state, action, pending] = useActionState<SsoState, FormData>(createScimTokenAction, undefined);
  return (
    <div>
      <form action={action}>
        <button className="btn-primary h-9" disabled={pending}>
          <KeyRound size={15} /> {pending ? "Making…" : has ? "Replace the token" : "Make a SCIM token"}
        </button>
      </form>
      {state?.token && (
        <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="font-semibold">SCIM token (shown once{state.replaced ? "; the old one stopped working" : ""})</p>
          <div className="mt-1">
            <LtiUrl label="Token key" value={state.token} />
          </div>
        </div>
      )}
    </div>
  );
}

const JUMPCLOUD = {
  US: "https://console.jumpcloud.com/userconsole/mcp/servers/callback",
  EU: "https://console.eu.jumpcloud.com/userconsole/mcp/servers/callback",
  IN: "https://console.in.jumpcloud.com/userconsole/mcp/servers/callback",
};

export function GatewayClientForm() {
  const [state, action, pending] = useActionState<SsoState, FormData>(createGatewayClientAction, undefined);
  return (
    <details className="card p-5" open={Boolean(state?.client || state?.error)}>
      <summary className="cursor-pointer text-[15px] font-semibold">Add a gateway client</summary>
      <p className="mt-2 text-sm text-ink-2">
        For an MCP gateway that asks for an OAuth client ID and secret, such as JumpCloud’s AI Gateway (Access → AI Gateway → Servers → Add Server → Custom, authentication OAuth). Each person still approves the connection as themselves, with their own role.
      </p>
      <form action={action} className="mt-4 grid gap-3">
        <div>
          <label className="label" htmlFor="gw-name">Name</label>
          <input className="field" id="gw-name" name="name" defaultValue="JumpCloud AI Gateway" required />
        </div>
        <div>
          <label className="label" htmlFor="gw-uris">Redirect URIs (one per line)</label>
          <textarea className="field min-h-20 py-2 font-mono text-[12.5px]" id="gw-uris" name="redirectUris" defaultValue={JUMPCLOUD.US} required />
          <p className="mt-1 text-[12.5px] text-ink-3">JumpCloud’s callback for US accounts is filled in. EU: {JUMPCLOUD.EU} · India: {JUMPCLOUD.IN}</p>
        </div>
        <div>
          <button className="btn-primary h-9" disabled={pending}>
            <Plus size={15} /> {pending ? "Adding…" : "Add client"}
          </button>
        </div>
      </form>
      <Err state={state} />
      {state?.client && (
        <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="font-semibold">{state.client.name} added. Copy the secret now: it’s shown once.</p>
          <div className="mt-1">
            <LtiUrl label="Client ID" value={state.client.id} />
            <LtiUrl label="Client secret" value={state.client.secret} />
          </div>
        </div>
      )}
    </details>
  );
}
