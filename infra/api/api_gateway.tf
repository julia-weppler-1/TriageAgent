# REST API in front of the scan-api lambda. Every route goes to the same lambda
# (proxy integration), and the lambda picks the route from httpMethod + resource.
#
#   /scans            GET, POST, OPTIONS
#   /scans/{scanId}   GET, OPTIONS
#   /health           GET
#
# OPTIONS is the CORS preflight the browser sends before a POST with JSON.

resource "aws_api_gateway_rest_api" "main" {
  name = "${var.name_prefix}-api"

  endpoint_configuration {
    types = ["REGIONAL"]
  }
}

resource "aws_api_gateway_resource" "scans" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = "scans"
}

resource "aws_api_gateway_resource" "scan" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_resource.scans.id
  path_part   = "{scanId}"
}

resource "aws_api_gateway_resource" "health" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = "health"
}

locals {
  api_routes = {
    "scans-GET"     = { resource_id = aws_api_gateway_resource.scans.id, method = "GET" }
    "scans-POST"    = { resource_id = aws_api_gateway_resource.scans.id, method = "POST" }
    "scans-OPTIONS" = { resource_id = aws_api_gateway_resource.scans.id, method = "OPTIONS" }
    "scan-GET"      = { resource_id = aws_api_gateway_resource.scan.id, method = "GET" }
    "scan-OPTIONS"  = { resource_id = aws_api_gateway_resource.scan.id, method = "OPTIONS" }
    "health-GET"    = { resource_id = aws_api_gateway_resource.health.id, method = "GET" }
  }
}

resource "aws_api_gateway_method" "routes" {
  for_each = local.api_routes

  rest_api_id   = aws_api_gateway_rest_api.main.id
  resource_id   = each.value.resource_id
  http_method   = each.value.method
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "routes" {
  for_each = aws_api_gateway_method.routes

  rest_api_id             = aws_api_gateway_rest_api.main.id
  resource_id             = each.value.resource_id
  http_method             = each.value.http_method
  integration_http_method = "POST" # lambda is always called with POST
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.scan_api.invoke_arn
}

# lets API Gateway call the lambda
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.scan_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.main.execution_arn}/*/*"
}

# a deployment is a snapshot of the API. The trigger makes a new one when a route changes
resource "aws_api_gateway_deployment" "main" {
  rest_api_id = aws_api_gateway_rest_api.main.id

  triggers = {
    redeploy = sha1(jsonencode([
      local.api_routes,
      [for i in aws_api_gateway_integration.routes : i.id],
    ]))
  }

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [aws_api_gateway_integration.routes]
}

resource "aws_api_gateway_stage" "prod" {
  rest_api_id   = aws_api_gateway_rest_api.main.id
  deployment_id = aws_api_gateway_deployment.main.id
  stage_name    = "prod"
}

# the URL is public, so limit how fast anyone can call it
resource "aws_api_gateway_method_settings" "all" {
  rest_api_id = aws_api_gateway_rest_api.main.id
  stage_name  = aws_api_gateway_stage.prod.stage_name
  method_path = "*/*"

  settings {
    throttling_rate_limit  = 10 # requests per second
    throttling_burst_limit = 20
  }
}
