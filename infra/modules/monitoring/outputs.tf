output "sns_topic_arn" {
  description = "Alerts topic (confirm the email subscription!)."
  value       = aws_sns_topic.alerts.arn
}

output "dashboard_name" {
  description = "CloudWatch dashboard name."
  value       = aws_cloudwatch_dashboard.this.dashboard_name
}

output "alarm_names" {
  description = "All alarm names."
  value       = sort([for a in aws_cloudwatch_metric_alarm.this : a.alarm_name])
}
