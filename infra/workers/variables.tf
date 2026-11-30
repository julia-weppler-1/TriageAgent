variable "name_prefix" {
  type    = string
  default = "triageagent"
}

variable "instance_type" {
  type    = string
  default = "t3.small"
}

# Learner Lab can't create IAM roles, so we use the one it gives us.
# It already has SQS, S3, DynamoDB, SNS, SSM, ECR and CloudWatch Logs access.
variable "instance_profile" {
  type    = string
  default = "LabInstanceProfile"
}

variable "scan_image_tag" {
  type    = string
  default = "v2"
}

variable "triage_image_tag" {
  type    = string
  default = "v5"
}

# these come from the infra/api outputs
variable "scan_queue_url" { type = string }
variable "triage_queue_url" { type = string }
variable "bucket_name" { type = string }
variable "table_name" { type = string }
variable "alert_topic_arn" { type = string }

variable "allowed_targets" {
  description = "Comma separated URL prefixes pentest scans may hit, same as the API"
  type        = string
  default     = "http://test-target:4000/"
}