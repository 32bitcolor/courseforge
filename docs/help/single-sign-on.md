---
title: Single sign-on, provisioning and MCP gateways (JumpCloud, Okta, Entra ID)
summary: Sign people in with your identity provider, let it create and suspend accounts with SCIM, and put CourseForge's AI tools behind an MCP gateway such as JumpCloud's AI Gateway.
section: Administration
order: 52
---

Owners set this up in **Admin → Single sign-on**. CourseForge speaks the standards, so any provider works: OpenID Connect for sign-in, SCIM 2.0 for provisioning, and OAuth 2.1 for AI clients. The steps below use **JumpCloud**; other providers have the same fields under other names. For a click-by-click JumpCloud walkthrough, see [Setting up JumpCloud](/help/jumpcloud).

## Sign-in with OpenID Connect

1. In JumpCloud, go to **SSO Applications → Add New Application → Custom Application**, choose **Manage Single Sign-On (SSO)** with **OIDC**, and name it CourseForge.
2. On the app's **SSO** tab:
   - **Redirect URIs**: the *Redirect URI* from Admin → Single sign-on (`https://<your CourseForge>/auth/sso/callback`).
   - **Client Authentication Type**: *Client Secret Post*.
   - **Login URL**: the *Login URL (app tile)* (`https://<your CourseForge>/auth/sso/start`). With it, the app's tile in the JumpCloud User Portal signs people straight in.
   - Under **Attribute Mapping**, keep *email* and *profile*. To set roles from groups, turn on **Include Group Attribute** and change its name from `memberOf` to `groups`.
3. Save, and copy the **Client ID** and **Client Secret** JumpCloud shows once.
4. On the app's **User Groups** tab, pick who may use CourseForge.
5. In CourseForge, fill in **Issuer URL** `https://oauth.id.jumpcloud.com/`, the client ID and secret, tick **Single sign-on is on**, and **Save**. CourseForge checks the provider answers before saving.

The sign-in page now has a **Sign in with SSO** button (you can relabel it, e.g. *Sign in with JumpCloud*).

- **New people**: with *Create an account the first time someone signs in* ticked, anyone your provider lets through gets an account, as an editor or viewer (your choice). Untick it to allow only people already added, by hand or by SCIM.
- **Existing members** are matched by email on their first SSO sign-in, and from then on by their provider identity. A provider that says an address isn't verified can't take over an existing account.
- **Passwords**: by default people can still sign in with a password too. Turn on **Only owners can sign in with a password** (the switch at the top of Admin → Single sign-on; it saves straight away) to make SSO the only way in for everyone else. Owners keep a password so they can get in if the provider is down (the sign-in page links to it), and password resets are only sent to owners. The switch is available once single sign-on is on, and every change is in the audit log.
- Suspended members can't sign in with SSO either.

## Roles from groups

List provider group names under **Owners**, **Editors** and **Viewers**, one per line. At each sign-in (from the ID token's `groups` claim) and whenever SCIM changes a group, a member gets the highest role any of their groups maps to. Members in none of the listed groups keep the role they have, and the last active owner is never demoted, so a mistake in the mapping can't lock you out of Admin.

## Provisioning with SCIM

With SCIM, JumpCloud creates accounts before people first sign in, keeps names and emails up to date, and suspends people you remove or deactivate (they're signed out straight away; their courses stay).

1. In Admin → Single sign-on, select **Make a SCIM token** and copy it (it's shown once; making a new one replaces it).
2. In the JumpCloud app, open the **Provisioning** tab, choose **SCIM API** and **SCIM 2.0**, and enter:
   - **Base URL**: the *Base URL* shown (`https://<your CourseForge>/scim/v2`)
   - **Token Key**: the token, as a Bearer token
3. **Test Connection**, then fill in the test user and test group JumpCloud asks for, and **Activate**. Keep **Group Management** on so the app's groups (and their members) are pushed too: that's what the role mapping uses.

What CourseForge does with each request:

| From your provider | In CourseForge |
| --- | --- |
| Create user | A member with the default role and no password (they sign in with SSO). An existing member with that email is taken over rather than duplicated. |
| Update name, email | Updated. An email that belongs to someone else is refused (409). |
| Deactivate (`active: false`) | Suspended and signed out everywhere; AI connections stop working. Refused for the last active owner. |
| Reactivate | Unsuspended. |
| Delete user | Suspended (not deleted), so their courses stay. An owner can remove the account in Admin → Members. |
| Groups and members | Stored, and roles follow the mapping. |

Supported: `/Users` and `/Groups` with GET, POST, PUT, PATCH and DELETE; filters `userName`, `externalId`, `emails`, `displayName`, `id` with `eq` (joined by `and`); paging with `startIndex` and `count`; `excludedAttributes=members`; and `/ServiceProviderConfig`, `/ResourceTypes`, `/Schemas`. Bulk operations, sorting and ETags aren't.

## AI through an MCP gateway (JumpCloud AI Gateway)

An MCP gateway puts CourseForge's AI tools behind your identity provider: people connect Claude, ChatGPT, Cursor or another AI client to the gateway once, and the gateway connects to CourseForge **as each of them**, with their own role. Every connection still appears in **Admin → AI access**, and you can revoke it there.

1. In CourseForge, go to **Admin → AI access → Add a gateway client**. The name *JumpCloud AI Gateway* and JumpCloud's US callback (`https://console.jumpcloud.com/userconsole/mcp/servers/callback`) are filled in; for the EU or India use `console.eu.jumpcloud.com` or `console.in.jumpcloud.com`. Select **Add client** and copy the **client ID** and **secret** (shown once).
2. In JumpCloud, go to **Access → AI Gateway → Servers → Add Server**, pick the CourseForge application (from the steps above, so its user groups decide who sees the server), and choose **Custom**:
   - **Name** CourseForge, and a short **Prefix** such as `cf`.
   - **URL**: the *MCP server URL* from Admin → AI access (`https://<your CourseForge>/mcp`).
   - **MCP authentication method**: *OAuth*, with the client ID and secret in **Advanced fields**.
3. In **Access → AI Gateway → Authorized Clients**, turn on the AI clients people will use (for example **Claude Web / Desktop** or **Claude Code**) and **Save changes**. All clients start off, and JumpCloud refuses sign-ins from the rest with *This tool isn't allowed*.
4. People connect their AI client to the gateway URL (`https://ai.jumpcloud.com/mcp`; `ai.eu.jumpcloud.com` or `ai.in.jumpcloud.com` for the EU or India) and see CourseForge among their servers. The first time they use it, they sign in to CourseForge (with SSO) and approve the connection.

For the JumpCloud screens field by field, and how to connect Claude or Claude Code to the gateway, see [Setting up JumpCloud](/help/jumpcloud).

CourseForge's MCP server uses Streamable HTTP and accepts MCP protocol versions 2025-06-18 and 2025-03-26 (and newer). Its OAuth server publishes its metadata (RFC 8414, and RFC 9728 for the MCP resource), allows dynamic client registration, and requires PKCE for clients without a secret. To remove a gateway, use **Remove** next to it in Admin → AI access: everyone connected through it is disconnected.
