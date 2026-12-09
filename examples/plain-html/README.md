# Plain HTML example

A form Doorman didn't build, wired up with attributes only.

1. Run Doorman locally (`npm run dev`, on port 3000), or change the `<script src>` at the bottom of `index.html`
   to your deployment, e.g. `https://your-doorman.vercel.app/embed.js`.
2. Allow the page's origin. Serving this folder from another port is a different site, so add it to
   `DOORMAN_ALLOWED_ORIGINS`, e.g. `DOORMAN_ALLOWED_ORIGINS=http://localhost:8090`, then restart Doorman.
3. Serve the folder: `npx serve examples/plain-html -l 8090` (or `python3 -m http.server 8090` from inside it).
4. Open http://localhost:8090 and submit. To test without spending enrichment credits, use a sample lead:
   email `dana@samples.doorman.example` (great), `sam@samples.doorman.example` (okay), or
   `jordan@samples.doorman.example` (bad: it stands in for a personal email).

The form id `plain-html-example` isn't listed in `forms.yaml`, so it uses the default ICP config.
