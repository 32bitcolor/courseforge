---
title: Setting up JumpCloud (SSO, SCIM and AI Gateway)
summary: A step-by-step walkthrough for connecting CourseForge to JumpCloud: sign-in with OIDC, accounts and groups with SCIM, and CourseForge's AI tools in JumpCloud's AI Gateway.
section: Administration
order: 52.5
---

This walkthrough follows a real setup against JumpCloud's Admin Portal (December 2026). It takes about fifteen minutes. You need to be an **owner** in CourseForge and an **administrator** in JumpCloud. For what each setting does in more depth, and for other providers, see [Single sign-on, provisioning and MCP gateways](/help/single-sign-on).

Keep two browser tabs open: CourseForge's **Admin → Single sign-on** and the JumpCloud Admin Portal. You'll copy values back and forth.

> **Before you start:** JumpCloud saves an app only when you select **Activate** or **Save**. Switching to another tab of an unsaved app asks about *Unsaved Changes*; choosing **Continue** throws away what you typed on the tab you left. Fill in one tab at a time and save it, or fill in everything before you activate.

## 1. Create the app in JumpCloud

1. Go to **Access → SSO Applications** and select **Add**.
2. Choose **Custom Application**, then **Next**.
3. Tick the features you want:
   - **Manage Single Sign-On (SSO)** → **Configure SSO with OIDC**
   - **Export users to this app (Provisioning)**: this is SCIM
   - **Manage MCP Servers**: for the AI Gateway
4. On **General Info**, set the **Display Label** to *CourseForge* (and a description and icon if you like). Then **Configure Application**.

The app opens on tabs: General Info, Provisioning, SSO, AI Gateway, User Groups.

## 2. Sign-in (SSO tab)

On the app's **SSO** tab:

| JumpCloud field | Value |
| --- | --- |
| **Grant Type** | Authorization Code (leave Refresh Token off) |
| **Redirect URIs** | *Redirect URI* from CourseForge: `https://<your CourseForge>/auth/sso/callback` |
| **Client Authentication Type** | Client Secret POST |
| **Login URL** | *Login URL (app tile)* from CourseForge: `https://<your CourseForge>/auth/sso/start` |
| **Subject Claim** | JumpCloud User ID (the default) |
| **Standard Scopes** | Tick **Email** and **Profile** |
| **Include Group Attribute** | Tick it, and change **Groups Attribute Name** from `memberOf` to `groups` |

The **Login URL** is required: JumpCloud won't activate the app without it, even if you only want SCIM. With it, the CourseForge tile in the JumpCloud User Portal signs people straight in.

Ticking **Email** also sends `email_verified: true`, which lets CourseForge link existing members to their JumpCloud identity by email.

## 3. Provisioning (Provisioning tab)

1. In CourseForge, under **Provisioning (SCIM 2.0)**, select **Make a SCIM token** and **Copy** it. It's shown only once; making another one replaces it.
2. On JumpCloud's **Provisioning** tab, choose:
   - **API Type**: SCIM API, **SCIM Version**: 2.0
   - **Authentication method**: Bearer token
   - **Base URL**: `https://<your CourseForge>/scim/v2`
   - **Token Key**: paste the token
3. Select **Test Connection**. You should see *Connection successful*.

> **Check the Base URL before going on.** Chrome's autofill tends to put your own email address into this field (it looks like a sign-in form). If it reads `you@example.com https://…`, clear it and type the URL again.

After the test, JumpCloud asks for what it needs to run its **activation tests**:

