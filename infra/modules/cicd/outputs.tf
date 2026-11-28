output "deploy_role_arn" {
  description = "Set as GitHub repository variable AWS_DEPLOY_ROLE_ARN."
  value       = aws_iam_role.deploy.arn
}

output "artifacts_bucket" {
  description = "Set as GitHub repository variable EB_ARTIFACTS_BUCKET."
  value       = aws_s3_bucket.artifacts.bucket
}

output "oidc_provider_arn" {
  description = "GitHub OIDC provider ARN."
  value       = local.oidc_provider_arn
}
