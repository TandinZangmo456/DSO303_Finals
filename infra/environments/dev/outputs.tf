output "app_url" {
  description = "Open this in the browser."
  value       = module.compute.app_url
}

output "eb_application_name" {
  description = "EB application (deploy target)."
  value       = module.compute.eb_application_name
}

output "eb_environment_name" {
  description = "EB environment (deploy target)."
  value       = module.compute.eb_environment_name
}

output "eb_cname" {
  description = "ALB hostname behind CloudFront (direct access is blocked)."
  value       = module.compute.eb_cname
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution."
  value       = module.compute.cloudfront_distribution_id
}

output "vpc_id" {
  description = "VPC."
  value       = module.network.vpc_id
}

output "nat_public_ip" {
  description = "Egress IP of the private instances."
  value       = module.network.nat_public_ip
}

output "rds_endpoint" {
  description = "Database endpoint (private)."
  value       = module.database.address
}

output "db_secret_arn" {
  description = "DB credentials secret ARN (value never output)."
  value       = module.database.secret_arn
}

output "app_secret_arn" {
  description = "App secret ARN (value never output)."
  value       = module.compute.app_secret_arn
}

output "photos_bucket" {
  description = "Private photos bucket."
  value       = module.storage.bucket_name
}

output "events_queue_url" {
  description = "events.fifo."
  value       = module.messaging.events_queue_url
}

output "jobs_queue_url" {
  description = "Jobs queue."
  value       = module.messaging.jobs_queue_url
}

output "lambda_function_name" {
  description = "Notify Lambda."
  value       = module.messaging.lambda_function_name
}

output "schedule_name" {
  description = "EventBridge Scheduler schedule."
  value       = module.messaging.schedule_name
}

output "ses_identities_to_verify" {
  description = "Each address gets an AWS verification email: click the link."
  value       = module.messaging.ses_identities
}

output "sns_topic_arn" {
  description = "Alerts topic (confirm the subscription email)."
  value       = module.monitoring.sns_topic_arn
}

output "dashboard_name" {
  description = "CloudWatch dashboard."
  value       = module.monitoring.dashboard_name
}

output "github_deploy_role_arn" {
  description = "GitHub repo variable AWS_DEPLOY_ROLE_ARN."
  value       = module.cicd.deploy_role_arn
}

output "artifacts_bucket" {
  description = "GitHub repo variable EB_ARTIFACTS_BUCKET."
  value       = module.cicd.artifacts_bucket
}