- **Test User Email**: an address no one uses, e.g. `scim-test@<your domain>`. JumpCloud creates this user in CourseForge, updates it and deactivates it.
- **Source User**: any existing JumpCloud user; the test user copies their name and details.
- **Group Management**: leave **Enable management of User Groups** ticked (CourseForge's role mapping uses it). Give a new **Test User Group Name** such as `cf-scim-test-group`, and pick any **Source User Group**.

Leave the default **Export Attribute Mapping** as it is (email → userName, first and last name, active, externalId, emails).

## 4. Activate and copy the client secret

1. Select **Activate**, then **Save** in the *Save Application* box.
2. JumpCloud shows **Application Activated** with the **Client ID** and **Client Secret**. **Copy both now.** The secret is shown only in this box.
3. If a message says *Activate provisioning failed… rejected the request as invalid*, the usual cause is that the Provisioning fields were lost when you switched tabs. Open the app again from SSO Applications, go to **Provisioning**, fill it in again, and select **Activate**. The header should then read **Provisioning Active**.

The activation tests leave a suspended member in CourseForge carrying the test email and the source user's name. Remove it in **Admin → Members** (**⋯ → Remove…**).

## 5. Turn sign-in on in CourseForge

In **Admin → Single sign-on**:

| CourseForge field | Value |
| --- | --- |
| **Issuer URL** | `https://oauth.id.jumpcloud.com/` |
| **Client ID**, **Client secret** | From the *Application Activated* box |
| **Client authentication** | Client secret post (JumpCloud) |
| **Scopes** | `openid email profile` |
| **Button label** | e.g. *Sign in with JumpCloud* |

Tick **Single sign-on is on** and select **Save**. CourseForge checks that JumpCloud answers before it saves; *Saved.* means it did.

**Roles from groups** (optional): list JumpCloud group names under Owners, Editors and Viewers, one per line. Each member gets the highest role their groups map to. People in none of the listed groups keep their current role, and the last owner is never demoted.

## 6. Choose who gets CourseForge

On JumpCloud's **User Groups** tab, tick the groups that should have CourseForge and select **Save**.

JumpCloud provisions them straight away: each member appears in **Admin → Members** with the default role (Editor unless you changed it), and each group appears under **SCIM groups** on the Single sign-on page. Members you already had are linked by email rather than duplicated.

Removing someone from the group, or suspending them in JumpCloud, suspends them in CourseForge and signs them out everywhere. Their courses stay.

## 7. Test sign-in

In a private window, open CourseForge's sign-in page and select **Sign in with JumpCloud**, as a member of an assigned group. Or open the CourseForge tile in their JumpCloud User Portal. They should land in CourseForge with the role you expect.

When that works, turn on **Only owners can sign in with a password** at the top of Admin → Single sign-on. It saves as soon as you flip it. Owners keep a password, so you can still get in if JumpCloud is down; flip it off again at any time.

## 8. AI Gateway

JumpCloud's AI Gateway lets people use CourseForge's AI tools (from Claude, ChatGPT, Cursor and other MCP clients) through JumpCloud, each acting as themselves with their own role.

1. In CourseForge, go to **Admin → AI access → Add a gateway client**. The name and JumpCloud's US callback are already filled in. For EU or India orgs, use `https://console.eu.jumpcloud.com/userconsole/mcp/servers/callback` or `https://console.in.jumpcloud.com/userconsole/mcp/servers/callback`. Select **Add client**; the **Client ID** and **Client secret** are shown once.
2. In JumpCloud, open the CourseForge app's **AI Gateway** tab, select **Add Server**, then **Continue to AI Gateway**. (Or go to **Access → AI Gateway → Servers → Add Server**.)
3. Fill in:

   | JumpCloud field | Value |
   | --- | --- |
   | **App** | CourseForge |
   | **MCP Endpoint** | Custom |
   | **Name** | CourseForge |
   | **Prefix** | `cf` (letters and numbers, up to 8; it's added to each tool name) |
   | **URL** | *MCP server URL* from Admin → AI access: `https://<your CourseForge>/mcp` |
   | **MCP authentication method** | OAuth |
   | **Advanced fields → Client ID / Client Secret** | From step 1 |
   | **Advanced fields → Scopes** | `courses` |

4. Select **Create**. The server is listed with connection type *OAuth* and application *CourseForge*.

5. Go to **Access → AI Gateway → Authorized Clients** and turn on each AI client people will use, for example **Claude Web / Desktop** for claude.ai and the Claude desktop app, or both **Claude Code** entries for Claude Code. Select **Save changes**. Every client starts switched off, and JumpCloud turns away sign-ins from any client that isn't on. If a client isn't listed, use **Add client** and enter its callback URL.

### Connect an AI client to the gateway

People in the app's user groups connect their AI client to the gateway, not to CourseForge directly. The gateway URL is the same for every server in your organisation:

| JumpCloud region | Gateway URL |
| --- | --- |
| US | `https://ai.jumpcloud.com/mcp` |
| EU | `https://ai.eu.jumpcloud.com/mcp` |
| India | `https://ai.in.jumpcloud.com/mcp` |

- **Claude (claude.ai or the desktop app):** go to **Settings → Connectors → Add custom connector**, name it (for example *JumpCloud AI Gateway*), paste the gateway URL and select **Add**, then **Connect**.
- **Claude Code:** run `claude mcp add --transport http --scope user jumpcloud-gateway https://ai.jumpcloud.com/mcp`, then type `/mcp` in Claude Code, choose **jumpcloud-gateway** and **Authenticate**.
- **Other clients:** add the gateway URL as a remote MCP server with OAuth sign-in.

They sign in with JumpCloud. The first time they use CourseForge, they also sign in to CourseForge and approve the connection. CourseForge's tools then appear with the server's prefix (`cf`). To check it works, ask the assistant something like *"List my recently edited CourseForge courses."* The call shows on the gateway's **Dashboard** and **Activity Log** in JumpCloud.

Each connection appears in **Admin → AI access**, where you can revoke it. **Remove** next to the gateway client disconnects everyone who uses it.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| *Please enter a valid URL* under Base URL | Autofill added your email; retype the URL. |
| *Login URL is required* when activating | Fill in the **Login URL** on the SSO tab. |
| *Activate provisioning failed… rejected the request as invalid* | The Provisioning fields were lost; fill them in again and activate (step 4). |
| Test Connection fails with 401 | The token is wrong or was replaced. Make a new one in CourseForge and paste it again. |
| Sign-in says the client is invalid | **Client authentication** in CourseForge must match JumpCloud's **Client Authentication Type** (Client Secret POST), and the secret must be the one from the *Application Activated* box. |
| *This tool isn't allowed* (with a *Requested Redirect URL*) after signing in to JumpCloud | That AI client is off in **Access → AI Gateway → Authorized Clients**. Turn it on, select **Save changes**, and connect again (step 5 of AI Gateway). |
| The gateway connects but CourseForge isn't among the servers | The person isn't in one of the CourseForge app's user groups, or the server wasn't added to that app. |
| Signing in to CourseForge through the gateway fails | Check the gateway client in **Admin → AI access**: the callback must match your JumpCloud region, and the client ID and secret in the JumpCloud server must be the ones shown when you added it. |
| Someone signs in but has the wrong role | Check **Include Group Attribute** is on and named `groups`, and the group names under **Roles from groups** match JumpCloud's exactly. |

Every sign-in, failed sign-in, provisioning change and token change is recorded in **Admin → Audit log**.
