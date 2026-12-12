# Pulse

One page that shows what your accounts posted today on Reddit, Medium, Instagram, X and LinkedIn.

| Platform  | What it collects          |
| --------- | ------------------------- |
| Reddit    | Every comment the account wrote |
| Medium    | Every article published   |
| Instagram | Every reel                |
| X         | Every post                |
| LinkedIn  | Every post                |

Put accounts into **groups**: a set of brands, or one person and all of their accounts. The same account can sit in
more than one group. Pick a group, a platform and a range (today, yesterday, 7 days, 30 days) to see what was posted.

## How it works

- The site is static and hosted on GitHub Pages. It reads `data/config.json` (your groups) and `data/posts.json`
  (what was found).
- A GitHub Action (`.github/workflows/scrape.yml`) runs `scraper/scrape.mjs` **every 24 hours at 06:00 UTC**, right
  after you sync new groups, and whenever you press **Run scrape now**. It commits the results to `data/posts.json`
  and keeps the last 60 days.
- Each account shows its last scrape result in **Groups and accounts**, so you can see which ones need a key.

## Set up

1. **Connect the app to GitHub.** Open the site, go to **Sync and settings**, and paste a
   [fine-grained token](https://github.com/settings/personal-access-tokens/new) made for this repository only, with
   **Contents** and **Actions** set to read and write. The token is kept in your browser only.
2. **Add groups and accounts** in **Groups and accounts**, then press **Sync now**. A scrape starts by itself.
3. **Add platform keys** as repository secrets in *Settings, Secrets and variables, Actions*:

| Secret | For | Where to get it |
| --- | --- | --- |
| `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | Reddit | Free. Make a "script" app at <https://www.reddit.com/prefs/apps>. Reddit blocks requests without keys from cloud servers. |
| `APIFY_TOKEN` | LinkedIn, X, Instagram | <https://console.apify.com/settings/integrations>. Pay per use. |
| `X_BEARER_TOKEN` | X (instead of Apify) | <https://developer.x.com>. Reading posts needs a paid tier. |

Medium needs no key. Instagram tries a free lookup first and falls back to Apify when Instagram blocks it.

Apify actors used by default (change them with the `APIFY_X_ACTOR`, `APIFY_LINKEDIN_ACTOR` and `APIFY_INSTAGRAM_ACTOR`
environment variables in the workflow): `apidojo~tweet-scraper`, `harvestapi~linkedin-profile-posts`,
`apify~instagram-reel-scraper`.

## Run locally

```bash
node scraper/scrape.mjs
```

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Node 20 or newer, no dependencies.

## Notes

- Use this for accounts you own or have a right to monitor, and within each platform's terms.
- The design follows the Spotlit design kit: Poppins, the cloud sky, frosted cards and ink buttons. Font and artwork
  licences are in `licenses/`. The orb artwork is by [Rare UI](https://rareui.com).
