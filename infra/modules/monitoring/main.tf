# ---------------------------------------------------------------------------
# Monitoring: every layer has an alarm, every alarm goes to one SNS topic,
# and one dashboard shows the whole request -> event -> email pipeline.
# ---------------------------------------------------------------------------

data "aws_region" "current" {}

locals {
  region = data.aws_region.current.region
  lb_ref = one(var.load_balancer_arns)
}

# CloudWatch needs the ALB's "app/<name>/<id>" suffix as the metric dimension.
data "aws_lb" "eb" {
  arn  = startswith(local.lb_ref, "arn:") ? local.lb_ref : null
  name = startswith(local.lb_ref, "arn:") ? null : local.lb_ref
}

# --- SNS -------------------------------------------------------------------------
# Not KMS-encrypted on purpose: CloudWatch alarms can't publish to a topic
# encrypted with the AWS-managed SNS key (its key policy doesn't allow the
# CloudWatch service). A customer-managed key would work but costs $1/month.

resource "aws_sns_topic" "alerts" {
  name = "${var.name}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  actions = [aws_sns_topic.alerts.arn]

  # name => definition. One place, so the list reads like a runbook.
  alarms = {
    "eb-environment-degraded" = {
      description = "Elastic Beanstalk environment health is Degraded (20) or Severe (25)."
      namespace   = "AWS/ElasticBeanstalk"
      metric      = "EnvironmentHealth"
      dimensions  = { EnvironmentName = var.eb_environment_name }
      statistic   = "Maximum"
      period      = 60
      evaluations = 3
      comparison  = "GreaterThanOrEqualToThreshold"
      threshold   = 20
      missing     = "notBreaching"
    }
    "alb-5xx" = {
      description = "The load balancer itself returned 5xx (no healthy targets, timeouts)."
      namespace   = "AWS/ApplicationELB"
      metric      = "HTTPCode_ELB_5XX_Count"
      dimensions  = { LoadBalancer = data.aws_lb.eb.arn_suffix }
      statistic   = "Sum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanOrEqualToThreshold"
      threshold   = 5
      missing     = "notBreaching"
    }
    "app-5xx" = {
      description = "The application returned 5xx errors."
      namespace   = "AWS/ApplicationELB"
      metric      = "HTTPCode_Target_5XX_Count"
      dimensions  = { LoadBalancer = data.aws_lb.eb.arn_suffix }
      statistic   = "Sum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanOrEqualToThreshold"
      threshold   = 5
      missing     = "notBreaching"
    }
    "app-latency" = {
      description = "Average response time above 2 seconds for 15 minutes."
      namespace   = "AWS/ApplicationELB"
      metric      = "TargetResponseTime"
      dimensions  = { LoadBalancer = data.aws_lb.eb.arn_suffix }
      statistic   = "Average"
      period      = 300
      evaluations = 3
      comparison  = "GreaterThanThreshold"
      threshold   = 2
      missing     = "notBreaching"
    }
    "rds-cpu-high" = {
      description = "Database CPU above 80% for 15 minutes."
      namespace   = "AWS/RDS"
      metric      = "CPUUtilization"
      dimensions  = { DBInstanceIdentifier = var.db_instance_id }
      statistic   = "Average"
      period      = 300
      evaluations = 3
      comparison  = "GreaterThanThreshold"
      threshold   = 80
      missing     = "missing"
    }
    "rds-storage-low" = {
      description = "Less than 2 GiB of database storage left."
      namespace   = "AWS/RDS"
      metric      = "FreeStorageSpace"
      dimensions  = { DBInstanceIdentifier = var.db_instance_id }
      statistic   = "Minimum"
      period      = 300
      evaluations = 1
      comparison  = "LessThanThreshold"
      threshold   = 2147483648
      missing     = "missing"
    }
    "rds-connections-high" = {
      description = "Database connections close to the db.t4g.micro limit."
      namespace   = "AWS/RDS"
      metric      = "DatabaseConnections"
      dimensions  = { DBInstanceIdentifier = var.db_instance_id }
      statistic   = "Maximum"
      period      = 300
      evaluations = 2
      comparison  = "GreaterThanThreshold"
      threshold   = 60
      missing     = "missing"
    }
    "rds-memory-low" = {
      description = "Database freeable memory below 64 MiB."
      namespace   = "AWS/RDS"
      metric      = "FreeableMemory"
      dimensions  = { DBInstanceIdentifier = var.db_instance_id }
      statistic   = "Minimum"
      period      = 300
      evaluations = 2
      comparison  = "LessThanThreshold"
      threshold   = 67108864
      missing     = "missing"
    }
    "events-dlq-not-empty" = {
      description = "A notification event failed 5 times and is parked in the DLQ: inspect and redrive."
      namespace   = "AWS/SQS"
      metric      = "ApproximateNumberOfMessagesVisible"
      dimensions  = { QueueName = var.events_dlq_name }
      statistic   = "Maximum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanThreshold"
      threshold   = 0
      missing     = "notBreaching"
    }
    "jobs-dlq-not-empty" = {
      description = "A scheduled jobs tick failed repeatedly (reminders/overdue checks not running)."
      namespace   = "AWS/SQS"
      metric      = "ApproximateNumberOfMessagesVisible"
      dimensions  = { QueueName = var.jobs_dlq_name }
      statistic   = "Maximum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanThreshold"
      threshold   = 0
      missing     = "notBreaching"
    }
    "events-backlog-old" = {
      description = "Oldest unprocessed notification is older than 5 minutes (Lambda stuck or failing)."
      namespace   = "AWS/SQS"
      metric      = "ApproximateAgeOfOldestMessage"
      dimensions  = { QueueName = var.events_queue_name }
      statistic   = "Maximum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanThreshold"
      threshold   = 300
      missing     = "notBreaching"
    }
    "lambda-errors" = {
      description = "The notify Lambda threw errors."
      namespace   = "AWS/Lambda"
      metric      = "Errors"
      dimensions  = { FunctionName = var.lambda_function_name }
      statistic   = "Sum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanThreshold"
      threshold   = 0
      missing     = "notBreaching"
    }
    "lambda-throttles" = {
      description = "The notify Lambda was throttled."
      namespace   = "AWS/Lambda"
      metric      = "Throttles"
      dimensions  = { FunctionName = var.lambda_function_name }
      statistic   = "Sum"
      period      = 300
      evaluations = 1
      comparison  = "GreaterThanThreshold"
      threshold   = 0
      missing     = "notBreaching"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each = local.alarms

  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  period              = each.value.period
  evaluation_periods  = each.value.evaluations
  comparison_operator = each.value.comparison
  threshold           = each.value.threshold
  treat_missing_data  = each.value.missing

  alarm_actions = local.actions
  ok_actions    = local.actions
}

# --- Dashboard ---------------------------------------------------------------------

locals {
  lb = data.aws_lb.eb.arn_suffix
  db = var.db_instance_id

  # Small helper shape: a line/number graph widget.
  graph = {
    eb_health = {
      title   = "EB environment health (0 ok, 15 warn, 20 degraded, 25 severe)"
      metrics = [["AWS/ElasticBeanstalk", "EnvironmentHealth", "EnvironmentName", var.eb_environment_name]]
      stat    = "Maximum"
    }
    requests = {
      title = "Requests and errors (ALB)"
      metrics = [
        ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", local.lb],
        ["AWS/ApplicationELB", "HTTPCode_Target_4XX_Count", "LoadBalancer", local.lb],
        ["AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "LoadBalancer", local.lb],
        ["AWS/ApplicationELB", "HTTPCode_ELB_5XX_Count", "LoadBalancer", local.lb],
      ]
      stat = "Sum"
    }
    latency = {
      title   = "Response time p50 / p95 (s)"
      metrics = [["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", local.lb, { stat = "p50" }], ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", local.lb, { stat = "p95" }]]
      stat    = "Average"
    }
    hosts = {
      title   = "Healthy instances behind the ALB"
      metrics = [["AWS/ApplicationELB", "HealthyHostCount", "LoadBalancer", local.lb], ["AWS/ApplicationELB", "UnHealthyHostCount", "LoadBalancer", local.lb]]
      stat    = "Minimum"
    }
    rds_cpu = {
      title   = "RDS CPU % and connections"
      metrics = [["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", local.db], ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", local.db, { yAxis = "right" }]]
      stat    = "Average"
    }
    rds_storage = {
      title   = "RDS free storage / memory (bytes)"
      metrics = [["AWS/RDS", "FreeStorageSpace", "DBInstanceIdentifier", local.db], ["AWS/RDS", "FreeableMemory", "DBInstanceIdentifier", local.db, { yAxis = "right" }]]
      stat    = "Minimum"
    }
    sqs = {
      title = "Event pipeline: sent / waiting / dead-lettered"
      metrics = [
        ["AWS/SQS", "NumberOfMessagesSent", "QueueName", var.events_queue_name, { stat = "Sum" }],
        ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", var.events_queue_name],
        ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", var.events_dlq_name],
        ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", var.jobs_dlq_name],
      ]
      stat = "Maximum"
    }
    lambda = {
      title = "Notify Lambda: invocations / errors / throttles"
      metrics = [
        ["AWS/Lambda", "Invocations", "FunctionName", var.lambda_function_name],
        ["AWS/Lambda", "Errors", "FunctionName", var.lambda_function_name],
        ["AWS/Lambda", "Throttles", "FunctionName", var.lambda_function_name],
      ]
      stat = "Sum"
    }
    lambda_duration = {
      title   = "Notify Lambda duration (ms)"
      metrics = [["AWS/Lambda", "Duration", "FunctionName", var.lambda_function_name, { stat = "p95" }], ["AWS/Lambda", "Duration", "FunctionName", var.lambda_function_name, { stat = "Average" }]]
      stat    = "Average"
    }
  }

  graph_order = ["eb_health", "hosts", "requests", "latency", "rds_cpu", "rds_storage", "sqs", "lambda", "lambda_duration"]

  dashboard_widgets = concat(
    [{
      type   = "alarm"
      x      = 0
      y      = 0
      width  = 24
      height = 4
      properties = {
        title  = "Alarm status"
        alarms = [for a in aws_cloudwatch_metric_alarm.this : a.arn]
      }
    }],
    [for i, key in local.graph_order : {
      type   = "metric"
      x      = (i % 3) * 8
      y      = 4 + floor(i / 3) * 6
      width  = 8
      height = 6
      properties = {
        title   = local.graph[key].title
        metrics = local.graph[key].metrics
        stat    = local.graph[key].stat
        period  = 60
        region  = local.region
        view    = "timeSeries"
      }
    }],
  )
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = "${var.name}-overview"
  dashboard_body = jsonencode({ widgets = local.dashboard_widgets })
}

# --- Cost guard ------------------------------------------------------------------------
# AWS Budgets is global (no us-east-1 provider needed) and the first two
# budgets are free. Emails when actual spend passes 80% or the month's
# forecast passes 100% of the limit.

resource "aws_budgets_budget" "monthly" {
  name         = "${var.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alarm_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alarm_email]
  }
}
