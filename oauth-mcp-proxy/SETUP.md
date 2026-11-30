# Set up Gmail for Fishball (oauth-mcp-proxy)

This guide connects Fishball to **your** Gmail through Google's official Gmail MCP server, in "self"
mode. Fishball can **read, search and summarise** mail. If you choose, it can also **create drafts**
and **organise** (labels, archive). It can **never send**: you send every mail yourself, in Gmail.

You do steps 1–4 once, in a browser and a terminal. Step 5 is the Fishball change. Do step 5 only
after you have approved the exact change.

Words used here:
- **Google Cloud project**: a free container in Google Cloud for your settings. Nothing is billed.
- **OAuth client**: the "app identity" you create. Only you will use it.
- **Scope**: one permission the app asks for (for example "read mail").

---

## 1. Create a Google Cloud project and turn on two APIs

1. Open <https://console.cloud.google.com/> and sign in with the Gmail account you want to connect.
2. At the top, open the project picker. Click **New project** and name it, for example
   `fishball-gmail`. Click **Create**, then select the new project.
3. Turn on the **Gmail API**: open
   <https://console.cloud.google.com/apis/library/gmail.googleapis.com> and click **Enable**.
4. Turn on the **Gmail MCP API**: open
   <https://console.cloud.google.com/apis/library/gmailmcp.googleapis.com> and click **Enable**.

(With the `gcloud` tool instead: `gcloud services enable gmail.googleapis.com gmailmcp.googleapis.com`.)

## 2. Create the OAuth client (type "Desktop app", for an AI agent)

Use **one** of the two ways. Way A is shorter.

### Way A: Personal mode (recommended: only your own account)

1. In the Google Cloud console, open **Google Auth Platform**. Start the **Personal mode onboarding**
   (Google's "Quick setup for personal use"). Select the project from step 1.
2. **Application type: Desktop app.** Do not choose "Web application".
3. Tick **Use this client for an AI-powered agent**. Without it, Google refuses every Gmail MCP call.
4. Finish. On the **Data Access** page you do not need to add scopes; the login in step 4 asks for them.

Personal mode needs no app verification, and Google exempts it from the 7-day refresh-token limit
that test apps have. You would not need to sign in again every week.

### Way B: the normal consent screen

1. **Google Auth Platform → Branding**: app name (for example `Fishball Gmail`), your email as
   support and developer contact. Save.
2. **Audience**: choose **External** for a personal @gmail.com account (or **Internal** for a Google
   Workspace account). For External, under **Test users**, add your own Gmail address.
3. **Data Access → Add or remove scopes**: add exactly these, and **nothing else**:
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/gmail.drafts.create` (only if Fishball may create drafts)
   - `https://www.googleapis.com/auth/gmail.messages.modify` (only if Fishball may label/archive)
4. **Clients → Create client**: **Application type: Desktop app**. Name it `fishball-gmail-proxy`.
   Tick **Use this client for an AI-powered agent**. Create.

Note: an External app in **Testing** status gets a refresh token that Google expires after about
7 days. Then you would run step 4 again. Way A avoids this.

### Scopes: never add these

`gmail.send`, `gmail.compose`, `gmail.drafts`, `gmail.modify`, `https://mail.google.com/`.

Each of them lets the token **send** mail. The proxy refuses (and revokes) any sign-in that holds one,
but it is best not to offer them at all.

## 3. Download the client file

On the client's page, click **Download JSON**. It is a file like `client_secret_….json`. It
contains the client secret. Keep it in your Downloads folder for now, not in a project folder an
AI agent works in. You delete it after step 4.

## 4. Sign in once (read-only first)

Run this in **your own Terminal** (not in an agent session). Copy the paths exactly.

```sh
/opt/homebrew/bin/node <PROXY_DIR>/bin/oauth-mcp-proxy.mjs login --client-file ~/Downloads/client_secret_XXXX.json
```

`<PROXY_DIR>` is where the proxy is installed (the approved change names it).

1. The command prints a Google URL and opens it in your browser.
2. Choose your Gmail account. Google may warn "Google hasn't verified this app". It is your own app:
   click **Continue**.
3. Google lists what the app may do: **only "View your email messages and settings"**. Allow it.
4. The browser says "Signed in. You can close this tab". The terminal prints the granted scope and the
   allowed tools.

This first sign-in is **read-only**. When you are happy with it, sign in again to add more:

```sh
# read + create drafts
/opt/homebrew/bin/node <PROXY_DIR>/bin/oauth-mcp-proxy.mjs login --client-file ~/Downloads/client_secret_XXXX.json --drafts
# read + drafts + labels/archive
/opt/homebrew/bin/node <PROXY_DIR>/bin/oauth-mcp-proxy.mjs login --client-file ~/Downloads/client_secret_XXXX.json --drafts --organize
```

A new sign-in replaces the old one. If Google ever grants a scope the proxy does not allow, the proxy
refuses the sign-in and revokes it, which also ends your previous sign-in: just run `login` again with
the right flags. Then delete the downloaded client file. The proxy keeps the
client ID and secret in your Keychain, so it no longer needs the file:

```sh
rm ~/Downloads/client_secret_XXXX.json
```

Check the sign-in at any time (this never shows a secret and never asks for the Keychain):

```sh
/opt/homebrew/bin/node <PROXY_DIR>/bin/oauth-mcp-proxy.mjs status
```

### The Keychain prompt

When Fishball first uses Gmail after it starts, macOS asks:
*"security wants to use your confidential information stored in 'oauth-mcp-proxy' in your keychain."*

- Click **Allow** (enter your Mac password if asked).
- **Never click "Always Allow".** That would let any program on your Mac read the Gmail token silently.
- If the prompt appears when Fishball did not just start using Gmail, click **Deny**.

## 5. Connect Fishball (only after approval)

Fishball runs in its own private DSH. Its MCP servers are set in that DSH's profile patch, not in your
main DSH. The approved change adds one `mcp-manager` server entry named `gmail` (exact text and location:
[FISHBALL-CONFIG.md](FISHBALL-CONFIG.md)). Fishball's DSH runs
`oauth-mcp-proxy serve` itself. Restart Fishball (DSH → Plugins → Fishball instance → **Restart**)
after the change.

## Undo everything

```sh
/opt/homebrew/bin/node <PROXY_DIR>/bin/oauth-mcp-proxy.mjs logout   # revokes the token, deletes the Keychain item
```

Then remove the `gmail` entry from Fishball's profile patch, and restart Fishball. To also remove the
app's access in Google, open <https://myaccount.google.com/connections> and remove it there.