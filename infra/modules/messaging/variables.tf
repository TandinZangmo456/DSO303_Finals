variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "sender_email" {
  description = "Verified SES identity used as the From address."
  type        = string
}

variable "recipient_emails" {
  description = "Addresses to verify while SES is in sandbox mode (sandbox only delivers to verified addresses)."
  type        = list(string)
  default     = []
}

variable "web_app_url" {
  description = "Public URL of the app, used for links inside emails. Can be empty on the first apply."
  type        = string
  default     = ""
}

variable "lambda_source_dir" {
  description = "Directory containing the notify Lambda's index.mjs."
  type        = string
}

variable "lambda_timeout_seconds" {
  description = "Max run time of one Lambda invocation."
  type        = number
  default     = 20
}

variable "jobs_schedule_expression" {
  description = "How often EventBridge Scheduler triggers the background jobs (reminders, overdue, expiry)."
  type        = string
  default     = "rate(15 minutes)"
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the Lambda."
  type        = number
  default     = 14
}
