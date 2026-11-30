# infra/workers
 
Runs the scan-worker and triage-worker containers on one EC2 instance (t3.small, Amazon Linux 2023).
The instance has no inbound rules, uses LabInstanceProfile for credentials, and sends container logs to CloudWatch (`/triageagent/workers`).
 
It goes in the **private subnet** from `infra/network`, with no public IP. It reaches SQS, ECR, SSM and the Nebius API
through the NAT gateway, so the NAT has to be on while the workers run. The VPC, subnet, queues, bucket and table
are read automatically from the `infra/network` and `infra/api` state, so there's no tfvars file.
 
## Before you start
- `infra/network` and `infra/api` are applied in the same account
- Docker Desktop is running
- Fresh Learner Lab credentials, either in `~/.aws/credentials` or exported as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`
## 1. ECR repos
```bash
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT.dkr.ecr.us-east-1.amazonaws.com
for r in scan-worker triage-worker; do
  aws ecr create-repository --repository-name triageagent/$r --image-scanning-configuration scanOnPush=true --region us-east-1
done
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REGISTRY
``` 

## 2. Build and push both images
EC2 is x86, so build for `linux/amd64` (Apple chip Macs build arm64 by default).
`--no-cache --pull` makes sure the newest security patches are installed.
Run from the repo root:
```bash
docker buildx build --no-cache --pull --platform linux/amd64 --provenance=false --sbom=false \
  -t $REGISTRY/triageagent/scan-worker:v2 --push workers/scan-worker
docker buildx build --no-cache --pull --platform linux/amd64 --provenance=false --sbom=false \
  -t $REGISTRY/triageagent/triage-worker:v5 --push workers/triage-worker
```
The tags `v2` and `v5` match the defaults in `variables.tf`.
 
## 3. Nebius API key in SSM
`read -s` hides the key while you paste it and keeps it out of your shell history:
```bash
read -s NEBIUS_KEY
aws ssm put-parameter --name /triageagent/nebius-api-key --type SecureString --value "$NEBIUS_KEY" --region us-east-1
unset NEBIUS_KEY
```
 
## 4. SNS topic for HIGH alerts
```bash
TOPIC=$(aws sns create-topic --name triageagent-alerts --region us-east-1 --query TopicArn --output text)
echo $TOPIC
aws sns subscribe --topic-arn $TOPIC --protocol email --notification-endpoint YOUR_EMAIL --region us-east-1
```
Click the confirmation link in the email. `create-topic` returns the existing topic if it's already there, so rerun
that line to get `$TOPIC` back in a new terminal. **Check that `echo $TOPIC` prints an ARN before deploying.**
If it's empty, alerts fail with "An ARN must have at least 6 elements".
 
## 5. Turn on the NAT
```bash
terraform -chdir=infra/network apply -var="enable_nat=true"
```
Do this before step 6. The instance pulls its images when it first boots.
 
## 6. Deploy
```bash
terraform -chdir=infra/workers init
terraform -chdir=infra/workers plan -var="alert_topic_arn=$TOPIC"    # 3 to add, 0 to destroy
terraform -chdir=infra/workers apply -var="alert_topic_arn=$TOPIC"
```
If the plan wants to destroy anything on the first deploy, stop and check `backend.tf` uses `workers/terraform.tfstate`.
 
Give it about 3 minutes to boot, install Docker and pull the images, then:
```bash
aws logs tail /triageagent/workers --follow --region us-east-1
```
You should see `scan-worker started` and `triage-worker started`.
If nothing shows up, the NAT was probably off at boot. Turn it on and rebuild the instance with `-replace=aws_instance.workers`.
 
## 7. Test
From the repo root, send a scan through the API:
```bash
aws lambda invoke --function-name triageagent-scan-api --cli-binary-format raw-in-base64-out \
  --payload file://api/scan-api/events/post-sast-multi.json /tmp/out.json && cat /tmp/out.json
```
Both workers log `done`. The AI report is at `s3://<bucket>/triage/<scanId>.json`, and the HIGH findings trigger an email.
 
## Update or tear down
- New image: push a new tag, then `terraform -chdir=infra/workers apply -var="alert_topic_arn=$TOPIC" -var="scan_image_tag=..."` (or `triage_image_tag`). It replaces the instance, so the NAT must be on.
- Done for the day, workers first, then the NAT:
```bash
terraform -chdir=infra/workers destroy -var="alert_topic_arn=$TOPIC"
terraform -chdir=infra/network apply -var="enable_nat=false"
```
 