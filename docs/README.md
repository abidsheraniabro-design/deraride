# Dera Ride — static legal & landing site

This folder is deployed to GitHub Pages by `.github/workflows/pages.yml` on every push to `main`.

Live URLs:

- Home: https://abidsheraniabro-design.github.io/deraride/
- Privacy Policy: https://abidsheraniabro-design.github.io/deraride/privacy.html
- Terms of Service: https://abidsheraniabro-design.github.io/deraride/terms.html

## Before publishing to Google Cloud OAuth Branding

- Contact email on the site is `abidsheraniabro@gmail.com` (set in `index.html`, `privacy.html` and `terms.html`). Update all three plus the footer if it ever changes.
- `google-site-verification.html` is only a placeholder. When Google Search Console gives you a real `google<hex>.html` file, add that file to this folder **without renaming it**, push to `main`, wait for the Pages deploy, then click **Verify**.

## Google Cloud Console values

| Google Auth Platform branding field | Value |
| --- | --- |
| Application home page | `https://abidsheraniabro-design.github.io/deraride/` |
| Application privacy policy link | `https://abidsheraniabro-design.github.io/deraride/privacy.html` |
| Application Terms of Service link | `https://abidsheraniabro-design.github.io/deraride/terms.html` |
| Authorized domain | `abidsheraniabro-design.github.io` |

## Google Search Console

1. Open https://search.google.com/search-console and choose **URL prefix**.
2. Enter `https://abidsheraniabro-design.github.io/deraride/`.
3. Pick **HTML file** verification, download the `google<hex>.html` file, add it to `docs/`, commit and push to `main`.
4. After the Pages workflow finishes, open `https://abidsheraniabro-design.github.io/deraride/google<hex>.html`, then click **Verify**.

There are no build steps and no external fonts, scripts, analytics or trackers — only static HTML, CSS, images and a little inline SVG.
