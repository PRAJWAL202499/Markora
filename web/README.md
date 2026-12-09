# Markora web

Run `npm ci` and `npm run dev` from `web/`. See [.env.example](.env.example) for the local API URL.

After publishing the signed APK on a public GitHub Release, set `VITE_ANDROID_DOWNLOAD_URL` to its direct asset URL. Vite checks that release for the uploaded APK and embeds its version and direct, tagged URL. A blank URL or an asset the build cannot verify shows the unavailable state on `/download`. The browser contacts GitHub only when a visitor starts the download.

## Render Static Site

Build with `npm ci --include=dev && npm run build` and publish `web/dist` (use `dist` if the site's root directory is `web`). In **Redirects/Rewrites**, keep the existing API proxy first and add the SPA rewrite last. Replace the example API hostname with the site's current API service URL. [Render rewrite syntax](https://render.com/docs/redirects-rewrites)

| Action | Source | Destination |
| --- | --- | --- |
| Rewrite | `/api/v1/*` | `https://your-api.onrender.com/api/v1/*` |
| Rewrite | `/*` | `/index.html` |

The SPA rewrite serves direct links and refreshes under `/dashboard/`, the public pages, `/kiosk`, and account recovery. The legacy `/settings` Dropbox return URL is still supported. After applying the rules, open `/dashboard/reports` and `/kiosk` directly, and check that an anonymous request to `/api/v1/auth/me` still returns a JSON 401 from the API.
