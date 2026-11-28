# ---------------------------------------------------------------------------
# Messaging
#
#  API outbox relay --SendMessage--> events.fifo --(event source mapping)--> Lambda notify --> SES --> inbox
#                                         | after 5 failed receives
#                                         v
#                                    events-dlq.fifo (alarmed)
#
#  EventBridge Scheduler --rate(15 min)--> jobs (standard) --long-poll--> API instances run LoanJobs
#                                              | after 3 failed receives
#                                              v
#                                          jobs-dlq (alarmed)
# ---------------------------------------------------------------------------

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account_id    = data.aws_caller_identity.current.account_id
  region        = data.aws_region.current.region
  ses_emails    = toset(concat([var.sender_email], var.recipient_emails))
  function_name = "${var.name}-notify"
}

# --- Event queue (FIFO) ---------------------------------------------------------
#
# Why FIFO:
#  - Ordering per loan: MessageGroupId = loanId, so "approved" can never be
#    emailed after "handed over" for the same loan. Different loans are
#    different groups and are processed in parallel.
#  - De-duplication: MessageDeduplicationId = event id; if the relay re-sends
#    an event within 5 minutes (e.g. it crashed after SendMessage but before
#    marking the outbox row), SQS drops the duplicate.

resource "aws_sqs_queue" "events_dlq" {
  name                      = "${var.name}-events-dlq.fifo"
  fifo_queue                = true
  message_retention_seconds = 1209600 # 14 days: time to inspect and redrive
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "events" {
  name                        = "${var.name}-events.fifo"
  fifo_queue                  = true
  content_based_deduplication = false # we always send an explicit dedup id
  deduplication_scope         = "messageGroup"
  fifo_throughput_limit       = "perMessageGroupId"
  message_retention_seconds   = 345600 # 4 days
  # AWS guidance: at least 6x the Lambda timeout, so a message isn't handed
  # to a second invocation while the first is still working on it.
  visibility_timeout_seconds = var.lambda_timeout_seconds * 6
  receive_wait_time_seconds  = 20 # long polling: fewer empty receives
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.events_dlq.arn
    maxReceiveCount     = 5
  })
}

# Only events.fifo may use the DLQ as its dead-letter target.
resource "aws_sqs_queue_redrive_allow_policy" "events_dlq" {
  queue_url = aws_sqs_queue.events_dlq.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.events.arn]
  })
}

# --- Jobs queue (standard) -------------------------------------------------------
# Order and exactly-once don't matter for a "run the sweep now" tick (the jobs
# are idempotent), so a standard queue is enough. Each tick is received by ONE
# API instance thanks to the visibility timeout, so the jobs don't run twice
# in parallel even with several instances.

resource "aws_sqs_queue" "jobs_dlq" {
  name                      = "${var.name}-jobs-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "jobs" {
  name                       = "${var.name}-jobs"
  message_retention_seconds  = 3600 # an old tick is useless; drop after 1h
  visibility_timeout_seconds = 300  # longer than one full jobs run
  receive_wait_time_seconds  = 20
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.jobs_dlq.arn
    maxReceiveCount     = 3
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "jobs_dlq" {
  queue_url = aws_sqs_queue.jobs_dlq.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.jobs.arn]
  })
}

# --- SES identities ---------------------------------------------------------------
# New accounts are in the SES sandbox: mail can only be SENT FROM and SENT TO
# verified identities, max 200/day. Creating these makes SES email each
# address a verification link that must be clicked once.

resource "aws_sesv2_email_identity" "this" {
  for_each       = local.ses_emails
  email_identity = each.value
}

# --- Notify Lambda -------------------------------------------------------------------

data "archive_file" "notify" {
  type        = "zip"
  source_dir  = var.lambda_source_dir
  output_path = "${path.root}/../../build/notify-lambda.zip"
}

resource "aws_cloudwatch_log_group" "notify" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "notify" {
  name               = "${local.function_name}-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# Least privilege: read/delete from ONE queue, write to ONE log group, send
# email ONLY with the configured From address.
data "aws_iam_policy_document" "notify" {
  statement {
    sid = "ConsumeEventsQueue"
    actions = [
      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:ChangeMessageVisibility",
      "sqs:GetQueueAttributes",
    ]
    resources = [aws_sqs_queue.events.arn]
  }

  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.notify.arn}:*"]
  }

  statement {
    sid       = "SendEmailAsSenderOnly"
    actions   = ["ses:SendEmail"]
    resources = ["arn:aws:ses:${local.region}:${local.account_id}:identity/*"]
    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.sender_email]
    }
  }
}

resource "aws_iam_role_policy" "notify" {
  name   = "notify-least-privilege"
  role   = aws_iam_role.notify.id
  policy = data.aws_iam_policy_document.notify.json
}

# Runs OUTSIDE the VPC on purpose: it only calls SQS and SES (public AWS
# endpoints) and never touches the database, so a VPC would only add NAT
# cost and cold-start latency without any security benefit.
resource "aws_lambda_function" "notify" {
  function_name    = local.function_name
  description      = "Turns BorrowBox domain events from SQS into SES emails"
  role             = aws_iam_role.notify.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"] # Graviton: ~20% cheaper per GB-second
  handler          = "index.handler"
  filename         = data.archive_file.notify.output_path
  source_code_hash = data.archive_file.notify.output_base64sha256
  memory_size      = 256
  timeout          = var.lambda_timeout_seconds

  environment {
    variables = {
      SENDER_EMAIL = var.sender_email
      WEB_APP_URL  = var.web_app_url
    }
  }

  depends_on = [aws_cloudwatch_log_group.notify, aws_iam_role_policy.notify]
}

resource "aws_lambda_event_source_mapping" "notify" {
  event_source_arn = aws_sqs_queue.events.arn
  function_name    = aws_lambda_function.notify.arn
  batch_size       = 10
  # Return only failed message ids instead of failing the whole batch.
  function_response_types = ["ReportBatchItemFailures"]

  # Caps parallel invocations so a burst can't exceed SES sandbox rate limits.
  scaling_config {
    maximum_concurrency = 2
  }
}

# --- EventBridge Scheduler -> jobs queue ----------------------------------------------

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    # Confused-deputy protection: only schedules in THIS account may assume it.
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${var.name}-scheduler-role"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.jobs.arn, aws_sqs_queue.jobs_dlq.arn]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "send-job-ticks"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "jobs" {
  name        = "${var.name}-loan-jobs"
  description = "Triggers due-soon reminders, overdue marking, request expiry and auto-completion"

  schedule_expression          = var.jobs_schedule_expression
  schedule_expression_timezone = "Asia/Thimphu"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_sqs_queue.jobs.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ type = "run-loan-jobs", source = "eventbridge-scheduler" })

    retry_policy {
      maximum_retry_attempts       = 3
      maximum_event_age_in_seconds = 600
    }

    # If Scheduler itself can't deliver, the tick lands in the jobs DLQ.
    dead_letter_config {
      arn = aws_sqs_queue.jobs_dlq.arn
    }
  }
}
