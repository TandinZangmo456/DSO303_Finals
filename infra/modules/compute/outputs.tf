output "app_url" {
  description = "Public HTTPS URL of the app (CloudFront)."
  value       = local.public_url
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID (cache invalidations)."
  value       = aws_cloudfront_distribution.this.id
}

output "eb_application_name" {
  description = "Elastic Beanstalk application name."
  value       = aws_elastic_beanstalk_application.this.name
}

output "eb_application_arn" {
  description = "Elastic Beanstalk application ARN."
  value       = aws_elastic_beanstalk_application.this.arn
}

output "eb_environment_name" {
  description = "Elastic Beanstalk environment name."
  value       = aws_elastic_beanstalk_environment.this.name
}

output "eb_environment_id" {
  description = "Elastic Beanstalk environment ID."
  value       = aws_elastic_beanstalk_environment.this.id
}

output "eb_cname" {
  description = "EB environment CNAME (the ALB; only reachable via CloudFront)."
  value       = aws_elastic_beanstalk_environment.this.cname
}

output "load_balancer_arns" {
  description = "ARN(s) of the EB-managed ALB (CloudWatch alarms)."
  value       = aws_elastic_beanstalk_environment.this.load_balancers
}

output "autoscaling_group_names" {
  description = "EB-managed Auto Scaling group(s)."
  value       = aws_elastic_beanstalk_environment.this.autoscaling_groups
}

output "app_secret_arn" {
  description = "ARN of the app secret (value never output)."
  value       = aws_secretsmanager_secret.app.arn
}

output "instance_role_name" {
  description = "IAM role the instances (and the app) run as."
  value       = aws_iam_role.instance.name
}
