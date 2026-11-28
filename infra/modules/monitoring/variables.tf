variable "name" {
  description = "Name prefix, e.g. borrowbox-dev."
  type        = string
}

variable "alarm_email" {
  description = "Receives alarm notifications (must confirm the SNS subscription email)."
  type        = string
}

variable "eb_environment_name" {
  description = "Elastic Beanstalk environment name."
  type        = string
}

variable "load_balancer_arns" {
  description = "ARN(s) (or names) of the EB-managed ALB."
  type        = list(string)
}

variable "db_instance_id" {
  description = "RDS instance identifier."
  type        = string
}

variable "events_queue_name" {
  description = "events.fifo queue name."
  type        = string
}

variable "events_dlq_name" {
  description = "events DLQ name."
  type        = string
}

variable "jobs_dlq_name" {
  description = "jobs DLQ name."
  type        = string
}

variable "lambda_function_name" {
  description = "Notify Lambda name."
  type        = string
}

variable "monthly_budget_usd" {
  description = "AWS Budgets monthly cost limit; emails at 80% actual and 100% forecast."
  type        = number
  default     = 30
}
