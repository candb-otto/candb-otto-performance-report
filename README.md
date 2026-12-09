# PM & Supervisor Performance Report (web)

GitHub Pages front end. Talks to https://performance-report-api.candb-otto.workers.dev
(http://localhost:8790 when opened on localhost).

- `index.html` – login / first-time setup / set password, app shell
- `app.js` – login, roles, Home, Users, Change password
- `upload.js` – reads ERP files in the browser (SheetJS 0.18.5 from cdnjs) and sends only the needed columns
- `cb-theme.css`, `app.css`, `pr.css` – C&B theme (screens show the C&B logo only)

Roles: admin (users, all uploads incl. master), uploader (piece rate, direct, lots), viewer (all reports),
pm (own supervisors), supervisor (own team). Reports come in Phase 2.

Local screens: `node performance-report/tools/web-server.mjs` → http://localhost:8093
