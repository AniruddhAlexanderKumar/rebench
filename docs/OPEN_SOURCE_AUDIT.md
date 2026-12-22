# Open-Source Audit — Rebench

Date of audit: 2026-12-22
Auditor: Rebench founding engineering (automated inspection of upstream repositories)

## 1. Destination repository

- `https://github.com/AniruddhAlexanderKumar/rebench` was inspected first.
- Finding: **the repository is empty** ("This repository is empty", no commits).
- Action: no existing work was overwritten. The repository is being built from scratch here.

## 2. Foundation A — CodeLV/Inventory

- URL inspected: https://github.com/CodeLV/Inventory
- What it is: a **native Android application** (Kotlin/Gradle) for managing electronic
  components on a single device. Local database, barcode/QR scanning via the phone camera.
- Licence: **GNU General Public License v3.0 (GPL-3.0)** — confirmed from the `LICENSE`
  file at the root of `master` ("GNU GENERAL PUBLIC LICENSE Version 3, 29 June 2007")
  and from the GitHub licence metadata (`spdx_id: GPL-3.0`).
- Compatibility assessment:
  - Stack mismatch: Android/Kotlin cannot be merged into a React/TypeScript web SaaS.
  - Licence mismatch: GPL-3.0 is a strong copyleft licence. Copying code into Rebench
    would require the combined work to be distributed under GPL-3.0, which is
    incompatible with the intended commercially-licensed SaaS model unless the
    business accepts full GPL obligations (source disclosure of the whole combined work).
- Decision: **No code was copied, ported or adapted from this repository.**
  Only general functional concepts that are not protected expression were considered
  (a component inventory needs categories, stock levels, locations and identifiers).
  Rebench's inventory module was independently designed and implemented in TypeScript.

## 3. Foundation B — Invoice Ninja

### 3.1 Backend — invoiceninja/invoiceninja

- URL inspected: https://github.com/invoiceninja/invoiceninja
- What it is: a Laravel (PHP) application, API backend plus its own React-based
  client portal. MySQL/MariaDB/PostgreSQL supported.
- Licence: **Elastic License 2.0 (ELv2)** — confirmed from the `LICENSE` file on the
  `v5-develop` branch. Key restriction (paraphrased from the licence text):
  *"You may not provide the software to third parties as a hosted or managed service,
  where the service provides users with access to any substantial set of the features
  or functionality of the software."*
- Compatibility assessment:
  - Providing Invoice Ninja (or a derivative) as the invoicing engine of a hosted,
    commercial SaaS sits squarely in the activity ELv2 prohibits.
  - Stack mismatch: PHP/Laravel could only be consumed as a separate service over its
    API, which would still trigger the hosted-service restriction.
  - The project also imposes a white-label licence fee for removing its branding.
- Decision: **Invoice Ninja is not used, embedded, proxied or copied in any part.**
  Using it as an external hosted service for Rebench customers was rejected on licence
  grounds, not merely technical ones.

### 3.2 Legacy admin portal — invoiceninja/admin-portal

- URL inspected: https://github.com/invoiceninja/admin-portal
- What it is: a **Flutter/Dart** desktop/mobile client for the Invoice Ninja backend.
  The README states it is legacy/retiring ("Invoice Ninja Legacy … now being retired",
  replaced by `invoiceninja/app`).
- Licence: **Attribution Assurance License (adapted BSD)** — confirmed from the `LICENSE`
  file via the GitHub licence API. It requires, among other things, prominent display of
  attribution text, the author's name/professional identification and URL in redistributions
  and at each launch of a binary.
- Compatibility assessment:
  - Stack mismatch: Flutter/Dart UI cannot be reused inside a React web app.
  - The mandatory launch-time splash/banner attribution conflicts with Rebench's own
    branding obligations.
- Decision: **No code was copied or adapted from this repository.**

## 4. What was reused, integrated or independently developed

| Item | Source | Licence | Used? |
| --- | --- | --- | --- |
| CodeLV Inventory (Android) | github.com/CodeLV/Inventory | GPL-3.0 | **No** — concepts only, independently re-implemented |
| Invoice Ninja backend | github.com/invoiceninja/invoiceninja | Elastic License 2.0 | **No** — hosted-service use prohibited by ELv2 |
| Invoice Ninja admin portal | github.com/invoiceninja/admin-portal | Attribution Assurance License | **No** — Flutter, legacy, attribution-at-launch requirement |
| Express, React, Drizzle ORM, pg, Zod, etc. | npm ecosystem | MIT / BSD / ISC families | Yes, as library dependencies (see `apps/api/package.json`, `apps/web/package.json`) |
| Rebench application code | this repository | MIT (see `LICENSE`) | Original work, written for this project |

- No third-party names, logos or trademarks are used in Rebench branding.
- No upstream source files, translations, templates or assets were vendored into this repo.
- Functional similarity (customers, quotations, invoices, payments, stock movements) is
  expected in any system of this class; all data models, API shapes, UI and business logic
  here are original implementations written for Rebench.

## 5. Dependency licence posture

All runtime dependencies are mainstream permissive-licence packages (MIT-family):
Express, React, React Router, Drizzle ORM (`drizzle-orm`), `pg`, Zod, `bcryptjs`
(MIT/GPL dual — used under its MIT terms), `multer`, `pdfkit`, `nodemailer`, `helmet`,
`cors`, `express-rate-limit`, `lucide-react`, Tailwind CSS. None impose copyleft on
the combining application. Before a production launch, run a licence scan
(e.g. `npx license-checker`) and retain its output with release records.

## 6. Conclusion

Direct reuse of either foundation was **unsuitable** — for CodeLV/Inventory on both
stack and GPL-3.0 grounds, for Invoice Ninja on ELv2 hosted-service grounds (backend)
and stack/attribution grounds (Flutter portal). Rebench therefore implements equivalent
functionality independently. This audit should be re-checked if either upstream project
changes licence.
