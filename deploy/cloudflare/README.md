# Deploy Noob to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LVtomatoJ/noop/tree/main/deploy/cloudflare)

This template deploys your own Noob Worker: the server your machines sync through, which also keeps your skills and serves the web client you open in a browser. It runs in your Cloudflare account, and the free plan is enough.

It holds no Noob code itself. The build (`npm run build`, see `build.mjs`) downloads the latest Noob release: the Worker source from that tag and the prebuilt web client, checked against the release's `sha256sums`. To stay on one release, set the build variable `NOOB_VERSION` to its tag (`vX.Y.Z`).

## Steps

1. Click the button. Cloudflare copies this template to a new repository in your GitHub account and deploys it.
2. When it asks for secrets, enter:
   - `HUB_TOKEN`: a long random string, for example from `openssl rand -hex 32`. Your machines use it to connect. Keep it.
   - `HUB_OWNER_EMAIL`: your email address. Only this address can sign in.
3. Note the Worker address. The template names the Worker `noop`, so it is `https://noop.<you>.workers.dev` unless you changed the name.
4. On an always-on macOS or Linux machine, connect it as the primary:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noop/main/install.sh | bash -s -- --primary https://noop.<you>.workers.dev --token <HUB_TOKEN>
   ```

5. On the same machine, run `noob 2fa setup` and scan the code with an authenticator app. Nobody can sign in before this.
6. Open the Worker address and sign in. Until the Worker can send email, `noob login` on the primary shows the login code.

Add more machines with `install.sh` as usual: see [Install](https://github.com/LVtomatoJ/noop#install).

## Email login codes

Signing in from a browser or the app takes a code sent to your email and one from your authenticator. For the first, the Worker needs a sender. Pick one and add it as a secret in the Worker's Settings → Variables and Secrets:

- Cloudflare Email Routing: turn it on for one of your domains, verify your address, then set `HUB_MAIL_FROM` to an address on that domain (e.g. `noob@example.com`).
- SMTP: set `HUB_SMTP` to `{"host":"smtp.example.com","port":465,"secure":true,"user":"...","pass":"...","from":"..."}`.

Or fill in `[email]` in the shared `config.toml` and run `noob cloud deploy` on the primary after `bunx wrangler login`.

## Language

Noob writes in Simplified Chinese unless you choose English. For this Worker add a secret `HUB_LANG` with the value `en`; for your machines set `language = "en"` under `[owner]` in the shared `config.toml` (`noob cloud deploy` copies it to the Worker).

## Updates

A new Noob release does not reach this Worker by itself, while your machines update themselves. To update it, open the Worker in the Cloudflare dashboard and retry its latest build, or push any commit to your copy of this template. Or run `bunx wrangler login` once on the primary: from then on it redeploys the Worker whenever an update changes it, as installs from `install.sh --primary` do.
