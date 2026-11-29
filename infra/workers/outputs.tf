output "instance_id" {
  value = aws_instance.workers.id
}

output "log_group" {
  value = aws_cloudwatch_log_group.workers.name
}

output "connect" {
  value = "aws ssm start-session --target ${aws_instance.workers.id}"
}