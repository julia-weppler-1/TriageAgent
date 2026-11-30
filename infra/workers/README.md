# infra/workers

Runs the scan-worker and triage-worker containers on one EC2 instance (t3.small, Amazon Linux 2023).
The instance has no inbound rules, uses LabInstanceProfile for credentials, and sends container logs to CloudWatch (`/triageagent/workers`).

It goes in the **default VPC**. Our private subnet has NAT off, and the triage-worker has to reach
the Nebius API outside AWS, so it needs internet access. In production it would go in the private subnet behind a NAT.

## Before you start
- `infra/api` is applied in the same account (queues, bucket, table)
- Docker Desktop is running
- Fresh Learner Lab credentials in `~/.aws/credentials`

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
aws sns subscribe --topic-arn $TOPIC --protocol email --notification-endpoint YOUR_EMAIL --region us-east-1
```
Click the confirmation link in the email.

## 5. terraform.tfvars (gitignored)
Takes the values straight from the infra/api outputs:
```bash
cd infra/workers
cat > terraform.tfvars <<EOF
scan_queue_url   = "$(terraform -chdir=../api output -raw scan_queue_url)"
triage_queue_url = "$(terraform -chdir=../api output -raw triage_queue_url)"
bucket_name      = "$(terraform -chdir=../api output -raw scan_data_bucket_name)"
table_name       = "$(terraform -chdir=../api output -raw scans_table_name)"
alert_topic_arn  = "$TOPIC"
EOF
```
If the API uses a different pentest allowlist than `http://test-target:4000/`, add `allowed_targets = "..."` with the same value.

## 6. Deploy
```bash
terraform init
terraform plan    # 3 to add: security group, log group, instance
terraform apply
```
Give it about 3 minutes to boot, install Docker and pull the images, then:
```bash
aws logs tail /triageagent/workers --follow --region us-east-1
```
You should see `scan-worker started` and `triage-worker started`.

## 7. Test
From the repo root, send a scan through the API:
```bash
aws lambda invoke --function-name triageagent-scan-api --cli-binary-format raw-in-base64-out \
  --payload file://api/scan-api/events/post-sast-multi.json /tmp/out.json && cat /tmp/out.json
```
Both workers log `done`. The AI report is at `s3://<bucket>/triage/<scanId>.json`, and the 4 HIGH findings trigger an email.

## Update or tear down
- New image: push a new tag, set `scan_image_tag` / `triage_image_tag`, then `terraform apply` (it replaces the instance)
- Done for the day: `terraform destroy`