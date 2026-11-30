# reaper lambda: every 5 minutes it marks stuck scans RETRYING or FAILED
# (for example when the worker EC2 is stopped in the middle of a scan)

data "archive_file" "reaper" {
  type        = "zip"
  source_file = "${path.module}/../../api/reaper/index.mjs"
  output_path = "${path.module}/build/reaper.zip"
}

resource "aws_cloudwatch_log_group" "reaper" {
  name              = "/aws/lambda/${var.name_prefix}-reaper"
  retention_in_days = 14
}

resource "aws_lambda_function" "reaper" {
  function_name    = "${var.name_prefix}-reaper"
  role             = local.lab_role_arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  filename         = data.archive_file.reaper.output_path
  source_code_hash = data.archive_file.reaper.output_base64sha256
  timeout          = 30
  memory_size      = 128

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.scans.name
    }
  }

  depends_on = [aws_cloudwatch_log_group.reaper]
}

# EventBridge schedule
resource "aws_cloudwatch_event_rule" "reaper" {
  name                = "${var.name_prefix}-reaper-every-5-min"
  schedule_expression = "rate(5 minutes)"
}

resource "aws_cloudwatch_event_target" "reaper" {
  rule = aws_cloudwatch_event_rule.reaper.name
  arn  = aws_lambda_function.reaper.arn
}

# lets EventBridge call the lambda
resource "aws_lambda_permission" "reaper_schedule" {
  statement_id  = "AllowEventBridge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reaper.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.reaper.arn
}
