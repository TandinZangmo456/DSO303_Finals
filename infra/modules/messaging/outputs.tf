output "events_queue_url" {
  description = "URL of events.fifo (app env var EVENTS_QUEUE_URL)."
  value       = aws_sqs_queue.events.url
}

output "events_queue_arn" {
  description = "ARN of events.fifo (instance role: SendMessage)."
  value       = aws_sqs_queue.events.arn
}

output "events_queue_name" {
  description = "Name of events.fifo (alarms)."
  value       = aws_sqs_queue.events.name
}

output "events_dlq_name" {
  description = "Name of the events DLQ (alarms)."
  value       = aws_sqs_queue.events_dlq.name
}

output "jobs_queue_url" {
  description = "URL of the jobs queue (app env var JOBS_QUEUE_URL)."
  value       = aws_sqs_queue.jobs.url
}

output "jobs_queue_arn" {
  description = "ARN of the jobs queue (instance role: Receive/Delete)."
  value       = aws_sqs_queue.jobs.arn
}

output "jobs_dlq_name" {
  description = "Name of the jobs DLQ (alarms)."
  value       = aws_sqs_queue.jobs_dlq.name
}

output "lambda_function_name" {
  description = "Notify Lambda name (alarms, logs)."
  value       = aws_lambda_function.notify.function_name
}

output "schedule_name" {
  description = "EventBridge Scheduler schedule name."
  value       = aws_scheduler_schedule.jobs.name
}

output "ses_identities" {
  description = "Email identities that must be verified (click the link SES sends)."
  value       = sort(keys(aws_sesv2_email_identity.this))
}
