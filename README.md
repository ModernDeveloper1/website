# NearT4sk

NearT4sk is a local jobs board for Swan Hill, Gannawarra and nearby communities.

## Source layout

- `src/index.html` — home and job board
- `src/post-a-job/index.html` — job posting form
- `src/job/index.html` — public job detail page
- `src/sign-up/index.html` — phone sign-in, registration and email verification
- `src/api/auth.js` — SMS OTP, sessions, account registration and email verification
- `src/api/jobs.js` — public job reads, authenticated job creation and verified email job alerts
- `src/package.json` — Vercel Blob dependency
- `src/vercel.json` — no API rewrite; API routes should resolve to this project's functions

## Vercel setup before preview deployment

Use `src` as the Vercel project's Root Directory so the HTML pages, `api/` functions and package file are at the project root. Deploy to Preview first; do not promote to Production until the signup, email verification and job posting flows have been tested.

Required environment variables:

- `NEARTASK_AUTH_SECRET` — long random signing/encryption secret
- `BLOB_READ_WRITE_TOKEN` — Vercel Blob read/write token
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_FROM_NUMBER` — Twilio SMS sender
- `RESEND_API_KEY`
- `NEARTASK_FROM_EMAIL` — sender address verified in Resend
- `NEARTASK_SITE_URL` — public site URL used in verification and job links

SMS and email sending fail closed with a setup message if their provider configuration is missing. Never commit provider keys or paste them into source files.

## Account and notification behavior

Phone verification is the primary sign-in. Email is stored as unverified until the user follows the verification link. Job-alert emails are sent only to users who opted in and have verified their email address.

User profile data is encrypted before it is stored in Blob. Phone and email lookup keys are hashed. Blob-backed uniqueness checks are suitable for a prototype; a transactional database with unique constraints should be added before relying on strict duplicate-account prevention under concurrent registration.

## Deployment status

These files are committed to GitHub. The live Vercel project has not been linked to this repository or redeployed by this commit. Keep the existing production domain and use a Preview deployment for the first integration test.
