data "aws_caller_identity" "me" {}

# latest Amazon Linux 2023 for x86, matches our amd64 images
data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

# in my own lab I use the default VPC. The team version goes in the private
# subnet from infra/network, which needs NAT or VPC endpoints for SQS/ECR/SSM.
data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

# no inbound rules at all. The workers only make outbound calls (SQS polling),
# and I get a shell through SSM Session Manager instead of SSH.
resource "aws_security_group" "workers" {
  name        = "${var.name_prefix}-workers"
  description = "Workers: outbound only, no inbound"
  vpc_id      = data.aws_vpc.default.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_cloudwatch_log_group" "workers" {
  name              = "/${var.name_prefix}/workers"
  retention_in_days = 7
}

resource "aws_instance" "workers" {
  ami                         = data.aws_ssm_parameter.al2023.value
  instance_type               = var.instance_type
  subnet_id                   = data.aws_subnets.default.ids[0]
  vpc_security_group_ids      = [aws_security_group.workers.id]
  iam_instance_profile        = var.instance_profile
  associate_public_ip_address = true

  # IMDSv2 only. Hop limit 2 so the containers can reach the metadata
  # service for the instance role credentials.
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    registry         = "${data.aws_caller_identity.me.account_id}.dkr.ecr.us-east-1.amazonaws.com"
    scan_image       = "${var.name_prefix}/scan-worker:${var.scan_image_tag}"
    triage_image     = "${var.name_prefix}/triage-worker:${var.triage_image_tag}"
    log_group        = aws_cloudwatch_log_group.workers.name
    scan_queue_url   = var.scan_queue_url
    triage_queue_url = var.triage_queue_url
    bucket_name      = var.bucket_name
    table_name       = var.table_name
    alert_topic_arn  = var.alert_topic_arn
    allowed_targets  = var.allowed_targets
  })
  # a new image tag means a new instance, so the deploy is just terraform apply
  user_data_replace_on_change = true

  tags = { Name = "${var.name_prefix}-workers" }
}