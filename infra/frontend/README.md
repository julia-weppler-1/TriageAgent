# infra/frontend
 
The S3 static website that serves the React dashboard (`frontend/`).
 
Terraform manages the bucket's settings, including public access, the website configuration (`index.html` as the index page),
and a bucket policy that allows public read (`s3:GetObject`) only. Only the built app goes in this bucket, never scan data.
The files are uploaded by the **Frontend deploy** GitHub Actions workflow (`.github/workflows/frontend-deploy.yml`).
 
The dashboard uses hash URLs (`#/history`, `#/scans/scn_...`), so every page is served from `index.html`.
 
## Before you start
- Fresh Learner Lab credentials, either in `~/.aws/credentials` or exported as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`
- Commands are run from the repo root
## 1. Create the bucket
The bucket is created once outside Terraform:
```bash
aws s3api create-bucket --bucket triageagent-frontend-team22 --region us-east-1
```
 
## 2. Apply the bucket settings
```bash
terraform -chdir=infra/frontend init
terraform -chdir=infra/frontend plan     # 3 to add: public access block, website configuration, bucket policy
terraform -chdir=infra/frontend apply
terraform -chdir=infra/frontend output website_url
```
 
## 3. Set up GitHub for the deploy workflow
In the repo on GitHub, go to **Settings -> Secrets and variables -> Actions**.
 
Secrets (from Learner Lab **AWS Details -> AWS CLI: Show**):
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_SESSION_TOKEN`
Variables:
- `FRONTEND_BUCKET` = `triageagent-frontend-team22`
- `VITE_API_URL` = the API Gateway URL
Learner Lab credentials change every session, so **update the three secrets before each deploy**.
If `VITE_API_URL` is empty, the site builds in **demo mode** and uses a fake API.
 
## 4. Deploy
The workflow runs on every push to `main` that changes `frontend/`. To run it by hand: **Actions -> Frontend deploy -> Run workflow**.
It builds the app and syncs `frontend/dist/` to the bucket, deleting old files. Open the `website_url` from step 2 to check it.
 
## Run it locally
```bash
cd frontend
npm install        # first time only
npm run dev        # http://localhost:5173
```
Without `VITE_API_URL` it runs in demo mode. To use the real API, put `VITE_API_URL=https://...` in `frontend/.env.local` (not committed) and restart `npm run dev`.

The site is plain HTTP, because S3 website endpoints don't support HTTPS. The API it calls is HTTPS (API Gateway), and the
dashboard holds no secrets. CloudFront in front of the bucket would give the site HTTPS too.
 