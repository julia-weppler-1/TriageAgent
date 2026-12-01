# pr-scan

A GitHub Actions workflow that scans the JavaScript code changed in a pull request with TriageAgent. It comments the findings on the PR and fails if any HIGH severity findings come back, so with branch protection, vulnerable code can't be merged.

It lives here instead of in `.github/workflows/` so it doesn't run on this repo's own PRs. It can be copied into the desired repo. Claude Opus 5.5 was used in the process of creating the `pr-scan.js` file. All other code was written without the use of AI.

How it works:
1. Lists the `.js` files the PR adds or changes (skip `node_modules`, `dist`, `build`, `vendor`)
2. Joins them into one SAST scan (the API takes one block of code, max 200 KB) and sends it to `POST /scans`
3. Checks `GET /scans/{scanId}` every 10 seconds until the scan and AI triage finish (up to 10 minutes)
4. Comments the results on the PR (severity, issue, AI verdict and fix for each finding). On later pushes it updates the same comment
5. Fails if there are HIGH findings, or if the scan fails, times out, or the AI triage fails. If we can't confirm the code is safe, the check fails

## 1. Copy the files into the protected repo
```
pr-scan/pr-scan.yml  ->  .github/workflows/pr-scan.yml
pr-scan/pr-scan.js   ->  .github/scripts/pr-scan.js
```

## 2. Set the API URL
In the protected repo on GitHub, go to **Settings → Secrets and variables → Actions → Variables** and add:
- `TRIAGE_API_URL` = the API Gateway URL (no trailing slash)

## 3. Open a PR to test it
The check is called **TriageAgent scan**. Before opening the PR, the TriageAgent backend has to be running
(NAT on, workers deployed, see `infra/workers/README.md`), or the check fails after 10 minutes with "scan timed out".

## 4. Turn on branch protection
After the check has run once, go to **Settings → Branches → Add branch protection rule** for `main`:
- Turn on **Require status checks to pass before merging**
- Search for and select **TriageAgent scan**

GitHub only lists a check after it has run at least once.

## Notes
- Findings show up in the PR comment once `GET /scans/{scanId}` returns a `findings` list. Until then the comment shows only the counts.
- The scan request also sends `source: "github"`, `repo` and `pr`. The API ignores them for now, but it could store them so History can tell PR scans apart from dashboard scans.
- To wait longer, change `SCAN_TIMEOUT_MINUTES` in the workflow.